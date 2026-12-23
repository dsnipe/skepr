"""HP-18: DOC-NUDGE and the nudge part of DOC-NEWS (docs/projects/09b DOC-8, NEWS-30)."""
import json
import os

from projects.integration.test_leadtab_doctor import TabDoctorCase
from projects.support import fixtures, scratch_tasks


class NudgeDoctor(TabDoctorCase):
    def test_doc8_ready_names_the_projects_and_the_delivery(self):                                # T-NUDGE-70
        c, done = self.check("DOC-NUDGE")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("apricot", c["message"])
        self.assertIn("holds it while the person types", c["message"])

    def test_doc8_the_check_needs_no_path_and_no_import(self):                                    # T-NUDGE-71
        """M5.5: the nudge is an import, so there is no file of Shepherdr's to look for: with no herdr_task news module at all the check is
        the same INFO (a failed import is the loop's, 'nudge failed' in its log: T-NUDGE-64)."""
        broken = scratch_tasks.write(os.path.join(self.base, "scratch-tasks"), news="raise SystemExit('SENTINEL-NEWS-WAS-IMPORTED')\n")
        c, done = self.check("DOC-NUDGE", env=self.env(PYTHONPATH=broken))
        self.assertEqual(c["level"], "INFO")
        self.assertIn("apricot", c["message"])
        self.assertNotIn("SENTINEL", done.stdout + done.stderr)

    def test_doc8_policy_off_and_no_tab_lead_are_info_too(self):                                  # T-NUDGE-73
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["policy"] = {"news_nudge": False}
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data))
        c, _ = self.check("DOC-NUDGE")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("switched off", c["message"])
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("star"))
        c, _ = self.check("DOC-NUDGE")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("no active project has a tab lead", c["message"])

    def test_news30_doc_news_shows_the_nudges_of_the_waiting_batch(self):                         # T-NUDGE-75
        self.tab_news()
        self.put_digests("2026-11-20T11:00:00Z", "2026-11-20T11:30:00Z")
        path = os.path.join(self.data, "state", "news", "lead-inbox", "apricot.json")
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        data["nudge"] = {"count": 2, "last": "2026-11-20T11:50:00Z"}
        self.write(path, json.dumps(data))
        c, _ = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("2 undelivered digests", c["message"])
        self.assertIn("2 nudges sent for them, the last 10 min ago", c["message"])

    def test_news30_no_nudge_sent_adds_no_words_to_doc_news(self):                                # T-NUDGE-76
        self.tab_news()
        self.put_digests("2026-11-20T11:00:00Z")
        c, _ = self.check("DOC-NEWS")
        self.assertNotIn("nudge", c["message"])
