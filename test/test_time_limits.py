"""SF-135: nothing waits for ever on a hung hc or a held lock, and a hung hc is never read as "no agents"."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
import contextlib
import fcntl
import io
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
sys.path.insert(0, BIN)

import herdr_task.agents as agents
import herdr_task.archive as archive
import herdr_task.assistant_settings as assistant_settings
import herdr_task.autopilot as autopilot
import herdr_task.base as base
import herdr_task.commands as commands
import herdr_task.ghnews as ghnews
import herdr_task.home as home
import herdr_task.news as news
import herdr_task.queues as queues
import herdr_task.reactions as reactions
import herdr_task.sent as sent
import herdr_task.settings as settings
import herdr_task.store as store
import herdr_task.takeover as takeover
import herdr_task.tick as tick

# A hung hc: the verbs in FAKE_HC_HANG (or "all") never answer, and leave a grandchild holding the pipes. Else
# `ls` and `get` answer from FAKE_HC_LS / FAKE_HC_GET, `run` starts "t50", the rest say ok.
FAKE_HC = """#!/bin/sh
echo "$*" >> "$FAKE_HC_LOG"
case " $FAKE_HC_HANG " in *" all "*|*" $1 "*) sleep 300 & echo $! >> "$FAKE_HC_PIDS"; wait;; esac
case "$1" in
  ls) cat "$FAKE_HC_LS";;
  get) cat "$FAKE_HC_GET";;
  run) echo '{"address":"t50"}';;
  *) echo '{}';;
esac
"""
# herdr-task refuses hc on a throwaway HOME (base.not_real): the hc here is a fake, so let it run.
BOOT = ("import sys, runpy; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]);"
        "import herdr_task.base as base; base.not_real = lambda: None;"
        # this Mac may be loaded past the hold on new starts
        "import herdr_task.tick as tick; tick.machine_hold = lambda: None;"
        "import herdr_task.overload as overload; overload.measure = lambda: (0.0, 8);"
        "sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')")


def alive(pid):
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    # a killed child not yet reaped is no survivor
    state = subprocess.run(["ps", "-o", "state=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return bool(state) and not state.startswith("Z")


class Sandbox(unittest.TestCase):
    """A scratch task list in a throwaway git repo, and a fake hc first on PATH."""

    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.folder = os.path.join(self.tmp, "app")
        os.makedirs(self.folder)
        subprocess.run(["git", "init", "-q", "-b", "main", self.folder], check=True)
        subprocess.run(["git", "-C", self.folder, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q",
                        "--allow-empty", "-m", "base"], check=True)
        self.tasks = os.path.join(self.tmp, "tasks")
        os.makedirs(self.tasks)
        fakebin = os.path.join(self.tmp, "bin")
        os.makedirs(fakebin)
        with open(os.path.join(fakebin, "hc"), "w") as f:
            f.write(FAKE_HC)
        os.chmod(os.path.join(fakebin, "hc"), 0o755)
        self.log, self.pids = os.path.join(self.tmp, "hc.log"), os.path.join(self.tmp, "hc.pids")
        self.ls_file, self.get_file = os.path.join(self.tmp, "ls.json"), os.path.join(self.tmp, "get.json")
        self.answer([])
        self.env = {**os.environ, "HERDR_TASK_STORE": self.tasks, "PATH": fakebin + os.pathsep + os.environ.get("PATH", ""),
                    "HERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json"), "HC_TERMINAL_ID": "",
                    "SHEPHERDR_NO_MIGRATE": "1", "FAKE_HC_LOG": self.log, "FAKE_HC_PIDS": self.pids,
                    "FAKE_HC_LS": self.ls_file, "FAKE_HC_GET": self.get_file, "FAKE_HC_HANG": "",
                    "HERDR_TASK_HC_LIMIT": "3", "HERDR_TASK_LOCK_WAIT": "3"}
        self.addCleanup(self.sweep)

    def sweep(self):
        for pid in self.hung_pids():
            with contextlib.suppress(OSError):
                os.kill(pid, signal.SIGKILL)

    def hung_pids(self):
        try:
            with open(self.pids) as f:
                return [int(x) for x in f.read().split()]
        except OSError:
            return []

    def answer(self, terminals, get=None):
        with open(self.ls_file, "w") as f:
            json.dump({"terminals": terminals}, f)
        with open(self.get_file, "w") as f:
            json.dump(get or (terminals[0] if terminals else {}), f)

    def calls(self, verb):
        try:
            with open(self.log) as f:
                return [x for x in f.read().splitlines() if x.split()[:1] == [verb]]
        except OSError:
            return []

    def write_list(self, tasks):
        slug, path = None, None
        with mock.patch.object(store, "STORE", self.tasks):
            slug, path = store.store_path(self.folder)
        with open(path, "w") as f:
            json.dump({"version": 1, "folder": self.folder, "kind": "repo", "name": "app", "slug": slug, "prefix": "APP",
                       "next": 1 + max([t["id"] for t in tasks], default=0), "tasks": tasks}, f)
        return path

    def read_tasks(self):
        with mock.patch.object(store, "STORE", self.tasks):
            path = store.store_path(self.folder)[1]
        with open(path) as f:
            return json.load(f)["tasks"]

    def task(self, id, state, **more):
        return {"id": id, "title": f"Task {id}", "prompt": "", "mode": "here", "state": state, "created": 1,
                "created_at": 1, "agents": [], **more}

    def herdr_task(self, *argv, timeout=60, **env):
        started = time.monotonic()
        r = subprocess.run([sys.executable, "-c", BOOT, BIN, os.path.join(BIN, "herdr-task"), *argv], env={**self.env, **env},
                           capture_output=True, text=True, timeout=timeout)
        r.seconds = time.monotonic() - started
        return r


class Run(Sandbox):
    """base.run: its limit, and what goes with it."""

    def setUp(self):
        super().setUp()
        patches = [mock.patch.dict(os.environ, self.env), mock.patch.object(base, "not_real", lambda: None),
                   mock.patch.object(base, "HC_LIMIT", 1), mock.patch.object(base, "_hung", {})]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def test_a_timeout_kills_the_child_and_its_children_and_is_not_an_empty_answer(self):
        os.environ["FAKE_HC_HANG"] = "all"
        with self.assertRaises(base.TimedOut) as e:
            base.hc_json("ls")
        self.assertIn("hc ls", str(e.exception))
        self.assertTrue(self.hung_pids())
        time.sleep(0.5)
        self.assertEqual([p for p in self.hung_pids() if alive(p)], [], "a grandchild outlived the timeout")

    def test_once_hc_hung_the_next_call_fails_at_once_and_recovers_later(self):
        os.environ["FAKE_HC_HANG"] = "all"
        with self.assertRaises(base.TimedOut):
            base.hc_json("ls")
        with self.assertRaises(base.TimedOut):
            base.hc_json("get", "t1")
        self.assertEqual(self.calls("get"), [], "a hung hc was asked again")
        os.environ["FAKE_HC_HANG"] = ""
        later = time.monotonic() + base.HUNG_FOR + 1
        with mock.patch.object(base.time, "monotonic", lambda: later):
            self.assertEqual(base.hc_json("ls"), {"terminals": []})

    def test_the_limits(self):
        limit = base.limit_of
        with mock.patch.object(base, "HC_LIMIT", 25), mock.patch.object(base, "_deadline", []):
            # a process just started (monotonic near 0) has no lock wait to take from the limit
            with mock.patch.object(base.time, "monotonic", lambda: 0.5):
                self.assertEqual(limit(["hc", "ls", "--json"]), 25)
            base.waited(base.time.monotonic() - 20)
            self.assertLessEqual(limit(["hc", "ls", "--json"]), 8)
            base._deadline.clear()
            self.assertEqual(limit(["hc", "ls", "--json"]), 25)
            self.assertEqual(limit(["hc", "send", "t1", "x"]), 25)
            self.assertEqual(limit(["hc", "run", "--bg"]), 120)
            self.assertEqual(limit(["hc", "exec", "--on", "vm", "--timeout", "20", "--", "true"]), 50)
            self.assertIsNone(limit(["hc", "exec", "--on", "vm", "--", "herdr-task", "merge-run"]))
        self.assertEqual(limit(["git", "-C", "/x", "status"]), 30)
        for verb in ("push", "fetch", "ls-remote", "merge", "rebase", "worktree", "checkout"):
            self.assertEqual(limit(["git", "-C", "/x", verb]), 600, verb)
        self.assertEqual(limit(["git", "-C", "/x", "-c", "rebase.autoStash=false", "rebase"]), 600)
        self.assertEqual(limit([base.GH, "pr", "view", "1"]), 30)
        self.assertEqual(limit([base.GH, "pr", "merge", "1"]), 120)
        self.assertEqual(limit(["herdr-app", "ls"]), 30)
        self.assertIsNone(limit([sys.executable, base.ENTRY, "add"]))


# Every state whose handling reads hc: queued (starts one), running, ready, done with agents left.
def states(self):
    agent = {"address": "t1", "agent": "claude", "at": 1}
    return [self.task(1, "queued", queued_at=1, position=1, queue={"space": "sp1", "argv": ["claude"]}),
            self.task(2, "running", agents=[agent], started=1, alive=True),
            self.task(3, "ready", agents=[agent], started=1),
            self.task(4, "done", agents=[agent], done_at=1)]


class TickInHealth(unittest.TestCase):
    """`shepherdr web status` and doctor say when the service's tick is overdue."""

    def test_the_words(self):
        import importlib.util
        from importlib.machinery import SourceFileLoader
        loader = SourceFileLoader("shepherdr_bin", os.path.join(ROOT, "bin", "shepherdr"))
        sh = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
        loader.exec_module(sh)
        self.assertIsNone(sh.tick_words({"tick": None}))
        self.assertIsNone(sh.tick_words({}))  # an older service
        now = 1_000_000_000
        self.assertEqual(sh.tick_words({"tick": {"last": now - 12_000, "overdue": False}}, now), "Task tick: finished 12 s ago.")
        self.assertEqual(sh.tick_words({"tick": {"last": now - 600_000, "overdue": True}}, now),
                         "Task tick: OVERDUE, last finished 10 min ago. Queued tasks may not start: is hc answering (hc ls)?")
        self.assertEqual(sh.tick_words({"tick": {"last": None, "overdue": True}}, now),
                         "Task tick: OVERDUE, none finished since the service started. Queued tasks may not start: is hc answering (hc ls)?")


