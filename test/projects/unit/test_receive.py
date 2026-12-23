"""Tag parsing and sender addresses of the receive filter (docs/projects/09a 5.3): T-UP-08, 09, 12, 15 (the pure part), T-WHO-18."""
import unittest

from hp import receive
from hp.receive import Unresolvable, parse_tag, sender_address

REAL = ('<herdr-assistant from="t2c" machine="dev-personal-macbook-pro" space="apricot-site" can-reply="yes">'
        'status?</herdr-assistant>')
REACH = {"machines": [
    {"route": None, "core": {"name": "home-mac"}},
    {"route": "box-east", "core": {"name": "east-agent"}},
    {"route": "a>b", "core": {"name": "far-box"}}], "links": [{"to": "box-east"}]}


class ParseTagTests(unittest.TestCase):
    def test_up01_the_real_header_is_parsed(self):
        tag = parse_tag(REAL)
        self.assertEqual(tag.attrs, {"from": "t2c", "machine": "dev-personal-macbook-pro", "space": "apricot-site",
                                     "can-reply": "yes"})
        self.assertEqual(tag.repeated, ())

    def test_up08_only_a_prompt_that_starts_with_the_tag_is_judged(self):
        for text in ("hello " + REAL, "Say OK", "", "<herdr-news>x</herdr-news>", "<herdr-overview a=\"b\">x</herdr-overview>",
                     "<herdr-setting>x</herdr-setting>", '<hc from="t1">x</hc>', "<herdr-autopilot>x</herdr-autopilot>",
                     "<herdr-projects-news project=\"a\">x</herdr-projects-news>", "<herdr-assistantx from=\"t1\">",
                     "<herdr-assistant>", "<HERDR-ASSISTANT from=\"t1\">"):
            with self.subTest(text=text):
                self.assertIsNone(parse_tag(text))

    def test_up08_leading_whitespace_is_ignored(self):
        self.assertEqual(parse_tag("  \n\t" + REAL).attrs["from"], "t2c")

    def test_up09_escaped_characters_are_unescaped(self):
        tag = parse_tag('<herdr-assistant from="t1" space="a &quot;b&quot; &lt;c&gt; &amp;amp; d">x</herdr-assistant>')
        self.assertEqual(tag.attrs["space"], 'a "b" <c> &amp; d')

    def test_up09_a_greater_than_sign_inside_a_value_does_not_end_the_tag(self):
        tag = parse_tag('<herdr-assistant from="a>b/t3" machine="m">x</herdr-assistant>')
        self.assertEqual((tag.attrs["from"], tag.attrs["machine"]), ("a>b/t3", "m"))

    def test_up09_odd_spacing_newlines_tabs_and_single_quotes(self):
        tag = parse_tag("<herdr-assistant\n  from = 't1'\tmachine=\"m\"\n  space=\"\"\n>x")
        self.assertEqual(tag.attrs, {"from": "t1", "machine": "m", "space": ""})

    def test_up09_attribute_names_are_case_insensitive(self):
        self.assertEqual(parse_tag('<herdr-assistant FROM="t1" Space="x">').attrs, {"from": "t1", "space": "x"})

    def test_up09_a_repeated_attribute_is_reported_and_the_first_value_kept(self):
        tag = parse_tag('<herdr-assistant from="t1" space="a" from="t2" FROM="t3">x')
        self.assertEqual(tag.attrs["from"], "t1")
        self.assertEqual(tag.repeated, ("from",))

    def test_up09_a_second_tag_in_the_text_is_not_read(self):
        tag = parse_tag('<herdr-assistant from="t1">see <herdr-assistant from="t9" space="x">hi</herdr-assistant>')
        self.assertEqual(tag.attrs, {"from": "t1"})

    def test_up09_a_multi_line_text_after_the_header_is_not_part_of_it(self):
        tag = parse_tag('<herdr-assistant from="t1" space="">line one\nline two with from="t9"\n</herdr-assistant>')
        self.assertEqual(tag.attrs, {"from": "t1", "space": ""})

    def test_up09_a_header_that_never_closes_is_incomplete(self):
        for text in ('<herdr-assistant from="t1', '<herdr-assistant from="t1" space="x', '<herdr-assistant '):
            with self.subTest(text=text):
                self.assertFalse(parse_tag(text).complete)

    def test_up09_a_value_without_quotes_and_a_bare_attribute(self):
        tag = parse_tag("<herdr-assistant from=t1 can-reply>x")
        self.assertEqual(tag.attrs, {"from": "t1", "can-reply": ""})

    def test_up12_a_plain_hc_send_text_is_not_a_tag(self):
        self.assertIsNone(parse_tag("please look at the build, thanks"))


class SenderAddressTests(unittest.TestCase):
    def machines(self, local=("home-mac",)):
        return receive.machines_from_reach(REACH, set(local))

    def address(self, frm, machine, **kw):
        return sender_address(frm, machine, self.machines(**kw))

    def test_who18_a_local_sender_is_the_bare_terminal(self):
        self.assertEqual(self.address("t1bn", "home-mac"), "t1bn")

    def test_up15_a_remote_core_name_prefix_is_mapped_to_the_link_name(self):
        self.assertEqual(self.address("east-agent/t1", "east-agent"), "box-east/t1")

    def test_up15_a_link_name_prefix_is_kept(self):
        self.assertEqual(self.address("box-east/t1", "east-agent"), "box-east/t1")

    def test_up15_a_route_prefix_starting_with_a_known_link_is_kept(self):
        self.assertEqual(self.address("a>b/t3", "far-box"), "a>b/t3")

    def test_up15_a_machine_that_cannot_be_mapped_is_unresolvable(self):
        for frm, machine in (("elsewhere/t1", "elsewhere"), ("x>y/t1", "y"), ("t1", "elsewhere")):
            with self.subTest(frm=frm), self.assertRaises(Unresolvable):
                self.address(frm, machine)

    def test_up15_on_the_remote_side_both_of_its_names_mean_local(self):
        for machine in ("east-agent", "box-east"):
            with self.subTest(machine=machine):
                self.assertEqual(self.address("t1", machine, local=("box-east", "east-agent")), "t1")
        self.assertEqual(self.address("east-agent/t1", "east-agent", local=("box-east", "east-agent")), "t1")

    def test_up15_a_prefix_that_contradicts_the_machine_attribute_is_unresolvable(self):
        with self.assertRaises(Unresolvable):
            self.address("box-east/t1", "home-mac")

    def test_up15_a_missing_machine_attribute_is_read_as_local_for_a_bare_from(self):
        self.assertEqual(self.address("t1bn", ""), "t1bn")

    def test_up09_a_from_that_is_not_a_terminal_is_unresolvable(self):
        for frm in ("", "../x", "t1 t2", "a/b/c d", "/"):
            with self.subTest(frm=frm), self.assertRaises(Unresolvable):
                self.address(frm, "home-mac")

    def test_up15_reach_data_of_an_unexpected_shape_maps_nothing(self):
        machines = receive.machines_from_reach({"machines": "nope"}, {"home-mac"})
        with self.assertRaises(Unresolvable):
            sender_address("east-agent/t1", "east-agent", machines)
        self.assertEqual(sender_address("t1", "home-mac", machines), "t1")


if __name__ == "__main__":
    unittest.main()
