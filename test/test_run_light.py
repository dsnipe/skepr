"""test/tools/run_light.py: which checks and tests a branch's changed files pick."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "tools"))
import run_light  # noqa: E402


class Picks(unittest.TestCase):
    def test_python_tests_of_the_changed_files(self):
        have = {"test/test_run_light.py", "test/test_foo_bar.py", "test/test_herdr_task.py"}
        files = ["test/test_run_light.py", "bin/foo-bar.py", "test/test_herdr_task.py", "docs/x.md", "test/test_gone.py"]
        self.assertEqual(run_light.python_tests(files, have.__contains__), ["test_foo_bar", "test_run_light"])

    def test_bun_tests_beside_the_changed_files(self):
        have = {"service/a.test.ts", "core/b.test.js", "web/src/c.test.ts"}
        files = ["service/a.ts", "core/b.js", "web/src/c.test.ts", "service/none.ts", "mods/x/a.js"]
        self.assertEqual(run_light.bun_tests(files, have.__contains__), ["core/b.test.js", "service/a.test.ts", "web/src/c.test.ts"])

    def test_the_fast_checks_always_run_and_no_suite(self):
        names = [n for n, _ in run_light.steps(["docs/x.md"], lambda p: False)]
        self.assertEqual(names, ["sync-shared --check", "node --check", "bun install", "web plugins", "tsc"])

    def test_bash_n_on_a_changed_shell_script(self):
        names = [n for n, _ in run_light.steps(["install.sh"], lambda p: True)]
        self.assertIn("bash -n install.sh", names)


class Scripts(unittest.TestCase):
    """The node --check step, run for real in a scratch tree."""

    def check(self, files):
        import shutil, subprocess, tempfile
        if not shutil.which("node"):
            self.skipTest("no node")
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root)
        for d in ("mods", "lib", "core"):
            os.mkdir(os.path.join(root, d))
        for name, text in files.items():
            with open(os.path.join(root, name), "w") as f:
                f.write(text)
        argv = dict(run_light.steps([], lambda p: False))["node --check"]
        return subprocess.run(argv, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True)

    def test_good_files_pass(self):
        self.assertEqual(self.check({"core/a.js": "export const a = 1;\n", "mods/b c.js": "1;\n"}).returncode, 0)

    def test_a_broken_file_fails_and_is_named(self):
        r = self.check({"core/a.js": "1;\n", "mods/broken one.js": "const = ;\n", "lib/c.js": "1;\n"})
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("mods/broken one.js", r.stdout)
        self.assertNotIn("lib/c.js", r.stdout)

    def test_it_runs_side_by_side(self):
        self.assertIn("xargs -0 -P 6", dict(run_light.steps([], lambda p: False))["node --check"][-1])


class Bun(unittest.TestCase):
    FILES = ["core/a.test.js", "core/b.test.js", "service/c.test.ts"]

    def run_bun(self, *runs, **kw):
        """run_bun over three test files; each of `runs` is one bun process: (exit code, output, the report's suites as
        {file: failed}, or None for no report)."""
        from unittest import mock
        import run_bun
        ran, said = [], []
        it = iter(runs)

        def bun(args, limit):
            ran.append((args, limit))
            code, out, suites = next(it)
            if " fail\n" not in out and "Ran " in out:   # bun's summary: one for each failed test and unimportable file
                out = " %d fail\n" % (sum((suites or {}).values()) + out.count("# Unhandled error")) + out
            report = next((a.split("=", 1)[1] for a in args if a.startswith("--reporter-outfile=")), None)
            if report and suites is not None:
                with open(report, "w") as f:
                    f.write("<testsuites>%s</testsuites>" % "".join(
                        '<testsuite file="%s"><testcase>%s</testcase></testsuite>' % (n, "<failure/>" if bad else "")
                        for n, bad in suites.items()))
            return code, out
        with mock.patch.object(run_bun, "run", bun), \
                mock.patch.object(run_bun, "test_files", lambda paths: self.FILES), \
                mock.patch.object(run_bun.os, "cpu_count", lambda: 8), \
                mock.patch.object(run_bun.os, "getloadavg", lambda: (kw.get("load", 1.0), 1.0, 1.0)), \
                mock.patch("builtins.print", lambda *a, **kw: said.append(" ".join(map(str, a)))):
            code = run_bun.main(["service", "core"])
        return code, ran, "\n".join(said)

    ALL = {"core/a.test.js": False, "core/b.test.js": False, "service/c.test.ts": False}
    ACROSS = "Ran 9 tests across 3 files. [1ms]\n"

    def test_a_passing_parallel_run_is_the_only_run(self):
        code, ran, said = self.run_bun((0, self.ACROSS, self.ALL))
        self.assertEqual((code, len(ran)), (0, 1))
        self.assertEqual(ran[0][0][0], "--parallel=4")
        self.assertIn("1-minute load 1.0 at the start, 1.0 at the end", said)

    def test_only_the_failed_files_run_again_each_alone(self):
        report = dict(self.ALL, **{"core/a.test.js": True, "service/c.test.ts": True})
        code, ran, said = self.run_bun((1, self.ACROSS, report), (0, "", None), (0, "", None))
        self.assertEqual(code, 0)
        self.assertEqual([a for a, _ in ran[1:]], [["./core/a.test.js"], ["./service/c.test.ts"]])
        self.assertIn("passed one at a time", said)

    def test_failing_both_ways_fails(self):
        code, ran, said = self.run_bun((1, self.ACROSS, dict(self.ALL, **{"core/a.test.js": True})), (1, "", None))
        self.assertEqual((code, len(ran)), (1, 2))
        self.assertIn("still failing: core/a.test.js", said)
        self.assertIn("failed one at a time too", said)

    def test_a_file_that_could_not_be_imported_runs_again(self):
        report = {"core/a.test.js": False, "service/c.test.ts": False}
        out = "core/b.test.js:\n\n# Unhandled error between tests\n---\nerror: no\n\n 1 error\n" + self.ACROSS
        code, ran, _ = self.run_bun((1, out, report), (1, "", None))
        self.assertEqual((code, [a for a, _ in ran[1:]]), (1, [["./core/b.test.js"]]))

    def test_everything_runs_again_when_the_failed_files_cannot_be_told(self):
        bad = dict(self.ALL, **{"core/a.test.js": True})
        for why, first in (
                ("no report", (1, self.ACROSS, None)),
                ("another number of files", (1, "Ran 9 tests across 4 files. [1ms]\n", bad)),
                ("no summary", (1, "", bad)),
                ("nothing failed, yet the exit says so", (1, self.ACROSS, self.ALL)),
                ("an error in a file the report has", (1, "core/b.test.js:\n\n# Unhandled error between tests\n\n 1 error\n" + self.ACROSS, bad)),
                ("an error under no file", (1, " 1 error\n" + self.ACROSS, bad)),
                ("a failure the report lacks", (1, " 2 fail\n" + self.ACROSS, bad))):
            with self.subTest(why):
                code, ran, said = self.run_bun(first, (0, "", None))
                self.assertEqual((code, [a for a, _ in ran[1:]]), (0, [["service", "core"]]))
                self.assertIn("running it all once more", said)

    def test_the_time_limit_grows_with_the_load_a_core(self):
        import run_bun
        self.assertEqual([run_bun.time_limit(load, 8) for load in (0, 8, 16, 40, 400)], [5000, 5000, 10000, 25000, 60000])
        code, ran, said = self.run_bun((0, self.ACROSS, self.ALL), load=24.0)
        self.assertEqual(ran[0][1], 15000)
        self.assertIn("15.0 s a test", said)

    def test_the_files_found_are_the_ones_bun_runs(self):
        import tempfile
        import run_bun
        with tempfile.TemporaryDirectory() as d:
            for f in ("core/a.test.js", "mods/x/core/b_test.ts", "service/c.spec.tsx", "service/d.ts", "node_modules/e.test.js", "web/f.test.mjs"):
                p = os.path.join(d, f)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                open(p, "w").close()
            self.assertEqual(run_bun.test_files(["service", "core"], d),
                             ["core/a.test.js", "mods/x/core/b_test.ts", "service/c.spec.tsx"])
            self.assertEqual(run_bun.test_files(["./core/a.test.js"], d), ["core/a.test.js"])

    def test_the_light_check_runs_its_bun_tests_through_it(self):
        argv = dict(run_light.steps(["core/a.test.js"], lambda p: True))["bun test (1 files)"]
        self.assertEqual(argv[1:], ["test/tools/run_bun.py", "./core/a.test.js"])


class Cache(unittest.TestCase):
    def test_the_python_tests_read_the_warm_cache(self):
        from unittest import mock
        ran = []
        with mock.patch.dict(os.environ, {"PYTHONDONTWRITEBYTECODE": ""}), \
                mock.patch.object(run_light, "changed_files", lambda base: ["test/test_run_light.py"]), \
                mock.patch.object(run_light, "steps",
                                  lambda files, exists: [("step", ["step"])]), \
                mock.patch.object(run_light.run_fork, "cache_dir", lambda root: "/some/pycache"), \
                mock.patch.object(run_light.run_fork, "warm_cache", lambda root, cache, py, say: ran.append(cache)), \
                mock.patch.object(run_light.subprocess, "run",
                                  lambda argv, **kw: ran.append(kw.get("env") or dict(os.environ)) or mock.Mock(returncode=0)), \
                mock.patch.object(sys, "argv", ["run_light.py"]), mock.patch("builtins.print"):
            self.assertEqual(run_light.main(), 0)
        self.assertEqual(ran[0]["PYTHONDONTWRITEBYTECODE"], "1")   # the checks before the tests write none
        self.assertIn("/some/pycache", ran[:-1])   # warmed before the tests
        self.assertEqual(ran[-1]["PYTHONPYCACHEPREFIX"], "/some/pycache")
        self.assertEqual(ran[-1]["PYTHONDONTWRITEBYTECODE"], "1")


class RunForkBase(unittest.TestCase):
    def test_the_merge_checks_base_wins_over_main(self):
        from unittest import mock
        import run_fork
        with mock.patch.dict(os.environ, {"HERDR_MERGE_BASE": "abc123"}):
            self.assertEqual(run_fork.default_base(), "abc123")
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(run_fork.default_base(), "main")


if __name__ == "__main__":
    unittest.main()
