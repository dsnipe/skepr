"""SF-210: a project's lead is a session, not a tab's name (docs/projects/09-spec.md PJ-46..PJ-48, PC-31): the mark on its terminal and what
herdr-task keeps (.leads.json) say who it is, wherever in its space it sits, and nobody who sits in the tab it was picked in instead."""
import copy
import json
import os

from hp import leads
from projects.integration.test_note import NoteCase, contexts
from projects.support import fixtures
from projects.support.fixtures import COORD, COORD2, INFRA, SITE

KEY = SITE + "#Coordinator"
ASSISTANT = "t18h"          # of the lead's space, in its tab "AP Site Assistant"
BESIDE = "AP Site Assistant"


class LeadSessionCase(NoteCase):
    """The reference window with the lead's session in `self.where`, and who else sits where."""

    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")
        self.window()

    def window(self, lead_in=BESIDE, others=(), app="claude-code", marked=COORD, **extra):
        """lead_in: the tab COORD is in (None: it is gone). others: (terminal, tab, app) of the same space."""
        app_ls = copy.deepcopy(fixtures.ref("herdr-app-ls.json"))
        space = next(s for s in app_ls["spaces"] if s["id"] == SITE)
        tabs = {t["name"]: t for t in space["tabs"]}
        for t in space["tabs"]:
            t["terminals"] = [x for x in t["terminals"] if x["terminal"] not in (COORD, COORD2)]
        terminals = {}
        placed = ([(COORD, lead_in, app)] if lead_in else []) + list(others)
        for terminal, tab, program in placed:
            tabs[tab]["terminals"].append({"terminal": terminal, "app": program})
            labels = {"herdr.space": SITE, "herdr.tab": tabs[tab]["id"]}
            if terminal == marked:
                labels["herdr.lead"] = "apricot"
            terminals[terminal] = {"labels": labels}
        self.scenario(terminals={**terminals, **extra.pop("terminals", {})}, data={"herdr_app_ls": app_ls}, **extra)

    @property
    def record(self):
        return os.path.join(self._tmp.name, "tasks-store", leads.FILE)

    def bind(self, at=COORD, lead=KEY):
        self.reach_store()
        with open(self.record, "w", encoding="utf-8") as f:
            json.dump({"apricot": {"lead": lead, "at": at, "session": "s-1"}}, f)

    def role(self, terminal):
        data = json.loads(self.hp("resolve-caller", "--json", terminal=terminal).stdout)
        return data["kind"], data["role"], data["tab"]

    def peers(self, terminal):
        return [(p["address"], p["tab"], p["rule"]) for p in json.loads(self.hp("peers", "--json", terminal=terminal).stdout)["peers"]]

    def doctor(self):
        rows = json.loads(self.hp("doctor", "--json").stdout)
        row = next(r for r in rows if "DOC-LEAD-TAB" in r.values())
        return row["level"], row["message"]


