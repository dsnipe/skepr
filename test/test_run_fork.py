"""test/tools/run_fork.py on a tiny fake suite in a temporary git repo: its lanes, the result cache, new against
known failures, the refusal of a second suite, --bg and --wait."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import glob
import importlib.util
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import unittest.mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "test", "tools", "run_fork.py")
spec = importlib.util.spec_from_file_location("run_fork", SCRIPT)
run_fork = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run_fork)

HEAD = "import os, time, unittest\nMARKS = os.environ['FAKE_MARKS']\n"
# a mark per test, so the test of the serial lane can see that the parallel ones ended before it
PARALLEL = HEAD + """
class A(unittest.TestCase):
    def test_one(self):
        time.sleep(0.5)
        open(os.path.join(MARKS, "one"), "w").close()

    def test_base_fails(self):
        self.fail("on the base too")
"""
SERIAL = HEAD + """
class Detach(unittest.TestCase):
    def test_handoff(self):   # this name is in SERIAL
        self.assertTrue(os.path.exists(os.path.join(MARKS, "one")))
"""


class Plan(unittest.TestCase):
    def test_jobs(self):
        self.assertEqual(run_fork.default_jobs(8), 4)
        self.assertEqual(run_fork.default_jobs(3), 2)
        self.assertEqual(run_fork.default_jobs(1), 1)

    def test_lanes(self):
        ids = ["test_install.Install.test_a", "test_install.Install.test_b", "test_a.A.test_x", "test_a.A.test_y",
               "test_restart.Detach.test_handoff", "test_restart.Detach.test_other"]
        par, serial = run_fork.plan(ids, {"test_a.A.test_x": 9.0})
        self.assertEqual([u for u, _ in par], ["test_a.A", "test_install.Install.test_a", "test_install.Install.test_b",
                                               "test_restart.Detach"])
        self.assertEqual(serial, [("test_restart.Detach.test_handoff", ["test_restart.Detach.test_handoff"])])

    def test_other_suites_in_ps(self):
        ps = "\n".join([
            "100 1 /bin/zsh -c python3 -m unittest x",                      # a shell that only names it
            "101 100 /usr/bin/python3 test/tools/run_fork.py",              # me
            "102 101 /x/Python -m unittest test_a",                         # my child
            "200 1 /x/Python -m unittest test_herdr_task",                  # another run
            "201 1 /usr/bin/python3 test/projects/tools/run_parallel.py",   # another
            "300 1 claude --model x run python3 -m unittest",               # an agent's prompt
        ])
        self.assertEqual([p for p, _ in run_fork.other_suites(ps, 101)], [200, 201])

    def test_only_this_repos_runs_block(self):
        """SF-86: another project's unittest run is not waited for; one in any worktree of this repo is."""
        ps = "\n".join([
            "200 1 /x/Python -m unittest discover -s tests",            # another project (cwd elsewhere)
            "201 1 /x/Python -m unittest test_install",                 # this repo, a worktree (cwd)
            "202 1 /usr/bin/python3 /other/proj/run_parallel.py",       # another project (path)
            "203 1 /usr/bin/python3 /repo/wt/test/tools/run_parallel.py",   # this repo (path)
            "204 1 /x/Python -m unittest x",                            # cwd unknown
        ])
        cwds = {200: "/other/proj", 201: "/repo/wt/test", 202: "/other/proj", 203: "/", 204: None}
        got = run_fork.other_suites(ps, 101, ["/repo", "/repo/wt"], cwds.get)
        self.assertEqual([p for p, _ in got], [201, 203])
        self.assertEqual([p for p, _ in run_fork.other_suites(ps, 101, ["/nowhere"], cwds.get)], [])

    def test_high_load_starts_with_fewer_workers(self):
        self.assertEqual(run_fork.default_jobs(8, 10.0), 4)
        self.assertEqual(run_fork.default_jobs(8, 61.0), 2)
        self.assertEqual(run_fork.default_jobs(2, 99.0), 1)

    def test_the_tests_are_told_where_the_callers_bun_is(self):
        """SF-149: a test's short PATH has no ~/.bun/bin, and a test that needs bun would skip."""
        with unittest.mock.patch.dict(os.environ, {"SKEPR_BUN": ""}), \
                unittest.mock.patch.object(run_fork.shutil, "which", lambda name: "/somewhere/" + name):
            self.assertEqual(run_fork.child_env("r", "h", "c")["SKEPR_BUN"], "/somewhere/bun")

    def test_the_slow_classes_run_one_test_at_a_time(self):
        for cls in ("test_planner.Link", "test_planner.Board", "test_install.Install"):
            self.assertEqual(run_fork.unit_of(cls + ".test_a"), cls + ".test_a")


