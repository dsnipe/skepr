"""HP-40 (space identity, step I2): hp doctor and the peers' "no Assistant" line for a space that was closed and opened again judge it through
the rule (WHO-20, DOC-23): it is neither "not in Herdr" nor "no Assistant running"; DOC-STALE-SPACE still says what to run."""
import json
import os

from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures
from projects.support.fixtures import INFRA, SITE

DEAD = "sp" + "9" * 32
SITE_FOLDER = "/Users/robin/Code/Acme Vendors/apricot-site"
INFRA_FOLDER = "/Users/robin/Code/Acme Vendors/apricot-infra"


class ReopenedDoctor(DoctorCase):
    def put(self, fixture="star", folders=True):
        data = fixtures.project_data(fixture)
        project = data["projects"]["apricot"]
        if isinstance(project.get("lead"), str) and project["lead"].startswith("tab:"):
            project["lead"] = "tab:%s#Coordinator" % DEAD
        project["members"] = [DEAD if m == SITE else m for m in project.get("members", [])]
        data["names"] = {k: v for k, v in data["names"].items() if k != SITE}
        data["names"][DEAD] = "apricot-site"
        if folders:
            data["folders"] = {DEAD: SITE_FOLDER, INFRA: INFRA_FOLDER}
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data))

    def test_doc23_a_reopened_member_is_not_reported_as_missing_from_herdr(self):                         # T-RI-50
        self.put()
        c, _done = self.check("DOC-NAMES")
        self.assertEqual(c["level"], "OK", c["message"])

    def test_doc23_a_closed_member_still_is(self):                                                        # T-RI-51
        self.put()
        app = fixtures.ref("herdr-app-ls.json")
        app["spaces"] = [s for s in app["spaces"] if s["id"] != SITE]
        self.write(self.scenario_path, json.dumps({"data": {"herdr_app_ls": app}}))
        c, _done = self.check("DOC-NAMES")
        self.assertEqual(c["level"], "WARN")

    def test_doc23_the_stale_row_still_says_reopened_and_what_to_run(self):                               # T-RI-52
        self.put()
        c, _done = self.check("DOC-STALE-SPACE")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("reopened as apricot-site", c["message"])

    def test_doc23_the_lead_tab_of_a_reopened_space_is_found(self):                                       # T-RI-53
        self.put("tab-lead")
        c, _done = self.check("DOC-LEAD-TAB")
        self.assertEqual(c["level"], "OK", c["message"])
        self.assertIn("t21t", c["message"])