class HungHc(Sandbox):
    """A real herdr-task with an hc that never answers: it ends, says why, and changes nothing."""

    def unchanged(self, before, r):
        self.assertEqual(self.read_tasks(), before, r.stdout + r.stderr)
        self.assertEqual(self.calls("run"), [], "a worker was started while hc didn't answer")
        time.sleep(0.3)
        self.assertEqual([p for p in self.hung_pids() if alive(p)], [], "hc's children were left running")

    def check(self, hang, *argv, fails=True):
        self.write_list(states(self))
        self.answer([{"address": "t1", "state": "live", "status": "working", "labels": {"herdr.task": "app#2"}}])
        before = self.read_tasks()
        r = self.herdr_task(*argv, "--folder", self.folder, FAKE_HC_HANG=hang)
        if fails:
            self.assertNotEqual(r.returncode, 0, r.stdout)
            self.assertIn("didn't answer", r.stdout + r.stderr)
        self.unchanged(before, r)
        return r

    def test_tick_ends_and_changes_nothing(self):
        r = self.check("all", "tick")
        self.assertLess(r.seconds, 30)

    def test_tick_with_only_hc_get_hung(self):
        self.check("get", "tick")

    def test_tick_with_only_hc_ls_hung(self):
        self.check("ls", "tick")

    def test_start(self):
        self.check("all", "start", "APP-1")

    def test_resume(self):
        self.check("all", "resume", "APP-2")

    def test_switch(self):
        self.check("all", "switch", "APP-2")

    def test_resume_of_a_done_task(self):
        self.check("get", "resume", "APP-4")

    def test_accept(self):
        self.check("all", "accept", "APP-3")

    def test_accept_of_a_worktree_task(self):
        """finish() asks hc whether its agent still works before it removes the worktree: no answer, no removal."""
        wt = os.path.join(self.tmp, "wt")
        subprocess.run(["git", "-C", self.folder, "worktree", "add", "-q", "-b", "task/1", wt], check=True)
        self.write_list([self.task(1, "ready", mode="worktree", worktree=wt, branch="task/1", base="main",
                                   agents=[{"address": "t1", "agent": "claude", "at": 1}])])
        before = self.read_tasks()
        r = self.herdr_task("accept", "APP-1", "--folder", self.folder, FAKE_HC_HANG="all")
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertEqual(self.read_tasks(), before)
        self.assertTrue(os.path.isdir(wt))

    def test_show_and_list_end(self):
        for argv in (["show", "APP-2"], ["list"]):
            self.check("all", *argv)

    def test_tick_goes_on_once_hc_answers_again(self):
        self.write_list([self.task(1, "queued", queued_at=1, queue={"space": "sp1", "argv": ["claude"]})])
        self.assertNotEqual(self.herdr_task("tick", "--folder", self.folder, FAKE_HC_HANG="all").returncode, 0)
        r = self.herdr_task("tick", "--folder", self.folder, "--json")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.read_tasks()[0]["state"], "running", r.stdout)


class HeldLock(Sandbox):
    def hold(self, path):
        f = open(os.path.join(self.tasks, "." + os.path.basename(path) + ".lock"), "a")
        fcntl.flock(f, fcntl.LOCK_EX)
        self.addCleanup(f.close)

    def test_a_change_gives_up_and_a_read_still_works(self):
        path = self.write_list([self.task(1, "todo")])
        self.hold(path)
        r = self.herdr_task("edit", "APP-1", "--title", "New", "--folder", self.folder)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("is busy", r.stderr + r.stdout)
        self.assertEqual(self.herdr_task("list", "--folder", self.folder).returncode, 0)

    def test_the_default_wait(self):
        self.assertLessEqual(store.LOCK_WAIT, 30)
        with mock.patch.object(store, "STORE", self.tasks):
            self.assertEqual(store.Store(store.locate(self.folder)).wait, store.LOCK_WAIT)

    def test_a_tick_skips_a_busy_list(self):
        path = self.write_list([self.task(1, "queued", queued_at=1, queue={"space": "sp1", "argv": ["claude"]})])
        self.hold(path)
        r = self.herdr_task("tick", "--json", "--folder", self.folder)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertLess(r.seconds, 40)
        self.assertEqual(self.read_tasks()[0]["state"], "queued")

    def test_after_slow_work_the_lock_is_waited_for_longer_than_a_change_waits(self):
        """released(): a push that ran for minutes still gets the list back while another command holds it a while."""
        path = self.write_list([self.task(1, "todo")])
        lock = os.path.join(self.tasks, "." + os.path.basename(path) + ".lock")
        with mock.patch.object(store, "STORE", self.tasks), mock.patch.object(store, "LOCK_WAIT", 0.5):
            with store.Store(store.locate(self.folder)) as s:
                with s.released():
                    holder = subprocess.Popen([sys.executable, "-c", "import fcntl,sys,time; f=open(sys.argv[1],'a'); "
                                               "fcntl.flock(f, fcntl.LOCK_EX); print(flush=True); time.sleep(2)", lock],
                                              stdout=subprocess.PIPE)
                    holder.stdout.readline()
                    self.addCleanup(holder.wait)
                    self.addCleanup(holder.stdout.close)
                s.data["tasks"][0]["title"] = "kept"
                s.dirty = True
        self.assertEqual(self.read_tasks()[0]["title"], "kept")


