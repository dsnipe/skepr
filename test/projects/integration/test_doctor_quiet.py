"""HP-20 (R1, Q-30): a quiet doctor and the rows it stopped getting wrong (docs/projects/09b DOC-9..DOC-12, CLI-27)."""
import json
import os
import re

from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures

LOOP_LS = "hc ls --label herdr.projects=loop"


class Quiet(DoctorCase):
    def test_doc10_default_prints_only_fail_and_warn_rows_and_a_summary(self):                 # T-DQ-1
        self.healthy_news()
        self.untrusted_codex()                                                            # DOC-CODEX-TRUST: one WARN
        done = self.doctor()
        lines = done.stdout.strip().splitlines()
        self.assertTrue(lines[0].startswith("WARN DOC-CODEX-TRUST "), lines)
        rows = [l for l in lines if re.match(r"^(OK|INFO|WARN|FAIL) DOC-", l)]
        self.assertEqual([r.split()[0] for r in rows], ["WARN"])
        self.assertTrue(re.match(r"^\d+ FAIL, 1 WARN, \d+ INFO, \d+ OK; --all shows the rest$", lines[-1]), lines[-1])
        self.assertEqual(done.returncode, 1)

    def test_doc10_a_healthy_install_prints_the_summary_alone(self):                           # T-DQ-2
        self.healthy_news()
        done = self.doctor()
        lines = done.stdout.strip().splitlines()
        self.assertEqual(len(lines), 1, lines)
        self.assertTrue(lines[0].startswith("0 FAIL, 0 WARN, "), lines[0])
        self.assertTrue(lines[0].endswith("--all shows the rest"))
        self.assertEqual(done.returncode, 0)

    def test_doc10_all_shows_every_row_in_the_old_format_and_the_summary(self):                # T-DQ-3
        self.healthy_news()
        done = self.doctor("--all")
        lines = done.stdout.strip().splitlines()
        rows = [l for l in lines if re.match(r"^(OK|INFO|WARN|FAIL) DOC-[A-Z-]+ \S", l)]
        self.assertGreaterEqual(len(rows), 24)
        self.assertEqual(len(rows), len(lines) - 1)
        self.assertRegex(lines[-1], r"^0 FAIL, 0 WARN, \d+ INFO, \d+ OK$")
        self.assertIn("INFO DOC-NEWS-SCOPE", done.stdout)

    def test_doc10_the_summary_counts_match_the_json_rows(self):                               # T-DQ-4
        self.healthy_news()
        done, checks = self.doctor_json()
        counts = {}
        for c in json.loads(done.stdout):
            counts[c["level"]] = counts.get(c["level"], 0) + 1
        text = self.doctor("--all").stdout.strip().splitlines()[-1]
        self.assertEqual(text, "%d FAIL, %d WARN, %d INFO, %d OK" % tuple(counts.get(k, 0) for k in ("FAIL", "WARN", "INFO", "OK")))

    def test_doc10_json_carries_every_row_with_its_level_and_ignores_all(self):                # T-DQ-5
        self.healthy_news()
        plain = json.loads(self.doctor("--json").stdout)
        full = json.loads(self.doctor("--json", "--all").stdout)
        self.assertEqual(plain, full)
        self.assertEqual(set(plain[0]), {"code", "level", "message"})
        self.assertIn("INFO", {c["level"] for c in plain})
        self.assertIn("OK", {c["level"] for c in plain})

    def test_doc10_exit_codes_do_not_depend_on_the_quiet_output(self):                         # T-DQ-6
        self.healthy_news()
        self.untrusted_codex()
        self.assertEqual(self.doctor().returncode, 1)
        self.write(os.path.join(self.conf, "projects.json"), "{ not json")
        done = self.doctor()
        self.assertEqual(done.returncode, 7)
        self.assertIn("FAIL DOC-PROJECTS", done.stdout)

    def test_doc10_a_fail_prints_before_the_warnings_and_both_before_the_summary(self):        # T-DQ-7
        self.healthy_news()
        self.untrusted_codex()
        self.write(os.path.join(self.conf, "projects.json"), "{ not json")
        levels = [l.split()[0] for l in self.doctor().stdout.strip().splitlines()[:-1]]
        self.assertEqual(levels, sorted(levels, key=["FAIL", "WARN"].index))


