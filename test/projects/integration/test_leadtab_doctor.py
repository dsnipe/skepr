"""HP-17: doctor for a project whose lead is a tab: DOC-LEAD-TAB and the lead inbox part of DOC-NEWS (docs/projects/09b DOC-5, DOC-6)."""
import json
import os

from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures


class TabDoctorCase(DoctorCase):
    def setUp(self):
        super().setUp()
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("tab-lead"))

    def app_ls(self, name):
        self.write(self.scenario_path, json.dumps({"data": {"herdr_app_ls": fixtures.app_ls_fixture(name)}}))

    def tab_news(self):
        self.write(os.path.join(self.data, "state", "news", "heartbeat"), json.dumps({"ts": "2026-11-20T11:59:30Z", "pid": 4242}) + "\n")
        self.write(os.path.join(self.data, "state", "news", "apricot.json"), json.dumps(
            {"snapshot": {}, "folders": [], "pending": [], "sent": {}, "attempts": 0}))

    def put_digests(self, *stamps):
        entries = [{"id": n + 1, "ts": ts, "text": "<hp-news project=\"apricot\" from=\"%s\" to=\"%s\" count=\"1\">\n</hp-news>" % (ts, ts)}
                   for n, ts in enumerate(stamps)]
        self.write(os.path.join(self.data, "state", "news", "lead-inbox", "apricot.json"),
                   json.dumps({"next": len(entries) + 1, "digests": entries}))


class LeadTabCheck(TabDoctorCase):
    def test_doc5_a_lead_tab_that_exists_is_ok_and_names_its_terminals(self):                     # T-LT-140
        c, _done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "OK")
        self.assertIn("apricot", c["message"])
        self.assertIn("Coordinator", c["message"])
        self.assertIn("t21t", c["message"])

    def test_doc5_two_terminals_are_both_named(self):
        self.app_ls("lead-tab-two-terminals")
        c, _done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("t21t", c["message"])
        self.assertIn("t21u", c["message"])

    def test_doc5_a_missing_lead_tab_warns_with_the_agreed_words(self):                           # T-LT-141
        self.tab_news()
        self.app_ls("lead-tab-missing")
        c, done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("the project apricot has no lead until a tab named Coordinator exists in space apricot-site", c["message"])
        self.assertEqual(done.returncode, 1)

    def test_doc5_a_lead_tab_that_holds_only_a_shell_exists_so_it_is_not_reported_missing(self):   # T-LT-148
        app = fixtures.app_ls_fixture("lead-tab-two-terminals")
        for space in app["spaces"]:
            for tab in space["tabs"]:
                if tab["name"] == "Coordinator":
                    tab["terminals"] = [dict(tab["terminals"][0], app=None)]
        self.write(self.scenario_path, json.dumps({"data": {"herdr_app_ls": app}}))
        c, _done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "INFO")
        self.assertNotIn("has no lead until", c["message"])
        self.assertIn("no agent", c["message"])

    def test_doc5_herdr_app_not_answering_is_info_not_a_warning(self):                            # T-LT-142
        self.write(self.scenario_path, json.dumps({"commands": {"herdr-app ls": {"exit": 1, "stderr": "window closed"}}}))
        c, _done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("could not ask Herdr", c["message"])

    def test_doc5_only_a_bare_lead_means_nothing_to_check(self):                                  # T-LT-143
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("star"))
        c, _done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "OK")
        self.assertIn("no project's lead is a session of its own", c["message"])

    def test_doc5_a_paused_project_is_not_checked_and_no_file_is_not_an_error(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("tab-lead-paused"))
        self.app_ls("lead-tab-missing")
        self.assertEqual(self.level("DOC-LEAD-TAB"), "OK")
        os.unlink(os.path.join(self.conf, "projects.json"))
        self.assertEqual(self.level("DOC-LEAD-TAB"), "OK")

    def test_doc5_doctor_writes_nothing_for_it(self):
        before = self.hashes()
        self.doctor()
        self.assertEqual(self.hashes(), before)


class NotesDirCheck(TabDoctorCase):
    def put_notes(self, notes_dir):
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["notes_dir"] = notes_dir
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data))

    def test_doc7_no_notes_dir_is_ok(self):                                                      # T-LT-164
        c, _done = self.check("DOC-NOTES-DIR")
        self.assertEqual(c["level"], "OK")
        self.assertIn("no project sets notes_dir", c["message"])

    def test_doc7_a_folder_that_exists_is_ok(self):
        os.makedirs(os.path.join(self.root, "notes", "apricot"))
        self.put_notes("~/notes/apricot")
        c, _done = self.check("DOC-NOTES-DIR")
        self.assertEqual(c["level"], "OK")
        self.assertIn(os.path.join(self.root, "notes", "apricot"), c["message"])

    def test_doc7_a_folder_that_does_not_exist_yet_is_info_and_never_created(self):          # T-LT-165
        self.put_notes("~/notes/apricot")
        self.tab_news()
        before = self.hashes()
        c, done = self.check("DOC-NOTES-DIR")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("does not exist yet", c["message"])
        self.assertIn("the lead creates it with the first note", c["message"])
        self.assertEqual(done.returncode, 0)
        self.assertFalse(os.path.exists(os.path.join(self.root, "notes")))
        self.assertEqual(self.hashes(), before)

    def test_doc7_a_broken_file_or_no_file_is_not_this_checks_business(self):
        os.unlink(os.path.join(self.conf, "projects.json"))
        self.assertEqual(self.level("DOC-NOTES-DIR"), "OK")


class NamesCheck(TabDoctorCase):
    def test_pj35_the_lead_space_of_a_tab_lead_is_checked_like_any_space(self):                    # T-LT-147
        self.assertEqual(self.level("DOC-NAMES"), "OK")
        data = fixtures.project_data("tab-lead")
        data["names"][fixtures.SITE] = "a wrong name"
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data))
        c, _done = self.check("DOC-NAMES")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("a wrong name", c["message"])


class NewsInboxCheck(TabDoctorCase):
    def test_doc6_nothing_undelivered_is_plain_ok(self):                                          # T-LT-144
        self.tab_news()
        c, _done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "OK")
        self.assertNotIn("undelivered", c["message"])

    def test_doc6_undelivered_digests_are_info_with_their_number_and_the_age_of_the_oldest(self):   # T-LT-145
        self.tab_news()
        self.put_digests("2026-11-20T10:00:00Z", "2026-11-20T11:00:00Z")
        c, done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("2 undelivered digests", c["message"])
        self.assertIn("apricot", c["message"])
        self.assertIn("oldest 2 h", c["message"])
        self.assertEqual(done.returncode, 0)

    def test_doc6_a_digest_older_than_24_h_warns_that_the_lead_tab_is_not_prompted(self):        # T-LT-146
        self.tab_news()
        self.put_digests("2026-11-19T10:00:00Z")
        c, done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("the lead tab has not been prompted for 24 h", c["message"])
        self.assertEqual(done.returncode, 1)

    def test_doc6_exactly_24_h_is_still_info(self):
        self.tab_news()
        self.put_digests("2026-11-19T12:00:00Z")
        self.assertEqual(self.level("DOC-NEWS"), "INFO")

    def test_doc6_a_dead_loop_is_still_a_fail_before_the_inbox_is_mentioned(self):
        self.put_digests("2026-11-20T10:00:00Z")
        c, _done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "FAIL")

    def test_doc6_a_bare_lead_project_has_no_inbox_part(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("star"))
        self.healthy_news()
        self.put_digests("2026-11-19T10:00:00Z")           # a stale file: not read for a bare lead
        c, _done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "OK")