class Isolation(Sandbox):
    """One list's (or task's) program that doesn't answer never stops the others, and what was done stays done."""

    def setUp(self):
        super().setUp()
        self.other = os.path.join(self.tmp, "web")
        os.makedirs(self.other)
        for p in [mock.patch.object(store, "STORE", self.tasks),
                  mock.patch.object(settings, "SETTINGS", os.path.join(self.tmp, "settings.json"))]:
            p.start()
            self.addCleanup(p.stop)

    def lists(self, *folders):
        """A list with a queued task in each folder; their paths."""
        out = []
        for folder in folders:
            slug, path = store.store_path(folder)
            with open(path, "w") as f:
                json.dump({"version": 1, "folder": folder, "kind": "repo", "name": os.path.basename(folder), "slug": slug,
                           "prefix": "APP", "next": 2, "tasks": [self.task(1, "queued", queued_at=1, position=1,
                                                                        queue={"space": "sp1", "argv": ["claude"]})]}, f)
            out.append(path)
        return out

    def patch(self, mod, name, value):
        p = mock.patch.object(mod, name, value)
        p.start()
        self.addCleanup(p.stop)

    def first_hangs(self, seen):
        def tick_store(s, report):
            seen.append(s.loc["folder"])
            if len(seen) == 1:
                raise base.TimedOut("git didn't answer")
        return tick_store

    def test_tick_goes_on_to_the_next_list(self):
        paths = self.lists(self.folder, self.other)
        for name in ("revive_pass", "retry_pass", "archive_pass", "activity_tick", "news_pass", "end_done_pass",
                     "memory_guard", "lost_logs_pass", "browser_pass", "planner_pass"):
            self.patch(tick, name, lambda *a: None)
        self.patch(tick, "store_files", lambda folder=None: paths)
        self.patch(tick, "near_limit", lambda: None)
        seen, out = [], io.StringIO()
        self.patch(tick, "tick_store", self.first_hangs(seen))
        with contextlib.redirect_stdout(out):
            tick.cmd_tick(argparse.Namespace(folder=None, machine=None, hold=None, json=True))
        self.assertEqual(seen, [self.folder, self.other])
        self.assertIn("didn't answer", out.getvalue())

    def scheduler(self, paths):
        from herdr_task import autopilot, automations, home
        for name in ("retry_pass", "archive_pass", "news_pass", "end_done_pass", "memory_guard", "lost_logs_pass",
                     "backup_pass", "cli_check_pass", "machines_pass", "planner_pass"):
            self.patch(automations, name, lambda *a: None)
        self.patch(autopilot, "autopilot_pass", lambda *a: None)
        self.patch(home, "home_pass", lambda *a: None)
        self.patch(automations, "STORE", self.tasks)
        self.patch(automations, "SEEN", os.path.join(self.tasks, ".seen.json"))
        self.patch(automations, "store_files", lambda: paths)
        return automations

    def seen_file(self):
        try:
            with open(os.path.join(self.tasks, ".seen.json")) as f:
                return json.load(f)
        except OSError:
            return {}

    def test_scheduler_records_what_it_heard_before_the_queue_can_hang(self):
        """An automation fired (its task saved), then hc hung in the queue: heard again, it would fire a second time."""
        paths = self.lists(self.folder, self.other)
        automations = self.scheduler(paths)
        self.patch(automations, "automations_pass", lambda s, seen, report, feeds, heard: (seen.update(heard=True), heard()))
        during, seen = [], []
        hang = self.first_hangs(seen)

        def tick_store(s, report):
            during.append(self.seen_file().get(s.slug))
            hang(s, report)

        self.patch(automations, "tick_store", tick_store)
        automations.one_pass({})
        self.assertEqual(seen, [self.folder, self.other])
        self.assertEqual(during[0], {"heard": True}, "not yet on disk when the queue ran")
        self.assertEqual([v for v in self.seen_file().values()], [{"heard": True}, {"heard": True}])

    def test_scheduler_hears_again_what_it_could_not_act_on(self):
        paths = self.lists(self.folder)
        automations = self.scheduler(paths)

        def automations_pass(s, seen, report, feeds, heard):
            seen.update(heard=True)
            raise base.TimedOut("hc ls didn't answer")

        self.patch(automations, "automations_pass", automations_pass)
        self.patch(automations, "tick_store", lambda *a: None)
        automations.one_pass({})
        self.assertFalse(any(self.seen_file().values()), self.seen_file())

    def test_a_task_whose_repo_does_not_answer_does_not_hold_up_the_queue(self):
        agent = {"address": "t1", "agent": "claude", "at": 1}
        self.write_list([self.task(1, "ready", agents=[agent]), self.task(2, "ready", agents=[agent])])
        looked = []

        def back_pass(s, t, report):
            looked.append(t["id"])
            if t["id"] == 1:
                raise base.TimedOut("git status didn't answer")

        self.patch(tick, "back_pass", back_pass)
        self.patch(tick, "cli_attention", lambda *a: None)
        self.patch(tick, "pause_pass", lambda *a: None)
        report = {"started": [], "done": [], "attention": []}
        with store.Store(store.locate(self.folder)) as s:
            tick.tick_store(s, report)
        self.assertEqual(looked, [1, 2])
        self.assertIn("didn't answer", str(report.get("timed_out")))

    def test_finishing_keeps_the_worktree_when_hc_does_not_answer(self):
        from herdr_task import github
        wt = os.path.join(self.tmp, "wt")
        subprocess.run(["git", "-C", self.folder, "worktree", "add", "-q", "-b", "task/1", wt], check=True)
        self.write_list([self.task(1, "ready", mode="worktree", worktree=wt, branch="task/1", base="main")])

        def hang(*a):
            raise base.TimedOut("hc ls didn't answer")

        self.patch(github, "live_agents", hang)
        self.patch(github, "mid_turn", hang)
        self.patch(github, "after_accept", lambda *a: None)
        with store.Store(store.locate(self.folder)) as s:
            github.finish(s, s.data["tasks"][0])
        self.assertEqual(self.read_tasks()[0]["state"], "done", "a merge that landed was not recorded")
        self.assertTrue(os.path.isdir(wt))

    def test_tracking_goes_on_after_hc_did_not_answer(self):
        from herdr_task import automations
        self.write_list([self.task(1, "running", agents=[{"address": "t1", "agent": "claude", "at": 1}])])
        answers = [base.TimedOut("hc get didn't answer"), {"state": "gone"}]

        def hc_json(*a):
            x = answers.pop(0)
            if isinstance(x, Exception):
                raise x
            return x

        self.patch(automations, "hc_json", hc_json)
        self.patch(automations.time, "sleep", lambda s: None)
        automations.cmd_track(argparse.Namespace(folder=self.folder, id="1", address="t1"))
        self.assertTrue(self.read_tasks()[0]["agents"][0].get("ended"))


class SentOnce(Sandbox):
    """What went out is recorded, though hc stops answering right after: never typed into an agent a second time."""

    def patch(self, mod, name, value):
        p = mock.patch.object(mod, name, value)
        p.start()
        self.addCleanup(p.stop)

    def hang(self, *a, **k):
        raise base.TimedOut("hc get didn't answer")

    def sends(self, news):
        """news.run succeeds; hc_json answers until the send, then hangs."""
        sent = []

        def run(cmd, **kw):
            if cmd[:2] == ["hc", "send"]:
                sent.append(cmd[2])
            return subprocess.CompletedProcess(cmd, 0, "", "")

        def hc_json(*a):
            if sent:
                self.hang()
            return {}

        self.patch(news, "run", run)
        self.patch(news, "hc_json", hc_json)
        return sent

    def test_a_message_that_went_counts_as_sent(self):
        sent = self.sends(news)
        self.assertTrue(news.news_send("t1", "x", check=False))
        sent.clear()
        self.assertTrue(news.plain_send("t1", "x"))

    def news_state(self, spaces):
        path = os.path.join(self.tmp, "news.json")
        with open(path, "w") as f:
            json.dump({"outbox": [{"key": f"app#{i}", "space": s, "event": "ask", "status": "needs", "stall": None,
                                   "folder": "app", "text": f"news for {s}", "at": base.now() - 600_000}
                                  for i, s in enumerate(spaces)]}, f)
        self.patch(news, "NEWS", path)
        self.patch(news, "HELD", os.path.join(self.tmp, "held.json"))
        self.patch(news, "STORE", self.tmp)
        self.patch(news, "store_files", lambda folder=None: [])
        for mod, name in ((assistant_settings, "settings_pass"), (reactions, "reactions_pass"), (home, "log_news")):
            self.patch(mod, name, lambda *a: None)

        def left():
            with open(path) as f:
                return [x["space"] for x in json.load(f)["outbox"]]

        return left

    def test_news_sent_is_not_sent_again_when_a_later_space_hangs(self):
        left = self.news_state(["sp1", "sp2", "sp3"])
        self.patch(news, "coordinator_in", lambda space: self.hang() if space == "sp2" else "t" + space)
        self.patch(news, "hc_json", lambda *a: {})
        self.patch(news, "news_send", lambda *a, **k: True)
        news.news_pass({})
        self.assertEqual(left(), ["sp2"])

    def test_news_sent_is_recorded_before_anything_after_it(self):
        left = self.news_state(["sp1"])
        self.patch(news, "coordinator_in", lambda space: "t1")
        self.patch(news, "hc_json", lambda *a: {})
        self.patch(news, "news_send", lambda *a, **k: True)
        self.patch(news, "news_read", self.hang)
        with self.assertRaises(base.TimedOut):
            news.news_pass({})
        self.assertEqual(left(), [])

    def test_news_of_a_list_that_could_not_be_read_waits(self):
        """Its lines are neither dropped as no longer true nor sent twice, and the other lists' go on."""
        left = self.news_state(["sp1"])
        path = self.write_list([self.task(1, "running")])
        self.patch(store, "STORE", self.tasks)
        self.patch(news, "store_files", lambda folder=None: [path])
        self.patch(news, "live_agents", self.hang)
        self.patch(news, "coordinator_in", lambda space: None)
        with open(news.NEWS) as f:
            st = json.load(f)
        slug = store.store_path(self.folder)[0]
        st["outbox"][0].update(key=f"{slug}#1", event="needs-you")
        with open(news.NEWS, "w") as f:
            json.dump(st, f)
        news.news_pass({})
        self.assertEqual(left(), ["sp1"])

    def test_held_messages_sent_stay_sent(self):
        path = os.path.join(self.tmp, "held.json")
        with open(path, "w") as f:
            json.dump({a: [{"text": "x", "how": "send", "at": base.now()}] for a in ("t1", "t2")}, f)
        self.patch(news, "HELD", path)
        self.patch(news, "STORE", self.tmp)
        self.patch(news, "terminal", lambda a: self.hang() if a == "t2" else {"state": "live"})
        self.patch(news, "typing", lambda *a: None)
        self.patch(news, "plain_send", lambda *a: True)
        with contextlib.suppress(base.TimedOut):
            news.held_pass({})
        with open(path) as f:
            self.assertEqual(list(json.load(f)), ["t2"])

    def test_a_wake_delivered_is_kept_when_a_later_space_hangs(self):
        path = os.path.join(self.tmp, "autopilot.json")
        with open(path, "w") as f:
            json.dump({"spaces": {s: {"pending": {"reasons": ["schedule"]}} for s in ("sp1", "sp2")}}, f)
        for name, value in (("STATE", path), ("STORE", self.tmp), ("addon_off", lambda x: False), ("read_settings", dict),
                            ("any_on", lambda d: False), ("sync", lambda *a: None), ("settle", lambda a: None),
                            ("resolve", lambda *a: {"on": True, "every": "", "events": []})):
            self.patch(autopilot, name, value)

        def deliver(space, a):
            if space == "sp2":
                self.hang()
            a.pop("pending")
            a["inflight"] = {"to": "t1", "reason": "schedule"}
            return "delivered"

        self.patch(autopilot, "deliver", deliver)
        autopilot.autopilot_pass({})
        with open(path) as f:
            spaces = json.load(f)["spaces"]
        self.assertNotIn("pending", spaces["sp1"])
        self.assertIn("pending", spaces["sp2"])

    def test_a_retry_nudge_is_recorded_at_once(self):
        path = os.path.join(self.tmp, "retries.json")
        self.patch(tick, "RETRIES", path)
        self.patch(tick, "provider_cut", lambda log: {"id": "c1"})
        self.patch(tick, "typing", lambda *a: None)
        self.patch(tick, "run", lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, "", ""))
        tick.retry_one({"address": "t1", "cut": "c1", "reason": "Overloaded", "due": 1}, {"address": "t1"}, "log", {})
        with open(path) as f:
            self.assertTrue(json.load(f)["t1"].get("nudged"))

    def test_the_overview_line_is_not_delivered_when_hc_does_not_answer(self):
        self.patch(home, "hc_json", self.hang)
        self.assertFalse(home.deliver("t1", ["x"]))

    def test_main_red_news_is_saved_as_soon_as_it_went(self):
        self.patch(ghnews, "coordinator_in", lambda space: "t1")
        self.patch(ghnews, "news_send", lambda *a: True)
        saved = []

        class S:
            data = {"main_watch": {"main": {"until": base.now() + 60_000, "notice": {"text": "x"}}}}
            dirty = False

            def save(self):
                saved.append(bool(self.data["main_watch"]["main"]["notice"].get("sent")))

        ghnews.main_pass(S(), {})
        self.assertEqual(saved, [True])


