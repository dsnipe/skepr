// The next-wait key (Cmd+Y, SF-269): opens the next thing that waits on the person, from every space and machine. The Tasks
// panel has the list and its order (Waits on you) and opens the card (mods/tasks takeTurn()); this asks it, from the tab bar,
// which is always loaded. shared "tasks.turn" = { at, pane (where the keyboard goes back to), tasks (it was in the panel) }.
// The lists here are up to 20 s old, so before it says nothing waits it reads them once more (inbox.js lookAgain()).
// Shared: the source is lib/next-wait.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { focused, run, setShared, shared } from "herdr";
import { count, readyCount, waitKeys, lookAgain } from "./inbox.js";
import { NOTHING_WAITS } from "./core/turn.js";
import { Once } from "./once.js";
import { go } from "./repeat.js";
import { NOTHING_TOAST, dropToast, toast } from "./ui.js";

// A task whose agent asks is in the list before its question is known here.
const waits = () => Boolean(count() || readyCount() || (shared("inbox.tasks") ?? []).some((x) => x.kind === "asks"));

// A slow machine holds the words back no longer than this; what it brings later takes them away.
const LOOK = 3000;
const looks = new Once(LOOK * 2); // one press is looked up at a time

export function nextWait(cx) {
  if (waits()) { looks.drop(); return open(); }
  const n = looks.take();
  if (!n) return; // a press while it looks: that look answers
  go(cx, async (cx) => {
    let read = false;
    const done = () => { read = true; };
    lookAgain().then(done, done);
    // what one machine has is opened at once, whatever the others still read
    for (let t = 0; t < LOOK && !read && !waits(); t += 100) await cx.sleep(100);
    // a later press has answered
    if (n !== looks.seq || !looks.at) return;
    looks.done(n);
    if (waits()) open();
    else sayNothing();
  });
}

export function sayNothing() {
  toast({ key: NOTHING_TOAST, title: NOTHING_WAITS, level: "info", waited: waitKeys() });
}

function open() {
  dropToast(NOTHING_TOAST);
  setShared("tasks.turn", { at: Date.now(), pane: focused()?.pane ?? null, tasks: shared("keyboard.holder")?.who === "tasks" });
  run("layout.select", { stack: "panel-body", child: "tasks" });
  run("layout.show", { id: "panel" });
}
