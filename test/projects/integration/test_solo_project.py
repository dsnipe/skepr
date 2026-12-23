"""HP-17 addendum (E5): a one-space project without a lead through the hp command line: no role, no news, no star, no rules, peers says so."""
import json
import os

from projects.integration.test_news import NewsCase, t
from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, MACHINE, SITE
from projects.support.sandbox import SandboxTestCase



class SoloCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("solo-and-star")


class SoloRulesTests(SoloCase):
    def test_wh018_the_lone_space_resolves_outside_every_project(self):                       # T-LT-180
        done = self.hp("resolve-caller", "--json", terminal="t1cf")
        data = json.loads(done.stdout)
        self.assertEqual((done.returncode, data["kind"], data["role"], data["project"]), (0, "assistant", "none", None))

    def test_cli25_peers_says_it_is_the_only_space_of_its_project(self):                      # T-LT-181
        done = self.hp("peers", terminal="t1cf")
        self.assertEqual(done.returncode, 0, done.stderr)
        first = done.stdout.splitlines()[0]
        self.assertEqual(first, 'You are: space apricot-infra of project "solo": this project has no lead yet; nothing is restricted')
        self.assertNotIn("builtin", done.stdout)
        data = json.loads(self.hp("peers", "--json", terminal="t1cf").stdout)
        self.assertEqual(data["you"]["role"], "none")

    def test_cli25_a_tab_in_a_lead_less_space_is_told_what_it_is(self):                      # T-LL-16
        done = self.hp("peers", terminal="t1bn")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(done.stdout.startswith('You are: tab "Deployer" in apricot-infra'), done.stdout)

    def test_cli25_a_project_with_a_lead_says_what_it_said_before(self):
        done = self.hp("peers", terminal="t18h")
        self.assertTrue(done.stdout.startswith('You are: member of project "apricot"'))

    def test_pj38_allowed_like_outside_a_project(self):                                       # T-LT-182
        self.assertEqual(self.hp("allowed", "t1cf", "t229").returncode, 0)                    # another outsider: allowed
        refused = self.hp("allowed", "t1cf", "t18h")                                          # a project's member: refused as for any outsider
        self.assertEqual(refused.returncode, 1)
        self.assertIn("is not part of any project", refused.stdout)

    def test_pj38_pretool_does_not_restrict_sends_between_outsiders(self):
        data = {"hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": 'hc send t229 "hi"'}}
        done = self.run_wrapper("pre-tool-use", self.env("t1cf"), json.dumps(data))
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_hkss16_no_role_block(self):                                                      # T-LT-183
        hook = json.dumps({"hook_event_name": "SessionStart", "source": "startup"})
        done = self.run_wrapper("session-start", self.env("t1cf"), hook)
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertEqual([c for c in self.calls() if c.startswith("hc run")], [])

    def test_sb10_the_sidebar_plan_has_no_row_for_it(self):                                   # T-LT-184
        data = json.loads(self.hp("sidebar", "plan", "--json").stdout)
        self.assertEqual([p["slug"] for p in data["projects"]], ["apricot"])

    def test_pj40_validate_accepts_a_project_of_any_size_without_a_lead(self):                 # T-LT-185
        self.assertEqual(self.hp("validate").returncode, 0)
        for name in ("no-lead-two-spaces", "no-lead-three-spaces", "no-lead-paused", "no-lead-with-link"):
            self.put_projects(name)
            done = self.hp("validate")
            self.assertEqual(done.returncode, 0, name + done.stdout + done.stderr)
            self.assertNotIn("E-NO-LEAD", done.stdout)


