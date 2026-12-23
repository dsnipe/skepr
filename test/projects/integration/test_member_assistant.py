"""A space of a project with no Assistant running (docs/projects/09b DOC-13, docs/projects/09 CLI-28, HP-20 addition, Q-31)."""
import copy
import json

from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures
from projects.support.fixtures import INFRA, SITE
from projects.support.sandbox import SandboxTestCase


def without(space):
    return [a for a in fixtures.ref("assistants.json") if a["space"] != space]


def app_ls(edit):
    data = copy.deepcopy(fixtures.ref("herdr-app-ls.json"))
    for s in data["spaces"]:
        if s["id"] == INFRA:
            edit(s)
    return data


def rename_tabs(s):
    for t in s["tabs"]:
        t["name"] = "Work"


def only_a_shell(s):
    for t in s["tabs"]:
        t["terminals"] = [x for x in t["terminals"] if x["app"] is None]


class Peers(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def test_cli28_a_member_without_an_assistant_is_named_after_the_list(self):               # T-MA-1
        self.scenario(data={"assistants": without(INFRA)})
        done = self.hp("peers", terminal="t18h")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("No Assistant running for: apricot-infra", done.stdout)
        self.assertLess(done.stdout.index("You may message:"), done.stdout.index("No Assistant running for"))
        data = json.loads(self.hp("peers", "--json", terminal="t18h").stdout)
        self.assertEqual(data["no_assistant"], ["apricot-infra"])

    def test_cli28_the_lead_sees_it_too_and_two_missing_are_both_named(self):                  # T-MA-2
        both = [a for a in without(INFRA) if a["space"] != SITE]
        self.scenario(data={"assistants": both})
        self.assertIn("No Assistant running for: apricot-site, apricot-infra", self.hp("peers", terminal="t1v").stdout)

    def test_cli28_when_all_are_running_there_is_no_line(self):                                # T-MA-3
        done = self.hp("peers", terminal="t18h")
        self.assertNotIn("No Assistant", done.stdout)
        self.assertEqual(json.loads(self.hp("peers", "--json", terminal="t18h").stdout)["no_assistant"], [])

    def test_cli28_an_unknown_caller_still_gets_the_key(self):                                 # T-MA-5
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        done = self.hp("peers", "--json", terminal="t9z")
        self.assertEqual(done.returncode, 3)
        self.assertEqual(json.loads(done.stdout)["no_assistant"], [])

    def test_cli28_a_space_outside_every_project_gets_no_line(self):                           # T-MA-4
        self.put_projects("no-lead-two-spaces")
        self.scenario(data={"assistants": without(INFRA)})
        self.assertNotIn("No Assistant", self.hp("peers", terminal="t18h").stdout)


class Doctor(DoctorCase):
    def row(self, assistants=None, app=None, projects=None):
        scenario = {}
        if assistants is not None:
            scenario["assistants"] = assistants
        if app is not None:
            scenario["herdr_app_ls"] = app
        if scenario:
            self.write(self.scenario_path, json.dumps({"data": scenario}))
        if projects:
            self.write(self.conf + "/projects.json", fixtures.project_text(projects))
        rows = [c for c in json.loads(self.doctor("--json").stdout) if c["code"] == "DOC-MEMBER-ASSISTANT"]
        return rows

    def test_doc13_every_assistant_running_is_ok(self):                                        # T-MA-10
        rows = self.row()
        self.assertEqual([r["level"] for r in rows], ["OK"])

    def test_doc13_absent_with_a_plain_session_in_its_tab_is_a_warning_that_names_it(self):    # T-MA-11
        rows = self.row(assistants=without(INFRA))
        self.assertEqual([r["level"] for r in rows], ["WARN"])
        self.assertEqual(rows[0]["message"], "member apricot-infra has no Assistant running: its tab 'Infra Assistant' runs a plain agent session (t1cf); "
                         "the lead cannot reach it with tell-assistant. Open the space's Assistant from the Herdr window.")

    def test_doc13_absent_with_no_tab_named_like_an_assistant(self):                           # T-MA-12
        rows = self.row(assistants=without(INFRA), app=app_ls(rename_tabs))
        self.assertIn("no tab named like an Assistant", rows[0]["message"])
        self.assertEqual(rows[0]["level"], "WARN")

    def test_doc13_a_tab_with_only_a_shell(self):                                              # T-MA-13
        rows = self.row(assistants=without(INFRA), app=app_ls(only_a_shell))
        self.assertIn("its tab 'Infra Assistant' runs only a shell (t1t0)", rows[0]["message"])

    def test_doc13_herdr_app_not_answering_says_so_and_still_warns(self):                      # T-MA-14
        self.write(self.scenario_path, json.dumps({"data": {"assistants": without(INFRA)},
                                                   "commands": {"herdr-app ls": {"exit": 1, "stderr": "window closed"}}}))
        rows = [c for c in json.loads(self.doctor("--json").stdout) if c["code"] == "DOC-MEMBER-ASSISTANT"]
        self.assertEqual(rows[0]["level"], "WARN")
        self.assertIn("its tabs could not be read", rows[0]["message"])

    def test_doc13_a_project_without_a_lead_gives_an_info(self):                               # T-MA-15
        rows = self.row(assistants=without(INFRA), projects="no-lead-two-spaces")
        self.assertEqual([r["level"] for r in rows], ["INFO"])
        self.assertIn("member apricot-infra has no Assistant running", rows[0]["message"])

    def test_doc13_a_space_is_listed_once_and_each_missing_space_has_its_own_row(self):        # T-MA-16
        rows = self.row(assistants=[a for a in without(INFRA) if a["space"] != SITE])
        self.assertEqual(sorted(r["message"].split()[1] for r in rows), ["apricot-infra", "apricot-site"])

    def test_doc13_the_warning_shows_by_default_and_the_info_only_with_all(self):              # T-MA-17
        self.row(assistants=without(INFRA))
        self.assertIn("WARN DOC-MEMBER-ASSISTANT", self.doctor().stdout)
        self.row(assistants=without(INFRA), projects="no-lead-two-spaces")
        self.assertNotIn("DOC-MEMBER-ASSISTANT", self.doctor().stdout)
        self.assertIn("INFO DOC-MEMBER-ASSISTANT", self.doctor("--all").stdout)

    def test_doc13_the_assistant_of_a_space_lead_is_called_the_lead(self):                     # T-MA-19
        rows = self.row(assistants=[a for a in fixtures.ref("assistants.json") if a["space"] != fixtures.AMBER])
        self.assertEqual(rows[0]["level"], "WARN")
        self.assertTrue(rows[0]["message"].startswith("the lead Amber has no Assistant running:"), rows[0]["message"])

    def test_doc13_a_paused_project_is_not_judged(self):                                       # T-MA-20
        rows = self.row(assistants=without(INFRA), projects="no-lead-paused")
        self.assertEqual([r["level"] for r in rows], ["OK"])

    def test_doc13_the_assistants_list_not_answering_is_an_info(self):                         # T-MA-18
        self.write(self.scenario_path, json.dumps({"commands": {"herdr-task assistants": {"exit": 1, "stderr": "boom"}}}))
        rows = [c for c in json.loads(self.doctor("--json").stdout) if c["code"] == "DOC-MEMBER-ASSISTANT"]
        self.assertEqual(rows[0]["level"], "INFO")
