import json
import os
import re
import tempfile
import unittest

from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA, HOME, HPSPACE, MACHINE
from projects.support.sandbox import SandboxTestCase


class CliCase(SandboxTestCase):
    def run_json(self, *args, terminal=None, expect=0, **env):
        done = self.hp(*args, "--json", terminal=terminal, **env)
        self.assertEqual(done.returncode, expect, done.stdout + done.stderr)
        return json.loads(done.stdout)


class ResolveCallerTests(CliCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def test_who01_text_line_and_json_for_an_assistant(self):
        done = self.hp("resolve-caller", "--terminal", "t1cf")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.strip(),
                         't1cf  assistant  machine=%s space=%s (apricot-infra) tab="Infra Assistant"  '
                         "project=apricot role=member  source=labels" % (MACHINE, INFRA))
        data = self.run_json("resolve-caller", "--terminal", "t1cf")
        self.assertEqual(data, {
            "schema": 1, "terminal": "t1cf", "kind": "assistant", "machine": MACHINE,
            "space": "%s/%s" % (MACHINE, INFRA), "space_name": "apricot-infra", "tab": "Infra Assistant",
            "project": "apricot", "role": "member", "source": "labels", "confidence": "high",
            "ambiguous": False, "candidates": []})

    def test_cli2_terminal_comes_from_the_environment_and_flag_wins(self):
        self.assertEqual(self.run_json("resolve-caller", terminal="t1v")["role"], "lead")
        self.assertEqual(self.run_json("resolve-caller", "--terminal", "t18h", terminal="t1v")["terminal"], "t18h")

    def test_who02_hp_as_beats_the_environment_terminal(self):
        data = self.run_json("resolve-caller", terminal="t1v", HP_AS=INFRA)
        self.assertEqual((data["space"], data["source"]), ("%s/%s" % (MACHINE, INFRA), "override"))

    def test_who11_no_terminal_is_a_person(self):
        data = self.run_json("resolve-caller")
        self.assertEqual((data["kind"], data["role"]), ("person", "none"))

    def test_who04_deployer(self):
        data = self.run_json("resolve-caller", terminal="t1bn")
        self.assertEqual((data["kind"], data["tab"], data["source"], data["confidence"]), ("tab", "Deployer", "labels", "high"))

    def test_who09_unknown_sender_exits_3_with_candidates_field(self):
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        data = self.run_json("resolve-caller", terminal="t9z", expect=3)
        self.assertEqual((data["kind"], data["candidates"]), ("unknown", []))

    def test_who14_hp_machine_names_this_machine(self):
        data = self.run_json("resolve-caller", terminal="t1cf", HP_MACHINE="box-east")
        self.assertEqual(data["machine"], "box-east")

    def test_pj26_no_file_means_role_none_and_code_0(self):
        os.remove(self.projects_path)
        data = self.run_json("resolve-caller", terminal="t1cf")
        self.assertEqual((data["role"], data["project"]), ("none", None))

    def journal_entry(self, ts):
        inbox = os.path.join(self.data, "state", "inbox")
        os.makedirs(inbox, exist_ok=True)
        with open(os.path.join(inbox, "t1v.jsonl"), "w") as f:
            f.write(json.dumps({"ts": ts, "from_terminal": "t1bn", "from_space": "x", "to_terminal": "t1v"}) + "\n")

    def test_alw23_default_reply_window_is_three_hours(self):
        self.put_projects("links-tabs")
        self.journal_entry("2026-11-19T09:00:01Z")      # 2 h 59 min before HP_NOW
        self.assertEqual(self.run_json("allowed", "t1v", "t1bn")["rule"], "reply")
        self.journal_entry("2026-11-19T08:59:59Z")      # just over 3 h
        self.assertEqual(self.run_json("allowed", "t1v", "t1bn", expect=1)["rule"], "deny:e")

    def test_pj27_broken_file_is_code_4(self):
        self.put_projects("{nope", raw=True)
        done = self.hp("resolve-caller", terminal="t1cf")
        self.assertEqual(done.returncode, 4)
        self.assertIn("Rules are NOT applied", done.stderr)

    def test_pj29_newer_version_is_code_5(self):
        self.put_projects("v2")
        done = self.hp("resolve-caller", terminal="t1cf")
        self.assertEqual(done.returncode, 5)
        self.assertIn("understands 1", done.stderr)

    @real_process("the adapter's own subprocess timeout against a hung hc")
    def test_who16_hung_hc_is_code_6(self):
        self.scenario(commands={"hc get t1cf": {"mode": "hang"}})
        done = self.hp("resolve-caller", terminal="t1cf", HP_TIMEOUT="1")
        self.assertEqual(done.returncode, 6)
        self.assertIn("timed out", done.stderr)

    def test_who16_garbage_from_hc_is_code_6(self):
        self.scenario(commands={"hc get t1cf": {"mode": "garbage"}})
        self.assertEqual(self.hp("resolve-caller", terminal="t1cf").returncode, 6)

    def test_herdr_app_failure_does_not_break_resolve_for_assistants(self):
        self.scenario(commands={"herdr-app ls": {"exit": 1}})
        self.assertEqual(self.run_json("resolve-caller", terminal="t1cf")["confidence"], "high")


