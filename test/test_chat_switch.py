"""The pane header's Chat | Terminal switch (mods/pane-chat/main.js) lands on one chat view (SF-45: switching a
space back to Chat showed the chat twice). The mod is run as written, in node, against a small model of the window:
panes, terminals and their labels, and the herdr-app commands the switch uses."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, "mods", "pane-chat", "main.js")
SRC = open(MAIN, encoding="utf-8").read()

HARNESS = r"""
const input = %(input)s;
let next = 0;
const world = { panes: input.panes, terminals: input.terminals, shared: input.shared ?? {}, focused: null, toasts: [], fail: input.fail ?? [] };
const panes = () => world.panes.map((p) => ({ ...p }));
const terminals = () => world.terminals.map((k) => ({ ...k, labels: { ...k.labels } }));
const spaces = () => [];
const chatPane = (k) => k?.labels?.["herdr.chat"] || null;
const chatLabel = (p) => p;
const shared = (k) => world.shared[k];
const setShared = (k, v) => { world.shared[k] = v; };
const toast = (t) => world.toasts.push(t.title);
const plainError = (e) => String(e.message ?? e);
const tabOf = (id) => world.panes.find((p) => p.pane === id)?.tab;
function command(name, a) {
  if (world.fail.includes(name)) return { error: name + " failed" };
  const t = a.terminal;
  if (name === "pane.close") world.panes = world.panes.filter((p) => p.pane !== a.pane);
  if (name === "pane.focus") world.focused = a.pane;
  if (name === "pane.split") {
    const pane = "new" + ++next;
    world.panes.push({ pane, mod: a.mod, tab: tabOf(a.pane), terminal: null });
    return { pane };
  }
  if (name === "terminal.park") world.panes = world.panes.filter((p) => p.terminal !== t);
  if (name === "terminal.keep") {
    const pane = "new" + ++next;
    world.panes.push({ pane, terminal: t, tab: tabOf(world.focused), app: "claude-code" });
    return { pane };
  }
  return {};
}
const run = (name, args) => { command(name, args ?? {}); };
const exec = async (bin, argv) => {
  const args = {};
  for (let i = 2; i < argv.length; i += 2) args[argv[i].slice(2)] = argv[i].startsWith("--props") ? JSON.parse(argv[i + 1]) : argv[i + 1];
  const out = command(argv[1], args);
  return { code: out.error ? 1 : 0, stdout: JSON.stringify(out), stderr: "" };
};
const hc = async (argv) => {
  const k = world.terminals.find((x) => x.address === argv[1]);
  for (const kv of argv.slice(2)) {
    const [key, ...v] = kv.split("=");
    if (v.join("=")) k.labels[key] = v.join("="); else delete k.labels[key];
  }
  return { code: 0 };
};
class View {}
%(mod)s
const spawned = [];
const cx = { spawn: (fn) => spawned.push(fn({ notify() {} })), notify() {} };
const settle = async () => { while (spawned.length) await spawned.shift(); };
// The person presses the switch on the pane header: "chat" on a terminal pane, "terminal" on a chat pane.
async function press(step) {
  const header = new Pane();
  const p = world.panes.find((x) => (step === "chat" ? x.terminal === "t1" : x.mod === "chat"));
  const at = step.pane ? world.panes.find((x) => x.pane === step.pane) : p;
  if ((step.to ?? step) === "chat") header.toChat({ ...at }, cx);
  else header.toTerminal(at.pane, cx);
}
for (const step of input.steps) {
  await press(step.first ?? step);
  if (step.first) {
    // the second press comes once the terminal has its pane, with the first swap still running
    while (!world.panes.some((p) => p.terminal === "t1")) await null;
    await press(step.then);
  }
  await settle();
}
console.log(JSON.stringify({
  chats: world.panes.filter((p) => p.mod === "chat").map((p) => p.pane),
  terminals: world.panes.filter((p) => p.terminal).map((p) => p.terminal),
  label: world.terminals[0].labels["herdr.chat"] ?? null,
  focused: world.focused, toasts: world.toasts,
}));
"""

# The mod without its imports, as a plain script (its class is all that's exported).
MOD = re.sub(r"(?m)^import .*\n", "", SRC).replace("export default class", "class")

SLOTS = {"coordinator.slots": {"coord-1": {"pane": "c1", "tab": "tab1"}}}


def terminal(chat=None, slot=None, address="t1"):
    labels = {}
    if chat:
        labels["herdr.chat"] = chat
    if slot:
        labels["herdr.chat.slot"] = slot
        labels["herdr.chat.origin"] = "slot:" + slot
    return {"address": address, "state": "live", "labels": labels}


def chat(pane, tab="tab1"):
    return {"pane": pane, "mod": "chat", "tab": tab, "terminal": None}


def shell(pane="s1", address="t1", tab="tab1"):
    return {"pane": pane, "tab": tab, "terminal": address, "app": "claude-code"}


def play(steps, panes, terminals, shared=None, fail=()):
    inp = {"steps": steps, "panes": panes, "terminals": terminals, "shared": shared or {}, "fail": list(fail)}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "switch.mjs")
        with open(path, "w") as f:
            f.write(HARNESS % {"input": json.dumps(inp), "mod": MOD})
        out = subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


class ChatSwitchKeepsOneChat(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if shutil.which("node") is None:
            raise unittest.SkipTest("no node")

    def test_the_reported_state_reuses_the_assistant_chat(self):
        # The chat still open beside its terminal, the label gone: Chat must not split a second one.
        out = play(["chat"], [chat("c1"), shell()], [terminal(slot="coord-1")], SLOTS)
        self.assertEqual((out["chats"], out["terminals"], out["label"], out["focused"]), (["c1"], [], "c1", "c1"))

    def test_a_worker_chat_left_by_a_failed_switch_is_reused(self):
        out = play(["terminal", "chat"], [chat("c1")], [terminal(chat="c1")], fail=["pane.close"])
        self.assertEqual((out["chats"], out["terminals"], out["label"]), (["c1"], [], "c1"))

    def test_switching_back_and_forth_never_adds_panes(self):
        out = play(["terminal", "chat"] * 4, [chat("c1")], [terminal(chat="c1", slot="coord-1")], SLOTS)
        self.assertEqual((len(out["chats"]), out["terminals"], out["toasts"]), (1, [], []))

    def test_chat_with_a_terminal_beside_its_labelled_chat_closes_the_terminal(self):
        out = play(["chat"], [chat("c1"), shell()], [terminal(chat="c1")])
        self.assertEqual((out["chats"], out["terminals"]), (["c1"], []))

    def test_a_duplicate_already_there_gets_no_third_chat(self):
        out = play(["chat"], [chat("c1"), chat("c2"), shell()], [terminal(chat="c2", slot="coord-1")], SLOTS)
        self.assertEqual((out["chats"], out["terminals"], out["label"]), (["c1", "c2"], [], "c2"))

    def test_terminal_on_either_copy_and_back_adds_no_chat(self):
        for pane, stays in (("c1", "c2"), ("c2", "c1")):
            panes, ts = [chat("c1"), chat("c2")], [terminal(chat="c2", slot="coord-1")]
            out = play([{"to": "terminal", "pane": pane}], panes, ts, SLOTS)
            self.assertEqual((out["chats"], out["terminals"], out["label"]), ([stays], ["t1"], None), pane)
            out = play([{"to": "terminal", "pane": pane}, "chat"], panes, ts, SLOTS)
            self.assertEqual((out["chats"], out["terminals"], out["label"]), ([stays], [], stays), pane)

    def test_a_press_on_the_other_header_mid_swap_keeps_a_view(self):
        out = play([{"first": "terminal", "then": "chat"}], [chat("c1")], [terminal(chat="c1", slot="coord-1")], SLOTS)
        self.assertEqual(len(out["chats"]) + len(out["terminals"]), 1)

    def test_a_chat_of_another_agent_or_tab_is_left_alone(self):
        out = play(["chat"], [chat("c1"), chat("other"), chat("far", "tab2"), shell()],
                   [terminal(slot="coord-1"), terminal(chat="other", address="t2")], SLOTS)
        self.assertEqual(out["chats"], ["c1", "other", "far"])

    def test_a_chat_in_another_tab_is_gone_to_past_a_copy_here(self):
        out = play(["chat"], [chat("c1"), chat("far", "tab2"), shell()], [terminal(chat="far", slot="coord-1")], SLOTS)
        self.assertEqual((out["chats"], out["terminals"], out["focused"]), (["c1", "far"], ["t1"], "far"))

    def test_a_chat_open_in_another_tab_is_gone_to(self):
        out = play(["chat"], [chat("far", "tab2"), shell()], [terminal(chat="far")])
        self.assertEqual((out["chats"], out["terminals"], out["focused"]), (["far"], ["t1"], "far"))


if __name__ == "__main__":
    unittest.main()
