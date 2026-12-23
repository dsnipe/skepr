"""pi and opencode as task agents (SF-125): argv, session, screen detection and the plain-shell false alarm. Fake pi and
opencode on PATH; no real call and no key."""
import home_guard  # noqa: F401  (first: a throwaway home)
import json
import os
import stat
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import clis, launch, revive, settings, tick  # noqa: E402

PI_WORKING = "some output\n\n ⠋ Working (esc to interrupt)\n\n> \n"
PI_401 = "Error: 401 {\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key\"}}\n\n> \n"
OC_LIMIT = "Free usage limit reached\n\n> \n"
OC_ASK = "Permission required\n  Allow once   Allow always   Reject\n"


class Argv(unittest.TestCase):
    def test_pi(self):
        self.assertEqual(settings.argv_for({"agent": "pi", "model": "anthropic/claude-sonnet-5-5", "effort": "medium"}),
                         ["pi", "--approve", "--model", "anthropic/claude-sonnet-5-5", "--thinking", "medium"])
        self.assertEqual(settings.agent_argv("pi"), ["pi", "--approve"])
        self.assertEqual(settings.argv_model(["pi", "--model", "anthropic/x:high"]), ("anthropic/x", "high"))
        self.assertEqual(settings.argv_model(["pi", "--model", "anthropic/x", "--thinking", "low"]), ("anthropic/x", "low"))

    def test_opencode(self):
        self.assertEqual(settings.agent_argv("opencode"), ["opencode", "--auto"])
        self.assertEqual(settings.argv_for({"agent": "opencode"}), ["opencode", "--auto"])
        self.assertEqual(settings.argv_for({"agent": "opencode", "perm": "manual"}), ["opencode"])
        # a model is only chosen on mini, which has no --auto
        self.assertEqual(settings.argv_for({"agent": "opencode", "model": "zai-coding-plan/glm-5.3"}),
                         ["opencode", "mini", "-m", "zai-coding-plan/glm-5.3"])
        self.assertEqual(settings.argv_perm(["opencode", "--auto"]), "auto")
        self.assertEqual(settings.argv_perm(["opencode", "mini"]), "manual")
        self.assertEqual(settings.perm_across("bypassPermissions", "opencode"), "auto")
        self.assertEqual(settings.perm_across("plan", "pi"), "full")

    def test_the_prompt_goes_in_the_right_way(self):
        self.assertEqual(clis.with_message(["opencode", "--auto"], "do it"), ["opencode", "--auto", "--prompt", "do it"])
        self.assertEqual(clis.with_message(["opencode", "mini", "--prompt", "old"], "new"), ["opencode", "mini", "--prompt", "new"])
        self.assertEqual(clis.with_message(["pi", "--model", "a/b"], "do it"), ["pi", "--model", "a/b", "do it"])
        self.assertEqual(clis.with_message(["claude"], "do it"), ["claude", "do it"])

    def test_pi_names_its_session_and_resumes_on_it(self):
        argv, sid = clis.with_session(["pi", "--model", "a/b"])
        self.assertEqual(argv, ["pi", "--model", "a/b", "--session-id", sid])
        self.assertEqual(clis.with_session(argv), (argv, sid))
        self.assertEqual(launch.resume_argv(["pi", "--thinking", "low"], "abc"), ["pi", "--thinking", "low", "--session-id", "abc"])
        self.assertEqual(launch.resume_argv(["opencode", "--auto", "--session", "old"], "ses_1"), ["opencode", "--auto", "--session", "ses_1"])

    def test_extra_flags_are_refused_for_them(self):
        self.assertEqual(settings.FLAGS.clean("pi", ["--foo"]), [])


