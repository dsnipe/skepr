"""The UserPromptSubmit receive filter as a process (docs/projects/09a 5.3): T-UP-01..17, GEN-6, GEN-8, ACC-5a..e."""
import json
import os
import subprocess
import unittest

from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.fixtures import AMBER, HPSPACE, INFRA, MACHINE, SITE
from projects.support.sandbox import SandboxTestCase

HOOK_SH = os.path.join(fixtures.MOD, "hooks", "hp-hook.sh")
HOOK_IO = os.path.join(fixtures.FIX, "hook-io")
STRAY_ROW = {"target": "t229", "machine": MACHINE, "route": None, "how": [], "address": "t229", "space": HPSPACE,
             "space_name": "herdr-projects", "folder": "/x", "template": None, "name": None}
REMOTE_SPACE = "spc32c2f70bd86e38ed47ade35f4a253a9"
REMOTE_WORKER = {"labels": {"herdr.task.space": REMOTE_SPACE, "herdr.space": REMOTE_SPACE, "herdr.tab": "tbc04"}}


def tag(frm, space="", machine=MACHINE, text="hello"):
    return '<herdr-assistant from="%s" machine="%s" space="%s" can-reply="yes">%s</herdr-assistant>' % (frm, machine, space, text)


def hook_input(prompt):
    with open(os.path.join(fixtures.REF, "hook-io", "claude-UserPromptSubmit.input.json"), encoding="utf-8") as f:
        data = json.load(f)
    data["prompt"] = prompt
    return json.dumps(data)


def reason_of(stdout):
    """The reason of a block; asserts the captured shape (README of the hook-io fixtures)."""
    data = json.loads(stdout)
    assert sorted(data) == ["decision", "reason"] and data["decision"] == "block", data
    return data["reason"]


class ReceiveCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def with_data(self, **extra):
        self.scenario(**extra)

    def run_hook(self, prompt, terminal="t1v", wrapper=True, stdin=None, **env):
        e = self.env(terminal, **env)
        if terminal is None:
            e.pop("HC_TERMINAL_ID", None)
        text = hook_input(prompt) if stdin is None else stdin
        return self.run_wrapper("user-prompt-submit", e, text) if wrapper else self.run_hp(["hook", "user-prompt-submit"], e, text)

    def fixture(self, name):
        with open(os.path.join(HOOK_IO, name + ".json"), encoding="utf-8") as f:
            return f.read()

    def assertPassed(self, done):
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)

    def assertDropped(self, done):
        self.assertEqual(done.returncode, 0, done.stderr)
        return reason_of(done.stdout)

    def journal(self, terminal="t1v"):
        path = os.path.join(self.data, "state", "inbox", terminal + ".jsonl")
        if not os.path.exists(path):
            return []
        with open(path, encoding="utf-8") as f:
            return [json.loads(line) for line in f.read().splitlines()]

    def log_lines(self, name="hp.log"):
        path = os.path.join(self.data, "log", name)
        if not os.path.exists(path):
            return []
        with open(path, encoding="utf-8") as f:
            return f.read().splitlines()

    def stray_scenario(self, **extra):
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [STRAY_ROW]}, **extra)


