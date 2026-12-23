"""HP-30 (Q-45, Q-46): the hooks' timeouts in the agents' configs, the run's own deadline, and the evidence row
(docs/projects/09a HK-TO-1..3, docs/projects/09b INS-36, DOC-18, DOC-19)."""
import json
import os
import subprocess
import sys
import time
import unittest
from datetime import datetime, timedelta, timezone

from hp import hookevents, hooklimits
from projects.integration.test_doctor import DoctorCase
from projects.integration.test_leadtab_news import InjectionCase, NOON as NOON_LEAD
from projects.integration.test_userprompt import hook_input, HOOK_SH
from projects.support import fixtures
from projects.support.inproc import real_process
from projects.support.fixtures import COORD
from projects.support.sandbox import SandboxTestCase

NOW = datetime(2026, 11, 20, 12, 0, 0, tzinfo=timezone.utc)       # the doctor tests run at HP_NOW of install_env


def stamp(delta):
    return (NOW + delta).strftime("%Y-%m-%dT%H:%M:%SZ")


NEW = {"SessionStart": 15, "PreToolUse": 10, "UserPromptSubmit": 15}


class Limits(unittest.TestCase):
    def test_hkto1_one_table_gives_the_host_limits_and_the_deadlines(self):                         # T-TO-01
        self.assertEqual(hooklimits.TIMEOUT_S, {"session-start": 15, "pre-tool-use": 10, "user-prompt-submit": 15})
        self.assertEqual([round(hooklimits.deadline_s(e), 3) for e in ("session-start", "pre-tool-use", "user-prompt-submit")], [12, 8, 12])
        self.assertEqual(hooklimits.CALL_S, 3)

    def test_hkto1_the_doctor_reads_its_expected_timeouts_from_the_same_table(self):                   # T-TO-02
        for agent in ("claude", "codex"):
            got = {event: timeout for event, _, _, timeout in hookevents.events_of(agent)}
            self.assertEqual(got, NEW, agent)

    def test_hkto1_a_hook_run_does_not_load_the_doctors_hook_table_for_its_numbers(self):               # T-TO-03
        code = "import sys; from hp import cli; print([m for m in ('hp.hookevents', 'hp.doctor') if m in sys.modules])"
        done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                              env={"PYTHONPATH": os.path.join(fixtures.MOD, "lib"),
                                   "PATH": os.environ.get("PATH", ""), "PYTHONDONTWRITEBYTECODE": "1",
                                   "HOME": os.environ["HOME"]})        # test/home_guard.py wants one in every child
        self.assertEqual(done.stdout.strip(), "[]", done.stderr)


class TimeoutRow(DoctorCase):
    def test_doc18_matching_timeouts_are_ok(self):                                                       # T-TO-20
        row, _ = self.check("DOC-HOOK-TIMEOUT")
        self.assertEqual(row["level"], "OK")

    def set_timeout(self, path, event, value):
        data = self.read_json(path)
        for group in data["hooks"][event]:
            for hook in group["hooks"]:
                if "hp-hook.sh" in hook["command"]:
                    if value is None:
                        hook.pop("timeout", None)
                    else:
                        hook["timeout"] = value
        self.write(path, json.dumps(data, indent=2) + "\n")

    def test_doc18_a_different_timeout_is_one_warn_row_that_names_the_fix(self):                          # T-TO-21
        self.set_timeout(self.claude, "UserPromptSubmit", 5)
        self.set_timeout(self.claude, "PreToolUse", 5)
        self.set_timeout(self.codex, "UserPromptSubmit", 5)
        done, checks = self.doctor_json()
        rows = [c for c in json.loads(done.stdout) if c["code"] == "DOC-HOOK-TIMEOUT"]
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["level"], "WARN")
        for word in ("UserPromptSubmit", "PreToolUse", "5 s", "15 s", "10 s", "shepherdr update", ".claude/settings.json", ".codex/hooks.json"):
            self.assertIn(word, row["message"])
        self.assertIn("DOC-HOOK-TIMEOUT", self.doctor().stdout)                                            # the quiet doctor shows a WARN

    def test_doc18_a_missing_timeout_counts(self):                                                          # T-TO-22
        self.set_timeout(self.claude, "SessionStart", None)
        self.assertEqual(self.level("DOC-HOOK-TIMEOUT"), "WARN")

    # T-TO-23 (the row clears after `shepherdr update`) runs the real update: test_fork_tree.RealInstall

    def test_doc18_two_configs_that_do_not_parse_leave_nothing_to_judge(self):         # T-TO-26
        self.write(self.claude, "{ not json")
        self.write(self.codex, "{ not json")
        c, _ = self.check("DOC-HOOK-TIMEOUT")
        self.assertEqual(c["level"], "INFO")

    def test_doc18_a_foreign_entrys_timeout_is_not_judged(self):                                            # T-TO-24
        data = self.read_json(self.claude)
        data["hooks"]["PreToolUse"].insert(0, {"hooks": [{"type": "command", "command": "/opt/x", "timeout": 1}]})
        self.write(self.claude, json.dumps(data, indent=2) + "\n")
        self.assertEqual(self.level("DOC-HOOK-TIMEOUT"), "OK")

    def test_doc18_nothing_installed_in_a_half_is_not_this_rows_business(self):                              # T-TO-25
        os.unlink(self.codex)
        self.assertEqual(self.level("DOC-HOOK-TIMEOUT"), "OK")                    # the Claude half is judged and right


