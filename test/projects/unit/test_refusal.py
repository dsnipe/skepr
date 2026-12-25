import unittest

from hp import refusal
from hp.engine import Engine
from hp.resolve import Resolver
from projects.support import fixtures
from projects.support.fixtures import StubAdapter, MACHINE, AMBER, INFRA, SITE, HPSPACE
from projects.unit.test_rules import model, actor, space, tab

PATH = "~/.config/herdr-projects/projects.json"


def render(sender, recipient, recipient_actor=None, model_name="star"):
    m = model(model_name)
    adapter = StubAdapter()
    engine = Engine(adapter, m, Resolver(adapter, lambda: MACHINE, m), None)
    s = actor(sender, m)
    r = recipient_actor(m) if recipient_actor else actor(recipient, m)
    return refusal.build(engine, engine.decide(s, r), s, r, PATH)


class GoldenTests(unittest.TestCase):
    def assertGolden(self, built, name):
        self.assertEqual(built.text + "\n", fixtures.golden(name))

    def test_alw03_member_to_another_project_golden_1_hides_the_foreign_name(self):
        built = render("t18h", "t229", model_name="two-projects")
        self.assertGolden(built, "refusal-member-other-project")
        self.assertNotIn('"herdr-projects"', built.text)     # the foreign space name (the tool name is fine)
        self.assertNotIn("t229", built.text)
        self.assertNotIn(HPSPACE, built.text)                # nor its id
        self.assertIn("<target space id>", built.text)

    def test_alw08_tab_without_a_link_golden_2(self):
        self.assertGolden(render("t1bn", "t1v"), "refusal-tab-without-link")

    def test_alw04_lead_to_another_lead_golden_3(self):
        self.assertGolden(render("t1v", "t229", model_name="two-projects"), "refusal-lead-other-project")

    def test_alw21_four_parts_english_no_coordinator_word_and_the_soft_boundary_sentence(self):
        built = render("t18h", "t1cf")
        lines = built.text.splitlines()
        self.assertTrue(lines[0].startswith("herdr-projects: blocked. "))
        self.assertTrue(lines[1].startswith("Why: "))
        self.assertTrue(lines[2].startswith("You can message: "))
        self.assertEqual(lines[-1], "This is a guard against mistakes, not a security boundary.")
        self.assertNotIn("coordinator", built.text.replace('tab "Coordinator"', "").lower())    # a tab of the sender's space has that name
        self.assertIn("through their lead", built.why)

    def test_alw21_home_is_named_and_a_missing_home_assistant_is_never_mentioned(self):
        built = render("t18h", None, recipient_actor=lambda mm: space(fixtures.HOME, mm))
        self.assertEqual(built.rule, "deny:c")
        self.assertNotIn("no running", built.text)
        self.assertNotIn("not running", built.text)

    def test_alw22_sender_without_a_project_is_told_to_ask_for_a_project_or_home(self):
        built = render("t229", "t1v")
        self.assertIn("ask the person to add the sender to a project or to `home`", built.text)
        self.assertNotIn('{"from"', built.text)
        self.assertIn("belongs to project", built.why)

    def test_cli10_json_parts_are_non_empty_for_a_refusal(self):
        built = render("t18h", "t1cf")
        self.assertTrue(built.why and built.hint)

    def test_who11_unknown_caller_denied_by_policy_says_cannot_tell_who_you_are(self):
        m = model("unknown-deny")
        adapter = StubAdapter(terminals={"t9z": fixtures.label_fixture("unknown")}, hc_ls={"terminals": []})
        engine = Engine(adapter, m, Resolver(adapter, lambda: MACHINE, m), None)
        s = engine.resolver.resolve("t9z").actor
        r = actor("t1v", m)
        built = refusal.build(engine, engine.decide(s, r), s, r, PATH)
        self.assertIn("cannot tell who you are", built.text)
        self.assertIn("HP_AS", built.text)
        self.assertTrue(built.why and built.hint)


if __name__ == "__main__":
    unittest.main()
