"""hp sidebar plan --json prints the project structure of stage 2 as data (T-SB-03, docs/projects/sidebar-contract.md section 8).

The CLI cannot see the window: its structure is the one with every space the file names present, in file order (each
project: lead, then members). The golden fixtures in test/projects/fixtures/sidebar-structure hold the window-dependent cases;
here each golden group must show up with the same title, icon and lead, and its members in the same order.
"""
import json
import os
import unittest

from projects.integration.test_cli import CliCase
from projects.integration.test_project import ProjectCase
from projects.integration.test_project_stale import DEAD, StaleCase
from projects.support.fixtures import INFRA, SITE
from projects.support import fixtures
from projects.unit.test_sidebar_structure import DIR, cases


def fixture_text(name):
    with open(os.path.join(DIR, name + ".json"), encoding="utf-8") as f:
        return f.read()


class PlanStructure(CliCase):
    def plan(self, text, *args):
        self.put_projects(text, raw=True)
        done = self.hp("sidebar", "plan", *args, HP_MACHINE="local-core")
        self.assertIn(done.returncode, (0, 4, 5), done.stderr)
        return done

    def test_t_sb_03_every_golden_group_is_in_the_structure(self):
        for case, text, exp in cases():
            with self.subTest(case=case):
                data = json.loads(self.plan(text, "--json").stdout)
                structure = data["structure"]
                self.assertEqual(data["marks"], exp["marks"])
                if "window" in exp:             # an identity case (contract section 18): it depends on which spaces are open, which this
                    continue                    # test's structure does not (every named space taken as present)
                if data["status"] != "ok":
                    self.assertEqual(structure, {"groups": [], "ungrouped": [], "layout": []})
                    self.assertEqual(exp["groups"], [])
                    continue
                by_project = {g["project"]: g for g in structure["groups"]}
                for g in exp["groups"]:
                    mine = by_project[g["project"]]
                    self.assertEqual((mine["title"], mine["icon"]), (g["title"], g["icon"]))
                    self.assertEqual([i for i in mine["members"] if i in g["members"]], g["members"])
                    if g["lead"]:
                        self.assertEqual(mine["lead"], g["lead"])

    def test_t_sb_03_the_real_shape_is_one_group_with_the_lead_first(self):
        group = json.loads(self.plan(fixture_text("real-shape"), "--json").stdout)["structure"]["groups"][0]
        self.assertEqual((group["project"], group["title"], group["lead"]), ("apricot", "Apricot", {"space": "mac-a/spSite", "tab": "Coordinator"}))
        self.assertEqual(group["members"], ["mac-a/spInfra", "mac-a/spAmber"])

    def test_t_sb_03_the_text_output_lists_the_group(self):
        out = self.plan(fixture_text("real-shape")).stdout
        self.assertIn('group apricot (Apricot): lead tab "Coordinator" in space mac-a/spSite, members mac-a/spInfra, mac-a/spAmber', out)

    def test_t_sb_03_the_sources_do_not_mention_the_spaces_chat_sections(self):
        # SB-3: the structure comes from projects.json only; the pure modules know nothing of sections or shared state
        for path in (os.path.join(fixtures.MOD, "project-groups.js"),
                     os.path.join(fixtures.MOD, "lib", "hp", "sidebar.py")):
            with open(path, encoding="utf-8") as f:
                code = "\n".join(l for l in f.read().splitlines() if not l.lstrip().startswith(("//", "#")))
            for word in ("sections", "shared(", "shared.json"):
                self.assertNotIn(word, code, path)


class PlanSpaces(StaleCase):
    """`spaces`: what every recorded id means now, as hp's own rule says it, so that a person can compare it with the mod's rows
    (contract section 18, SB-48)."""

    def setUp(self):
        ProjectCase.setUp(self)

    def spaces(self, *env):
        done = self.hp("sidebar", "plan", "--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)["spaces"]

    def key(self, ident):
        return "%s/%s" % (self.read()["machine"], ident) if "/" not in ident else ident

    def test_sb48_a_reopened_space_has_its_live_id_and_a_live_one_its_own(self):                    # T-SB-57
        self.stale_file(folders=True)
        got = self.spaces()
        self.assertEqual(got[self.key(DEAD)], {"state": "reopened", "live": self.key(SITE)})
        self.assertEqual(got[self.key(INFRA)], {"state": "live", "live": self.key(INFRA)})

    def test_sb48_without_a_recorded_folder_it_is_closed_with_no_live_id(self):                     # T-SB-58
        self.stale_file(folders=False)
        self.assertEqual(self.spaces()[self.key(DEAD)], {"state": "closed", "live": None})

    def test_sb48_a_window_that_does_not_answer_is_unknown_and_the_plan_still_succeeds(self):       # T-SB-59
        self.stale_file(folders=True)
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        got = self.spaces()
        self.assertEqual({v["state"] for v in got.values()}, {"unknown"})

    def test_sb48_no_file_and_a_file_hp_refuses_give_an_empty_map_and_nothing_is_written(self):     # T-SB-60
        os.remove(self.projects_path)
        self.assertEqual(json.loads(self.hp("sidebar", "plan", "--json").stdout)["spaces"], {})
        self.put_projects('{"version": 2, "projects": {}}', raw=True)
        done = self.hp("sidebar", "plan", "--json")
        self.assertEqual(json.loads(done.stdout)["spaces"], {})
        self.stale_file(folders=True)
        before = self.raw()
        self.spaces()
        self.assertEqual((self.raw(), self.backups()), (before, []))

    def test_sb48_the_text_output_asks_the_window_nothing(self):                                    # T-SB-61
        self.stale_file(folders=True)
        self.hp("sidebar", "plan")
        self.assertNotIn("herdr-app", json.dumps(self.calls()))


if __name__ == "__main__":
    unittest.main()