class WhoLeads(LeadSessionCase):
    def test_pj46_beside_the_assistant_it_leads_and_the_assistant_stays_the_assistant(self):        # T-LS-01
        self.bind()
        self.assertEqual(self.role(COORD), ("tab", "lead", BESIDE))
        self.assertEqual(self.role(ASSISTANT)[:2], ("assistant", "member"))
        self.assertIn((COORD, BESIDE, "builtin:member-lead"), self.peers("t1cf"))
        self.assertIn((COORD, BESIDE, "own-space"), self.peers(ASSISTANT))
        self.assertEqual(self.doctor(), ("OK", "the lead is there: apricot: tab %s in apricot-site (%s)" % (BESIDE, COORD)))

    def test_pj46_a_second_agent_beside_it_or_in_its_old_tab_is_not_the_lead(self):                 # T-LS-02
        for tab in (BESIDE, "Coordinator"):
            self.window(others=[(COORD2, tab, "claude-code")])
            self.bind()
            self.assertEqual(self.role(COORD2), ("tab", "member", tab))
            self.assertEqual([a for a, _t, r in self.peers("t1cf") if r == "builtin:member-lead"], [COORD])
            self.assertEqual(self.hp("allowed", COORD2, "space:%s" % INFRA).returncode, 1)
            self.assertEqual(self.hp("allowed", COORD, "space:%s" % INFRA).returncode, 0)

    def test_pj46_a_shell_beside_it_is_nobody(self):                                                # T-LS-03
        self.window(others=[(COORD2, BESIDE, None)])
        self.bind()
        self.assertEqual(self.role(COORD2)[1], "member")
        self.assertEqual([a for a, _t, r in self.peers("t1cf") if r == "builtin:member-lead"], [COORD])

    def test_pj46_closed_the_project_has_no_lead_until_the_person_picks_one(self):                  # T-LS-04
        self.window(lead_in=None, others=[(COORD2, "Coordinator", "claude-code")])
        self.bind()
        self.assertEqual(self.role(COORD2)[1], "member")
        self.assertEqual([a for a, _t, r in self.peers("t1cf") if r == "builtin:member-lead"], [])
        self.assertIn('Project "apricot" has no lead now: its session in apricot-site is closed. Only the person picks another',
                      self.hp("peers", terminal="t1cf").stdout)
        level, message = self.doctor()
        self.assertEqual(level, "WARN")
        self.assertIn("the project apricot has no lead: its session in apricot-site is closed, and nobody takes its place by itself", message)
        self.assertEqual(self.hook(terminal=COORD2).stdout, "")

    def test_pj46_its_agent_quit_and_left_a_shell(self):                                            # T-LS-05
        self.window(app=None)
        self.bind()
        self.assertIn("is a session in apricot-site, but no live terminal was found: the tab is open but no agent session runs in it (only a shell: %s)" % COORD,
                      self.hp("peers", terminal="t1cf").stdout)
        self.assertEqual(self.doctor()[0], "INFO")

    def test_pj46_an_old_file_keeps_the_tabs_rule_until_the_session_is_known(self):                 # T-LS-06
        self.window(lead_in="Coordinator", marked=None)
        self.assertEqual(self.role(COORD), ("tab", "lead", "Coordinator"))
        self.window(lead_in=BESIDE, marked=None)
        self.assertEqual(self.role(COORD)[1], "member")
        self.window(lead_in="Coordinator", marked=None)
        self.bind(lead=SITE + "#Another")                  # kept for another choice: edited since
        self.assertEqual(self.role(COORD)[1], "lead")

    def test_pj46_two_agents_and_no_choice_the_doctor_says_so(self):                                # T-LS-07
        self.window(lead_in="Coordinator", marked=None, others=[(COORD2, "Coordinator", "claude-code")])
        self.assertEqual([self.role(t)[1] for t in (COORD, COORD2)], ["lead", "lead"])
        level, message = self.doctor()
        self.assertEqual(level, "WARN")
        self.assertIn("2 agents sit in the tab Coordinator of apricot-site (%s, %s)" % (COORD, COORD2), message)
        self.assertIn("hp project lead apricot --session %s" % COORD, message)

    def test_pj46_a_tasks_reviewer_or_the_assistant_in_the_picked_tab_is_not_the_lead(self):        # T-LS-08
        self.window(lead_in="Coordinator", marked=None, others=[(COORD2, "Coordinator", "claude-code")])
        with open(self.scenario_path, encoding="utf-8") as f:
            data = json.load(f)
        data["terminals"][COORD2]["labels"].update({"herdr.task": "apricot#4", "herdr.role": "reviewer"})
        self.scenario(**data)
        self.assertEqual([self.role(t)[1] for t in (COORD, COORD2)], ["lead", "member"])
        self.assertEqual(self.doctor()[0], "OK")

    def test_pj46_a_tab_with_no_name_takes_the_mark_s_word(self):                                    # T-LS-09
        self.window()
        with open(self.scenario_path, encoding="utf-8") as f:
            data = json.load(f)
        for s in data["data"]["herdr_app_ls"]["spaces"]:
            for t in s["tabs"]:
                if any(x["terminal"] == COORD for x in t["terminals"]):
                    t["name"] = ""
        data["data"]["hc_ls"] = {"terminals": []}
        self.scenario(**data)
        self.bind()
        self.assertEqual(self.role(COORD), ("tab", "lead", "(no name)"))

    def test_pj46_a_broken_or_missing_file_is_no_file(self):                                        # T-LS-10
        self.window(lead_in="Coordinator", marked=None)
        self.reach_store()
        for text in ("{", "[]", '{"apricot": 3}'):
            with open(self.record, "w", encoding="utf-8") as f:
                f.write(text)
            self.assertEqual(self.role(COORD)[1], "lead", text)

    def test_pj47_a_link_that_names_the_lead_means_the_lead(self):                                  # T-LS-11
        self.put_projects("tab-lead-links")                # "Deployer" of apricot-infra may write to tab:<site>#Coordinator
        self.window(others=[(COORD2, "Coordinator", "claude-code")])
        self.bind()
        self.assertEqual(self.hp("allowed", "t1bn", COORD).returncode, 0)
        self.assertEqual(self.hp("allowed", "t1bn", COORD2).returncode, 1)
        self.assertEqual([a for a, _t, r in self.peers("t1bn") if r.startswith("link")], [COORD])
        self.assertIn("- the project's lead: Deployer reports", contexts(self.hook(terminal="t1bn").stdout))

    def test_pj47_another_projects_lead_is_named_with_its_project(self):                             # T-LS-33
        data = json.loads(fixtures.project_text("tab-lead-links"))
        apricot = data["projects"]["apricot"]
        apricot["members"] = [m for m in apricot["members"] if m != INFRA]
        links, apricot["links"] = apricot["links"], []
        data["projects"]["plum"] = {"title": "Plum", "lead": INFRA, "members": [], "links": links[:1]}
        self.put_projects(json.dumps(data), raw=True)
        self.window()
        self.bind()
        text = contexts(self.hook(terminal="t1bn").stdout)
        self.assertIn("- the lead of project Apricot: Deployer reports", text)
        self.assertNotIn("- the project's lead", text)


