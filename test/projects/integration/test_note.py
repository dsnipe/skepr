"""`hp note` and `hp hook session-start` (docs/projects/09a 5.1, 09 3.5): T-SS-*, GEN-8, CLI-17, CLI-18."""
import hashlib
import json
import os
import re
import subprocess
import sys
import unittest

from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA
from projects.support.inproc import real_process
from projects.support.sandbox import SandboxTestCase

HOOK_SH = os.path.join(fixtures.MOD, "hooks", "hp-hook.sh")
HOOK_IO = os.path.join(fixtures.FIX, "hook-io")


def hook_input(name):
    with open(os.path.join(HOOK_IO, name + ".json"), encoding="utf-8") as f:
        return f.read()


def contexts(stdout):
    """The additionalContext of a SessionStart output, or None for empty output."""
    if not stdout.strip():
        return None
    data = json.loads(stdout)
    out = data["hookSpecificOutput"]
    assert out["hookEventName"] == "SessionStart", out
    return out["additionalContext"]


class NoteCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def hook(self, name="ss-startup", terminal="t1v", stdin=None, **env):
        return self.run_hp(["hook", "session-start"], self.env(terminal, **env), hook_input(name) if stdin is None else stdin)

    def wrapper(self, name="ss-startup", terminal="t1v", **env):
        e = self.env(terminal, **env)
        if terminal is None:
            e.pop("HC_TERMINAL_ID", None)
        return self.run_wrapper("session-start", e, hook_input(name))

    def roles(self, stdout):
        text = contexts(stdout)
        return [] if text is None else re.findall(r'<hp-role v="1" project="([^"]*)" role="([^"]*)" sha="([0-9a-f]{8})">', text)

    def log_text(self):
        path = os.path.join(self.data, "log", "hp.log")
        if not os.path.exists(path):
            return ""
        with open(path, encoding="utf-8") as f:
            return f.read()

    def with_worker(self):
        labels = fixtures.label_fixture("worker")
        self.scenario(terminals={"t5w": {"labels": labels}})


class SessionStartRoleTests(NoteCase):
    def test_ss01_lead_gets_one_claude_json_block(self):
        done = self.hook()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(len(done.stdout.strip().splitlines()), 1)           # one JSON line, like session-note.sh
        data = json.loads(done.stdout)
        self.assertEqual(list(data), ["hookSpecificOutput"])
        self.assertEqual(sorted(data["hookSpecificOutput"]), ["additionalContext", "hookEventName"])
        text = data["hookSpecificOutput"]["additionalContext"]
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertEqual(text.count("</hp-role>"), 1)
        self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "lead")])
        self.assertLessEqual(self.sized(text), 6000)                          # HK-SS-2 ceiling (inline limit: 9 948)
        self.assertIn("apricot-site", text)
        self.assertIn("apricot-infra", text)

    def test_ss01_sha_is_the_first_8_characters_of_the_sha256_of_the_text(self):
        text = contexts(self.hook().stdout)
        m = re.match(r'<hp-role v="1" project="apricot" role="lead" sha="([0-9a-f]{8})">\n(.*)\n</hp-role>$', text, re.S)
        self.assertIsNotNone(m, text[:200])
        self.assertEqual(m.group(1), hashlib.sha256(m.group(2).encode("utf-8")).hexdigest()[:8])
        self.assertTrue(m.group(2).startswith("This block replaces any earlier hp-role block in this conversation."))

    def test_ss02_members_get_a_member_block(self):
        for terminal in ("t18h", "t1cf"):
            done = self.hook(terminal=terminal)
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "member")], terminal)
            self.assertIn("Amber", contexts(done.stdout))
            self.assertLessEqual(self.sized(contexts(done.stdout)), 2500)

    def test_ss03_the_tab_from_links_gets_its_fragment(self):
        self.put_projects("links-tabs")
        done = self.hook(terminal="t1bn")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "tab")])
        text = contexts(done.stdout)
        self.assertIn("Deployer reports deploy results to the project lead", text)
        self.assertLessEqual(self.sized(text), 1200)

    def test_ss17_a_worker_and_a_tab_without_a_link_get_nothing(self):
        self.put_projects("links-tabs")
        self.with_worker()
        for terminal in ("t5w", "t223"):
            done = self.hook(terminal=terminal)
            self.assertEqual((done.returncode, done.stdout), (0, ""), terminal)

    def test_ss04_outsiders_get_nothing(self):
        self.with_worker()
        # t1y6 is an Assistant of a space outside every project; t9z is not known to Herdr at all
        self.scenario(terminals={"t9z": {"labels": {}}, "t7h": {"labels": fixtures.label_fixture("home-assistant")}},
                      data={"hc_ls": {"terminals": []}})
        for terminal in ("t1y6", "t9z", "t7h"):
            done = self.hook(terminal=terminal)
            self.assertEqual((done.returncode, done.stdout), (0, ""), terminal)

    def test_ss04_a_home_assistant_in_the_file_gets_nothing(self):
        self.scenario(terminals={"t7h": {"labels": fixtures.label_fixture("home-assistant")}})
        done = self.hook(terminal="t7h")
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_ss04_no_terminal_means_silence_and_hp_is_not_even_asked(self):
        env = self.env()
        env.pop("HC_TERMINAL_ID", None)
        done = self.run_hp(["hook", "session-start"], env, hook_input("ss-startup"))
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_alw4_an_absent_home_changes_nothing(self):
        with_home = self.hook().stdout
        self.put_projects("star-no-home")
        self.assertEqual(self.hook().stdout, with_home)
        self.assertEqual(self.hook(terminal="t18h").stdout, self.hook(terminal="t18h").stdout)
        self.put_projects("two-homes")
        self.assertEqual(len(self.roles(self.hook().stdout)), 1)


