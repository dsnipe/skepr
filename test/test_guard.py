"""A task's agent can't take down the session it runs in (SHEP-323, herdr_task/guard.py).

SHEP-321's agent ran `export HC_SESSION=shep321try` in one shell call and a bare `hc server stop` in the next; the
export was gone, the terminal's own HC_SESSION=shepherdr was back, and the live core went down with every agent.
In this fork task agents run in herdr-core's "default" session, the Herdr window's own. These run the guard's stand-ins with fake commands behind them;
Nothing here runs a real hc."""
import home_guard  # noqa: F401  (first: a throwaway HOME, the agent's own terminal dropped)


import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import guard  # noqa: E402

FAKE = """#!/bin/sh
echo "$(basename "$0") HC_SESSION=${HC_SESSION:-} $*" >> "$FAKE_LOG"
"""


class Stand(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.fake = os.path.join(self.tmp, "real")
        os.makedirs(self.fake)
        for name in guard.GUARDED:
            p = os.path.join(self.fake, name)
            with open(p, "w") as f:
                f.write(FAKE)
            os.chmod(p, 0o755)
        self.log = os.path.join(self.tmp, "log")
        self.dir = guard.guard_dir(os.path.join(self.tmp, "store"))

    def call(self, line, session="default", **env):
        """One shell call inside a task's terminal: HC_SESSION from its core, the guard first on PATH, as launch
        starts the agent (guard_argv), each call a new shell."""
        e = {"HOME": os.environ["HOME"], "PATH": f"{self.fake}:/usr/bin:/bin", "FAKE_LOG": self.log, "HC_SESSION": session, **env}
        argv = guard.guard_argv(["sh", "-c", line], session, os.path.join(self.tmp, "store"))
        r = subprocess.run(argv, env=e, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
        return r

    def ran(self):
        try:
            with open(self.log) as f:
                return f.read().splitlines()
        except FileNotFoundError:
            return []


class Refuses(Stand):
    def test_shep321_bare_stop_after_an_export_in_an_earlier_call(self):
        r1 = self.call("export HC_SESSION=shep321try; unset HC_TERMINAL_SOCKET; hc run --bg --name p1 -- sleep 30")
        self.assertEqual(r1.returncode, 0, r1.stderr)
        r2 = self.call("hc server stop")
        self.assertEqual(r2.returncode, 77)
        self.assertIn('stop the live session "default"', r2.stderr)
        self.assertIn("HC_SESSION=<throwaway> hc server stop", r2.stderr)
        self.assertEqual(self.ran(), ["hc HC_SESSION=shep321try run --bg --name p1 -- sleep 30"])

    def test_a_terminal_with_no_session_named_is_the_default_one(self):
        self.assertEqual(self.call("unset HC_SESSION; hc server stop").returncode, 77)

    def test_a_throwaway_session_named_on_the_command_goes_through(self):
        self.assertEqual(self.call("HC_SESSION=shep321try hc server stop").returncode, 0)
        self.assertEqual(self.call("HC_SESSION=shep321try hc server restart").returncode, 0)
        self.assertEqual(self.ran(), ["hc HC_SESSION=shep321try server stop", "hc HC_SESSION=shep321try server restart"])

    def test_protected_sessions(self):
        for line in ("hc server restart", "hc --json server stop", "herdr-core server stop",
                     "HC_SESSION=default hc server stop",
                     "unset HC_SESSION; hc server stop", "HC_SESSION=mine hc server stop", "hc update",
                     "hc update --version 0.2.0", "HC_SESSION=x hc update"):
            with self.subTest(line):
                self.assertEqual(self.call(line, session="mine").returncode, 77)
        self.assertEqual(self.ran(), [])

    def test_a_live_socket_named_outright_is_refused_even_with_a_throwaway_session(self):
        live = "/h/.local/state/herdr-core/default/default.sock"
        for line in (f"HC_SESSION=try HC_SOCKET={live} hc server stop", "HC_SESSION=try HC_SOCKET=/x/mine.sock hc server stop",
                     'HC_SESSION=try HC_SOCKET="$HC_TERMINAL_SOCKET" hc server stop'):
            with self.subTest(line):
                self.assertEqual(self.call(line, session="mine", HC_TERMINAL_SOCKET="/x/term.sock").returncode, 77)
        self.assertEqual(self.ran(), [])
        self.assertEqual(self.call("HC_SESSION=try HC_SOCKET=/tmp/try.sock hc server stop").returncode, 0)

    def test_launchd(self):
        refused = ("launchctl bootout gui/501/dev.shepherdr.service", "launchctl kickstart -k gui/501/dev.shepherdr.service",
                   "launchctl unload /h/Library/LaunchAgents/dev.shepherdr.service.plist", "launchctl stop dev.shepherdr.service",
                   "launchctl kill TERM gui/501/application.dev.herdr.app.1.2", "launchctl disable gui/501/dev.shepherdr.service",
                   "launchctl remove dev.shepherdr.service")
        for line in refused:
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 77)
        self.assertEqual(self.ran(), [])
        for line in ("launchctl list", "launchctl print gui/501/dev.shepherdr.service", "launchctl kickstart gui/501/com.example.x",
                     "launchctl bootout gui/501/com.example.mine", "launchctl unload /h/shepherdr/worktrees/x/com.example.plist",
                     "launchctl kickstart gui/501/dev.shepherdr.service"):
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 0, line)

    def test_everyday_hc_goes_through(self):
        for line in ("hc ls", "hc run --bg --name x -- claude", "hc wait x --timeout 600", "hc kill x", "hc server status",
                     "hc server --help", "hc update --help", "hc read x --lines 400"):
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 0, line)
        self.assertEqual(len(self.ran()), 8)

    def test_services_and_processes(self):
        refused = ("systemctl --user stop hc-serve-02a62dc5.service", "systemctl --user restart shepherdr.service",
                   "systemctl --user kill hc-hold-9a76bbbf.service", "pkill -f herdr-core", "pkill hc",
                   "killall herdr-core", "pkill -f 'bun service/main.ts'")
        for line in refused:
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 77)
        self.assertEqual(self.ran(), [])
        for line in ("systemctl --user status shepherdr.service", "systemctl --user list-units", "pkill -f 'vite preview'",
                     "systemctl --user stop my-own.service"):
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 0)

    def test_installer_on_the_live_home(self):
        for line in ("shepherdr update", "shepherdr install --yes", "shepherdr uninstall", "shepherdr migrate --rollback",
                     "shepherdr web serve-from vm", "shepherdr secrets move-to vm"):
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 77)
        for line in ("shepherdr install --root /tmp/x", "shepherdr update --dry-run", "shepherdr doctor", "shepherdr version",
                     "shepherdr web status", "shepherdr where"):
            with self.subTest(line):
                self.assertEqual(self.call(line).returncode, 0)

    def test_nested_guard_and_rc_files_putting_the_real_one_first_again(self):
        # a second launch inside the first (or an rc file prepending the real folder) still finds the real one
        r = self.call(f'PATH="{self.dir}:{self.dir}:$PATH" hc ls')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.ran(), ["hc HC_SESSION=default ls"])