class AllowedTests(ReceiveCase):
    def test_up01_a_member_writing_to_its_lead_passes_and_is_recorded(self):
        done = self.run_hook(None, stdin=self.fixture("ups-tag-ok"))
        self.assertPassed(done)
        self.assertEqual([(e["from_terminal"], e["to_terminal"], e["from_space"]) for e in self.journal()],
                         [("t18h", "t1v", "%s/%s" % (MACHINE, SITE))])
        self.assertEqual(self.journal()[0]["ts"], "2026-11-19T12:00:00Z")

    def test_up01_the_same_through_the_python_entry_point_without_the_wrapper(self):
        self.assertPassed(self.run_hook(tag("t18h", "apricot-site"), wrapper=False))

    def test_up13_a_message_from_home_passes_to_anyone(self):
        home = {"labels": {"herdr.space": fixtures.HOME, "herdr.tab": "tbhome", "herdr.role": "coordinator"}}
        self.scenario(terminals={"t1y6": home})
        self.assertPassed(self.run_hook(tag("t1y6", "Log Relay")))
        self.assertPassed(self.run_hook(tag("t1y6", "Log Relay"), terminal="t18h"))

    def test_up05_a_sender_i_may_write_to_but_who_may_not_write_to_me_passes(self):
        self.put_projects("links-tabs")                                  # Deployer -> lead has a link; lead -> Deployer has none
        self.assertPassed(self.run_hook(tag("t1v", "Amber"), terminal="t1bn"))
        self.assertEqual(self.journal("t1bn")[0]["from_terminal"], "t1v")

    def test_up05_without_the_link_the_same_message_is_dropped(self):
        reason = self.assertDropped(self.run_hook(tag("t1v", "Amber"), terminal="t1bn"))
        self.assertIn("do not let it message", reason)
        self.assertEqual(self.journal("t1bn"), [])

    def test_up06_a_message_from_the_news_loop_passes_even_where_the_rules_would_drop_it(self):
        loop = {"labels": {"herdr.projects": "loop", "herdr.space": HPSPACE, "herdr.tab": "tbloop", "herdr.agent": "x"}}
        self.stray_scenario(terminals={"t7loop": loop})
        self.assertDropped(self.run_hook(tag("t229", "herdr-projects")))
        self.assertPassed(self.run_hook(tag("t7loop", "", text="<herdr-projects-news>x</herdr-projects-news>")))
        self.assertEqual(self.journal()[0]["from_terminal"], "t7loop")

    def test_up19_the_loop_terminal_is_recognised_by_its_label_and_is_not_logged_as_unknown(self):
        # HP-13: the real loop terminal carries only herdr.projects=loop, so it cannot be identified as a tab or an Assistant.
        self.stray_scenario(terminals={"t7loop": {"labels": {"herdr.projects": "loop"}}})
        self.assertPassed(self.run_hook(tag("t7loop", "", text="&lt;herdr-projects-news&gt;x&lt;/herdr-projects-news&gt;")))
        self.assertEqual(self.log_lines("unknown-caller.jsonl"), [])
        self.assertEqual(self.journal()[0]["from_terminal"], "t7loop")

    def test_up19_a_loop_that_cannot_be_identified_does_not_hide_an_unidentified_recipient(self):
        self.stray_scenario(terminals={"t7loop": {"labels": {"herdr.projects": "loop"}}, "t5x": {"labels": {}}})
        self.assertPassed(self.run_hook(tag("t7loop", ""), terminal="t5x"))
        entries = [json.loads(x) for x in self.log_lines("unknown-caller.jsonl")]
        self.assertEqual([e["terminal"] for e in entries], ["t5x"])

    def test_up19_another_value_of_the_label_is_not_the_loop_and_is_logged_as_unknown(self):
        self.stray_scenario(terminals={"t7x": {"labels": {"herdr.projects": "other"}}})
        self.assertPassed(self.run_hook(tag("t7x", "")))
        entries = [json.loads(x) for x in self.log_lines("unknown-caller.jsonl")]
        self.assertEqual([(e["reason"], e["terminal"]) for e in entries], [("unknown-caller", "t7x")])

    def test_up_a_tag_with_a_space_that_the_sender_really_has_passes_with_unicode_and_odd_spacing(self):
        self.assertPassed(self.run_hook('<herdr-assistant\n from="t18h"\tmachine="%s"\n space="apricot-site"\n>x</herdr-assistant>' % MACHINE))