class SecondReview(Sandbox):
    """What a busy list or a hang must not lose."""
    patch = Isolation.patch
    hang = SentOnce.hang
    news_state = SentOnce.news_state

    def setUp(self):
        super().setUp()
        self.patch(store, "STORE", self.tasks)
        self.patch(settings, "SETTINGS", os.path.join(self.tmp, "settings.json"))

    def two_lists(self, *tasks):
        """The same tasks in two folders' lists: {folder: path}."""
        other = os.path.join(self.tmp, "web")
        os.makedirs(other)
        out = {}
        for folder in (self.folder, other):
            slug, path = store.store_path(folder)
            with open(path, "w") as f:
                json.dump({"version": 1, "folder": folder, "kind": "repo", "name": os.path.basename(folder), "slug": slug,
                           "prefix": "APP", "next": 9, "tasks": list(tasks)}, f)
            out[folder] = path
        return out

    def first_is_busy(self, mod):
        """mod's passes: the first list they open is busy; returns the folders opened."""
        opened, real = [], mod.Store

        class Busy:
            def __enter__(self):
                raise store.Busy("The task list for app is busy")

            def __exit__(self, *a):
                return False

        def open_(loc, *a, **kw):
            opened.append(loc["folder"])
            return Busy() if len(opened) == 1 else real(loc, *a, **kw)

        self.patch(mod, "Store", open_)
        return opened

    def test_a_sandboxed_agents_question_survives_a_hang(self):
        self.news_state([])
        path = self.write_list([self.task(1, "running", agents=[{"address": "t1", "agent": "claude", "at": 1}], started=1)])
        from herdr_task import ask
        left = ask.left_path(self.read_tasks()[0], self.folder, "ask")
        os.makedirs(os.path.dirname(left), exist_ok=True)
        with open(left, "w") as f:
            json.dump({"task": 1, "text": "Which colour?", "at": base.now()}, f)
        self.patch(news, "store_files", lambda folder=None: [path])
        self.patch(news, "live_agents", self.hang)
        news.news_pass({})
        self.assertEqual(self.read_tasks()[0].get("ask", {}).get("text"), "Which colour?")

    def test_a_busy_list_does_not_stop_the_news(self):
        left = self.news_state(["sp1"])
        path = self.write_list([self.task(1, "running")])
        self.patch(news, "store_files", lambda folder=None: [path])
        self.first_is_busy(news)
        self.patch(news, "coordinator_in", lambda space: "t9")
        self.patch(news, "hc_json", lambda *a: {})
        self.patch(news, "news_send", lambda *a, **k: True)
        news.news_pass({})
        self.assertEqual(left(), [])

    def goes_on(self, mod, run_pass, *tasks):
        paths = self.two_lists(*tasks)
        self.patch(mod, "store_files", lambda folder=None: list(paths.values()))
        opened = self.first_is_busy(mod)
        run_pass()
        self.assertEqual(opened, list(paths))

    def test_archive_goes_on_past_a_busy_list(self):
        self.patch(archive, "archive_after_ms", lambda x: 1)
        self.patch(archive, "busy_task_keys", lambda: set())
        self.goes_on(archive, lambda: archive.archive_pass({}), self.task(1, "done", done_at=1))

    def test_activity_goes_on_past_a_busy_list(self):
        for name, value in (("load_state", dict), ("slept_since_last_pass", lambda s: 0), ("wants", lambda *a: True),
                            ("activity_pass", lambda *a: None), ("save_state", lambda s: None)):
            self.patch(tick, name, value)
        self.goes_on(tick, tick.activity_tick, self.task(1, "running"))

    def test_lost_logs_goes_on_past_a_busy_list(self):
        self.patch(tick, "find_lost_logs", lambda *a: None)
        self.goes_on(tick, lambda: tick.lost_logs_pass({}), self.task(1, "done", agents=[{"address": "t1", "ended": 1}]))

    def test_ending_done_agents_goes_on_past_a_busy_list(self):
        self.patch(tick, "end_done", lambda *a: [])
        self.patch(tick, "tidy_due", lambda t: False)
        self.goes_on(tick, lambda: tick.end_done_pass({}), self.task(1, "done", done_at=5, ended_at=1))

    def test_retries_go_on_past_a_busy_list_and_keep_its_rows(self):
        rows = os.path.join(self.tmp, "retries.json")
        self.patch(tick, "RETRIES", rows)
        kept = {"t1": {"address": "t1", "cut": "c1", "nudged": 5, "task": f"{self.folder}#1"}}
        with open(rows, "w") as f:
            json.dump(kept, f)
        self.patch(tick, "hc_json", lambda *a: {})
        self.patch(tick, "live_agents", lambda key: [])
        self.goes_on(tick, lambda: tick.retry_pass({"retries": []}), self.task(1, "running"))
        with open(rows) as f:
            self.assertEqual(json.load(f), kept)

    def test_events_not_all_read_are_heard_again(self):
        path = os.path.join(self.tmp, "autopilot.json")
        with open(path, "w") as f:
            json.dump({"spaces": {"sp1": {}}}, f)

        def events_for(space, a, events):
            a.setdefault("seen", {})["app"] = {"1": "ready"}  # the first list read
            self.hang()  # the second

        for name, value in (("STATE", path), ("STORE", self.tmp), ("addon_off", lambda x: False), ("read_settings", dict),
                            ("any_on", lambda d: False), ("sync", lambda *a: None), ("settle", lambda a: None),
                            ("resolve", lambda *a: {"on": True, "every": "", "events": ["ready"]}), ("events_for", events_for)):
            self.patch(autopilot, name, value)
        autopilot.autopilot_pass({})
        with open(path) as f:
            self.assertFalse(json.load(f)["spaces"]["sp1"].get("seen"))


