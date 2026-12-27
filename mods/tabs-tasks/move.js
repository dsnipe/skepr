// Move to tab… (SF-210): a session goes, with its conversation and still running, beside what another tab of its space shows. Herdr's own
// drag moves a pane only inside its tab. The steps are the Chat | Terminal switch's (mods/pane-chat): a session in a terminal is parked and kept
// beside the pane in front, one behind its chat gets a chat there and the old one closes. Nothing is stopped or started again.
// The menu asks (mods/menu-tasks) and the tab bar does it (mods/tabs-tasks): work begun in a menu ends with the menu.
// Shared: the source is lib/move.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/move.js, never a mod's copy, then run bin/sync-shared.

import { exec, focused, hc, run, setShared, shared } from "herdr";
import { panes, spaces, terminals } from "./live.js";
import { chatLabel, chatPane } from "./core/spaces.js";
import { builtInRole } from "./core/roles.js";
import { plainError, toast, toastWho } from "./ui.js";
import { onlyLeadView } from "./lead-tab.js";

const ASK = "tabs-tasks.move";
const FRESH = 10_000;
const KNOWN = "pane-chat.chats"; // which chat pane shows an agent (mods/pane-chat)

const find = (address) => terminals().find((k) => k.address === address);
// What a toast calls a session: the name it was given, else what toastWho says.
const nameOf = (terminal) => find(terminal)?.name || toastWho(find(terminal));
// The pane that shows a session: its terminal's own, else its chat's.
export const paneOf = (k) => panes().find((p) => p.terminal === k?.address) ?? panes().find((p) => p.mod === "chat" && p.pane === chatPane(k)) ?? null;

// Whether a session can be moved: a live one of the person's own on this computer. An Assistant's tab is its place, and a task's agents have theirs
// from the task.
export const movable = (k) => Boolean(k) && k.state === "live" && Boolean(k.program?.agent) && !k.parent && !k.address.includes("/")
  && !k.labels?.["herdr.task"] && !builtInRole(k) && Boolean(paneOf(k));

// The tabs it can go to: the others of its space, in the tab bar's order, that show something to stand beside. Not a view of the lead.
export function placesFor(k) {
  if (!movable(k)) return [];
  const from = paneOf(k).tab;
  const space = spaces().find((s) => s.tabs.some((t) => t.id === from));
  return (space?.tabs ?? []).filter((t) => t.id !== from && panes().some((p) => p.tab === t.id) && !onlyLeadView(t.id));
}

/** From a menu: asks the tab bar to move the session. */
export function askMove(terminal, tab) {
  setShared(ASK, { terminal, tab, at: Date.now() });
  run("tabs-tasks.move");
}

/** In the tab bar: the move asked for, once, or null. */
export function askedMove() {
  const ask = shared(ASK);
  if (!ask) return null;
  setShared(ASK, null);
  return Date.now() - ask.at < FRESH ? ask : null;
}

async function app(name, args) {
  const r = await exec("herdr-app", ["do", name, ...Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)])]);
  let out = {};
  try { out = JSON.parse(r.stdout || "{}"); } catch {}
  if (r.code !== 0 || out.error) throw new Error(out.error || r.stderr?.trim() || `${name} failed`);
  return out;
}

// Waits until the window says so, 5 s at most.
async function until(cx, test) {
  for (let i = 0; i < 100; i++) {
    if (test()) return true;
    await cx.sleep(50);
  }
  return test();
}

let busy = 0; // since when; a move that Herdr cut off runs no `finally`, and mustn't be the last one
const MOVE_LIMIT = 3 * 60000; // longer than its slowest: a few calls of 30 s
/** Moves the session at `terminal` into tab `tab`. Until the target tab is in front, nothing has changed. */
export async function moveSession({ terminal, tab }, cx) {
  if (busy && Math.abs(Date.now() - busy) < MOVE_LIMIT) return;
  const mine = busy = Date.now();
  const failed = (body) => toast({ title: "The session wasn't moved", body, level: "error" });
  try {
    const k = find(terminal);
    if (!placesFor(k).some((t) => t.id === tab)) return void failed("The session or that tab is gone.");
    const from = paneOf(k), beside = panes().filter((p) => p.tab === tab).at(-1);
    if (from.terminal === terminal) await moveTerminal(terminal, tab, beside, cx, failed);
    else await moveChat(k, from, beside);
  } catch (e) {
    failed(plainError(e));
  } finally {
    if (busy === mine) busy = 0;
  }
}

// Behind its chat: a chat there first, then the label that says which chat is its own, and only then does the old chat go.
async function moveChat(k, from, beside) {
  const out = await app("pane.split", { direction: "right", pane: beside.pane, mod: "chat", props: { terminal: k.address } });
  if (!out.pane) throw new Error("Herdr didn't open the chat there.");
  const r = await hc(["label", k.address, `herdr.chat=${chatLabel(out.pane)}`]);
  if (r.code !== 0) {
    await app("pane.close", { pane: out.pane }).catch(() => {});
    throw new Error(r.stderr || "Its chat couldn't be changed.");
  }
  setShared(KNOWN, { ...shared(KNOWN), [k.labels?.["herdr.chat.origin"] || k.address]: out.pane });
  run("pane.focus", { pane: out.pane });
  // the agent has its new chat by now: a second view of it that stays open is no harm
  await app("pane.close", { pane: from.pane }).catch(() => toast({ title: "Its old chat is still open", body: "The session moved. You can close the old chat.", level: "warning" }));
}

// In its terminal: Herdr puts a kept terminal beside the pane in front, so the tab is shown first; parking comes only once it is.
async function moveTerminal(terminal, tab, beside, cx, failed) {
  await app("pane.focus", { pane: beside.pane });
  if (!(await until(cx, () => focused()?.tab === tab))) return void failed("Herdr didn't show that tab.");
  await app("terminal.park", { terminal });
  try {
    await app("terminal.keep", { terminal, place: "right" });
  } catch (e) {
    // It runs on without a pane: give it a tab of its own rather than leave it out of sight.
    const kept = await app("terminal.keep", { terminal }).then(() => true, () => false);
    await hc(["keep", terminal]);
    return void failed(kept ? `It has a tab of its own now. ${plainError(e)}` : `It still runs, with no tab: ${nameOf(terminal)}. ${plainError(e)}`);
  }
  // Parking turned core keep off: on again, so it survives a restart of Herdr's core like any pane's terminal.
  const kept = (await hc(["keep", terminal])).code === 0;
  const shown = () => panes().find((p) => p.terminal === terminal);
  // Herdr finishes keeping in the background.
  if (!(await until(cx, () => Boolean(shown())))) return void failed(`It still runs, with no tab yet: ${nameOf(terminal)}.`);
  if (!kept) toast({ title: "The session may not outlive a restart", body: `It moved, but Herdr's core couldn't be told to keep it. Run: hc keep ${terminal}`, level: "warning" });
  if (shown().tab !== tab)
    toast({ title: "The session is in another tab", body: "You went to another tab while it moved, so it opened there.", level: "warning" });
  run("pane.focus", { pane: shown().pane });
}