class Launch(unittest.TestCase):
    def run_launch(self, argv, message, **kw):
        sent = []

        def fake_run(cmd, *a, **k):
            sent.append(cmd)
            return mock.Mock(returncode=0, stdout=json.dumps({"address": "t7"}), stderr="")
        s = mock.Mock()
        s.key.return_value = "k#1"
        task = {"id": 1, "agents": []}
        with mock.patch.object(launch, "run", fake_run), mock.patch.object(launch, "agent_name", return_value="sf-1"), \
                mock.patch.object(launch, "coordinator_tab", return_value=None), mock.patch.object(launch, "track"), \
                mock.patch.object(launch, "folder_for", return_value="/w"), mock.patch.object(launch, "own_argv", side_effect=lambda a, f=None: a):
            a = launch.launch(s, task, argv, "sp1", message, **kw)
        return a, sent[0]

    def test_opencode_gets_its_prompt_as_a_flag_and_its_kind_as_a_label(self):
        a, cmd = self.run_launch(["opencode", "--auto"], "the brief")
        line = json.dumps(cmd)
        self.assertIn("herdr.agent=opencode", line)
        self.assertIn('"--prompt", "the brief"', line)
        self.assertEqual(a["agent"], "opencode")

    def test_pi_starts_on_a_session_of_its_own(self):
        a, cmd = self.run_launch(["pi", "--model", "a/b"], "the brief")
        self.assertTrue(a["session"])
        self.assertIn("--session-id", cmd)
        self.assertEqual(cmd[cmd.index("--session-id") + 1], a["session"])
        self.assertEqual(cmd[-1], "the brief")
        self.assertEqual(a["argv"], ["pi", "--model", "a/b"])


class Revive(unittest.TestCase):
    """The agent kind is recognized, so a running pi or opencode is no plain shell with a lost session."""

    def test_kinds(self):
        self.assertEqual(revive.kind_of("/opt/homebrew/bin/pi"), "pi")
        self.assertEqual(revive.kind_of("opencode"), "opencode")
        self.assertEqual(revive.base_argv(["pi", "--model", "a/b", "--session-id", "x", "the brief"]), ("pi", ["pi", "--model", "a/b"]))
        self.assertEqual(revive.base_argv(["opencode", "mini", "-m", "p/m", "--session", "s", "--prompt", "brief"]),
                         ("opencode", ["opencode", "mini", "-m", "p/m"]))
        self.assertEqual(revive.base_argv(["sh", "-c", "x", "--", "opencode", "--auto", "--prompt", "brief"])[0], "opencode")

    def test_resume(self):
        self.assertEqual(revive.resume_argv("pi", ["pi"], "u1", "go on"), ["pi", "--session-id", "u1", "go on"])
        self.assertEqual(revive.resume_argv("opencode", ["opencode", "--auto"], "ses_9", "go on"),
                         ["opencode", "--auto", "--session", "ses_9", "--prompt", "go on"])

    def test_record_of_a_running_pi(self):
        k = {"address": "t1", "pid": 5, "argv": ["sh", "-c", "x", "--", "pi", "--model", "a/b", "--session-id", "u1", "brief"],
             "labels": {"herdr.agent": "pi"}, "status": {"state": "working"},
             "foreground": {"pid": 77, "name": "node", "argv": ["node", "/x/pi"], "cwd": "/w"}}
        rec = revive.record_of(k)
        self.assertEqual((rec["kind"], rec["session"], rec["argv"]), ("pi", "u1", ["pi", "--model", "a/b"]))

    def test_plan_resumes_without_a_log(self):
        k = {"address": "t1", "pid": 9, "state": "live", "argv": ["zsh"], "labels": {"herdr.agent": "opencode"}}
        rec = {"kind": "opencode", "session": "ses_1", "log": None, "argv": ["opencode", "--auto"], "cwd": "/w", "pid": 3, "shell": True}
        with mock.patch.object(revive, "task_of", return_value=None):
            how, argv, _ = revive.plan(k, rec, set())
        self.assertEqual((how, argv[:4]), ("resume", ["opencode", "--auto", "--session", "ses_1"]))