class ThirdReview(Sandbox):
    patch = Isolation.patch
    hang = SentOnce.hang
    news_state = SentOnce.news_state

    def setUp(self):
        super().setUp()
        self.patch(store, "STORE", self.tasks)
        self.patch(settings, "SETTINGS", os.path.join(self.tmp, "settings.json"))

    def test_saving_what_was_left_does_not_mark_earlier_news_as_told(self):
        """The mark without its line is a line never sent."""
        self.news_state([])
        failed = {"state": "failed", "code": 1}
        path = self.write_list([self.task(1, "done", after_accept=dict(failed), space="sp1"),
                                self.task(2, "running", agents=[{"address": "t1", "agent": "claude", "at": 1}], started=1)])
        from herdr_task import ask
        left = ask.left_path(self.read_tasks()[1], self.folder, "ask")
        os.makedirs(os.path.dirname(left), exist_ok=True)
        with open(left, "w") as f:
            json.dump({"task": 2, "text": "Which colour?", "at": base.now()}, f)
        self.patch(news, "store_files", lambda folder=None: [path])
        self.patch(news, "accept_failed", lambda t: t["id"] == 1 and not t["after_accept"].get("told"))
        self.patch(news, "live_agents", self.hang)
        news.news_pass({})
        one, two = self.read_tasks()
        self.assertEqual(two.get("ask", {}).get("text"), "Which colour?")
        self.assertNotIn("told", one["after_accept"])

    def backup(self, launch, handover=lambda *a: ""):
        for name, value in (("takes_over", lambda r: True), ("backup_for", lambda *a: ("codex", None)),
                            ("backup_argv", lambda *a: ["codex"]), ("handover", handover), ("brief", lambda *a: ""),
                            ("parent_for", lambda *a: None), ("launch", launch)):
            self.patch(takeover, name, value)
        self.write_list([self.task(1, "running")])
        row = {"reason": "Limit"}
        with contextlib.suppress(base.TimedOut):
            with store.Store(store.locate(self.folder)) as s:
                takeover.takeover(s, s.data["tasks"][0], {"address": "t1", "labels": {}}, row, None, {})
                self.hang()  # the next task's hc call: the list is left unsaved
        return row, self.read_tasks()[0].get("backup")

    def test_a_backup_that_may_have_started_is_never_started_again(self):
        """Whether it did is asked first (launch.settle_start): until then the task has no second backup and no failed one."""
        def launch(s, t, *a, **k):
            t["starting"] = {"id": "n1"}
            raise base.MaybeStarted("hc run didn't answer")

        row, backup = self.backup(launch)
        self.assertEqual(backup["state"], "starting")
        s = mock.Mock(data={"tasks": []})
        self.assertIs(takeover.takeover(s, {"id": 1, "starting": {"id": "n1"}}, {"address": "t1"}, row, None, {}), row)
        self.assertNotIn("handled", row)

    def test_a_backup_that_was_never_started_is_tried_again(self):
        row, backup = self.backup(lambda *a, **k: self.fail("launched"), handover=self.hang)
        self.assertIsNone(backup)
        self.assertNotIn("handled", row)

    def fire(self, queue_reason=lambda *a, **k: None, begin=lambda *a: None):
        from herdr_task import automations
        for name, value in (("worker_argv", lambda *a: ["claude"]), ("queue_reason", queue_reason), ("begin", begin)):
            self.patch(automations, name, value)
        self.write_list([])
        with store.Store(store.locate(self.folder)) as s:
            return automations.fire(s, {"id": 1, "title": "A", "space": "sp1"}, "time")

    def test_an_automation_that_could_not_ask_hc_is_queued(self):
        for more in ({"queue_reason": self.hang}, {"begin": self.hang}):
            t = self.fire(**more)
            self.assertEqual((t["state"], t.get("queue", {}).get("space")), ("queued", "sp1"), more)
            self.assertNotIn("attention", t)

    def test_an_automation_whose_agent_may_have_started_waits_to_be_told(self):
        """It is queued with its start noted: the tick asks for that agent before it starts one (test_hang_points)."""
        def begin(*a):
            raise base.MaybeStarted("hc run didn't answer")

        t = self.fire(begin=begin)
        self.assertEqual(t["state"], "queued")
        self.assertNotIn("attention", t)

    def test_an_overview_line_delivered_is_recorded_though_hc_hangs_next(self):
        path = os.path.join(self.tmp, "home.json")
        with open(path, "w") as f:
            json.dump({"outbox": [{"to": "home:local", "line": "x", "at": base.now()}], "quiet": {"t1": {"at": base.now()}}}, f)
        from herdr_task import machines
        for mod, name, value in ((home, "HOME_STATE", path), (home, "main_here", lambda: True), (home, "read_settings", dict),
                                 (home, "run", lambda *a, **k: subprocess.CompletedProcess(a, 1, "", "")),
                                 (machines, "connected_machines", lambda: []), (home, "home_on", lambda *a: True),
                                 (home, "local_report", lambda *a: {"assistant": "t1"}), (home, "deliver", lambda *a: True),
                                 (news, "news_read", self.hang)):
            self.patch(mod, name, value)
        with contextlib.suppress(base.TimedOut):
            home.home_pass({})
        with open(path) as f:
            self.assertEqual(json.load(f)["outbox"], [])

    def test_a_pull_request_list_that_does_not_answer_is_not_no_pull_request(self):
        """Accept would go on to merge locally with a pull request open."""
        from herdr_task import github
        self.patch(github, "run", lambda *a, **k: self.hang())
        with self.assertRaises(base.TimedOut):
            github.pr_for_branch({"branch": "task/1", "base": "main"}, "o/r")


class QueueUnderTimeout(Sandbox):
    """The tick's queue when hc stops answering mid-pass: never a second worker, never a lost one."""

    def setUp(self):
        super().setUp()
        self.started, self.fail_on = [], None

        def launch(s, t, argv, space, brief, parent=None, setup=None, **kw):
            if t["id"] == self.fail_on:
                raise base.TimedOut("hc run didn't answer")
            a = {"address": f"t{50 + t['id']}", "agent": "claude", "at": base.now()}
            t["agents"].append(a)
            self.started.append(t["id"])
            s.dirty = True
            return a

        self.live = []
        patches = [mock.patch.object(store, "STORE", self.tasks),
                   mock.patch.object(settings, "SETTINGS", os.path.join(self.tmp, "settings.json")),
                   mock.patch.object(commands, "launch", launch),
                   mock.patch.object(commands, "brief", lambda *a: ""),
                   mock.patch.object(commands, "parent_for", lambda *a: None),
                   mock.patch.object(commands, "setup_for", lambda *a: None),
                   mock.patch.object(tick, "worker_argv", lambda *a, **k: ["claude"]),
                   mock.patch.object(tick, "live_agents", lambda key: self.live),
                   mock.patch.object(tick, "detail", lambda k: k),
                   mock.patch.object(queues, "live_agents", lambda key: []),
                   mock.patch.object(queues, "machine_hold", lambda: None),
                   mock.patch.object(tick, "machine_hold", lambda: None),
                   mock.patch("herdr_task.overload.measure", lambda: (0.0, 8)),
                   mock.patch("herdr_task.overload.FILE", os.path.join(self.tmp, "overload.json")),
                   mock.patch.object(tick, "plan_hold", lambda s, t: None)]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def queued(self, id):
        return self.task(id, "queued", queued_at=id, queue={"space": "sp1", "argv": ["claude"]})

    def pass_once(self):
        report = {"started": [], "done": [], "attention": []}
        with store.Store(store.locate(self.folder)) as s:
            tick.tick_store(s, report)
        return report

    def test_a_start_that_times_out_stays_queued_and_the_earlier_one_is_kept(self):
        self.write_list([self.queued(1), self.queued(2)])
        self.fail_on = 2
        with self.assertRaises(base.TimedOut):
            self.pass_once()
        one, two = self.read_tasks()
        self.assertEqual((one["state"], len(one["agents"])), ("running", 1), "the first start was lost: it would start twice")
        self.assertEqual(two["state"], "queued")
        self.assertIn("queue", two)
        self.assertNotIn("attention", two)

    def test_a_queued_task_whose_agent_already_runs_is_adopted_not_started_again(self):
        """hc run timed out after hc had already started the agent."""
        self.write_list([self.queued(1)])
        self.live = [{"address": "t7", "state": "live", "agent": "claude", "foreground": {"name": "claude"},
                      "labels": {"herdr.task": "app#1", "herdr.agent": "claude"}}]
        tracked = []
        with mock.patch.object(tick, "track", lambda s, t, address: tracked.append(address), create=True):
            self.pass_once()
        t = self.read_tasks()[0]
        self.assertEqual(self.started, [])
        self.assertEqual((t["state"], [a["address"] for a in t["agents"]]), ("running", ["t7"]))
        # its Assistant hears of it, its session is recorded so it can be resumed, and ready asks for a review
        self.assertEqual((t.get("space"), t["agents"][0].get("argv"), t.get("review_gate")), ("sp1", ["claude"], True))
        self.assertEqual(tracked, ["t7"])


class WhatHcWasDoing(Sandbox):
    """SF-138: a call past its limit is judged by whether the core itself answers."""

    HC = """#!/bin/sh
echo "$1" >> "$CALLS"
case "$1" in
  server) [ -e "$FROZEN" ] && sleep 60; echo '{"uptime_ms": 1000000000}' ;;
  send) sleep 60 ;;
  ls) sleep "$SLOW"; echo '{"terminals": [{"address": "t1"}]}' ;;
esac
"""

    def setUp(self):
        super().setUp()
        bin = os.path.join(self.tmp, "slowbin")
        os.makedirs(bin)
        self.calls, self.frozen = os.path.join(self.tmp, "calls"), os.path.join(self.tmp, "frozen")
        with open(os.path.join(bin, "hc"), "w") as f:
            f.write(self.HC)
        os.chmod(f.name, 0o755)
        for p in (mock.patch.dict(os.environ, {"PATH": bin + os.pathsep + os.environ["PATH"], "CALLS": self.calls, "FROZEN": self.frozen,
                                               "SLOW": "1.5"}),
                  mock.patch.object(base, "HC_LIMIT", 1), mock.patch.object(base, "PROBE", 1), mock.patch.object(base, "guard", lambda a: None),
                  mock.patch.object(base, "_hung", {}), mock.patch.object(sent, "UNSURE", os.path.join(self.tmp, "unsure.json")),
                  mock.patch.object(sent, "STORE", self.tmp)):
            p.start()
            self.addCleanup(p.stop)

    def test_a_slow_answer_of_a_well_core_is_waited_for_once_more(self):
        self.assertEqual(base.hc_json("ls")["terminals"], [{"address": "t1"}])
        self.assertIsNone(base.hung())

    def test_a_send_a_well_core_holds_back_was_not_typed_and_hc_is_not_hung(self):
        self.assertFalse(sent.send("t1", "hello"))
        self.assertIsNone(base.hung())
        self.assertEqual(sent.open_sends(), [])

    def test_a_send_a_frozen_core_took_is_said_and_kept_open(self):
        open(self.frozen, "w").close()
        self.assertTrue(sent.send("t1", "hello"))
        self.assertTrue(base.hung())
        self.assertEqual([(x["text"], x["state"]) for x in sent.open_sends()], [("hello", "unsure")])
        with self.assertRaises(base.NotAsked):
            sent.send("t2", "hello")

    def test_a_draft_seen_before_the_core_froze_is_noted(self):
        with mock.patch.object(sent, "NOTE_AFTER", 0.2), mock.patch.object(base, "HC_LIMIT", 3):
            threading.Timer(1.5, lambda: open(self.frozen, "w").close()).start()
            self.assertTrue(sent.send("t1", "hello"))
        self.assertEqual([(x["state"], x.get("held")) for x in sent.open_sends()], [("unsure", True)])