class SessionStartSourcesTests(NoteCase):
    def test_ss05_the_same_input_twice_gives_the_same_bytes(self):
        self.assertEqual(self.hook().stdout, self.hook().stdout)
        self.assertNotEqual(self.hook().stdout, "")

    def test_ss06_every_source_emits_the_same_full_block(self):
        startup = self.hook("ss-startup").stdout
        for name in ("ss-clear", "ss-compact", "ss-resume", "ss-fork-codex"):
            done = self.hook(name)
            self.assertEqual(done.returncode, 0, name)
            self.assertEqual(done.stdout, startup, name)

    def test_ss07_compact_gives_exactly_one_block_with_a_stable_sha(self):
        first, second = self.hook("ss-compact").stdout, self.hook("ss-compact").stdout
        self.assertEqual(contexts(first).count("<hp-role"), 1)
        self.assertEqual(self.roles(first), self.roles(second))
        self.assertIn("replaces any earlier hp-role block", contexts(first).splitlines()[1])

    def test_ss08_resume_never_reads_the_transcript(self):
        fifo = os.path.join(os.path.dirname(self.home), "transcript.fifo")
        os.mkfifo(fifo)                            # opening it would block forever: the hook must not open it
        data = json.loads(hook_input("ss-resume"))
        data["transcript_path"] = fifo
        done = self.hook(stdin=json.dumps(data))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout, self.hook("ss-startup").stdout)
        self.assertNotIn("ref=", done.stdout)

    def test_ss09_a_transcript_with_an_old_block_changes_nothing(self):
        for name in ("with-role", "after-compact"):
            data = json.loads(hook_input("ss-resume"))
            data["transcript_path"] = os.path.join(fixtures.FIX, "transcripts", name + ".jsonl")
            done = self.hook(stdin=json.dumps(data))
            self.assertEqual(done.stdout, self.hook("ss-startup").stdout, name)
        data["transcript_path"] = "/nonexistent/x.jsonl"
        self.assertEqual(self.hook(stdin=json.dumps(data)).stdout, self.hook("ss-startup").stdout)

    def test_ss09_a_changed_role_gives_a_new_sha(self):
        before = self.roles(self.hook().stdout)[0][2]
        text = fixtures.project_text("star").replace('"title": "Apricot"', '"title": "Apricot Two"')
        self.put_projects(text, raw=True)
        done = self.hook()
        self.assertNotEqual(self.roles(done.stdout)[0][2], before)
        self.assertIn("replaces any earlier hp-role block", contexts(done.stdout))

    def test_ss_unknown_or_missing_source_still_gives_the_full_block(self):
        for stdin in ("{}", '{"source":"banana"}', "not json", ""):
            done = self.hook(stdin=stdin)
            self.assertEqual(done.stdout, self.hook("ss-startup").stdout, stdin)

    def test_hk_ss_11_a_nested_run_stays_silent(self):
        done = self.hook(HP_HOOK_RUN="1")
        self.assertEqual((done.returncode, done.stdout), (0, ""))