class Screen(unittest.TestCase):
    def test_pi(self):
        self.assertEqual(clis.state("pi", PI_WORKING), "working")
        self.assertIsNone(clis.problem("pi", PI_WORKING))
        self.assertEqual(clis.state("pi", "> \n"), "idle")
        self.assertEqual(clis.problem("pi", PI_401), "pi: the Anthropic key was rejected")
        self.assertIsNone(clis.problem("pi", "Retrying (1/3) in 4s... (esc to cancel)\n401"))  # it is still trying

    def test_opencode(self):
        self.assertEqual(clis.problem("opencode", OC_LIMIT), "opencode: free limit reached")
        self.assertEqual(clis.problem("opencode", "┃  Free usage limit reached.  ┃\n> \n"), "opencode: free limit reached")
        self.assertIsNone(clis.problem("opencode", "We saw Free usage limit reached in the UI.\n> \n"))
        self.assertEqual(clis.state("opencode", OC_ASK), "blocked")
        self.assertEqual(clis.state("opencode", "working  esc interrupt\n"), "working")
        self.assertEqual(clis.problem("opencode", "Error: rate limit exceeded\n"), "opencode: usage limit reached")

    def test_talk_about_errors_is_no_failure(self):
        for text in ("I fixed the 401 handling in the proxy.\n> \n", "$ curl localhost\nHTTP/1.1 429 Too Many Requests\n> \n",
                     "The rate limit docs say unauthorized users wait.\n> \n", "Error: test failed in foo.py line 3\n> \n"):
            self.assertIsNone(clis.problem("pi", text), text)
            self.assertIsNone(clis.problem("opencode", text), text)

    def test_the_last_error_decides(self):
        self.assertEqual(clis.problem("pi", "Error: 401 invalid x-api-key\n\nthen it worked\n> \n"), "pi: the Anthropic key was rejected")

    def test_reasons_fit_a_status_line(self):
        for kind, screen in (("pi", PI_401), ("opencode", OC_LIMIT)):
            self.assertLessEqual(len(clis.problem(kind, screen)), 40)

    def test_overlay_gives_the_screen_status_and_the_reason(self):
        k = {"address": "t1", "state": "live", "labels": {"herdr.agent": "pi"}, "foreground": {"name": "node"}}
        clis._seen.clear()
        with mock.patch.object(clis, "run", return_value=mock.Mock(stdout=PI_401)):
            out = clis.overlay(k)
        self.assertEqual((out["status"]["state"], out["cli_problem"]), ("idle", "pi: the Anthropic key was rejected"))
        clis._seen.clear()
        with mock.patch.object(clis, "run", return_value=mock.Mock(stdout=PI_WORKING)):
            self.assertEqual(clis.overlay(k)["status"]["state"], "working")
        # a plain shell is left as it is
        # hc ls has no foreground: the record is read in full, so an exited agent's old screen says nothing
        clis._seen.clear()
        bare = {"address": "t3", "state": "live", "labels": {"herdr.agent": "opencode"}}
        full = {"address": "t3", "foreground": {"name": "zsh"}, "argv": ["zsh"]}
        with mock.patch.object(clis, "hc_json", return_value=full), mock.patch.object(clis, "run", return_value=mock.Mock(stdout=OC_ASK)):
            self.assertNotIn("status", clis.overlay(bare))
        full["foreground"]["name"] = "opencode"
        with mock.patch.object(clis, "hc_json", return_value=full), mock.patch.object(clis, "run", return_value=mock.Mock(stdout=OC_ASK)):
            self.assertEqual(clis.overlay(bare)["status"]["state"], "blocked")
        shell = {"address": "t2", "state": "live", "labels": {"herdr.agent": "pi"}, "foreground": {"name": "zsh"}}
        self.assertIs(clis.overlay(shell), shell)


