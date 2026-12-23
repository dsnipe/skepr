"""herdr-task keeps its compiled bytecode in Shepherdr's cache folder, never in the mod folder (SF-134), and its
status line loads only what it uses."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)

import glob
import json
import os
import resource
import shutil
import signal
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
sys.path.insert(0, BIN)
from herdr_task import layout  # noqa: E402

ENVS = ({}, {"SHEPHERDR_HOME": "/s/all"}, {"XDG_CACHE_HOME": "/s/xdg"}, {"SHEPHERDR_HOME": "rel", "XDG_CACHE_HOME": "rel"},
        {"SHEPHERDR_HOME": "/s/all", "XDG_CACHE_HOME": "/s/xdg"})


def function(path, until):
    """A script's own bytecode_folder, without running the script."""
    with open(path, encoding="utf-8") as f:
        text = f.read()
    start = text.index("def bytecode_folder")
    scope = {"os": os, "sys": sys}
    exec(text[start:text.index(until, start)], scope)
    return scope["bytecode_folder"]


class Folder(unittest.TestCase):
    def test_it_is_the_cache_folder_of_the_layout_and_beside_hps(self):
        ours = function(os.path.join(BIN, "herdr-task"), "\n\n\n")
        hp = function(os.path.join(ROOT, "mods", "projects-sidebar", "bin", "hp"), "# before the first import")
        for env in ENVS:
            cache = layout.roots(home=os.path.expanduser("~"), env=env)["cache"]
            self.assertEqual(ours(env), os.path.join(cache, "bytecode", "herdr-task"), env)
            self.assertEqual(os.path.dirname(ours(env)), os.path.dirname(hp(env, [])), env)