class AllowedTests(CliCase):
    def test_alw01_allowed_text_and_json(self):
        self.put_projects("star")
        done = self.hp("allowed", "t18h", "t1v")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.strip(), "allowed: member→lead (rule: builtin:member-lead, project apricot)")
        data = self.run_json("allowed", "t18h", "t1v")
        self.assertEqual((data["allowed"], data["rule"], data["project"]), (True, "builtin:member-lead", "apricot"))
        self.assertEqual(data["from"]["terminal"], "t18h")
        self.assertEqual(data["to"]["role"], "lead")

    def test_alw03_refusal_is_golden_1_with_exit_1(self):
        self.put_projects("two-projects")
        done = self.hp("allowed", "t18h", "t229")
        self.assertEqual(done.returncode, 1)
        self.assertEqual(done.stdout, fixtures.golden("refusal-member-other-project"))

    def test_alw08_refusal_golden_2_and_4_lead_golden_3(self):
        self.put_projects("star")
        self.assertEqual(self.hp("allowed", "t1bn", "t1v").stdout, fixtures.golden("refusal-tab-without-link"))
        self.put_projects("two-projects")
        self.assertEqual(self.hp("allowed", "t1v", "t229").stdout, fixtures.golden("refusal-lead-other-project"))

    def test_alw19_deny_json_has_reason_and_hint(self):
        self.put_projects("star")
        data = self.run_json("allowed", "t18h", "t1cf", expect=1)
        self.assertFalse(data["allowed"])
        self.assertTrue(data["reason"] and data["hint"])
        self.assertEqual(data["rule"], "deny:e")

    def test_alw19_explain_prints_the_rule_chain(self):
        self.put_projects("star")
        out = self.hp("allowed", "t18h", "t1v", "--explain").stdout
        self.assertIn("1 person: no", out)
        self.assertIn("6 builtin:member-lead: yes", out)

    def test_alw20_every_address_form_gives_the_same_decision(self):
        self.put_projects("links-tabs")
        senders = [("t1bn", None), ("-", "t1bn"), ("tab:%s#Deployer" % INFRA, None)]
        recipients = ["t1cf", "space:" + INFRA]
        for sender, env_terminal in senders:
            for recipient in recipients:
                with self.subTest(sender=sender, recipient=recipient):
                    data = self.run_json("allowed", sender, recipient, terminal=env_terminal)
                    self.assertEqual((data["allowed"], data["rule"]), (True, "link:apricot#1"))

    def test_alw15_unknown_sender_policy_allow_warns_on_stderr_and_logs(self):
        self.put_projects("star")
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        done = self.hp("allowed", "t9z", "t1v")
        self.assertEqual(done.returncode, 0)
        self.assertIn("unknown-caller", done.stdout)
        self.assertIn("cannot tell who you are", done.stderr)
        with open(os.path.join(self.data, "log", "unknown-caller.jsonl")) as f:
            self.assertEqual(json.loads(f.readline())["reason"], "unknown-caller")

    def test_alw15_strict_exits_3(self):
        self.put_projects("star")
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        self.assertEqual(self.hp("allowed", "t9z", "t1v", "--strict").returncode, 3)

    def test_alw15_unknown_sender_with_deny_policy_is_refused(self):
        self.put_projects("unknown-deny")
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        done = self.hp("allowed", "t9z", "t1v")
        self.assertEqual(done.returncode, 1)
        self.assertIn("cannot tell who you are", done.stdout)

    def test_alw16_unknown_recipient_is_allowed_and_logged(self):
        self.put_projects("star")
        done = self.hp("allowed", "t18h", "t404")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("unknown-target", done.stdout)
        with open(os.path.join(self.data, "log", "unknown-caller.jsonl")) as f:
            self.assertEqual(json.loads(f.readline())["reason"], "unknown-target")

    def test_alw17_person_and_no_projects_and_empty_file_states(self):
        self.put_projects("star")
        self.assertEqual(self.run_json("allowed", "-", "t1v")["rule"], "person")
        os.remove(self.projects_path)
        self.assertEqual(self.run_json("allowed", "t18h", "t1cf")["rule"], "no-projects")

    def test_alw23_reply_rule_reads_the_inbox_journal(self):
        self.put_projects("links-tabs")
        self.assertEqual(self.hp("allowed", "t1v", "t1bn").returncode, 1)
        inbox = os.path.join(self.data, "state", "inbox")
        os.makedirs(inbox)
        with open(os.path.join(inbox, "t1v.jsonl"), "w") as f:
            f.write(json.dumps({"ts": "2026-11-19T11:00:00Z", "from_terminal": "t1bn", "from_space": "x", "to_terminal": "t1v"}) + "\n")
        self.assertEqual(self.run_json("allowed", "t1v", "t1bn")["rule"], "reply")

    def test_pj27_broken_file_is_code_4_and_unsupported_is_5(self):
        self.put_projects("broken-syntax")
        done = self.hp("allowed", "t18h", "t1v")
        self.assertEqual(done.returncode, 4)
        self.assertIn("projects.json is broken: E-SYNTAX", done.stderr)
        self.put_projects("v2")
        self.assertEqual(self.hp("allowed", "t18h", "t1v").returncode, 5)

    def test_cli3_usage_errors_are_code_2(self):
        self.assertEqual(self.hp("allowed", "only-one").returncode, 2)
        self.assertEqual(self.hp("allowed", "t18h", "space:not-an-id").returncode, 2)
        self.assertEqual(self.hp("frobnicate").returncode, 2)

    def test_sb8_hp_sidebar_layout_is_gone_and_the_plan_stays(self):
        """M3.4: `hp sidebar layout` (SB-8) was removed: refused as an unknown choice, and `sidebar plan` is the only action."""
        done = self.hp("sidebar", "layout")
        self.assertEqual(done.returncode, 2)
        self.assertIn("invalid choice", done.stderr)
        helped = self.hp("sidebar", "--help")
        self.assertIn("plan", helped.stdout)
        self.assertNotIn("layout", helped.stdout)


