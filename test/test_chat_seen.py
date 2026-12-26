"""The window chat's alerts() (mods/chat/main.js) notes a parked agent's turn as seen (shared "chat.seen") only while the person
looks at it: its pane focused, the window in front, its own conversation shown (not a worker's thread). The sidebars read that
note to drop the done dot (SF-84). The method is run as it is written in main.js, in node, with the window's helpers stubbed."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, "mods", "chat", "main.js")
SRC = open(MAIN, encoding="utf-8").read()
MATCH = re.search(r"\n  alerts\(cx\) \{\n.*?\n  \}\n", SRC, re.S)
LOOKING = re.search(r"\n  looking\(\) \{\n.*?\n  \}\n", SRC, re.S)

HARNESS = r"""
const input = %(input)s;
const notes = [];
let seen = input.seen;
const shared = (k) => (k === "chat.seen" ? seen : null);
const setShared = (k, v) => { if (k === "chat.seen") { seen = v; notes.push(v); } };
const terminals = () => [{ address: "t1", status: input.status, turn: input.turn, labels: {} }];
const panes = () => input.inPane ? [{ pane: "p9", terminal: "t1" }] : [];
const focused = () => ({ pane: input.focused });
const window = () => ({ active: input.active });
const unread = () => false, onScreen = () => false, markRead = () => {};
const assistant = () => false, notifies = () => true, settings = () => ({}), playSound = () => {};
const toast = () => {}, toastWho = () => "";
const obj = { %(method)s, %(looking)s };
const self = { looking: obj.looking, lookedAt: obj.looking, place: () => "p1", speaks: () => true, addr: "t1", thread: input.thread, lastStatus: input.status, myPane: () => "p1", asking: () => null };
obj.alerts.call(self, {});
console.log(JSON.stringify(seen));
"""


def run(status="done", turn=3, focused="p1", active=True, thread=None, inPane=False, seen=None):
    inp = {"status": status, "turn": turn, "focused": focused, "active": active, "thread": thread, "inPane": inPane,
           "seen": seen or {}}
    script = HARNESS % {"method": MATCH.group(0).strip(), "looking": LOOKING.group(0).strip(), "input": json.dumps(inp)}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "alerts.mjs")
        with open(path, "w") as f:
            f.write(script)
        out = subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


class ChatNotesSeen(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if shutil.which("node") is None:
            raise unittest.SkipTest("no node")
        assert MATCH is not None, "main.js alerts() not found"

    def test_a_done_chat_looked_at_is_seen(self):
        self.assertEqual(run(), {"t1": 3})

    def test_a_new_reply_while_looking_is_seen_too(self):
        self.assertEqual(run(turn=4, seen={"t1": 3}), {"t1": 4})

    def test_another_pane_focused_is_not(self):
        self.assertEqual(run(focused="p2"), {})

    def test_a_window_behind_another_is_not(self):
        self.assertEqual(run(active=False), {})

    def test_a_chat_showing_a_workers_thread_is_not(self):
        self.assertEqual(run(thread={"name": "worker"}), {})

    def test_working_is_not(self):
        self.assertEqual(run(status="working"), {})


if __name__ == "__main__":
    unittest.main()
