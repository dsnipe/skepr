"""SF-52: a working agent's quiet spell and its last turn's summary, from its session log."""
import home_guard  # noqa: F401  (first: every test on a throwaway home)
import json
import os
import subprocess
import sys
import tempfile
import time
import types
import unittest
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import activity  # noqa: E402

T0 = 1_800_000_000_000  # an arbitrary start, ms


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat().replace("+00:00", "Z")


def person(at, text="go"):
    return {"type": "user", "isSidechain": False, "timestamp": iso(at), "message": {"role": "user", "content": text}}


def call(at, name="Bash"):
    return {"type": "assistant", "isSidechain": False, "timestamp": iso(at),
            "message": {"role": "assistant", "content": [{"type": "tool_use", "id": f"c{at}", "name": name, "input": {}}]}}


def result(at, error=False):
    b = {"type": "tool_result", "tool_use_id": f"c{at}", "content": "x"}
    if error:
        b["is_error"] = True
    return {"type": "user", "isSidechain": False, "timestamp": iso(at), "message": {"role": "user", "content": [b]}}


def over(at, ms):
    return {"type": "system", "subtype": "turn_duration", "durationMs": ms, "timestamp": iso(at), "isSidechain": False}


class Lines(unittest.TestCase):
    def test_the_last_tool_activity_and_whether_the_turn_is_over(self):
        rows = [person(T0), call(T0 + 1000), result(T0 + 2000)]
        self.assertEqual(activity.last_activity(rows), (T0 + 2000, False))
        self.assertEqual(activity.last_activity(rows + [over(T0 + 3000, 3000)]), (T0 + 3000, True))
        self.assertEqual(activity.last_activity([]), (0, True))

    def test_a_turn_counts_its_tools_and_errors_and_takes_the_logged_time(self):
        rows = [person(T0 - 9000), call(T0 - 8000), result(T0 - 7000), over(T0 - 6000, 3000),
                person(T0), call(T0 + 1000), result(T0 + 2000, error=True), call(T0 + 3000), result(T0 + 4000),
                over(T0 + 250_000, 250_000)]
        self.assertEqual(activity.turn_of(rows), {"at": T0 + 250_000, "ms": 250_000, "tools": 2, "errors": 1})
        self.assertIsNone(activity.turn_of(rows[:3]))

    def test_codex_tools_failures_and_turn_end(self):
        def item(at, kind, **payload):
            return {"type": "response_item", "timestamp": iso(at), "payload": {"type": kind, **payload}}
        rows = [{"type": "event_msg", "timestamp": iso(T0), "payload": {"type": "task_started"}},
                item(T0 + 1000, "function_call"), item(T0 + 2000, "function_call_output", output="Process exited with code 1"),
                item(T0 + 3000, "function_call"), item(T0 + 4000, "function_call_output", output="Process exited with code 0"),
                {"type": "event_msg", "timestamp": iso(T0 + 65_000), "payload": {"type": "task_complete"}}]
        self.assertEqual(activity.turn_of(rows), {"at": T0 + 65_000, "ms": 65_000, "tools": 2, "errors": 1})


class SleepClock(unittest.TestCase):
    def test_a_sleep_is_the_wall_time_the_monotonic_clock_did_not_see(self):
        st = {"wall": None, "mono": None, "seen": {}}
        self.assertEqual(activity.slept_since_last_pass(st, 100.0, 50.0), 0)
        self.assertEqual(activity.slept_since_last_pass(st, 105.0, 55.0), 0)
        self.assertEqual(activity.slept_since_last_pass(st, 3705.0, 60.0), 3_595_000)

    def test_noise_and_a_reboot_are_not_a_sleep(self):
        st = {"wall": 100.0, "mono": 50.0, "seen": {}}
        self.assertEqual(activity.slept_since_last_pass(st, 101.5, 50.2), 0)
        self.assertEqual(activity.slept_since_last_pass(st, 5000.0, 3.0), 0)  # monotonic went back: a new boot

    def test_the_next_tick_is_a_process_of_its_own_and_reads_the_marks_from_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "state")
            first = activity.load_state(path)
            activity.slept_since_last_pass(first, 100.0, 50.0)
            activity.save_state(first, path)
            second = activity.load_state(path)  # what a new process starts from
            self.assertEqual(activity.slept_since_last_pass(second, 3700.0, 55.0), 3_595_000)
            self.assertEqual(activity.load_state(os.path.join(d, "none")), {"wall": None, "mono": None, "seen": {}, "logs": {}})


