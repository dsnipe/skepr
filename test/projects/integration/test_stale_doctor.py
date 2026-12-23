"""HP-32: hp doctor names a closed space in a project and the command that repairs it (docs/projects/09b DOC-20, PC-24)."""
import json

from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures
from projects.integration.test_project_stale import window_folder
from projects.support.fixtures import AMBER, INFRA, SITE

DEAD, DEAD2 = "sp" + "9" * 32, "sp" + "8" * 32


class StaleDoctor(DoctorCase):
    def put(self, data):
        self.write(self.conf + "/projects.json", json.dumps(data, indent=2))

    def stale_data(self):
        data = fixtures.project_data("no-lead-two-spaces")
        data["projects"]["apricot"]["members"] = [DEAD, INFRA]
        data["names"] = {DEAD: "apricot-site", INFRA: "apricot-infra"}
        return data

    def rows(self, *args):
        done = self.doctor("--json", *args)
        return [c for c in json.loads(done.stdout) if c["code"] == "DOC-STALE-SPACE"]

    def test_doc20_a_closed_space_is_one_warn_that_names_it_and_the_exact_fix(self):                        # T-STL-150
        self.put(self.stale_data())
        (row,) = self.rows()
        self.assertEqual(row["level"], "WARN")
        self.assertIn("apricot", row["message"])
        self.assertIn("apricot-site", row["message"])
        self.assertIn("closed; a space of that name is open, folder not recorded", row["message"])    # an old file: no folder was recorded (PJ-44)
        self.assertIn("bin/hp project repair apricot", row["message"])
        self.assertNotIn(DEAD, row["message"])

    def test_pj44_with_the_folder_recorded_the_row_says_reopened_as_and_names_the_fix(self):                   # T-ID-80
        data = self.stale_data()
        data["folders"] = {DEAD: window_folder("apricot-site"), INFRA: window_folder("apricot-infra")}
        self.put(data)
        (row,) = self.rows()
        self.assertEqual(row["level"], "WARN")
        self.assertIn("apricot-site (reopened as apricot-site)", row["message"])
        self.assertIn("Fix: ", row["message"])
        self.assertIn("project repair apricot", row["message"])

    def test_pj44_a_space_of_another_machine_is_an_info_away_never_closed(self):                                # T-ID-81
        data = self.stale_data()
        data["projects"]["apricot"]["members"] = ["far/" + DEAD, INFRA]
        data["names"] = {"far/" + DEAD: "edge", INFRA: "apricot-infra"}
        self.put(data)
        (row,) = self.rows()
        self.assertEqual(row["level"], "INFO")
        self.assertIn("away", row["message"])
        self.assertNotIn("closed", row["message"].replace("not closed", ""))

    def test_pj44_ambiguous_is_a_warn_that_names_both(self):                                                    # T-ID-82
        app = fixtures.ref("herdr-app-ls.json")
        site = next(s for s in app["spaces"] if s["name"] == "apricot-site")
        app["spaces"].append(dict(site, id="sp" + "7" * 32))
        self.write(self.scenario_path, json.dumps({"data": {"herdr_app_ls": app}}))
        data = self.stale_data()
        data["folders"] = {DEAD: window_folder("apricot-site")}
        self.put(data)
        (row,) = self.rows()
        self.assertEqual(row["level"], "WARN")
        self.assertIn("ambiguous: 2 open spaces are called", row["message"])

    def test_doc21_the_folders_row_is_an_info_naming_the_project_and_the_command_that_records_them(self):          # T-ID-83
        self.put(fixtures.project_data("no-lead-two-spaces"))
        done = self.doctor("--json", "--all")
        (row,) = [c for c in json.loads(done.stdout) if c["code"] == "DOC-SPACE-FOLDERS"]
        self.assertEqual(row["level"], "INFO")
        self.assertIn("apricot: 2 spaces with no recorded folder", row["message"])
        self.assertIn("project repair apricot", row["message"])
        data = fixtures.project_data("no-lead-two-spaces")
        data["folders"] = {SITE: window_folder("apricot-site"), INFRA: window_folder("apricot-infra")}
        self.put(data)
        done = self.doctor("--json", "--all")
        (row,) = [c for c in json.loads(done.stdout) if c["code"] == "DOC-SPACE-FOLDERS"]
        self.assertEqual(row["level"], "OK")

    def test_doc20_a_closed_space_with_no_twin_gets_no_fix_command_but_a_way_out(self):                      # T-STL-151
        data = self.stale_data()
        data["names"][DEAD] = "no-such-space"
        self.put(data)
        (row,) = self.rows()
        self.assertEqual(row["level"], "WARN")
        self.assertIn("no-such-space", row["message"])
        self.assertNotIn("Fix: ", row["message"])
        self.assertIn("--space <name> --as <open space>", row["message"])
        self.assertIn("project remove apricot", row["message"])

    def test_doc20_one_row_per_project_and_a_clean_file_is_ok(self):                                         # T-STL-152
        data = self.stale_data()
        data["projects"]["docs"] = {"title": "Docs", "members": [DEAD2, AMBER]}
        data["names"][DEAD2] = "gone"
        self.put(data)
        rows = self.rows()
        self.assertEqual(len(rows), 2)
        self.assertEqual({r["level"] for r in rows}, {"WARN"})
        self.put(fixtures.project_data("star"))
        (row,) = self.rows()
        self.assertEqual(row["level"], "OK")

    def test_doc20_it_is_skipped_not_wrong_when_herdr_does_not_list_the_window(self):                         # T-STL-153
        self.put(self.stale_data())
        self.write(self.scenario_path, json.dumps({"commands": {"herdr-app ls": {"exit": 1, "stderr": "window closed"}}}))
        (row,) = self.rows()
        self.assertEqual(row["level"], "INFO")
        self.assertIn("skipped", row["message"])

    def test_doc20_the_exit_code_is_1_for_the_warning_and_nothing_is_written(self):                           # T-STL-154
        self.put(self.stale_data())
        before = self.hashes()
        self.assertEqual(self.doctor().returncode, 1)
        self.assertEqual(self.hashes(), before)
