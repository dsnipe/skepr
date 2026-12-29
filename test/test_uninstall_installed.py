"""Uninstall run as the installed command (SF-264): it removes the copy it runs from, so whatever it needs at its end
must be loaded before. The window install and the web-only one, a second run, and one that stopped half way. Only
throwaway roots and homes."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKEPR = os.path.join(ROOT, "bin", "skepr")
APP = ".config/herdr-app"
# What stays: the person's data folders (docs/install.md, Where your data lives), backups, and Herdr's keys.json.
STAYS = (f"{APP}/data/", f"{APP}/.skepr-backup/", f"{APP}/keys.json", ".config/skepr/", ".local/share/skepr/LAYOUT",
         ".local/share/skepr/worktrees/", ".local/state/skepr/migrate.", ".cache/skepr/", "Library/Caches/skepr/")

# Runs the file argv[1] as if argv[2] were the real home (the only way to reach the paths a --root run skips), with
# every program it would start faked: nothing reaches launchd, systemd, tailscale or hc.
AS_REAL_HOME = """
import importlib.machinery, importlib.util, subprocess, sys, types
loader = importlib.machinery.SourceFileLoader("skepr_cmd", sys.argv[1])
mod = importlib.util.module_from_spec(importlib.util.spec_from_loader("skepr_cmd", loader))
mod.__file__ = sys.argv[1]
loader.exec_module(mod)
home = sys.argv[2]
mod.real_home = lambda: home
mod.shutil.which = lambda *a, **k: None
mod.subprocess = types.SimpleNamespace(run=lambda argv, **k: subprocess.CompletedProcess(argv, 0, "", ""),
                                       SubprocessError=subprocess.SubprocessError)
sys.exit(mod.main(["uninstall"]))
"""

# Runs the checkout's uninstall and fails it after the files are out, as the fault did.
STOP_HALF_WAY = """
import runpy, sys
g = runpy.run_path(sys.argv[1], run_name="skepr_cmd")
def boom(*a):
    raise ModuleNotFoundError("boom")