class SentToAnotherMachine(WhatHcWasDoing):
    """SF-138: this machine's core being well says nothing of the one a line for vm/t3 is typed by."""

    HC = """#!/bin/sh
echo "$*" >> "$CALLS"
[ "$1" = exec ] && { [ -e "$FROZEN" ] && exec sleep 60; echo '{"uptime_ms": 1000000000}'; exit; }
[ "$1" = server ] && { echo '{"uptime_ms": 1000000000}'; exit; }
[ "$1" = ls ] && { sleep "$SLOW"; echo '{"terminals": [{"address": "t1"}]}'; exit; }
[ "$1" = send ] && exec sleep 60
echo '{}'
"""

    def test_a_frozen_core_there_may_type_it_yet(self):
        open(self.frozen, "w").close()
        self.assertTrue(sent.send("vm/t3", "hello"))
        self.assertEqual([(x["to"], x["state"]) for x in sent.open_sends()], [("vm/t3", "unsure")])
        self.assertIsNone(base.hung(), "this machine's own hc is well")
        with self.assertRaises(base.NotAsked):
            sent.send("vm/t4", "hello")
        self.assertEqual(base.hc_json("ls")["terminals"], [{"address": "t1"}])

    def test_a_line_there_is_never_called_untyped_from_here(self):
        """Both cores answer: a draft in its way, or a link that broke with it and is back. The agent itself says which."""
        with mock.patch.object(sent, "NOTE_AFTER", 0.2):
            self.assertTrue(sent.send("vm/t3", "hello"))
        self.assertEqual([(x["state"], x.get("held")) for x in sent.open_sends()], [("unsure", None)])
        self.assertTrue(sent.send("vm/t4", "hello"), "that machine is well: the next line is tried")

    def test_a_send_a_frozen_core_took_is_said_and_kept_open(self):
        """Here: the core of this machine can't be frozen in this class."""

    def test_a_draft_seen_before_the_core_froze_is_noted(self):
        """Nor this one."""


