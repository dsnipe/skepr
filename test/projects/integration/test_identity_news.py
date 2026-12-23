"""HP-40 (space identity, step I2): the news loop after a space was
closed and opened again. The file records the lead under its OLD id (DEAD); the window has the space under its NEW id (the fixture's
AMBER). A reopened lead gets a digest only after the match held on two ticks (NEWS-33, Q-56); a closed, ambiguous or unknown lead means the
digest waits and nothing is counted as a failure; a reopened member is polled at once (same folder). Time is HP_NOW; processes against the
fakes."""
import json
import os

from projects.integration.test_news import NewsCase, t
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA

DEAD = "sp" + "9" * 32
DEAD_SITE = "sp" + "8" * 32
LEAD_NAME, LEAD_FOLDER = "Amber", "/Users/robin/Code/Acme Vendors/Amber"
SITE_NAME, SITE_FOLDER = "apricot-site", "/Users/robin/Code/Acme Vendors/apricot-site"
INFRA_FOLDER = "/Users/robin/Code/Acme Vendors/apricot-infra"


class ReopenedCase(NewsCase):
    folders = True

    def setUp(self):
        super().setUp()
        self.record(lead=DEAD)

    def record(self, lead=None, members=None, folders=True, **extra):
        data = fixtures.project_data("star")
        project = data["projects"]["apricot"]
        names = data["names"]
        if lead:
            project["lead"] = lead
            del names[AMBER]
            names[lead] = LEAD_NAME
        if members:
            project["members"] = members
        for old, name in ((DEAD_SITE, SITE_NAME),):
            if old in project["members"]:
                names[old] = name
                names.pop(SITE, None)
        if folders:
            data["folders"] = {k: v for k, v in {lead or AMBER: LEAD_FOLDER, DEAD_SITE: SITE_FOLDER if DEAD_SITE in project["members"] else None,
                                                  SITE: SITE_FOLDER if SITE in project["members"] else None, INFRA: INFRA_FOLDER}.items() if v}
        data.update(extra)
        self.put_projects(json.dumps(data), raw=True)

    def identity(self):
        path = os.path.join(self.data, "state", "identity.json")
        if not os.path.exists(path):
            return None
        with open(path, encoding="utf-8") as f:
            return json.load(f)

    def two_ticks_with_news(self):
        """The baseline tick runs while the lead is still recorded under its live id; then the file records the old id (the space was
        closed and opened again) and a task is ready. The first tick that sees the reopened lead is t(0)."""
        self.record(lead=None, folders=self.folders)
        self.once(t(-2))
        self.record(lead=DEAD, folders=self.folders)
        self.use_tasks("ready-added")

    def attempts(self):
        return self.state()["attempts"]


class Settling(ReopenedCase):
    def test_news33_the_first_tick_after_a_reopen_sends_nothing_and_the_digest_waits(self):                    # T-NI-01
        self.two_ticks_with_news()
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.tells(), [])
        self.assertIn("apricot: waiting", done.stdout)
        self.assertEqual(len(self.state()["pending"]), 1)
        self.assertEqual(self.attempts(), 0)                                      # a wait is no failure
        self.assertEqual(self.identity()["settle"]["%s/%s" % (fixtures.MACHINE, DEAD)]["ticks"], 1)

    def test_news33_the_second_tick_a_minute_later_sends_to_the_live_id(self):                                  # T-NI-02
        self.two_ticks_with_news()
        self.once(t(0))
        done = self.once(t(1))
        self.assertIn("apricot: sent 1", done.stdout)
        tells = self.tells()
        self.assertEqual([x["target"] for x in tells], [AMBER])                    # the new id, never the recorded one
        self.assertEqual(self.state()["pending"], [])

    def test_news33_a_match_that_changes_between_the_ticks_starts_again(self):                                 # T-NI-03
        self.two_ticks_with_news()
        self.once(t(0))
        app = fixtures.ref("herdr-app-ls.json")
        lead = next(s for s in app["spaces"] if s["name"] == LEAD_NAME)
        app["spaces"].append(dict(lead, id="sp" + "7" * 32, tabs=[]))              # a namesake with the same folder: ambiguous
        self.sc["data"]["herdr_app_ls"] = app
        self.write_scenario()
        self.assertIn("waiting", self.once(t(1)).stdout)
        self.assertEqual(self.tells(), [])
        self.assertNotIn("%s/%s" % (fixtures.MACHINE, DEAD), self.identity()["settle"])
        self.sc["data"].pop("herdr_app_ls")
        self.write_scenario()
        self.assertIn("waiting", self.once(t(2)).stdout)                             # one tick again, not two
        self.assertEqual(self.tells(), [])
        self.assertIn("sent 1", self.once(t(3)).stdout)

    def test_news33_an_empty_window_on_the_second_tick_sends_nothing_and_counts_no_failure(self):                # T-NI-04
        self.two_ticks_with_news()
        self.once(t(0))
        self.sc["data"]["herdr_app_ls"] = {"spaces": []}
        self.sc["data"]["assistants"] = []
        self.write_scenario()
        done = self.once(t(1))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.tells(), [])
        self.assertEqual(self.attempts(), 0)
        self.assertEqual(self.identity()["settle"], {})

    def test_news33_a_window_that_does_not_answer_skips_the_tick_without_a_failure(self):                      # T-NI-05
        self.two_ticks_with_news()
        self.sc["commands"] = {"herdr-app ls": {"exit": 1, "stderr": "window closed"}}
        self.sc["data"]["assistants"] = []
        self.write_scenario()
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual((self.tells(), self.attempts()), ([], 0))

    def test_news33_a_lead_that_is_live_under_its_recorded_id_goes_at_once_and_writes_no_identity_state(self):   # T-NI-06
        self.record(lead=None)
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.assertIn("sent 1", self.once(t(0)).stdout)
        self.assertEqual(self.tells()[0]["target"], AMBER)
        self.assertIsNone(self.identity())