class Shards(unittest.TestCase):
    def test_the_parts_cover_every_test_once(self):
        ids = ["test_b.B.y", "test_a.A.x", "test_a.A.z", "test_c.C.w", "test_a.A.y"]
        parts = [run_fork.shard_of(ids, (k, 3)) for k in (1, 2, 3)]
        self.assertEqual(sorted(t for p in parts for t in p), sorted(ids))


class Runner(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.repo = os.path.join(self.tmp, "repo")
        marks = os.path.join(self.tmp, "marks")
        os.makedirs(os.path.join(self.repo, "test"))
        os.makedirs(marks)
        self.env = dict(os.environ, FAKE_MARKS=marks)
        self.env.pop("HERDR_MERGE_BASE", None)   # the merge check's base, which the throwaway repo does not have
        self.env["RUN_FORK_STDLIB"] = "0"   # else every throwaway repo compiles the standard library
        self.git("init", "-q", "-b", "main")
        self.put("test/test_a.py", PARALLEL)
        self.put("test/test_restart.py", SERIAL)
        self.put(".gitignore", "__pycache__/\n")
        self.commit("base")

    def test_the_merge_checks_base_never_reaches_the_tests_runner(self):
        """The merge check sets HERDR_MERGE_BASE to a commit the throwaway repo does not have."""
        with unittest.mock.patch.dict(os.environ, {"HERDR_MERGE_BASE": "0" * 40}):
            other = Runner("test_both_lanes_run_and_the_result_is_kept")
            other.setUp()
            self.addCleanup(other.doCleanups)
        self.assertFalse("HERDR_MERGE_BASE" in other.env)   # not assertNotIn: it would print the whole environment

    def git(self, *args):
        return subprocess.run(["git", "-C", self.repo] + list(args), check=True, capture_output=True, text=True,
                              env=self.env).stdout.strip()

    def put(self, path, text):
        with open(os.path.join(self.repo, path), "w") as f:
            f.write(text)

    def commit(self, msg):
        self.git("add", "-A")
        self.git("commit", "-q", "--no-gpg-sign", "-m", msg)

    def run_fork(self, *args):
        p = subprocess.run([sys.executable, SCRIPT, "--root", self.repo, "--force", "-j", "2", *args], env=self.env,
                           capture_output=True, text=True, timeout=120)
        return p.returncode, p.stdout + p.stderr

    def kept(self):
        return sorted(glob.glob(os.path.join(self.repo, ".git", "herdr-checks", "[0-9a-f]*.json")))

    def branch(self):
        self.git("checkout", "-q", "-b", "task")
        self.put("test/test_b.py", "import unittest\nclass B(unittest.TestCase):\n    def test_new(self):\n        self.fail()\n")
        self.commit("work")

    def test_both_lanes_run_and_the_result_is_kept(self):
        code, out = self.run_fork("--times")
        self.assertEqual(code, 0, out)   # on main, the base is this very tree: nothing is new
        self.assertIn("this tree is the base itself: nothing was compared", out)
        self.assertIn("ran 3 tests (discovery finds 3), 0 skipped", out)
        self.assertIn("0 new failures, 1 known", out)
        self.assertIn("slowest tests", out)
        self.assertEqual(len(self.kept()), 1)
        with open(self.kept()[0]) as f:
            self.assertIn("test_a.A.test_base_fails", f.read())
        code, out = self.run_fork()
        self.assertEqual(code, 0, out)
        self.assertIn("cached", out)
        self.assertNotIn("running, log at", out)
        code, out = self.run_fork("--again")
        self.assertIn("running, log at", out)
        self.assertNotIn("cached", out)

    def cache(self):
        return os.path.join(self.repo, ".git", "herdr-checks", "pycache")

    def test_units_read_a_warm_cache_and_nothing_is_written_in_the_tree(self):
        self.put("test/test_c.py", "import importlib.util, os, subprocess, sys, unittest\n"
                 "class C(unittest.TestCase):\n    def test_cache(self):\n"
                 f"        want = {self.cache()!r}\n"
                 "        self.assertEqual(os.path.realpath(sys.pycache_prefix), os.path.realpath(want))\n"
                 "        self.assertTrue(os.path.isfile(importlib.util.cache_from_source(__file__)))\n"   # precompiled
                 "        child = subprocess.run([sys.executable, '-c', 'import sys; print(sys.pycache_prefix)'],\n"
                 "                               capture_output=True, text=True).stdout.strip()\n"
                 "        self.assertEqual(child, sys.pycache_prefix)\n")
        self.commit("cache")
        code, out = self.run_fork()
        self.assertEqual(code, 0, out)
        self.assertNotIn("not warm", out)
        self.assertIn("0 new failures, 1 known", out)
        self.assertEqual([d for d, subs, _ in os.walk(self.repo) if "__pycache__" in subs], [])

    def test_the_warm_up_compiles_herdr_task_and_asks_for_the_standard_library(self):
        folder = os.path.join(self.repo, "mods", "tasks", "bin", "herdr_task")
        os.makedirs(folder)
        source = os.path.join(folder, "base.py")
        with open(source, "w") as f:
            f.write("x = 1\n")
        said = []
        with unittest.mock.patch.dict(os.environ, {"RUN_FORK_STDLIB": "0"}):
            run_fork.warm_cache(self.repo, self.cache(), sys.executable, said.append)
        self.assertEqual(said, [])
        self.assertTrue(glob.glob(self.cache() + os.path.realpath(folder) + "/base.*.pyc")
                        or glob.glob(self.cache() + folder + "/base.*.pyc"))
        with unittest.mock.patch.dict(os.environ, {}), \
                unittest.mock.patch.object(run_fork.subprocess, "run") as run:
            os.environ.pop("RUN_FORK_STDLIB", None)
            run.return_value.returncode = 0
            run_fork.warm_cache(self.repo, self.cache(), sys.executable, said.append)
        self.assertEqual(run.call_args[0][0][3], "1")   # the standard library too

    def test_cache_entries_of_folders_that_are_gone_are_dropped(self):
        here, gone = os.path.join(self.tmp, "here"), os.path.join(self.tmp, "gone", "worktree")
        os.makedirs(here)
        for folder in (here, gone):
            os.makedirs(self.cache() + folder)
            open(os.path.join(self.cache() + folder, "x.cpython-39.pyc"), "w").close()
        self.branch()   # its run has a base run on a copy, whose entries go with the copy
        code, out = self.run_fork()
        self.assertEqual(code, 1, out)
        self.assertTrue(os.path.isfile(os.path.join(self.cache() + here, "x.cpython-39.pyc")))
        self.assertFalse(os.path.exists(self.cache() + os.path.dirname(gone)))
        self.assertEqual(glob.glob(self.cache() + "/**/run-fork-base-*", recursive=True), [])

    def test_a_dirty_tree_is_not_kept(self):
        self.put("test/test_c.py", "import no_such_module\n")   # not committed: not part of HEAD's tree
        code, out = self.run_fork()
        self.assertIn("1 new failures: import test_c, 1 known", out)
        tree = self.git("rev-parse", "HEAD^{tree}")
        # only the base is kept (HEAD's clean tree, run on a git archive), with none of the uncommitted work
        self.assertEqual([os.path.basename(p) for p in self.kept()], [tree + ".json"], out)
        with open(self.kept()[0]) as f:
            self.assertNotIn("test_c", f.read())
        code, out = self.run_fork()
        self.assertIn("running, log at", out)
        self.assertNotIn("cached", out)

    def test_new_against_known_with_the_base_run_once(self):
        self.branch()
        code, out = self.run_fork()
        self.assertEqual(code, 1, out)
        self.assertIn("ran 4 tests", out)
        self.assertIn("1 new failures: test_b.B.test_new, 1 known", out)
        self.assertEqual(len(self.kept()), 2, "this tree's result and the base's")
        code, out = self.run_fork()
        self.assertIn("cached", out)
        self.assertEqual(code, 1, out)

    def test_known_failures_from_a_list_run_no_base(self):
        self.branch()
        listed = os.path.join(self.tmp, "known.txt")
        with open(listed, "w") as f:
            f.write("# why\ntest_a.A.test_base_fails  # on main\ntest_a.A.test_one\n")
        code, out = self.run_fork("--known", listed)
        self.assertEqual(code, 1, out)
        self.assertIn("1 new failures: test_b.B.test_new, 1 known", out)
        self.assertIn("listed as known but did not fail here: test_a.A.test_one", out)
        self.assertEqual(len(self.kept()), 1, "the base was not run")
        self.assertIn("no tracebacks in a kept result", self.run_fork("--known", listed)[1])
        with open(listed, "a") as f:
            f.write("test_b.B.test_new\n")
        code, out = self.run_fork("--known", listed)   # the kept result, judged by the list
        self.assertEqual(code, 0, out)
        self.assertEqual(self.run_fork("--known", listed + ".none")[0], 1)

    def test_with_a_list_a_new_failure_says_why(self):
        # CI's log file is lost with the runner: what failed has to say why in the job's own output
        self.put("test/test_b.py", "import unittest\nclass B(unittest.TestCase):\n"
                 "    def test_long(self):\n        self.fail('start-mark ' + 'x\\n' * 5000 + '::error::##[error]end-mark')\n"
                 "    def test_sub(self):\n        for n in (1, 2):\n            with self.subTest(n=n):\n                self.fail('sub-%d-mark' % n)\n")
        self.put("test/test_c.py", "import no_such_module_mark\n")
        self.put("test/test_d.py", "import os, unittest\nclass D(unittest.TestCase):\n    def test_dies(self):\n"
                 "        print('last-words-mark', flush=True)\n        os._exit(3)\n")
        self.commit("work")
        listed = os.path.join(self.tmp, "known.txt")
        with open(listed, "w") as f:
            f.write("test_a.A.test_base_fails\n")
        code, out = self.run_fork("--known", listed)
        self.assertEqual(code, 1, out)
        for mark in ("start-mark", "end-mark", "sub-1-mark", "sub-2-mark", "no_such_module_mark", "last-words-mark", "exit 3 with no result"):
            self.assertIn(mark, out)
        self.assertNotIn("##[", out)
        self.assertNotRegex(out, r"(?m)^\s*::")   # nothing a test says is read by GitHub as a command
        self.assertIn("characters cut", out)
        self.assertLess(len(out), 12000)
        self.assertNotIn("in test_base_fails", out, "a known failure's traceback is not printed")

    def test_the_tracebacks_have_a_total_limit(self):
        why = {"t.T.test_%03d" % n: "Traceback %d\n%s" % (n, "y" * 3000) for n in range(200)}
        text = run_fork.tracebacks(why, sorted(why))
        self.assertLess(len(text), run_fork.WHY_ALL + 5000)
        self.assertRegex(text, r"\d+ more not shown")

    def test_each_shard_runs_its_part_and_is_not_kept(self):
        listed = os.path.join(self.tmp, "known.txt")
        with open(listed, "w") as f:
            f.write("test_a.A.test_base_fails\n")
        total = 0
        for k in ("2/2", "1/2"):   # 2/2 holds the test whose mark the serial one in 1/2 looks for
            code, out = self.run_fork("--known", listed, "--shard", k)
            self.assertEqual(code, 0, out)
            total += int(re.search(r"ran (\d+) tests", out).group(1))
            # the other shard's listed test is not reported as one that passed
            self.assertNotIn("did not fail here", out)
        self.assertEqual(total, 3)
        self.assertEqual(self.kept(), [], "a part of the suite is not a result for the tree")

    def test_a_shard_needs_a_list_and_a_valid_number(self):
        for args in (["--shard", "1/2"], ["--shard", "3/2", "--known", os.devnull], ["--shard", "x", "--known", os.devnull]):
            self.assertEqual(self.run_fork(*args)[0], 2, args)

    def test_a_file_that_does_not_import_is_a_failure(self):
        self.git("checkout", "-q", "-b", "task")
        self.put("test/test_c.py", "import no_such_module\n")
        self.commit("work")
        code, out = self.run_fork()
        self.assertEqual(code, 1, out)
        self.assertIn("1 new failures: import test_c, 1 known", out)

    def test_a_class_that_skips_or_fails_in_its_set_up_does_not_break_the_run(self):
        self.put("test/test_c.py", "import unittest\nclass S(unittest.TestCase):\n    @classmethod\n    def setUpClass(cls):\n"
                 "        raise unittest.SkipTest('no node')\n    def test_x(self): pass\n    def test_y(self): pass\n"
                 "class E(unittest.TestCase):\n    @classmethod\n    def setUpClass(cls):\n        raise OSError('boom')\n"
                 "    def test_z(self): pass\n")
        self.commit("skips")
        code, out = self.run_fork()
        self.assertEqual(code, 0, out)   # main is this tree: the set-up's error is the base's too
        self.assertNotIn("the run broke", out)
        self.assertIn("ran 6 tests (discovery finds 6), 1 skipped", out)
        self.assertEqual(len(self.kept()), 1, out)

    def test_a_base_that_gave_no_result_hides_nothing(self):
        r = {"ran": 2, "selected": 2, "failed": ["test_a.A.x", "test_a.A.y"], "seconds": 1, "jobs": 1}
        text, code = run_fork.summary(r, ["test_a.A.x", "test_a.A.y"], None, None, unread=["test_a.A.y"])
        self.assertEqual(code, 1, text)
        self.assertIn("1 new failures: test_a.A.y, 1 known", text)
        self.assertIn("could not be compared", text)

    def test_a_unit_that_times_out_is_unread(self):
        self.put("test/test_c.py", "import time, unittest\nclass H(unittest.TestCase):\n    def test_hang(self):\n        time.sleep(600)\n")
        self.commit("hang")
        # far above what a healthy unit takes, loaded or not
        with unittest.mock.patch.object(run_fork, "UNIT_TIMEOUT", 10), \
                unittest.mock.patch.dict(os.environ, self.env):
            r = run_fork.run_suite(self.repo, 2, lambda line: None)
        self.assertIn("test_c.H.test_hang", r["failed"])
        self.assertEqual(r["unread"], ["test_c.H.test_hang"])
        self.assertTrue(r["crashed"])

    def test_check_never_counts_what_the_base_gave_no_result_for_as_known(self):
        self.branch()
        gone = {"ran": 0, "selected": 4, "failed": ["test_a.A.test_base_fails", "test_b.B.test_new"], "crashed": True,
                "unread": ["test_b.B.test_new"], "times": {}}
        log = os.path.join(self.tmp, "check.log")
        with unittest.mock.patch.object(run_fork, "run_base", lambda *a: gone), \
                unittest.mock.patch.dict(os.environ, self.env):
            text, code = run_fork.check(self.repo, 2, "main", False, log)
        self.assertEqual(code, 1, text)
        self.assertIn("1 new failures: test_b.B.test_new, 1 known", text)
        self.assertIn("could not be compared", text)

    def test_after_a_refused_start_wait_does_not_answer_with_an_old_result(self):
        code, out = self.run_fork()
        self.assertIn("0 new failures", out)
        held = run_fork.lock(os.path.join(self.repo, ".git", "herdr-checks", "suite.lock"))
        self.addCleanup(held.close)
        p = subprocess.run([sys.executable, SCRIPT, "--root", self.repo, "--again"], env=self.env, capture_output=True,
                           text=True, timeout=60)
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        code, out = self.run_fork("--wait")
        self.assertEqual(code, 2, out)
        self.assertIn("not started", out)

    def test_a_second_suite_is_refused(self):
        os.makedirs(os.path.join(self.repo, ".git", "herdr-checks"))
        held = run_fork.lock(os.path.join(self.repo, ".git", "herdr-checks", "suite.lock"))
        self.addCleanup(held.close)
        p = subprocess.run([sys.executable, SCRIPT, "--root", self.repo], env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        self.assertIn("not started: a run_fork run of this repo is going on", p.stdout)

    def test_bg_returns_at_once_and_wait_gets_the_result(self):
        self.branch()
        gate = os.path.join(self.tmp, "gate")
        self.put("test/test_d.py", "import os, time, unittest\nclass D(unittest.TestCase):\n    def test_slow(self):\n"
                 f"        while not os.path.exists({gate!r}):\n            time.sleep(0.05)\n")
        self.commit("slow")
        t = time.monotonic()
        code, out = self.run_fork("--bg")
        self.assertEqual(code, 0, out)
        self.assertIn("running, log at", out)
        self.assertLess(time.monotonic() - t, 30)
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            self.assertEqual(run_fork.wait(self.repo, False, limit=0.5), 3)
        self.assertIn("still running", said.getvalue())
        # the run holds the repo's lock as long as it goes: without --force nothing else starts
        p = subprocess.run([sys.executable, SCRIPT, "--root", self.repo, "--again"], env=self.env, capture_output=True,
                           text=True, timeout=60)
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        open(gate, "w").close()
        code, out = self.run_fork("--wait")
        self.assertEqual(code, 1, out)
        self.assertIn("1 new failures: test_b.B.test_new, 1 known", out)


if __name__ == "__main__":
    unittest.main()
