"""HP-46: the tests run `hp` and its hook wrapper inside the test process (test/projects/support/inproc.py). These tests hold that
play against the real thing: the same call through the real `sh hooks/hp-hook.sh` and through the play gives the same exit
code and outputs, in both test modes. The rest of the real wrapper's contract (no python3, a crashing python, exit 2 from a
stub) is in test_note.WrapperTests, test_pretool.WrapperTests and test_userprompt, which always start processes.
"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import unittest
from unittest import mock

from projects.integration.test_userprompt import tag
from projects.support import inproc
from projects.support.tiers import full_only
from projects.support.sandbox import FAKES, SandboxTestCase


def send(command):
    return json.dumps({"hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": command}})


def prompt(text):
    return json.dumps({"hook_event_name": "UserPromptSubmit", "prompt": text})


START = json.dumps({"hook_event_name": "SessionStart", "source": "startup"})
REAL_SH = "runs the real sh wrapper to compare it with the play (touching hooks/ or test/projects/support: run this module)"


class ContractCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def both(self, event, stdin, terminal="t18h", **env):
        """The real wrapper's answer, after checking that the play gives the same one."""
        e = self.env(terminal, **env)
        if terminal is None:
            e.pop("HC_TERMINAL_ID", None)
        real = subprocess.run(["sh", inproc.HOOK_SH, event], input=stdin, env=e, capture_output=True, text=True, timeout=60)
        played = inproc.play_wrapper(self, event, e, stdin)
        self.assertEqual((played.returncode, played.stdout, played.stderr), (real.returncode, real.stdout, real.stderr))
        return real


class WrapperAndPlayAgree(ContractCase):
    @full_only(REAL_SH)
    def test_a_member_session_start(self):
        self.assertIn("hp-role", self.both("session-start", START).stdout)

    @full_only(REAL_SH)
    def test_a_refused_send_and_an_allowed_one(self):
        self.assertIn("deny", self.both("pre-tool-use", send("hc send t229 hello")).stdout)
        self.assertEqual(self.both("pre-tool-use", send("ls")).stdout, "")

    @full_only(REAL_SH)
    def test_a_nested_run_silences_only_the_session_start(self):
        self.assertEqual(self.both("session-start", START, HP_HOOK_RUN="1").stdout, "")
        self.assertIn("deny", self.both("pre-tool-use", send("hc send t229 hello"), HP_HOOK_RUN="1").stdout)

    @full_only(REAL_SH)
    def test_a_dropped_message_and_a_plain_prompt(self):
        self.assertIn("block", self.both("user-prompt-submit", prompt(tag("t229", "herdr-projects"))).stdout)
        self.assertEqual(self.both("user-prompt-submit", prompt("hello")).stdout, "")

    @full_only(REAL_SH)
    def test_no_terminal_an_unknown_event_and_garbage_input(self):
        self.assertEqual(self.both("session-start", START, terminal=None).stdout, "")
        self.assertEqual(self.both("banana", "{}").stdout, "")
        self.both("user-prompt-submit", "not json")

    @full_only(REAL_SH)
    def test_exit_codes_and_stderr_are_passed_on_the_same_way(self):
        """The same answer of `hp` (a text, a line on stderr, an exit code) through the real script, over a stub `bin/hp`, and
        through the play, over a stub `cli.main`."""
        tree = os.path.join(self._tmp.name, "tree")
        os.makedirs(os.path.join(tree, "hooks"))
        os.makedirs(os.path.join(tree, "bin"))
        script = shutil.copy(inproc.HOOK_SH, os.path.join(tree, "hooks", "hp-hook.sh"))
        e = self.env("t18h")
        for code in (0, 1, 2, 7):
            with open(os.path.join(tree, "bin", "hp"), "w", encoding="utf-8") as f:
                f.write("import sys\nprint('an answer')\nprint('the reason', file=sys.stderr)\nsys.exit(%d)\n" % code)

            def stub(argv, environ, code=code):
                print("an answer")
                print("the reason", file=sys.stderr)
                return code
            for event in inproc.HOOK_EVENTS:
                with self.subTest(event=event, code=code):
                    real = subprocess.run(["sh", script, event], input="{}", env=e, capture_output=True, text=True, timeout=60)
                    with mock.patch("hp.cli.main", stub):
                        played = inproc.play_wrapper(self, event, e, "{}")
                    self.assertEqual((played.returncode, played.stdout, played.stderr), (real.returncode, real.stdout, real.stderr))

    def test_an_uncaught_exception_is_a_traceback_and_exit_1_as_in_a_process(self):
        with mock.patch("hp.cli.main", side_effect=RuntimeError("boom")):
            with mock.patch.dict(os.environ, {inproc.MODE_VAR: "inproc"}):
                done = self.hp("validate")
        self.assertEqual(done.returncode, 1)
        self.assertIn("RuntimeError: boom", done.stderr)

    def test_the_callers_environment_and_streams_come_back(self):
        before = (dict(os.environ), sys.stdin, sys.stdout, sys.stderr, os.environ.get("HP_HOOK_RUN"))
        inproc.play_wrapper(self, "session-start", self.env("t18h"), START)      # the hook sets HP_HOOK_RUN for its children
        self.assertEqual((dict(os.environ), sys.stdin, sys.stdout, sys.stderr, os.environ.get("HP_HOOK_RUN")), before)


