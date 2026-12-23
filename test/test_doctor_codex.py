"""`shepherdr doctor`'s two Codex rows (SF-104): a live Codex in a Herdr terminal that runs without --no-daemon, and
Codex's background server carrying a terminal's identity. ps and hc are fakes on PATH."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import os
import shutil
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sh = SourceFileLoader("shepherdr_cli_codex", os.path.join(ROOT, "bin", "shepherdr")).load_module()

BIN = "/Users/x/.codex/bin/codex"
DAEMON = f"{BIN} app-server --listen unix:// --analytics-default-enabled --managed-daemon"
UPDATER = f"{BIN} app-server daemon pid-update-loop"
SID = "0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee"


class CodexDaemon(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="shepherdr-codex-")
        self.addCleanup(shutil.rmtree, self.d, True)
        os.makedirs(os.path.join(self.d, "env"))
        self.tool("ps", 'case "$*" in\n  *-axww*) cat "$D/table" ;;\n  *) for p; do :; done; cat "$D/env/$p" 2>/dev/null ;;\nesac\n')
        self.tool("hc", 'echo \'{"labels":{"where":"shop / Designer"}}\'\n')

    def tool(self, name, body):
        path = os.path.join(self.d, name)
        with open(path, "w") as f:
            f.write(f"#!/bin/sh\nD='{self.d}'\n{body}")
        os.chmod(path, 0o755)

    def notes(self, procs, envs=None, proc="/nowhere", home=True):
        """procs: (pid, ppid, tty, command); envs: {pid: {name: value}}."""
        with open(os.path.join(self.d, "table"), "w") as f:
            f.write("".join(f"{p:>6} {pp:>6} {tty:<8} {cmd}\n" for p, pp, tty, cmd in procs))
        cmds = {p: cmd for p, _, _, cmd in procs}
        for pid, env in (envs or {}).items():
            with open(os.path.join(self.d, "env", str(pid)), "w") as f:
                f.write(cmds[pid] + " HOME=/x " + " ".join(f"{k}={v}" for k, v in env.items()) + " TERM=xterm\n")
        with mock.patch.dict(os.environ, {"PATH": self.d + os.pathsep + "/usr/bin:/bin"}), mock.patch.object(sh, "PROC", proc):
            return sh.codex_daemon_notes(home)

    def term(self, tid):
        return {"HC_TERMINAL_ID": tid, "SECRET_TOKEN": "s3cret"}

    def test_a_codex_without_no_daemon_is_named_with_its_restart(self):
        out = self.notes([(10, 1, "ttys001", "codex")], {10: self.term("t37w")})
        self.assertEqual(len(out), 1)
        self.assertIn("t37w (shop / Designer)", out[0])
        self.assertIn("codex --no-daemon resume <id>", out[0])

    def test_a_resumed_one_keeps_its_session_id(self):
        out = self.notes([(10, 1, "ttys001", f"{BIN} resume -m gpt-5 {SID}")], {10: self.term("t2")})
        self.assertIn(f"codex --no-daemon resume {SID}", out[0])

    def test_the_npm_launcher_and_its_binary_are_one_row(self):
        out = self.notes([(10, 1, "ttys001", "node /usr/local/bin/codex"), (11, 10, "ttys001", BIN)],
                         {10: self.term("t2"), 11: self.term("t2")})
        self.assertEqual(len(out), 1)

    def test_what_needs_no_row(self):
        procs = [(10, 1, "ttys001", "codex --no-daemon"), (11, 1, "ttys002", "codex resume --no-daemon abc"),
                 (12, 1, "ttys003", "codex exec 'fix it'"), (13, 1, "ttys004", "codex -m gpt-5 login status"),
                 (14, 1, "??", "codex"), (15, 1, "ttys005", "codex"), (16, 1, "ttys006", "/bin/zsh -c codex"),
                 (17, 1, "ttys007", "claude --model sonnet")]
        envs = {p: self.term(f"t{p}") for p in (10, 11, 12, 13, 14, 16, 17)}      # 15: not in a Herdr terminal
        self.assertEqual(self.notes(procs, envs), [])

    def test_the_server_that_carries_a_terminal(self):
        out = self.notes([(20, 1, "??", DAEMON), (19, 1, "??", UPDATER)],
                         {20: {**self.term("t37w"), "HC_SCOPE": "abc-def", "HC_TERMINAL_SOCKET": "/s.sock"}})
        self.assertEqual(len(out), 1)
        self.assertIn("pid 20", out[0])
        self.assertIn("t37w", out[0])
        self.assertIn("HC_TERMINAL_ID, HC_SCOPE", out[0])
        self.assertIn("codex app-server daemon stop", out[0])
        self.assertNotIn("abc-def", out[0])
        self.assertNotIn("s3cret", out[0])

    def test_a_clean_server_says_nothing(self):
        self.assertEqual(self.notes([(20, 1, "??", DAEMON)], {20: {"HOME": "/x"}}), [])

    def test_linux_reads_proc(self):
        proc = os.path.join(self.d, "proc")
        for pid, env in ((10, {"HC_TERMINAL_ID": "t5"}), (20, {"HC_SCOPE": "zz"})):
            os.makedirs(os.path.join(proc, str(pid)))
            with open(os.path.join(proc, str(pid), "environ"), "wb") as f:
                f.write(b"".join(f"{k}={v}".encode() + b"\0" for k, v in env.items()))
        os.makedirs(os.path.join(proc, "self"))
        out = self.notes([(10, 1, "pts/1", "codex"), (20, 1, "?", DAEMON)], proc=proc)
        self.assertEqual(len(out), 2)
        self.assertIn("t5", out[0])
        self.assertIn("HC_SCOPE", out[1])

    def test_not_for_another_root(self):
        self.assertEqual(self.notes([(10, 1, "ttys001", "codex")], {10: self.term("t2")}, home=False), [])

    def test_no_ps_is_no_row(self):
        with mock.patch.dict(os.environ, {"PATH": os.path.join(self.d, "nothing")}):
            self.assertEqual(sh.codex_daemon_notes(True), [])


if __name__ == "__main__":
    unittest.main()
