"""`hp news --once|--loop|--ensure` and the lead's SessionStart as processes against the fakes (docs/projects/09a section 6).

`hc run` is a fake that records the call: no real loop is ever started. Time is HP_NOW, never sleep.
"""
import fcntl
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import unittest
from datetime import datetime, timedelta, timezone

from projects.support.tiers import full_only, real_process
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA, HPSPACE
from projects.support.sandbox import SandboxTestCase, HP

HOOK_SH = os.path.join(fixtures.MOD, "hooks", "hp-hook.sh")
LIST_ALL = "herdr-task list --all"
LS_LOOP = "hc ls --label herdr.projects=loop"
LOOP_NAME = "herdr-projects-news"
NOON = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc)


def t(minutes, seconds=0):
    """HP_NOW: noon of the test day plus `minutes` and `seconds`."""
    return (NOON + timedelta(minutes=minutes, seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")


class NewsCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.sc = {}
        self.put_projects("star")
        self.use_tasks("base")

    def write_scenario(self):
        self.scenario(**self.sc)

    def use_tasks(self, name):
        self.sc.setdefault("data", {})["task_list_all"] = fixtures.task_listing(name)
        self.write_scenario()

    def use_tell(self, mode):
        self.sc["tell"] = mode
        self.write_scenario()

    def once(self, now, *flags):
        return self.hp("news", "--once", *flags, HP_NOW=now)

    def calls_with(self, prefix):
        return [c for c in self.calls() if c.startswith(prefix)]

    def state(self, slug="apricot"):
        with open(os.path.join(self.news_dir, slug + ".json"), encoding="utf-8") as f:
            return json.load(f)

    def log_text(self):
        try:
            with open(os.path.join(self.data, "log", "hp.log"), encoding="utf-8") as f:
                return f.read()
        except OSError:
            return ""


class OnceCase(NewsCase):
    def test_first_run_is_a_baseline_and_sends_nothing(self):
        """T-NEWS-01 (NEWS-6, AG-6)."""
        done = self.once(t(-2))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.tells(), [])
        self.assertEqual([c for c in self.calls() if "tell-assistant" in c], [])
        self.assertEqual(sorted(self.state()), ["attempts", "folders", "held", "last_sent", "next_try", "pending", "sent", "snapshot"])
        self.assertIn("apricot: baseline", done.stdout)

    def test_ready_in_a_member_space_is_one_digest_then_nothing(self):
        """T-NEWS-02/03 (NEWS-1..3, NEWS-7, ACC-6a, ACC-6b): the digest text is the golden, once."""
        self.once(t(-2))
        self.use_tasks("ready-added")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        tells = self.tells()
        self.assertEqual(len(tells), 1)
        self.assertEqual(tells[0]["target"], AMBER)
        self.assertEqual(tells[0]["text"] + "\n", fixtures.golden("news-digest-ready"))
        self.assertIn("apricot: sent 1", done.stdout)
        for minutes in (1, 2, 30):
            self.assertIn("apricot: quiet", self.once(t(minutes)).stdout)
        self.assertEqual(len(self.tells()), 1)
        self.assertEqual(len(self.calls_with(LIST_ALL)), 5)          # exactly one listing call per tick

    def test_needs_you_event(self):
        self.once(t(-2))
        self.use_tasks("needs")
        self.once(t(0))
        self.assertIn('apricot-site: APS-78 needs-you: needs a go to screenshot the menu "CI: local PR check"',
                      self.tells()[0]["text"])

    def test_reordered_listing_is_not_news(self):
        """T-NEWS-05 (NEWS-2)."""
        self.once(t(-2))
        self.use_tasks("reordered")
        self.once(t(0))
        self.assertEqual(self.tells(), [])

    def test_restart_between_ticks_does_not_duplicate_or_lose(self):
        """T-NEWS-06 (ACC-6c): every --once is a new process on the state of the last one."""
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.use_tell("unavailable")
        self.once(t(0))
        self.assertEqual(len(self.tells()), 1)
        self.use_tell("ok")
        self.once(t(1, 30))
        self.assertEqual(len(self.tells()), 2)
        self.once(t(10))
        self.once(t(20))
        self.assertEqual(len(self.tells()), 2)
        self.assertEqual(self.tells()[0]["text"].splitlines()[1:], self.tells()[1]["text"].splitlines()[1:])

    def test_held_is_sent_once_and_never_repeated(self):
        """T-NEWS-26 (NEWS-10, Q-O11, O-13): Shepherdr holds the digest and delivers it itself; every later --once is quiet."""
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.use_tell("held")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: sent", done.stdout)
        state = self.state()
        self.assertEqual((state["attempts"], state["pending"], state["next_try"]), (0, [], None))
        self.assertEqual(state["last_sent"], "2026-11-19T12:00:00Z")
        for minutes in (1, 2, 10, 20):
            self.once(t(minutes))
        self.assertEqual(len(self.tells()), 1)
        self.assertIn("accepted as held by Shepherdr", self.log_text())
        self.assertNotIn("not delivered", self.log_text())

    def test_failed_send_modes_keep_the_events_and_back_off(self):
        """T-NEWS-07 (NEWS-10, ACC-6c): unavailable and not found are 'not sent' (held is sent: Q-O11)."""
        for mode in ("unavailable", "not found", "typing", "no answer"):      # Shepherdr 3.1.46's failure shapes (its "sandbox" one is tell-assistant's own check: the loop is no sandbox)
            with self.subTest(mode):
                shutil.rmtree(self.news_dir, ignore_errors=True)
                self.sc.pop("tell", None)
                self.use_tasks("base")
                self.once(t(-2))
                self.use_tasks("ready-added")
                self.use_tell(mode)
                before = len(self.tells())
                done = self.once(t(0))
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual(len(self.tells()), before + 1)
                state = self.state()
                self.assertEqual((state["attempts"], len(state["pending"]), state["next_try"]), (1, 1, "2026-11-19T12:01:00Z"))
                self.assertIn("apricot: failed", done.stdout)
                self.assertIn("apricot: waiting", self.once(t(0, 59)).stdout)
                self.assertEqual(len(self.tells()), before + 1)
                self.assertIn("not delivered", self.log_text())

    def test_a_failure_is_never_marked_sent_and_is_retried_with_a_growing_backoff(self):
        """T-NEWS-27 (NEWS-10, HP-11): "Not delivered to ..." and 3.1.46's 60 s "no answer ... may not have arrived" are failures:
        the events stay pending, nothing lands in 'sent', and the delay grows until a send gets through."""
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.use_tell("no answer")
        self.once(t(0))
        first = self.state()
        self.assertEqual((first["attempts"], len(first["pending"]), first["sent"], first["last_sent"]), (1, 1, {}, None))
        self.use_tell("unavailable")
        self.once(t(1))
        second = self.state()
        self.assertEqual((second["attempts"], len(second["pending"]), second["sent"]), (2, 1, {}))
        self.assertEqual(second["next_try"], "2026-11-19T12:03:00Z")                   # 60 s after the first failure, 120 s after the second
        self.assertIn("Not delivered to", self.log_text())
        self.assertIn("may not have arrived", self.log_text())
        self.assertEqual(len(self.tells()), 2)
        self.use_tell("ok")
        self.once(t(1, 30))                                                          # still inside the backoff: no new try
        self.assertEqual(len(self.tells()), 2)
        done = self.once(t(5))
        self.assertIn("apricot: sent 1", done.stdout)
        state = self.state()
        self.assertEqual((state["attempts"], state["pending"], len(state["sent"])), (0, [], 1))

    def test_recovery_sends_one_digest(self):
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.use_tell("unavailable")
        self.once(t(0))
        self.use_tell("ok")
        done = self.once(t(1))
        self.assertIn("apricot: sent 1", done.stdout)
        self.assertEqual(self.state()["pending"], [])
        self.assertEqual(self.state()["attempts"], 0)

    def test_garbage_listing_is_an_error_not_a_crash(self):
        """T-NEWS-09 (NEWS-11, ACC-6d): the listing is garbage; nothing is sent, the next tick recovers."""
        self.once(t(-2))
        self.use_tasks("garbage")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 6, done.stderr)
        self.assertIn("apricot: error", done.stdout)
        self.assertEqual(self.tells(), [])
        self.use_tasks("ready-added")
        self.assertIn("apricot: sent 1", self.once(t(1)).stdout)

    def test_listing_command_failing_is_an_error_not_a_crash(self):
        self.once(t(-2))
        self.sc["commands"] = {LIST_ALL: {"exit": 1, "stderr": "tasks store locked"}}
        self.write_scenario()
        done = self.once(t(0))
        self.assertEqual(done.returncode, 6)
        self.assertIn("tasks store locked", done.stdout + done.stderr + self.log_text())

    def test_one_project_failing_does_not_stop_the_other(self):
        """T-NEWS-09 (NEWS-11, ACC-6d): two projects; the first lead cannot be reached."""
        self.put_projects(json.dumps({"version": 1, "machine": fixtures.MACHINE, "projects": {
            "apricot": {"lead": AMBER, "members": [SITE]}, "second": {"lead": HPSPACE, "members": [INFRA]}}}), raw=True)
        self.once(t(-2))
        self.use_tasks("ready-added")
        data = self.sc["data"]["task_list_all"]
        for folder in data:
            for task in folder["tasks"]:
                if task["ref"] == "INF-12":
                    task["status"] = "done"
        self.write_scenario()
        self.use_tell({AMBER: "unavailable"})
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual([x["target"] for x in self.tells()], [AMBER, HPSPACE])
        self.assertEqual(len(self.state("apricot")["pending"]), 1)
        self.assertEqual(self.state("second")["pending"], [])
        self.assertIn("second: sent 1", done.stdout)

    def test_broken_state_is_a_baseline_with_a_log_line(self):
        """T-NEWS-10 (NEWS-8)."""
        self.once(t(-2))
        with open(os.path.join(self.news_dir, "apricot.json"), "w") as f:
            f.write("{broken")
        self.use_tasks("ready-added")
        done = self.once(t(0))
        self.assertIn("apricot: baseline", done.stdout)
        self.assertEqual(self.tells(), [])
        self.assertIn("apricot", self.log_text())

    def test_pause_sends_nothing_and_leaving_it_is_a_new_baseline(self):
        """T-NEWS-13 (NEWS-13, ACC-11b)."""
        self.once(t(-2))
        self.put_projects("paused")
        self.use_tasks("ready-added")
        self.assertIn("apricot: paused", self.once(t(0)).stdout)
        self.assertEqual(self.tells(), [])
        self.put_projects("star")
        self.assertIn("apricot: baseline", self.once(t(2)).stdout)
        self.assertEqual(self.tells(), [])
        self.use_tasks("needs")
        self.assertIn("apricot: sent 1", self.once(t(4)).stdout)

    def test_no_projects_file_or_disabled_addon_does_nothing(self):
        """T-NEWS-14 (NEWS-14, GEN-8) for --once."""
        os.remove(self.projects_path)
        done = self.once(t(0))
        self.assertEqual((done.returncode, self.calls()), (0, []))
        self.put_projects("star")
        os.makedirs(os.path.join(self.home, ".config", "shepherdr"))
        with open(os.path.join(self.home, ".config", "shepherdr", "settings.json"), "w") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        done = self.once(t(0))
        self.assertEqual((done.returncode, self.calls()), (0, []))
        self.assertFalse(os.path.exists(self.news_dir))

    def test_broken_projects_file_is_logged_and_skipped(self):
        self.put_projects("{not json", raw=True)
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.calls_with(LIST_ALL), [])
        self.assertIn("projects.json", self.log_text())

    def test_the_lead_folder_is_not_polled(self):
        """T-NEWS-15 (NEWS-4): news about the lead's own folder never shows; no listing of it is asked for."""
        self.once(t(-2))
        self.use_tasks("lead-folder-ready")
        self.once(t(0))
        text = self.tells()[0]["text"]
        self.assertIn("APS-79", text)
        self.assertNotIn("AMB-6", text)
        self.assertEqual([c for c in self.calls() if "--folder" in c], [])

    def test_starting_space_semantics(self):
        """T-NEWS-19 (NEWS-19): a task started from the lead's space is skipped, all other starters are reported."""
        for name, reported in (("lead-started", False), ("foreign-started", True), ("empty-space", True),
                               ("member-started", True)):
            with self.subTest(name):
                shutil.rmtree(self.news_dir, ignore_errors=True)
                self.use_tasks("base")
                self.once(t(-2))
                self.use_tasks(name)
                before = len(self.tells())
                self.once(t(0))
                self.assertEqual(len(self.tells()) - before, 1 if reported else 0)
                if reported:
                    self.assertIn("APS-80 ready", self.tells()[-1]["text"])

    def test_members_on_another_machine_are_not_polled(self):
        """T-NEWS-19 (NEWS-19, O-9): a remote member has no local folder, so nothing is asked and nothing is reported."""
        self.put_projects(json.dumps({"version": 1, "machine": fixtures.MACHINE, "projects": {
            "apricot": {"lead": AMBER, "members": ["box-east/spc32c2f70bd86e38ed47ade35f4a253a9"]}}}), raw=True)
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.once(t(0))
        self.assertEqual(self.tells(), [])
        self.assertEqual(self.state()["snapshot"], {})

    def test_json_output(self):
        done = self.once(t(-2), "--json")
        self.assertEqual(json.loads(done.stdout), {"schema": 1, "projects": {"apricot": {"result": "baseline", "count": 0}}})


