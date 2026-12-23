"""SF-54: the usage limits come from the status line's cache and Codex's logs, and a task pauses near its limit."""

import home_guard  # noqa: F401  (a throwaway HOME first)

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
sys.path.insert(0, BIN)

from herdr_task import agents, automations, commands, launch, machine, news, pause, queues, tick  # noqa: E402

T0 = 1_800_000_000_000
HOUR = 3600 * 1000


def line(five=None, week=None, reset=T0 + HOUR):
    out = {}
    if five is not None:
        out["five_hour"] = {"used_percentage": five, "resets_at": reset / 1000}
    if week is not None:
        out["seven_day"] = {"used_percentage": week, "resets_at": (T0 + 90 * HOUR) / 1000}
    return {"session_id": "x", "rate_limits": out}


class Cache(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = os.path.join(self.tmp, "sub", "limits.json")

    def save(self, *a, at=T0, **k):
        return machine.save_claude(line(*a, **k), self.path, at)

    def used(self):
        return {w["name"]: w["used"] for w in machine.claude(self.path)["windows"]}

    def test_both_windows_are_kept_and_read(self):
        self.assertTrue(self.save(62.5, 31))
        got = machine.claude(self.path)
        self.assertEqual(got, {"state": "ok", "at": T0, "windows": [
            {"name": "5-hour", "used": 62.5, "resets_at": T0 + HOUR, "at": T0},
            {"name": "Weekly", "used": 31.0, "resets_at": T0 + 90 * HOUR, "at": T0}]})

    def test_an_idle_sessions_older_numbers_do_not_lower_them(self):
        self.save(80, 31)
        self.assertFalse(self.save(40, 31))
        self.assertEqual(self.used()["5-hour"], 80)
        self.assertTrue(self.save(85, 31, reset=T0 + HOUR + 3000))  # the same window, its reset a few seconds off
        self.assertEqual(self.used()["5-hour"], 85)

    def test_a_new_window_replaces_and_an_earlier_one_is_ignored(self):
        self.save(95, reset=T0 + HOUR)
        self.assertTrue(self.save(3, reset=T0 + 6 * HOUR))
        self.assertEqual(self.used()["5-hour"], 3)
        self.assertFalse(self.save(95, reset=T0 + HOUR))

    def test_a_window_already_reset_is_not_saved(self):
        self.assertFalse(self.save(95, at=T0 + 2 * HOUR))
        self.assertFalse(os.path.exists(self.path))

    def test_no_rate_limits_or_junk_writes_nothing(self):
        for payload in ({}, [], {"rate_limits": None}, {"rate_limits": {"five_hour": {"used_percentage": "9"}}}):
            self.assertFalse(machine.save_claude(payload, self.path, T0))
        self.assertFalse(os.path.exists(self.path))

    def test_the_weekly_number_follows_and_carries_its_own_age(self):
        self.save(1, 10, at=T0)
        self.save(2, 19, at=T0 + 600_000)
        self.save(3, at=T0 + 1_200_000)  # a turn that says nothing about the week
        got = machine.claude(self.path, T0 + 1_200_000)
        week = got["windows"][1]
        self.assertEqual((week["used"], week["at"]), (19.0, T0 + 600_000))
        self.assertEqual(got["at"], T0 + 600_000)  # the read is as old as its oldest live window

    def turn(self, at, api, week=19, session="x"):
        payload = {**line(week=week), "session_id": session, "cost": {"total_api_duration_ms": api}}
        machine.save_claude(payload, self.path, at)
        return machine.claude(self.path, at)["at"]

    def test_the_same_number_after_a_new_answer_is_newly_read(self):
        self.assertEqual(self.turn(T0, 100), T0)
        self.assertEqual(self.turn(T0 + 1_200_000, 200), T0 + 1_200_000)
        self.assertEqual(self.turn(T0 + 2_400_000, 300, week=18), T0 + 1_200_000)  # a lower number is older

    def test_an_idle_session_redrawing_does_not_renew_an_old_number(self):
        self.turn(T0, 100)
        # a session not seen before may have been idle for hours: it is remembered, its number is not newly read
        self.assertEqual(self.turn(T0 + 1000, 50, session="y"), T0)
        self.assertEqual(self.turn(T0 + 1_200_000, 100), T0)
        self.assertEqual(self.turn(T0 + 1_300_000, 50, session="y"), T0)  # nor two of them taking turns
        self.assertFalse(self.save(week=19, at=T0 + 1_400_000))  # nor one that says nothing about its answers

    def test_a_refilled_window_does_not_age_the_read(self):
        self.save(50, 10, at=T0)
        self.save(week=11, at=T0 + 2 * HOUR)  # the 5-hour window has refilled by now
        self.assertEqual(machine.claude(self.path, T0 + 2 * HOUR)["at"], T0 + 2 * HOUR)

    def test_no_numbers_yet_says_so(self):
        with mock.patch.object(machine, "which", lambda n: "/bin/claude"):
            self.assertEqual(machine.claude(self.path), {"state": "unknown", "why": machine.NO_CLAUDE_YET})
        with mock.patch.object(machine, "which", lambda n: None):
            self.assertIsNone(machine.claude(self.path))

    def test_reading_starts_nothing(self):
        self.save(50, 10)
        boom = mock.Mock(side_effect=AssertionError("a process was started"))
        with mock.patch.object(subprocess, "run", boom), mock.patch.object(subprocess, "Popen", boom):
            machine.claude(self.path)
            machine.codex(self.tmp)

    def test_no_sign_in_is_read_anywhere_in_the_reader(self):
        with open(machine.__file__) as f:
            src = f.read()
        for word in ("find-generic-password", "Claude Code-credentials", "claudeAiOauth", ".credentials.json", "auth.json"):
            self.assertNotIn(word, src)


class CodexLongSession(unittest.TestCase):
    def test_a_session_begun_days_ago_and_still_working_is_the_newest(self):
        home = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, home, True)

        def log(day, used, stamp):
            folder = os.path.join(home, "sessions", "2027", "01", day)
            os.makedirs(folder)
            path = os.path.join(folder, "rollout.jsonl")
            with open(path, "w") as f:
                f.write(json.dumps({"timestamp": stamp, "payload": {"type": "token_count", "rate_limits": {
                    "secondary": {"used_percent": used, "window_minutes": 10080}}}}) + "\n")
            seconds = machine.time.mktime(machine.time.strptime(stamp[:19], "%Y-%m-%dT%H:%M:%S"))
            os.utime(path, (seconds, seconds))
        log("10", 19.0, "2027-01-15T12:00:00.000Z")  # begun on the 10th, written today
        log("13", 8.0, "2027-01-13T10:00:00.000Z")
        log("14", 10.0, "2027-01-14T10:00:00.000Z")
        self.assertEqual(machine.codex(home)["windows"][0]["used"], 19.0)


