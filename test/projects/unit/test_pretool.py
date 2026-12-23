"""Target forms and the deny output of the PreToolUse hook (docs/projects/09a 5.2): T-PT-07, 08, 16."""
import json
import unittest

from hp import pretool

ROWS = [
    {"target": "t1v", "machine": "mac", "route": None, "space": "sp1", "space_name": "Amber", "address": "t1v"},
    {"target": "t18h", "machine": "mac", "route": None, "space": "sp2", "space_name": "apricot-site", "address": "t18h"},
    {"target": "box/t3", "machine": "box-east", "route": "box", "space": "sp3", "space_name": "demo", "address": "box/t3"},
    {"target": "t9", "machine": "mac", "route": None, "space": "sp4", "space_name": "twin", "address": "t9"},
    {"target": "t10", "machine": "mac", "route": None, "space": "sp5", "space_name": "twin", "address": "t10"},
    {"target": "t11", "machine": "mac", "route": None, "space": "sp6", "space_name": "dup", "address": "t11"},
    {"target": "t12", "machine": "mac", "route": None, "space": "sp6", "space_name": "dup", "address": "t12"},
]


def found(target):
    return [r["target"] for r in pretool.find_assistants(ROWS, target)]


class FindAssistantsTests(unittest.TestCase):
    """The addressee is resolved the way Shepherdr's `_find` does it (machines.py:900-908)."""

    def test_pt07_by_target_space_route_space_and_name(self):
        self.assertEqual(found("t1v"), ["t1v"])
        self.assertEqual(found("sp2"), ["t18h"])
        self.assertEqual(found("box/t3"), ["box/t3"])
        self.assertEqual(found("box/sp3"), ["box/t3"])
        self.assertEqual(found("Amber"), ["t1v"])
        self.assertEqual(found("box/demo"), ["box/t3"])

    def test_pt07_chat_mention_and_prefix_forms(self):
        self.assertEqual(found("space:sp2"), ["t18h"])
        self.assertEqual(found("#apricot-site"), ["t18h"])
        self.assertEqual(found("[#shop](space:box/sp3)"), ["box/t3"])
        self.assertEqual(found("space:#sp2"), ["t18h"])
        self.assertEqual(found("  Amber  "), ["t1v"])

    def test_pt07_the_name_is_tried_only_when_nothing_matched_by_address_or_id(self):
        rows = [{"target": "t1", "route": None, "space": "sp1", "space_name": "t2"},
                {"target": "t2", "route": None, "space": "sp2", "space_name": "x"}]
        self.assertEqual([r["target"] for r in pretool.find_assistants(rows, "t2")], ["t2"])

    def test_pt08_not_found_and_ambiguous(self):
        self.assertEqual(found("nobody"), [])
        self.assertEqual(found("space:"), [])
        self.assertEqual(sorted(found("dup")), ["t11", "t12"])      # two Assistants of one name: the caller sees >1
        self.assertEqual(sorted(found("twin")), ["t10", "t9"])

    def test_pt07_rows_without_a_route_key_still_work(self):
        self.assertEqual([r["target"] for r in pretool.find_assistants([{"target": "t1", "space": "sp1"}], "sp1")], ["t1"])


class DenyOutputTests(unittest.TestCase):
    def test_pt16_json_variant_is_the_default_and_matches_the_captured_shape(self):
        self.assertEqual(pretool.DENY_MODE, "json")
        stdout, stderr, code = pretool.deny_output("because")
        self.assertEqual((stderr, code), ("", 0))
        self.assertEqual(json.loads(stdout), {"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "because"}})

    def test_pt16_the_exit_2_fallback_puts_the_reason_on_stderr(self):
        self.assertEqual(pretool.deny_output("because", "exit2"), ("", "because", 2))

    def test_pt16_the_variant_is_switched_by_the_constant(self):
        original = pretool.DENY_MODE
        self.addCleanup(setattr, pretool, "DENY_MODE", original)
        pretool.DENY_MODE = "exit2"
        self.assertEqual(pretool.deny_output("x"), ("", "x", 2))

    def test_pt16_special_characters_survive(self):
        reason = 'a "quote", an apostrophe\'s, a newline\nand a tab\t'
        self.assertEqual(json.loads(pretool.deny_output(reason)[0])["hookSpecificOutput"]["permissionDecisionReason"], reason)


if __name__ == "__main__":
    unittest.main()
