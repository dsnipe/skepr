// Who last took the keyboard in the window (shared "keyboard.holder" = { who, at }): a chat's box (its areaKey(): its
// pane, or "thread" for a task's chat in the Tasks panel), or the Tasks panel's list or search ("tasks"). The Tasks
// panel is a layout block, not a pane, so Herdr still counts the Assistant chat's pane as focused while the person
// types there; that chat gives its box the keyboard back only while it is the holder (#633).
import { shared, setShared, exec, props, focused } from "herdr";

export const KEY_HOLDER = "keyboard.holder";

// A press or focus in `who`: it holds the keyboard now (written only when that changes).
export function holdKeys(who) {
  if (!who || shared(KEY_HOLDER)?.who === who) return;
  setShared(KEY_HOLDER, { who, at: Date.now() });
}

// Whether someone else than `mine` took the keyboard last.
export const keysElsewhere = (holder, mine) => Boolean(holder?.who && holder.who !== mine);

// A dialog with a text field (New space, #752) holds the keyboard while it is open: "dialog:<name>", its `at` renewed
// every few seconds (keepKeys()), so one gone without a word stops holding it soon. A chat behind it takes nothing back
// meanwhile, not even when its agent restarts or its pane is focused again.
export const DIALOG_FRESH = 6000;
const isDialog = (holder) => String(holder?.who ?? "").startsWith("dialog:");

export function keepKeys(who, now = Date.now()) {
  const h = shared(KEY_HOLDER);
  if (h?.who === who && now - (h.at ?? 0) < DIALOG_FRESH / 3) return;
  setShared(KEY_HOLDER, { who, at: now });
}

// The dialog closing: nobody holds the keyboard, so the chat behind it gives its box the keyboard back.
export function dropKeys(who) {
  if (shared(KEY_HOLDER)?.who === who) setShared(KEY_HOLDER, { who: null, at: Date.now() });
}

// A dialog holds the keyboard now.
export const dialogHolds = (holder, now = Date.now()) => isDialog(holder) && now - (holder.at ?? 0) < DIALOG_FRESH;

// The holder as it counts now: a dialog's that wasn't renewed is no one's.
export const liveHolder = (holder, now = Date.now()) => (isDialog(holder) && !dialogHolds(holder, now) ? null : holder);

// A window open over this view keeps the keyboard until it closes (SF-179): Herdr's own Commands palette, any dialog,
// popup or menu, while Herdr still counts the pane under it as focused. Mods get no list of them and the palette writes
// nothing shared, so this asks `herdr-app status`. A kept `window` takes no keys by itself and stays open for days:
// it holds nothing back. A view that is itself an overlay (a task's chat dialog) doesn't count itself. No answer: covered.
async function covered(mine) {
  try {
    const list = JSON.parse((await exec("herdr-app", ["status"], { timeout: 5000 })).stdout).overlays;
    return list.some((o) => o?.kind !== "window" && (o?.id ?? o) !== mine);
  } catch {
    return true;
  }
}

// Forget the wait for `target`: the next request asks at once, for one who knows the window that covered it has just gone
// (the plan popup), rather than at the old wait's next turn.
export function dropWait(target) { asking.delete(target); }

// A waiting request asks again every half second at first (a palette opened and closed), then less often (a window left
// open: each ask runs a program), for ten minutes at most.
const SOON = 500, LATER = 1500, SOON_FOR = 5000, AT_MOST = 600000;
// The wait per target: { take, moved, at: when it was last heard of }. The mark runs out by itself, as lib/once.js's: the
// window can cut a task off ("interrupted", SF-177), running no `finally`, and an answer may never come. Past STALE (the
// ask's 5 s timeout and a sleep, with room) the next request starts its own wait.
const STALE = 10000;
const asking = new WeakMap();

// Notes where the person is now, and answers later whether they moved on: another pane, another area holding the
// keyboard (a dialog's doesn't count), or whatever `mark()` reads changed. Take it at their press when what follows is
// slow (a read over SSH, dictation being written down, a file picker).
export function watch(mark = () => null) {
  const other = () => { const h = liveHolder(shared(KEY_HOLDER)); return !h?.who || isDialog(h) ? null : h.who; };
  const pane = () => focused()?.pane ?? null;
  const before = { holder: other(), pane: pane(), mark: mark() };
  return () => (other() ?? before.holder) !== before.holder || pane() !== before.pane || mark() !== before.mark;
}

// Every focus that isn't the person's own press or key (a render, a timer, an arriving event) goes through here.
// `take` moves the keyboard to `target`; while something is open over the view this waits for it to close, since the
// request may not come again. A newer request for the same target takes over the wait already running (a redraw a second
// must not restart it for ever when Herdr is slow to answer). Dropped once the person moved on (`moved`, from watch()).
// `take` checks its own reasons again.
export function takeKeys(cx, target, take, moved = watch()) {
  if (moved()) return;
  const now = Date.now(), held = asking.get(target);
  const waiting = Boolean(held) && Math.abs(now - held.at) < STALE;
  const wait = waiting ? held : { at: now };
  Object.assign(wait, { take, moved });
  asking.set(target, wait);
  if (waiting) return;
  const mine = props()?.overlay;
  cx.spawn(async (cx) => {
    try {
      for (let waited = 0, again = SOON; waited <= AT_MOST; waited += again) {
        wait.at = Date.now();
        const open = await covered(mine);
        if (asking.get(target) !== wait || wait.moved()) return;  // taken over after running out, or moved on
        if (!open) return wait.take();
        again = waited < SOON_FOR ? SOON : LATER;
        await cx.sleep(again);
      }
    } finally {
      if (asking.get(target) === wait) asking.delete(target);
    }
  });
}