class CodexLogs(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.home, True)

    def log(self, day, name, *lines):
        folder = os.path.join(self.home, "sessions", "2027", "01", day)
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, name + ".jsonl"), "w") as f:
            for x in lines:
                f.write(json.dumps(x) + "\n")

    def count(self, stamp, used, **more):
        return {"timestamp": stamp, "type": "event_msg", "payload": {"type": "token_count", "rate_limits": {
            "primary": {"used_percent": used, "window_minutes": 300, **more},
            "secondary": {"used_percent": 7.0, "window_minutes": 10080, "resets_at": 1800500000}, "plan_type": "pro"}}}

    def test_the_last_numbers_of_the_newest_log(self):
        self.log("14", "a", self.count("2027-01-14T10:00:00.000Z", 11.0, resets_at=1800000000))
        self.log("15", "b", self.count("2027-01-15T10:00:00.000Z", 20.0, resets_at=1800010000),
                 self.count("2027-01-15T11:00:00.000Z", 42.0, resets_at=1800010000),
                 {"type": "event_msg", "payload": {"type": "token_count", "rate_limits": None}})
        got = machine.codex(self.home)
        self.assertEqual(got["plan"], "pro")
        self.assertEqual(got["windows"], [{"name": "5-hour", "used": 42.0, "resets_at": 1800010000000},
                                          {"name": "Weekly", "used": 7.0, "resets_at": 1800500000000}])

    def test_a_relative_reset_counts_from_the_line(self):
        self.log("15", "b", self.count("2027-01-15T11:00:00.000Z", 42.0, resets_in_seconds=60))
        got = machine.codex(self.home)
        self.assertEqual(got["windows"][0]["resets_at"], got["at"] + 60000)

    def test_no_logs(self):
        with mock.patch.object(machine, "which", lambda n: "/bin/codex"):
            self.assertEqual(machine.codex(self.home), {"state": "unknown", "why": machine.NO_CODEX_YET})


