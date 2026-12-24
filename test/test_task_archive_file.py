"""SF-172: archived tasks live in a file of their own beside each list (herdr_task/archive_file.py).

The real command on a throwaway store, as in test_task_list_safety: moving over (once, killed at every write), what each
reader finds, an older herdr-task writing in between, copies put back, a moved repository, and the way back."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
import contextlib
import gzip
import io
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import traceback
import unittest
from unittest import mock

from test_task_list_safety import BIN, ENTRY, Lists

sys.path.insert(0, BIN)
from herdr_task import archive, archive_file, base, store  # noqa: E402

DAY = 86400000
NOW = int(time.time() * 1000)


def task(n, state="done", archived=True, **more):
    at = NOW - 40 * DAY + n * 1000
    t = {"id": n, "title": f"task {n}", "prompt": f"brief {n}", "mode": "here", "state": state, "created": at, "created_at": at, "agents": []}
    if state == "done":
        t.update(done_at=at + 5000, ended_at=at + 6000, summary=f"did {n}")
    if archived:
        t["archived"] = at + 7 * DAY
    return {**t, **more}


# On this run's throwaway HOME herdr-task refuses hc (base.not_real): the hc here is a fake that only fails, so let it.
LET = "import sys; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]); import herdr_task.base as base; base.not_real = lambda: None\n"


class Archive(Lists):
    def run_task(self, *args, **kw):
        return subprocess.run([sys.executable, "-c", LET + "import runpy; sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')",
                               BIN, ENTRY, *args], env=self.env, capture_output=True, text=True, timeout=120, **kw)

    def old_list(self, folder=None, tasks=None, **more):
        """A list as herdr-task wrote it before: every task in one file. Returns its path."""
        folder = folder or self.app
        path = self.path(folder)
        tasks = tasks if tasks is not None else [task(1), task(2, "todo", False), task(3), task(4, "done", False, done_at=NOW - 1000, ended_at=NOW), task(5)]
        os.makedirs(self.store, exist_ok=True)
        self.put(path, json.dumps({"version": 1, "folder": folder, "kind": "folder", "name": os.path.basename(folder), "slug": os.path.basename(path)[:-5],
                                   "prefix": "APP", "next": max([t["id"] for t in tasks] or [0]) + 1, "tasks": tasks, **more}))
        return path

    def data(self, path):
        return json.loads(self.read(path))

    def ids(self, path):
        return [t["id"] for t in self.data(path)["tasks"]]

    def files(self, path):
        """(ids in the list's file, ids in its archive or None)"""
        at = path + ".archive"
        return self.ids(path), self.ids(at) if os.path.exists(at) else None

    def ok(self, *args, **kw):
        r = self.run_task(*args, **kw)
        self.assertEqual(r.returncode, 0, f"{args}: {r.stdout}{r.stderr}")
        return r

    def shown(self, *args, folder=None):
        r = self.ok("list", "--folder", folder or self.app, "--json", *args)
        return {t["id"]: t["title"] for t in json.loads(r.stdout)["tasks"]}

    def py(self, code, *args):
        return subprocess.run([sys.executable, "-c", LET + code, BIN, *args],
                              env=self.env, capture_output=True, text=True)


class MovingOver(Archive):
    def test_the_first_change_sorts_the_list_and_keeps_a_copy(self):
        path = self.old_list()
        before = self.data(path)
        self.ok("edit", "2", "--folder", self.app, "--title", "new title")
        self.assertEqual(self.files(path), ([2, 4], [1, 3, 5]))
        was = {t["id"]: t for t in before["tasks"]}
        for t in self.data(path + ".archive")["tasks"]:
            self.assertEqual(t, was[t["id"]])                               # every field of every task
        self.assertEqual(json.loads(gzip.decompress(self.read(self.copies(path)[0]))), before)
        self.assertEqual(self.data(path)["next"], 6)

    def test_the_tick_sorts_lists_nobody_changes_once(self):
        path = self.old_list()
        self.ok("tick")
        self.assertEqual(self.files(path), ([2, 4], [1, 3, 5]))
        self.ok("tick")
        first = os.stat(path + ".archive").st_mtime_ns
        self.ok("tick")
        self.ok("add", "more", "--folder", self.app, "--here")
        self.assertEqual(os.stat(path + ".archive").st_mtime_ns, first)     # an edit of the live ones leaves it alone

    def test_an_edit_never_reads_the_archive(self):
        path = self.old_list()
        self.ok("tick")
        r = self.py("import builtins, json\nfrom herdr_task import store, copies\nread = []\nlook = copies.look\n"
                    "copies.look = lambda p: (read.append(p), look(p))[1]\n"
                    "with store.Store(store.locate(sys.argv[2])) as s:\n    s.find('2')['title'] = 'x'; s.dirty = True\n"
                    "store.prefixes_in_use(); print(json.dumps(read))", self.app)
        self.assertEqual(r.stderr, "")
        self.assertNotIn(path + ".archive", json.loads(r.stdout))
        self.assertIn(path, json.loads(r.stdout))

    def test_no_copy_no_move(self):
        path = self.old_list()
        self.put(os.path.join(self.store, ".copies"), "in the way")
        r = self.ok("edit", "2", "--folder", self.app, "--title", "new title")
        self.assertIn("stay in the list's own file", r.stderr)
        self.assertEqual(self.files(path), ([1, 2, 3, 4, 5], None))
        self.assertEqual(self.shown()[2], "new title")
        self.assertEqual(set(self.shown("--archived")), {1, 3, 5})

    def test_one_with_agents_still_to_end_waits_in_the_list(self):
        """Archived in the same tick it is first seen Done: the pass that ends its agents comes later in that tick."""
        path = self.old_list(tasks=[task(1, archived=False, ended_at=0), task(2), task(3, agents=[{"address": "x3", "ended": 5}])])
        self.ok("edit", "2", "--folder", self.app, "--title", "x")
        self.assertEqual(self.files(path), ([1, 3], [2]))
        self.ok("tick")
        self.ok("tick")
        self.assertEqual(self.files(path), ([], [1, 2, 3]))
        t = {t["id"]: t for t in self.data(path + ".archive")["tasks"]}
        self.assertTrue(t[1]["ended_at"] > t[1]["done_at"])
        self.assertTrue(t[3]["agents"][0]["log_looked"])

    def test_the_last_one_taken_out_leaves_an_empty_archive(self):
        """Not none: a reader that has just seen it named would call it lost."""
        path = self.old_list(tasks=[task(1), task(2, "todo", False), task(3)])
        self.ok("tick")
        self.ok("rm", "1", "--folder", self.app)
        self.ok("unarchive", "3", "--folder", self.app)
        self.assertEqual(self.files(path), ([2, 3], []))
        self.assertEqual(self.ok("list", "--all").stderr, "")
        self.ok("archive-files", "--one")
        self.assertEqual(self.files(path), ([2, 3], None))
        self.assertNotIn("archive", self.data(path))
        self.assertEqual(self.ok("list", "--all").stderr, "")

    def test_a_worktree_still_to_be_removed_waits_in_the_list(self):
        tree = self.project("tree")
        path = self.old_list(tasks=[task(1, mode="worktree", worktree=tree, merged=True), task(2)])
        self.ok("edit", "2", "--folder", self.app, "--title", "x")
        self.assertEqual(self.files(path), ([1], [2]))
        self.assertEqual(set(self.shown("--archived")), {1, 2})
        self.assertEqual(self.shown(), {})
        os.rmdir(tree)
        self.ok("tick")
        self.assertEqual(self.files(path), ([], [1, 2]))


class Killed(Archive):
    """Stopped at each file written or removed, before it and just after, and the repair stopped the same way: every task
    is found each time, once, live or archived as one of the two sides of the change says."""

    def setUp(self):
        super().setUp()
        for p in (mock.patch.object(store, "STORE", self.store), mock.patch.object(base, "not_real", lambda: None),
                  mock.patch.object(archive, "busy_task_keys", set)):
            p.start()
            self.addCleanup(p.stop)
        self.loc = store.locate(self.app)

    def change(self, *do):
        with store.Store(self.loc) as s:
            for f in do:
                f(s)
            s.dirty = True

    def cut(self, at, after, f):
        """`f` in a process of its own, killed at its `at`-th file replaced or removed. True when it was."""
        pid = os.fork()
        if not pid:
            n = [0]

            def dying(real):
                def one(*a, **k):
                    n[0] += 1
                    if n[0] == at and not after:
                        os.kill(os.getpid(), signal.SIGKILL)
                    real(*a, **k)
                    if n[0] == at:
                        os.kill(os.getpid(), signal.SIGKILL)
                return one
            os.replace, os.remove = dying(os.replace), dying(os.remove)
            try:
                f()
            except BaseException:
                traceback.print_exc()
                os._exit(1)
            os._exit(0)
        code = os.waitpid(pid, 0)[1]
        self.assertIn(code, (0, signal.SIGKILL))
        return code != 0

    def seen(self, sides):
        with store.Store(self.loc, write=False) as s:
            live, arch = [t["id"] for t in s.data["tasks"]], [t["id"] for t in s.archived()]
        self.assertEqual(sorted(live + arch), [1, 2, 3, 4, 5])
        self.assertIn(sorted(live), sides)
        whole = json.loads(json.dumps(store.read_whole(self.at)))["tasks"]
        self.assertEqual(sorted(t["id"] for t in whole), [1, 2, 3, 4, 5])
        with store.Store(self.loc, write=False) as s:
            self.assertEqual({t["id"]: t["prompt"] for t in s.here + s.archived()}, {n: f"brief {n}" for n in range(1, 6)})

    def each(self, sorted_before, *do, after, least):
        """The change killed at each step, then its repair at each step; `after`: the live tasks once it is done."""
        def fresh():
            shutil.rmtree(self.store, True)
            self.at = self.old_list()
            if sorted_before:
                self.change()
        self.at = self.path(self.app)
        kills = 0
        for late in (False, True):
            for at in range(1, 30):
                fresh()
                if not self.cut(at, late, lambda: self.change(*do)):
                    break
                kills += 1
                with self.subTest(at=at, late=late):
                    self.seen([[2, 4], after])
                stopped = os.path.join(self.tmp, "stopped")
                shutil.rmtree(stopped, True)
                shutil.copytree(self.store, stopped)
                for again in range(1, 30):
                    shutil.rmtree(self.store)
                    shutil.copytree(stopped, self.store)
                    more = self.cut(again, late, lambda: self.change(lambda s: None))
                    with self.subTest(at=at, late=late, repair=again):
                        self.seen([[2, 4], after])
                        self.change(lambda s: s.new("next"))
                        here, there = self.files(self.at)
                        self.assertEqual(sorted(here + there), [1, 2, 3, 4, 5, 6])
                        self.assertEqual(self.data(self.at)["next"], 7)
                        self.assertTrue(archive_file.same(self.at, self.data(self.at)))
                    if not more:
                        break
        fresh()
        self.change(*do)
        self.assertEqual(self.files(self.at), (after, [n for n in range(1, 6) if n not in after]))
        self.assertGreaterEqual(kills, least)

    @staticmethod
    def back(s):
        archive.unarchive(s, s.find("3"))

    @staticmethod
    def away(s):
        s.find("4")["archived"] = store.now()

    def test_moving_over(self):
        self.each(False, after=[2, 4], least=6)

    def test_archiving(self):
        self.each(True, self.away, after=[2], least=4)

    def test_bringing_back(self):
        self.each(True, self.back, after=[2, 3, 4], least=4)

    def test_both_at_once(self):
        self.each(True, self.back, self.away, after=[2, 3], least=6)

    def test_archived_again_before_it_was_in_the_list(self):
        """A write stopped half way left 3 on its way back in the archive alone; archived again, it stays in the list
        (a log is still to be found): the list has it before the archive lets it go."""
        def stop():
            self.at = self.old_list()
            self.change()
            d = self.data(self.at + ".archive")
            t = next(t for t in d["tasks"] if t["id"] == 3)
            del t["archived"]
            with open(self.at + ".archive", "wb") as f:
                f.write(archive_file.dump("abc123", d, d["tasks"]))

        def again(s):
            s.find("3").update(archived=store.now(), agents=[{"address": "x3", "ended": 5}])
        for late in (False, True):
            for at in range(1, 30):
                shutil.rmtree(self.store, True)
                stop()
                more = self.cut(at, late, lambda: self.change(again))
                with self.subTest(at=at, late=late):
                    self.seen([[2, 3, 4], [2, 4]])
                if not more:
                    break
        self.assertEqual(self.files(self.at), ([2, 3, 4], [1, 5]))

    def test_the_way_back(self):
        def one():
            with contextlib.redirect_stdout(io.StringIO()):
                archive.cmd_archive_files(argparse.Namespace(one=True, own=False, json=False))
        self.at = self.path(self.app)
        for late in (False, True):
            for at in range(1, 30):
                shutil.rmtree(self.store, True)
                self.old_list()
                self.change()
                more = self.cut(at, late, one)
                with self.subTest(at=at, late=late):
                    self.seen([[2, 4]])
                    one()
                    self.assertEqual(self.files(self.at), ([1, 2, 3, 4, 5], None))
                if not more:
                    break
            self.assertGreater(at, 2)


class Found(Archive):
    """Each reader of archived tasks finds them as before."""

    def setUp(self):
        super().setUp()
        self.at = self.old_list()
        self.ok("tick")
        self.assertEqual(self.files(self.at), ([2, 4], [1, 3, 5]))

    def test_list_and_its_count(self):
        self.assertEqual(set(self.shown()), {2, 4})
        self.assertEqual(set(self.shown("--archived")), {1, 3, 5})
        got = json.loads(self.ok("list", "--all", "--json").stdout)[0]
        self.assertEqual(got["archived"], 3)
        self.assertEqual([t["id"] for t in json.loads(self.ok("list", "--all", "--archived", "--json").stdout)[0]["tasks"]], [5, 3, 1])

    def test_show_edit_and_unarchive(self):
        got = json.loads(self.ok("show", "APP-3", "--json").stdout)
        self.assertEqual((got["title"], got["prompt"], got["summary"]), ("task 3", "brief 3", "did 3"))
        self.ok("edit", "APP-3", "--title", "renamed")
        self.assertEqual(self.files(self.at), ([2, 4], [1, 3, 5]))          # still archived
        self.assertEqual(self.shown("--archived")[3], "renamed")
        self.ok("unarchive", "APP-3")
        self.assertEqual(self.files(self.at), ([2, 3, 4], [1, 5]))
        self.ok("reopen", "APP-1")
        self.assertEqual(self.files(self.at), ([1, 2, 3, 4], [5]))
        self.assertNotIn("archived", self.data(self.at)["tasks"][0])

    def test_rm(self):
        self.ok("rm", "APP-3")
        self.assertEqual(self.files(self.at), ([2, 4], [1, 5]))
        self.assertIn("No task", self.run_task("show", "APP-3").stderr)

    def test_coming_after_an_archived_task(self):
        self.ok("edit", "2", "--folder", self.app, "--after", "3")
        self.assertEqual(self.data(self.at)["tasks"][0]["after"], [3])
        self.assertIn("No task", self.run_task("edit", "2", "--folder", self.app, "--after", "9").stderr)
        self.ok("add", "elsewhere", "--folder", self.web, "--here", "--after", "APP-5")
        t = self.data(self.path(self.web))["tasks"][0]
        self.assertEqual(t["after_ext"][0]["state"], "done")

    def test_stats_the_planner_and_old_worktrees(self):
        got = self.py("import json\nfrom herdr_task import stats, store\nfrom herdr_task.planner import tasks\n"
                      "print(json.dumps([len(stats.read_rows()), len(tasks.rows_of(sys.argv[2])), store.task_in(sys.argv[3], 3)['title'],\n"
                      "  len(store.read_whole(sys.argv[3])['tasks'])]))", self.app, self.at)
        self.assertEqual(got.stdout.strip(), '[5, 5, "task 3", 5]', got.stderr)

    def test_one_back_from_the_archive_is_no_news(self):
        code = ("import json\nfrom herdr_task import automations, store\nseen = {}\n"
                "def look():\n    with store.Store(store.locate(sys.argv[2]), write=False) as s: return [(e, t['id']) for e, t in automations.events_in(s, seen)]\n"
                "look()\nwith store.Store(store.locate(sys.argv[2])) as s:\n    t = s.find('3'); t.pop('archived'); t.update(unarchived=store.now(), merged=True); s.dirty = True\n"
                "a = look()\nwith store.Store(store.locate(sys.argv[2])) as s: s.new('new one')\nprint(json.dumps([a, look()]))")
        got = self.py(code, self.app)
        self.assertEqual(got.stdout.strip(), '[[], [["added", 6]]]', got.stderr)

    def test_one_brought_back_while_a_reader_looks_is_seen(self):
        """The list read before it came back, the archive after: it is in neither as read."""
        for look in ("sorted(t['id'] for t in s.archived() + s.data['tasks'])", "[s.find('3')['id']]"):
            got = self.py("import json\nfrom herdr_task import store\nwith store.Store(store.locate(sys.argv[2]), write=False) as s:\n"
                          "    with store.Store(store.locate(sys.argv[2])) as o:\n        t = o.find('3'); t.pop('archived', None); t['unarchived'] = store.now(); o.dirty = True\n"
                          f"    print(json.dumps({look}))\n"
                          "with store.Store(store.locate(sys.argv[2])) as o: o.find('3')['archived'] = store.now(); o.dirty = True", self.app)
            self.assertIn(got.stdout.strip(), ("[1, 2, 3, 4, 5]", "[3]"), got.stderr)

    def test_its_branch_and_folder_stay_its_own(self):
        """#1108's two branches of one folder name, the first task archived with its worktree still there."""
        git = lambda *a: subprocess.run(["git", "-c", "user.name=T", "-c", "user.email=t@example.com", *a], check=True, capture_output=True, text=True, env=self.env).stdout
        git("init", "-q", "-b", "main", self.web)
        git("-C", self.web, "commit", "-q", "--allow-empty", "-m", "one")
        trees = os.path.join(self.tmp, "trees")
        first = os.path.join(trees, "web", "feature-a")
        git("-C", self.web, "worktree", "add", "-q", "-b", "feature/a", first)
        path = self.old_list(self.web, kind="repo", tasks=[task(1, mode="worktree", worktree=first, branch="feature/a"), task(2, "todo", False, mode="worktree")])
        self.ok("tick")
        code = ("import json\nfrom herdr_task import launch, store\nlaunch.settings_for = lambda s, space=None: {'tasks': {'worktree_root': sys.argv[3]}}\n"
                "launch.fresh_start = lambda main, base: base\nlaunch.branch_for = lambda s, t: 'feature-a'\n"
                "with store.Store(store.locate(sys.argv[2])) as s:\n    t = s.find('2')\n"
                "    print(json.dumps([launch.branch_taken(s, t, 'feature/a'), launch.folder_for(s, t)]))")
        for damage in (False, True):    # the archive damaged: its last copy still says whose they are
            with self.subTest(damage=damage):
                self.assertEqual(self.files(path), ([2], [1]))
                good = self.read(path + ".archive")
                if damage:
                    self.put(path + ".archive", "")
                got = self.py(code, self.web, trees)
                taken, folder = json.loads(got.stdout.strip().split("\n")[-1])
                self.assertIn("1 already uses it", taken)
                self.assertEqual(folder, first + "-2")
                self.assertEqual(git("-C", first, "rev-parse", "--abbrev-ref", "HEAD").strip(), "feature/a")
                git("-C", self.web, "worktree", "remove", "--force", folder)
                git("-C", self.web, "branch", "-D", "feature-a")
                with open(path + ".archive", "wb") as f:
                    f.write(good)
                d = self.data(path)
                d["tasks"][0] = task(2, "todo", False, mode="worktree")
                self.put(path, json.dumps(d))

    def test_an_answer_without_the_archived_ones_is_not_taken(self):
        """plan-tasks answered by an older herdr-task on a helper machine: unread, and ours goes there again."""
        from herdr_task import cli
        from herdr_task.planner import PlannerError, tasks
        mark = os.path.join(self.store, ".remote", "vm-demo")
        os.makedirs(os.path.dirname(mark))
        with mock.patch.object(cli, "STORE", self.store):
            for whole, kind, taken in ((False, "0123abc", False), (True, "0123abc", True), (False, "source", True)):
                with self.subTest(whole=whole, kind=kind):
                    self.put(mark, kind)
                    said = {"tasks": [{"ref": "APP-2"}], **({"archived": True} if whole else {})}
                    with mock.patch.object(tasks, "herdr_task", lambda *a, **k: said):
                        if taken:
                            self.assertEqual(tasks.rows("vm-demo", "/work/app"), said["tasks"])
                        else:
                            self.assertRaises(PlannerError, tasks.rows, "vm-demo", "/work/app")
                    self.assertEqual(os.path.exists(mark), taken)
        self.assertIs(json.loads(self.ok("plan-tasks", "--folder", self.app, "--json").stdout)["archived"], True)

    def test_an_agent_at_work_again_brings_its_task_back(self):
        slug = os.path.basename(self.at)[:-5]
        got = self.py("import json\nfrom herdr_task import archive\narchive.busy_task_keys = lambda: {sys.argv[2] + '#3', sys.argv[2] + '#99'}\n"
                      "r = {}; archive.archive_pass(r); print(json.dumps(r))", slug)
        self.assertEqual(json.loads(got.stdout), {"unarchived": ["APP-3"]}, got.stderr)
        self.assertEqual(self.files(self.at), ([2, 3, 4], [1, 5]))

    def test_done_tasks_go_there_after_a_week(self):
        d = self.data(self.at)
        d["tasks"][1]["done_at"] = NOW - 8 * DAY
        self.put(self.at, json.dumps(d))
        self.ok("tick")
        self.assertEqual(self.files(self.at), ([2], [1, 3, 4, 5]))

    def test_archived_while_the_lock_was_let_go(self):
        """Store.released(): what the caller holds goes on being the task, wherever it went meanwhile."""
        code = ("import subprocess\nfrom herdr_task import store\n"
                "with store.Store(store.locate(sys.argv[2])) as s:\n    t = s.find('4')\n    with s.released():\n"
                "        with store.Store(store.locate(sys.argv[2])) as o: o.find('4')['archived'] = store.now(); o.dirty = True\n"
                "    t['pushed'] = True\n")
        got = self.py(code, self.app)
        self.assertEqual(got.stderr, "")
        self.assertEqual(self.files(self.at), ([2], [1, 3, 4, 5]))
        self.assertTrue(self.data(self.at + ".archive")["tasks"][2]["pushed"])


class OlderVersion(Archive):
    """An older herdr-task reads and writes only the list's own file: what it does there is taken in."""

    def old_write(self, path, change):
        d = self.data(path)
        change(d)
        self.put(path, json.dumps(d, separators=(",", ":")) + "\n")

    def test_it_sees_one_list_with_the_live_tasks(self):
        path = self.old_list()
        self.ok("tick")
        names = [n for n in os.listdir(self.store) if n.endswith(".json") and not n.startswith(".")]     # its rule
        self.assertEqual(names, [os.path.basename(path)])
        self.assertEqual([n for n in os.listdir(os.path.join(self.store, ".copies")) if n.endswith(".json")], names)

    def test_what_it_adds_and_archives(self):
        path = self.old_list()
        self.ok("tick")

        def change(d):
            d["tasks"].append(task(d["next"], "todo", False))
            d["next"] += 1
            d["tasks"][1]["archived"] = NOW
        self.old_write(path, change)
        self.assertEqual(set(self.shown("--archived")), {1, 3, 4, 5})
        self.ok("tick")
        self.assertEqual(self.files(path), ([2, 6], [1, 3, 4, 5]))
        self.assertEqual(self.data(path)["next"], 7)

    def test_it_puts_back_a_copy_from_before(self):
        path = self.old_list()
        before = self.data(path)
        self.ok("tick")
        self.ok("done", "2", "--folder", self.app)
        self.ok("add", "six", "--folder", self.app, "--here")
        with_archived = [t["id"] for t in before["tasks"]]
        self.put(path, json.dumps(before))                                  # no "archive", every task in it again
        self.assertEqual(sorted([*self.shown(), *self.shown("--archived")]), with_archived)
        self.ok("tick")
        self.assertEqual(self.files(path), ([2, 4], [1, 3, 5]))

    def test_a_number_it_gave_out_twice_loses_neither_task(self):
        path = self.old_list(tasks=[task(1, "todo", False)])
        early = self.data(path)
        self.old_list(tasks=[task(1, "todo", False), task(2), task(3)])
        self.ok("tick")
        early["tasks"].append({**task(2, "running", False), "title": "the other two", "created_at": NOW, "created": NOW})
        early["next"] = 3
        self.put(path, json.dumps(early))
        self.ok("tick")
        self.assertEqual(self.files(path), ([1, 2], [3, 4]))
        self.assertEqual(self.data(path)["tasks"][1]["title"], "the other two")
        moved = self.data(path + ".archive")["tasks"][1]
        self.assertEqual((moved["title"], moved["was"]), ("task 2", 2))
        self.assertEqual(self.data(path)["next"], 5)


class Broken(Archive):
    def broken(self, damage):
        path = self.old_list()
        self.ok("tick")
        at = path + ".archive"
        good = self.read(at)
        damage(at)
        return path, at, good

    def test_said_never_written_over_and_brought_back(self):
        for name, damage in (("cut", lambda p: self.put(p, self.read(p).decode()[:-30])), ("empty", lambda p: self.put(p, "")), ("lost", os.remove)):
            with self.subTest(name):
                shutil.rmtree(self.store, True)
                path, at, good = self.broken(damage)
                slug = os.path.basename(path)[:-5]
                left = self.read(at) if os.path.exists(at) else None
                self.ok("add", "goes on", "--folder", self.app, "--here")   # the live ones work as before
                self.ok("done", "2", "--folder", self.app)
                d = self.data(path)
                d["tasks"][0].update(archived=NOW, done_at=NOW - 1, ended_at=NOW)   # one more to archive waits in the list
                self.put(path, json.dumps(d))
                tick = self.ok("tick", "--json")
                self.assertIn(f"restore-list {slug} --archive", tick.stdout)
                listed = self.ok("list", "--all", "--json")
                self.assertIn(f"restore-list {slug} --archive", listed.stderr)
                self.assertEqual({t["id"] for t in json.loads(listed.stdout)[0]["tasks"]}, {4, 6})
                self.assertIn("--archive", self.run_task("show", "APP-3").stderr)
                self.assertEqual(self.read(at) if os.path.exists(at) else None, left)
                self.assertIn("its archive", self.ok("restore-list").stdout)
                self.ok("restore-list", slug, "--archive")
                self.assertEqual(self.read(at), good)
                self.ok("tick")
                self.assertEqual(self.files(path), ([4, 6], [1, 2, 3, 5]))
                self.assertEqual(self.ok("list", "--all").stderr, "")

    def test_given_up(self):
        path, at, _ = self.broken(os.remove)
        slug = os.path.basename(path)[:-5]
        self.ok("restore-list", slug, "--archive", "--forget")
        self.assertNotIn("restore-list", self.ok("tick").stdout)
        self.assertEqual(self.shown("--archived"), {})
        self.ok("add", "six", "--folder", self.app, "--here")
        self.assertEqual(self.ids(path), [2, 4, 6])

    def test_the_list_lost_its_archive_there(self):
        path, at, _ = self.broken(lambda p: None)
        shutil.rmtree(os.path.join(self.store, ".copies"))
        os.remove(path)
        self.assertIn("restore-list", self.ok("tick").stdout)
        r = self.run_task("add", "new", "--folder", self.app, "--here")     # never a new list beside an old archive
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("restore-list", r.stderr)
        self.ok("restore-list", os.path.basename(path), "--forget")
        self.add(self.app, "fresh")
        self.assertEqual(self.files(path), ([1], None))
        self.assertTrue([n for n in os.listdir(self.store) if ".archive.forgotten-" in n])

    def test_a_list_put_back_gives_out_no_archived_number(self):
        path = self.old_list(tasks=[task(1, "todo", False)])
        self.ok("edit", "1", "--folder", self.app, "--title", "one")        # the only copy: before the others
        d = self.data(path)
        d["tasks"], d["next"] = [task(1, "todo", False), task(2), task(3)], 4
        self.put(path, json.dumps(d))
        self.put(path + ".archive", "")
        os.remove(path + ".archive")
        self.env["HERDR_TEST"] = "1"
        with open(self.copies(path)[0], "rb") as f:
            early = f.read()
        self.ok("tick")
        self.assertEqual(self.files(path), ([1], [2, 3]))
        for c in self.copies(path):
            os.remove(c)
        with open(os.path.join(self.store, ".copies", os.path.basename(path), "2026-01-01T00-00-00Z.json.gz"), "wb") as f:
            f.write(early)
        os.remove(path)
        self.ok("restore-list", os.path.basename(path))
        self.assertEqual(self.data(path)["next"], 4)
        self.assertEqual(set(self.shown("--archived")), {2, 3})
        self.ok("add", "four", "--folder", self.app, "--here")
        self.assertEqual(self.files(path), ([1, 4], [2, 3]))

    def everyone(self):
        """{task: "live" or "archived"}, each found once."""
        live, arch = self.shown(), self.shown("--archived")
        self.assertFalse(set(live) & set(arch))
        return {**dict.fromkeys(live, "live"), **dict.fromkeys(arch, "archived")}

    ALL = {1: "archived", 2: "live", 3: "archived", 4: "live", 5: "archived"}

    def test_the_newest_copies_together_hold_every_task(self):
        """Whatever changed files last: each file lost right after, and both, come back whole."""
        steps = {"archived": ("edit", "2"), "brought back": ("unarchive", "3"), "removed": ("rm", "3"), "queued one removed": ("rm", "2")}
        for name, step in steps.items():
            for lose in ((0,), (1,), (0, 1)):
                with self.subTest(name, lose=lose):
                    shutil.rmtree(self.store, True)
                    path, at, _ = self.broken(lambda p: None)
                    if name == "archived":
                        d = self.data(path)
                        d["tasks"][1].update(done_at=NOW - 8 * DAY)
                        self.put(path, json.dumps(d))
                        self.ok("tick")
                    else:
                        self.ok(*step, "--folder", self.app)
                    if name == "queued one removed":
                        self.age_copies(path)           # a change of the live ones alone is copied within the hour, as ever
                        self.ok("edit", "4", "--folder", self.app, "--title", "x")
                    want = self.everyone()
                    for i in lose:
                        self.put((path, at)[i], "")
                    for i in lose:
                        r = self.ok("restore-list", os.path.basename(path), *(["--archive"] if i else []))
                        self.assertNotIn("brought along", r.stdout)
                    self.ok("tick")
                    self.assertEqual(self.everyone(), want)
                    self.assertEqual(self.data(path)["next"], 6)

    def test_an_older_list_brings_along_one_brought_back_since(self):
        path, at, _ = self.broken(lambda p: None)
        first = os.path.basename(self.copies(path)[-1])[:-8]            # sorted: 2 and 4 in it
        self.ok("unarchive", "3", "--folder", self.app)
        self.ok("rm", "5", "--folder", self.app)
        for damage in (None, ""):
            with self.subTest(damage=damage):
                if damage is not None:
                    self.put(path, damage)
                r = self.ok("restore-list", os.path.basename(path), "--copy", first, "--replace")
                self.assertIn("brought along: 3.", r.stdout)            # not 5: it was removed
                self.ok("tick")
                self.assertEqual(self.everyone(), {1: "archived", 2: "live", 3: "archived", 4: "live"})
                self.ok("unarchive", "3", "--folder", self.app)

    def test_an_older_archive_brings_along_what_came_to_it_since(self):
        path, at, _ = self.broken(lambda p: None)
        first = os.path.basename(self.copies(at)[-1])[:-8]
        d = self.data(path)
        d["tasks"][1].update(done_at=NOW - 8 * DAY)
        self.put(path, json.dumps(d))
        self.ok("tick")                                                 # 4 goes there
        self.ok("rm", "2", "--folder", self.app)                        # a To do task in the list's copies, removed
        for damage in (None, ""):
            with self.subTest(damage=damage):
                if damage is not None:
                    self.put(at, damage)
                r = self.ok("restore-list", os.path.basename(path), "--archive", "--copy", first, "--replace")
                self.assertIn("brought along: 4.", r.stdout)            # never 2, which would start working
                self.ok("tick")
                self.assertEqual(self.everyone(), {1: "archived", 3: "archived", 4: "archived", 5: "archived"})

    def test_copies_of_the_archive(self):
        path, at, _ = self.broken(lambda p: None)
        self.assertEqual((len(self.copies(at)), len(self.copies(path))), (1, 2))    # the list's: before the move, and after
        self.ok("tick")
        self.ok("edit", "2", "--folder", self.app, "--title", "live")
        self.assertEqual((len(self.copies(at)), len(self.copies(path))), (1, 2))    # nothing changed files
        self.ok("unarchive", "3", "--folder", self.app)
        self.assertEqual((len(self.copies(at)), len(self.copies(path))), (2, 3))    # at once
        self.ok("edit", "1", "--folder", self.app, "--title", "put away")
        self.assertEqual((len(self.copies(at)), len(self.copies(path))), (2, 3))    # an edit there pushes no older copy out
        self.ok("rm", "1", "--folder", self.app)
        self.assertEqual((len(self.copies(at)), len(self.copies(path))), (3, 4))

    def test_many_copies_in_one_second_keep_the_newest(self):
        """Names that ran ahead of the clock: a later copy never takes the name of one dropped, to be dropped as the oldest."""
        path = self.old_list(tasks=[task(1)])
        r = self.py("import json, os; import herdr_task.copies as c; at = c.now(); c.now = lambda: at; p = sys.argv[2]\n"
                    "for i in range(30):\n"
                    "    d = json.load(open(p)); d['next'] = 100 + i; c.write_whole(p, json.dumps(d).encode())\n"
                    "    assert c.take(p, due=True) is None\n"
                    "    assert json.loads(c.read_copy(c.copies_of(p)[-1]))['next'] == 100 + i, i\n"
                    "print(len(c.copies_of(p)))", path)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "20"), r.stderr[-400:])

    def test_a_copy_that_fails_is_said_and_leaves_the_other_file_s(self):
        """Brought back, with no copy of the list to be had: the archive's newest copy still holds the task."""
        path, at, _ = self.broken(lambda p: None)
        before = self.copies(at)
        r = self.py("import errno, runpy; import herdr_task.copies as c; real = c.write_whole; no = c.copy_dir(sys.argv[2])\n"
                    "def full(path, *a):\n"
                    "    if os.path.dirname(path) == no: raise OSError(errno.ENOSPC, 'full')\n"
                    "    return real(path, *a)\n"
                    "import os; c.write_whole = full; sys.argv = [os.path.join(sys.argv[1], 'herdr-task'), *sys.argv[3:]]\n"
                    "runpy.run_path(sys.argv[0], run_name='__main__')", path, "unarchive", "3", "--folder", self.app)
        self.assertEqual(r.returncode, 0, r.stderr[-400:])
        self.assertIn("no copy of", r.stderr)
        self.assertEqual(self.copies(at), before)
        self.assertEqual(self.files(path)[0], [2, 3, 4])


