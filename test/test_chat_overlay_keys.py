"""SF-179: nothing takes the keyboard from a window open over the view (Herdr's Commands palette, a dialog, a popup, a
menu). Herdr counts the chat's pane as focused under it, so a redraw gave the message box the keyboard back mid-typing.
The gate (lib/keyholder.js takeKeys) and the chat's refocus() are run as written, in node, with the window stubbed:
`herdr-app status` answers with the overlays of the case."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


SRC = read("mods", "chat", "main.js")
REFOCUS = re.search(r"\n  refocus\(paneFocused, showsBox, cx\) \{\n.*?\n  \}\n", SRC, re.S)
CLOSE_OPEN = re.search(r"\n  closeOpen\(cx, moved\) \{\n.*?\n  \}\n", read("mods", "tasks", "main.js"), re.S)
TAKEBOX = re.search(r"\n  takeBox\(cx, still = .*?\n  watchBox\(\) \{[^\n]*\n", SRC, re.S)

HARNESS = r"""
let overlays = [], broken = false, mine = undefined, holder = null;
const shared = () => holder, setShared = (_k, v) => { holder = v; };
const props = () => ({ overlay: mine });
let pane = "p1";
const focused = () => ({ pane });
let exec = async () => ({ stdout: broken ? "" : JSON.stringify({ overlays }) });
%(lib)s
const obj = { %(refocus)s, %(box)s };
let focus = 0, timers = [], jobs = [];
const self = { box: { focus: () => focus++ }, wasFocused: true, hadBox: true, focused: false, call: null, press: null,
  pressMoved: false, refocusAt: 0, areaKey: () => "pane", cardKeys: () => false, takeBox: obj.takeBox, watchBox: obj.watchBox };
// A waiting request sleeps: each wake is one more look at what is open.
let sleeping = [];
const cx = { timer: { after: (_ms, fn) => timers.push(fn) }, spawn: (fn) => jobs.push(fn(cx)),
  sleep: () => new Promise((r) => sleeping.push(r)) };
const tick = () => new Promise((r) => setTimeout(r, 0));
async function wake() { for (const r of sleeping.splice(0)) r(); await tick(); await tick(); }
// One redraw, its timers fired and the status answers in; returns how often the box took the keyboard.
async function draw(state = {}, times = 1) {
  const before = focus;
  for (let i = 0; i < times; i++) {
    Object.assign(self, { refocusAt: 0 }, state);
    obj.refocus.call(self, true, true, cx);
    for (const fn of timers.splice(0)) fn(cx);
    await tick(); await tick();
    await wake();  // a wait already running looks again (in the window: half a second later)
  }
  return focus - before;
}
const palette = { id: "o1", mod: "palette", kind: "dialog" };
%(body)s
"""


@unittest.skipIf(REFOCUS is None or shutil.which("node") is None, "main.js refocus() not found or no node")
class OverlayKeepsTheKeyboard(unittest.TestCase):
    def node(self, body):
        lib = re.sub(r"^import .*$", "", read("lib", "keyholder.js"), flags=re.M).replace("export ", "")
        script = HARNESS % {"lib": lib, "refocus": REFOCUS.group(0).strip(), "box": TAKEBOX.group(0).strip().replace("\n  }\n", "\n  },\n"),
                            "body": body + "\nprocess.exit(0);"}
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "o.mjs")
            with open(path, "w") as f:
                f.write(script)
            out = subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout
        return json.loads(out)

    def test_redraws_under_an_open_palette_take_nothing_and_closing_it_gives_the_box_back(self):
        self.assertEqual(self.node("""
overlays = [palette];
const open = await draw({}, 20);
overlays = [];
console.log(JSON.stringify([open, await draw()]));"""), [0, 1])

    def test_the_pane_newly_focused_under_an_overlay_takes_nothing(self):
        # both of its timers (at once and 600 ms later): the later one takes over the earlier
        self.assertEqual(self.node("""
overlays = [palette];
const under = await draw({ wasFocused: false });
overlays = [];
console.log(JSON.stringify([under, await draw({ wasFocused: false })]));"""), [0, 1])  # the 600 ms one takes over

    def test_a_chat_that_is_itself_a_dialog_keeps_its_box_until_something_opens_over_it(self):
        self.assertEqual(self.node("""
mine = "thread";
overlays = [{ id: "thread", mod: "chat", kind: "dialog" }];
const alone = await draw();
overlays.push(palette);
console.log(JSON.stringify([alone, await draw()]));"""), [1, 0])

    def test_a_floating_window_takes_no_keys_so_it_holds_nothing_back(self):
        self.assertEqual(self.node("""
overlays = [{ id: "w1", mod: "x", kind: "window" }];
console.log(JSON.stringify(await draw()));"""), 1)

    def test_no_answer_about_overlays_takes_nothing(self):
        self.assertEqual(self.node("""
broken = true;
console.log(JSON.stringify(await draw()));"""), 0)

    def test_one_refused_request_is_taken_when_the_window_closes_without_another_redraw(self):
        self.assertEqual(self.node("""
overlays = [palette];
const under = await draw({ wasFocused: false });
await wake();
const still = focus;
overlays = [];
await wake();
await wake();
console.log(JSON.stringify([under, still, focus]));"""), [0, 0, 1])

    def test_a_waiting_request_is_dropped_once_the_person_moved_on(self):
        # another pane, the Tasks panel taking the keyboard (#633), a press in the chat
        for moved in ('pane = "p2";', 'holder = { who: "tasks", at: Date.now() };', "self.press = { at: Date.now() };"):
            with self.subTest(moved=moved):
                self.assertEqual(self.node("""