class Run(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="shep-bytecode-"))
        self.addCleanup(self.clean)
        self.home = os.path.join(self.tmp, "home")
        os.makedirs(self.home)
        self.bin = self.copy("installed")
        self.cache = os.path.join(self.tmp, "cache", "shepherdr", "bytecode", "herdr-task")
        self.env = {"HOME": self.home, "PATH": "/usr/bin:/bin", "XDG_CACHE_HOME": os.path.join(self.tmp, "cache"),
                    "HERDR_TASK_STORE": os.path.join(self.tmp, "store"), "SHEPHERDR_NO_MIGRATE": "1"}

    def clean(self):
        for d, _, _ in os.walk(self.tmp):
            os.chmod(d, 0o755)
        shutil.rmtree(self.tmp, True)

    def copy(self, name):
        to = os.path.join(self.tmp, name)
        shutil.copytree(BIN, to, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        return to

    def run_it(self, *args, bin=None, env=None, **kw):
        r = subprocess.run([sys.executable, os.path.join(bin or self.bin, "herdr-task"), *(args or ["--version"])],
                           env={**self.env, **(env or {})}, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           universal_newlines=True, timeout=120, **kw)
        self.assertEqual((r.returncode, r.stderr), (0, ""), r.stdout)
        return r.stdout

    def pycs(self, top):
        return sorted(os.path.join(d, f) for d, _, files in os.walk(top) for f in files if ".pyc" in f)

    def assert_clean(self, bin=None):
        self.assertEqual([d for d, _, _ in os.walk(bin or self.bin) if d.endswith("__pycache__")], [])
        self.assertEqual(self.pycs(bin or self.bin), [])

    def version(self, bin, text):
        """Writes another VERSION of the same length into a copy, keeping the file's size and times as an installer may."""
        path = os.path.join(bin, "herdr_task", "base.py")
        was = os.stat(path)
        with open(path, encoding="utf-8") as f:
            src = f.read()
        head, tail = src.split('\nVERSION = "', 1)
        old, rest = tail.split('"', 1)
        self.assertLessEqual(len(text), len(old))
        with open(path, "w", encoding="utf-8") as f:
            f.write(head + '\nVERSION = "' + text.ljust(len(old), "x") + '"' + rest)
        os.utime(path, ns=(was.st_atime_ns, was.st_mtime_ns))
        self.assertEqual((os.stat(path).st_size, os.stat(path).st_mtime_ns), (was.st_size, was.st_mtime_ns))
        return text.ljust(len(old), "x")

    def test_a_run_keeps_its_bytecode_in_the_cache_folder_and_the_next_one_uses_it(self):
        self.run_it("--help")
        cached = self.pycs(self.cache)
        for name in ("cli.", "layout.", "commands."):
            self.assertTrue([p for p in cached if os.path.basename(p).startswith(name)], (name, self.cache, cached[:3]))
        # only herdr_task's own: the standard library keeps using its own caches, writable cache folder or not
        self.assertEqual([p for p in cached if os.sep + "herdr_task" not in p], [])
        self.assert_clean()
        stamps = {p: os.stat(p).st_mtime_ns for p in cached}
        self.run_it("--help")
        self.assertEqual({p: os.stat(p).st_mtime_ns for p in self.pycs(self.cache)}, stamps)

    def test_an_edit_of_the_same_size_and_time_runs(self):
        self.run_it()
        want = self.version(self.bin, "9")
        self.assertEqual(self.run_it().strip(), want)
        self.assertEqual(self.run_it().strip(), want)

    def test_a_file_replaced_by_one_of_the_same_size_and_time_runs(self):
        self.run_it()
        other = self.copy("other")
        want = self.version(other, "8")
        new, old = (os.path.join(b, "herdr_task", "base.py") for b in (other, self.bin))
        was = os.stat(old)
        os.utime(new, ns=(was.st_atime_ns, was.st_mtime_ns))
        os.replace(new, old)
        self.assertEqual(self.run_it().strip(), want)

    def test_the_installed_copy_and_a_branchs_copy_each_run_their_own(self):
        branch = self.copy("branch")
        mine, theirs = self.run_it().strip(), self.version(branch, "7")
        for _ in range(2):
            self.assertEqual(self.run_it(bin=branch).strip(), theirs)
            self.assertEqual(self.run_it().strip(), mine)
        self.assert_clean(branch)

    def test_the_scheduler_sees_that_edit(self):
        def signature():
            code = "from herdr_task.scheduler import script_hash; print(script_hash())"
            return subprocess.check_output([sys.executable, "-B", "-c", code], cwd=self.bin, env=self.env, timeout=120)
        before = signature()
        self.version(self.bin, "6")
        self.assertNotEqual(signature(), before)

    def test_a_cache_that_cannot_be_made_is_passed_over(self):
        with open(os.path.join(self.tmp, "cache"), "w") as f:
            f.write("a file where the folder would be")
        self.run_it("--help")
        self.run_it()
        self.assert_clean()

    def test_a_read_only_cache_is_passed_over_and_a_stale_entry_in_it_is_not_run(self):
        self.run_it()
        for d, _, _ in os.walk(self.cache):
            os.chmod(d, 0o555)
        want = self.version(self.bin, "5")
        self.assertEqual(self.run_it().strip(), want)
        self.assert_clean()

    def test_a_full_disk_is_passed_over(self):
        def no_writing():
            signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
            resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
        r = subprocess.run([sys.executable, os.path.join(self.bin, "herdr-task"), "--version"], env=self.env, preexec_fn=no_writing, restore_signals=False,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=120)
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        self.assertEqual(self.pycs(self.cache), [])  # no half-written file left behind

    def test_a_damaged_entry_is_compiled_again(self):
        want = self.run_it()
        for path in self.pycs(self.cache):
            with open(path, "r+b") as f:
                f.truncate(20)
        self.assertEqual(self.run_it(), want)
        self.assertTrue(all(os.path.getsize(p) > 20 for p in self.pycs(self.cache) if os.path.basename(p).startswith("base.")))

    def test_pythondontwritebytecode_is_honoured(self):
        self.run_it(env={"PYTHONDONTWRITEBYTECODE": "1"})
        self.assertEqual(self.pycs(self.cache), [])
        self.assert_clean()

    def imported(self, *args, stdin=""):
        def names(argv):
            r = subprocess.run([sys.executable, "-X", "importtime", *argv], env=self.env, input=stdin, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, universal_newlines=True, timeout=120)
            self.assertEqual(r.returncode, 0, r.stderr)
            return {line.rsplit("|", 1)[1].strip() for line in r.stderr.splitlines() if line.startswith("import time:")}
        return names([os.path.join(self.bin, "herdr-task"), *args]) - names(["-c", "pass"])

    def test_the_command_line_loads_no_network_libraries(self):
        """An eighth of a start went on urllib's chain (ssl, http) for two modules that rarely call out."""
        self.assertEqual(self.imported("--help") & {"urllib.request", "http.client", "ssl"}, set())

    def test_the_status_line_loads_only_what_it_uses(self):
        sent = json.dumps({"rate_limits": {"five_hour": {"used_percentage": 7, "resets_at": 4_000_000_000}}})
        self.env["SHEPHERDR_LIMITS_CACHE"] = os.path.join(self.tmp, "limits.json")
        got = self.imported("_statusline", stdin=sent)
        self.assertTrue(os.path.exists(self.env["SHEPHERDR_LIMITS_CACHE"]))
        self.assertEqual({n for n in got if n.startswith("herdr_task")},
                         {"herdr_task", "herdr_task.statusline", "herdr_task.machine"})
        self.assertEqual(got & {"argparse", "subprocess", "hashlib", "zipfile", "shutil"}, set())


if __name__ == "__main__":
    unittest.main()