class ThereAndBack(Archive):
    def test_one_file_again_and_its_own_again(self):
        path = self.old_list()
        before = self.data(path)
        self.ok("tick")
        self.ok("archive-files", "--one")
        after = self.data(path)
        self.assertFalse(os.path.exists(path + ".archive"))
        self.assertNotIn("archive", after)
        self.assertEqual(after["tasks"], before["tasks"])                   # each field, in the old order
        self.assertEqual(after["next"], before["next"])
        self.ok("tick")
        self.ok("edit", "3", "--folder", self.app, "--title", "still here")
        self.assertEqual(self.files(path), ([1, 2, 3, 4, 5], None))         # it stays that way
        self.assertEqual(set(self.shown("--archived")), {1, 3, 5})
        self.ok("unarchive", "3", "--folder", self.app)
        self.assertEqual(set(self.shown()), {2, 3, 4})
        self.ok("archive-files", "--own")
        self.assertEqual(self.files(path), ([2, 3, 4], [1, 5]))

    def test_a_damaged_archive_stops_only_its_list(self):
        path, web = self.old_list(), self.old_list(self.web, prefix="WEB")
        self.ok("tick")
        self.put(path + ".archive", "")
        r = self.run_task("archive-files", "--one")
        self.assertEqual(r.returncode, 1)
        self.assertIn("--archive", r.stderr)
        self.assertEqual(self.files(web), ([1, 2, 3, 4, 5], None))
        self.assertEqual(self.ids(path), [2, 4])

    def test_a_damaged_list_is_not_said_to_be_done(self):
        path, web = self.old_list(), self.old_list(self.web, prefix="WEB")
        self.ok("tick")
        self.put(path, "")
        r = self.run_task("archive-files", "--one")
        self.assertEqual(r.returncode, 1)
        self.assertIn("restore-list", r.stderr)
        self.assertEqual(self.files(web), ([1, 2, 3, 4, 5], None))


