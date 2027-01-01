"""Ctrl+C twice closes the window chat (SF-315). mods/chat/quit.js's decisions run in node as written, and main.js's
quitKey(), quitBarred() and quitChat() are run as they are written there, the window's helpers stubbed."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHAT = os.path.join(ROOT, "mods", "chat")
SRC = open(os.path.join(CHAT, "main.js"), encoding="utf-8").read()
QUIT = open(os.path.join(CHAT, "quit.js"), encoding="utf-8").read()


def method(name):
    return re.search(r"\n  (?:get )?%s\([^)\n]*\) \{(?:[^\n]*\}\n|\n.*?\n  \}\n)" % name, SRC, re.S).group(0).strip()


def node(script):
    with tempfile.TemporaryDirectory() as d:
        with open(os.path.join(d, "quit.mjs"), "w") as f:
            f.write(QUIT)
        with open(os.path.join(d, "t.mjs"), "w") as f:
            f.write('import { Twice, TWICE, notOurs } from "./quit.mjs";\n' + script)
        return json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)


HARNESS = r"""
const calls = [], timers = [];
const o = { mac: false, focused: true, sel: [0, 0], panes: [{ pane: "p1", tab: "t1" }], myPane: "p1", tab: "t1",
  pinned: false, thread: false, inner: false, dialog: false, overlay: null, ...INPUT };
const window = () => ({ platform: o.mac ? "macos" : "linux" });
const panes = () => o.panes, focused = () => ({ tab: o.tab, pane: o.myPane });
const pinnedLead = () => (o.pinned ? {} : null);
const run = (c, a) => calls.push(a ? [c, a] : [c]);
const openDialog = () => (o.dialog ? { id: "d" } : null), closeTaskDialog = () => calls.push(["closeTaskDialog"]);
const backToTasks = () => calls.push(["backToTasks"]), closeOverlay = (id) => calls.push(["closeOverlay", id]);
const props = () => ({ overlay: o.overlay });
const methods = { %(methods)s };
const chat = Object.assign(Object.create(methods), {
  twice: new Twice(), thread: o.thread, inner: o.inner, focused: o.focused, textDown: o.textDown ?? null,
  pressMoved: o.pressMoved ?? false, finding: o.finding ?? false, findFocused: o.findFocused ?? false,
  box: { selected_range: () => ({ start: o.sel[0], end: o.sel[1] }), value: () => "a draft",
    set_value: () => calls.push(["box cleared"]) },
  dict: { state: o.dict ?? "idle" }, suggestions: () => o.list ?? [], myPane: () => o.myPane,
  stop: () => calls.push(["stop the agent"]),
  cards: { typing: o.typing ?? null, holdsKeys: () => !o.cardGone }, workerCards: {}, codexCards: {}, secretCards: {},
});
let clock = 1000;
Date.now = () => clock;
const out = [];
const cx = { propagate: () => out.push("passed on"), stop_propagation: () => out.push("taken"), notify: () => {},
  timer: { after: (ms, fn) => timers.push([clock + ms, fn]) } };
const wait = (ms) => { clock += ms; for (const t of timers.splice(0)) (t[0] <= clock ? t[1](cx) : timers.push(t)); };
const press = () => chat.quitKey(cx), release = () => chat.twice.up();
const line = () => chat.twice.armed !== null;
STEPS
console.log(JSON.stringify({ calls, out, line: line() }));
"""


def press(steps="press(); release(); wait(500); press();", **state):
    body = HARNESS % {"methods": ",\n".join(method(n) for n in ("quitKey", "quitBarred", "quitChat", "textSelected"))}
    return node(body.replace("INPUT", json.dumps(state)).replace("STEPS", steps))


@unittest.skipIf(shutil.which("node") is None, "no node")
class Twice(unittest.TestCase):
    def test_one_press_shows_the_line_and_loses_nothing(self):
        r = press("press();")
        self.assertEqual((r["calls"], r["out"], r["line"]), ([], ["taken"], True))

    def test_a_second_press_closes_the_tab_as_its_own_close_does(self):
        r = press()
        self.assertEqual((r["calls"], r["line"]), ([["tabs-tasks.close"]], False))

    def test_the_line_goes_after_two_seconds_and_the_next_press_starts_over(self):
        r = press("press(); release(); wait(1999); if (!line()) throw 1; wait(2); if (line()) throw 2; press();")
        self.assertEqual((r["calls"], r["line"]), ([], True))

    def test_a_held_key_is_one_press(self):
        r = press("press(); wait(500); press(); for (let i = 0; i < 200; i++) { wait(30); press(); }")
        self.assertEqual(r["calls"], [])

    def test_a_repeat_sent_with_a_release_of_its_own_is_one_press(self):
        r = press("press(); for (let i = 0; i < 100; i++) { release(); wait(30); press(); }")
        self.assertEqual(r["calls"], [])

    def test_a_release_that_never_came_does_not_stick(self):
        r = press("press(); wait(2500); press(); release(); wait(300); press();")
        self.assertEqual(r["calls"], [["tabs-tasks.close"]])

    def test_a_tab_with_another_pane_loses_only_the_chat(self):
        r = press(panes=[{"pane": "p1", "tab": "t1"}, {"pane": "p2", "tab": "t1"}])
        self.assertEqual(r["calls"], [["pane.close", {"pane": "p1"}]])

    def test_the_lead_is_not_closed_and_nothing_offers_to(self):
        r = press(pinned=True)
        self.assertEqual((r["calls"], r["out"], r["line"]), ([], ["passed on", "passed on"], False))

    def test_a_task_thread_closes_the_view_only(self):
        self.assertEqual(press(thread=True, inner=True)["calls"], [["backToTasks"]])
        self.assertEqual(press(thread=True, inner=True, dialog=True)["calls"], [["closeTaskDialog"]])
        self.assertEqual(press(thread=True, overlay="o1")["calls"], [["closeOverlay", "o1"]])


@unittest.skipIf(shutil.which("node") is None, "no node")
class CopyingAndOtherKeys(unittest.TestCase):
    def assertNotOurs(self, **state):
        r = press(**state)
        self.assertEqual((r["calls"], r["out"], r["line"]), ([], ["passed on", "passed on"], False), state)

    def test_off_a_mac_a_selection_is_copied_and_is_no_press(self):
        self.assertNotOurs(sel=[0, 3])
        # dragged over, or double clicked in, the conversation
        self.assertNotOurs(focused=False, textDown={"clicks": 1}, pressMoved=True)
        self.assertNotOurs(focused=False, textDown={"clicks": 2})

    def test_a_plain_click_on_the_conversation_is_no_selection(self):
        self.assertEqual(press(textDown={"clicks": 1})["calls"], [["tabs-tasks.close"]])

    def test_on_a_mac_ctrl_c_with_a_selection_counts(self):
        for state in ({"sel": [0, 3]}, {"textDown": {"clicks": 2}}):
            self.assertEqual(press(mac=True, **state)["calls"], [["tabs-tasks.close"]])

    def test_whatever_has_the_keyboard_keeps_it(self):
        self.assertNotOurs(finding=True, findFocused=True)
        self.assertNotOurs(list=["/model"])
        self.assertNotOurs(dict="recording")
        self.assertNotOurs(dict="writing")
        self.assertNotOurs(typing={"box": 1})

    def test_a_card_box_that_went_without_a_blur_holds_nothing_back(self):
        # a secret saved, a question answered: `typing` still names the box that was released
        self.assertEqual(press(typing={"box": 1}, cardGone=True)["calls"], [["tabs-tasks.close"]])

    def test_the_find_bar_open_but_left_is_not_in_the_way(self):
        self.assertEqual(press(finding=True)["calls"], [["tabs-tasks.close"]])

    def test_a_selection_made_between_the_presses_is_copied_and_the_line_goes(self):
        r = press("press(); release(); o.sel = [0, 2]; wait(100); press();")
        self.assertEqual((r["calls"], r["line"]), ([], False))


class Wiring(unittest.TestCase):
    def test_the_key_is_bound_on_the_chat_and_in_its_boxes(self):
        self.assertIn('keys.push({ keystroke: "ctrl-c", action: "chat_quit", context: "chat_view" });', SRC)
        self.assertIn('{ keystroke: "ctrl-c", action: "chat_quit", context: `chat_view > ${ctx}` }', SRC)
        self.assertIn('.on_action("chat_quit", (_e, cx) => this.quitKey(cx))', SRC)
        self.assertIn('.on_key_up((e) => { if (e.key === "c") this.twice.up(); });', SRC)

    def test_the_line_is_drawn_above_the_box(self):
        self.assertRegex(SRC, r"\.child\(this\.quitLine\(t\) \?\? div\(\)\)\n\s+\.child\(this\.composer\(t, st\)\)")
        self.assertIn(".child(WORDS.quitAgain)", method("quitLine"))
        self.assertIn('quitAgain: "Press Ctrl+C again to close the chat"',
                      open(os.path.join(CHAT, "core", "chat-view.js"), encoding="utf-8").read())


if __name__ == "__main__":
    unittest.main()