class LeadlessGroupTests(SandboxTestCase):
    """Q-30, PJ-40: a project of two or more spaces without a lead is a group and nothing more."""

    def setUp(self):
        super().setUp()
        self.put_projects("leadless-and-led")

    def test_pj40_its_spaces_resolve_outside_every_project(self):                              # T-LL-10
        for terminal in ("t18h", "t1cf"):
            data = json.loads(self.hp("resolve-caller", "--json", terminal=terminal).stdout)
            self.assertEqual((data["role"], data["project"]), ("none", None), terminal)

    def test_pj40_peers_says_the_project_has_no_lead_yet(self):                                # T-LL-11
        done = self.hp("peers", terminal="t18h")
        self.assertEqual(done.stdout.splitlines()[0],
                         'You are: space apricot-site of project "group": this project has no lead yet; nothing is restricted')
        self.assertEqual(json.loads(self.hp("peers", "--json", terminal="t18h").stdout)["you"]["role"], "none")

    def test_pj40_allowed_like_outside_a_project(self):                                        # T-LL-12
        self.assertEqual(self.hp("allowed", "t18h", "t1cf").returncode, 0)                    # inside the group: free
        self.assertEqual(self.hp("allowed", "t18h", "t229").returncode, 1)                    # a member of a project with a lead: refused as for any outsider
        self.assertEqual(self.hp("allowed", "t1cf", "t18h").returncode, 0)

    def test_pj40_no_role_block_and_no_loop(self):                                            # T-LL-13
        hook = json.dumps({"hook_event_name": "SessionStart", "source": "startup"})
        done = self.run_wrapper("session-start", self.env("t18h"), hook)
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertEqual([c for c in self.calls() if c.startswith("hc run")], [])

    def test_pj40_the_sidebar_plan_has_a_group_and_no_star(self):                              # T-LL-14
        data = json.loads(self.hp("sidebar", "plan", "--json").stdout)
        self.assertEqual([p["slug"] for p in data["projects"]], ["led"])
        groups = {g["project"]: g for g in data["structure"]["groups"]}
        self.assertEqual(sorted(groups), ["group", "led"])
        self.assertIsNone(groups["group"]["lead"])
        self.assertEqual(len(groups["group"]["members"]), 2)
        self.assertEqual(len(data["marks"]), 1)                                                # only the led project has a star
        text = self.hp("sidebar", "plan").stdout
        self.assertIn("group group (Group): lead none, members", text)


class SoloNewsTests(NewsCase):
    def test_news25_a_project_of_one_space_does_no_news_work(self):                           # T-LT-186
        self.put_projects("no-lead")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.strip(), "")
        self.assertEqual(self.calls_with("herdr-task list --all"), [])
        self.assertFalse(os.path.exists(os.path.join(self.news_dir, "no-lead.json")))
        self.assertEqual(os.listdir(self.news_dir) if os.path.isdir(self.news_dir) else [], [])

    def test_news25_a_project_of_two_spaces_without_a_lead_does_no_news_work_either(self):    # T-LL-15
        self.put_projects("no-lead-three-spaces")
        done = self.once(t(0))
        self.assertEqual((done.returncode, done.stdout.strip()), (0, ""), done.stderr)
        self.assertEqual(self.calls_with("herdr-task list --all"), [])
        self.assertEqual(self.tells(), [])

    def test_news25_a_state_and_an_inbox_left_from_the_time_it_had_a_lead_are_dropped(self):    # T-LT-188
        self.put_projects("no-lead")
        os.makedirs(os.path.join(self.news_dir, "lead-inbox"))
        with open(os.path.join(self.news_dir, "apricot.json"), "w", encoding="utf-8") as f:
            json.dump({"snapshot": {}, "folders": [], "pending": [], "sent": {}, "last_sent": None, "attempts": 0, "next_try": None,
                       "held": []}, f)
        with open(os.path.join(self.news_dir, "lead-inbox", "apricot.json"), "w", encoding="utf-8") as f:
            json.dump({"next": 2, "digests": [{"id": 1, "ts": "2026-11-19T11:00:00Z", "text": "<hp-news project=\"apricot\">x</hp-news>"}]}, f)
        done = self.once(t(0))
        self.assertEqual((done.returncode, done.stdout.strip()), (0, ""), done.stderr)
        self.assertEqual(sorted(n for n in os.listdir(self.news_dir) if not n.startswith(".")), ["lead-inbox"])
        self.assertEqual(os.listdir(os.path.join(self.news_dir, "lead-inbox")), [])
        self.assertEqual(self.tells(), [])

    def test_news25_next_to_a_project_with_a_lead_only_that_one_is_polled(self):
        self.put_projects("solo-and-star")
        done = self.once(t(0))
        self.assertIn("apricot: baseline", done.stdout)
        self.assertNotIn("solo", done.stdout)
        self.assertFalse(os.path.exists(os.path.join(self.news_dir, "solo.json")))


class SoloDoctorTests(DoctorCase):
    def test_news25_a_solo_project_needs_no_loop_and_no_name_is_missing(self):                # T-LT-187
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("no-lead"))
        c, _done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "OK")
        self.assertIn("no active project", c["message"])
        self.assertEqual(self.level("DOC-NAMES"), "OK")
        self.assertEqual(self.level("DOC-PROJECTS"), "OK")
        self.assertEqual(self.level("DOC-LEAD-TAB"), "OK")
        self.assertEqual(self.level("DOC-SIDEBAR") in ("OK", "INFO", "WARN"), True)

    def test_news25_doctor_with_a_lone_space_and_a_normal_project_still_asks_for_the_loop(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("solo-and-star"))
        self.assertEqual(self.level("DOC-NEWS"), "FAIL")