class MovedRepo(Archive):
    def test_its_archive_goes_along(self):
        git = lambda *a: subprocess.run(["git", "-c", "user.name=T", "-c", "user.email=t@example.com", *a], check=True, capture_output=True, env=self.env)
        git("init", "-q", self.app)
        git("-C", self.app, "commit", "-q", "--allow-empty", "-m", "one")
        path = self.old_list(kind="repo")
        self.ok("tick")
        moved = os.path.join(self.tmp, "renamed")
        os.rename(self.app, moved)
        self.assertEqual(self.path(moved), path)
        self.assertEqual(set(self.shown("--archived", folder=moved)), {1, 3, 5})
        self.ok("unarchive", "3", "--folder", moved)
        self.assertEqual(self.files(path), ([2, 3, 4], [1, 5]))
        self.assertEqual(self.data(path + ".archive")["folder"], moved)


class OtherReaders(Archive):
    def test_herdr_browser_finds_an_archived_tasks_folder(self):
        path = self.old_list()
        self.ok("tick")
        with open(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(BIN))), "bin", "herdr-browser")) as f:
            code = re.search(r"folder_py='\n(.*?)\n'", f.read(), re.S).group(1)
        r = subprocess.run([sys.executable, "-c", code, f"{os.path.basename(path)[:-5]}#3", self.store], env={**self.env, "HOME": "/nonexistent/x"},
                           capture_output=True, text=True)
        self.assertIn(self.app, r.stdout, r.stderr)


if __name__ == "__main__":
    unittest.main()
