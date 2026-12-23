"""Temporary HOME (HP_HOME) and helpers to run `hp` against fakes: in the test process or as a process (test/projects/support/inproc.py)."""
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from unittest import mock

from projects.support import fixtures, inproc, reachmap

FAKES = os.path.join(fixtures.TESTS, "support", "fakes")
FAKE_TASKS = os.path.join(fixtures.TESTS, "support", "fake_tasks")      # holds the stand-in package herdr_task
HP = inproc.HP
SHORT_HOME_CHARS = 40     # HP-26: home_alias() is at most this long, or the test is skipped (never a long fallback)
LONG_HOME_CHARS = 150    # HP-26: home_alias(long=True) is exactly this long, on every machine
HP_PATH_CHARS = 60      # HP-23: the stand-in length of the hp path when a test measures a block


class SandboxTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._remove_tmp)
        self.home = os.path.join(self._tmp.name, "home")
        os.makedirs(self.home)
        self.conf = os.path.join(self.home, ".config", "herdr-projects")
        self.data = os.path.join(self.home, ".local", "share", "herdr-projects")
        self.scenario_path = os.path.join(self._tmp.name, "scenario.json")
        self.calls_path = os.path.join(self._tmp.name, "calls.log")

    def _remove_tmp(self):
        """Remove the sandbox, again and again while a process the test started (a detached `hp news --ensure`, its warm bytecode
        under HOME/.../shepherdr/bytecode) is still writing into it: a single rmtree then fails with "Directory not empty"."""
        for _ in range(50):
            shutil.rmtree(self._tmp.name, ignore_errors=True)
            if not os.path.exists(self._tmp.name):
                break
            time.sleep(0.1)
        self._tmp.cleanup()

    @property
    def hp_command(self):
        """The hp path the hook writes into a block (HP-23)."""
        return os.path.join(self.data, "bin", "hp")      # HP_BIN: a stand-in of a known length; test_hp_path runs without it (CLI-1)

    def sized(self, text):
        """len() of a block with the hp path replaced by one of a fixed, realistic length (HP-23).

        The blocks name the hp path many times and it depends on where the temp directory is, so a ceiling
        measured on the raw text passes or fails with the machine. The ceiling is for the text with a path
        of HP_PATH_CHARS characters (the live one, ~/.config/herdr-app/mods/projects-sidebar/bin/hp, is about 55)."""
        return len(text.replace(self.hp_command, "h" * HP_PATH_CHARS))

    def home_alias(self, long=False):
        """A symlink to the sandbox HOME whose path is short (HP-26) or very long, for HP_HOME.

        The hp path in a block is the bin/hp of the installed code (CLI-1; under test, the checkout's), so how much of a size budget
        it eats depends on where the temp directory is (/tmp or /var/folders/xx/<28 chars>/T). A test whose
        expectation depends on what fits in a block (a member list cut to "... and N more") passes
        HP_HOME=self.home_alias() so the result is the same on every machine; a test that proves the
        behaviour with a long path passes long=True (a fixed length, not the temp path plus something). A short alias is made in /tmp (or /tmp/claude,
        where a sandbox allows only that), else in the temp directory."""
        if long:
            link = os.path.join(self.home, "l" * max(1, LONG_HOME_CHARS - len(self.home) - 1))   # always LONG_HOME_CHARS long
        else:
            link = None
            for root in ("/tmp", "/tmp/claude", tempfile.gettempdir()):          # the last only when it is short
                try:
                    base = tempfile.mkdtemp(prefix="hp-t-", dir=root)
                except OSError:
                    continue
                self.addCleanup(lambda b=base: shutil.rmtree(b, True))
                link = os.path.join(base, "h")
                if len(link) <= SHORT_HOME_CHARS:
                    break
                shutil.rmtree(base, True)
                link = None
            if link is None:
                self.skipTest("no writable directory for a short alias of HOME")
        os.symlink(self.home, link)
        return link

    @property
    def projects_path(self):
        return os.path.join(self.conf, "projects.json")

    def put_projects(self, name_or_text, raw=False, enforcement="block"):
        """Write projects.json. The tests of the blocking hooks (written before HP-21) run in `block` mode: the default of the
        file format is `observe` (PJ-41), so a fixture gets `"enforcement": "block"` unless a test asks for another value
        (a mode, or None for the file exactly as the fixture has it)."""
        text = name_or_text if raw else fixtures.project_text(name_or_text)
        if enforcement is not None:
            try:
                data = json.loads(text)
            except (ValueError, RecursionError):
                data = None
            if isinstance(data, dict) and "enforcement" not in data:
                at = text.index("{") + 1                  # a textual insert: the rest of the file stays byte for byte
                comma = "" if not data else ","
                text = text[:at] + ' "enforcement": "%s"%s' % (enforcement, comma) + text[at:]
        os.makedirs(self.conf, exist_ok=True)
        with open(self.projects_path, "w", encoding="utf-8") as f:
            f.write(text)

    def scenario(self, **scenario):
        with open(self.scenario_path, "w", encoding="utf-8") as f:
            json.dump(scenario, f)

    def reach_store(self):
        """The task store a hook reads the reach map from: its Assistants are those of the scenario (data "assistants"), else the reference list,
        and its machines those of "machines_reach", else the reference ones. Written afresh for each call, as a scenario can change between two."""
        store = os.path.join(self._tmp.name, "tasks-store")
        try:
            with open(self.scenario_path, encoding="utf-8") as f:
                scenario = json.load(f)
        except (OSError, ValueError):
            scenario = {}
        rows = scenario.get("data", {}).get("assistants")
        if "herdr-task assistants" in scenario.get("commands", {}):      # a scenario that makes the directory fail or print garbage: no reach map to read
            shutil.rmtree(store, ignore_errors=True)
            return store
        if rows is None:
            with open(os.path.join(fixtures.TESTS, "fixtures", "reference", "assistants.json"), encoding="utf-8") as f:
                rows = json.load(f)
        reach = scenario.get("data", {}).get("machines_reach")           # what a remote sender's hook reads: the machines of the map
        if "herdr-task machines reach" in scenario.get("commands", {}):     # a scenario that makes the machines list fail: this machine only
            reach = {"machines": []}
        if reach is None:
            reach = fixtures.ref("machines-reach.json")
        reachmap.write(store, rows if isinstance(rows, list) and all(isinstance(r, dict) for r in rows) else [],
                       machines=reach.get("machines") if isinstance(reach, dict) else None, force="machines_reach" in scenario.get("data", {}))
        return store

    def standin_tasks(self, store=True):
        """For a test that builds hp's Adapter (or calls a function of hp) itself, in the test process: what a call made through `hp` gets from
        env() (M5.5), the stand-in `herdr_task` first on the import path and the scenario, the call log and the reach map's store in the
        environment, all undone, and the herdr_task the test imported forgotten, when the test ends."""
        env = {"HP_FAKE_CALLS": self.calls_path, "HP_FAKE_SCENARIO": self.scenario_path}
        if store:
            env["HERDR_TASK_STORE"] = self.reach_store()
        patch = mock.patch.dict(os.environ, env)
        patch.start()
        saved = list(sys.path)
        had = {n for n in sys.modules if n == "herdr_task" or n.startswith("herdr_task.")}
        sys.path.insert(0, FAKE_TASKS)

        def undo():
            sys.path[:] = saved
            for name in [n for n in sys.modules if (n == "herdr_task" or n.startswith("herdr_task.")) and n not in had]:
                del sys.modules[name]
            patch.stop()
        self.addCleanup(undo)

    def calls(self):
        if not os.path.exists(self.calls_path):
            return []
        with open(self.calls_path, encoding="utf-8") as f:
            return f.read().splitlines()

    def tells(self):
        """What `herdr-task tell-assistant` was asked to send: [{target, text}, ...]."""
        if not os.path.exists(self.calls_path + ".tell.jsonl"):
            return []
        with open(self.calls_path + ".tell.jsonl", encoding="utf-8") as f:
            return [json.loads(line) for line in f.read().splitlines()]

    @property
    def news_dir(self):
        return os.path.join(self.data, "state", "news")

    def env(self, terminal=None, **extra):
        env = {
            # Our python first (fast, no macOS shim), then system dirs: no real hc / herdr-app / herdr-task.
            "PATH": os.path.dirname(os.path.realpath(sys.executable)) + ":/usr/bin:/bin",
            "HOME": self.home,           # test/home_guard.py fails a child that has none or the real one
            "HP_HOME": self.home,
            # the name hp writes for itself; the real one is the code's own place (test_hp_path.py). A test that gives HP_HOME a
            # short or very long alias (home_alias) gets the path under that alias, as hp wrote it before CLI-1 (HP-26)
            "HP_BIN": (os.path.join(extra["HP_HOME"], ".local", "share", "herdr-projects", "bin", "hp")
                       if extra.get("HP_HOME") else self.hp_command),
            "HP_HC": os.path.join(FAKES, "hc"),
            "HP_HERDR_APP": os.path.join(FAKES, "herdr-app"),
            # hp imports herdr_task (M5.5): this folder's stand-in answers the news loop, status, doctor and the nudge from the scenario file
            "PYTHONPATH": FAKE_TASKS,
            "HP_FAKE_CALLS": self.calls_path,
            "HP_NOW": "2026-11-19T12:00:00Z",
            "HP_ROLE_REFRESH": "0",      # the tests of the receive filter and the news look at a prompt's output alone; test_rolerefresh turns it on (HK-RR-11)
        }
        if os.path.exists(self.scenario_path):
            env["HP_FAKE_SCENARIO"] = self.scenario_path
        if "HERDR_TASK_STORE" not in extra:      # a hook reads the Assistants directory from the reach map in this store
            env["HERDR_TASK_STORE"] = self.reach_store()
        if terminal:
            env["HC_TERMINAL_ID"] = terminal
        env.update(extra)
        return env

    def hp(self, *args, terminal=None, timeout=60, input_text=None, **extra_env):
        return self.run_hp(args, self.env(terminal, **extra_env), input_text, timeout)

    def run_hp(self, args, env, input_text=None, timeout=60):
        """`hp ARGS` under exactly `env`."""
        return inproc.run_hp(self, args, env, input_text, timeout)

    def run_wrapper(self, event, env, input_text=None, timeout=60):
        """`sh hooks/hp-hook.sh EVENT` under exactly `env`, as the host runs a hook."""
        return inproc.run_hook(self, event, env, input_text, timeout)