overlays = [palette];
await draw();
%s
overlays = [];
await wake();
console.log(JSON.stringify(focus));""" % moved), 0)

    def test_a_dialog_of_ours_closing_is_not_moving_on(self):
        self.assertEqual(self.node("""
overlays = [palette];
await draw();
holder = { who: "dialog:newspace", at: Date.now() };
await wake();
holder = { who: null, at: Date.now() };
overlays = [];
await wake();
console.log(JSON.stringify(focus));"""), 1)

    def test_a_move_during_a_slow_answer_is_seen_from_the_press(self):
        # watch() at the press, the answer later: moved meanwhile, nothing is taken; not moved, it is
        self.assertEqual(self.node("""
let taken = 0;
const press = watch();
pane = "p2";
takeKeys(cx, {}, () => taken++, press);
const stay = watch();
takeKeys(cx, {}, () => taken++, stay);
await tick(); await tick();
console.log(JSON.stringify(taken));"""), 1)


    def test_redraws_faster_than_the_answer_do_not_restart_the_wait(self):
        self.assertEqual(self.node("""
let answer;
const slow = new Promise((r) => (answer = r));
const real = exec;
exec = async () => { await slow; return real(); };
for (let i = 0; i < 5; i++) { self.refocusAt = 0; obj.refocus.call(self, true, true, cx); for (const fn of timers.splice(0)) fn(cx); }
const waits = jobs.length;
answer();
await tick(); await tick();
console.log(JSON.stringify([waits, focus]));"""), [1, 1])

    def test_a_request_already_stale_does_not_cancel_a_waiting_one(self):
        self.assertEqual(self.node("""
let taken = [];
const target = {};
const stale = watch();
pane = "p2";
overlays = [palette];
takeKeys(cx, target, () => taken.push("good"));
takeKeys(cx, target, () => taken.push("stale"), stale);
await tick(); await tick();
overlays = [];
await wake();
console.log(JSON.stringify(taken));"""), ["good"])

    def test_an_answer_coming_back_leaves_the_tasks_search_field(self):
        # closeOpen() of mods/tasks/main.js, as written: the person went to the search field since their press
        self.assertEqual(self.node("""
const tasks = { %s };
let listed = 0;
Object.assign(tasks, { searching: false, cards: {}, keepOpen() {}, turnHeld: () => false, listFocus: { focus: () => listed++ } });
const press = watch(() => tasks.searching);
tasks.searching = true;
tasks.closeOpen(cx, press);
await tick(); await tick();
const searching = listed;
tasks.searching = false;
tasks.closeOpen(cx, watch(() => tasks.searching));
await tick(); await tick();
console.log(JSON.stringify([searching, listed]));""" % CLOSE_OPEN.group(0).strip()), [0, 1])

    def test_a_wait_cut_off_without_its_finally_does_not_block_the_box_for_good(self):
        # the window's "interrupted", or an answer that never comes: neither catch nor finally runs
        self.assertEqual(self.node("""
let taken = [];
const target = {};
const real = exec;
let late;
exec = () => new Promise((r) => (late = r));  // never settles by itself
takeKeys(cx, target, () => taken.push("first"));
exec = real;
takeKeys(cx, target, () => taken.push("soon after"));  // still counted as waiting
await tick();
const before = [...taken];
const clock = Date.now;
Date.now = () => clock() + 20000;
takeKeys(cx, target, () => taken.push("later"));
await tick(); await tick();
late({ stdout: JSON.stringify({ overlays: [] }) });  // the old one answers after all: it takes nothing
await tick(); await tick();
console.log(JSON.stringify([before, taken]));"""), [[], ["later"]])

    def test_a_window_left_open_is_asked_about_less_often(self):
        self.assertEqual(self.node("""
const naps = [];
cx.sleep = (ms) => { naps.push(ms); return new Promise((r) => sleeping.push(r)); };
overlays = [palette];
takeKeys(cx, {}, () => {});
await tick();
for (let i = 0; i < 12; i++) await wake();
console.log(JSON.stringify([naps[0], naps[naps.length - 1]]));"""), [500, 1500])


class EveryUnaskedFocusGoesThroughTheGate(unittest.TestCase):
    """Focus from a render, a timer or an arriving event (not the person's own press or key)."""

    def test_chat(self):
        # each way the box is taken unasked: the pane's redraws, its "focus" command, words filled in from a file and
        # from another mod, dictation ending, files picked
        for line in ('if (c === "focus") { this.takeBox(cx);', "this.takeBox(cx, () =>"):
            self.assertIn(line, SRC)
        self.assertEqual(SRC.count("this.takeBox(cx);"), 5)  # the file's words, "focus", another mod's words, a card that went, a recording begun
        self.assertEqual(SRC.count("this.takeBox(cx, undefined, moved);"), 2)  # dictation, files picked: from the press
        for target in ("this.callFocus", "this.secretCards"):
            self.assertIn("takeKeys(cx, %s," % target, SRC)
        self.assertEqual(SRC.count("takeKeys(cx, "), 4)  # takeBox, the call's two, the secret card
        for bare in (r"timer\.after\(\d+, \(\) => this\.box\.focus\(\)\)", r"after\(0, \(\) => this\.secretCards\.focus"):
            self.assertIsNone(re.search(bare, SRC), bare)

    def test_tasks(self):
        tasks = read("mods", "tasks", "main.js")
        self.assertIn('takeKeys(cx, this.listFocus,', tasks)  # its "focus" command
        self.assertIn("this.focusCard(ask, cx, moved)", tasks)  # another machine's ask, read later
        self.assertEqual(tasks.count("this.finish(key, spec, cx, moved)"), 3)  # answers that come back later


if __name__ == "__main__":
    unittest.main()
