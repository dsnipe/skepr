// Which sessions a space has, for the left panels (mods/projects-sidebar and mods/spaces-chat): which session belongs to which
// tab, which agents hang under a session, what a task says for its worker, and how long a session has been in its state.
// Pure: no herdr import, no file, no clock; nothing here throws or writes.
// Shared core: the source is core/session-list.js; bin/sync-shared copies it into the mods in lib/COPIES.
import { SAYS, itemWord, waits } from "./session-state.js";
import { ROLE, ownerOf, roleOf } from "./roles.js";
import { chatPane } from "./spaces.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObject) : []);

// The status of a session with no pane (an agent parked behind its chat). Herdr never sees the person look at it, so the
// chat notes the turn it showed (seen: shared "chat.seen"), and a web page or another device the turn it read (core label
// herdr.chat.read): done up to that turn is idle.
export function detachedStatus(k, seen) {
  if (k?.status !== "done") return k?.status;
  const read = Math.max(Number(k.labels?.["herdr.chat.read"]) || -1, seen?.[k.address] ?? -1);
  return read >= (k.turn ?? 0) ? "idle" : "done";
}

// The one rule for which session belongs to which tab, used by both lists and by the header (SF-131).
// A detached agent (no pane: a chat's, an Assistant's) is tied to its tab by the chat pane it is shown in (label herdr.chat), or
// by a tab label. tab -> its detached sessions: one for each chat pane there (a lead's chat beside the Assistant's), in pane order; with none, the
// one a label ties. Live ones before finished ones: a finished one only alone. A child of another session (parent) is never a tab's session.
export function detachedByTab(terminals, panes) {
  const paneTab = new Map(list(panes).map((p) => [p.pane, p.tab]));
  const paneAt = new Map(list(panes).map((p, i) => [p.pane, i]));
  const seats = new Map(); // tab -> Map(its chat pane, or null for one tied by a label -> session)
  for (const k of list(terminals)) {
    if (!k.program?.agent || k.parent || typeof k.address !== "string") continue;
    const label = k.labels?.["herdr.coordinator.tab"] ?? k.labels?.["herdr.tab"];
    const named = label && (k.address.includes("/") ? `${k.address.split("/")[0]}/${label}` : label);
    const pane = chatPane(k); // as the window names it: another machine's label is without its machine
    const chat = paneTab.get(pane);
    const tab = chat ?? named;
    if (!tab) continue;
    if (!seats.has(tab)) seats.set(tab, new Map());
    const seat = chat ? pane : null;
    const held = seats.get(tab).get(seat);
    if (!held || (ended(held) && !ended(k))) seats.get(tab).set(seat, k);
  }
  const found = new Map();
  for (const [tab, held] of seats) {
    const live = [...held].filter(([, k]) => !ended(k));
    const chats = live.filter(([pane]) => pane !== null).sort(([a], [b]) => paneAt.get(a) - paneAt.get(b));
    found.set(tab, (chats.length ? chats : (live.length ? live : [...held]).slice(0, 1)).map(([, k]) => k));
  }
  return found;
}
const ended = (k) => Boolean(k.state) && k.state !== "live";

// The sessions with a row under one tab, in pane order: its agents as { a }, and, unless the tab is settled, its detached ones as { term }: those
// in a chat pane there, or, in a tab without any other, the one a label ties. mine: the agents() of this tab; paneAt: pane -> position;
// detached: detachedByTab(). pane: the chat pane of a { term } that has the tab with others, so that a click opens that one.
export function tabSessions(tab, mine, paneAt, detached) {
  const behind = (tab.settled ? [] : detached.get(tab.id) ?? [])
    .map((term) => ({ term, pane: chatPane(term) }))
    .filter(({ term, pane }) => !mine.length || (paneAt.has(pane) && !ended(term) && !mine.some((a) => a.address === term.address)));
  const at = (x) => paneAt.get(x.a ? x.a.pane : x.pane) ?? 0;
  const all = [...mine.map((a) => ({ a })), ...behind].sort((x, y) => at(x) - at(y));
  return all.length > 1 ? all : all.map(({ a, term }) => (a ? { a } : { term }));
}

// ---- sub-agents ----------------------------------------------------------------------------