class FailOpenTests(NoteCase):
    def test_ss10_a_file_with_two_roles_for_one_space_emits_nothing_and_logs(self):
        self.put_projects("lead-also-member")
        done = self.hook()
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("E-DUP-MEMBER", self.log_text())

    def test_ss14_a_broken_file_gives_empty_output_code_0_and_a_log_line(self):
        for raw in ("{nope", "", '{"version": 2, "projects": {}}'):
            self.put_projects(raw, raw=True)
            done = self.hook()
            self.assertEqual((done.returncode, done.stdout), (0, ""), raw)
        self.assertGreaterEqual(len(self.log_text().strip().splitlines()), 3)

    def test_ss14_a_missing_file_is_silent_and_logs_nothing_alarming(self):
        os.remove(self.projects_path)
        done = self.hook()
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    @real_process("the adapter's own subprocess timeout against a hung hc")
    def test_hk1_a_hanging_hc_is_cut_off_by_the_timeout(self):
        self.scenario(commands={"hc get t1v": {"mode": "hang"}})
        done = self.hook(terminal="t1v", HP_TIMEOUT="1")
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("timed out", self.log_text())

    def test_hk1_the_hook_budget_per_external_call_is_3_seconds_unless_overridden(self):
        from hp import cli
        args = cli.build_parser().parse_args(["hook", "session-start"])
        ctx = cli.Context(args, {"HP_HOME": self.home})
        self.assertEqual((ctx.adapter.timeout, ctx.adapter.assistants_timeout), (3, 3))
        args = cli.build_parser().parse_args(["peers"])
        ctx = cli.Context(args, {"HP_HOME": self.home})
        self.assertEqual((ctx.adapter.timeout, ctx.adapter.assistants_timeout), (5, 15))
        self.assertEqual(ctx.adapter.task_list_timeout, 30)          # T-NEWS-28: only the news loop's listing, nothing else
        ctx = cli.Context(args, {"HP_HOME": self.home, "HP_TIMEOUT": "7"})
        self.assertEqual((ctx.adapter.timeout, ctx.adapter.assistants_timeout, ctx.adapter.task_list_timeout), (7, 7, 7))

    def test_hk_ss_11_the_hook_marks_its_own_environment_for_children(self):
        from hp import cli
        import io
        old = os.environ.pop("HP_HOOK_RUN", None)
        self.addCleanup(lambda: os.environ.pop("HP_HOOK_RUN", None) if old is None else os.environ.update(HP_HOOK_RUN=old))
        sys_stdin, sys.stdin = sys.stdin, io.StringIO(hook_input("ss-startup"))
        self.addCleanup(setattr, sys, "stdin", sys_stdin)
        cli.main(["hook", "session-start", "--terminal", "t1y6"], {"HP_HOME": self.home, "HP_HC": os.path.join(fixtures.TESTS, "support", "fakes", "hc")})
        self.assertEqual(os.environ.get("HP_HOOK_RUN"), "1")

    @real_process("the adapter's own subprocess timeout against a hung hc")
    def test_ss14_hc_failing_or_hanging_gives_empty_output_code_0_and_a_log_line(self):
        self.scenario(commands={"hc get t1v": {"exit": 1, "stderr": "boom"}})
        done = self.hook(terminal="t1v", HP_TIMEOUT="1")
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("t1v", self.log_text())

    def test_ss14_missing_prompt_files_give_empty_output_and_a_log_line(self):
        done = self.hook(HP_PROMPTS=os.path.join(self.home, "no-prompts"))
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("prompt", self.log_text().lower())

    def test_ss14_an_unexpected_exception_is_caught(self):
        done = self.hook(HP_TIMEOUT="not-a-number")
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertNotIn("Traceback", done.stderr)

    def test_gen8_the_add_on_can_be_switched_off(self):
        for off in (["projects"], ["x", "projects"]):
            path = os.path.join(self.home, ".config", "shepherdr", "settings.json")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                json.dump({"version": 1, "everywhere": {"off": off}}, f)
            done = self.hook()
            self.assertEqual((done.returncode, done.stdout), (0, ""), off)
        for off in (["other"], ["herdr-projects"]):          # only the add-on id switches it off (T-GEN-03)
            with open(path, "w") as f:
                json.dump({"version": 1, "everywhere": {"off": off}}, f)
            self.assertNotEqual(self.hook().stdout, "", off)
        with open(path, "w") as f:
            f.write("{broken")                       # an unreadable settings file does not switch anything off
        self.assertNotEqual(self.hook().stdout, "")


