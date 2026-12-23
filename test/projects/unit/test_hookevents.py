"""hp.hookevents: what the kept doctor checks know of our hook entries.

The table is the one of hooklimits (T-TO-02) and the one bin/shepherdr writes its six rows from (test/test_install.py, ProjectsHooks).
"""
import json
import unittest

from hp import hookevents, hooklimits


class Table(unittest.TestCase):
    def test_hkto1_the_events_follow_the_table_of_hooklimits(self):                                    # T-TO-02
        for agent in ("claude", "codex"):
            got = {arg: timeout for _, _, arg, timeout in hookevents.events_of(agent)}
            self.assertEqual(got, hooklimits.TIMEOUT_S, agent)

    def test_ins20_matchers_claude_has_two_codex_none(self):                                          # T-INS-13, T-HK-05
        self.assertEqual([(e, m) for e, m, _, _ in hookevents.CLAUDE_EVENTS],
                         [("SessionStart", "^(startup|resume|clear|compact)$"), ("PreToolUse", "Bash"), ("UserPromptSubmit", None)])
        self.assertEqual([(e, m) for e, m, _, _ in hookevents.CODEX_EVENTS],
                         [("SessionStart", None), ("PreToolUse", None), ("UserPromptSubmit", None)])

    def test_agents_name_the_two_configs(self):
        self.assertEqual({a: rel for a, (_, rel) in hookevents.AGENTS.items()}, {"claude": ".claude/settings.json", "codex": ".codex/hooks.json"})

    def test_the_codex_key_is_the_snake_case_of_the_event(self):                                     # T-INS-25
        self.assertEqual([hookevents.snake(e) for e, *_ in hookevents.CODEX_EVENTS], ["session_start", "pre_tool_use", "user_prompt_submit"])


class Reading(unittest.TestCase):
    def test_ours_finds_the_entries_by_the_script_name_and_nothing_else(self):                       # T-INS-10
        data = {"hooks": {"SessionStart": [{"hooks": [{"command": "sh '/x/mods/chat/session-note.sh'"}]},
                                           {"hooks": [{"command": "echo hi"}, {"command": "sh '/a/hooks/hp-hook.sh' session-start"}]}],
                          "Stop": [{"hooks": [{"command": "echo done"}]}]}}
        self.assertEqual(hookevents.ours(data), {"SessionStart": [(1, 1)]})

    def test_odd_shapes_are_a_config_error_not_a_crash(self):
        for text in ('{"hooks": "x"}', '{"hooks": {"Stop": {}}}', '{"hooks": {"Stop": ["x"]}}'):
            with self.assertRaises(hookevents.ConfigError, msg=text):
                hookevents.ours(json.loads(text))

    def test_loads_refuses_what_is_no_object(self):
        for text in ("", "[]", "{ no", "3"):
            with self.assertRaises(hookevents.ConfigError, msg=text):
                hookevents.loads(text)
        self.assertEqual(hookevents.loads("  \n", empty_ok=True), {})


if __name__ == "__main__":
    unittest.main()