class ReviewFindingsTests(CliCase):
    """Round-1 review findings: each of these gave a wrong answer or a traceback."""

    NAMELESS = {"commands": {"herdr-app ls": {"exit": 1}, "hc ls": {"exit": 1}}}

    def test_cli11_strict_also_exits_3_for_a_low_confidence_sender(self):
        self.put_projects("two-projects")
        self.scenario(**self.NAMELESS)
        done = self.hp("allowed", "t1bn", "t229", "--strict")
        self.assertEqual(done.returncode, 3)
        self.assertEqual(self.hp("allowed", "t1bn", "t229").returncode, 0)     # without --strict: unknown-caller, allowed

    def test_cli15_peers_for_a_nameless_tab_lists_nobody_and_exits_3(self):
        self.put_projects("two-projects")
        self.scenario(**self.NAMELESS)
        done = self.hp("peers", terminal="t1bn")
        self.assertEqual(done.returncode, 3)
        self.assertNotIn("None", done.stdout)
        self.assertNotIn("Log Relay", done.stdout)

    def test_who10_candidates_with_the_same_decision_give_that_decision(self):
        self.put_projects("p-two-dups")
        self.dup_scenario()
        data = self.run_json("allowed", "tx", "space:" + AMBER)
        self.assertEqual((data["allowed"], data["rule"]), (True, "builtin:member-lead"))

    def test_who10_candidates_with_different_decisions_are_an_unknown_caller(self):
        self.put_projects("p-dup-and-outsider")
        self.dup_scenario()
        done = self.hp("allowed", "tx", "space:" + AMBER)
        self.assertEqual(done.stdout.count("unknown-caller"), 1, done.stdout)
        self.assertEqual(self.hp("allowed", "tx", "space:" + AMBER, "--strict").returncode, 3)
        self.assertEqual(self.run_json("resolve-caller", terminal="tx", expect=3)["ambiguous"], True)

    def test_who10_candidates_that_are_all_denied_are_refused_with_a_text_about_a_candidate(self):
        self.put_projects("p-dup-two-projects")
        self.dup_scenario()
        done = self.hp("allowed", "tx", "t229")
        self.assertEqual(done.returncode, 1)
        self.assertIn('Assistant "dup" may not message another project\'s Assistant', done.stdout)
        self.assertNotIn('"?"', done.stdout)
        self.assertNotIn("Log Relay", done.stdout)
        self.assertNotIn("apricot-site", done.stdout)

    def dup_scenario(self):
        """Terminal tx (an Assistant by the directory) has no labels; hc ls says it is in a space named dup,
        and two spaces carry that name."""
        app = fixtures.ref("herdr-app-ls.json")
        app = dict(app, spaces=app["spaces"] + [
            {"id": "sp" + "d" * 32, "name": "dup", "folder": "/x/1", "machine": None, "tabs": []},
            {"id": "sp" + "e" * 32, "name": "dup", "folder": "/x/2", "machine": None, "tabs": []}])
        hc_ls = {"terminals": [{"address": "tx", "where": "dup / Tab1", "cwd": "/nowhere", "state": "live"}]}
        assistants = fixtures.ref("assistants.json") + [
            {"target": "tx", "machine": MACHINE, "route": None, "how": [], "address": "tx", "space": "sp" + "d" * 32,
             "space_name": "dup", "folder": "/x/1", "template": None, "name": None}]
        self.scenario(terminals={"tx": {"labels": {}}}, data={"herdr_app_ls": app, "hc_ls": hc_ls, "assistants": assistants})

    def test_a_refusal_stays_exit_1_when_the_assistants_list_cannot_be_read(self):
        self.put_projects("two-projects")
        self.scenario(commands={"herdr-task assistants": {"exit": 1}})
        done = self.hp("allowed", "t1cf", "space:" + fixtures.HPSPACE, "--no-cache")
        self.assertEqual(done.returncode, 1, done.stderr)
        self.assertIn("You can message: (unavailable", done.stdout)

    def test_json_for_a_hidden_recipient_does_not_name_the_other_project(self):
        self.put_projects("two-projects")
        data = self.run_json("allowed", "t18h", "t229", expect=1)
        self.assertEqual((data["to"]["space_name"], data["to"]["tab"], data["to"]["project"]), (None, None, None))

    def test_deeply_nested_or_non_finite_input_is_handled_cleanly(self):
        self.put_projects("[" * 200000, raw=True)
        self.assertEqual(self.hp("validate").returncode, 4)
        done = self.hp("validate", HP_TIMEOUT="nan")
        self.assertEqual(done.returncode, 6)
        self.assertNotIn("unexpected", done.stderr)

    def test_validate_does_not_call_a_failing_hc_a_missing_file(self):
        self.put_projects("links-tabs")
        self.scenario(commands={"hc server status": {"exit": 1}})
        done = self.hp("validate")
        self.assertEqual(done.returncode, 0, done.stdout)
        self.assertIn("valid", done.stdout)
        self.put_projects("bad-ref")
        self.assertEqual(self.hp("validate").returncode, 4)

    def test_an_unreadable_projects_path_is_code_4_not_a_traceback(self):
        for args in (["validate"], ["allowed", "t18h", "t1v"], ["peers"], ["resolve-caller"]):
            with self.subTest(args):
                done = self.hp(*args, "--projects", self.home, terminal="t1v")
                self.assertEqual(done.returncode, 4, done.stderr)
                self.assertNotIn("Traceback", done.stderr)
                self.assertIn("cannot be read", done.stdout + done.stderr)

    def test_bad_environment_values_are_code_6_not_a_traceback(self):
        self.put_projects("star")
        for env in ({"HP_TIMEOUT": "abc"}, {"HP_NOW": "garbage"}):
            with self.subTest(env):
                done = self.hp("resolve-caller", terminal="t1v", **env)
                self.assertEqual(done.returncode, 6, done.stderr)
                self.assertNotIn("Traceback", done.stderr)

    def test_unexpected_tool_output_shapes_are_code_6_or_a_degrade_never_a_traceback(self):
        self.put_projects("star")
        for name, data in (("assistants", {"assistants": {}}), ("assistants", [None]), ("hc_server_status", [])):
            with self.subTest(name=name, data=data):
                self.scenario(data={name: data})
                done = self.hp("peers", terminal="t1v", HP_MACHINE="")
                self.assertEqual(done.returncode, 6, done.stderr)
                self.assertNotIn("Traceback", done.stderr)
        self.scenario(data={"herdr_app_ls": {"spaces": [{"name": "no id"}]}})
        done = self.hp("resolve-caller", terminal="t1cf")
        self.assertEqual(done.returncode, 0, done.stderr)      # herdr-app ls is optional: the answer degrades

    def test_peers_json_is_stable_with_schema_for_the_unknown_caller_too(self):
        self.put_projects("star")
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        self.assertEqual(self.run_json("peers", terminal="t9z", expect=3)["peers"], [])


