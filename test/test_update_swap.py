"""SF-174: an update never mixes old and new code in a running command. herdr-task and hp read their packages at their
start; the installer swaps a code folder in whole."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
HP = os.path.join(ROOT, "mods", "projects-sidebar")

# What the entry runs once its package is held: an update swaps the whole mods in, then the command imports on.
SWAP = """
import os, shutil, sys
def swap(folder, new):
    os.rename(folder, folder + ".old"); os.rename(new, folder); shutil.rmtree(folder + ".old")
"""


def held_block(path):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    return text[text.index("# ---- held code"):text.index("# ---- end of held code")]


class Held(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="shep-swap-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.home = os.path.join(self.tmp, "home")
        os.makedirs(self.home)
        self.env = {"HOME": self.home, "PATH": "/usr/bin:/bin", "XDG_CACHE_HOME": os.path.join(self.tmp, "cache"),
                    "HERDR_TASK_STORE": os.path.join(self.tmp, "store"), "SKEPR_NO_MIGRATE": "1"}

    def package(self, name, version, extra=()):
        """A package folder whose late module says its version."""
        top = os.path.join(self.tmp, name, "pkg")
        os.makedirs(os.path.join(top, "sub"))
        for rel, text in (("__init__.py", ""), ("early.py", f"V = {version!r}\n"), ("late.py", f"V = {version!r}\n"),
                          ("sub/__init__.py", ""), ("sub/deep.py", f"V = {version!r}\n"), *extra):
            with open(os.path.join(top, rel), "w") as f:
                f.write(text)
        return os.path.dirname(top)

    def run_held(self, code, *args):
        block = held_block(os.path.join(BIN, "herdr-task"))
        r = subprocess.run([sys.executable, "-c", "import os, sys\n" + block + SWAP + code, *args], env=self.env,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.split()

    def test_the_two_entries_hold_alike(self):
        self.assertEqual(held_block(os.path.join(BIN, "herdr-task")), held_block(os.path.join(HP, "bin", "hp")))

    def test_a_module_imported_after_an_update_is_the_old_one(self):
        old, new = self.package("installed", "old"), self.package("next", "new", [("added.py", "V = 1\n")])
        os.remove(os.path.join(new, "pkg", "late.py"))   # the new version no longer has it
        got = self.run_held("""
root, new = sys.argv[1:]
use_held(hold(os.path.join(root, "pkg")), {"pkg": root})
import pkg.early
swap(os.path.join(root, "pkg"), os.path.join(new, "pkg"))
import pkg.late, pkg.sub.deep, traceback
print(pkg.early.V, pkg.late.V, pkg.sub.deep.V)
try:
    import pkg.added
except ImportError:
    print("added:not-of-this-version")
""", old, new)
        self.assertEqual(got, ["old", "old", "old", "added:not-of-this-version"])

    def test_without_holding_the_same_import_mixes(self):
        old, new = self.package("installed", "old"), self.package("next", "new")
        got = self.run_held("""
root, new = sys.argv[1:]
sys.path.insert(0, root); sys.dont_write_bytecode = True
import pkg.early
swap(os.path.join(root, "pkg"), os.path.join(new, "pkg"))
import pkg.late
print(pkg.early.V, pkg.late.V)
""", old, new)
        self.assertEqual(got, ["old", "new"])

    def copy_mods(self, name):
        to = os.path.join(self.tmp, name, "mods")
        skip = shutil.ignore_patterns("__pycache__", "*.pyc")
        shutil.copytree(BIN, os.path.join(to, "tasks", "bin"), ignore=skip)
        for d in ("bin", "lib"):
            shutil.copytree(os.path.join(HP, d), os.path.join(to, "projects-sidebar", d), ignore=skip)
        return to

    def test_herdr_task_bundles_the_version_it_runs_and_the_scheduler_sees_the_new_one(self):
        mods = self.copy_mods("installed")
        code = """
import io, os, runpy, sys, zipfile
entry = sys.argv[1]
sys.argv = ["herdr-task", "--version"]
try:
    runpy.run_path(entry, run_name="__main__")
except SystemExit:
    pass
from herdr_task import base, scheduler
before = scheduler.script_hash()
path = os.path.join(os.path.dirname(entry), "herdr_task", "restore.py")
with open(path, "a") as f:
    f.write("# the next version\\n")
z = zipfile.ZipFile(io.BytesIO(base.bundle()))
print(scheduler.script_hash() == before, scheduler.script_hash(disk=True) != before,
      b"the next version" in z.read("herdr_task/restore.py"))
from herdr_task import restore
print(hasattr(restore, "__file__"), "the next version" not in restore.__loader__.get_source(restore.__name__))
"""
        r = subprocess.run([sys.executable, "-B", "-c", code, os.path.join(mods, "tasks", "bin", "herdr-task")], env=self.env,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split()[-5:], ["True", "True", "False", "True", "True"])

    def test_hp_holds_its_own_package_and_herdr_tasks(self):
        mods = self.copy_mods("installed")
        code = """
import os, runpy, shutil, sys
mods = sys.argv[1]
runpy.run_path(os.path.join(mods, "projects-sidebar", "bin", "hp"), run_name="hp_entry")
shutil.rmtree(os.path.join(mods, "tasks", "bin", "herdr_task"))
shutil.rmtree(os.path.join(mods, "projects-sidebar", "lib", "hp"))
from hp.adapter import import_directory
import hp.doctorlive
print(import_directory().__name__, hp.doctorlive.__name__)
"""
        r = subprocess.run([sys.executable, "-B", "-c", code, mods], env=self.env, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, universal_newlines=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["herdr_task.directory", "hp.doctorlive"])


class Installer(unittest.TestCase):
    def test_the_service_folders_package_is_swapped_in_whole(self):
        sk = SourceFileLoader("skepr_swap", os.path.join(ROOT, "bin", "skepr")).load_module()
        tmp = os.path.realpath(tempfile.mkdtemp(prefix="shep-swap-code-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        r, staged = sk.Run(tmp, False), []
        for name in ("a.py", "b.py", "herdr-task"):
            sk.write_code(r, staged, f"{sk.SWAPPED}/{name}", b"old", 0o644)
        sk.swap_code(r, staged)
        read = lambda n: sk.read(r.p(f"{sk.SWAPPED}/{n}"))
        before, staged = os.stat(r.p(sk.SWAPPED)).st_ino, []
        sk.write_code(r, staged, f"{sk.SWAPPED}/a.py", b"new", 0o644)
        sk.write_code(r, staged, f"{sk.SWAPPED}/herdr-task", b"new", 0o755)
        self.assertEqual(read("herdr-task"), b"old")   # the entry goes in with its package, not before it
        self.assertEqual(read("a.py"), b"old")   # nothing changes until the swap
        sk.swap_code(r, staged)
        self.assertNotEqual(os.stat(r.p(sk.SWAPPED)).st_ino, before)
        self.assertEqual([read("a.py"), read("b.py")], [b"new", b"old"])
        self.assertEqual(read("herdr-task"), b"new")
        self.assertFalse(os.path.exists(r.p(sk.STAGE)))
        os.makedirs(r.p(sk.STAGE))   # left by an install that was stopped
        sk.swap_code(r, [])
        self.assertFalse(os.path.exists(r.p(sk.STAGE)))


if __name__ == "__main__":
    unittest.main()