class SlowRow(DoctorCase):
    def log(self, *rows):
        path = os.path.join(self.data, "log", "hook-timing.jsonl")
        self.write(path, "".join((r if isinstance(r, str) else json.dumps(r)) + "\n" for r in rows))

    def row(self, ago, event="user-prompt-submit", elapsed=4.2, deadline=False):
        return {"ts": stamp(-ago), "event": event, "elapsed_s": elapsed, "deadline": deadline}

    def test_doc19_no_log_is_info_none(self):                                                              # T-TO-30
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertEqual(row["level"], "INFO")
        self.assertIn("no slow", row["message"])

    def test_doc19_the_count_of_the_last_24_hours_is_info_up_to_five(self):                                # T-TO-31
        self.log(*[self.row(timedelta(hours=h)) for h in range(1, 6)], self.row(timedelta(hours=25)), self.row(timedelta(hours=30)))
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertEqual(row["level"], "INFO")
        self.assertIn("5 ", row["message"])
        self.assertIn("24 h", row["message"])

    def test_doc19_more_than_five_is_a_warn_that_says_what_to_look_at(self):                                # T-TO-32
        self.log(*[self.row(timedelta(minutes=m)) for m in range(1, 7)])
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertEqual(row["level"], "WARN")
        self.assertIn("6 ", row["message"])
        self.assertIn("hook-timing.jsonl", row["message"])
        self.assertIn("DOC-HOOK-SLOW", self.doctor().stdout)

    def test_doc19_runs_cut_by_the_deadline_count_and_are_named(self):                                      # T-TO-33
        self.log(self.row(timedelta(minutes=1), deadline=True), self.row(timedelta(minutes=2)))
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertIn("2 ", row["message"])
        self.assertIn("1 hit", row["message"])

    def test_doc19_damaged_lines_and_future_stamps_are_ignored(self):                                      # T-TO-34
        self.log("{not json", "[]", json.dumps({"ts": "x"}), json.dumps({"ts": stamp(timedelta(hours=2)), "event": "x"}), self.row(timedelta(minutes=1)))
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertEqual(row["level"], "INFO")
        self.assertIn("1 ", row["message"])

    def test_doc19_doctor_writes_nothing_for_it(self):                                                      # T-TO-35
        self.log(self.row(timedelta(minutes=1)))
        before = self.hashes()
        self.doctor("--all")
        self.assertEqual(self.hashes(), before)