class PeersTests(CliCase):
    def test_cli14_text_for_the_lead(self):
        self.put_projects("star")
        done = self.hp("peers", terminal="t1v")
        self.assertEqual(done.returncode, 0, done.stderr)
        lines = done.stdout.splitlines()
        self.assertEqual(lines[0], 'You are: lead of project "apricot" (space Amber)')
        self.assertEqual(lines[1], "You may message:")
        self.assertRegex(lines[2], r'^  t1w9\s+tab "Notes Review" in Amber\s+\(own-space\)$')
        self.assertRegex(lines[3], r'^  t9f\s+tab "Session Amber Audit" in Amber\s+\(own-space\)$')
        self.assertRegex(lines[4], r"^  t1cf\s+apricot-infra\s+member\s+\(builtin:member-lead\)$")
        self.assertRegex(lines[5], r"^  t18h\s+apricot-site\s+member\s+\(builtin:member-lead\)$")
        self.assertEqual(lines[-1], "Replies are allowed to anyone who wrote to you recently and may be answered.")

    def test_cli16_json_for_a_member_names_no_foreign_project(self):
        self.put_projects("two-projects")
        data = self.run_json("peers", terminal="t18h")
        self.assertEqual([(p["space_name"], p["address"]) for p in data["peers"]],
                         [("Amber", "t1v"), ("apricot-site", "t212"), ("apricot-site", "t21t")])     # its lead, and its own tabs
        self.assertEqual(set(data["peers"][0]), {"address", "machine", "space", "space_name", "kind", "tab", "rule", "project"})
        self.assertNotIn("herdr-projects", json.dumps(data))

    def test_cli14_unknown_caller_is_code_3(self):
        self.put_projects("star")
        self.scenario(terminals={"t9z": {"labels": {}}}, data={"hc_ls": {"terminals": []}})
        done = self.hp("peers", terminal="t9z")
        self.assertEqual(done.returncode, 3)
        self.assertIn("cannot tell who you are; ask the person", done.stdout)

    def test_cli15_peers_cannot_be_built_without_the_assistants_list_so_it_says_so(self):
        # A silent "nobody" would be a wrong answer: seen live when assistants timed out.
        self.put_projects("star")
        self.scenario(commands={"herdr-task assistants": {"exit": 1, "stderr": "boom"}})
        done = self.hp("peers", terminal="t1v")
        self.assertEqual(done.returncode, 6)
        self.assertIn("assistants", done.stderr)
        self.assertNotIn("nobody", done.stdout)

    def test_cli14_reply_block_in_text(self):
        self.put_projects("links-tabs")
        inbox = os.path.join(self.data, "state", "inbox")
        os.makedirs(inbox)
        with open(os.path.join(inbox, "t1v.jsonl"), "w") as f:
            f.write(json.dumps({"ts": "2026-11-19T11:00:00Z", "from_terminal": "t1bn", "from_space": "x", "to_terminal": "t1v"}) + "\n")
        out = self.hp("peers", terminal="t1v").stdout
        self.assertIn("You may reply to:", out)
        self.assertRegex(out, r"t1bn\s+tab \"Deployer\" in apricot-infra")
        self.assertIn("reply, for 3 h after its message", out)

    def test_cli10_consistency_with_allowed_for_each_listed_peer(self):
        for name in ("star", "links-tabs", "two-projects"):
            self.put_projects(name)
            for term in ("t1v", "t18h", "t1cf", "t1bn"):
                peers = self.run_json("peers", terminal=term)["peers"]
                for p in peers:
                    with self.subTest(name=name, term=term, peer=p["address"]):
                        self.assertTrue(self.run_json("allowed", term, p["address"])["allowed"])


