"""What herdr-task reads off an agent's screen, at every width a terminal can be left at. herdr-core after 0.1.23 keeps the
last viewer's width once it is gone (40 columns after a phone), and a CLI cuts its own lines to it, so a phrase can end one
row and go on in the next. No real hc."""
import home_guard  # noqa: F401  (first: a throwaway home)
import os
import re
import sys
import textwrap
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import agents, base, clis, news  # noqa: E402

WIDTHS = range(30, 121)


def cut(text, width, first="  ", rest="  "):
    return "\n".join(textwrap.wrap(text, width, initial_indent=first, subsequent_indent=rest, break_on_hyphens=False))


class Said:
    def __init__(self, stdout):
        self.stdout, self.returncode = stdout, 0


class Narrow(unittest.TestCase):
    def missed(self, ok):
        self.assertEqual([w for w in WIDTHS if not ok(w)], [])

    def test_the_trust_question(self):
        k = {"address": "t1", "status": None, "turn": 0, "labels": {"herdr.agent": "claude"}}

        def asked(words):
            def at(width):
                agents._trust_seen.clear()
                with mock.patch.object(base, "run", lambda *a, **kw: Said(cut(words, width))):
                    return agents.trust_asked([k]) == "t1"
            return at
        self.missed(asked("Do you trust the files in this folder?"))
        self.missed(asked("Accessing workspace: Quick safety check: Is this a project you created or one you trust?"))
        self.assertFalse(asked("I trust you with the files in this folder.")(40))

    def test_send_now(self):
        hint = "bypass permissions on (shift+tab to cycle) · esc to interrupt · ctrl+enter to send now"

        def pressed(width):
            keys = []

            def run(argv, *a, **kw):
                if argv[1] == "keys":
                    keys.append(argv[3])
                return Said("● working\n❯ \n" + cut(hint, width, "  ⏵⏵ "))
            with mock.patch.object(news, "run", run), mock.patch.object(news.time, "sleep", lambda s: None), \
                    mock.patch.object(news, "hc_json", lambda *a: {"status": {"state": "working"}, "labels": {"herdr.agent": "claude"}}):
                news.send_now("t1", "hello")
            return keys == ["ctrl+enter"]
        self.missed(pressed)

    def test_send_now_in_the_browser_view(self):
        with open(os.path.join(ROOT, "bin", "herdr-browser-view"), encoding="utf-8") as f:
            words = re.search(r"if \(/(ctrl.*?)/i\.test\(s\.stdout\)\)", f.read()).group(1)
        self.missed(lambda w: re.search(words, cut("esc to interrupt · ctrl+enter to send now", w), re.I))

    def test_opencodes_free_limit(self):
        def said(width):
            box = "\n".join("  ┃  " + x for x in textwrap.wrap("Error: Free usage limit reached", max(width - 20, 12)))
            return clis.problem("opencode", box + "\n\n  ctrl+p commands\n") == "opencode: free limit reached"
        self.missed(said)
        self.assertIsNone(clis.problem("opencode", "We saw Free usage\nlimit reached in the UI.\n> \n"))

    def test_an_error_and_a_working_line(self):
        self.missed(lambda w: clis.problem("pi", cut("Error: the server said invalid x-api-key", w) + "\n\n> \n") == "pi: the Anthropic key was rejected")
        self.missed(lambda w: clis.state("pi", cut("Working on it (esc to interrupt)", w) + "\n\n> \n") == "working")


if __name__ == "__main__":
    unittest.main()