class SaidOnce(Sandbox):
    """SF-138: the notes of what was typed (sent.py), as a process finds those of one that was killed."""

    def setUp(self):
        super().setUp()
        self.held, self.typed, self.draft, self.real_hold = [], [], None, news.hold
        for m, k, v in ((sent, "UNSURE", os.path.join(self.tmp, "unsure.json")), (sent, "STORE", self.tmp),
                        (news, "HELD", os.path.join(self.tmp, "held.json")), (news, "STORE", self.tmp),
                        (sent, "hc_json", lambda *a: {"uptime_ms": 10 ** 7}), (news, "hold", lambda *a, **k: self.held.append(a)),
                        (news, "typing", lambda a: self.draft), (sent, "terminal", lambda a: {"state": "live"}), (news, "screen_raw", lambda *a: "")):
            p = mock.patch.object(m, k, v)
            p.start()
            self.addCleanup(p.stop)

    def note(self, text, state, **more):
        dead = subprocess.Popen(["true"])
        dead.wait()
        with sent._notes() as items:
            items.append({"to": "t1", "text": text, "how": "send", "at": base.now(), "labels": {}, "by": "x", "pid": dead.pid, "id": text,
                          "state": state, **more})

    def send(self, text, to="t1", **more):
        def run(args, **kw):
            self.typed.append(args[-1])
            return subprocess.CompletedProcess(args, 0, "", "")
        return sent.send(to, text, run=run, **more)

    def test_the_words_of_a_killed_process_are_not_typed_again(self):
        self.note("hello", "went")
        self.assertTrue(self.send("hello"))
        self.assertEqual(self.typed, [])
        self.assertTrue(self.send("hello"), "said once more, by someone who means it")
        self.assertEqual(self.typed, ["hello"])

    def test_only_what_came_since_is_typed(self):
        self.note("one\ntwo", "went")
        self.send("one\ntwo\nthree")
        self.assertEqual(self.typed, ["three"])

    def test_news_whose_first_line_no_longer_holds_is_not_said_again(self):
        """The next batch is made anew: some of its lines went with the killed process, some are gone, some are new."""
        line = lambda n: f'<herdr-news task="APP-{n}" event="ready">APP-{n} is ready</herdr-news>'
        self.note(line(1) + "\n" + line(2), "went", how="news")
        self.send(line(2) + "\n" + line(3), how="news")
        self.note(line(1) + "\n" + line(2), "went", how="news")
        self.assertTrue(self.send(line(2), how="news"))
        self.assertEqual(self.typed, [line(3)])
        self.note("да\nещё", "went")
        self.send("ещё")
        self.assertEqual(self.typed[1:], ["ещё"], "a person's words, not news")

    def test_other_words_and_old_ones_are_typed(self):
        self.note("one", "went")
        self.note("hello", "went", at=base.now() - sent.SAID_KEEP_MS - 1)
        self.send("oneself")
        self.send("hello")
        self.assertEqual(self.typed, ["oneself", "hello"])

    def test_a_send_killed_behind_a_draft_is_said_again(self):
        self.draft = "input"
        self.note("hello", "sending")
        self.send("hello")
        self.assertEqual(self.typed, ["hello"])

    def test_a_send_killed_in_a_hung_core_is_not(self):
        self.note("hello", "sending")
        self.send("hello")
        self.assertEqual(self.typed, [])

    def test_what_a_restarted_core_never_typed_is_held(self):
        self.note("hello", "unsure", at=base.now() - 10 ** 8)
        sent.settle()
        self.assertEqual(self.held, [("t1", "hello", "send")])
        self.assertEqual(sent.open_sends(), [])

    def test_what_hung_behind_a_draft_is_held_unless_it_is_there(self):
        """The draft was there when the core froze, or a moment later: the agent's log or screen says which."""
        self.draft = "input"
        for there, held in ((False, 1), (True, 0), (None, 0)):
            self.held.clear()
            self.note("hello", "unsure")
            with mock.patch.object(sent, "arrived", lambda *a: there, create=True):
                sent.settle()
            self.assertEqual((len(self.held), sent.open_sends()), (held, []), there)

    def test_what_was_seen_held_behind_a_draft_is_held_though_the_draft_is_gone(self):
        self.note("hello", "unsure", held=True)
        with mock.patch.object(sent, "arrived", lambda *a: None, create=True):
            sent.settle()
        self.assertEqual(self.held, [("t1", "hello", "send")])

    def test_arrived_reads_the_log_and_the_screen(self):
        log = os.path.join(self.tmp, "log.jsonl")
        line = lambda at, text: json.dumps({"timestamp": at, "message": {"content": text}}) + "\n"
        with open(log, "w") as f:
            f.write(line("2026-01-01T00:00:00Z", "APP-1 is ready — look") + line("2026-01-02T00:00:00Z", 'say "hi"\nAPP-2 is ready — now'))
        since = 1767268800000  # 2026-01-01 12:00
        screen = [""]
        with mock.patch.object(sent, "terminal", lambda a: {"labels": {"herdr.resume": json.dumps({"log": log})}}), \
                mock.patch.object(news, "screen_raw", lambda a, *k: screen[0]):
            self.assertTrue(sent.arrived("t1", "APP-2 is ready — now", since))
            self.assertIs(sent.arrived("t1", "APP-1 is ready — look", since), False, "an older one like it is not this one")
            screen[0] = "> APP-3 is\x1b[K\r\n  waiting for you"
            self.assertTrue(sent.arrived("t1", "APP-3 is waiting for you", since))
            # any script, and a wrapper or a digit that many lines share proves nothing
            wrap = lambda text: f'<herdr-answer task="APP-1" id="{{}}">{text}</herdr-answer>'
            screen[0] = wrap("Первый ответ про синий вариант, он нам подходит больше")
            for text, there in (("Сделай вариант 2", False), ("2", False), ("да", False), (wrap("Первый ответ про синий вариант, он нам подходит больше"), True),
                                (wrap("Второй ответ, совсем другой: берём красный и только его"), False)):
                self.assertIs(sent.arrived("t1", text, since), there, text)
            with open(log, "a") as f:
                f.write(line("2026-01-02T00:00:01Z", "Сделай вариант 2") + line("2026-01-02T00:00:02Z", "да"))
            self.assertTrue(sent.arrived("t1", "Сделай вариант 2", since))
            self.assertTrue(sent.arrived("t1", "да", since))
            self.assertIs(sent.arrived("t1", "2", since), False)
            self.assertIs(sent.arrived("t1", "да", since + 43230000), False, "said half a minute before this one")
            with mock.patch.object(agents, "LOG_BACK_MAX", 10):
                self.assertIsNone(sent.arrived("t1", "не сказано нигде", since - 10 ** 9), "not read back that far")
        with mock.patch.object(sent, "terminal", lambda a: {"labels": {}}), mock.patch.object(news, "screen_raw", lambda a, *k: "Ready 2"):
            self.assertIsNone(sent.arrived("t1", "2", base.now()), "a screen can't say it of so little")
            self.assertIs(sent.arrived("t1", "Blue", base.now()), False, "but it can say that it isn't there")
            self.assertIsNone(sent.arrived("t1", "Blue", since), "not of so long ago")
        with mock.patch.object(sent, "terminal", lambda a: {"labels": {}}), mock.patch.object(news, "screen_raw", lambda a, *k: ""):
            self.assertIsNone(sent.arrived("t1", "APP-2 is ready — now", since))

    def test_a_failed_send_to_another_machine_may_have_arrived(self):
        """hc's own word decides, never a second question over the same broken link."""
        err = lambda kind, words: json.dumps({"error": {"kind": kind, "message": words}})
        for code, words, went in ((5, err("unavailable", "lost the line to vm during the call"), True), (1, "?", True),
                                  (5, err("unavailable", "vm is unreachable: cannot reach vm"), False),
                                  (3, err("not_found", 'no terminal "t3"'), False), (4, err("machine_unknown", "unknown machine"), False)):
            run = lambda a, **k: subprocess.CompletedProcess(a, code, "", words)
            with self.subTest(words), mock.patch.object(sent, "hc_json", lambda *a: None):
                self.assertEqual((sent.send("vm/t3", "hello", run=run), [x["state"] for x in sent.open_sends()]), (went, ["unsure"] if went else []))
            if os.path.exists(sent.UNSURE):
                os.remove(sent.UNSURE)
        self.assertFalse(sent.send("t3", "hello", run=lambda a, **k: subprocess.CompletedProcess(a, 1, "", "?")))

    def far(self, log, offset=0, whole=True, up=10000000):
        """hc for an agent on vm whose log says this; its clock is `offset` s off, its core up for `up` ms."""
        def run(args, **k):
            out = json.dumps({"uptime_ms": up})
            if "get" in args:
                out = json.dumps({"state": "live", "labels": {"herdr.resume": '{"log": "/there/a.jsonl"}'}})
            elif "exec" in args and "server" not in args:
                size = next(int(a) for a in args if a.isdigit() and int(a) > 1000)
                out = f"{int(time.time()) + offset}\n" + (log if whole else log.rjust(size))
            return subprocess.CompletedProcess(args, 0, out, "")
        return mock.patch.object(sent, "terminal", base.terminal), mock.patch.object(sent, "run_", run), mock.patch.object(base, "run", run), mock.patch.object(sent.time, "sleep", lambda s: None)

    def stamp(self, ago):
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))

    def settled(self, log, **more):
        self.held.clear()
        self.note("hello from here to there", "unsure", to="vm/t3", at=base.now() - 5000, **more.pop("note", {}))
        with contextlib.ExitStack() as all_:
            for p in self.far(log, **more):
                all_.enter_context(p)
            sent.settle()
        self.assertEqual(sent.open_sends(), [])
        return len(self.held)

    def test_a_log_read_not_far_enough_back_says_nothing(self):
        busy = "\n".join(json.dumps({"timestamp": self.stamp(1), "content": f"tool output {n}"}) for n in range(9))
        self.assertEqual(self.settled(busy, whole=False), 0, "it may stand further up")
        self.assertEqual(self.settled(busy, whole=True), 1, "the whole log: it isn't there")
        old = json.dumps({"timestamp": self.stamp(3600), "content": "before"}) + "\n"
        self.assertEqual(self.settled(old + busy, whole=False), 1, "read back past the send: it isn't there")
        same = json.dumps({"timestamp": self.stamp(30), "content": "hello from here to there"}) + "\n"
        self.assertEqual(self.settled(same + busy), 1, "the same words, said half a minute before these")

    def test_a_core_there_that_restarted_since_may_have_typed_it_before(self):
        """What restarts it (a reboot, an update) is what breaks the link in the middle of a send, too."""
        line = json.dumps({"timestamp": self.stamp(3), "content": "hello from here to there"})
        self.assertEqual(self.settled(line, up=1000), 0, "the agent it brought back has it in its log")
        for whole in (True, False):
            self.assertEqual(self.settled(json.dumps({"timestamp": self.stamp(3), "content": "other"}), up=1000, whole=whole), 1)

    def test_a_link_that_breaks_during_the_look_says_nothing(self):
        """At the log, or at the screen of an agent without one: asked again another round."""
        for label, breaks_at in (({"herdr.resume": '{"log": "/there/a.jsonl"}'}, 2), ({}, 2)):
            for ago, left in ((1000, 1), (sent.OPEN_KEEP_MS + 1000, 0)):
                calls = []

                def run(args, **k):
                    calls.append(args)
                    if len(calls) >= breaks_at:
                        return subprocess.CompletedProcess(args, 5, '{"error":{"kind":"unavailable","message":"vm is unreachable"}}', "")
                    return subprocess.CompletedProcess(args, 0, json.dumps({"state": "live", "labels": label}), "")
                self.note("hello from here to there", "unsure", to="vm/t3", at=base.now() - ago)
                with mock.patch.object(sent, "terminal", base.terminal), mock.patch.object(sent, "run_", run), mock.patch.object(base, "run", run), \
                        mock.patch.object(sent.time, "sleep", lambda s: None), mock.patch.object(sent, "_since", lambda m: 0):
                    sent.settle()
                self.assertEqual((len(sent.open_sends()), self.held), (left, []), (label, ago))
                for x in sent.open_sends():
                    sent._put(x)

    def test_a_far_log_is_read_whatever_is_in_it(self):
        """With the real sh and tail: cut in the middle of a letter, and with the line ends that JSON leaves as they are."""
        fake, log, end = os.path.join(self.tmp, "farbin"), os.path.join(self.tmp, "far.jsonl"), chr(0x2028)
        os.makedirs(fake)
        with open(os.path.join(fake, "hc"), "w") as f:
            f.write('#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n')
        os.chmod(os.path.join(fake, "hc"), 0o755)
        say = lambda ago, text: json.dumps({"timestamp": self.stamp(ago), "content": text}, ensure_ascii=False) + "\n"
        with mock.patch.dict(os.environ, {"PATH": fake + os.pathsep + os.environ["PATH"]}), mock.patch.object(base, "guard", lambda a: None):
            for pad in ("", "x"):
                with open(log, "w", encoding="utf-8") as f:
                    f.write(say(3600, "я" * 200000) + say(1, "до" + end + "после" + pad))
                lines, whole = sent.far_log("vm/t3", log, base.now() - 5000)
                self.assertEqual(([d["content"] for d in lines], whole), (["до" + end + "после" + pad], True))
            self.assertEqual(sent.far_log("vm/t3", log + ".none", 0), ([], False))

    def test_two_processes_that_settle_one_note_hold_it_once(self):
        """A command's send settles too, and a look takes seconds. The other one may have sent it by the time this one decides."""
        self.note("hello", "unsure")
        others = [sent.settle]

        def look(x, cut):
            if others:
                others.pop()()
            return True
        with mock.patch.object(sent, "never_typed", look):
            sent.settle()
        self.assertEqual((self.held, sent.open_sends()), ([("t1", "hello", "send")], []))

    def test_words_taken_as_said_meanwhile_are_not_taken_twice(self):
        self.note("hello", "sending")
        others = [lambda: self.send("hello")]

        def look(x, cut):
            if others:
                others.pop()()
            return False
        with mock.patch.object(sent, "never_typed", look):
            sent.settle()
        self.assertEqual((self.typed, sent.open_sends()), ([], []))

    def test_words_of_a_killed_process_nobody_can_look_for_now_wait(self):
        """Its machine can't be reached for the look, and can for the send a moment later: they may be there already."""
        self.note("hello", "sending", to="vm/t3")

        def look(x, cut):
            raise base.Unreachable("vm can't be reached now.")
        with mock.patch.object(sent, "never_typed", look), mock.patch.object(sent, "_since", lambda m: 0):
            self.assertFalse(self.send("hello", to="vm/t3"))
            self.assertTrue(self.send("other words", to="vm/t3"))
        self.assertEqual(self.typed, ["other words"])

    def test_nor_do_they_go_in_one_message_with_newer_ones(self):
        """held_pass joins an agent's lines: what the killed process sent alone comes again with one held since."""
        self.note("one", "sending", to="vm/t3")

        def look(x, cut):
            raise base.Unreachable("vm can't be reached now.")
        with mock.patch.object(sent, "never_typed", look), mock.patch.object(sent, "_since", lambda m: 0):
            self.assertFalse(self.send("one\n\ntwo", to="vm/t3"))
        with mock.patch.object(sent, "never_typed", lambda *a: False), mock.patch.object(sent, "_since", lambda m: 0):
            self.assertTrue(self.send("one\n\ntwo", to="vm/t3"))
        self.assertEqual(self.typed, ["two"])

    def test_the_words_found_in_the_near_end_of_a_far_log_need_no_more_of_it(self):
        busy = "\n".join(json.dumps({"timestamp": self.stamp(1), "content": text}) for text in ("hello from here to there", "tool output"))
        asked = []

        def run(args, **k):
            if "exec" not in args:
                return subprocess.CompletedProcess(args, 0, json.dumps({"state": "live", "labels": {"herdr.resume": '{"log": "/there/a.jsonl"}'}}), "")
            asked.append(args)
            if len(asked) > 1:
                return subprocess.CompletedProcess(args, 5, "", "")
            return subprocess.CompletedProcess(args, 0, f"{int(time.time())}\n" + busy.rjust(1 << 18), "")
        with mock.patch.object(sent, "terminal", base.terminal), mock.patch.object(sent, "run_", run), mock.patch.object(base, "run", run):
            self.assertTrue(sent.arrived("vm/t3", "hello from here to there", base.now() - 5000))
            asked.clear()
            with self.assertRaises(base.Unreachable):
                sent.arrived("vm/t3", "words that are not there", base.now() - 5000)

    def test_killed_between_holding_a_line_and_dropping_its_note(self):
        self.note("hello", "unsure")

        def killed(*a, **k):
            raise KeyboardInterrupt
        with mock.patch.object(sent, "never_typed", lambda *a: True), mock.patch.object(news, "hold", self.real_hold):
            with mock.patch.object(sent, "_put", killed), self.assertRaises(KeyboardInterrupt):
                sent.settle()
            sent.settle()
        with open(news.HELD) as f:
            self.assertEqual([x["text"] for x in json.load(f)["t1"]], ["hello"])
        self.assertEqual(sent.open_sends(), [])

    def test_another_machines_clock_is_its_own(self):
        line = json.dumps({"timestamp": self.stamp(3600 + 4), "content": "hello from here to there"})
        self.assertEqual(self.settled(line, offset=-3600), 0)

    def test_not_knowing_is_no_reason_to_type_it_there_again(self):
        run = lambda a, **k: subprocess.CompletedProcess(a, 0, '{"uptime_ms": 10000000}', "")
        for more in ({}, {"held": True}):
            self.note("hello", "unsure", to="vm/t3", at=base.now() - 1000, **more)
            with mock.patch.object(sent, "run_", run), mock.patch.object(sent, "arrived", lambda *a: None):
                sent.settle()
            self.assertEqual((sent.open_sends(), self.held), ([], []))

    def test_one_machine_that_hangs_does_not_stop_the_rest(self):
        self.note("one", "unsure", to="vm/t3", at=base.now() - 1000)
        self.note("two", "unsure", at=base.now() - 10 ** 8)

        def arrived(to, *a):
            if to == "t1":
                return None
            raise base.TimedOut("vm didn't answer")
        run = lambda a, **k: subprocess.CompletedProcess(a, 0, '{"uptime_ms": 10000000}', "")
        with mock.patch.object(sent, "run_", run), mock.patch.object(sent, "arrived", arrived):
            sent.settle()
        self.assertEqual(([x["text"] for x in sent.open_sends()], self.held), (["one"], [("t1", "two", "send")]))

    def test_a_line_for_another_machine_is_judged_by_its_core(self):
        self.note("hello", "unsure", to="vm/t3", at=base.now() - 1000)
        asked = []
        for answer, left, held in (("", 1, 0), ('{"uptime_ms": 10}', 0, 1)):
            with mock.patch.object(sent, "run_", lambda a, **k: asked.append(a) or subprocess.CompletedProcess(a, 0, answer, "")):
                sent.settle()
            self.assertEqual((len(sent.open_sends()), len(self.held)), (left, held))
        self.assertEqual(asked[0][:4], ["hc", "exec", "--on", "vm"])

    def test_a_process_says_the_same_twice_when_it_means_it(self):
        self.send("hello")
        self.send("hello")
        self.assertEqual(self.typed, ["hello", "hello"])
        sent.done()
        self.assertEqual(sent.open_sends(), [])


