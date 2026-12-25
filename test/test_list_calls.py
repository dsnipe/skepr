"""SF-173: `herdr-task list --all` asks herdr-core once, reads the processes once and starts no git, and answers what
it answered when it asked for each task and agent on its own. An invented machine (list_world.py)."""
import home_guard  # noqa: F401
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

import list_world

BIN = os.path.join(list_world.ROOT, "mods", "tasks", "bin")


def settled(groups):
    """The answer without what two runs a moment apart may rightly differ in."""
    for g in groups:
        for t in g["tasks"]:
            t.pop("quiet_min", None)
    return groups


class ListCalls(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.world = list_world.World(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def names(self, started):
        return sorted(os.path.basename(a[0]) for a in started)

    def test_at_most_five_programs(self):
        self.world.list_all()      # the first run gives each repo its id (git config, once)
        _, started = self.world.list_all()
        self.assertLessEqual(len(started), 5, self.names(started))
        self.assertEqual([a[1] for a in started if a[0] == "hc"], ["connect"], self.names(started))
        self.assertNotIn("git", self.names(started))

    def test_the_same_answer_as_asking_one_by_one(self):
        self.world.list_all()
        once, _ = self.world.list_all()
        self.world.save(no_connect=True)      # an hc without `connect`: each task and agent asked on its own, as before
        each, started = self.world.list_all()
        self.assertIn("get", [a[1] for a in started if a[0] == "hc"])
        self.assertEqual(settled(once), settled(each))
        tasks = once[0]["tasks"]
        self.assertEqual([t["status"] for t in tasks[:3]], ["working", "needs", "ready"])
        self.assertEqual(len(tasks[0]["live"]), 1)
        self.assertEqual(len(tasks[0]["subagents"]), 1)
        self.assertIn("running (2 at once)", tasks[9]["reason"])      # the dead and the fish-run agent counted alike

    def test_no_git_for_a_plain_folder(self):
        self.tmp.cleanup()
        self.tmp = tempfile.TemporaryDirectory()
        world = list_world.World(self.tmp.name, repos=0, plain=3)
        out, started = world.list_all()
        self.assertEqual(len(out), 3)
        self.assertNotIn("git", [os.path.basename(a[0]) for a in started])


class Looks(unittest.TestCase):
    def test_two_threads_each_have_their_own_look(self):
        # hp status lists up to 8 folders at once (hp/status.py): one ending must not take another's look away
        sys.path.insert(0, BIN)
        import herdr_task.base as base
        inside, out, failed, seen = threading.Event(), threading.Event(), [], []

        def second():
            try:
                with base.one_look():
                    base.once("x", lambda: "second")
                    inside.set()
                    out.wait(5)
                    seen.append(base.once("x", lambda: "read again"))
            except Exception as e:      # said by the assert below
                failed.append(e)

        with base.one_look():
            base.once("x", lambda: "first")
            t = threading.Thread(target=second)
            t.start()
            inside.wait(5)
        self.assertFalse(base.looking())
        out.set()
        t.join(5)
        self.assertEqual((failed, seen), ([], ["second"]))


class Locate(unittest.TestCase):
    """locate() reads the plain cases from the files; its answer stays git's."""

    def setUp(self):
        sys.path.insert(0, BIN)
        import herdr_task.store as store
        self.store = store
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = os.path.realpath(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args], check=True,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def path(self, *parts):
        p = os.path.join(self.dir, *parts)
        os.makedirs(p, exist_ok=True)
        return p

    def test_the_same_as_git_everywhere(self):
        repo = self.path("shop")
        self.git("init", "-q", repo)
        self.git("-C", repo, "commit", "-q", "--allow-empty", "-m", "one")
        tree = os.path.join(self.dir, "shop-tree")
        self.git("-C", repo, "worktree", "add", "-q", tree)
        broken = self.path("core-bare")
        self.git("init", "-q", broken)
        self.git("-C", broken, "config", "core.bare", "true")
        bare = os.path.join(self.dir, "bare.git")
        self.git("init", "-q", "--bare", bare)
        empty = self.path("empty-git", ".git")
        cases = [repo, self.path("shop", "src"), tree, broken, bare, os.path.join(repo, ".git"), self.path("notes"),
                 os.path.dirname(empty)]
        for case in cases:
            with self.subTest(case=os.path.relpath(case, self.dir)):
                fast = self.store.locate(case)
                with mock.patch.object(self.store, "from_files", lambda p: None):
                    self.assertEqual(fast, self.store.locate(case))

    def test_a_repo_and_a_plain_folder_start_no_git(self):
        repo = self.path("shop")
        self.git("init", "-q", repo)
        plain = self.path("notes")
        with mock.patch.object(self.store, "git", side_effect=AssertionError("git started")):
            self.assertEqual(self.store.locate(repo)["kind"], "repo")
            self.assertEqual(self.store.locate(plain)["kind"], "folder")


if __name__ == "__main__":
    unittest.main()
