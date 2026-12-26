"""~/.config/herdr-projects/sidebar.json, the sidebar's settings (SB-19, docs/projects/sidebar-contract.md section 10): T-SB-24, Python half.

The mod reads the file (settings.js); `hp doctor` judges it with the same rules. Both run test/projects/fixtures/sidebar-settings."""
import json
import os
import re
import unittest

from hp import sidebar
from projects.support import fixtures

DIR = os.path.join(fixtures.FIX, "sidebar-settings")


def cases():
    out = []
    for name in sorted(os.listdir(DIR)):
        if name.endswith(".expected.json"):
            case = name[:-len(".expected.json")]
            with open(os.path.join(DIR, case + ".json"), encoding="utf-8") as f, open(os.path.join(DIR, name), encoding="utf-8") as g:
                out.append((case, json.load(f)["text"], json.load(g)))
    return out


class Golden(unittest.TestCase):
    def test_t_sb_24_every_case_has_both_files(self):
        self.assertGreaterEqual(len(cases()), 17)
        for name in os.listdir(DIR):
            if not name.endswith(".expected.json"):
                self.assertIn(name[:-len(".json")] + ".expected.json", os.listdir(DIR))

    def test_t_sb_24_the_settings_and_the_problems_equal_the_goldens(self):
        for case, text, expected in cases():
            with self.subTest(case=case):
                settings, problems = sidebar.read_settings(text)
                self.assertEqual(settings, expected["settings"])
                self.assertEqual(sorted(problems), sorted(expected["problems"]))

    def test_t_sb_24_a_file_over_one_mib_is_not_read_and_nothing_raises(self):
        big = '{"combined": false}' + " " * sidebar.LIMIT
        self.assertEqual(sidebar.read_settings(big), (sidebar.SETTINGS, ["it is over 1 MiB"]))
        deep = "[" * 100000
        self.assertEqual(sidebar.read_settings(deep), (sidebar.SETTINGS, ["it is not JSON"]))
        for odd in (5, b"{}", [], {}):
            self.assertEqual(sidebar.read_settings(odd)[0], sidebar.SETTINGS)

    def test_t_sb_24_the_defaults_are_not_shared_between_calls(self):
        first, _ = sidebar.read_settings(None)
        first["combined"] = False
        self.assertIs(sidebar.read_settings(None)[0]["combined"], True)


class OneTruth(unittest.TestCase):
    def mod(self, name):
        with open(os.path.join(fixtures.MOD, name), encoding="utf-8") as f:
            return f.read()

    def test_t_sb_25_mod_json_and_its_schema_hold_no_settings(self):
        """mod.json is code that skepr update overwrites; a setting there would be lost (Q-43)."""
        self.assertNotIn("settings", json.loads(self.mod("mod.json")))
        self.assertNotIn("settings", json.loads(self.mod("mod.schema.json"))["properties"])

    def test_t_sb_25_the_twins_know_the_same_settings_and_defaults(self):
        """settings.js DEFAULTS and sidebar.SETTINGS: a key only one of them knows is "not a setting" to the other (hp doctor)."""
        block = re.search(r"DEFAULTS = Object\.freeze\(\{(.*?)\}\)", self.mod("settings.js"), re.S).group(1)
        js = {k: v == "true" for k, v in re.findall(r"(\w+): (true|false),", block)}
        self.assertEqual(js, sidebar.SETTINGS)
        old = re.search(r"RETIRED = \[(.*?)\]", self.mod("settings.js")).group(1)
        self.assertEqual(re.findall(r'"(\w+)"', old), list(sidebar.RETIRED))
        self.assertIs(sidebar.SETTINGS["machine_tags"], False)  # SB-57: the machine tag, off until the person turns it on
        self.assertIs(sidebar.SETTINGS["project_scope"], False)  # SB-52: the chip strip, off until the person turns it on


if __name__ == "__main__":
    unittest.main()