class UnknownSinceInstall(DoctorCase):
    LATER = "2026-11-20T13:00:00Z"

    def put(self, rows):
        self.write(os.path.join(self.data, "log", "unknown-caller.jsonl"), "".join(json.dumps(r) + "\n" for r in rows) + "not json\n")

    def row(self, ts, terminal="t1", command="x"):
        return {"ts": ts, "terminal": terminal, "command": command, "reason": "r", "candidates": []}

    def test_doc11_only_the_entries_since_the_last_install_count(self):                        # T-DQ-10
        self.put([self.row("2026-11-20T11:00:00Z"), self.row("2026-11-20T12:10:00Z"), self.row("2026-11-20T12:20:00Z")])
        c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))
        self.assertEqual(c["level"], "WARN")
        self.assertIn("2 unknown-caller entries since the last install", c["message"])

    def test_doc11_entries_older_than_the_install_alone_are_ok(self):                          # T-DQ-11
        self.put([self.row("2026-11-20T11:00:00Z"), self.row("2026-11-20T11:59:00Z")])
        c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))
        self.assertEqual(c["level"], "OK")

    def test_doc11_an_install_or_update_moves_the_line(self):                                  # T-DQ-12
        """The baseline is the `at` of the fork's record, which every run of install or update writes."""
        self.put([self.row("2026-11-20T12:10:00Z")])
        self.assertEqual(self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))[0]["level"], "WARN")
        self.set_at("2026-11-20T12:30:00Z")
        c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))
        self.assertEqual(c["level"], "OK")

    def test_doc11_the_baseline_is_read_as_the_local_time_the_fork_writes(self):               # T-DQ-13
        self.put([self.row("2026-11-20T12:10:00Z"), self.row("2026-11-20T12:20:00Z")])
        self.set_at("2026-11-20T12:15:00Z")
        c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))
        self.assertEqual(c["level"], "WARN")
        self.assertIn("1 unknown-caller entry since", c["message"])

    def test_doc11_the_news_loops_own_terminal_is_never_counted(self):                         # T-DQ-14
        self.put([self.row("2026-11-20T12:10:00Z", "t7loop", "user-prompt-submit"), self.row("2026-11-20T12:11:00Z", "t5x")])
        self.write(self.scenario_path, json.dumps({"commands": {LOOP_LS: {"stdout": json.dumps(
            {"machines": [], "terminals": [{"address": "t7loop", "state": "live"}]})}}}))
        c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))
        self.assertEqual(c["level"], "WARN")
        self.assertIn("1 unknown-caller entry since", c["message"])

    def test_doc11_when_the_loop_cannot_be_asked_the_entries_still_count(self):               # T-DQ-15
        self.put([self.row("2026-11-20T12:10:00Z", "t7loop")])
        self.write(self.scenario_path, json.dumps({"commands": {LOOP_LS: {"exit": 1, "stderr": "no core"}}}))
        self.assertEqual(self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))[0]["level"], "WARN")

    def test_doc11_no_record_means_no_line_and_the_old_24_hour_window_applies(self):          # T-DQ-16
        self.put([self.row("2026-11-20T12:10:00Z"), self.row("2026-11-18T12:00:00Z")])
        record = os.path.join(self.root, ".config", "herdr-app", "data", "shepherdr", "installed.json")
        for broken in (None, "garbage", '{"at": "soon"}', '{"version": "3.1.46"}'):          # missing, unreadable, no moment, no `at`
            if broken is None:
                os.unlink(record)
            else:
                self.write(record, broken)
            c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW=self.LATER))
            self.assertEqual(c["level"], "WARN", broken)
            self.assertIn("1 unknown-caller entry", c["message"], broken)


class LabelsOfAWorker(DoctorCase):
    def run_as(self, terminal, labels):
        self.write(self.scenario_path, json.dumps({"terminals": {terminal: {"labels": labels}}}))
        return self.check("DOC-LABELS", env=self.env(HC_TERMINAL_ID=terminal))[0]

    def test_doc12_a_task_worker_without_place_labels_is_info(self):                           # T-DQ-20
        c = self.run_as("t5w", {"herdr.task": "HP-20", "herdr.agent": "claude"})
        self.assertEqual(c["level"], "INFO")
        self.assertIn("task worker", c["message"])

    def test_doc12_a_terminal_that_should_have_the_place_labels_still_warns(self):              # T-DQ-21
        c = self.run_as("t5x", {"herdr.agent": "claude", "herdr.tab": "tb1"})
        self.assertEqual(c["level"], "WARN")
        self.assertIn("lacks the place labels", c["message"])

    def test_doc12_a_task_label_with_a_space_label_is_not_a_worker_case(self):                 # T-DQ-22
        c = self.run_as("t5y", {"herdr.task": "HP-20", "herdr.space": "sp1"})
        self.assertEqual(c["level"], "WARN")

    def test_doc12_labels_complete_is_ok(self):
        self.assertEqual(self.run_as("t5z", {"herdr.space": "sp1", "herdr.tab": "tb1"})["level"], "OK")


class LeadlessRow(DoctorCase):
    def rows(self, name):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text(name))
        return [c for c in json.loads(self.doctor("--json").stdout) if c["code"] == "DOC-LEADLESS"]

    def test_doc9_one_info_per_project_of_two_or_more_spaces_without_a_lead(self):             # T-DQ-30
        rows = self.rows("no-lead-three-spaces")
        self.assertEqual([r["level"] for r in rows], ["INFO"])
        self.assertEqual(rows[0]["message"], "project apricot has 3 spaces and no lead yet: add one (lead in projects.json)")

    def test_doc9_two_leadless_projects_give_two_rows(self):                                   # T-DQ-31
        data = fixtures.project_data("no-lead-two-spaces")
        data["projects"]["second"] = {"members": [fixtures.AMBER, fixtures.HPSPACE]}
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data))
        rows = [c for c in json.loads(self.doctor("--json").stdout) if c["code"] == "DOC-LEADLESS"]
        self.assertEqual([r["level"] for r in rows], ["INFO", "INFO"])
        self.assertIn("project second has 2 spaces", rows[1]["message"])

    def test_doc9_a_project_of_one_space_stays_silent(self):                                   # T-DQ-32
        self.assertEqual([r["level"] for r in self.rows("no-lead")], ["OK"])

    def test_doc9_a_project_with_a_lead_is_not_listed(self):
        self.assertEqual([r["level"] for r in self.rows("star")], ["OK"])

    def test_doc9_it_never_changes_the_exit_code_and_the_quiet_output_hides_it(self):          # T-DQ-33
        self.healthy_news()
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("no-lead-two-spaces"))
        done = self.doctor()
        self.assertNotIn("DOC-LEADLESS", done.stdout)
        self.assertIn("INFO DOC-LEADLESS", self.doctor("--all").stdout)
