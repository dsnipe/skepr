"""HP-40 (space identity, step I2): the hooks, `hp resolve-caller`,
`allowed` and `peers` for a member whose space was closed and opened again. The file records the member under its OLD id (DEAD) with
its name and folder; the window has the space under its NEW id (SITE). Processes against the fakes; nothing touches the real HOME."""
import json
import os

from projects.integration.test_note import contexts
from projects.integration.test_pretool import OTHER_PROJECT_ROW, hook_input as pt_input, reason_of
from projects.integration.test_rolerefresh import RefreshCase
from projects.integration.test_userprompt import hook_input as prompt_input, tag, STRAY_ROW, reason_of as block_reason
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, MACHINE, SITE

DEAD = "sp" + "9" * 32
SITE_NAME, SITE_FOLDER = "apricot-site", "/Users/robin/Code/Acme Vendors/apricot-site"
INFRA_FOLDER = "/Users/robin/Code/Acme Vendors/apricot-infra"


class Reopened(RefreshCase):
    """The star project with the member apricot-site recorded under its old id."""

    def setUp(self):
        super().setUp()
        self.record_old()

    def record_old(self, folders=True, **extra):
        data = fixtures.project_data("star")
        data["projects"]["apricot"]["members"] = [DEAD, INFRA]
        del data["names"][SITE]
        data["names"][DEAD] = SITE_NAME
        if folders:
            data["folders"] = {DEAD: SITE_FOLDER, INFRA: INFRA_FOLDER}
        data.update(extra)
        self.put_projects(json.dumps(data), raw=True)

    def pretool(self, command, terminal="t18h", **env):
        return self.run_wrapper("pre-tool-use", self.env(terminal, **env), pt_input(command))

    def unknown_log(self):
        path = os.path.join(self.data, "log", "unknown-caller.jsonl")
        if not os.path.exists(path):
            return []
        with open(path, encoding="utf-8") as f:
            return [json.loads(line) for line in f.read().splitlines()]

    def window_down(self):
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})


class Roles(Reopened):
    def test_who18_session_start_of_a_reopened_member_gives_the_member_block(self):                       # T-IH-01
        done = self.start("t18h")
        self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "member")])

    def test_who18_with_no_folders_recorded_a_reopened_member_gets_nothing(self):                          # T-IH-02
        self.record_old(folders=False)
        self.assertEqual(self.roles(self.start("t18h").stdout), [])

    def test_hkrr_the_state_of_a_reopened_member_is_a_member_block_and_a_quiet_next_prompt(self):          # T-IH-03
        self.start("t18h")
        self.assertEqual(self.state("t18h")["project"], "apricot")
        self.assertIsNone(self.added(self.prompt(terminal="t18h")))

    def test_hkrr_a_retitled_project_reaches_a_reopened_member_with_its_next_prompt(self):                  # T-IH-04
        self.start("t18h")
        data = fixtures.project_data("star")
        data["projects"]["apricot"].update(members=[DEAD, INFRA], title="Apricot Two")
        del data["names"][SITE]
        data["names"][DEAD] = SITE_NAME
        data["folders"] = {DEAD: SITE_FOLDER, INFRA: INFRA_FOLDER}
        self.put_projects(json.dumps(data), raw=True)
        text = self.added(self.prompt(terminal="t18h"))
        self.assertIsNotNone(text)
        self.assertIn("Apricot Two", text)

    def test_hkrr13_a_window_that_does_not_answer_is_undecided_and_retried_not_withdrawn(self):             # T-IH-05
        self.start("t18h")
        with open(self.projects_path, encoding="utf-8") as f:
            data = json.load(f)
        data["projects"]["apricot"]["title"] = "Apricot Three"
        self.put_projects(json.dumps(data), raw=True, enforcement=None)
        self.window_down()
        self.assertIsNone(self.added(self.prompt(terminal="t18h")))
        state = self.state("t18h")
        self.assertEqual(state["project"], "apricot")                      # the old role state stays
        self.assertIn("retry_after", state)

    def test_who18_a_member_that_stays_put_is_judged_as_before_when_the_window_does_not_answer(self):     # T-IH-06
        self.window_down()
        done = self.start("t1cf")
        self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "member")])


class Rules(Reopened):
    def test_who18_a_reopened_member_is_refused_a_message_to_an_outsider_like_any_member(self):            # T-IH-10
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [OTHER_PROJECT_ROW]})
        done = self.pretool("herdr-task tell-assistant herdr-projects 'ping'")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("deny", done.stdout)

    def test_who18_a_reopened_member_may_message_its_lead(self):                                         # T-IH-11
        done = self.pretool("herdr-task tell-assistant Amber 'ping'")
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)

    def test_who18_an_outsider_may_not_message_the_reopened_member(self):                                # T-IH-12
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [OTHER_PROJECT_ROW]})
        done = self.pretool("herdr-task tell-assistant apricot-site 'ping'", terminal="t229")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("deny", done.stdout)

    def test_who18_the_receive_filter_judges_the_reopened_member_as_the_recorded_one(self):              # T-IH-13
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [STRAY_ROW]})
        e = self.env("t18h", HP_ROLE_REFRESH="0")
        done = self.run_hp(["hook", "user-prompt-submit"], e, prompt_input(tag("t229", "herdr-projects")))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout)["decision"], "block")

    def test_who11_when_the_window_does_not_answer_the_reopened_member_is_unidentified_and_let_through(self):    # T-IH-14
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [OTHER_PROJECT_ROW]},
                      commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        done = self.pretool("herdr-task tell-assistant herdr-projects 'ping'")
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
        self.assertEqual(self.unknown_log()[-1]["reason"], "unknown-caller")

    def test_who18_two_open_spaces_of_the_recorded_name_and_folder_make_both_outsiders(self):             # T-IH-15
        app = fixtures.ref("herdr-app-ls.json")
        site = next(s for s in app["spaces"] if s["name"] == SITE_NAME)
        app["spaces"].append(dict(site, id="sp" + "7" * 32, tabs=[]))
        self.scenario(data={"herdr_app_ls": app, "assistants": fixtures.ref("assistants.json") + [OTHER_PROJECT_ROW]})
        done = self.pretool("herdr-task tell-assistant herdr-projects 'ping'")
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
        self.assertEqual(self.roles(self.start("t18h").stdout), [])