class PauseUntil(unittest.TestCase):
    def read(self, used, reset=T0 + HOUR, name="5-hour"):
        return {"state": "ok", "windows": [{"name": name, "used": used, "resets_at": reset}]}

    def test_from_90_percent_of_the_5_hour_window(self):
        self.assertIsNone(machine.pause_until(self.read(89.9), T0))
        self.assertEqual(machine.pause_until(self.read(90), T0), (T0 + HOUR, 90))

    def test_not_after_its_reset_nor_for_the_week(self):
        self.assertIsNone(machine.pause_until(self.read(99), T0 + 2 * HOUR))
        self.assertIsNone(machine.pause_until(self.read(99, name="Weekly"), T0))
        self.assertIsNone(machine.pause_until({"state": "unknown"}, T0))


class StatusLine(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.cache = os.path.join(self.tmp, "limits.json")
        self.env = {**os.environ, "SHEPHERDR_LIMITS_CACHE": self.cache, "HERDR_TASK_STORE": os.path.join(self.tmp, "store"),
                    "SHEPHERDR_NO_MIGRATE": "1"}

    def run_line(self, stdin, *args):
        return subprocess.run([sys.executable, os.path.join(BIN, "herdr-task"), "_statusline", *args], input=stdin, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=30)

    def test_it_keeps_the_numbers_and_prints_the_persons_own_line(self):
        sent = json.dumps({"rate_limits": {"five_hour": {"used_percentage": 71, "resets_at": 4_000_000_000}}, "model": "m"})
        r = self.run_line(sent, "--then", "tr a-z A-Z")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, sent.upper(), ""))
        with open(self.cache) as f:
            self.assertEqual(json.load(f)["five_hour"]["used"], 71)

    def test_junk_still_draws_the_line(self):
        r = self.run_line("not json", "--then", "echo fine")
        self.assertEqual((r.returncode, r.stdout), (0, "fine\n"))

    def own(self, sent, user=None, project=None):
        """`_statusline --own` (chats Shepherdr starts) with the person's and the folder's settings as given."""
        home, folder = os.path.join(self.tmp, "home"), os.path.join(self.tmp, "repo")
        for path, command in ((os.path.join(home, "settings.json"), user), (os.path.join(folder, ".claude", "settings.json"), project)):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                json.dump({"statusLine": {"type": "command", "command": command}} if command else {}, f)
        self.env["CLAUDE_CONFIG_DIR"] = home
        return self.run_line(json.dumps({**sent, "workspace": {"project_dir": folder}}), "--own")

    def test_own_runs_the_persons_line_and_keeps_the_numbers(self):
        sent = {"rate_limits": {"seven_day": {"used_percentage": 19, "resets_at": 4_000_000_000}}}
        r = self.own(sent, user="echo mine")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "mine\n", ""))
        with open(self.cache) as f:
            self.assertEqual(json.load(f)["seven_day"]["used"], 19)

    def test_own_takes_the_folders_line_first(self):
        self.assertEqual(self.own({}, user="echo mine", project="echo folders").stdout, "folders\n")

    def test_own_without_a_line_or_with_a_wrapped_one_prints_nothing(self):
        self.assertEqual(self.own({}).stdout, "")
        self.assertEqual(self.own({}, user="herdr-task _statusline --own").stdout, "")

    def test_the_persons_line_is_wrapped(self):
        folder = os.path.join(self.tmp, "repo")
        os.makedirs(os.path.join(folder, ".claude"))
        with open(os.path.join(folder, ".claude", "settings.json"), "w") as f:
            json.dump({"statusLine": {"type": "command", "command": "echo 'it''s me'", "padding": 0}}, f)
        got = launch.own_statusline({}, folder)
        self.assertEqual(got["padding"], 0)
        self.assertIn(" _statusline --then ", got["command"])
        import shlex
        self.assertEqual(shlex.split(got["command"])[-1], "echo 'it''s me'")

    def test_argvs_own_line_wins_and_a_wrapped_one_is_left(self):
        got = launch.own_statusline({"statusLine": {"type": "command", "command": "mine"}})
        self.assertTrue(got["command"].endswith(" _statusline --then mine"))
        self.assertIsNone(launch.own_statusline({"statusLine": got}))

    def test_without_one_it_only_keeps_the_numbers(self):
        with mock.patch.dict(os.environ, {"CLAUDE_CONFIG_DIR": self.tmp}):
            self.assertTrue(launch.own_statusline({}, None)["command"].endswith(" _statusline"))

    def test_a_claude_worker_starts_with_it(self):
        with mock.patch.dict(os.environ, {"CLAUDE_CONFIG_DIR": self.tmp}):
            argv = launch.own_argv(["claude", "hi"])
        self.assertIn("_statusline", json.loads(argv[argv.index("--settings") + 1])["statusLine"]["command"])