class HeldUnderItsLock(Sandbox):
    def test_a_line_found_untyped_while_held_ones_are_sent_does_not_lock_up(self):
        """held_pass has the lock of .held.json; its send settles another process's note first, which holds that line: the
        same lock. The scheduler's round has no limit, so it stood there for ever."""
        with open(os.path.join(self.tasks, ".held.json"), "w") as f:
            json.dump({"t1": [{"text": "two", "how": "send", "at": base.now()}]}, f)
        with open(os.path.join(self.tasks, ".unsure.json"), "w") as f:
            json.dump([{"to": "t1", "text": "one", "how": "send", "at": base.now() - 10 ** 8, "labels": {}, "by": "x", "pid": 1, "id": "a",
                        "state": "unsure"}], f)
        code = """
import signal, subprocess
signal.alarm(10)
from herdr_task import news, sent
typed = []
def run(args, **kw):
    typed.append(args[-1])
    return subprocess.CompletedProcess(args, 0, "", "")
k = {"state": "live", "uptime_ms": 1000, "labels": {}}
news.hc_json = sent.hc_json = news.terminal = sent.terminal = lambda *a: k
news.typing = lambda *a, **kw: None
news.screen_raw = lambda *a: ""
news.run = run
news.held_pass({}); news.held_pass({})
print(typed)
"""
        r = subprocess.run([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True,
                           env={**os.environ, "HERDR_TASK_STORE": self.tasks, "PYTHONPATH": os.path.join(ROOT, "mods", "tasks", "bin")})
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "['two', 'one']"))


    def test_a_line_held_meanwhile_is_on_disk_before_its_note_goes(self):
        """What follows in held_pass can hang and be killed: the line may be in neither file at no time."""
        path = os.path.join(self.tasks, ".held.json")
        with mock.patch.object(news, "HELD", path), mock.patch.object(news, "STORE", self.tasks), news.held_messages():
            news.hold("t1", "one")
            with open(path) as f:
                self.assertEqual([x["text"] for x in json.load(f)["t1"]], ["one"])

    def test_held_lines_wait_for_a_machine_that_is_unreachable(self):
        path = os.path.join(self.tasks, ".held.json")
        for to, code, kind, kept in (("vm/t3", 5, "unavailable", True), ("vm/t3", 3, "not_found", False), ("t1", 1, "internal", True), ("t1", 3, "not_found", False)):
            with open(path, "w") as f:
                json.dump({to: [{"text": "one", "how": "send", "at": base.now()}]}, f)
            run = lambda a, **k: subprocess.CompletedProcess(a, code, json.dumps({"error": {"kind": kind, "message": "x"}}), "")
            with mock.patch.object(news, "HELD", path), mock.patch.object(news, "STORE", self.tasks), mock.patch.object(base, "run", run), \
                    mock.patch.object(news, "run", run):
                news.held_pass({})
            with open(path) as f:
                self.assertEqual(bool(json.load(f)), kept, kind)


class ToldThere(unittest.TestCase):
    """tell-assistant to another machine: what was typed there is never reported as not sent, for its sender to say again."""

    def deliver(self, hangs_at):
        from herdr_task import machines

        def run(argv, **kw):
            verb = argv[argv.index("hc", 1) + 1]
            if verb == hangs_at:
                raise subprocess.TimeoutExpired(argv, 20)
            return subprocess.CompletedProcess(argv, 0, "", "")
        with mock.patch.object(machines.subprocess, "run", run), mock.patch.object(machines, "guard", lambda a: None), \
                mock.patch.object(machines, "typing", lambda *a, **k: None), mock.patch.object(machines.time, "sleep", lambda s: None):
            return machines._deliver(["vm"], ["herdr-core"], "t3", "hello")

    def test_a_hang_after_it_was_typed(self):
        self.assertTrue(self.deliver("read"))

    def test_a_hang_while_it_is_typed(self):
        with self.assertRaisesRegex(base.Fail, "may have arrived"):
            self.deliver("send")


class SettledStart(Sandbox):
    """SF-138: a start that was cut short, on a task someone changed before it was settled (the rest: test_hang_points)."""

    def settle(self, found, **task):
        from herdr_task import launch
        s = mock.Mock(data={"tasks": []}, spec=["data", "dirty", "ref", "save"])
        asked = []
        with mock.patch.object(launch, "hc_json", lambda *a: asked.append(a) or {"terminals": [{"address": "t5"}] if found else []}), \
                mock.patch.object(launch.time, "sleep", lambda s: None), mock.patch.object(launch, "track", lambda *a: None):
            got = launch.settle_start(s, task)
        self.assertEqual(asked[0], ("ls", "--label", "herdr.start=n1"))
        self.assertNotIn("starting", task)
        return got, task, len(asked)

    UNDO = {"state": "queued", "queue": {"space": "sp1"}, "started": None}

    def test_no_such_agent_puts_the_task_back(self):
        start = {"id": "n1", "at": 5, "a": {}, "space": "sp1", "undo": self.UNDO}
        got, task, looks = self.settle(False, state="running", started=5, starting=start)
        self.assertIsNone(got)
        self.assertEqual(task, {"state": "queued", "queue": {"space": "sp1"}})
        self.assertGreater(looks, 1, "a core just woken may still be at it")

    def test_a_task_marked_done_meanwhile_stays_done(self):
        start = {"id": "n1", "at": 5, "a": {}, "space": "sp1", "undo": self.UNDO}
        self.assertEqual(self.settle(False, state="done", starting=dict(start))[1]["state"], "done")
        got, task, _ = self.settle(True, state="done", starting=dict(start, then={"state": "running"}))
        self.assertEqual((task["state"], [a["address"] for a in task["agents"]]), ("done", ["t5"]))


class AskedOfGitHubOnce(Sandbox):
    """SF-138: a comment GitHub took but didn't confirm in time."""

    def test_no_second_comment(self):
        from herdr_task import github
        comments, hang = [], [True]

        def gh(*a, strict=False, **kw):
            if a[:2] == ("pr", "comment"):
                comments.append(a[-1])
                if hang.pop():
                    raise base.TimedOut("gh didn't answer")
            if a[0] == "api" and "--paginate" in a:
                return True, "\n".join(json.dumps([n, c]) for n, c in enumerate(comments, 40)), ""
            return True, "", ""

        with mock.patch.object(github, "gh", gh):
            t = {"pr": {"number": 7}}
            github.pr_note(t, "o/r", "It works")
            github.pr_note(t, "o/r", "It works")
        self.assertEqual(comments, ["It works"])
        self.assertEqual(t["pr_note"], {"number": 7, "id": 40, "said": "It works"})


if __name__ == "__main__":
    unittest.main()
