"""SF-126: `hp peers` never says "(nobody)" without a reason when the project's lead tab cannot be found: a lead tab with no agent session,
a tab that is gone, a space that is closed, a window that does not answer. The boundary stays: such a lead is not listed, and a member may
still write only to the lead and listed links."""
import json

from projects.support import fixtures
from projects.support.fixtures import COORD
from projects.support.sandbox import SandboxTestCase


class LeadMissingFromPeers(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")

    def peers(self, app_ls=None, **extra):
        data = {"herdr_app_ls": fixtures.app_ls_fixture(app_ls)} if app_ls else {}
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals(), data=data, **extra)
        return self.hp("peers", terminal="t1cf")

    def test_a_lead_tab_with_only_a_shell_is_named_not_hidden(self):
        done = self.peers("lead-tab-shell-only")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn('The lead of project "apricot" is tab "Coordinator" in apricot-site, but no live terminal was found: '
                      'the tab is open but no agent session runs in it (only a shell: %s): start the agent there, then run hp doctor.' % COORD,
                      done.stdout)

    def test_a_lead_tab_that_is_gone_is_named(self):
        done = self.peers("lead-tab-missing")
        self.assertIn("the space has no tab of that name: open it, or run hp doctor.", done.stdout)

    def test_a_window_that_does_not_answer_is_named(self):
        done = self.peers(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        self.assertIn("(nobody)", done.stdout)        # no window: no tabs to list either
        self.assertIn("Herdr's window did not answer", done.stdout)

    def test_a_live_lead_gets_no_such_line(self):
        done = self.peers()
        self.assertNotIn("no live terminal", done.stdout)
        self.assertIn(COORD, done.stdout)

    def test_the_boundary_is_unchanged_the_missing_lead_is_not_listed(self):
        self.peers("lead-tab-shell-only")
        out = json.loads(self.hp("peers", "--json", terminal="t1cf").stdout)
        self.assertEqual({p["rule"] for p in out["peers"]}, {"own-space"})     # only its own tabs, never the missing lead