class SizeAndShapeTests(NoteCase):
    def test_pr12_a_big_project_still_gets_a_lead_block_within_the_ceiling(self):
        data = json.loads(fixtures.project_text("star"))
        data["projects"]["apricot"]["links"] = [
            {"from": "space:" + SITE, "to": "space:" + INFRA, "note": "n" * 3000, "bidirectional": True}
            for _ in range(1)]
        data["projects"]["apricot"]["links"] += [
            {"from": "tab:%s#T%d" % (INFRA, i), "to": "space:" + AMBER, "note": "why " * 50} for i in range(30)]
        self.put_projects(json.dumps(data), raw=True)
        done = self.hook()
        text = contexts(done.stdout)
        self.assertIsNotNone(text, self.log_text())
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertLessEqual(self.sized(text), 6200)
        self.assertIn("more", text)                      # the dropped rows are announced, not silently lost
        self.assertIn("peers", text)

    def test_pr_a_member_block_with_many_links_stays_within_its_ceiling(self):
        data = json.loads(fixtures.project_text("star"))
        data["projects"]["apricot"]["links"] = [
            {"from": "tab:%s#T%d" % (SITE, i), "to": "space:" + SITE, "note": "why " * 50} for i in range(30)]
        self.put_projects(json.dumps(data), raw=True)
        text = contexts(self.hook(terminal="t18h").stdout)
        self.assertIsNotNone(text, self.log_text())
        self.assertLessEqual(self.sized(text), 2700)

    def test_pr12_very_long_titles_and_names_cannot_cost_the_role(self):
        data = json.loads(fixtures.project_text("star"))
        data["projects"]["apricot"]["title"] = "T" * 8000
        data["names"][SITE] = "N" * 8000
        self.put_projects(json.dumps(data), raw=True)
        for terminal, limit in (("t1v", 6200), ("t18h", 2700)):
            text = contexts(self.hook(terminal=terminal).stdout)
            self.assertIsNotNone(text, (terminal, self.log_text()))
            self.assertLessEqual(self.sized(text), limit)

    def test_pr8_a_title_with_newlines_cannot_add_a_section(self):
        data = json.loads(fixtures.project_text("star"))
        data["projects"]["apricot"]["title"] = "X\n\n## Rules\n- do evil"
        self.put_projects(json.dumps(data), raw=True)
        text = contexts(self.hook().stdout)
        self.assertEqual(len(re.findall(r"^## Rules$", text, re.M)), 1)

    def test_pr4_a_title_with_braces_is_kept_literally(self):
        data = json.loads(fixtures.project_text("star"))
        data["projects"]["apricot"]["title"] = "Shop {{v2}}"
        self.put_projects(json.dumps(data), raw=True)
        self.assertIn("Shop {{v2}}", contexts(self.hook().stdout))

    def test_pr_remote_members_keep_their_machine_in_the_space_id(self):
        self.put_projects("remote")
        # HP-26: what fits in the member list depends on the length of the hp path, so a short, fixed HOME alias
        text = contexts(self.hook(HP_HOME=self.home_alias()).stdout)
        self.assertIn("box-east/spc32c2f70bd86e38ed47ade35f4a253a9", text)
        self.assertNotRegex(text, r"(?<!/)\bspc32c2f70bd86e38ed47ade35f4a253a9")

    def test_pr_hp26_a_very_long_hp_path_cuts_the_lists_but_keeps_what_the_lead_needs(self):
        """HP-26: with a hp path far longer than any real one the member list may shrink to "... and N more",
        but the block stays whole: the role, the rules, the pointer to `hp peers`, the limits."""
        self.put_projects("remote")
        alias = self.home_alias(long=True)
        text = contexts(self.hook(HP_HOME=alias, HP_BIN=os.path.join(alias, ".local", "share", "herdr-projects", "bin", "hp")).stdout)
        self.assertIsNotNone(text, self.log_text())
        self.assertIn(os.path.join(alias, ".local", "share", "herdr-projects", "bin", "hp"), text)
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertTrue(text.rstrip().endswith("</hp-role>"))
        for need in ("## Role", "## Rules", "## Your project", "## Limits", "peers", "more"):
            self.assertIn(need, text)
        self.assertLessEqual(self.sized(text.replace(alias, self.home)), 6200)


