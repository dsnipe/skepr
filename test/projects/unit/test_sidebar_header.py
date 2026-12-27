"""The lead's waiting news as the project header reads it (docs/projects/sidebar-contract.md section 9): T-SB-14 (Python half).

The header model itself is JavaScript only (the CLI cannot see the window); what `hp sidebar plan --json` prints of it is
`news`, the digests that wait in each tab lead's inbox. The golden fixtures are test/projects/fixtures/sidebar/header-*.json.
"""
import json
import os
import tempfile
import unittest

from hp import sidebar
from hp.leadinbox import LeadInbox
from projects.support import fixtures

DIR = os.path.join(fixtures.FIX, "sidebar")
ONE = '{"digests":[{"id":1,"ts":"2026-11-22T10:00:00Z","text":"x"}]}'


def cases():
    out = []
    for name in sorted(os.listdir(DIR)):
        if name.startswith("header-") and name.endswith(".expected.json"):
            case = name[:-len(".expected.json")]
            with open(os.path.join(DIR, case + ".json"), encoding="utf-8") as f, open(os.path.join(DIR, name), encoding="utf-8") as g:
                out.append((case, json.load(f), json.load(g)))
    return out


class Golden(unittest.TestCase):
    def test_the_cases_are_there_and_each_has_both_files(self):
        self.assertGreaterEqual(len(cases()), 24)
        names = set(os.listdir(DIR))
        for name in names:
            if name.startswith("header-") and not name.endswith(".expected.json"):
                self.assertIn(name[:-len(".json")] + ".expected.json", names)

    def test_t_sb_14_the_news_of_every_case_equals_the_golden(self):
        for case, given, expected in cases():
            with self.subTest(case=case):
                text = json.dumps(given["projects"])
                news = {}
                for slug in sidebar.inbox_slugs(text, expected["machine"]):
                    count = sidebar.inbox_count(given.get("inbox", {}).get(slug))
                    if count:
                        news[slug] = count
                self.assertEqual(news, expected["news"])

    def test_t_sb_14_the_count_is_what_the_lead_inbox_itself_reads(self):
        """One truth: the sidebar counts what the lead's hook would deliver."""
        for case, given, _ in cases():
            for slug, text in (given.get("inbox") or {}).items():
                if text is None:
                    continue
                with self.subTest(case=case, slug=slug), tempfile.TemporaryDirectory() as tmp:
                    with open(os.path.join(tmp, "shop.json"), "w", encoding="utf-8") as f:
                        f.write(text)
                    self.assertEqual(len(LeadInbox(tmp).load("shop")), sidebar.inbox_count(text))


class Fallback(unittest.TestCase):
    def test_anything_unusable_is_0_and_never_raises(self):
        for bad in (None, 5, {}, [], "", " ", "{", "[]", "null", '{"digests":null}', '{"digests":[[]]}', "[" * 100000):
            self.assertEqual(sidebar.inbox_count(bad), 0)
        for bad in (None, 5, {}, [], "", " ", "{", "[]", "null", '{"version":2}'):
            self.assertEqual(sidebar.inbox_slugs(bad, "m"), [])

    def test_more_than_1_mib_is_not_read(self):
        self.assertEqual(sidebar.inbox_count(ONE + " " * (1048576 - len(ONE))), 1)
        self.assertEqual(sidebar.inbox_count(ONE + " " * (1048577 - len(ONE))), 0)

    def test_a_slug_that_is_no_file_name_is_left_out(self):
        text = json.dumps({"version": 1, "machine": "m", "projects": {s: {"lead": "tab:s#T"} for s in ("a", "..", "a/b", "B", "-a", "a\n")}})
        self.assertEqual(sidebar.inbox_slugs(text, "m"), ["a"])


if __name__ == "__main__":
    unittest.main()