@real_process("wall time of a hook run against slow tools; its subclasses in test_hooktrace read the import time of a new interpreter")
class RunDeadline(InjectionCase):
    """A run that is waiting on slow tools ends at its own deadline, with what it has, and says so (HK-TO-2, HK-TO-3)."""

    def setUp(self):
        super().setUp()
        self.timing = os.path.join(self.data, "log", "hook-timing.jsonl")

    def lines(self):
        try:
            with open(self.timing, encoding="utf-8") as f:
                return [json.loads(l) for l in f.read().splitlines()]
        except OSError:
            return []

    def slow_tools(self, seconds=300):
        self.scenario(terminals=self.scenario_terminals(), delays={
            "hc get " + COORD: seconds, "hc ls": seconds, "herdr-app ls": seconds, "herdr-task assistants": seconds, "hc server status": seconds})

    def scenario_terminals(self):
        from projects.support import fixtures
        return fixtures.lead_tab_scenario_terminals()

    def test_hkto2_the_prompt_hook_stops_waiting_at_the_deadline_prints_nothing_and_keeps_the_digest(self):     # T-TO-40
        self.box.append("apricot", self.digest(), NOON_LEAD)
        self.slow_tools()      # only the run's deadline can end this: no call has a limit of its own, and the tools outlast the test's
        out = self.prompt(HP_HOOK_DEADLINE="0.6", HP_TIMEOUT="600")
        self.assertEqual(out, "")
        self.assertEqual(len(self.box.load("apricot")), 1)
        rows = self.lines()
        self.assertEqual([(r["event"], r["deadline"]) for r in rows], [("user-prompt-submit", True)])
        self.assertGreater(rows[0]["elapsed_s"], 0.3)
        self.assertRegex(rows[0]["ts"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

    def test_hkto2_a_slow_start_of_a_session_is_cut_too(self):                                                 # T-TO-41
        self.slow_tools()
        done = subprocess.run(["sh", HOOK_SH, "session-start"], input=json.dumps({"source": "startup"}),
                              env=self.env(COORD, HP_HOOK_DEADLINE="0.6", HP_TIMEOUT="600"), capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0)
        self.assertEqual([(r["event"], r["deadline"]) for r in self.lines()], [("session-start", True)])

    def test_hkto2_the_send_check_is_cut_too_and_lets_the_send_through(self):                                  # T-TO-42
        self.put_projects("star")
        self.scenario(delays={"hc ls": 8, "hc get t1v": 8, "herdr-app ls": 8, "herdr-task assistants": 8, "hc server status": 8})
        done = subprocess.run(["sh", HOOK_SH, "pre-tool-use"], input=self.pre_input("hc send t2v hello"),
                              env=self.env("t1v", HP_HOOK_DEADLINE="0.6", HP_TIMEOUT="600"), capture_output=True, text=True, timeout=60)
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertEqual([(r["event"], r["deadline"]) for r in self.lines()], [("pre-tool-use", True)])

    def pre_input(self, command):
        from projects.integration.test_pretool import hook_input as pre
        return pre(command)

    def test_hkto3_a_run_over_the_slow_limit_is_logged_even_without_the_deadline(self):                        # T-TO-43
        self.prompt(HP_HOOK_SLOW_S="0")
        rows = self.lines()
        self.assertEqual([(r["event"], r["deadline"]) for r in rows], [("user-prompt-submit", False)])

    def test_hkto3_a_quick_run_leaves_no_line(self):                                                           # T-TO-44
        self.prompt(HP_HOOK_SLOW_S="1000")
        self.assertEqual(self.lines(), [])

    def test_hkto3_the_default_slow_limit_is_three_seconds(self):                                              # T-TO-45
        self.assertEqual(hooklimits.SLOW_S, 3.0)

    def test_hkto3_the_log_does_not_grow_without_bound(self):                                                  # T-TO-47
        os.makedirs(os.path.dirname(self.timing), exist_ok=True)
        with open(self.timing, "w", encoding="utf-8") as f:
            for n in range(3000):
                f.write(json.dumps({"ts": "2026-11-19T00:00:00Z", "event": "pre-tool-use", "elapsed_s": 4.0 + n / 10000, "deadline": False}) + "\n")
        self.prompt(HP_HOOK_SLOW_S="0")
        rows = self.lines()
        self.assertLessEqual(len(rows), hooklimits.KEEP_LINES + 1)
        self.assertGreater(len(rows), 100)
        self.assertEqual(rows[-1]["event"], "user-prompt-submit")           # the newest line is kept
        self.assertEqual(rows[-2]["elapsed_s"], 4.0 + 2999 / 10000)         # and so are the newest of the old ones

    def test_hkto2_the_deadline_never_blocks_a_normal_run(self):                                               # T-TO-46
        self.box.append("apricot", self.digest(), NOON_LEAD)
        self.assertEqual(self.context(self.prompt()), self.digest())
        self.assertEqual(self.lines(), [])


if __name__ == "__main__":
    unittest.main()
