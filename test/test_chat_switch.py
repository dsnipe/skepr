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
// Herdr's zoom, one pane a tab. herdr.zoomOnOpen: what a pane opening does to it ("keep" or "drop"); herdr.focusMoves:
// or "move" (to the new pane); pane.focus takes the zoom along (herdr.focusMoves); herdr.late: terminal.keep's pane is
// listed only after that many sleeps.
const herdr = input.herdr ?? {};
const pending = [];
let unzoomed = 0;
const settleZoom = () => { for (const p of world.panes) if (world.panes.filter((x) => x.tab === p.tab).length < 2) p.zoomed = false; };
const zoomTo = (pane) => { const at = world.panes.find((p) => p.pane === pane); for (const p of world.panes) if (p.tab === at.tab) p.zoomed = p === at; settleZoom(); };
const open = (p) => {
  if (herdr.zoomOnOpen === "drop") for (const x of world.panes) if (x.tab === p.tab) x.zoomed = false;
  const had = world.panes.some((x) => x.tab === p.tab && x.zoomed);
  world.panes.push(p);
  if (herdr.zoomOnOpen === "move" && had) zoomTo(p.pane);
};
const panes = () => world.panes.map((p) => ({ ...p, zoomed: Boolean(p.zoomed) }));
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
  // What the person does while a switch runs: { at: a command's name, do: "unzoom" or a pane to zoom }.
  for (const act of input.person ?? []) {
    if (act.at !== name || act.done) continue;
    act.done = true;
    if (act.do === "unzoom") for (const p of world.panes) p.zoomed = false; else zoomTo(act.do);
  }
  if (name === "pane.close") {
    const gone = world.panes.find((p) => p.pane === a.pane);
    // The pane in front goes while the one taking over isn't zoomed: every pane of the tab shows.
    if (gone?.zoomed) unzoomed += 1;
    world.panes = world.panes.filter((p) => p !== gone);
    settleZoom();
  }
  if (name === "pane.zoom") {
    const at = world.panes.find((p) => p.pane === a.pane);
    if (!at) return { error: "no pane " + a.pane };
    if (at.zoomed) { at.zoomed = false; unzoomed += 1; } else { zoomTo(a.pane); world.focused = a.pane; }
  }
  if (name === "pane.focus") {
    world.focused = a.pane;
    const at = world.panes.find((p) => p.pane === a.pane);
    if (herdr.focusMoves && world.panes.some((p) => p.tab === at?.tab && p.zoomed)) zoomTo(a.pane);
  }
  if (name === "pane.split") {
    const pane = "new" + ++next;
    open({ pane, mod: a.mod, tab: tabOf(a.pane), terminal: null });
    return { pane };
  }
  if (name === "terminal.park") {
    if (world.panes.some((p) => p.terminal === t && p.zoomed)) unzoomed += 1;
    world.panes = world.panes.filter((p) => p.terminal !== t);
    settleZoom();
  }
  if (name === "terminal.keep") {
    const pane = "new" + ++next;
    const added = { pane, terminal: t, tab: tabOf(world.focused), app: "claude-code" };
    if (herdr.late) pending.push({ added, left: herdr.late }); else open(added);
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
let ticks = 0;
const tick = async () => {
  // The person's own press while the switch waits for a pane.
  for (const act of input.person ?? []) {
    if (act.at === "sleep" && ++ticks === 2) for (const p of world.panes) p.zoomed = false;
  }
  for (const w of pending) if (--w.left === 0) open(w.added);
};
const cx = { spawn: (fn) => spawned.push(fn({ notify() {}, sleep: tick })), notify() {} };
const settle = async () => {
  while (spawned.length) await spawned.shift();
  for (const w of pending.splice(0)) if (w.left > 0) open(w.added);
};
// The person presses the switch on the pane header: "chat" on a terminal pane, "terminal" on a chat pane.
async function press(step) {
  const header = new Pane();
  const p = world.panes.find((x) => ((step.to ?? step) === "chat" ? x.terminal === "t1" : x.mod === "chat"));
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
  zoomed: world.panes.filter((p) => p.zoomed).map((p) => p.pane),
  front: world.panes.filter((p) => p.zoomed).map((p) => (p.mod === "chat" ? "chat" : p.terminal)),
  unzoomed, order: world.panes.map((p) => p.pane),
}));
"""

# The mod without its imports, as a plain script (its class is all that's exported).
# (guardStart, lib/host-full-view.js, only wraps a view that can't start)
MOD = "const guardStart = (V) => V;\n" + re.sub(r"(?m)^import .*\n", "", SRC).replace("export default class", "class")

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


def play(steps, panes, terminals, shared=None, fail=(), herdr=None, person=()):
    inp = {"steps": steps, "panes": panes, "terminals": terminals, "shared": shared or {}, "fail": list(fail),
           "herdr": herdr or {}, "person": list(person)}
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


# Every way Herdr might treat a zoom when a pane opens, and when the keyboard moves (it says neither).
HERDRS = [{"zoomOnOpen": o, "focusMoves": f, "late": late} for o in ("keep", "drop", "move") for f in (False, True) for late in (0, 3)]
OTHER = {"pane": "s2", "tab": "tab1", "terminal": "t9"}


def zoomed(pane):
    return dict(pane, zoomed=True)


class ChatSwitchKeepsZoom(unittest.TestCase):
    """SF-207: the pane that takes the zoomed one's place is zoomed, both ways."""

    @classmethod
    def setUpClass(cls):
        if shutil.which("node") is None:
            raise unittest.SkipTest("no node")

    def both(self, steps, start, front):
        for herdr in HERDRS:
            out = play(steps, [start, OTHER], [terminal(chat="c1" if start.get("mod") else None)], herdr=herdr)
            self.assertEqual((out["front"], out["unzoomed"], out["toasts"]), (front, 0, []), herdr)
            self.assertEqual(out["focused"], out["zoomed"][0] if front else out["focused"], herdr)
            self.assertEqual(len(out["order"]), 2, herdr)

    def test_a_zoomed_chat_turns_into_a_zoomed_terminal(self):
        self.both(["terminal"], zoomed(chat("c1")), ["t1"])

    def test_a_zoomed_terminal_turns_into_a_zoomed_chat(self):
        self.both(["chat"], zoomed(shell()), ["chat"])

    def test_several_switches_in_a_row(self):
        self.both(["terminal", "chat"] * 3, zoomed(chat("c1")), ["chat"])
        self.both(["chat", "terminal"] * 3, zoomed(shell()), ["t1"])

    def test_not_zoomed_stays_not_zoomed(self):
        for herdr in HERDRS:
            for steps in (["terminal"], ["terminal", "chat"]):
                out = play(steps, [chat("c1"), OTHER], [terminal(chat="c1")], herdr=herdr)
                self.assertEqual((out["zoomed"], out["unzoomed"]), ([], 0), (herdr, steps))

    def test_another_pane_zoomed_stays_so(self):
        for herdr in HERDRS:
            # towards the chat: the split is never late
            if herdr["zoomOnOpen"] == "keep" and not herdr["focusMoves"]:
                out = play(["chat"], [shell(), zoomed(OTHER)], [terminal()], herdr=herdr)
                self.assertEqual((out["zoomed"], out["unzoomed"]), (["s2"], 0), herdr)
            # (a late pane lands after the chat closed here; a Herdr that moves a zoom with pane.focus moved it itself)
            if herdr["zoomOnOpen"] == "keep" and not herdr["late"] and not herdr["focusMoves"]:
                out = play(["terminal"], [chat("c1"), zoomed(OTHER)], [terminal(chat="c1")], herdr=herdr)
                self.assertEqual((out["zoomed"], out["unzoomed"]), (["s2"], 0), herdr)

    def test_a_tab_with_one_pane_is_never_zoomed(self):
        out = play(["terminal", "chat"], [chat("c1")], [terminal(chat="c1")])
        self.assertEqual((out["zoomed"], out["unzoomed"]), ([], 0))

    def test_what_the_person_does_during_the_switch_wins(self):
        for start, step in ((zoomed(chat("c1")), "terminal"), (zoomed(shell()), "chat")):
            last = "pane.close" if step == "terminal" else "terminal.park"
            for do, front in (("unzoom", []), ("s2", ["t9"])):
                # after the zoom was passed on, before the old pane goes
                out = play([step], [start, OTHER], [terminal(chat="c1" if step == "terminal" else None)],
                           person=[{"at": last, "do": do}])
                self.assertEqual((out["front"], out["unzoomed"]), (front, 0), (step, do))
        out = play(["chat"], [zoomed(shell()), OTHER], [terminal()], herdr={"zoomOnOpen": "keep"},
                   person=[{"at": "pane.split", "do": "s2"}])
        self.assertEqual(out["front"], ["t9"])
        self.assertNotEqual(out["focused"], out["order"][-1])

    def test_an_unzoom_while_the_terminal_is_still_opening_wins(self):
        out = play(["terminal"], [zoomed(chat("c1")), OTHER], [terminal(chat="c1")], herdr={"late": 5},
                   person=[{"at": "sleep"}])
        self.assertEqual((out["zoomed"], out["unzoomed"], len(out["order"])), ([], 0, 2))

    def test_a_terminal_pane_that_never_shows_keeps_the_zoomed_chat(self):
        out = play(["terminal"], [zoomed(chat("c1")), OTHER], [terminal(chat="c1")], herdr={"late": 1000})
        self.assertEqual((out["zoomed"], out["unzoomed"], out["label"], len(out["toasts"])), (["c1"], 0, "c1", 1))

    def test_a_switch_that_fails_half_way_leaves_the_old_pane_zoomed(self):
        for herdr in HERDRS:
            for step, fail, start, chat_label in (("terminal", "pane.close", zoomed(chat("c1")), "c1"),
                                                  ("terminal", "terminal.keep", zoomed(chat("c1")), "c1"),
                                                  ("chat", "terminal.park", zoomed(shell()), None),
                                                  ("chat", "pane.split", zoomed(shell()), None)):
                out = play([step], [start, OTHER], [terminal(chat=chat_label)], fail=[fail], herdr=herdr)
                self.assertEqual((out["zoomed"], out["unzoomed"], len(out["toasts"])), ([start["pane"]], 0, 1), (herdr, fail))

    def test_an_agent_with_its_own_pane_takes_the_zoom_of_its_chat(self):
        for herdr in HERDRS:
            out = play(["terminal"], [zoomed(chat("c1")), shell(), OTHER], [terminal(chat="c1")], herdr=herdr)
            self.assertEqual((out["front"], out["unzoomed"], out["focused"]), (["t1"], 0, "s1"), herdr)


if __name__ == "__main__":
    unittest.main()