class ValidateTests(CliCase):
    def test_acc2a_star_is_valid(self):
        self.put_projects("star")
        done = self.hp("validate")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("valid", done.stdout)

    def test_pj23_warnings_give_exit_1(self):
        self.put_projects("link-redundant")
        done = self.hp("validate")
        self.assertEqual(done.returncode, 1)
        self.assertIn("W-LINK-REDUNDANT projects.apricot.links[1]", done.stdout)

    def test_pj27_errors_give_exit_4_with_code_path_and_message(self):
        self.put_projects("bad-ref")
        data = self.run_json("validate", expect=4)
        self.assertEqual(data["status"], "invalid")
        self.assertEqual(data["problems"][0]["code"], "E-SPACEREF")
        self.assertEqual(data["problems"][0]["path"], "projects.apricot.lead")

    def test_pj08_empty_file_exit_4_and_unsupported_exit_5(self):
        self.put_projects("empty-file")
        self.assertEqual(self.run_json("validate", expect=4)["problems"][0]["code"], "E-EMPTY")
        self.put_projects("v2")
        data = self.run_json("validate", expect=5)
        self.assertEqual(data["status"], "unsupported")

    def test_pj20_missing_file_is_a_warning(self):
        done = self.hp("validate")
        self.assertEqual(done.returncode, 1)
        self.assertIn("no projects.json", done.stdout)


