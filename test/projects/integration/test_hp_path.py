"""hp names itself by where it is installed (M3.6, CLI-1).

A role block, the command `hp news --ensure` starts the loop with and `hp doctor`'s "run: ..." lines name a file that exists in the tree they run from,
also after that tree is moved, and never the old DATA/bin/hp. The tree is a copy of the mod folder, as the fork's installer lays it out under the app home.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import unittest

from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase

OLD = ".local/share/herdr-projects/bin/hp"


class HpPathCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")
        self.tree = self.install(os.path.join(self._tmp.name, "root", ".config", "herdr-app", "mods", "projects-sidebar"))

    def install(self, where):
        """The installed mod: a copy of the mod folder (the files the installer carries, no caches, no tests)."""
        shutil.copytree(fixtures.MOD, where, ignore=shutil.ignore_patterns("__pycache__", "node_modules", "test", ".git"))
        return where

    def moved(self):
        """The same tree at another path; the old one is gone."""
        there = os.path.join(self._tmp.name, "elsewhere", "deeper", "projects-sidebar")
        os.makedirs(os.path.dirname(there))
        shutil.move(self.tree, there)
        return there

    def run_tree(self, tree, args, terminal=None, **env):
        """A real process of the tree's own bin/hp (never the checkout's): the path it finds must be its own."""
        env = self.env(terminal, **env)
        env.pop("HP_BIN", None)                   # the stand-in of the other tests: here hp names itself by where it is
        return subprocess.run([sys.executable, os.path.join(tree, "bin", "hp")] + list(args), env=env,
                              capture_output=True, text=True, timeout=60)

    def assert_names(self, tree, text, what):
        """Every "<path>/bin/hp" in text is this tree's bin/hp, it exists, and the old DATA path is nowhere."""
        paths = set(re.findall(r"([^\s`'\"]*?/bin/hp)\b", text))
        self.assertTrue(paths, (what, text))
        for path in paths:
            self.assertEqual(os.path.realpath(path), os.path.realpath(os.path.join(tree, "bin", "hp")), what)      # macOS: /tmp is /private/tmp
            self.assertTrue(os.path.isfile(path), (what, path))
        self.assertNotIn(OLD, text, what)
        self.assertFalse(os.path.exists(os.path.join(self.data, "bin", "hp")), "the sandbox must not hold a DATA/bin/hp")

    def role_block(self, tree):
        done = self.run_tree(tree, ["note", "t1v"])
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def loop_command(self, tree):
        done = self.run_tree(tree, ["news", "--ensure"], HP_NOW="2026-11-19T12:00:00Z")
        self.assertEqual(done.returncode, 0, done.stderr)
        runs = [c for c in self.calls() if c.startswith("hc run")]
        self.assertEqual(len(runs), 1, self.calls())
        self.assertIn("-- python3 ", runs[0])
        return runs[0]

    def doctor_text(self, tree):
        done = self.run_tree(tree, ["doctor", "--json", "--home", self.home])
        rows = json.loads(done.stdout)
        return "\n".join(r["message"] for r in rows if "bin/hp" in r["message"])

    def test_cli1_role_block_names_the_installed_hp(self):                          # T-CLI-11
        self.assert_names(self.tree, self.role_block(self.tree), "role block")

    def test_cli1_news_ensure_starts_the_loop_with_the_installed_hp(self):         # T-CLI-12
        line = self.loop_command(self.tree)
        self.assert_names(self.tree, line, "news --ensure")
        self.assertTrue(line.endswith("/bin/hp news --loop"), line)

    def test_cli1_doctor_runs_the_installed_hp(self):                              # T-CLI-13
        self.assert_names(self.tree, self.doctor_text(self.tree), "doctor")

    def test_cli1_the_names_follow_the_tree_when_it_is_moved(self):                # T-CLI-11, T-CLI-12, T-CLI-13
        there = self.moved()
        self.assertFalse(os.path.exists(self.tree))
        self.assert_names(there, self.role_block(there), "role block, moved")
        self.assert_names(there, self.loop_command(there), "news --ensure, moved")
        self.assert_names(there, self.doctor_text(there), "doctor, moved")


if __name__ == "__main__":
    unittest.main()