class Store:
    dirty = False

    def key(self, t):
        return "k#1"

    def ref(self, t):
        return "SF-1"


class PausePass(unittest.TestCase):
    def setUp(self):
        self.clock, self.sent, self.hit = [T0], [], {"claude": (T0 + HOUR, 93)}
        self.agents = [{"address": "w1", "labels": {"herdr.agent": "claude"}, "status": "working", "agent": "claude"},
                       {"address": "r1", "labels": {"herdr.agent": "claude", "herdr.role": "reviewer"}, "status": "working", "agent": "claude"}]
        self.ok, self.held, self.asked = "sent", [], None

        def drop(addr, text):
            was = (addr, text) in self.held
            self.held[:] = [x for x in self.held if x != (addr, text)]
            return was

        def send(addr, text, how):
            if self.ok == "held":
                self.held.append((addr, text))
            self.sent.append((addr, text))
            return self.ok
        for obj, name, value in ((pause, "now", lambda: self.clock[0]), (pause, "reading", lambda c: self.hit.get(c)),
                                 (pause, "live_agents", lambda key: self.agents), (pause, "detail", lambda k: k),
                                 (pause, "last_question", lambda t, a: self.asked), (pause, "drop_held", drop),
                                 (news, "send_or_hold", send)):
            p = mock.patch.object(obj, name, value)
            p.start()
            self.addCleanup(p.stop)
        self.s, self.t, self.report = Store(), {"id": 1, "state": "running"}, {}

    def tick(self):
        pause.pause_pass(self.s, self.t, self.report)

    def test_a_working_worker_is_asked_once_and_its_reviewer_never(self):
        self.tick()
        self.tick()
        self.assertEqual([a for a, _ in self.sent], ["w1"])
        self.assertIn("93% used", self.sent[0][1])
        self.assertEqual(self.t["limit_pause"], {"cli": "claude", "until": T0 + HOUR, "to": ["w1"], "said": {"w1": self.sent[0][1]}, "at": T0})

    def test_under_the_limit_nothing_happens(self):
        self.hit.clear()
        self.tick()
        self.assertEqual(self.sent, [])
        self.assertNotIn("limit_pause", self.t)

    def test_another_clis_limit_leaves_it(self):
        self.hit = {"codex": (T0 + HOUR, 99)}
        self.tick()
        self.assertEqual(self.sent, [])

    def test_an_idle_worker_is_left(self):
        self.agents[0]["status"] = "idle"
        self.tick()
        self.assertEqual(self.sent, [])

    def test_a_message_that_could_not_go_is_tried_again(self):
        self.ok = None
        self.tick()
        self.assertNotIn("limit_pause", self.t)
        self.ok = "held"
        self.tick()
        self.assertIn("limit_pause", self.t)

    def test_told_to_go_on_only_after_the_reset(self):
        self.tick()
        self.hit.clear()
        self.clock[0] = T0 + HOUR
        self.tick()
        self.assertEqual(len(self.sent), 1)
        self.clock[0] = T0 + HOUR + pause.RESET_SLACK_MS
        self.tick()
        self.assertEqual(self.sent[-1], ("w1", pause.GO_ON))
        self.assertNotIn("limit_pause", self.t)

    def test_a_go_on_that_could_not_go_is_tried_again(self):
        self.tick()
        self.clock[0] = T0 + 2 * HOUR
        self.ok = None
        self.tick()
        self.assertIn("limit_pause", self.t)
        self.ok = "sent"
        self.tick()
        self.assertNotIn("limit_pause", self.t)

    def test_no_agent_found_at_the_reset_keeps_the_pause_a_while(self):
        self.tick()
        was, self.agents = self.agents, []
        self.clock[0] = T0 + HOUR + pause.RESET_SLACK_MS
        self.tick()
        self.assertIn("limit_pause", self.t)
        self.agents = was
        self.tick()
        self.assertEqual(self.sent[-1], ("w1", pause.GO_ON))

    def test_a_stop_still_held_when_the_task_is_ready_is_taken_back(self):
        self.ok = "held"
        self.tick()
        self.t["state"] = "ready"
        self.tick()
        self.assertEqual(self.held, [])

    def test_a_stop_still_held_at_the_reset_is_taken_back_and_no_go_on_follows(self):
        self.ok = "held"
        self.tick()
        self.clock[0] = T0 + 2 * HOUR
        self.ok = "sent"
        self.tick()
        self.assertEqual(self.held, [])
        self.assertNotIn(pause.GO_ON, [x for _, x in self.sent])
        self.assertNotIn("limit_pause", self.t)

    def test_a_question_to_the_person_shows_instead_of_the_pause(self):
        self.tick()
        self.asked = "Which colour?"
        self.tick()
        self.assertTrue(self.t["limit_pause"]["asks"])
        self.assertIsNone(pause.paused_line(self.t))
        self.asked = None
        self.tick()
        self.assertIsNotNone(pause.paused_line(self.t))

    def test_a_plain_shell_at_the_reset_is_told_once_its_agent_is_back(self):
        self.tick()
        self.agents[0]["agent"] = "zsh"
        self.clock[0] = T0 + HOUR + pause.RESET_SLACK_MS
        self.tick()
        self.assertIn("limit_pause", self.t)
        self.agents[0]["agent"] = "claude"
        self.tick()
        self.assertEqual(self.sent[-1], ("w1", pause.GO_ON))

    def test_an_agent_gone_long_after_the_reset_is_not_told(self):
        self.tick()
        self.agents.clear()
        self.clock[0] = T0 + 2 * HOUR
        self.tick()
        self.assertEqual(len(self.sent), 1)
        self.assertNotIn("limit_pause", self.t)

    def test_ready_drops_the_pause(self):
        self.tick()
        self.t["state"] = "ready"
        self.tick()
        self.assertNotIn("limit_pause", self.t)