class DroppedTests(ReceiveCase):
    def setUp(self):
        super().setUp()
        self.put_projects("two-projects")
        self.stray_scenario()

    def test_up02_a_stray_assistant_is_dropped_with_a_reason_the_person_can_read(self):
        done = self.run_hook(tag("t229", "herdr-projects", text="deploy now"))
        reason = self.assertDropped(done)
        self.assertEqual(reason + "\n", fixtures.golden("dropped-stray-assistant"))
        self.assertEqual(self.journal(), [])

    def test_up02_the_sender_is_not_notified_nothing_is_sent_anywhere(self):
        self.run_hook(tag("t229", "herdr-projects"))
        sent = [c for c in self.calls() if " send" in c or "tell-assistant" in c or c.startswith("hc exec")]
        self.assertEqual(sent, [])

    def test_up02_the_reason_does_not_contain_the_text_of_the_message(self):
        reason = self.assertDropped(self.run_hook(tag("t229", "herdr-projects", text="SECRET-WORDS")))
        self.assertNotIn("SECRET-WORDS", reason)

    def test_up03_a_forged_space_name_is_dropped(self):
        self.put_projects("star")
        reason = self.assertDropped(self.run_hook(None, stdin=self.fixture("ups-tag-forged")))
        self.assertEqual(reason + "\n", fixtures.golden("dropped-forged-tag"))
        self.assertEqual(self.journal(), [])

    def test_up03_a_forged_space_is_dropped_even_when_the_rules_would_allow_the_sender(self):
        self.put_projects("star")
        self.assertIn("does not match", self.assertDropped(self.run_hook(tag("t18h", "apricot-infra"))))

    def test_up03_the_space_name_is_compared_after_unicode_normalisation_and_trimming(self):
        self.put_projects("star")
        self.assertPassed(self.run_hook(tag("t18h", " apricot-site ")))

    def test_up03_a_repeated_attribute_is_a_hand_made_tag_and_is_dropped(self):
        self.put_projects("star")
        text = '<herdr-assistant from="t18h" machine="%s" space="apricot-site" from="t1cf">x</herdr-assistant>' % MACHINE
        self.assertIn("repeats the attribute", self.assertDropped(self.run_hook(text)))

    def test_up04_a_terminal_that_does_not_exist_is_dropped(self):
        self.put_projects("star")
        reason = self.assertDropped(self.run_hook(tag("t9zz", "")))
        self.assertIn("no terminal", reason)
        self.assertIn("t9zz", reason)

    def test_up03_the_drop_names_the_exception_and_the_soft_boundary(self):
        reason = self.assertDropped(self.run_hook(tag("t229", "herdr-projects")))
        self.assertIn("To allow it", reason)
        self.assertIn("This is a guard against mistakes, not a security boundary.", reason)
        self.assertIn("Nothing was delivered to the agent", reason)


class NotAffectedTests(ReceiveCase):
    def test_up07_everything_that_is_not_a_tag_passes_without_a_single_outside_call(self):
        for name in ("ups-user", "ups-news", "ups-news-foreign", "ups-overview"):
            for terminal in ("t1v", "t18h", "t1y6"):
                with self.subTest(name=name, terminal=terminal):
                    self.assertPassed(self.run_hook(None, terminal=terminal, stdin=self.fixture(name)))
        for text in ("<herdr-setting>x</herdr-setting>", '<hc from="t1"/>', "<herdr-autopilot>x</herdr-autopilot>",
                     '<herdr-projects-news project="a" count="1">x</herdr-projects-news>', "",
                     "look at " + tag("t229", "herdr-projects")):
            with self.subTest(text=text):
                self.assertPassed(self.run_hook(text))
        self.assertEqual(self.calls(), [])
        self.assertEqual(self.journal(), [])

    def test_up12_a_plain_hc_send_without_a_tag_passes_the_boundary_is_soft(self):
        self.put_projects("two-projects")
        self.stray_scenario()
        self.assertPassed(self.run_hook("hello from a stray assistant, no tag"))
        self.assertEqual(self.calls(), [])

    def test_up16_news_for_a_foreign_task_is_not_filtered_either(self):
        self.assertPassed(self.run_hook(None, stdin=self.fixture("ups-news-foreign")))

    def test_up16_the_news_scope_stays_documented_as_unverified(self):
        """HK-UP-10: v1 does not filter <herdr-news>; the recipient is the starting space; O-8 stays open until L-5.4."""
        with open(os.path.join(fixtures.DOCS, "09a-spec-hooks-news.md"), encoding="utf-8") as f:
            spec = f.read()
        for words in ("v1 does **not** filter `<herdr-news>`", "L-5.4", "starting space", "O-8"):
            self.assertIn(words, spec)
        with open(os.path.join(fixtures.DOCS, "09b-spec-install-prompts-ui.md"), encoding="utf-8") as f:
            self.assertIn("`DOC-NEWS-SCOPE` | the `<herdr-news>` scope assumption", f.read())
        data = fixtures.ref("news-recipients.json")
        self.assertIn("unverified", data["unexplained"])
        self.assertEqual(data["tasks_by_starting_space"]["Amber"], {"Amber": 4})


