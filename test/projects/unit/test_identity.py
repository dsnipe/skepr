"""HP-39 (space identity, step I1): the one rule that says what a recorded space id is now (PJ-44).
The pure module lib/hp/identity.py runs the golden fixtures in test/projects/fixtures/space-identity (the format is plain JSON so a JS twin can
read the same files later)."""
import json
import os
import unittest

from hp import identity
from projects.support import fixtures

DIR = os.path.join(fixtures.FIX, "space-identity")


def cases():
    out = []
    for name in sorted(os.listdir(DIR)):
        if name.endswith(".expected.json"):
            case = name[:-len(".expected.json")]
            with open(os.path.join(DIR, case + ".json"), encoding="utf-8") as f:
                data = json.load(f)
            with open(os.path.join(DIR, name), encoding="utf-8") as f:
                out.append((case, data, json.load(f)))
    return out


def run(data):
    return identity.resolve({k: set(v) for k, v in data["recorded"].items()}, data["names"], data["folders"], [tuple(r) for r in data["live"]],
                            data["local"], data["complete"], {k: set(v) for k, v in data["holders"].items()}, data.get("machines"))


class Golden(unittest.TestCase):
    def test_t_id_00_every_case_has_both_files_and_there_are_enough(self):
        names = set(os.listdir(DIR))
        self.assertGreaterEqual(len(cases()), 15)
        for name in names:
            if not name.endswith(".expected.json"):
                self.assertIn(name[:-len(".json")] + ".expected.json", names, name)

    def test_t_id_01_resolve_equals_the_golden_for_every_fixture(self):                      # PJ-44, T-ID-01
        for case, data, exp in cases():
            with self.subTest(case=case):
                got = {k: v.to_dict() for k, v in run(data).items()}
                self.assertEqual(got, exp)

    def test_t_id_21_a_read_changes_nothing_it_was_given(self):
        for case, data, _exp in cases():
            before = json.dumps(data, sort_keys=True)
            run(data)
            self.assertEqual(json.dumps(data, sort_keys=True), before, case)

    def test_t_id_23_an_id_that_only_a_weaker_source_shows_is_open_and_never_a_candidate(self):                 # WHO-20, NEWS-33
        rec = {"m/sp1": {"shop"}, "m/sp9": {"shop"}}
        got = identity.resolve(rec, {"m/sp1": "Docs", "m/sp9": "Api"}, {"m/sp1": "/d", "m/sp9": "/a"}, [("m/sp2", "Other", "/o")], "m", True,
                               open_ids=["m/sp9", "m/sp3"])
        self.assertEqual((got["m/sp9"].state, got["m/sp9"].live), ("live", "m/sp9"))
        self.assertEqual(got["m/sp1"].state, "closed")                  # sp3 may have any name: it is not a candidate
        got = identity.resolve({"m/sp1": {"shop"}}, {"m/sp1": "Docs"}, {"m/sp1": "/d"}, [], "m", True, open_ids=["m/sp3"])
        self.assertEqual(got["m/sp1"].reason, "cannot-tell")             # no row of the window: still no list to judge by
        got = identity.resolve({"far/sp1": {"shop"}}, {"far/sp1": "Docs"}, {"far/sp1": "/d"}, [("m/sp2", "Other", "/o")], "m", True,
                               machines={"far": True}, open_ids=["far/sp3"])
        self.assertEqual(got["far/sp1"].reason, "cannot-tell")           # the window lists nothing of that machine yet

    def test_t_id_22_the_words_are_three_for_a_person(self):                                    # PJ-44
        self.assertEqual({identity.word(s) for s in ("live", "reopened", "closed", "ambiguous", "unknown")},
                         {"open", "reopened", "closed", "ambiguous", "away"})
        self.assertEqual(identity.word("unknown", "cannot-tell"), "cannot tell")
        self.assertEqual(identity.word("unknown", "away"), "away")
