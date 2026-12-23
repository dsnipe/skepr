"""HP-21 (R2): the enforcement setting and the would-block log (docs/projects/09a 5.4, HK-ENF-*, PJ-41)."""
import json
import os
import tempfile
import unittest

from hp import enforce, schema
from hp.actor import Actor
from projects.support import fixtures


def load(extra):
    data = fixtures.project_data("star")
    data.update(extra)
    return schema.load_text(json.dumps(data), "m")


class SettingTests(unittest.TestCase):
    def test_pj41_the_default_is_observe(self):
        self.assertEqual(load({}).model.enforcement, "observe")

    def test_pj41_block_and_observe_are_accepted(self):
        self.assertEqual(load({"enforcement": "block"}).model.enforcement, "block")
        self.assertEqual(load({"enforcement": "observe"}).model.enforcement, "observe")

    def test_pj41_anything_else_is_a_validation_error(self):
        for bad in ("off", "", "Block", "enforce"):
            r = load({"enforcement": bad})
            self.assertEqual(r.status, "invalid", bad)
            self.assertEqual([(p.code, p.path) for p in r.problems if p.level == "error"], [("E-ENUM", "enforcement")], bad)

    def test_pj41_a_non_string_is_a_type_error(self):
        for bad in (True, 1, None, ["block"]):
            r = load({"enforcement": bad})
            self.assertEqual([(p.code, p.path) for p in r.problems if p.level == "error"], [("E-TYPE", "enforcement")], repr(bad))

    def test_pj41_it_is_a_known_top_level_field_without_a_warning(self):
        self.assertEqual([p for p in load({"enforcement": "block"}).problems if p.code == "W-UNKNOWN-FIELD"], [])


class LogTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.data = self._tmp.name
        self.sender = Actor("assistant", terminal="t18h", machine="m", space="m/spsite", space_name="site", project="shop", role="member")
        self.target = Actor("assistant", terminal="t229", machine="m", space="m/spother", space_name="other", role="none")

    def rec(self, now="2026-11-22T10:00:00Z", **kw):
        args = dict(hook="pre-tool-use", mode="observe", rule="deny:b", sender=self.sender, target=self.target, reason="why", now=now)
        args.update(kw)
        return enforce.record(self.data, **args)

    def lines(self, name="would-block.jsonl"):
        with open(os.path.join(self.data, "log", name), encoding="utf-8") as f:
            return f.read().splitlines()

    def test_enf3_one_json_line_with_time_hook_names_ids_rule_and_reason(self):
        self.rec()
        (line,) = self.lines()
        event = json.loads(line)
        self.assertEqual(event["ts"], "2026-11-22T10:00:00Z")
        self.assertEqual((event["hook"], event["mode"], event["rule"], event["reason"]), ("pre-tool-use", "observe", "deny:b", "why"))
        self.assertEqual((event["sender"]["name"], event["sender"]["id"], event["sender"]["terminal"]), ("site", "m/spsite", "t18h"))
        self.assertEqual((event["target"]["name"], event["target"]["id"]), ("other", "m/spother"))
        self.assertEqual((event["sender"]["role"], event["sender"]["project"]), ("member", "shop"))

    def test_enf3_a_tab_is_named_for_a_tab_and_not_for_an_assistant_that_sits_in_one(self):
        self.sender.tab = "tbabc"
        self.assertNotIn("tab", enforce.party(self.sender))
        tab = Actor("tab", terminal="t9", machine="m", space="m/spsite", space_name="site", tab="Deployer", role="none")
        self.assertEqual(enforce.party(tab)["tab"], "Deployer")

    def test_enf3_a_target_that_is_only_a_string_is_kept_as_given(self):
        self.rec(target="[#shop](space:x/y)")
        self.assertEqual(json.loads(self.lines()[0])["target"], {"given": "[#shop](space:x/y)"})

    def test_enf3_lines_accumulate_and_the_log_is_not_world_readable(self):
        self.rec()
        self.rec(now="2026-11-22T10:00:05Z")
        self.assertEqual(len(self.lines()), 2)
        self.assertEqual(os.stat(enforce.log_path(self.data)).st_mode & 0o077, 0)

    def test_enf3_a_very_long_reason_is_cut(self):
        self.rec(reason="x" * 20000)
        self.assertLessEqual(len(json.loads(self.lines()[0])["reason"]), enforce.REASON_MAX)

    def test_enf3_the_file_is_rotated_once_it_is_over_the_cap(self):
        old = enforce.MAX_BYTES
        enforce.MAX_BYTES = 400
        self.addCleanup(setattr, enforce, "MAX_BYTES", old)
        for i in range(6):
            self.rec(now="2026-11-22T10:00:%02dZ" % i)
        names = sorted(os.listdir(os.path.join(self.data, "log")))
        self.assertEqual(names, ["would-block.jsonl", "would-block.jsonl.1"])
        for name in names:
            self.assertLessEqual(os.path.getsize(os.path.join(self.data, "log", name)), 400 + 800)
        self.assertGreaterEqual(len(enforce.read_events(self.data)), 3)       # the newest survive, in both files

    def test_enf3_events_come_newest_first_from_both_files_and_garbage_lines_are_skipped(self):
        log = os.path.join(self.data, "log")
        os.makedirs(log)
        with open(os.path.join(log, "would-block.jsonl.1"), "w") as f:
            f.write(json.dumps({"ts": "2026-11-20T10:00:00Z", "hook": "pre-tool-use", "mode": "observe", "rule": "r1"}) + "\n")
        with open(os.path.join(log, "would-block.jsonl"), "w") as f:
            f.write("not json\n[1]\n" + json.dumps({"ts": "2026-11-22T10:00:00Z", "hook": "user-prompt-submit", "mode": "observe", "rule": "r2"}) + "\n"
                    + json.dumps({"ts": "bad", "hook": "x"}) + "\n")
        self.assertEqual([e["rule"] for e in enforce.read_events(self.data)], ["r2", "r1"])

    def test_enf3_since_keeps_only_events_from_that_day_on(self):
        self.rec(now="2026-11-20T10:00:00Z", rule="old")
        self.rec(now="2026-11-22T10:00:00Z", rule="new")
        self.assertEqual([e["rule"] for e in enforce.read_events(self.data, since="2026-11-21")], ["new"])
        self.assertEqual([e["rule"] for e in enforce.read_events(self.data, since="2026-11-22T10:00:00Z")], ["new"])
        self.assertEqual(len(enforce.read_events(self.data, since="2026-11-20")), 2)

    def test_enf3_a_missing_log_is_no_events(self):
        self.assertEqual(enforce.read_events(self.data), [])

    def test_enf4_counts_split_sends_from_incoming_messages_and_by_mode(self):
        self.rec(mode="observe")
        self.rec(mode="observe")
        self.rec(mode="observe", hook="user-prompt-submit")
        self.rec(mode="block")
        events = enforce.read_events(self.data)
        self.assertEqual(enforce.counts(events, "observe"), (2, 1))
        self.assertEqual(enforce.counts(events, "block"), (1, 0))

    def test_enf5_the_since_marker_is_written_once_and_read_back(self):
        self.assertIsNone(enforce.read_since(self.data))
        enforce.touch_since(self.data, "2026-11-22T10:00:00Z")
        enforce.touch_since(self.data, "2026-12-01T10:00:00Z")
        self.assertEqual(enforce.read_since(self.data), "2026-11-22")

    def test_enf3_rule_ids_are_the_decisions_own_names(self):
        from hp.rules import Decision
        self.assertEqual(enforce.rule_id(Decision(False, "deny:b", deny_code="b")), "deny:b")
        self.assertEqual(enforce.rule_id(Decision(False, "unknown-caller")), "unknown-caller")
        self.assertEqual(enforce.rule_id(Decision(False, "none")), "deny")