class FakeToolAgrees(SandboxTestCase):
    """`fake_tool.respond` and the executable answer alike, and `respond` writes nowhere but into what it returns."""

    CALLS = (["hc", "get", "t1v"], ["hc", "get", "t404"], ["hc", "ls"], ["hc", "ls", "--label", "herdr.projects=loop"],
             ["hc", "run", "--bg", "--label", "herdr.projects=loop", "--", "x"], ["hc", "ls", "--label", "herdr.projects=loop"],
             ["hc", "kill", "t9x"], ["hc", "server", "status"], ["herdr-app", "ls"], ["hc", "banana"], ["herdr-app", "banana"])
    SCENARIOS = ({}, {"data": {"hc_ls": {"terminals": []}}},
                 {"commands": {"hc ls": {"mode": "garbage"}, "herdr-app ls": {"exit": 1, "stderr": "closed"}}})

    def answers(self, run):
        got = []
        for scenario in self.SCENARIOS:
            for json_flag in ([], ["--json"]):
                for name in (self.calls_path, self.calls_path + ".tell.jsonl"):
                    open(name, "w").close()
                self.scenario(**scenario)
                for call in self.CALLS:
                    argv = [os.path.join(FAKES, call[0])] + call[1:] + json_flag
                    done = run(argv, self.env())
                    got.append((call, json_flag, done.returncode, done.stdout, done.stderr))
                got.append((self.calls(), self.tells()))
        return got

    @full_only("starts the real fake executables, hundreds of processes, to compare them with respond()")
    def test_every_built_in_answer_and_scripted_mode(self):
        real = self.answers(lambda argv, env: subprocess.run(argv, env=env, capture_output=True, text=True, timeout=60))
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            played = self.answers(lambda argv, env: inproc.fake_module().respond(argv, env, 60))
        self.assertEqual((out.getvalue(), err.getvalue()), ("", ""))
        self.assertEqual(len(played), len(real))
        for a, b in zip(played, real):
            self.assertEqual(a, b)

    def test_a_delay_past_the_timeout_raises_as_a_process_does(self):
        self.scenario(delays={"hc ls": 5}, commands={"herdr-app ls": {"mode": "hang"}})
        for tool, args in (("hc", ["ls"]), ("herdr-app", ["ls"])):
            with self.subTest(tool=tool), self.assertRaises(subprocess.TimeoutExpired):
                inproc.fake_module().respond([os.path.join(FAKES, tool)] + args, self.env(), 0.05)


class BackgroundProcesses(ContractCase):
    @full_only("waits for a real child process that a slow fake keeps busy for 1.5 s")
    def test_the_sandbox_is_removed_only_after_what_hp_started_has_ended(self):
        """The cause of a flake of test_note.SessionStartSourcesTests: a lead's SessionStart starts a detached
        `hp news --ensure` that writes under DATA/state/news; removing the sandbox under it failed with "Directory not
        empty". The slow fake keeps that child busy past the hook's return, so without the wait it is still alive here."""
        self.scenario(delays={"hc ls --label herdr.projects=loop": 1.5})
        waited = []
        real_wait = inproc._wait

        def wait(child):
            real_wait(child)
            waited.append((child.returncode, os.path.isdir(self.home)))
        with mock.patch.object(inproc, "_wait", wait):
            done = inproc.play_wrapper(self, "session-start", self.env("t1v"), START)
            self.assertIn("hp-role", done.stdout)
            self.doCleanups()
        self.assertEqual(waited, [(0, True)])          # one child, ended normally, while the sandbox was still there
        self.assertFalse(os.path.isdir(self.home))


if __name__ == "__main__":
    unittest.main()