class UsageCase(NewsCase):
    def test_exactly_one_mode(self):
        self.assertEqual(self.hp("news").returncode, 2)
        self.assertEqual(self.hp("news", "--once", "--loop").returncode, 2)


class EnsureCase(NewsCase):
    def start_line(self):
        return ("hc run --bg --no-parent --keep --name %s --label herdr.projects=loop -- python3 %s/bin/hp news --loop"
                % (LOOP_NAME, self.data))

    def ensure(self, **env):
        return self.hp("news", "--ensure", HP_NOW=t(0), **env)

    def test_starts_a_loop_when_none_lives(self):
        """T-NEWS-16/17 (NEWS-15, NEWS-16, NEWS-17): the exact command, found by label."""
        done = self.ensure()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.calls_with("hc ls"), [LS_LOOP])
        self.assertEqual(self.calls_with("hc run"), [self.start_line()])
        self.assertRegex(LOOP_NAME, r"^[a-z0-9_-]{1,32}$")
        self.assertEqual(self.calls_with(LIST_ALL), [])           # --ensure never polls

    def test_a_live_loop_is_left_alone(self):
        self.ensure()
        self.ensure()
        self.assertEqual(len(self.calls_with("hc run")), 1)
        self.assertEqual(len(self.calls_with(LS_LOOP)), 2)

    @full_only("a fake delay of 0.5 s against four parallel `--ensure` calls: a real wait with a tight margin")
    def test_parallel_calls_start_exactly_one(self):
        """T-NEWS-16 (NEWS-16): the file lock serialises; the second call sees the first one's loop."""
        self.sc["delays"] = {LS_LOOP: 0.5}
        self.write_scenario()
        procs = [subprocess.Popen([sys.executable, HP, "news", "--ensure"], env=self.env(HP_NOW=t(0)),
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(4)]
        for p in procs:
            out, err = p.communicate(timeout=60)
            self.assertEqual(p.returncode, 0, err)
        self.assertEqual(len(self.calls_with("hc run")), 1)
        self.assertTrue(os.path.exists(os.path.join(self.news_dir, "ensure.lock")))

    def test_a_fresh_heartbeat_of_a_live_process_counts_as_a_loop(self):
        """NEWS-16: a loop that runs outside hc (the heartbeat's pid is alive) is not doubled."""
        os.makedirs(self.news_dir)
        with open(os.path.join(self.news_dir, "heartbeat"), "w") as f:
            json.dump({"ts": t(0), "pid": os.getpid()}, f)
        self.ensure()
        self.assertEqual(self.calls_with("hc run"), [])

    def test_a_dead_or_a_stale_heartbeat_does_not_count(self):
        gone = subprocess.Popen(["true"])
        gone.wait()
        os.makedirs(self.news_dir)
        for beat in ({"ts": t(0), "pid": gone.pid}, {"ts": t(-30), "pid": os.getpid()}):
            with self.subTest(beat):
                if os.path.exists(self.calls_path):
                    os.remove(self.calls_path)
                with open(os.path.join(self.news_dir, "heartbeat"), "w") as f:
                    json.dump(beat, f)
                self.ensure()
                self.assertEqual(len(self.calls_with("hc run")), 1)

    def test_a_failing_hc_ls_with_a_fresh_heartbeat_does_not_start(self):
        self.sc["commands"] = {LS_LOOP: {"exit": 1, "stderr": "core not running"}}
        self.write_scenario()
        os.makedirs(self.news_dir)
        with open(os.path.join(self.news_dir, "heartbeat"), "w") as f:
            json.dump({"ts": t(0), "pid": os.getpid()}, f)
        self.assertEqual(self.ensure().returncode, 0)
        self.assertEqual(self.calls_with("hc run"), [])

    def test_a_finished_terminal_is_not_a_loop(self):
        self.sc["commands"] = {LS_LOOP: {"stdout": json.dumps({"terminals": [{"address": "t7", "state": "finished"}]})}}
        self.write_scenario()
        self.ensure()
        self.assertEqual(len(self.calls_with("hc run")), 1)

    def leftover_shell(self):
        self.sc["leftover"] = {"address": "t7", "agent": "zsh", "name": LOOP_NAME, "state": "live", "turn": 0}
        self.write_scenario()

    def beat(self, ts, pid):
        os.makedirs(self.news_dir, exist_ok=True)
        with open(os.path.join(self.news_dir, "heartbeat"), "w") as f:
            json.dump({"ts": ts, "pid": pid}, f)

    def test_a_labelled_shell_with_a_stale_beat_is_replaced(self):
        """SF-74: after a reboot the kept terminal holds a login shell: not a loop. It is closed and a loop started, said once."""
        self.leftover_shell()
        self.beat(t(-30), os.getpid())
        done = self.ensure()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.calls_with("hc kill"), ["hc kill t7"])
        self.assertEqual(self.calls_with("hc run"), [self.start_line()])
        self.assertEqual(self.log_text().count("replacing the leftover shell"), 1)
        self.ensure()
        self.assertEqual(len(self.calls_with("hc run")), 1)        # now the new loop's terminal counts

    def test_a_labelled_shell_with_no_beat_at_all_is_replaced(self):
        self.leftover_shell()
        self.ensure()
        self.assertEqual(len(self.calls_with("hc run")), 1)

    def test_a_labelled_shell_with_a_fresh_beat_is_left_alone(self):
        """SF-74: a fresh beat of a live process is a loop, wherever it runs; nothing is closed."""
        self.leftover_shell()
        self.beat(t(0), os.getpid())
        self.ensure()
        self.assertEqual(self.calls_with("hc run"), [])
        self.assertEqual(self.calls_with("hc kill"), [])

    def test_a_leftover_that_cannot_be_closed_starts_nothing(self):
        self.leftover_shell()
        self.sc["commands"] = {"hc kill t7": {"exit": 1, "stderr": "no such terminal"}}
        self.write_scenario()
        self.assertEqual(self.ensure().returncode, 0)
        self.assertEqual(self.calls_with("hc run"), [])
        self.assertIn("cannot close the leftover shell", self.log_text())

    @full_only("a fake delay of 0.5 s against four parallel `--ensure` calls: a real wait with a tight margin")
    def test_parallel_calls_with_a_leftover_shell_start_exactly_one(self):
        """SF-74 + NEWS-16: the lock covers the close and the start."""
        self.leftover_shell()
        self.sc["delays"] = {LS_LOOP: 0.5}
        self.write_scenario()
        procs = [subprocess.Popen([sys.executable, HP, "news", "--ensure"], env=self.env(HP_NOW=t(0)),
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(4)]
        for p in procs:
            out, err = p.communicate(timeout=60)
            self.assertEqual(p.returncode, 0, err)
        self.assertEqual(len(self.calls_with("hc run")), 1)
        self.assertEqual(self.calls_with("hc kill"), ["hc kill t7"])

    def test_a_failing_hc_run_is_an_error(self):
        self.sc["commands"] = {self.start_line(): {"exit": 1, "stderr": "name taken"}}
        self.write_scenario()
        done = self.ensure()
        self.assertEqual(done.returncode, 6)
        self.assertIn("name taken", done.stderr)

    def test_disabled_addon_starts_nothing(self):
        """GEN-8."""
        os.makedirs(os.path.join(self.home, ".config", "shepherdr"))
        with open(os.path.join(self.home, ".config", "shepherdr", "settings.json"), "w") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        self.assertEqual(self.ensure().returncode, 0)
        self.assertEqual(self.calls(), [])


@real_process("a real `news --loop` process: signals, its PID in the heartbeat")
class LoopCase(NewsCase):
    def start(self, now=None):
        proc = subprocess.Popen([sys.executable, HP, "news", "--loop"], env=self.env(HP_NOW=now or t(0)),
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(lambda: (proc.poll() is None and proc.kill(), proc.wait(), proc.stdout.close(), proc.stderr.close()))
        return proc

    def wait_for(self, path, timeout=15):
        end = time.time() + timeout
        while time.time() < end:
            if os.path.exists(path):
                return
            time.sleep(0.05)
        self.fail("%s never appeared" % path)

    def stop(self, proc):
        proc.send_signal(signal.SIGTERM)
        out, err = proc.communicate(timeout=15)
        return proc.returncode, err

    def heartbeat(self):
        with open(os.path.join(self.news_dir, "heartbeat"), encoding="utf-8") as f:
            return json.load(f)

    def test_ticks_beats_and_stops_on_sigterm(self):
        """T-NEWS-12/14 (NEWS-11, NEWS-12): a tick, a heartbeat with its pid, a sleep; SIGTERM ends it with 0."""
        proc = self.start()
        self.wait_for(os.path.join(self.news_dir, "apricot.json"))
        self.wait_for(os.path.join(self.news_dir, "heartbeat"))
        time.sleep(0.3)
        self.assertIsNone(proc.poll())
        beat = self.heartbeat()
        self.assertEqual((beat["pid"], beat["ts"]), (proc.pid, t(0)))
        self.assertEqual(len(self.calls_with(LIST_ALL)), 1)
        self.assertEqual(self.stop(proc)[0], 0)

    def test_without_projects_or_when_disabled_it_sleeps_and_stays_alive(self):
        """T-NEWS-14 (NEWS-14, GEN-8): no exit, no calls, but a heartbeat so that doctor sees a live loop."""
        os.remove(self.projects_path)
        proc = self.start()
        self.wait_for(os.path.join(self.news_dir, "heartbeat"))
        time.sleep(0.3)
        self.assertIsNone(proc.poll())
        self.assertEqual(self.calls(), [])
        self.assertEqual(self.stop(proc)[0], 0)

    def test_second_loop_exits_by_the_pid_in_the_heartbeat(self):
        """T-NEWS-18 (NEWS-18)."""
        other = subprocess.Popen(["sleep", "60"])
        self.addCleanup(lambda: (other.kill(), other.wait()))
        os.makedirs(self.news_dir)
        with open(os.path.join(self.news_dir, "heartbeat"), "w") as f:
            json.dump({"ts": t(0), "pid": other.pid}, f)
        proc = self.start()
        out, err = proc.communicate(timeout=15)
        self.assertEqual(proc.returncode, 0, err)
        self.assertEqual(self.calls(), [])
        self.assertEqual(self.heartbeat()["pid"], other.pid)

    def test_a_dead_pid_in_the_heartbeat_does_not_stop_a_new_loop(self):
        gone = subprocess.Popen(["true"])
        gone.wait()
        os.makedirs(self.news_dir)
        with open(os.path.join(self.news_dir, "heartbeat"), "w") as f:
            json.dump({"ts": t(0), "pid": gone.pid}, f)
        proc = self.start()
        end = time.time() + 15
        while time.time() < end and self.heartbeat()["pid"] != proc.pid:
            time.sleep(0.05)
        self.assertEqual(self.heartbeat()["pid"], proc.pid)
        self.assertEqual(self.stop(proc)[0], 0)


@real_process("the hook starts a detached `hp news --ensure` and must not wait for it")
class LeadSessionStart(NewsCase):
    """T-SS-15 (HK-SS-12): the lead's SessionStart starts `hp news --ensure` in the background."""

    def hook(self, terminal, **env):
        started = time.time()
        with open(os.path.join(fixtures.FIX, "hook-io", "ss-startup.json"), encoding="utf-8") as f:
            stdin = f.read()
        done = subprocess.run(["sh", HOOK_SH, "session-start"], input=stdin, env=self.env(terminal, **env),
                              capture_output=True, text=True, timeout=60)
        return done, time.time() - started

    def wait_ensure_done(self):
        end = time.time() + 20
        while time.time() < end and not self.calls_with("hc run"):
            time.sleep(0.05)
        lock = os.path.join(self.news_dir, "ensure.lock")
        if os.path.exists(lock):
            with open(lock, "w") as f:
                fcntl.flock(f, fcntl.LOCK_EX)           # held by the background call until it is done

    def test_lead_starts_the_loop_without_waiting_for_it(self):
        gate = os.path.join(self.data, "gate")
        self.sc["delays"] = {LS_LOOP: gate}      # hp news --ensure gets no answer until the hook has returned
        self.write_scenario()
        done, _ = self.hook("t1v", HP_TIMEOUT="120")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("hp-role", done.stdout)
        self.assertEqual(self.calls_with("hc run"), [], "the hook must not wait for hp news --ensure")
        open(gate, "w").close()
        self.wait_ensure_done()
        self.assertEqual(len(self.calls_with("hc run")), 1)

    def test_member_and_others_do_not(self):
        for terminal in ("t18h", "t1bn", "t22s"):
            done, _ = self.hook(terminal)
            self.assertEqual(done.returncode, 0, done.stderr)
        time.sleep(1)
        self.assertEqual(self.calls_with(LS_LOOP), [])
        self.assertEqual(self.calls_with("hc run"), [])

    def test_a_nested_hook_run_does_not(self):
        self.hook("t1v", HP_HOOK_RUN="1")
        time.sleep(1)
        self.assertEqual(self.calls_with(LS_LOOP), [])

    def test_no_projects_no_loop(self):
        os.remove(self.projects_path)
        self.hook("t1v")
        time.sleep(1)
        self.assertEqual(self.calls_with("hc run"), [])

    def test_a_failing_ensure_is_invisible_to_the_hook(self):
        self.sc["commands"] = {LS_LOOP: {"exit": 1, "stderr": "core not running"}}
        self.write_scenario()
        done, _ = self.hook("t1v")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("hp-role", done.stdout)


class DigestReceive(NewsCase):
    """T-NEWS-20 (docs/projects/09a 6.3, 5.3): the digest, as `tell-assistant` wraps it, gets through the lead's receive filter."""

    def digest_prompt(self):
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.once(t(0))
        text = self.tells()[0]["text"]
        return ('<herdr-assistant from="t9x" machine="%s" space="" can-reply="yes">%s</herdr-assistant>'
                % (fixtures.MACHINE, text))

    def filter(self, prompt):
        return self.hp("hook", "user-prompt-submit", terminal="t1v", input_text=json.dumps({"prompt": prompt}))

    def test_the_loop_terminal_by_its_label(self):
        prompt = self.digest_prompt()
        self.sc["terminals"] = {"t9x": {"labels": {"herdr.projects": "loop"}}}
        self.write_scenario()
        done = self.filter(prompt)
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)

    def test_control_the_same_text_from_an_outsider_assistant_is_dropped(self):
        """The filter does look at this text: from an Assistant outside the project (t229) it is dropped."""
        prompt = self.digest_prompt().replace('from="t9x"', 'from="t229"').replace('space=""', 'space="herdr-projects"')
        self.assertIn('"decision": "block"', self.filter(prompt).stdout)

    def test_an_identified_outsider_is_let_in_by_the_loop_label_alone(self):
        """HK-UP-4 step 4: the same sender and text as the control, now carrying the loop's label: accepted."""
        prompt = self.digest_prompt().replace('from="t9x"', 'from="t229"').replace('space=""', 'space="herdr-projects"')
        self.sc["terminals"] = {"t229": {"labels": {**fixtures.ref_labels("t229"), "herdr.projects": "loop"}}}
        self.write_scenario()
        self.assertEqual(self.filter(prompt).stdout, "")

    def test_the_loop_terminal_without_any_place_labels(self):
        prompt = self.digest_prompt()
        self.sc["terminals"] = {"t9x": {"labels": {}}}
        self.write_scenario()
        self.assertEqual(self.filter(prompt).stdout, "")


if __name__ == "__main__":
    unittest.main()