class Blocks(Reopened):
    DEAD_LEAD = "sp" + "5" * 32

    def lead_reopened(self):
        data = fixtures.project_data("star")
        data["projects"]["apricot"]["lead"] = self.DEAD_LEAD
        data["projects"]["apricot"]["members"] = [DEAD, INFRA]
        for gone in (AMBER, SITE):
            del data["names"][gone]
        data["names"].update({self.DEAD_LEAD: "Amber", DEAD: SITE_NAME})
        data["folders"] = {self.DEAD_LEAD: "/Users/robin/Code/Acme Vendors/Amber", DEAD: SITE_FOLDER, INFRA: INFRA_FOLDER}
        self.put_projects(json.dumps(data), raw=True)

    def test_who20_the_role_blocks_name_the_live_ids_a_message_can_reach(self):                           # T-RI-80
        self.lead_reopened()
        member = contexts(self.start("t18h").stdout)
        self.assertIn("is the Assistant of Amber", member)                                       # herdr-task tell finds it: no id in the text
        self.assertNotIn(self.DEAD_LEAD, member)
        lead = contexts(self.start("t1v").stdout)
        self.assertIn("space %s" % SITE, lead)                                                    # the reopened member's id now
        self.assertNotIn(DEAD, lead)

    def test_who20_a_block_of_a_space_that_was_never_closed_is_the_same_as_before(self):                  # T-RI-81
        self.put_projects("star")
        self.assertIn("is the Assistant of Amber", contexts(self.start("t1cf").stdout))


class Commands(Reopened):
    def test_who18_resolve_caller_names_the_recorded_space_and_says_where_it_really_is(self):             # T-IH-20
        done = self.hp("resolve-caller", "--terminal", "t18h")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("project=apricot role=member", done.stdout)
        self.assertIn("reopened", done.stdout)
        as_json = json.loads(self.hp("resolve-caller", "--terminal", "t18h", "--json").stdout)
        self.assertEqual(as_json["live_space"], "%s/%s" % (MACHINE, SITE))
        self.assertEqual(as_json["space"], "%s/%s" % (MACHINE, DEAD))

    def test_who18_a_live_member_has_no_live_space_key(self):                                             # T-IH-21
        as_json = json.loads(self.hp("resolve-caller", "--terminal", "t1cf", "--json").stdout)
        self.assertNotIn("live_space", as_json)

    def test_cli31_allowed_judges_the_reopened_terminal_as_the_recorded_member(self):                     # T-IH-22
        done = self.hp("allowed", "-", "t1v", terminal="t18h")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertIn("allowed: member→lead", done.stdout)

    def test_cli31_peers_of_the_lead_list_the_reopened_member_and_those_of_the_member_list_the_lead(self):  # T-IH-23
        lead = self.hp("peers", terminal="t1v")
        self.assertEqual(lead.returncode, 0, lead.stderr)
        self.assertIn("t18h", lead.stdout)
        member = self.hp("peers", terminal="t18h")
        self.assertIn("You are: member of project \"apricot\"", member.stdout)
        self.assertIn("t1v", member.stdout)

    def test_cli31_peers_json_has_the_reopened_member_with_its_project(self):                             # T-IH-24
        data = json.loads(self.hp("peers", "--json", terminal="t1v").stdout)
        row = next(p for p in data["peers"] if p["address"] == "t18h")
        self.assertEqual(row["project"], "apricot")

    def test_who20_peers_does_not_say_a_reopened_member_has_no_assistant(self):                            # T-RI-54
        done = self.hp("peers", terminal="t1v")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertNotIn("No Assistant running", done.stdout)
        member = self.hp("peers", terminal="t18h")
        self.assertNotIn("No Assistant running", member.stdout)

    def test_who19_a_prompt_of_a_live_member_makes_no_more_calls_than_before(self):                       # T-IH-30
        with open(os.path.join(fixtures.FIX, "hook-io", "ss-startup.json"), encoding="utf-8") as f:
            self.hp("hook", "session-start", terminal="t1cf", input_text=f.read())
        live = [c for c in self.calls() if c.startswith("herdr-app ls")]
        self.assertEqual(len(live), 1, self.calls())
        self.assertFalse([c for c in self.calls() if c.startswith("hc ls")], self.calls())
