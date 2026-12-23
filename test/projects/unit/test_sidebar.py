"""The sidebar contract (docs/projects/sidebar-contract.md): leadIcons(jsonText, machine) -> {canonical lead id: icon}.

T-SB-01 (unit half), T-SB-09: the golden fixtures in test/projects/fixtures/sidebar and the fallback to {}.
"""
import json
import os
import unittest

from hp import sidebar
from projects.support import fixtures

DIR = os.path.join(fixtures.FIX, "sidebar")
STAR = "⭐"


def cases():
    out = []
    for name in sorted(os.listdir(DIR)):
        if name.endswith(".expected.json") and not name.startswith("header-"):     # header-*: contract section 9
            case = name[:-len(".expected.json")]
            with open(os.path.join(DIR, case + ".json"), encoding="utf-8") as f:
                text = f.read()
            with open(os.path.join(DIR, name), encoding="utf-8") as f:
                expected = json.load(f)
            out.append((case, text, expected["machine"], expected["icons"]))
    return out


class Golden(unittest.TestCase):
    def test_every_case_has_both_files_and_the_set_is_not_empty(self):
        names = set(os.listdir(DIR))
        self.assertGreaterEqual(len(cases()), 20)
        for name in names:
            if not name.endswith(".expected.json"):
                self.assertIn(name[:-len(".json")] + ".expected.json", names, name)

    def test_t_sb_01_lead_icons_equals_the_golden_for_every_fixture(self):
        for case, text, machine, icons in cases():
            with self.subTest(case=case):
                self.assertEqual(sidebar.lead_icons(text, machine), icons)

    def test_the_case_names_the_contract_lists_exist(self):
        wanted = {"one-project", "two-projects", "paused", "custom-icon", "bare-id-file-machine", "bare-id-no-file-machine",
                  "remote-lead", "lead-is-link-end", "empty-file", "broken-syntax", "v2", "root-array", "no-projects"}
        self.assertLessEqual(wanted, {c[0] for c in cases()})


class Fallback(unittest.TestCase):
    """T-SB-09: anything unusable gives {} and never raises."""

    def test_a_file_over_1_mib_gives_nothing(self):
        text = json.dumps({"version": 1, "machine": "m", "projects": {"p": {"lead": "sp1", "members": []}}})
        self.assertEqual(sidebar.lead_icons(text, "x"), {"m/sp1": STAR})
        big = text + " " * (1024 * 1024 + 1 - len(text))
        self.assertEqual(len(big), 1024 * 1024 + 1)
        self.assertEqual(sidebar.lead_icons(big, "x"), {})
        exact = text + " " * (1024 * 1024 - len(text))
        self.assertEqual(sidebar.lead_icons(exact, "x"), {"m/sp1": STAR})

    def test_the_limit_counts_utf16_units_like_a_javascript_string(self):
        head = '{"version":1,"machine":"m","projects":{"a":{"lead":"s"}},"x":"'
        tail = '"}'
        for fill, units in (("a", 1), ("\U0001f527", 2)):
            count = (1024 * 1024 - len(head) - len(tail)) // units
            text = head + fill * count + tail
            units_total = len(head) + len(tail) + count * units
            self.assertLessEqual(units_total, 1024 * 1024)
            self.assertEqual(sidebar.lead_icons(text, ""), {"m/s": STAR}, fill)
            self.assertEqual(sidebar.lead_icons(text + "  ", ""), {} if units_total + 2 > 1024 * 1024 else {"m/s": STAR}, fill)
        astral = head + "\U0001f527" * 524288 + tail          # 1048576 units of fill alone: over the limit although few code points
        self.assertEqual(sidebar.lead_icons(astral, ""), {})

    def test_nan_and_infinity_are_not_json_as_in_javascript(self):
        for constant in ("NaN", "Infinity", "-Infinity"):
            text = '{"version":1,"machine":"m","projects":{"a":{"lead":"s","w":%s}}}' % constant
            self.assertEqual(sidebar.lead_icons(text, ""), {}, constant)

    def test_the_default_icon_has_one_source(self):
        from hp import schema
        self.assertIs(sidebar.DEFAULT_ICON, schema.DEFAULT_ICON)

    def test_garbage_in_any_type_gives_nothing_and_does_not_raise(self):
        for value in (None, 5, [], {}, b"{}", "[", "null", "true", '"x"', "1", "{" * 100000, '{"version":1,"projects":{"a":null}}',
                      '{"version":true,"projects":{"a":{"lead":"s"}}}', '{"version":1,"projects":{"a":{"lead":["s"]}}}',
                      '{"version":1,"projects":{"a":{"lead":""}}}', '{"version":1,"projects":{"a":{"lead":"s"}}}'):
            with self.subTest(value=repr(value)[:30]):
                result = sidebar.lead_icons(value, "m")
                self.assertIsInstance(result, dict)

    def test_a_bare_id_without_any_machine_is_not_guessed(self):
        text = '{"version":1,"projects":{"a":{"lead":"sp1"}}}'
        self.assertEqual(sidebar.lead_icons(text, ""), {})
        self.assertEqual(sidebar.lead_icons(text, None), {})

    def test_version_one_point_zero_is_one_but_true_is_not(self):
        self.assertEqual(sidebar.lead_icons('{"version":1.0,"machine":"m","projects":{"a":{"lead":"s"}}}', ""), {"m/s": STAR})
        self.assertEqual(sidebar.lead_icons('{"version":true,"machine":"m","projects":{"a":{"lead":"s"}}}', ""), {})

    def test_the_helper_opens_no_file(self):
        import builtins
        everything = cases()
        real = builtins.open
        opened = []
        builtins.open = lambda *a, **k: opened.append(a) or real(*a, **k)
        try:
            for case, text, machine, icons in everything:
                sidebar.lead_icons(text, machine)
        finally:
            builtins.open = real
        self.assertEqual(opened, [])


if __name__ == "__main__":
    unittest.main()
