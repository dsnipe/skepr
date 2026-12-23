"""hp sidebar plan (docs/projects/09b 9.1, SB-1): read-only; the same golden fixtures as the contract helper (T-SB-01, T-SB-02, T-SB-04, T-SB-07)."""
import hashlib
import json
import os
import unittest

from projects.integration.test_cli import CliCase
from projects.support import fixtures
from projects.unit.test_sidebar import cases

STAR, WRENCH = "⭐", "🔧"


def tree_hashes(root):
    out = {}
    for base, _dirs, files in os.walk(root):
        for name in files:
            path = os.path.join(base, name)
            with open(path, "rb") as f:
                out[os.path.relpath(path, root)] = hashlib.sha256(f.read()).hexdigest()
    return out


class PlanGolden(CliCase):
    def test_t_sb_01_every_fixture_gives_the_golden_leads_through_the_cli(self):
        for case, text, machine, icons in cases():
            if not machine:         # "no machine anywhere" cannot be asked of the CLI: it falls back to the core name
                continue
            with self.subTest(case=case):
                self.put_projects(text, raw=True)
                done = self.hp("sidebar", "plan", "--json", HP_MACHINE=machine)
                self.assertIn(done.returncode, (0, 4, 5), done.stderr)
                data = json.loads(done.stdout)
                self.assertEqual(data["schema"], 1)
                self.assertEqual(data["leads"], icons)

    def test_t_sb_01_a_file_over_1_mib_gives_nothing(self):
        text = json.dumps({"version": 1, "machine": "m", "projects": {"p": {"lead": "sp1"}}})
        self.put_projects(text + " " * (1024 * 1024 + 10), raw=True)
        done = self.hp("sidebar", "plan", "--json")
        data = json.loads(done.stdout)
        self.assertEqual((data["leads"], data["status"], done.returncode), ({}, "too-large", 4))

    def test_a_multibyte_file_over_the_limit_is_too_large_not_broken(self):
        self.put_projects('{"version": 1, "projects": {}, "x": "' + "é" * (2 * 1024 * 1024) + '"}', raw=True)
        data = json.loads(self.hp("sidebar", "plan", "--json").stdout)
        self.assertEqual(data["status"], "too-large")

    def test_the_projects_flag_reads_another_file(self):
        path = os.path.join(self._tmp.name, "other.json")
        with open(path, "w", encoding="utf-8") as f:
            f.write(fixtures.project_text("star"))
        data = json.loads(self.hp("sidebar", "plan", "--json", "--projects", path, HP_MACHINE="x").stdout)
        self.assertEqual(data["leads"], {"%s/%s" % (fixtures.MACHINE, fixtures.AMBER): STAR})


