"""SF-205: sessions of one space write to each other, who is the lead, and a lead tab whose agent is parked behind its chat."""
import json

from projects.support import fixtures
from projects.support.fixtures import AMBER, COORD, SITE
from projects.support.sandbox import SandboxTestCase

LEAD_ADDRESS = "t30a"


class BareLeadSpace(SandboxTestCase):
    """The lead is the Assistant of Amber; t9f and t1w9 are the person's own tabs there."""

    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def peers(self, terminal):
        done = self.hp("peers", terminal=terminal)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def test_the_lead_assistant_sees_its_own_sessions(self):
        out = self.peers("t1v")
        self.assertIn('tab "Notes Review" in Amber  (own-space)', out)
        self.assertIn('tab "Session Amber Audit" in Amber  (own-space)', out)
        self.assertNotIn("t1w3", out)                                   # a plain shell is no session

    def test_a_plain_tab_is_not_the_lead(self):
        out = self.peers("t9f")
        self.assertIn('You are: tab "Session Amber Audit" in Amber (member of project "apricot")', out)
        self.assertNotIn("lead of project", out)
        self.assertIn('tab "Notes Review" in Amber  (own-space)', out)
        self.assertIn("t1v", out)

    def test_a_plain_tab_writes_to_its_space_and_to_no_member(self):
        for target in ("t1v", "t1w9"):
            done = self.hp("allowed", "t9f", target)
            self.assertEqual(done.returncode, 0, done.stdout)
        refused = self.hp("allowed", "t9f", "t18h")
        self.assertEqual(refused.returncode, 1, refused.stdout)
        self.assertIn("a tab without a link may message only the Assistant and the other tabs of its own space", refused.stdout)
        self.assertNotIn("a lead starts", refused.stdout)

    def test_a_member_does_not_reach_a_plain_tab_of_the_lead_space(self):
        self.assertEqual(self.hp("allowed", "t18h", "t9f").returncode, 1)


class ParkedLeadTab(SandboxTestCase):
    """The lead tab's only pane is its agent's chat: `herdr-app ls` lists no terminal there, `hc ls` says where the parked one is."""

    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")

    def parked(self, labels=None, agent="claude-code"):
        app = fixtures.ref("herdr-app-ls.json")
        for space in app["spaces"]:
            for tab in space["tabs"]:
                if tab["name"] == "Coordinator":
                    tab["terminals"] = []
        listing = fixtures.ref("hc-ls.json")
        listing["terminals"] = [t for t in listing["terminals"] if t["address"] != COORD]
        listing["terminals"].append({"address": LEAD_ADDRESS, "where": "apricot-site / Coordinator", "agent": "claude", "state": "live"})
        labels = dict({"herdr.chat": "pa1", "where": "apricot-site / Coordinator"}, **(labels or {}))
        self.scenario(terminals={LEAD_ADDRESS: {"labels": labels, "status": {"app": agent, "state": "idle"}}}, data={"herdr_app_ls": app, "hc_ls": listing})

    def test_doctor_finds_the_lead_tab(self):
        self.parked()
        rows = json.loads(self.hp("doctor", "--json").stdout)
        row = [r for r in (rows if isinstance(rows, list) else rows["checks"]) if "DOC-LEAD-TAB" in r.values()][0]
        self.assertNotIn("has no lead until", json.dumps(row))
        self.assertIn(LEAD_ADDRESS, json.dumps(row))

    def test_a_member_lists_it_and_may_write_to_it(self):
        self.parked()
        out = self.hp("peers", terminal="t1cf").stdout
        self.assertIn(LEAD_ADDRESS, out)
        self.assertNotIn("no live terminal", out)
        self.assertEqual(self.hp("allowed", "t1cf", LEAD_ADDRESS).returncode, 0)

    def test_it_is_the_lead_and_may_write_to_a_member(self):
        self.parked()
        self.assertIn('(lead of project "apricot")', self.hp("peers", terminal=LEAD_ADDRESS).stdout)
        self.assertEqual(self.hp("allowed", LEAD_ADDRESS, "t1cf").returncode, 0)

    def test_the_lead_spaces_assistant_sees_it(self):
        self.parked()
        self.assertIn(LEAD_ADDRESS, self.hp("peers", terminal="t18h").stdout)

    def test_a_task_agent_parked_there_is_not_the_lead(self):
        self.parked({"herdr.task": "shop#1"})
        out = self.hp("peers", terminal="t1cf").stdout
        self.assertNotIn(LEAD_ADDRESS, out)

    def test_an_agent_that_left_its_shell_behind_the_chat_is_not_offered(self):
        self.parked(agent=None)
        out = self.hp("peers", terminal="t1cf").stdout
        self.assertNotIn("  %s " % LEAD_ADDRESS, out)
        self.assertIn("only a shell", out)

    def test_a_tasks_agent_in_a_pane_of_the_lead_tab_is_no_own_space_peer(self):
        labels = dict(fixtures.label_fixture("lead-tab"), **{"herdr.task": "shop#1"})
        self.scenario(terminals={COORD: {"labels": labels}})
        self.assertNotIn(COORD, self.hp("peers", terminal="t212").stdout)