class Launch(unittest.TestCase):
    def source(self, name):
        with open(os.path.join(ROOT, "mods", "tasks", "bin", "herdr_task", name)) as f:
            return f.read()

    def test_every_task_agent_starts_guarded(self):
        self.assertIn("in_shell(guard_argv(codex_no_login(cmd)))", self.source("launch.py"))

    def test_codex_runs_its_commands_without_a_login_shell(self):
        # a login shell reads the person's profile, which puts the real hc ahead of the guard again
        off = ["-c", "allow_login_shell=false"]
        self.assertEqual(guard.codex_no_login(["codex", "--no-daemon", "hi"]), ["codex", *off, "--no-daemon", "hi"])
        self.assertEqual(guard.codex_no_login(["/x/codex", "resume", "S1"]), ["/x/codex", *off, "resume", "S1"])
        once = guard.codex_no_login(["codex", "x"])
        self.assertEqual(guard.codex_no_login(once), once)
        self.assertEqual(guard.codex_no_login(["env", "A=1", "codex"]), ["env", "A=1", "codex", *off])
        self.assertEqual(guard.codex_no_login(["claude", "--resume", "codex"]), ["claude", "--resume", "codex"])
        self.assertEqual(guard.codex_no_login(["sh", "-c", "x", "name", "true", "codex"]),
                         ["sh", "-c", "x", "name", "true", "codex", *off])

    def test_a_line_typed_into_a_recovered_shell_is_guarded(self):
        with tempfile.TemporaryDirectory() as t:
            fake = os.path.join(t, "real")
            os.makedirs(fake)
            with open(os.path.join(fake, "hc"), "w") as f:
                f.write("#!/bin/sh\nexit 0\n")
            os.chmod(os.path.join(fake, "hc"), 0o755)
            line = guard.guard_line("/bin/bash", "default", os.path.join(t, "my store")) + "hc server stop"
            r = subprocess.run(["sh", "-c", line], env={"HOME": os.environ["HOME"], "PATH": f"{fake}:/usr/bin:/bin"},
                               stderr=subprocess.PIPE)
            self.assertEqual(r.returncode, 77, r.stderr)
            self.assertTrue(guard.guard_line("/opt/bin/fish", "default", t).startswith("set -x PATH "))
            self.assertEqual(guard.guard_line("/bin/nu", "default", t), "")

    def test_rewritten_when_changed(self):
        with tempfile.TemporaryDirectory() as t:
            d = guard.guard_dir(t)
            with open(os.path.join(d, "guard.sh"), "w") as f:
                f.write("#!/bin/sh\nexec \"$@\"\n")
            guard.guard_dir(t)
            with open(os.path.join(d, "hc")) as f:
                self.assertEqual(f.read(), guard.SCRIPT)


if __name__ == "__main__":
    unittest.main()