g["main"].__globals__[sys.argv[3]] = boom
sys.exit(g["main"](["uninstall", "--root", sys.argv[2]]))
"""


class Uninstall(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp(prefix="skepr-test-"))
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)

    def p(self, *rel):
        return os.path.join(self.root, *rel)

    def run_cmd(self, *argv):
        env = dict(os.environ, HOME=self.root)
        return subprocess.run([sys.executable, *argv], capture_output=True, text=True, stdin=subprocess.DEVNULL, env=env)

    def install(self, *more):
        p = self.run_cmd(SKEPR, "install", "--root", self.root, "--yes", "--no-build", *more)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)

    def left(self):
        out = []
        for d, dirs, files in os.walk(self.root):
            for f in files + [x for x in dirs if os.path.islink(os.path.join(d, x))]:
                rel = os.path.relpath(os.path.join(d, f), self.root)
                if not rel.startswith(STAYS):
                    out.append(rel)
        return sorted(out)

    def assert_gone(self, p):
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertNotIn("Traceback", p.stderr)
        self.assertEqual(self.left(), [])
        self.assertIn("your data stays in: ", p.stdout)
        self.assertIn(self.p(".local/share/skepr"), p.stdout)
        again = self.run_cmd(SKEPR, "uninstall", "--root", self.root)
        self.assertEqual(again.returncode, 1)
        self.assertIn("isn't installed under", again.stderr)

    def test_the_installed_command(self):
        self.install()
        self.assert_gone(self.run_cmd(self.p(".local/bin/skepr"), "uninstall", "--root", self.root))

    def test_the_installed_command_web_only(self):
        self.install("--web")
        self.assert_gone(self.run_cmd(self.p(".local/bin/skepr"), "uninstall", "--root", self.root))

    def test_the_checkout(self):
        self.install()
        self.assert_gone(self.run_cmd(SKEPR, "uninstall", "--root", self.root))

    def test_the_checkout_web_only(self):
        self.install("--web")
        self.assert_gone(self.run_cmd(SKEPR, "uninstall", "--root", self.root))

    def test_the_installed_command_on_the_real_home(self):
        for more in ((), ("--web",)):
            with self.subTest(more=more):
                self.install(*more)
                p = self.run_cmd("-c", AS_REAL_HOME, os.path.realpath(self.p(".local/bin/skepr")), self.root)
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertEqual(self.left(), [])

    def test_stopped_half_way_says_how_to_finish_and_a_second_run_does(self):
        for more, at in (((), "hold_paths"), (("--web",), "marker_gone")):
            with self.subTest(more=more):
                self.install(*more)
                p = self.run_cmd("-c", STOP_HALF_WAY, SKEPR, self.root, at)
                self.assertNotEqual(p.returncode, 0)
                self.assertIn(f"stopped part way. Finish it with: {SKEPR} uninstall --root {self.root}", p.stderr)
                self.assertFalse(os.path.lexists(self.p(".local/bin/skepr")), "the command is gone by then")
                self.assert_gone(self.run_cmd(SKEPR, "uninstall", "--root", self.root))

    def test_an_installed_copy_partly_gone_changes_nothing_and_names_the_checkout(self):
        for more, program in (((), APP), (("--web",), ".local/share/skepr")):
            with self.subTest(more=more):
                self.install(*more)
                shutil.rmtree(self.p(program, "mods", "tasks", "bin", "herdr_task"))
                before = self.left()
                p = self.run_cmd(os.path.realpath(self.p(".local/bin/skepr")), "uninstall", "--root", self.root)
                self.assertEqual(p.returncode, 1, p.stdout + p.stderr)
                self.assertIn(f"no longer whole, so it can't uninstall (nothing was changed now): run {SKEPR} uninstall", p.stderr)
                self.assertEqual(self.left(), before)
                self.assertEqual(self.run_cmd(SKEPR, "uninstall", "--root", self.root).returncode, 0)

    def test_the_installed_command_updates(self):
        for more, record in (((), f"{APP}/data/skepr/installed.json"), (("--web",), ".local/share/skepr/installed.json")):
            with self.subTest(more=more):
                self.install(*more)
                # as an older version left it, so the update rewrites the module under the running command
                rel = (".local/share/skepr" if more else APP) + "/mods/tasks/bin/herdr_task/layout.py"
                with open(self.p(rel), "ab") as f:
                    f.write(b"# from-an-older-version\n")
                rec = json.load(open(self.p(record)))
                with open(self.p(rel), "rb") as f:
                    rec["files"][rel] = hashlib.sha256(f.read()).hexdigest()
                with open(self.p(record), "w") as f:
                    json.dump(rec, f)
                p = self.run_cmd(self.p(".local/bin/skepr"), "update", "--root", self.root, "--source", ROOT, "--no-build", "--yes")
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                with open(self.p(rel), "rb") as f:
                    self.assertNotIn(b"# from-an-older-version", f.read())
                self.assert_gone(self.run_cmd(self.p(".local/bin/skepr"), "uninstall", "--root", self.root))

    def test_what_skepr_downloaded_or_unpacked_goes_too(self):
        for more in ((), ("--web",)):
            with self.subTest(more=more):
                copy = self.p(".local/share/skepr-src")
                shutil.rmtree(copy, ignore_errors=True)
                shutil.copytree(ROOT, copy, ignore=shutil.ignore_patterns(".git", "node_modules"))
                self.install("--source", copy, *more)
                os.makedirs(self.p(".local/share/skepr/agent-browser/0.0.0"))
                p = self.run_cmd(self.p(".local/bin/skepr"), "uninstall", "--root", self.root)
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertFalse(os.path.exists(self.p(".local/share/skepr/agent-browser")))
                if more:   # Serve from's copy; the window install never takes its source away
                    self.assertFalse(os.path.exists(copy))
                    self.assertEqual(self.left(), [])

    def test_changed_files_are_kept_and_listed_and_skeprs_new_copies_go(self):
        tpl = ".config/herdr-core/templates/worker.md"
        # with hooks installed too: taking them out once overwrote the list of kept files
        os.makedirs(self.p(".claude"))
        with open(self.p(".claude/settings.json"), "w") as f:
            json.dump({"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "mine.sh"}]}]}}, f)
        for more in ((), ("--web",)):
            with self.subTest(more=more):
                self.install(*more)
                with open(self.p(tpl), "a") as f:
                    f.write("mine\n")
                src = tempfile.mkdtemp(prefix="skepr-src-")
                self.addCleanup(shutil.rmtree, src, True)
                shutil.copytree(ROOT, src, ignore=shutil.ignore_patterns(".git", "node_modules"), dirs_exist_ok=True)
                with open(os.path.join(src, "templates", "worker.md"), "a") as f:
                    f.write("release\n")
                up = self.run_cmd(SKEPR, "update", "--root", self.root, "--source", src, "--no-build", "--yes")
                self.assertTrue(os.path.isfile(self.p(tpl + ".new")), up.stdout + up.stderr)
                p = self.run_cmd(self.p(".local/bin/skepr"), "uninstall", "--root", self.root)
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertIn(f"kept (changed or yours): {tpl}\n", p.stdout)
                self.assertFalse(os.path.exists(self.p(tpl + ".new")))
                self.assertNotIn("'hooks'", p.stdout)
                os.remove(self.p(tpl))


if __name__ == "__main__":
    unittest.main()
