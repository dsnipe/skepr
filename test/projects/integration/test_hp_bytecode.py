"""Bytecode without an install step (M3.3): bin/hp sets sys.pycache_prefix to a folder of Shepherdr's
cache folder before its first import, so hooks keep warm bytecode and the mod folder stays free of __pycache__."""
import os
import shutil
import subprocess
import sys
import unittest

from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase
from projects.support.tiers import real_process

LAYOUT_DIR = os.path.join(fixtures.CHECKOUT, "mods", "tasks", "bin")
HP_SOURCE = os.path.join(fixtures.MOD, "bin", "hp")


def bytecode_folder():
    """bin/hp's own function, without running the file (running it would set this process's pycache prefix)."""
    with open(HP_SOURCE, encoding="utf-8") as f:
        text = f.read()
    start, end = text.index("def bytecode_folder"), text.index("# before the first import")
    scope = {"os": os, "sys": sys}
    exec(text[start:end], scope)
    return scope["bytecode_folder"]


class Folder(unittest.TestCase):
    def layout(self):
        sys.path.insert(0, LAYOUT_DIR)
        try:
            from herdr_task import layout
        finally:
            sys.path.remove(LAYOUT_DIR)
        return layout

    def test_t_bc_01_it_is_the_cache_folder_of_the_layout_in_every_case(self):             # INS-37
        layout, folder = self.layout(), bytecode_folder()
        home = "/scratch/home"
        for env in ({}, {"SHEPHERDR_HOME": "/s/all"}, {"XDG_CACHE_HOME": "/s/xdg"}, {"SHEPHERDR_HOME": "rel", "XDG_CACHE_HOME": "rel"},
                    {"SHEPHERDR_HOME": "/s/all", "XDG_CACHE_HOME": "/s/xdg"}):
            want = layout.roots(home=os.path.expanduser("~"), env=env)["cache"]
            self.assertEqual(folder(env, []), os.path.join(want, "bytecode", "hp"), env)
        # a scratch home (HP_HOME, --home) is a root that ignores the variables, as an installer --root does
        scratch = layout.roots(home=home, env={})["cache"]
        for environ, argv in (({"HP_HOME": home, "SHEPHERDR_HOME": "/s/all", "XDG_CACHE_HOME": "/s/xdg"}, []),
                              ({"SHEPHERDR_HOME": "/s/all"}, ["news", "--home", home]),
                              ({"XDG_CACHE_HOME": "/s/xdg"}, ["--home=" + home])):
            self.assertEqual(folder(environ, argv), os.path.join(scratch, "bytecode", "hp"), (environ, argv))


@real_process("the interpreter's sys.pycache_prefix, set by bin/hp in a real process")
class Warm(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.mod = os.path.join(self._tmp.name, "mod")
        shutil.copytree(fixtures.MOD, self.mod, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "node_modules"))
        self.put_projects("star")
        self.cache = bytecode_folder()({"HP_HOME": self.home}, [])

    def env(self, *a, **kw):
        env = super().env(*a, **kw)
        env["HOME"] = self.home          # test/home_guard.py wants one in every child
        env.pop("PYTHONDONTWRITEBYTECODE", None)
        env.pop("PYTHONPYCACHEPREFIX", None)
        return env

    def pycaches(self, top):
        return [os.path.join(d, f) for d, _, files in os.walk(top) for f in files if f.endswith(".pyc")]

    def assert_warm(self, what):
        self.assertEqual(self.pycaches(self.mod), [], what)                   # the mod folder stays clean
        self.assertFalse([d for d, _, _ in os.walk(self.mod) if d.endswith("__pycache__")], what)
        cached = self.pycaches(self.cache)
        self.assertTrue([p for p in cached if os.sep + "cli." in p], (what, self.cache, cached[:3]))
        self.assertTrue(all(p.startswith(self.cache + os.sep) for p in cached))
        return cached

    def test_t_bc_02_a_hook_run_leaves_its_caches_in_shepherdrs_cache_folder_not_in_the_mod(self):    # INS-37, INS-34
        hook = os.path.join(self.mod, "hooks", "hp-hook.sh")
        done = subprocess.run(["sh", hook, "user-prompt-submit"], env=self.env("t1v"), input="{}", capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        cached = self.assert_warm("hook")
        stamps = {p: os.stat(p).st_mtime_ns for p in cached}
        done = subprocess.run(["sh", hook, "user-prompt-submit"], env=self.env("t1v"), input="{}", capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual({p: os.stat(p).st_mtime_ns for p in self.pycaches(self.cache) if p in stamps}, stamps)   # warm: not compiled again

    def test_t_bc_03_every_way_into_hp_goes_through_bin_hp(self):                          # INS-37
        """The hook wrapper, news --ensure's own start, the loop's start command: all run bin/hp (a file that sets the prefix)."""
        with open(os.path.join(self.mod, "hooks", "hp-hook.sh"), encoding="utf-8") as f:
            self.assertIn('HP="$HERE/../bin/hp"', f.read())
        with open(os.path.join(self.mod, "lib", "hp", "hookrole.py"), encoding="utf-8") as f:
            self.assertIn('subprocess.Popen([sys.executable, HP_SCRIPT, "news", "--ensure"]', f.read())
        with open(os.path.join(self.mod, "lib", "hp", "cmdbase.py"), encoding="utf-8") as f:
            self.assertIn('HP_SCRIPT = os.path.join(os.path.dirname(PROMPTS_DIR), "bin", "hp")', f.read())
        with open(os.path.join(self.mod, "lib", "hp", "adapter.py"), encoding="utf-8") as f:
            self.assertIn('"python3", hp_path, "news", "--loop"', f.read())
        done = subprocess.run([sys.executable, os.path.join(self.mod, "bin", "hp"), "note", "t1v", "--terminal", "t1v"], env=self.env("t1v"),
                              capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assert_warm("note")

    def test_t_bc_04_the_loop_started_through_bin_hp_keeps_the_mod_folder_clean(self):    # INS-37
        done = subprocess.run([sys.executable, os.path.join(self.mod, "bin", "hp"), "news", "--once"], env=self.env(),
                              capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assert_warm("news --once")
