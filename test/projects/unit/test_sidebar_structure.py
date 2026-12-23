"""The project structure of the sidebar, stage 2 (docs/projects/sidebar-contract.md section 8): T-SB-03 (unit half).

project_groups(text, machine, ids) is the Python twin of projectGroups of mods/projects-sidebar/project-groups.js;
both run the golden fixtures in test/projects/fixtures/sidebar-structure.
"""
import json
import os
import unittest

from hp import projectops, sidebar, stale
from projects.support import fixtures

DIR = os.path.join(fixtures.FIX, "sidebar-structure")


def cases():
    out = []
    for name in sorted(os.listdir(DIR)):
        if name.endswith(".expected.json"):
            case = name[:-len(".expected.json")]
            with open(os.path.join(DIR, case + ".json"), encoding="utf-8") as f:
                text = f.read()
            with open(os.path.join(DIR, name), encoding="utf-8") as f:
                out.append((case, text, json.load(f)))
    return out


class Golden(unittest.TestCase):
    def test_every_case_has_both_files_and_the_set_is_not_empty(self):
        names = set(os.listdir(DIR))
        self.assertGreaterEqual(len(cases()), 20)
        for name in names:
            if not name.endswith(".expected.json"):
                self.assertIn(name[:-len(".json")] + ".expected.json", names, name)

    def test_t_sb_03_project_groups_equals_the_golden_for_every_fixture(self):
        for case, text, exp in cases():
            with self.subTest(case=case):
                got = sidebar.project_groups(text, exp["machine"], exp["ids"], exp.get("window"))
                self.assertEqual(got, {"groups": exp["groups"], "ungrouped": exp["ungrouped"], "layout": exp["layout"]})

    def test_t_sb_03_lead_marks_equals_the_golden_for_every_fixture(self):
        for case, text, exp in cases():
            with self.subTest(case=case):
                self.assertEqual(sidebar.lead_marks(text, exp["machine"]), exp["marks"])

    def test_the_case_names_the_contract_lists_exist(self):
        wanted = {"one-project", "two-projects", "real-shape", "paused", "remote-member", "member-missing", "lead-missing", "tab-lead-remote", "one-space-with-lead-tab",
                  "space-in-two-projects", "empty-members", "one-space-no-lead", "leadless-two-spaces", "leadless-three-spaces", "leadless-one-space-in-window", "leadless-and-led", "leadless-paused-with-tab-ref", "tab-name-normalised", "broken-syntax", "empty-file", "version-2", "root-array"}
        self.assertLessEqual(wanted, {c[0] for c in cases()})


class Fallback(unittest.TestCase):
    def nothing(self, ids):
        return {"groups": [], "ungrouped": ids, "layout": [{"id": i} for i in ids]}

    def test_bad_inputs_give_no_groups_and_never_raise(self):
        for bad in (None, 5, {}, [], "", "  ", "{", "NaN", "[]", "null"):
            self.assertEqual(sidebar.project_groups(bad, "m", ["m/s1"]), self.nothing(["m/s1"]))
        one = '{"version":1,"machine":"m","projects":{"a":{"lead":"s1","members":["s2"]}}}'
        for bad_ids in (None, "x", 5, {}):
            self.assertEqual(sidebar.project_groups(one, "m", bad_ids), self.nothing([]))

    def test_a_file_over_1_mib_gives_no_groups(self):
        one = '{"version":1,"machine":"m","projects":{"a":{"lead":"s1","members":["s2"]}}}'
        ids = ["m/s1", "m/s2"]
        self.assertEqual(len(sidebar.project_groups(one + " " * (1048576 - len(one)), "x", ids)["groups"]), 1)
        self.assertEqual(sidebar.project_groups(one + " " * (1048577 - len(one)), "x", ids), self.nothing(ids))

    def test_a_window_that_cannot_be_used_is_no_window(self):
        one = '{"version":1,"machine":"m","projects":{"a":{"lead":"s1","members":["s2"]}}}'
        ids = ["m/s1", "m/s2"]
        plain = sidebar.project_groups(one, "x", ids)
        for bad in (None, 5, "x", [], {}, {"rows": "x"}, {"rows": [None, 5, [], [7, "a", "b"], ["m/s1", None, None], ["m/s2"]], "complete": True}):
            self.assertEqual(sidebar.project_groups(one, "x", ids, bad), plain, bad)

    def test_file_inputs_is_what_stale_reads_from_a_good_file(self):                    # one identity input, not two readings
        data = {"version": 1, "machine": "m", "home": ["sp6"], "names": {"sp1": "A"}, "folders": {"m/sp1": "/a", "sp2": ""},
                "projects": {"shop": {"lead": "tab:sp1#Boss", "members": ["sp2", "far/sp3"], "links": [{"from": "space:sp4", "to": "tab:sp5#t"}]}}}
        doc = projectops.Doc(json.loads(json.dumps(data)), "m")
        recorded, holders = stale._inputs(doc)
        got = sidebar.file_inputs(data, lambda: "m")
        self.assertEqual({k: set(v) for k, v in got[0].items()}, recorded)
        self.assertEqual({k: set(v) for k, v in got[1].items()}, holders)
        self.assertEqual((got[2], got[3]), (stale._recorded(doc), stale.recorded_folders(doc)))

    def test_the_input_list_is_not_changed(self):
        ids = ["m/s2", "m/s1"]
        sidebar.project_groups('{"version":1,"machine":"m","projects":{"a":{"lead":"s1"}}}', "x", ids)
        self.assertEqual(ids, ["m/s2", "m/s1"])

    def test_a_machine_function_is_asked_only_when_a_bare_id_needs_it(self):
        asked = []
        text = '{"version":1,"projects":{"a":{"lead":"box/s1","members":[]}}}'
        sidebar.project_groups(text, lambda: asked.append(1) or "m", ["box/s1"])
        self.assertEqual(asked, [])


if __name__ == "__main__":
    unittest.main()