class FailOpenTests(ReceiveCase):
    def setUp(self):
        super().setUp()
        self.put_projects("two-projects")
        self.stray_scenario()
        self.stray = tag("t229", "herdr-projects")

    def test_up10_without_the_file_nothing_is_applied(self):
        os.remove(self.projects_path)
        self.assertPassed(self.run_hook(self.stray))

    def test_up10_a_broken_file_passes_with_a_log_line(self):
        for text in ("{ not json", "", '{"version": 2}'):
            with self.subTest(text=text):
                self.put_projects(text, raw=True)
                self.assertPassed(self.run_hook(self.stray))
        self.assertTrue(any("user-prompt-submit" in line for line in self.log_lines()))
        self.assertEqual(self.journal(), [])

    def test_up10_an_unidentified_sender_passes_with_a_log_entry_q2(self):
        self.stray_scenario(terminals={"t5x": {"labels": {}}})
        self.assertPassed(self.run_hook(tag("t5x", "")))
        entries = [json.loads(x) for x in self.log_lines("unknown-caller.jsonl")]
        self.assertEqual([(e["reason"], e["terminal"]) for e in entries], [("unknown-caller", "t5x")])
        self.assertNotIn("hello", json.dumps(entries))

    def test_up10_policy_deny_for_unknown_callers_does_not_apply_to_receiving_q2(self):
        self.put_projects("unknown-deny")
        self.stray_scenario(terminals={"t5x": {"labels": {}}})
        self.assertPassed(self.run_hook(tag("t5x", "")))

    def test_up10_a_recipient_that_cannot_be_identified_passes(self):
        self.stray_scenario(terminals={"t5x": {"labels": {}}})
        self.assertPassed(self.run_hook(self.stray, terminal="t5x"))

    def test_up10_a_failing_hc_get_passes(self):
        for mode in ({"exit": 1, "stderr": "boom"}, {"mode": "garbage"}):
            with self.subTest(mode=mode):
                self.stray_scenario(commands={"hc get t229": mode})
                self.assertPassed(self.run_hook(self.stray))

    def test_up10_a_tab_whose_name_cannot_be_read_is_not_identified_and_passes(self):
        self.put_projects("star")
        shell = {"labels": {"herdr.space": SITE, "herdr.tab": "tbq"}}          # not in `hc ls` either: no way to name its tab
        self.stray_scenario(terminals={"t5y": shell}, commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        self.assertPassed(self.run_hook(tag("t5y", "")))
        self.assertEqual([json.loads(x)["reason"] for x in self.log_lines("unknown-caller.jsonl")], ["unknown-caller"])

    def test_up10_an_assistant_is_still_identified_without_herdr_app_so_it_is_judged(self):
        """A coordinator label is enough for an Assistant (confidence at least medium): the rules apply (HK-UP-6)."""
        self.stray_scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        self.assertIn("do not let it message", self.assertDropped(self.run_hook(self.stray)))

    @real_process("the adapter's own subprocess timeout against a hung hc")
    def test_up10_a_hanging_tool_passes_within_the_timeout(self):
        self.stray_scenario(commands={"hc get t229": {"mode": "hang"}})
        self.assertPassed(self.run_hook(self.stray, HP_TIMEOUT="0.5"))

    def test_up10_a_tag_without_a_usable_from_or_with_a_header_that_never_closes_passes_with_a_log_line(self):
        for text in ('<herdr-assistant space="x">hi</herdr-assistant>', '<herdr-assistant from="">hi', '<herdr-assistant from="t229',
                     '<herdr-assistant from="../etc/passwd" machine="%s">x' % MACHINE):
            with self.subTest(text=text):
                self.assertPassed(self.run_hook(text))
        self.assertEqual(len(self.log_lines()), 4)
        self.assertEqual(self.journal(), [])

    def test_up10_garbage_hook_input_and_other_prompt_types_pass(self):
        for stdin in ("", "not json", "[]", '{"prompt": 5}', '{"prompt": null}', "{}"):
            with self.subTest(stdin=stdin):
                self.assertPassed(self.run_hook(None, stdin=stdin))

    def test_up10_no_terminal_means_nothing_to_judge(self):
        self.assertPassed(self.run_hook(self.stray, terminal=None))

    def test_gen8_switched_off_everywhere_nothing_is_applied(self):
        os.makedirs(os.path.join(self.home, ".config", "shepherdr"))
        with open(os.path.join(self.home, ".config", "shepherdr", "settings.json"), "w", encoding="utf-8") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        self.assertPassed(self.run_hook(self.stray))
        self.assertEqual(self.calls(), [])

    def test_up14_a_journal_that_cannot_be_written_does_not_stop_the_message(self):
        self.put_projects("star")
        os.makedirs(os.path.join(self.data, "state"))
        with open(os.path.join(self.data, "state", "inbox"), "w", encoding="utf-8") as f:
            f.write("a file where the directory should be")
        self.assertPassed(self.run_hook(tag("t18h", "apricot-site")))
        self.assertTrue(any("inbox" in line for line in self.log_lines()))

    @real_process("the real sh wrapper over a crashing hp")
    def test_up10_the_wrapper_swallows_a_crash_and_a_non_zero_code(self):
        # a stub tree: hooks/hp-hook.sh next to a bin/hp that fails loudly
        import shutil
        import tempfile
        with tempfile.TemporaryDirectory() as tree:
            os.makedirs(os.path.join(tree, "hooks"))
            os.makedirs(os.path.join(tree, "bin"))
            shutil.copy(HOOK_SH, os.path.join(tree, "hooks", "hp-hook.sh"))
            with open(os.path.join(tree, "bin", "hp"), "w", encoding="utf-8") as f:
                f.write("import sys\nprint('half an answer')\nprint('trace', file=sys.stderr)\nsys.exit(2)\n")
            done = subprocess.run(["sh", os.path.join(tree, "hooks", "hp-hook.sh"), "user-prompt-submit"], input="{}",
                                  env=self.env("t1v"), capture_output=True, text=True, timeout=30)
        self.assertEqual((done.returncode, done.stderr), (0, ""))


class RemoteTests(ReceiveCase):
    def setUp(self):
        super().setUp()
        self.put_projects("remote")

    def test_up15_a_remote_sender_named_by_its_core_name_is_the_remote_terminal_not_the_local_one(self):
        # a local t1 is the lead's own terminal; a tag from the remote t1 must not borrow its rights
        local_t1 = {"labels": {"herdr.space": AMBER, "herdr.tab": "tb1", "herdr.role": "coordinator"}}
        self.scenario(terminals={"t1": local_t1, "box-east/t1": {"labels": {"herdr.space": HPSPACE, "herdr.tab": "tbx"}}})
        reason = self.assertDropped(self.run_hook(tag("east-agent/t1", "", machine="east-agent")))
        self.assertIn("do not let it message", reason)
        self.assertIn("hc get box-east/t1", self.calls())
        self.assertNotIn("hc get t1", self.calls())

    def test_up15_the_link_name_form_and_the_core_name_form_resolve_to_the_same_remote_worker(self):
        self.scenario(terminals={"box-east/t1": REMOTE_WORKER})
        for frm in ("east-agent/t1", "box-east/t1"):
            with self.subTest(frm=frm):
                self.assertPassed(self.run_hook(tag(frm, "", machine="east-agent")))
        self.assertEqual({e["from_terminal"] for e in self.journal()}, {"box-east/t1"})

    def test_up15_a_route_form_is_tried_as_written(self):
        self.scenario(terminals={"box-east>far/t3": REMOTE_WORKER},
                      data={"machines_reach": {"machines": [{"route": None, "core": {"name": MACHINE}},
                                                            {"route": "box-east>far", "core": {"name": "far-box"}}]}})
        self.run_hook(tag("box-east>far/t3", "", machine="far-box"))
        self.assertIn("hc get box-east>far/t3", self.calls())

    def test_up15_a_machine_that_cannot_be_mapped_passes_with_a_log_line(self):
        self.assertPassed(self.run_hook(tag("elsewhere/t1", "", machine="elsewhere")))
        self.assertTrue(any("elsewhere" in line for line in self.log_lines()))
        self.assertEqual(self.journal(), [])

    def test_up15_without_the_machines_list_a_remote_sender_passes_with_a_log_line(self):
        self.scenario(commands={"herdr-task machines reach": {"exit": 1, "stderr": "no"}})
        self.assertPassed(self.run_hook(tag("east-agent/t1", "", machine="east-agent")))

    def test_up15_on_the_remote_side_both_names_of_the_machine_mean_local(self):
        # HP_MACHINE is the link name the Mac uses; the core there calls itself east-agent
        self.put_projects("remote-side")
        local_t1 = {"labels": {"herdr.task.space": REMOTE_SPACE, "herdr.space": REMOTE_SPACE, "herdr.tab": "tbc04"}}
        local_t2 = {"labels": {"herdr.space": REMOTE_SPACE, "herdr.tab": "tbc05", "herdr.role": "coordinator"}}
        self.scenario(terminals={"t1": local_t1, "t2": local_t2},
                      data={"hc_server_status": {"core": {"name": "east-agent"}},
                            "machines_reach": {"machines": [{"route": None, "core": {"name": "east-agent"}}]}})
        for machine in ("east-agent", "box-east"):
            with self.subTest(machine=machine):
                self.assertPassed(self.run_hook(tag("t1", "", machine=machine), terminal="t2", HP_MACHINE="box-east"))
        self.assertIn("hc get t1", self.calls())


class OpenItemTests(ReceiveCase):
    def test_up17_a_message_that_never_ran_the_hook_leaves_no_record_so_the_reply_is_refused_with_the_hint(self):
        """O-2 (HK-UP-11): rule 8 fails closed; PreToolUse of the lead refuses the reply to a tab that wrote to it."""
        self.put_projects("links-tabs")
        self.assertEqual(self.journal("t1v"), [])
        pre = self.run_wrapper("pre-tool-use", self.env("t1v"),
                               json.dumps({"tool_name": "Bash", "tool_input": {"command": "hc send t1bn 'thanks'"}}))
        self.assertIn("bidirectional link", json.loads(pre.stdout)["hookSpecificOutput"]["permissionDecisionReason"])

    def test_up17_and_after_the_hook_ran_the_same_reply_is_allowed(self):
        self.put_projects("links-tabs")
        self.assertPassed(self.run_hook(tag("t1bn", ""), terminal="t1v"))
        pre = self.run_wrapper("pre-tool-use", self.env("t1v"),
                               json.dumps({"tool_name": "Bash", "tool_input": {"command": "hc send t1bn 'thanks'"}}))
        self.assertEqual((pre.returncode, pre.stdout), (0, ""))

    def test_up17_no_text_promises_that_every_incoming_message_is_filtered(self):
        sources = [os.path.join(fixtures.MOD, "prompts", n) for n in sorted(os.listdir(os.path.join(fixtures.MOD, "prompts")))]
        sources += [os.path.join(fixtures.FIX, "golden", n) for n in sorted(os.listdir(os.path.join(fixtures.FIX, "golden")))]
        sources += [os.path.join(fixtures.MOD, "lib", "hp", n) for n in ("refusal.py", "receive.py")]
        for path in sources:
            with open(path, encoding="utf-8") as f:
                text = f.read().lower()
            for promise in ("every incoming message is filtered", "all incoming messages are filtered", "cannot be forged",
                            "every message is checked", "guarantee"):
                self.assertNotIn(promise, text, path)


if __name__ == "__main__":
    unittest.main()
