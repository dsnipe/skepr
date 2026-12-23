"""Rendering of role blocks (docs/projects/09b 8.1, 09a 5.1.4): substitution, escaping, sha, format."""
import hashlib
import re
import unittest

from hp import render


class FillTests(unittest.TestCase):
    def test_pr4_known_placeholders_are_replaced(self):
        self.assertEqual(render.fill("hello {{project}} and {{project}}", {"project": "demo"}), "hello demo and demo")

    def test_pr4_an_unknown_placeholder_is_an_error(self):
        with self.assertRaises(render.RenderError):
            render.fill("hello {{nope}}", {"project": "demo"})

    def test_pr4_a_value_that_looks_like_a_placeholder_is_kept_literally_and_never_expanded(self):
        self.assertEqual(render.fill("hello {{project}}", {"project": "{{hp_path}}", "hp_path": "X"}), "hello {{hp_path}}")

    def test_pr4_a_stray_double_brace_in_the_template_is_an_error(self):
        with self.assertRaises(render.RenderError):
            render.fill("hello {{ not a name }}", {"project": "demo"})

    def test_pr8_special_characters_cannot_inject_tags(self):
        self.assertEqual(render.escape('A "B" <x></hp-role> & y'), 'A "B" &lt;x&gt;&lt;/hp-role&gt; &amp; y')

    def test_pr8_fill_escapes_values_but_not_the_template(self):
        out = render.fill("<b>{{lead_name}}</b>", {"lead_name": "<i>"})
        self.assertEqual(out, "<b>&lt;i&gt;</b>")

    def test_pr15_the_same_input_renders_the_same_bytes(self):
        values = {"project": "demo"}
        self.assertEqual(render.fill("x {{project}}", values), render.fill("x {{project}}", values))


class FrontmatterTests(unittest.TestCase):
    def test_pr1_frontmatter_is_split_off(self):
        meta, body = render.split_frontmatter("---\nname: lead\ndescription: d e\n---\nBody\n")
        self.assertEqual(meta, {"name": "lead", "description": "d e"})
        self.assertEqual(body, "Body\n")

    def test_pr10_no_frontmatter_gives_empty_meta(self):
        self.assertEqual(render.split_frontmatter("Body\n"), ({}, "Body\n"))


class BlockTests(unittest.TestCase):
    def test_hk_ss_6_block_format_and_sha(self):
        block = render.make_block("demo", "lead", "Body text.")
        text = render.REPLACE_LINE + "\n\nBody text."
        sha = hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]
        self.assertEqual(block, '<hp-role v="1" project="demo" role="lead" sha="%s">\n%s\n</hp-role>' % (sha, text))

    def test_hk_ss_6_first_line_tells_to_replace_an_earlier_block(self):
        self.assertEqual(render.REPLACE_LINE, "This block replaces any earlier hp-role block in this conversation.")
        self.assertTrue(render.make_block("demo", "member", "x").splitlines()[1] == render.REPLACE_LINE)

    def test_hk_ss_10_a_changed_text_changes_the_sha(self):
        sha = lambda b: re.search(r'sha="([0-9a-f]{8})"', b).group(1)
        self.assertNotEqual(sha(render.make_block("demo", "lead", "a")), sha(render.make_block("demo", "lead", "b")))
        self.assertEqual(sha(render.make_block("demo", "lead", "a")), sha(render.make_block("demo", "lead", "a")))


if __name__ == "__main__":
    unittest.main()
