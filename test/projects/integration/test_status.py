"""hp status (docs/projects/09b CLI-26, HP-20 R6): cheap, read-only, names not ids, a slow space is "unknown" and never fails the command."""
import json
import os

from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.fixtures import SITE, INFRA
from projects.support.sandbox import SandboxTestCase

BASE = "/Users/robin/Code/Acme Vendors/"
SITE_DIR, INFRA_DIR, AMBER_DIR = BASE + "apricot-site", BASE + "apricot-infra", BASE + "Amber"


class StatusCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.sc = {"data": {"task_list_all": fixtures.task_listing("member-started")}}
        self.write_scenario()

    def write_scenario(self):
        self.scenario(**self.sc)

    def status(self, *args, **env):
        return self.hp("status", *args, **env)

    def folder_calls(self):
        return [c for c in self.calls() if c.startswith("herdr-task list")]


class Picture(StatusCase):
    def test_cli26_a_project_with_a_lead_shows_names_counts_and_the_first_tasks(self):        # T-ST-1
        self.put_projects("star")
        done = self.status()
        self.assertEqual(done.returncode, 0, done.stderr)
        out = done.stdout
        self.assertIn("Project apricot", out)
        self.assertIn("Lead: the Assistant of Amber", out)
        self.assertIn("News: nothing waiting", out)
        self.assertRegex(out, r"apricot-site\s+needs-you 0, ready 1, working 1, failed 0")
        self.assertRegex(out, r"APS-80\s+ready")
        self.assertRegex(out, r"apricot-infra\s+needs-you 0, ready 0, working 1, failed 0")
        self.assertNotIn("sp21d8c906", out)                                                  # names, not ids

    def test_cli26_needs_you_tasks_come_first_and_at_most_three_are_listed(self):             # T-ST-2
        listing = fixtures.task_listing("needs")
        tasks = listing[0]["tasks"]
        for n, status in enumerate(("working", "working", "failed", "ready"), start=90):
            tasks.append(dict(tasks[0], ref="APS-%d" % n, id=n, status=status, title="Task %d" % n))
        self.sc["data"]["task_list_all"] = listing
        self.write_scenario()
        self.put_projects("star")
        out = self.status().stdout.splitlines()
        start = [i for i, l in enumerate(out) if l.startswith("  apricot-site")][0]
        site = [l for l in out[start + 1:start + 5] if l.startswith("      ")]
        self.assertEqual(len(site), 3)
        self.assertRegex(site[0], r"APS-78\s+needs-you")
        self.assertRegex(site[1], r"APS-92\s+failed")
        self.assertRegex(site[2], r"APS-93\s+ready")

    def test_cli26_a_long_title_is_cut(self):                                                  # T-ST-3
        listing = fixtures.task_listing("needs")
        listing[0]["tasks"][1]["title"] = "x" * 200
        self.sc["data"]["task_list_all"] = listing
        self.write_scenario()
        self.put_projects("star")
        line = [l for l in self.status().stdout.splitlines() if "APS-78" in l][0]
        self.assertLess(len(line), 90)
        self.assertTrue(line.endswith("…"))

    def test_cli26_it_is_cheap_one_call_per_folder_and_never_list_all(self):                  # T-ST-4
        self.put_projects("star")
        self.status()
        calls = self.folder_calls()
        self.assertEqual(sorted(calls), sorted("herdr-task list --folder " + d for d in (SITE_DIR, INFRA_DIR, AMBER_DIR)))
        self.assertEqual([c for c in self.calls() if "--all" in c and c.startswith("herdr-task list")], [])
        self.assertEqual([c for c in self.calls() if c.startswith(("hc send", "hc run", "herdr-task tell"))], [])

    def test_cli26_a_named_project_asks_only_its_own_folders(self):                            # T-ST-5
        self.put_projects("two-projects")
        done = self.status("apricot")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertNotIn("Project second", done.stdout)
        self.assertLess(len(self.folder_calls()), 4)

    def test_cli26_the_project_may_be_named_by_its_title_and_an_unknown_one_is_a_usage_error(self):   # T-ST-6
        self.put_projects("star")
        self.assertEqual(self.status("Apricot").returncode, 0)
        done = self.status("nope")
        self.assertEqual(done.returncode, 2)
        self.assertIn("no project 'nope'", done.stderr)
        self.assertIn("apricot", done.stderr)