class OwnTasks(ReopenedCase):
    def test_news19_a_task_the_lead_space_started_is_left_out_even_while_the_lead_waits(self):               # T-NI-30
        self.record(lead=None)
        self.once(t(-2))
        self.record(lead=DEAD)
        self.use_tasks("lead-started")
        for minutes in (0, 1, 2):
            self.once(t(minutes))
        self.assertEqual(self.tells(), [])
        self.assertEqual(self.state()["pending"], [])


class Faults(ReopenedCase):
    def test_news11_an_unreadable_identity_file_is_empty_and_never_stops_the_tick(self):                    # T-NI-31
        self.two_ticks_with_news()
        os.makedirs(os.path.join(self.data, "state"), exist_ok=True)
        with open(os.path.join(self.data, "state", "identity.json"), "w", encoding="utf-8") as f:
            f.write("{{{")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: waiting", done.stdout)
        self.assertIn("identity state", self.log_text())
        self.assertEqual(self.identity()["settle"]["%s/%s" % (fixtures.MACHINE, DEAD)]["ticks"], 1)


class NotReopened(ReopenedCase):
    def closed_window(self):
        app = fixtures.ref("herdr-app-ls.json")
        app["spaces"] = [s for s in app["spaces"] if s["name"] != LEAD_NAME]
        self.sc["data"]["herdr_app_ls"] = app
        self.sc["data"]["assistants"] = [a for a in fixtures.ref("assistants.json") if a["space"] != AMBER]
        self.write_scenario()

    def test_news33_a_closed_bare_lead_means_the_digest_waits_and_it_is_said_once_per_state(self):               # T-NI-10
        self.two_ticks_with_news()
        self.closed_window()
        for minutes in (0, 1, 2):
            done = self.once(t(minutes))
            self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((self.tells(), self.attempts()), ([], 0))
        self.assertEqual(len(self.state()["pending"]), 1)
        said = [line for line in self.log_text().splitlines() if "lead" in line and "closed" in line]
        self.assertEqual(len(said), 1, self.log_text())
        self.assertIn("hp project repair", said[0])

    def test_news33_the_digest_goes_when_the_lead_space_is_opened_again_and_settled(self):                      # T-NI-11
        self.two_ticks_with_news()
        self.closed_window()
        self.once(t(0))
        self.sc["data"].pop("herdr_app_ls")
        self.sc["data"].pop("assistants")
        self.write_scenario()
        self.once(t(1))
        self.assertEqual(self.tells(), [])
        self.assertIn("sent 1", self.once(t(2)).stdout)
        self.assertEqual(len(self.tells()), 1)

    def test_news33_an_ambiguous_lead_gets_nothing_and_the_log_says_why(self):                                  # T-NI-12
        self.two_ticks_with_news()
        app = fixtures.ref("herdr-app-ls.json")
        lead = next(s for s in app["spaces"] if s["name"] == LEAD_NAME)
        app["spaces"].append(dict(lead, id="sp" + "7" * 32, tabs=[]))
        self.sc["data"]["herdr_app_ls"] = app
        self.write_scenario()
        self.once(t(0))
        self.once(t(1))
        self.assertEqual((self.tells(), self.attempts()), ([], 0))
        self.assertIn("ambiguous", self.log_text())

    def test_news33_a_file_without_folders_never_sends_to_a_name_only_match(self):                              # T-NI-13
        self.folders = False
        self.two_ticks_with_news()
        self.once(t(0))
        self.once(t(1))
        self.assertEqual(self.tells(), [])
        self.assertEqual(self.attempts(), 0)
        self.assertIn("closed", self.log_text())

    def test_news33_a_lead_on_a_machine_that_is_not_connected_is_skipped_not_failed(self):                       # T-NI-14
        self.record(lead="box-east/spc32c2f70bd86e38ed47ade35f4a253a9", folders=False)
        hc = fixtures.ref("hc-ls.json")
        hc["machines"] = [{"name": "box-east", "state": "disconnected"}]
        self.sc["data"]["hc_ls"] = hc
        self.write_scenario()
        self.two_ticks_with_news()
        self.once(t(0))
        self.assertEqual((self.tells(), self.attempts()), ([], 0))


class Members(ReopenedCase):
    def test_news33_a_reopened_member_is_polled_at_once_because_its_folder_is_the_recorded_one(self):             # T-NI-20
        self.record(lead=None, members=[DEAD_SITE, INFRA])
        self.use_tasks("base")
        self.once(t(-2))
        self.use_tasks("ready-added")
        done = self.once(t(0))
        self.assertIn("apricot: sent 1", done.stdout)
        self.assertEqual([x["target"] for x in self.tells()], [AMBER])
        self.assertIn("apricot-site", self.tells()[0]["text"])

    def test_news33_a_closed_member_is_not_polled_and_nothing_fails(self):                                          # T-NI-21
        self.record(lead=None, members=[DEAD_SITE, INFRA])
        app = fixtures.ref("herdr-app-ls.json")
        app["spaces"] = [s for s in app["spaces"] if s["name"] != SITE_NAME]
        self.sc["data"]["herdr_app_ls"] = app
        self.sc["data"]["assistants"] = [a for a in fixtures.ref("assistants.json") if a["space"] != SITE]
        self.write_scenario()
        self.once(t(-2))
        self.use_tasks("ready-added")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.tells(), [])