class PlanTabLead(CliCase):
    """HP-17 (SB-9): a tab lead gives a lead object {space, tab, icon}; bare leads stay as they were."""

    def plan(self, name, *args, **env):
        self.put_projects(name)
        done = self.hp("sidebar", "plan", *args, **env)
        return done, (json.loads(done.stdout) if "--json" in args else None)

    def test_sb9_json_prints_the_lead_as_space_tab_icon(self):                              # T-LT-153
        done, data = self.plan("tab-lead", "--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        project = data["projects"][0]
        self.assertEqual(project["lead"], {"space": "%s/%s" % (fixtures.MACHINE, fixtures.SITE), "tab": "Coordinator", "icon": STAR})
        self.assertEqual((project["slug"], project["icon"], project["space_name"]), ("apricot", STAR, "apricot-site"))
        self.assertEqual(data["leads"], {"%s/%s" % (fixtures.MACHINE, fixtures.SITE): STAR})

    def test_sb9_text_names_the_tab_and_the_space(self):                                    # T-LT-154
        done, _ = self.plan("tab-lead")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn('apricot  lead tab "Coordinator" in space %s/%s  icon %s  status active' % (fixtures.MACHINE, fixtures.SITE, STAR),
                      done.stdout)
        self.assertIn("set the icon of space apricot-site to %s" % STAR, done.stdout)

    def test_sb9_a_bare_lead_keeps_its_old_shape(self):                                     # T-LT-155
        done, data = self.plan("star", "--json")
        self.assertEqual(data["projects"][0]["lead"], "%s/%s" % (fixtures.MACHINE, fixtures.AMBER))
        self.assertNotIn("tab", data["projects"][0])

    def test_sb9_an_unreadable_tab_lead_is_skipped_not_a_crash(self):
        done, data = self.plan("tab-lead-no-hash", "--json")
        self.assertEqual((data["projects"], data["leads"], done.returncode), ([], {}, 0))

    def test_sb9_plan_writes_nothing(self):
        self.put_projects("tab-lead")
        before = tree_hashes(self.home)
        self.hp("sidebar", "plan", PYTHONDONTWRITEBYTECODE="1")      # a real hp process keeps warm bytecode under HOME (M3.3): not what is measured here
        self.assertEqual(tree_hashes(self.home), before)


class PlanContent(CliCase):
    def plan(self, name, *args, **env):
        self.put_projects(name)
        done = self.hp("sidebar", "plan", *args, **env)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def test_t_sb_01_text_has_the_lead_the_icon_and_the_one_time_instruction(self):
        out = self.plan("star")
        self.assertIn("%s/%s" % (fixtures.MACHINE, fixtures.AMBER), out)
        self.assertIn("set the icon of space Amber to %s in the sidebar menu; the Herdr window draws it from projects.json" % STAR, out)
        self.assertIn("spaces-chat.icons", out)

    def test_t_sb_01_a_custom_icon_and_a_paused_project_keep_their_icon(self):
        self.put_projects(json.dumps({"version": 1, "machine": "m", "projects": {
            "a": {"status": "paused", "icon": WRENCH, "lead": "sp1", "members": []}}}), raw=True)
        done = self.hp("sidebar", "plan")
        self.assertIn("set the icon of space sp1 to %s in the sidebar menu" % WRENCH, done.stdout)
        row = json.loads(self.hp("sidebar", "plan", "--json").stdout)["projects"][0]
        self.assertEqual((row["slug"], row["status"], row["lead"], row["icon"]), ("a", "paused", "m/sp1", WRENCH))

    def test_t_sb_04_a_remote_lead_keeps_its_machine(self):
        self.put_projects(fixtures.project_text("remote-side"), raw=True)
        data = json.loads(self.hp("sidebar", "plan", "--json", HP_MACHINE="here").stdout)
        for lead in data["leads"]:
            self.assertIn("/", lead)

    def test_a_missing_file_is_nothing_to_draw_and_exit_0(self):
        done = self.hp("sidebar", "plan", "--json")
        data = json.loads(done.stdout)
        self.assertEqual((done.returncode, data["status"], data["leads"]), (0, "missing", {}))
        self.assertIn("no projects.json", self.hp("sidebar", "plan").stdout)

    def test_an_unusable_file_says_so_and_exits_4_or_5(self):
        self.put_projects('{"version": 2, "projects": {}}', raw=True)
        done = self.hp("sidebar", "plan")
        self.assertEqual(done.returncode, 5)
        self.assertIn("nothing extra", done.stdout)
        self.put_projects("{", raw=True)
        self.assertEqual(self.hp("sidebar", "plan").returncode, 4)

    def test_usage_errors_are_code_2(self):
        self.put_projects("star")
        self.assertEqual(self.hp("sidebar", "plan", "--json").returncode, 0)
        self.assertEqual(self.hp("sidebar").returncode, 2)
        self.assertEqual(self.hp("sidebar", "export").returncode, 2)


class ReadOnly(CliCase):
    def test_t_sb_07_nothing_is_written_anywhere_under_home_and_shared_json_is_byte_identical(self):
        self.put_projects("star")
        app = os.path.join(self.home, ".config", "herdr-app")
        os.makedirs(app)
        shared = os.path.join(app, "shared.json")
        with open(shared, "w", encoding="utf-8") as f:
            f.write('{"spaces-chat": {"icons": {}}}')
        before = tree_hashes(self.home)
        mtime = os.stat(shared).st_mtime_ns
        for args in (("--json",), (), ("--no-cache",)):
            self.assertEqual(self.hp("sidebar", "plan", *args, PYTHONDONTWRITEBYTECODE="1").returncode, 0)      # (see PlanTabLead)
        self.assertEqual(tree_hashes(self.home), before)
        self.assertEqual(os.stat(shared).st_mtime_ns, mtime)

    def test_t_sb_02_no_write_channel_the_cli_only_prints(self):
        self.put_projects("star")
        self.hp("sidebar", "plan")
        self.assertFalse([c for c in self.calls() if "tell-assistant" in c or " run " in c])


if __name__ == "__main__":
    unittest.main()