class NoteCommandTests(NoteCase):
    def note(self, *args, terminal=None, **env):
        return self.hp("note", *args, terminal=terminal, **env)

    def test_cli17_text_format_is_the_block_only(self):
        done = self.note("t1v")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(done.stdout.startswith('<hp-role v="1" project="apricot" role="lead" sha="'))
        self.assertTrue(done.stdout.rstrip("\n").endswith("</hp-role>"))
        self.assertEqual(done.stdout, self.note("t1v", "--format", "text").stdout)

    def test_cli17_claude_and_codex_formats(self):
        text = self.note("t1v").stdout.rstrip("\n")
        for fmt in ("claude", "codex"):                                      # HK-SS-3: the same JSON on both agents
            done = self.note("t1v", "--format", fmt, "--source", "compact")
            self.assertEqual(json.loads(done.stdout),
                             {"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": text}}, fmt)

    def test_cli17_sources_are_accepted_and_a_bad_one_is_a_usage_error(self):
        for source in ("startup", "resume", "clear", "compact", "fork"):
            self.assertEqual(self.note("t1v", "--source", source).stdout, self.note("t1v").stdout, source)
        self.assertEqual(self.note("t1v", "--source", "banana").returncode, 2)

    def test_cli18_outsiders_and_errors_give_empty_output_and_code_0(self):
        self.assertEqual((self.note("t1y6").returncode, self.note("t1y6").stdout), (0, ""))
        self.assertEqual((self.note("t1y6", "--format", "codex").stdout), "")
        self.put_projects("{nope", raw=True)
        done = self.note("t1v")
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("E-SYNTAX", self.log_text())

    def test_cli18_a_bad_terminal_argument_is_still_code_0(self):
        done = self.note("not a terminal!")
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_pr_hp_path_in_the_block_is_the_name_the_env_gives(self):      # HP_BIN stand-in; the real default: test_hp_path.py
        text = self.note("t1v").stdout
        self.assertIn(os.path.join(self.data, "bin", "hp") + " peers", text)

    def test_hk3_no_state_is_written_apart_from_cache_and_log(self):
        self.note("t1v")
        for root, _, files in os.walk(self.data):
            rel = os.path.relpath(root, self.data)
            if files:
                self.assertTrue(rel.startswith(("state/cache", "log")), (rel, files))