class Hold(unittest.TestCase):
    def setUp(self):
        for obj, name, value in ((pause, "now", lambda: T0),
                                 (pause, "reading", lambda c: (T0 + HOUR, 94.6) if c == "claude" else None)):
            p = mock.patch.object(obj, name, value)
            p.start()
            self.addCleanup(p.stop)

    def test_a_claude_task_waits_and_says_why(self):
        t = {"queue": {"argv": ["claude"]}}
        self.assertEqual(pause.plan_hold(None, t), "Claude Code's 5-hour limit is 94%% used (resets %s)" % pause.clock(T0 + HOUR))

    def test_a_codex_task_does_not(self):
        self.assertIsNone(pause.plan_hold(None, {"queue": {"argv": ["codex"]}}))

    def test_queue_reason_says_it(self):
        s = mock.Mock(prefix="SF")
        s.max_running.return_value = 3
        with mock.patch.object(queues, "refresh_ext", lambda *a, **k: None), mock.patch.object(queues, "waiting_for", lambda *a: []), \
                mock.patch.object(queues, "waiting_ext", lambda t: []), mock.patch.object(queues, "machine_hold", lambda: None):
            self.assertIn("5-hour limit", queues.queue_reason(s, {"queue": {"argv": ["claude"]}}, running=0))


class StartArgv(unittest.TestCase):
    """The hold asks about the agent the start would really run."""

    def test_the_resolved_argv_wins(self):
        with mock.patch.object(pause, "reading", lambda c: (T0 + HOUR, 95) if c == "codex" else None):
            self.assertIn("Codex's", pause.plan_hold(None, {}, ["codex", "exec"]))
            self.assertIsNone(pause.plan_hold(None, {}, ["claude"]))

    def test_start_passes_it(self):
        with open(commands.__file__) as f:
            self.assertIn("queue_reason(s, t, argv=argv)", f.read())