// Live child agents by parent, built once per render.
export function byParent(agentTerms) {
  const kids = new Map();
  for (const k of agentTerms) {
    if (!k.parent) continue;
    if (!kids.has(k.parent)) kids.set(k.parent, []);
    kids.get(k.parent).push(k);
  }
  return kids;
}
// k's parent as an address: another machine's terminal can name its parent on that machine ("t5" for "vm/t5", as in
// core/chat-view.js parentAddr). A task's terminal always means that: its parent is on its own machine, also once gone.
// Another child means it while the list has that terminal, else one of this computer (herdr.d.ts: those are bare).
export function parentOf(k, known) {
  const m = k.address.includes("/") ? k.address.split("/")[0] : null;
  if (!m || !k.parent || k.parent.includes("/")) return k.parent;
  const there = `${m}/${k.parent}`;
  return k.labels?.["herdr.task"] || known.has(there) ? there : k.parent;
}
// The live agents of terminals(), each with its parent as an address.
export function liveAgents(all) {
  const addresses = new Set(all.map((k) => k.address));
  return all.filter((k) => k.program?.agent && k.state === "live").map((k) => (k.parent ? { ...k, parent: parentOf(k, addresses) } : k));
}
// Every agent under `address` (index: byParent's), depth first: { t: record, lines: the tree lines to draw before it }.
export function under(index, address, lead = []) {
  const kids = index.get(address) ?? [];
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [{ t: k, lines: [...lead, last ? "└" : "├"] }, ...under(index, k.address, [...lead, last ? "" : "│"])];
  });
}
// Who hangs where: top is the addresses that have a row of their own. { index: the children of everyone, lost: the task agents
// that no row holds (their parent isn't listed), each shown under its lost parent if it has one }.
export function family(all, top) {
  const live = liveAgents(all);
  const index = byParent(live.filter((k) => !top.has(k.address)));
  const held = new Set([...top].flatMap((address) => under(index, address).map((s) => s.t.address)));
  const lost = live.filter((k) => !top.has(k.address) && !held.has(k.address) && k.labels?.["herdr.task"]);
  const lostAt = new Set(lost.map((k) => k.address));
  return { index, lost: lost.filter((k) => !lostAt.has(k.parent)) };
}
// The space a lost task agent belongs to: its task's (another machine's space ids carry its name, as its tab ids do).
export function taskSpace(k) {
  const id = k.labels?.["herdr.task.space"];
  return k.address.includes("/") ? `${k.address.split("/")[0]}/${id}` : id;
}
// The state of a session without a pane, in the words of an agents() entry.
export function paneless(k, seen) {
  const status = detachedStatus(k, seen) ?? "idle";
  return status === "error" ? "blocked" : status;
}
// A sub-agent without a pane isn't in agents(): its raw word, error counting as blocked. It's never done: it reports to its
// parent, and the parent's done is the news. listed: address -> status of the sessions agents() has.
export const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

// ---- what a session says -------------------------------------------------------------------

// What each task's worker is waited on for, by address (tasks: shared "inbox.tasks"): herdr-task ask, ready to accept, stopped.
// Its session is idle by then and says nothing. "asks": a session that asks, or one at Claude's folder question, which has no
// state yet.
export function taskWords(tasks, records) {
  const out = new Map();
  for (const x of tasks ?? [])
    for (const address of x.live ?? []) if (roleOf(records.get(address)) === ROLE.worker) out.set(address, x.kind === "asks" ? { ...SAYS.question, unless: true } : itemWord(x));
  return out;
}
// What a worker's task says for it (say: taskWords'), or null: its own question or error goes first (own: sessionWord's), and
// one at work again isn't ready, nor still asking.
export function taskOver(say, own) {
  if (!say) return null;
  return waits(own) || (own && (say.unless || !waits(say))) ? null : say;
}

// Which session each tab is named for (address; null: an Assistant's chat that has none yet, the tab's name is its own).
export function tabOwners(entries, records, slots, panes) {
  const byTab = new Map();
  for (const a of entries) if (a.tab) byTab.set(a.tab, [...(byTab.get(a.tab) ?? []), records.get(a.address) ?? a]);
  const owners = new Map([...byTab].map(([tab, sessions]) => [tab, ownerOf(sessions).address]));
  for (const s of Object.values(slots ?? {}))
    if (byTab.has(s?.tab) && panes.some((p) => p.pane === s.pane && p.tab === s.tab) && !byTab.get(s.tab).some((k) => roleOf(k)?.startsWith(ROLE.assistant))) owners.set(s.tab, null);
  return owners;
}

// ---- how long ------------------------------------------------------------------------------

// Stamps the sessions whose state changed (changed: address -> { s, at }, kept by the caller across restarts); true when it
// did. Done and idle count as one: looking at a finished agent turns done into idle, and looking isn't the agent doing
// anything. Gone and old entries are dropped (the list alone is empty right after a start).
export function stamp(changed, sessions, now) {
  let dirty = false;
  for (const a of sessions) {
    const s = a.status === "done" ? "idle" : a.status;
    if (changed[a.address]?.s === s) continue;
    changed[a.address] = { s, at: now };
    dirty = true;
  }
  if (!dirty) return false;
  const listed = new Set(sessions.map((a) => a.address));
  for (const [k, c] of Object.entries(changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete changed[k];
  return true;
}
export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}