class Attention(unittest.TestCase):
    def store(self, task):
        s = mock.Mock()
        s.key.return_value = "k#1"
        s.dirty = False
        return s

    def test_a_rejected_key_is_the_reason_and_goes_when_it_works_again(self):
        t = {"state": "running"}
        s = self.store(t)
        with mock.patch.object(tick, "live_agents", return_value=[{"cli_problem": "pi: the Anthropic key was rejected"}]):
            tick.cli_attention(s, t)
        self.assertEqual(t["attention"], "pi: the Anthropic key was rejected.")
        with mock.patch.object(tick, "live_agents", return_value=[{}]):
            tick.cli_attention(s, t)
        self.assertNotIn("attention", t)

    def test_someone_elses_attention_stays(self):
        t = {"state": "running", "attention": "Waits for you."}
        with mock.patch.object(tick, "live_agents", return_value=[{"cli_problem": "pi: usage limit reached"}]):
            tick.cli_attention(self.store(t), t)
        self.assertEqual(t["attention"], "Waits for you.")


class Reviewer(unittest.TestCase):
    def test_pi_reads_only_and_opencode_never_reviews(self):
        cmd = settings.reviewer_command("pi", "anthropic/claude-sonnet-5-5", "high")
        self.assertIn("--tools read,grep,find,ls", cmd)
        self.assertIn("--no-extensions", cmd)
        self.assertNotIn("bash", cmd.replace("--no-", ""))
        self.assertIsNone(settings.reviewer_command("opencode", "p/m", None))
        self.assertIn("--no-approve", cmd)
        self.assertTrue(launch.helper_hc(["hc", "run", "--bg", "--name", "sf-1-review", "--label", "herdr.agent=pi", "--", "pi", "--tools",
                                          "read,grep,find,ls", "--no-extensions", "--no-mcp", "--no-approve", "--model", "a/b", "Read ./r.md"]))
        self.assertFalse(launch.helper_hc(["hc", "run", "--bg", "--name", "sf-1-review", "--", "pi", "--tools", "read,bash", "x"]))


class Models(unittest.TestCase):
    def fake(self, name, body):
        d = tempfile.mkdtemp()
        p = os.path.join(d, name)
        with open(p, "w") as f:
            f.write("#!/bin/sh\n" + body)
        os.chmod(p, os.stat(p).st_mode | stat.S_IXUSR)
        return d

    def test_lists_come_from_the_clis(self):
        pi = self.fake("pi", "printf 'provider  model  context  max-out  thinking  images\\nanthropic  claude-x  1M  64K  yes  yes\\nopenai  gpt-y  1M  64K  no  yes\\n'\n")
        oc = self.fake("opencode", "printf 'zai-coding-plan/glm-5.3\\nanthropic/claude-x\\n'\n")
        with mock.patch.dict(os.environ, {"PATH": f"{pi}:{oc}:/usr/bin:/bin"}):
            self.assertEqual(settings.agent_models("pi")["models"][0], {"id": "anthropic/claude-x", "efforts": list(clis.PI_LEVELS)})
            self.assertEqual(settings.agent_models("pi")["models"][1]["efforts"], [])
            self.assertEqual([m["id"] for m in settings.agent_models("opencode")["models"]], ["zai-coding-plan/glm-5.3", "anthropic/claude-x"])

    def test_opencode_session_from_its_list(self):
        seen = os.path.join(tempfile.mkdtemp(), "argv.txt")
        oc = self.fake("opencode", f"echo \"$@\" > {seen}\necho '[{{\"id\":\"ses_abc\"}}]'\n")
        with mock.patch.dict(os.environ, {"PATH": f"{oc}:/usr/bin:/bin"}):
            self.assertEqual(clis.session_of_agent("opencode", ["opencode"], "/tmp"), ("ses_abc", None))
        with open(seen) as f:
            self.assertEqual(f.read().strip(), "session list --format json --max-count 1")


if __name__ == "__main__":
    unittest.main()