class Pass(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.log = os.path.join(self.dir.name, "a.jsonl")
        self.state = {"wall": None, "mono": None, "seen": {}, "logs": {}}

    def write(self, rows):
        with open(self.log, "w") as f:
            f.write("\n".join(json.dumps(r) for r in rows) + "\n")

    def task(self, **more):
        return {"id": "T-1", "state": "running", "agents": [{"address": "t1", "log": self.log}], **more}

    def test_quiet_after_three_minutes_and_not_before(self):
        self.write([person(T0), call(T0 + 1000)])
        t = self.task()
        self.assertFalse(activity.pass_task(self.state, "p", t, 0, clock=T0 + 1000 + activity.QUIET_MS - 1))
        self.assertNotIn("quiet", t)
        self.assertTrue(activity.pass_task(self.state, "p", t, 0, clock=T0 + 1000 + activity.QUIET_MS))
        self.assertEqual(t["quiet"], {"since": T0 + 1000, "slept": 0})

    def test_a_sleep_does_not_count_and_activity_ends_the_spell(self):
        self.write([person(T0), call(T0 + 1000)])
        t = self.task()
        activity.pass_task(self.state, "p", t, 0, clock=T0 + 2000)
        # the machine slept an hour: quiet counts only the awake time since the last call
        self.assertFalse(activity.pass_task(self.state, "p", t, 3_600_000, clock=T0 + 2000 + 3_600_000))
        self.assertNotIn("quiet", t)
        self.assertTrue(activity.pass_task(self.state, "p", t, 0, clock=T0 + 1000 + 3_600_000 + activity.QUIET_MS))
        self.assertEqual(t["quiet"]["slept"], 3_600_000)
        self.write([person(T0), call(T0 + 1000), result(T0 + 5_000_000)])
        self.assertTrue(activity.pass_task(self.state, "p", t, 0, clock=T0 + 5_000_001))
        self.assertNotIn("quiet", t)

    def test_a_finished_turn_is_never_quiet_and_is_kept_once(self):
        self.write([person(T0), call(T0 + 1000), result(T0 + 2000, error=True), over(T0 + 3000, 3000)])
        t = self.task()
        self.assertTrue(activity.pass_task(self.state, "p", t, 0, clock=T0 + 10 * activity.QUIET_MS))
        self.assertNotIn("quiet", t)
        self.assertEqual(t["turn"], {"at": T0 + 3000, "ms": 3000, "tools": 1, "errors": 1})
        self.assertFalse(activity.pass_task(self.state, "p", t, 0, clock=T0 + 10 * activity.QUIET_MS))

    def test_a_ready_task_gets_the_turn_its_agent_ended_after_saying_ready(self):
        self.write([person(T0), call(T0 + 1000), over(T0 + 2000, 2000)])
        t = self.task(state="ready")
        self.assertTrue(activity.wants(t, self.state, "p|T-1"))
        self.assertTrue(activity.pass_task(self.state, "p|T-1", t, 0, clock=T0 + 9000))
        self.assertEqual(t["turn"]["tools"], 1)
        self.assertFalse(activity.wants(t, self.state, "p|T-1"))  # the log is as it was when read: not read again
        with open(self.log, "a") as f:
            f.write(json.dumps(person(T0 + 20_000)) + "\n")
        self.assertTrue(activity.wants(t, self.state, "p|T-1"))  # it gained a line: read again
        self.assertFalse(activity.wants({**t, "state": "queued"}, self.state, "p|T-1"))

    def test_activity_pass_marks_a_list_dirty_only_when_something_changed(self):
        self.write([person(T0), call(T0 + 1000)])
        s = types.SimpleNamespace(path="/l.json", dirty=False, data={"tasks": [self.task(), {"id": "T-9", "state": "todo"}]})
        state = {"wall": None, "mono": None, "seen": {}, "logs": {}}
        activity.activity_pass(s, state)
        self.assertEqual(list(state["seen"]), ["/l.json|T-1"])
        s.dirty = False
        activity.activity_pass(s, state)  # unchanged: no write
        self.assertFalse(s.dirty)
        s.data["tasks"][0]["state"] = "queued"
        activity.activity_pass(s, state)
        self.assertEqual((state["seen"], state["logs"]), ({}, {}))

    def test_failed_results_of_a_helper_agent_are_not_counted(self):
        r = result(T0, error=True)
        r["isSidechain"] = True
        self.assertFalse(activity.is_error(r))

    def test_no_log_changes_nothing(self):
        t = {"id": "T-2", "state": "running", "agents": []}
        self.assertFalse(activity.pass_task(self.state, "p", t, 0, clock=T0))


# activity_tick on a real list in a throwaway store, each tick a process of its own as the window's and the service's are
RUN = r'''
import json, os, sys
sys.path.insert(0, sys.argv[1])
from herdr_task import store, tick
store.retag_tabs = lambda s: None  # a list that changed re-tags tabs through herdr-app, which a test never asks
tick.activity_tick()
'''


class Tick(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = os.path.join(self.dir.name, "store")
        self.repo = os.path.join(self.dir.name, "repo")
        os.makedirs(self.store)
        os.makedirs(self.repo)
        subprocess.run(["git", "init", "-q", self.repo], check=True)
        self.env = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "HERDR_TASK_STORE": self.store, "SHEPHERDR_NO_MIGRATE": "1"}
        self.log = os.path.join(self.dir.name, "a.jsonl")
        sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
        os.environ["HERDR_TASK_STORE"] = self.store
        self.addCleanup(os.environ.pop, "HERDR_TASK_STORE", None)

    def tick(self):
        subprocess.run([sys.executable, "-c", RUN, os.path.join(ROOT, "mods", "tasks", "bin")], env=self.env, check=True)

    def list_path(self):
        return os.path.join(self.store, [f for f in os.listdir(self.store) if f.endswith(".json")][0])

    def make(self, tasks):
        code = "import sys; sys.path.insert(0, sys.argv[1]); from herdr_task import store; print(*store.store_path(sys.argv[2]))"
        out = subprocess.run([sys.executable, "-c", code, os.path.join(ROOT, "mods", "tasks", "bin"), os.path.realpath(self.repo)],
                             env=self.env, check=True, capture_output=True, text=True).stdout.split()
        with open(out[1], "w") as f:
            json.dump({"version": 1, "folder": os.path.realpath(self.repo), "kind": "repo", "name": "r", "slug": out[0], "next": 9, "tasks": tasks}, f)

    def read(self):
        with open(self.list_path()) as f:
            return json.load(f)["tasks"]

    def lines(self, rows):
        with open(self.log, "w") as f:
            f.write("\n".join(json.dumps(r) for r in rows) + "\n")

    def test_a_tick_writes_quiet_and_the_turn_and_keeps_its_sleep_clock_for_the_next_tick(self):
        now = int(time.time() * 1000)
        rows = [person(now - 600_000), call(now - 300_000)]
        self.lines(rows)
        self.make([{"id": 1, "title": "t", "state": "running", "agents": [{"address": "t1", "log": self.log}]}])
        self.tick()
        self.assertEqual(self.read()[0]["quiet"], {"since": now - 300_000, "slept": 0})
        state = os.path.join(self.store, ".activity.state")
        self.assertTrue(os.path.exists(state))
        # the machine slept an hour between the two tick processes: the wall clock moved on, the monotonic one didn't
        with open(state) as f:
            kept = json.load(f)
        kept["wall"] -= 3600
        with open(state, "w") as f:
            json.dump(kept, f)
        self.tick()
        t = self.read()[0]
        self.assertNotIn("quiet", t)  # its quiet minutes were slept through
        with open(state) as f:
            seen = json.load(f)["seen"]
        self.assertGreaterEqual(next(iter(seen.values()))[1], 3_500_000)
        self.lines(rows + [over(now - 1000, 290_000)])
        self.tick()
        t = self.read()[0]
        self.assertNotIn("quiet", t)
        self.assertEqual((t["turn"]["ms"], t["turn"]["tools"], t["turn"]["errors"]), (290_000, 1, 0))

    def test_a_list_with_only_done_tasks_whose_logs_were_read_is_not_opened_again(self):
        now = int(time.time() * 1000)
        self.lines([person(now - 5000), call(now - 4000), over(now - 3000, 2000)])
        self.make([{"id": 1, "title": "t", "state": "done", "agents": [{"address": "t1", "log": self.log}]}])
        self.tick()
        self.assertEqual(self.read()[0]["turn"]["tools"], 1)
        before = os.stat(self.list_path()).st_mtime_ns
        time.sleep(0.05)
        self.tick()
        self.assertEqual(os.stat(self.list_path()).st_mtime_ns, before)


if __name__ == "__main__":
    unittest.main()