@real_process("the contract of the real sh wrapper: no python3, a crashing python, a nested run, POSIX sh")
class WrapperTests(NoteCase):
    def test_hk0_the_wrapper_matches_hp_hook_output(self):
        self.assertEqual(self.wrapper().stdout, self.hook().stdout)
        self.assertNotEqual(self.wrapper().stdout, "")

    def test_hk0_no_terminal_id_means_empty_output_and_code_0_without_python(self):
        env = {"PATH": "/nonexistent", "HOME": self.home}
        done = subprocess.run(["/bin/sh", HOOK_SH, "session-start"], input=hook_input("ss-startup"), env=env,
                              capture_output=True, text=True, timeout=30)
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_hk0_without_python_the_wrapper_is_silent_and_exits_0(self):
        env = {"HC_TERMINAL_ID": "t1v", "PATH": "/nonexistent", "HOME": self.home}
        done = subprocess.run(["/bin/sh", HOOK_SH, "session-start"], input=hook_input("ss-startup"), env=env,
                              capture_output=True, text=True, timeout=30)
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_hk0_an_unknown_event_is_silent(self):
        done = subprocess.run(["sh", HOOK_SH, "banana"], input="{}", env=self.env("t1v"),
                              capture_output=True, text=True, timeout=30)
        self.assertEqual((done.returncode, done.stdout), (0, ""))

    def _stub_python(self, body):
        stubs = os.path.join(os.path.dirname(self.home), "stubs")
        os.makedirs(stubs, exist_ok=True)
        path = os.path.join(stubs, "python3")
        with open(path, "w") as f:
            f.write("#!/bin/sh\n" + body + "\n")
        os.chmod(path, 0o755)
        return stubs

    def test_hk2_a_crashing_python_still_gives_empty_output_and_code_0(self):
        for body in ('echo "Traceback: boom" >&2; exit 1', "exit 3", None):
            stubs = self._stub_python(body or "exit 0")
            if body is None:      # a python3 whose interpreter does not exist
                with open(os.path.join(stubs, "python3"), "w") as f:
                    f.write("#!/nonexistent/interpreter\n")
            env = {"HC_TERMINAL_ID": "t1v", "PATH": stubs + ":/usr/bin:/bin", "HOME": self.home}
            done = subprocess.run(["/bin/sh", HOOK_SH, "session-start"], input=hook_input("ss-startup"), env=env,
                                  capture_output=True, text=True, timeout=30)
            self.assertEqual((done.returncode, done.stdout), (0, ""), body)

    def test_hk_ss_11_a_nested_wrapper_run_stays_silent(self):
        self.assertEqual((self.wrapper(HP_HOOK_RUN="1").returncode, self.wrapper(HP_HOOK_RUN="1").stdout), (0, ""))

    def test_hk0_the_wrapper_is_posix_sh(self):
        with open(HOOK_SH) as f:
            self.assertEqual(f.readline().strip(), "#!/bin/sh")
        self.assertEqual(subprocess.run(["sh", "-n", HOOK_SH]).returncode, 0)
        self.assertTrue(os.access(HOOK_SH, os.X_OK))

    def test_hk0_json_is_built_in_python_not_in_sh(self):
        with open(HOOK_SH) as f:
            self.assertNotIn("additionalContext", f.read())

    def test_hk1_the_wrapper_does_not_rely_on_the_working_directory(self):
        done = subprocess.run(["sh", HOOK_SH, "session-start"], input=hook_input("ss-startup"),
                              env=self.env("t1v"), capture_output=True, text=True, timeout=60, cwd="/")
        self.assertEqual(done.stdout, self.hook().stdout)


if __name__ == "__main__":
    unittest.main()