class Unknowns(StatusCase):
    def test_cli26_a_folder_that_fails_is_unknown_and_the_command_still_succeeds(self):       # T-ST-10
        self.put_projects("star")
        self.sc["commands"] = {"herdr-task list --folder " + SITE_DIR: {"exit": 1, "stderr": "boom"}}
        self.write_scenario()
        done = self.status()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"apricot-site\s+unknown \(not answered\)")
        self.assertRegex(done.stdout, r"apricot-infra\s+needs-you 0")

    @real_process("the adapter's own subprocess timeout against a slow folder")
    def test_cli26_a_slow_folder_is_unknown_timed_out_and_the_others_are_shown(self):         # T-ST-11
        self.put_projects("star")
        self.sc["delays"] = {"herdr-task list --folder " + INFRA_DIR: 2.5}
        self.write_scenario()
        done = self.status(HP_TIMEOUT="0.8", HP_MACHINE=fixtures.MACHINE)      # no `hc server status` call that could share the margin
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"apricot-infra\s+unknown \(timed out\)")
        self.assertRegex(done.stdout, r"apricot-site\s+needs-you 0")

    def test_cli26_a_space_of_another_machine_is_unknown(self):                               # T-ST-12
        self.put_projects("remote")
        out = self.status().stdout
        self.assertIn("away (another machine)", out)         # HP-39: away, never "unknown" or "closed"

    def test_cli26_without_the_machine_name_every_space_is_unknown_and_the_command_answers(self):   # T-ST-28
        self.put_projects("star")
        self.sc["commands"] = {"hc server status": {"exit": 1, "stderr": "no core"}}
        self.write_scenario()
        done = self.status()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.count("unknown (not answered)"), 3)
        self.assertEqual(self.folder_calls(), [])

    def test_cli26_garbage_from_a_folder_is_unknown_too(self):                                # T-ST-13
        self.put_projects("star")
        self.sc["commands"] = {"herdr-task list --folder " + SITE_DIR: {"stdout": "[1, 2]"}}
        self.write_scenario()
        self.assertRegex(self.status().stdout, r"apricot-site\s+unknown \(unexpected answer\)")


class Shapes(StatusCase):
    def test_cli26_a_lead_less_project_is_listed_without_a_lead_or_news(self):                # T-ST-20
        self.put_projects("no-lead-two-spaces")
        out = self.status().stdout
        self.assertIn("Lead: none yet", out)
        self.assertNotIn("News:", out)
        self.assertRegex(out, r"apricot-site\s+needs-you 0, ready 1, working 1, failed 0")
        self.assertEqual(len(self.folder_calls()), 2)

    def test_cli26_a_tab_lead_names_the_tab_and_counts_the_digests_in_its_inbox(self):        # T-ST-21
        self.put_projects("tab-lead")
        os.makedirs(os.path.join(self.data, "state", "news", "lead-inbox"))
        with open(os.path.join(self.data, "state", "news", "lead-inbox", "apricot.json"), "w", encoding="utf-8") as f:
            json.dump({"next": 3, "digests": [{"id": 1, "ts": "2026-11-19T11:00:00Z", "text": "a"},
                                              {"id": 2, "ts": "2026-11-19T11:01:00Z", "text": "b"}]}, f)
        out = self.status().stdout
        self.assertIn('Lead: the person\'s own session in apricot-site, picked in the tab "Coordinator"', out)
        self.assertIn("News: 2 digests in the lead tab's inbox", out)

    def test_cli26_pending_events_of_a_space_lead_are_counted(self):                          # T-ST-22
        self.put_projects("star")
        os.makedirs(os.path.join(self.data, "state", "news"))
        pending = [{"key": "k", "ref": "APS-80", "member": "apricot-site", "word": "ready", "at": "2026-11-19T11:00:00Z"}]
        with open(os.path.join(self.data, "state", "news", "apricot.json"), "w", encoding="utf-8") as f:
            json.dump({"snapshot": {}, "folders": [], "pending": pending, "sent": {}, "attempts": 0}, f)
        self.assertIn("News: 1 event not sent yet", self.status().stdout)

    def test_cli26_a_paused_project_says_so(self):                                            # T-ST-23
        self.put_projects("paused")
        out = self.status().stdout
        self.assertIn("(paused)", out)
        self.assertIn("News: paused with the project", out)

    def test_cli26_a_project_without_spaces_and_no_file_are_handled(self):                   # T-ST-24
        self.put_projects("no-lead-no-members")
        self.assertIn("(no spaces)", self.status().stdout)
        os.unlink(self.projects_path)
        done = self.status()
        self.assertEqual(done.returncode, 0)
        self.assertIn("no projects in", done.stdout)

    def test_cli26_every_project_without_a_name(self):                                         # T-ST-25
        self.put_projects("leadless-and-led")
        out = self.status().stdout
        self.assertIn("Project group", out)
        self.assertIn("Project led", out)

    def test_cli26_json_has_the_same_data(self):                                              # T-ST-26
        self.put_projects("star")
        data = json.loads(self.status("--json").stdout)
        self.assertEqual(data["schema"], 1)
        project = data["projects"][0]
        self.assertEqual((project["slug"], project["status"]), ("apricot", "active"))
        self.assertEqual(project["lead"]["name"], "Amber")
        self.assertEqual(project["news"], {"paused": False, "events_waiting": 0, "digests_in_inbox": 0})
        spaces = {s["name"]: s for s in project["spaces"]}
        self.assertEqual(spaces["apricot-site"]["counts"], {"needs": 0, "ready": 1, "working": 1, "failed": 0})
        self.assertEqual(spaces["apricot-site"]["tasks"][0]["ref"], "APS-80")
        self.assertEqual(spaces["Amber"]["role"], "lead")

    def test_cli26_json_marks_an_unknown_space(self):                                         # T-ST-27
        self.put_projects("star")
        self.sc["commands"] = {"herdr-task list --folder " + SITE_DIR: {"exit": 1}}
        self.write_scenario()
        spaces = {s["name"]: s for s in json.loads(self.status("--json").stdout)["projects"][0]["spaces"]}
        self.assertEqual((spaces["apricot-site"]["state"], spaces["apricot-site"]["reason"]), ("unknown", "not answered"))
        self.assertEqual(spaces["apricot-infra"]["state"], "ok")