class CommonTests(CliCase):
    def test_pj21_projects_path_flag_and_env_override_the_default(self):
        self.put_projects("star")
        other = os.path.join(self.home, "other.json")
        with open(other, "w") as f:
            f.write(fixtures.project_text("paused"))
        self.assertEqual(self.run_json("validate", "--projects", other)["path"], other)
        self.assertEqual(self.run_json("validate", HP_PROJECTS=other)["path"], other)
        self.assertEqual(self.run_json("validate")["path"], self.projects_path)

    def test_cli2_home_flag_is_the_same_as_hp_home(self):
        self.put_projects("star")
        env = self.env()
        env.pop("HP_HOME")
        done = self.run_hp(["validate", "--home", self.home, "--json"], env)
        self.assertEqual(json.loads(done.stdout)["path"], self.projects_path)

    def test_cli4_every_command_prints_schema_1_in_json(self):
        self.put_projects("star")
        for args in (["resolve-caller", "--terminal", "t1v"], ["allowed", "t18h", "t1v"],
                     ["peers", "--terminal", "t1v"], ["validate"]):
            with self.subTest(args):
                self.assertEqual(self.run_json(*args)["schema"], 1)

    def test_cli9_help_lists_the_step_2_commands(self):
        done = self.hp("--help")
        self.assertEqual(done.returncode, 0)
        for word in ("resolve-caller", "allowed", "peers", "validate"):
            self.assertIn(word, done.stdout)

    def test_cli5_the_suite_runs_without_a_real_hc_on_path(self):
        done = self.hp("resolve-caller", "--terminal", "t1v")
        self.assertEqual(done.returncode, 0)
        for directory in self.env()["PATH"].split(":"):
            for tool in ("hc", "herdr-app", "herdr-task"):
                self.assertFalse(os.path.exists(os.path.join(directory, tool)), directory)

    def test_gen04_hp_home_isolates_the_real_home(self):
        self.put_projects("star")
        elsewhere = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(elsewhere, ignore_errors=True))
        done = self.hp("allowed", "t1bn", "t1v", HOME=elsewhere)
        self.assertEqual(done.returncode, 1)
        self.assertEqual(set(os.listdir(elsewhere)) - {"Library"}, set())    # macOS may add ~/Library itself
        self.assertTrue(os.path.isdir(os.path.join(self.data, "state", "cache")))

    def test_cli5_no_cache_flag_calls_the_tools_every_time(self):
        self.put_projects("star")
        self.hp("peers", "--terminal", "t1v")
        self.hp("peers", "--terminal", "t1v")
        self.assertEqual(self.calls().count("herdr-task assistants"), 1)
        self.hp("peers", "--terminal", "t1v", "--no-cache")
        self.assertEqual(self.calls().count("herdr-task assistants"), 2)


if __name__ == "__main__":
    unittest.main()