class TickOpensTheList(unittest.TestCase):
    """A task in its folder itself (no worktree) gets its pause and its go-on."""

    def opened(self, task, hit):
        seen = []
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder, True)

        class S:
            def __enter__(s):
                return s

            def __exit__(s, *a):
                pass
        patches = [(tick, "store_files", lambda f: ["p"]), (tick, "read_list", lambda p: {"folder": folder, "tasks": [task]}),
                   (tick, "locate", lambda f: f), (tick, "Store", lambda loc: S()), (tick, "tick_store", lambda s, r: seen.append(1)),
                   (tick, "near_limit", lambda: bool(hit))]
        for name in ("revive_pass", "retry_pass", "archive_pass", "activity_tick", "news_pass", "end_done_pass", "memory_guard", "lost_logs_pass"):
            patches.append((tick, name, lambda *a, **k: None))
        for obj, name, value in patches:
            p = mock.patch.object(obj, name, value)
            p.start()
        try:
            tick.cmd_tick(mock.Mock(folder=None, json=True, hold=None, machine=None))
        except Exception:
            pass
        finally:
            mock.patch.stopall()
        return bool(seen)

    def test_near_the_limit(self):
        self.assertTrue(self.opened({"state": "running"}, (T0, 95)))

    def test_a_paused_task_after_the_reset(self):
        self.assertTrue(self.opened({"state": "running", "limit_pause": {"until": T0}}, None))

    def test_not_otherwise(self):
        self.assertFalse(self.opened({"state": "running"}, None))

    def test_a_task_done_with_its_stop_still_held(self):
        self.assertTrue(self.opened({"state": "done", "limit_pause": {"until": T0}}, None))

    def scheduler_opened(self, task, hit):
        seen = []
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder, True)
        os.makedirs(automations.STORE, exist_ok=True)

        class Stop(Exception):
            pass

        def locate(f):
            seen.append(f)
            raise Stop()
        with mock.patch.object(automations, "read_list", lambda p: {"folder": folder, "tasks": [task]} if p == "p" else {}), \
                mock.patch.object(automations, "store_files", lambda: ["p"]), mock.patch.object(automations, "feeds_for", lambda l: {}), \
                mock.patch.object(automations, "locate", locate), mock.patch.object(pause, "near_limit", lambda: bool(hit)), \
                mock.patch.object(automations, "take_lock", lambda *a: True), mock.patch.object(automations.fcntl, "flock", lambda *a: None):
            for name in ("retry_pass", "archive_pass", "news_pass", "end_done_pass", "memory_guard", "lost_logs_pass",
                         "backup_pass", "cli_check_pass", "machines_pass", "planner_pass"):
                p = mock.patch.object(automations, name, lambda *a, **k: None, create=True)
                p.start()
                self.addCleanup(p.stop)
            try:
                automations.one_pass({})
            except Stop:
                pass
        return bool(seen)

    def test_the_scheduler_opens_it_near_the_limit(self):
        self.assertTrue(self.scheduler_opened({"state": "running"}, True))

    def test_the_scheduler_opens_it_for_a_pause_to_end(self):
        self.assertTrue(self.scheduler_opened({"state": "ready", "limit_pause": {"until": T0}}, False))


class PausedStatus(unittest.TestCase):
    def status(self, at):
        task = {"state": "running", "limit_pause": {"until": T0 + HOUR}}
        live = [{"address": "w1", "status": "idle"}]
        with mock.patch.object(pause, "now", lambda: at), mock.patch.object(agents, "now", lambda: at), \
                mock.patch.object(agents, "asking", lambda k: False), mock.patch.object(agents, "trust_asked", lambda l: None), \
                mock.patch.object(agents, "starting", lambda t: False), mock.patch.object(agents, "own_work", lambda t, l: False), \
                mock.patch.object(agents, "busy_again", lambda t, l: False):
            return agents.task_status(task, live)

    def test_quiet_while_paused_is_working_with_why(self):
        self.assertEqual(self.status(T0), ("working", None, "Paused for the usage limit until " + pause.clock(T0 + HOUR)))

    def test_long_after_the_reset_it_needs_a_reply(self):
        self.assertEqual(self.status(T0 + 2 * HOUR)[:2], ("needs", "reply"))


if __name__ == "__main__":
    unittest.main()
