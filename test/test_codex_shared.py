"""The question about Codex's shared background server (SF-283): install and update ask once, doctor says it,
uninstall puts it back. A fake codex on PATH keeps the feature in a file."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import io
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sh = SourceFileLoader("skepr_cli_shared", os.path.join(ROOT, "bin", "skepr")).load_module()

# $D/feature holds true, false or nothing (a Codex without the feature); $D/running: a server runs; $D/calls: what ran
CODEX = """echo "$*" >> "$D/calls"
case "$1 $2" in
  "features list") echo 'apps  stable  true'; [ -s "$D/feature" ] && echo "daemon_auto_start  stable  $(cat "$D/feature")" ;;
  "features disable") [ -e "$D/broken" ] && { echo 'Error: config.toml is read-only' >&2; exit 1; }; echo false > "$D/feature" ;;
  "features enable") echo true > "$D/feature" ;;
  "app-server daemon") [ -e "$D/running" ] || exit 1 ;;
esac
exit 0
"""


class Run:
    def __init__(self, dry=False):
        self.dry, self.notes = dry, []


class CodexShared(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="skepr-shared-")
        self.addCleanup(shutil.rmtree, self.d, True)
        self.codex()
        env = mock.patch.dict(os.environ, {"PATH": self.d + os.pathsep + "/usr/bin:/bin"})
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CODEX_HOME", None)

    def codex(self, feature="true"):
        path = os.path.join(self.d, "codex")
        with open(path, "w") as f:
            f.write(f"#!/bin/sh\nD='{self.d}'\n{CODEX}")
        os.chmod(path, 0o755)
        self.put("feature", feature)

    def put(self, name, text=""):
        with open(os.path.join(self.d, name), "w") as f:
            f.write(text)

    def read(self, name):
        try:
            with open(os.path.join(self.d, name)) as f:
                return f.read()
        except FileNotFoundError:
            return ""

    def ask(self, rec, answer=None, home=True, yes=False, dry=False):
        """answer None: no terminal. -> (what was printed and noted, how often it asked)."""
        r, out, asked = Run(dry), io.StringIO(), []

        def reply(prompt):
            asked.append(prompt)
            if answer is EOFError:
                raise EOFError
            return answer

        with mock.patch.object(sh.sys.stdin, "isatty", lambda: answer is not None, create=True), \
                mock.patch("builtins.input", reply), redirect_stdout(out):
            sh.codex_ask(r, rec, home, yes)
        return out.getvalue() + "\n".join(r.notes), len(asked)

    def changed(self):
        return any(x.startswith(("features disable", "features enable")) for x in self.read("calls").splitlines())

    def test_yes_turns_it_off_through_codex_and_says_what_is_lost(self):
        rec = {}
        out, asked = self.ask(rec, "y")
        self.assertEqual((asked, self.read("feature").strip()), (1, "false"))
        self.assertIn("features disable daemon_auto_start", self.read("calls"))
        self.assertIn("remote control", out)
        self.assertEqual(rec["codex_daemon"], {"off_by_skepr": True, "home": None})
        self.assertNotIn("daemon stop", out)

    def test_a_running_server_is_left_with_the_steps_in_order(self):
        self.put("running")
        out, _ = self.ask({}, "yes")
        self.assertLess(out.index("quit them"), out.index("daemon stop"))
        self.assertLess(out.index("daemon stop"), out.index("codex resume"))
        self.assertNotIn("daemon stop", self.read("calls"))

    def test_no_is_remembered_and_never_asked_again(self):
        rec = {}
        for answer in ("", "n"):
            out, _ = self.ask(rec, answer)
        self.assertEqual(rec["codex_daemon"], {"off_by_skepr": False})
        self.assertFalse(self.changed())
        self.assertEqual(self.ask(rec, "y"), ("", 0))

    def test_without_a_terminal_nothing_changes_and_the_next_run_still_asks(self):
        for kwargs in ({}, {"answer": "y", "yes": True}, {"answer": "y", "dry": True}, {"answer": EOFError}):
            rec = {}
            out, _ = self.ask(rec, **kwargs)
            self.assertIn("codex features disable daemon_auto_start", out)
            self.assertEqual(rec, {})
        self.assertFalse(self.changed())

    def test_nothing_to_ask(self):
        for setup in (lambda: self.codex("false"), lambda: self.codex(""), lambda: os.remove(os.path.join(self.d, "codex"))):
            setup()
            self.assertEqual(self.ask({}, "y"), ("", 0))
            os.environ["PATH"] = self.d
        self.codex()
        self.assertEqual(self.ask({}, "y", home=False), ("", 0))      # a scratch root

    def test_a_codex_that_refuses_is_said_and_not_recorded(self):
        self.put("broken")
        rec = {}
        out, _ = self.ask(rec, "y")
        self.assertIn("read-only", out)
        self.assertEqual(rec, {})

    def put_back(self, rec, dry=False):
        out = io.StringIO()
        with redirect_stdout(out):
            sh.codex_put_back(rec, True, dry)
        return out.getvalue()

    def test_uninstall_turns_it_on_only_if_skepr_turned_it_off_and_it_still_is(self):
        ours = {"codex_daemon": {"off_by_skepr": True, "home": None}}
        for rec, feature in (({}, "false"), ({"codex_daemon": {"off_by_skepr": False}}, "false"), (ours, "true"), (ours, "")):
            self.put("feature", feature)
            self.assertEqual(self.put_back(rec), "")
        self.put("feature", "false")
        self.assertIn("would turn", self.put_back(ours, dry=True))
        self.assertFalse(self.changed())
        self.assertIn("on again", self.put_back(ours))
        self.assertEqual(self.read("feature").strip(), "true")

    def test_uninstall_without_codex_says_the_command(self):
        os.remove(os.path.join(self.d, "codex"))
        os.environ["PATH"] = self.d
        out = self.put_back({"codex_daemon": {"off_by_skepr": True, "home": "/x/codex"}})
        self.assertIn("CODEX_HOME=/x/codex codex features enable daemon_auto_start", out)

    def test_doctor(self):
        out = sh.codex_server_notes(True)
        self.assertIn("is on", out[0])
        self.assertIn("codex features disable daemon_auto_start", out[0])
        self.put("feature", "false")
        self.assertEqual(sh.codex_server_notes(True), ["Codex's shared server is off. To turn it on: "
                                                       "codex features enable daemon_auto_start"])
        self.put("running")
        self.assertIn("codex app-server daemon stop", sh.codex_server_notes(True)[0])
        self.assertEqual(sh.codex_server_notes(False), [])
        for feature in ("",):
            self.put("feature", feature)
            self.assertEqual(sh.codex_server_notes(True), [])


if __name__ == "__main__":
    unittest.main()
