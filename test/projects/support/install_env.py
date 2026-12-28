"""A throwaway ROOT shaped like a home with Skepr and the fork's Projects mod installed in it.

Nothing here touches the real home: every path is under a temporary directory, the tools are the fakes. The tree itself is written
by fork_tree.py (ForkTree); `hp doctor` is run on it directly (hp_doctor). The old installer and its repository shape are gone.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

from projects.support import fixtures
from projects.support.inproc import real_process
from projects.support.sandbox import FAKE_TASKS, FAKES

NOON = "2026-11-20T12:00:00Z"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def config_fixture(name, root):
    """test/projects/fixtures/configs/<name> with {app} (Skepr's herdr-app) and {hooks} (the codex hooks.json) filled in."""
    with open(os.path.join(fixtures.FIX, "configs", name), encoding="utf-8") as f:
        text = f.read()
    return text.replace("{app}", os.path.join(root, ".config", "herdr-app")).replace(
        "{hooks}", os.path.join(root, ".codex", "hooks.json"))


def tree_hash(path):
    """{relative path: sha or 'link -> target'} of everything under path (empty directories are listed too)."""
    out = {}
    for base, dirs, files in os.walk(path):
        dirs.sort()
        rel = os.path.relpath(base, path)
        if not files and not dirs:
            out[rel + "/"] = "dir"
        for name in sorted(files):
            full = os.path.join(base, name)
            key = os.path.normpath(os.path.join(rel, name))
            if os.path.islink(full):
                out[key] = "link -> " + os.readlink(full)
            else:
                with open(full, "rb") as f:
                    out[key] = sha(f.read())
    return out


def our_hooks(data):
    """[(event, matcher, command)] of our entries, in file order."""
    return [(event, group.get("matcher"), hook["command"]) for event, groups in data.get("hooks", {}).items()
            for group in groups for hook in group["hooks"] if "hp-hook.sh" in hook.get("command", "")]


@real_process("hp doctor and the installed copy are always processes: the interpreter a hook runs on, the real bin/hp")
class InstallCase(unittest.TestCase):
    """setUp builds an empty home (self.root). self.mod is where the fork's installer puts the Projects mod (under the Herdr app folder)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.base = os.path.realpath(self._tmp.name)
        self.root = os.path.join(self.base, "home")
        os.makedirs(self.root)
        self.data = os.path.join(self.root, ".local", "share", "herdr-projects")
        self.conf = os.path.join(self.root, ".config", "herdr-projects")
        self.calls_path = os.path.join(self.base, "calls.log")
        self.scenario_path = os.path.join(self.base, "scenario.json")

    # ---- paths -----------------------------------------------------------------------------------------------
    def p(self, rel):
        return os.path.join(self.root, rel)

    @property
    def claude(self):
        return self.p(".claude/settings.json")

    @property
    def codex(self):
        return self.p(".codex/hooks.json")

    @property
    def app(self):
        return self.p(".config/herdr-app")

    @property
    def mod(self):
        return os.path.join(self.app, "mods", "projects-sidebar")

    @property
    def skepr(self):
        return self.p(".local/share/skepr")

    def read(self, path):
        with open(path, "rb") as f:
            return f.read()

    def read_text(self, path):
        return self.read(path).decode("utf-8")

    def read_json(self, path):
        return json.loads(self.read_text(path))

    def write(self, path, text):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)

    def put_config(self, path, fixture):
        self.write(path, config_fixture(fixture, self.root))

    # ---- running -----------------------------------------------------------------------------------------------
    def version_shim(self):
        """A python3 first on PATH that runs the real interpreter but answers DOC-HOOK-PYTHON's version query as 3.15, so a
        healthy-doctor test does not depend on which python runs the suite (the system 3.9 would be a WARN, DOC-16)."""
        directory = os.path.join(self.base, "py-shim")
        path = os.path.join(directory, "python3")
        if not os.path.exists(path):
            os.makedirs(directory, exist_ok=True)
            self.write(path, '#!/bin/sh\ncase "$*" in *version_info*) echo 3.15.0; exit 0;; esac\nexec "%s" "$@"\n' % os.path.realpath(sys.executable))
            os.chmod(path, 0o755)
        return directory

    def env(self, **extra):
        env = {"PATH": self.version_shim() + ":" + os.path.dirname(os.path.realpath(sys.executable)) + ":" + FAKES + ":/usr/bin:/bin",
               "SKEPR_CHANNEL": "main",         # an install from this checkout never takes it to a release (test/home_guard.py)
               "HOME": self.root, "HP_NOW": NOON, "HP_FAKE_CALLS": self.calls_path,
               "HP_AGENT_PATH": "/usr/bin:/bin", "SHELL": "/bin/sh",
               "PYTHONDONTWRITEBYTECODE": "1", "HP_HC": os.path.join(FAKES, "hc"),         # Apple's python would write caches under HOME (the root) otherwise
               "HP_HERDR_APP": os.path.join(FAKES, "herdr-app"),
               "PYTHONPATH": FAKE_TASKS}         # the stand-in herdr_task hp imports (M5.5)
        if os.path.exists(self.scenario_path):
            env["HP_FAKE_SCENARIO"] = self.scenario_path
        env.update(extra)
        return env

    def hp_path(self, home=None):
        """The hp that runs: the installed mod's (what the person runs), else the checkout's (a test that took the tree away)."""
        installed = os.path.join(home or self.root, ".config", "herdr-app", "mods", "projects-sidebar", "bin", "hp")
        return installed if os.path.exists(installed) else os.path.join(fixtures.MOD, "bin", "hp")

    def hp_doctor(self, *args, root=True, env=None, timeout=120, home=None):
        """`hp doctor --home ROOT ARGS`: the installed mod's bin/hp (as the person runs it, and as `skepr doctor` does) on the sandbox env.
        home: another throwaway root than self.root (test_fork_tree runs the fork's real installer into one)."""
        home = home or self.root
        env = dict(env if env is not None else self.env())
        if home != self.root:
            env["HOME"] = home
        python = shutil.which("python3", path=env.get("PATH", "")) or sys.executable
        argv = [python, self.hp_path(home), "doctor"]
        if root:
            argv += ["--home", home]
        return subprocess.run(argv + list(args), env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)

    def doctor(self, *args, **kw):
        return self.hp_doctor(*args, **kw)

    def doctor_json(self, *args, **kw):
        done = self.doctor("--json", *args, **kw)
        return done, {c["code"]: c for c in json.loads(done.stdout)}

    def calls(self):
        if not os.path.exists(self.calls_path):
            return []
        with open(self.calls_path, encoding="utf-8") as f:
            return f.read().splitlines()

    def hashes(self):
        return tree_hash(self.root)


class Base(InstallCase):
    """InstallCase with the two agent configs of a fixture (both) and ok()."""

    def both(self, claude="claude-skepr-only.json", codex="codex-skepr-only.json"):
        self.put_config(self.claude, claude)
        self.put_config(self.codex, codex)

    def ok(self, done):
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout
