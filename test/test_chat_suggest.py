"""The window chat's suggested next message (mods/chat/main.js, SF-83): grey in an empty box, Tab fills it in, Ctrl+Enter
sends it now. The methods are run as written in main.js, in node, with the box and send() stubbed."""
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


def method(sig):
    m = re.search(r"\n  " + re.escape(sig) + r" \{\n.*?\n  \}\n", SRC, re.S)
    return m.group(0).strip() if m else None


METHODS = [method(s) for s in ("nextMessage()", "ghost()", "takeGhost(cx)", "enter(cx, hold)", "send(cx, hold = false)")]

HARNESS = r"""
const newId = (l) => l + "1", mentions = { expand: (t) => t, expandTasks: (t) => t, expandSessions: (t) => t }, note = () => {}, openCard = () => input.self?.card, mainSpent = () => Boolean(input.self?.cardPressed);
const input = %(input)s;
const obj = { %(methods)s };
const out = { delivered: [], queued: [] };
let value = input.value ?? "";
const self = Object.assign(obj, {
  box: { value: () => value, set_value: (v) => { value = v; }, focus: () => {} },
  conv: { items: input.items }, asks: [], pending: [], files: [], queue: [], picked: [], pickedTasks: [], pickedSessions: [],
  quote: null, recall: -1, dict: { state: "idle" }, suggestions: () => [], status: () => input.status,
  deliver: (m) => out.delivered.push(m.text), hold: (m) => out.queued.push(m.text), saveSoon: () => {}, modelCommand: () => {},
}, input.self ?? {});
const cx = { timer: { after: () => {} }, notify: () => {} };
out.ghost = self.ghost()?.text ?? null;
if (input.key === "tab") self.takeGhost(cx);
else if (input.key === "send-files") { self.files = [{ name: "a.png" }]; self.send(cx); self.pending = []; out.after = self.ghost()?.text ?? null; }
else if (input.key) self.enter(cx, input.key === "ctrl-enter");
out.value = value;
console.log(JSON.stringify(out));
"""

REPLY = [{"kind": "user", "id": "u1", "text": "hi"},
         {"kind": "agent", "id": "a1", "text": "Merge it?", "suggest": "yes, merge it"},
         {"kind": "tools", "id": "t1"}]


def run(key=None, items=REPLY, status="idle", value="", **own):
    inp = {"key": key, "items": items, "status": status, "value": value, "self": own}
    script = HARNESS % {"methods": ",\n".join(METHODS), "input": json.dumps(inp)}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "suggest.mjs")
        with open(path, "w") as f:
            f.write(script)
        out = subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


@unittest.skipIf(shutil.which("node") is None, "no node")
class ChatSuggest(unittest.TestCase):
    def test_methods_are_found(self):
        self.assertNotIn(None, METHODS)

    def test_shown_in_an_empty_box_after_the_agents_reply(self):
        self.assertEqual(run()["ghost"], "yes, merge it")

    def test_not_shown(self):
        later_user = REPLY + [{"kind": "user", "id": "u2", "text": "no"}]
        later_reply = REPLY + [{"kind": "agent", "id": "a2", "text": "Merged."}]
        error = REPLY + [{"kind": "error", "id": "e1", "text": "boom"}]
        asked = REPLY + [{"kind": "ask", "id": "q1"}]
        picture = REPLY + [{"kind": "user", "id": "u2", "images": 1}]
        for case in ({"items": later_user}, {"items": later_reply}, {"items": error}, {"items": asked}, {"items": picture}, {"card": True}, {"sasks": [{"name": "KEY"}]}, {"value": "half"},
                     {"files": [{"name": "a.png"}]}, {"asks": [{}]}, {"pending": [{}]}, {"suggestOn": False},
                     {"suggestSpent": "a1"}, {"status": "blocked"}):
            with self.subTest(case=case):
                self.assertIsNone(run(**case)["ghost"])

    def test_ctrl_enter_sends_it(self):
        out = run("ctrl-enter")
        self.assertEqual(out["delivered"], ["yes, merge it"])
        self.assertEqual(out["value"], "")

    def test_ctrl_enter_sends_it_now_while_the_agent_works_as_enter_does(self):
        out = run("ctrl-enter", status="working")
        self.assertEqual((out["delivered"], out["queued"]), (["yes, merge it"], []))

    def test_a_press_that_still_belongs_to_a_card_s_button_sends_nothing(self):
        out = run("ctrl-enter", cardPressed=True)
        self.assertEqual((out["delivered"], out["queued"], out["value"]), ([], [], ""))
        self.assertEqual(run("enter", value="hi", cardPressed=True)["delivered"], ["hi"], "plain Enter is the box's own")

    def test_ctrl_enter_with_words_still_holds_them(self):
        out = run("ctrl-enter", status="working", value="later")
        self.assertEqual((out["delivered"], out["queued"]), ([], ["later"]))

    def test_ctrl_enter_without_a_suggestion_sends_nothing(self):
        out = run("ctrl-enter", items=[{"kind": "agent", "id": "a1", "text": "Done."}])
        self.assertEqual((out["delivered"], out["queued"]), ([], []))

    def test_plain_enter_in_an_empty_box_sends_nothing(self):
        self.assertEqual(run("enter")["delivered"], [])

    def test_a_picture_sent_alone_uses_the_suggestion_up_before_the_log_has_it(self):
        self.assertIsNone(run("send-files")["after"])

    def test_tab_fills_it_in(self):
        out = run("tab")
        self.assertEqual((out["value"], out["delivered"]), ("yes, merge it", []))


if __name__ == "__main__":
    unittest.main()