class Told(LeadSessionCase):
    def prompt(self, terminal):
        data = {"hook_event_name": "UserPromptSubmit", "prompt": "hello"}
        done = self.run_wrapper("user-prompt-submit", self.env(terminal, HP_ROLE_REFRESH="1"), json.dumps(data))
        return json.loads(done.stdout)["hookSpecificOutput"]["additionalContext"] if done.stdout.strip() else ""

    def test_pj48_the_next_prompt_tells_the_new_lead_and_the_one_before(self):                      # T-LS-12
        self.window(others=[(COORD2, "Coordinator", "claude-code")])
        self.bind()
        self.assertIn('role="lead"', self.prompt(COORD))
        self.assertEqual(self.prompt(COORD), "")
        self.window(marked=COORD2, others=[(COORD2, "Coordinator", "claude-code")])
        self.bind(at=COORD2)
        self.assertIn('role="none"', self.prompt(COORD))
        self.assertIn('role="lead"', self.prompt(COORD2))

    def test_pj48_nothing_new_asks_nothing_and_a_clear_is_nothing_new(self):                        # T-LS-13
        self.bind()
        self.prompt(COORD)
        with open(self.record, "w", encoding="utf-8") as f:
            json.dump({"apricot": {"lead": KEY, "at": COORD, "session": "s-2"}}, f)
        before = len(self.calls())
        self.assertEqual(self.prompt(COORD), "")
        self.assertEqual(len(self.calls()), before, "no call to Herdr")


class Pick(LeadSessionCase):
    def lead(self, *args, terminal=None):
        return self.hp("project", "lead", "apricot", *args, "--yes", terminal=terminal)

    def test_pc31_a_session_beside_the_assistant(self):                                              # T-LS-14
        self.window(marked=None)
        done = self.lead("--session", COORD)
        self.assertEqual(done.returncode, 0, done.stderr)
        with open(self.projects_path, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["projects"]["apricot"]["lead"], "tab:%s#%s" % (SITE, BESIDE))
        self.assertIn("herdr_task.leads choose apricot %s" % COORD, self.calls())
        self.window()
        self.assertEqual(self.role(COORD)[1], "lead")

    def test_pc31_another_session_of_the_same_tab(self):                                             # T-LS-15
        self.window(lead_in="Coordinator", others=[(COORD2, "Coordinator", "claude-code")])
        self.bind()
        with open(self.projects_path, "rb") as f:
            before = f.read()
        self.assertIn("already like that", self.lead("--session", COORD).stdout)
        plan = json.loads(self.hp("project", "lead", "apricot", "--session", COORD2, "--dry-run", "--json").stdout)
        self.assertEqual((plan["changed"], plan["written"], plan["diff"]), (True, False, []))
        done = self.lead("--session", COORD2)
        self.assertIn("projects.json stays as it is; which session leads changes", done.stdout)
        self.assertIn("herdr_task.leads choose apricot %s" % COORD2, self.calls())
        with open(self.projects_path, "rb") as f:
            self.assertEqual(f.read(), before)

    def test_pc31_the_same_tab_again_once_the_lead_is_closed_or_elsewhere(self):                    # T-LS-16
        for where in (None, BESIDE):
            self.window(lead_in=where, others=[(COORD2, "Coordinator", "claude-code")])
            self.bind()
            done = self.lead("--tab", "apricot-site#Coordinator")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertEqual(self.calls()[-3:], ["herdr_task.leads hold", "herdr_task.leads choose apricot -", "herdr_task.leads release"])
        self.window(lead_in="Coordinator")
        self.bind()
        self.assertIn("already like that", self.lead("--tab", "apricot-site#Coordinator").stdout)

    def test_pc31_who_cannot_lead(self):                                                             # T-LS-17
        for terminal in (ASSISTANT, "t404"):
            done = self.lead("--session", terminal)
            self.assertEqual(done.returncode, 2, done.stdout)
            self.assertIn("%s can't be a lead" % terminal, done.stderr)

    def test_pc31_the_session_could_not_be_noted(self):                                              # T-LS-18
        self.window(marked=None, choose="hc is away")
        done = self.lead("--session", COORD)
        self.assertEqual(done.returncode, 0)
        self.assertIn("The session that leads could not be noted", done.stdout)
        self.assertIn("hc is away", done.stdout)

    def test_pc31_no_lead_lets_the_session_go(self):                                                 # T-LS-19
        self.bind()
        self.assertEqual(self.lead("--none").returncode, 0)
        with open(self.record, encoding="utf-8") as f:
            self.assertEqual(json.load(f), {})

    def test_pj46_a_repaired_space_keeps_its_lead(self):                                             # T-LS-20
        """Its space was closed and opened again: the choice reads with the new id, the session stays."""
        old = "sp" + "d" * 32
        with open(self.projects_path, encoding="utf-8") as f:
            text = f.read().replace(SITE, old)
        data = json.loads(text)
        data["names"] = {old: "apricot-site"}
        self.put_projects(json.dumps(data), raw=True)
        self.bind(lead=old + "#Coordinator")
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        with open(self.record, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["apricot"]["lead"], KEY)
        self.assertEqual(self.role(COORD)[1], "lead")


if __name__ == "__main__":
    import unittest
    unittest.main()
