"""A worker's ask line in the window's chat (SF-72): the Assistant's chat shows the whole question wrapped, its suggestion
on its own line and a button while the task still waits. newsLines() is run as written in mods/chat/main.js, in node,
with the window's helpers stubbed; the draw is checked on the source (no truncate on an ask's words)."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(ROOT, "mods", "chat", "main.js"), encoding="utf-8").read()
LINES = re.search(r"\n  newsLines\(items\) \{\n.*?\n  \}\n", SRC, re.S)
DRAW = re.search(r"if \(x\.ask\) return col\(.*?, 12, 0\);\n", SRC, re.S)

HARNESS = r"""
import { newsWords, askAct, askWaits } from "%(core)s";
const input = %(input)s;
const obj = { %(method)s };
const self = { assistant: () => "sp1", spaceTasks: input.tasks, wasks: [], accepting: new Set(), askBusy: new Set(input.busy), start: 0,
  machine: input.machine, newsMemo: null, taskOrder: null };
const out = obj.newsLines.call(self, input.items);
console.log(JSON.stringify([...out.inline.values()].map((r) => ({ ref: r.ref, live: r.live, act: r.act, busy: r.busy, text: r.text, suggest: r.suggest, worker: r.worker }))));
"""


def run(items, tasks, busy=(), machine=None):
    script = HARNESS % {"core": os.path.join(ROOT, "core", "chat-view.js"), "method": LINES.group(0).strip(),
                        "input": json.dumps({"items": items, "tasks": tasks, "busy": list(busy), "machine": machine})}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "lines.mjs")
        with open(path, "w") as f:
            f.write(script)
        out = subprocess.run(["node", path], capture_output=True, text=True).stdout
    return json.loads(out)


def ask(ref, at, text, want=None):
    return {"kind": "news", "id": f"a-{ref}", "at": at, "ref": ref, "event": "ask", "text": text, **({"want": want} if want else {})}


def task(ref, status, folder="/r", ask=None):
    return {**({"ask": {"text": "q"}} if ask else {}), **{"ref": ref, "id": ref, "title": "T", "space": "sp1", "status": status, "folder": folder, "live": [{"address": f"t-{ref}", "role": "worker"}]}}


class AskLine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if LINES is None or DRAW is None or shutil.which("node") is None:
            raise unittest.SkipTest("main.js newsLines() not found or no node")

    def test_a_waiting_review_ask_is_red_with_one_more_round(self):
        r = run([ask("SF-1", 5, "SF-1 asks: Out of rounds: more? (x) · Suggested answer: yes", "review-more")], [task("SF-1", "needs", ask=True)])[0]
        self.assertEqual((r["live"], r["act"], r["text"], r["suggest"]), (True, "round", "Out of rounds: more? (x)", "yes"))

    def test_another_ask_offers_its_suggested_answer_to_the_worker(self):
        r = run([ask("SF-2", 5, "SF-2 asks: Keep it? · Suggested answer: Yes, keep it")], [task("SF-2", "needs", ask=True)])[0]
        self.assertEqual((r["live"], r["act"], r["worker"]), (True, "suggest", "t-SF-2"))

    def test_no_suggestion_no_button(self):
        r = run([ask("SF-3", 5, "SF-3 asks: Which one?")], [task("SF-3", "needs", ask=True)])[0]
        self.assertEqual((r["live"], r["act"]), (True, None))

    def test_working_for_its_assistants_first_minutes_still_waits(self):
        # the task reads Working while its Assistant has the first go: the question still sits on it
        r = run([ask("SF-1", 5, "SF-1 asks: more? · Suggested answer: yes", "review-more")], [task("SF-1", "working", ask=True)])[0]
        self.assertEqual((r["live"], r["act"]), (True, "round"))

    def test_a_later_needs_you_line_does_not_end_it(self):
        items = [ask("SF-1", 5, "SF-1 asks: more? · Suggested answer: yes", "review-more"),
                 {"kind": "news", "id": "n2", "at": 9, "ref": "SF-1", "event": "needs-you", "text": "SF-1 needs you: more? (T)"}]
        r = run(items, [task("SF-1", "needs", ask=True)])[0]
        self.assertEqual((r["ref"], r["live"], r["act"]), ("SF-1", True, "round"))

    def test_answered_is_calm_and_has_no_button(self):
        r = run([ask("SF-1", 5, "SF-1 asks: more? · Suggested answer: yes", "review-more")], [task("SF-1", "working")])[0]
        self.assertEqual((r["live"], r["act"]), (False, None))

    def test_a_press_running_shows_busy(self):
        r = run([ask("SF-1", 5, "SF-1 asks: more? · Suggested answer: yes", "review-more")], [task("SF-1", "needs", ask=True)], busy=["SF-1"])[0]
        self.assertTrue(r["busy"])

    def test_on_another_machine_the_suggestion_is_not_sent_from_here(self):
        r = run([ask("SF-2", 5, "SF-2 asks: Keep it? · Suggested answer: Yes")], [task("SF-2", "needs", ask=True)], machine="vm")[0]
        self.assertIsNone(r["act"])

    def test_the_draw_wraps_the_question_and_never_truncates_it(self):
        draw = DRAW.group(0)
        self.assertNotIn("truncate", draw)
        self.assertIn("x.suggest", draw)
        self.assertIn("WORDS.moreRound", draw)


if __name__ == "__main__":
    unittest.main()
