"""M5.6: the command table of `hp` does not change when cli.py is split into command modules.

The golden file lists every command and sub-command of the parser with every option and argument as argparse holds them, and the
names of the command table. Regenerate it only for a change of the command line that is meant: `python3 test/projects/unit/test_command_table.py --write`
(from the repository root, with test/ on PYTHONPATH)."""
import argparse
import json
import os
import sys
import unittest

from hp import cli

GOLDEN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fixtures", "command-table.json")


def action_row(action):
    row = {"options": list(action.option_strings), "dest": action.dest, "kind": type(action).__name__, "nargs": action.nargs,
           "required": bool(getattr(action, "required", False)), "metavar": action.metavar,
           "choices": sorted(action.choices) if isinstance(action.choices, dict) is False and action.choices else None,
           "default": action.default if isinstance(action.default, (str, int, float, bool, type(None))) else repr(action.default),
           "help": action.help}
    return row


def parser_table(parser):
    """One parser as data: its arguments, its mutually exclusive groups and its sub-commands, recursively."""
    rows, subs = [], {}
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            for name, sub in sorted(action.choices.items()):
                subs[name] = parser_table(sub)
            rows.append({"subcommands": sorted(action.choices), "dest": action.dest, "required": bool(action.required)})
        elif not isinstance(action, argparse._HelpAction):
            rows.append(action_row(action))
    exclusive = [sorted(a.dest for a in group._group_actions) for group in parser._mutually_exclusive_groups]
    return {"prog": parser.prog, "arguments": sorted(rows, key=lambda r: json.dumps(r, sort_keys=True)), "exclusive": exclusive,
            "commands": subs}


def table():
    return {"parser": parser_table(cli.build_parser()), "commands": sorted(cli.COMMANDS)}


class CommandTable(unittest.TestCase):
    def test_the_parser_and_the_command_table_are_what_they_were_before_the_split(self):        # T-PERF-06
        with open(GOLDEN, encoding="utf-8") as f:
            golden = json.load(f)
        self.assertEqual(json.loads(json.dumps(table())), golden)

    def test_every_command_of_the_parser_has_an_entry_in_the_table(self):                        # T-PERF-06
        names = set(table()["parser"]["commands"])
        self.assertEqual(names, set(cli.COMMANDS))


if __name__ == "__main__":
    if sys.argv[1:] == ["--write"]:
        with open(GOLDEN, "w", encoding="utf-8") as f:
            json.dump(table(), f, indent=1, sort_keys=True)
            f.write("\n")
    else:
        unittest.main()
