// The project's header row as the lead's row: its star, the state of the lead's session, the news that waits for a tab lead,
// what a click opens and which row of the lead space the header stands for.
// Pure: no herdr import, no file, no clock; nothing here throws or writes. Contract: docs/projects/sidebar-contract.md section 9.
import { parseLead, readRoot } from "./lead-icons.js";
import { leadTabs } from "./project-groups.js";

const MAX_UNITS = 1048576; // as for projects.json: longer than 1 MiB is not read
const STATES = ["working", "blocked", "done", "idle"]; // the four words of herdr.d.ts Status; any other word is "cannot be read"
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/; // what lib/hp/leadinbox.py accepts as a file name
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/; // the time hp writes
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObject) : []);

// The projects whose lead is a tab, as far as the slug is a safe file name: the ones that can have a lead inbox.
export function inboxSlugs(jsonText, machine) {
  try {
    const root = readRoot(jsonText);
    if (!root) return [];
    return Object.entries(root.projects)
      .filter(([slug, p]) => SLUG.test(slug) && isObject(p) && parseLead(p.lead, root.machine, machine)?.tab)
      .map(([slug]) => slug);
  } catch {
    return [];
  }
}

// How many digests wait in a lead inbox file (the text of DATA/state/news/lead-inbox/<slug>.json, or null when it is absent).
// The same rule as lib/hp/leadinbox.py: one entry of the wrong shape makes the whole file "no data", which is 0.
export function inboxCount(text) {
  try {
    if (typeof text !== "string" || text.length > MAX_UNITS || text.trim() === "") return 0;
    const digests = JSON.parse(text)?.digests;
    if (!Array.isArray(digests) || !digests.length) return 0;
    const good = (d) => isObject(d) && Number.isInteger(d.id) && typeof d.ts === "string" && typeof d.text === "string";
    if (!digests.every(good)) return 0;
    return STAMP.test(digests[0].ts) && !Number.isNaN(Date.parse(digests[0].ts)) ? digests.length : 0;
  } catch {
    return 0;
  }
}

// When the oldest waiting digest was written (ms), by the same reading as inboxCount(); 0: nothing waits.
export function inboxOldest(text) {
  if (!inboxCount(text)) return 0;
  const times = JSON.parse(text).digests.map((d) => Date.parse(d.ts)).filter((t) => !Number.isNaN(t));
  return times.length ? Math.min(...times) : 0;
}

// The lead has not read its news for more than a day: hp doctor's DOC-NEWS rule (INBOX_WARN_AGE_S).
export const NEWS_STALE_MS = 24 * 3600 * 1000;
export const newsStale = (oldest, now) => oldest > 0 && now - oldest > NEWS_STALE_MS;

// An Assistant's terminal, told apart as the tab bar and lists.js do (tabs-tasks/coordinator.js).
const isAssistant = (k) =>
  k?.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator");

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
// by a tab label. One per tab, a live one before a finished one. A child of another session (parent) is never a tab's session.
export function detachedByTab(terminals, panes) {
  const paneTab = new Map(list(panes).map((p) => [p.pane, p.tab]));
  const found = new Map();
  for (const k of list(terminals)) {
    if (!k.program?.agent || k.parent || typeof k.address !== "string") continue;
    const label = k.labels?.["herdr.coordinator.tab"] ?? k.labels?.["herdr.tab"];
    const named = label && (k.address.includes("/") ? `${k.address.split("/")[0]}/${label}` : label);
    const tab = paneTab.get(k.labels?.["herdr.chat"]) ?? named;
    if (tab && (!found.has(tab) || (ended(found.get(tab)) && !ended(k)))) found.set(tab, k);
  }
  return found;
}
const ended = (k) => Boolean(k.state) && k.state !== "live";

// The sessions with a row under one tab: its agents, in pane order, as { a }; for a tab without any, unless it is settled, the
// detached one as { term }. mine: the agents() of this tab; paneAt: pane -> position; detached: detachedByTab().
export function tabSessions(tab, mine, paneAt, detached) {
  if (mine.length) return [...mine].sort((a, b) => (paneAt.get(a.pane) ?? 0) - (paneAt.get(b.pane) ?? 0)).map((a) => ({ a }));
  const term = !tab.settled && detached.get(tab.id);
  return term ? [{ term }] : [];
}

// The AI sessions of one space, tab by tab and pane by pane: { tab, pane | null, address, status | null, assistant, focused }.
// data: { agents, terminals, panes, slots, tab, seen }: agents(), terminals(), panes(), shared("coordinator.slots"),
// focused().tab and shared("chat.seen"). As in lists.js, a tab's agents are its sessions; a tab without any has the detached one tied to it by label.
export function windowSessions(space, data) {
  const agents = list(data?.agents);
  const terminals = list(data?.terminals);
  const panes = list(data?.panes);
  const byAddress = new Map(terminals.map((k) => [k.address, k]));
  const paneAt = new Map(panes.map((p, i) => [p.pane, i]));
  const detached = detachedByTab(terminals, panes);
  return list(space?.tabs).flatMap((tab) => {
    const mine = agents.filter((a) => a.tab === tab.id).sort((a, b) => (paneAt.get(a.pane) ?? 0) - (paneAt.get(b.pane) ?? 0));
    if (mine.length)
      return mine.map((a) => ({
        tab: tab.id, pane: a.pane ?? null, address: a.address, status: a.status, assistant: isAssistant(byAddress.get(a.address)), focused: a.focused === true,
      }));
    const k = detached.get(tab.id);
    if (!k) return [];
    return [{ tab: tab.id, pane: null, address: k.address, status: k.state === "live" ? detachedStatus(k, data?.seen) : null, assistant: isAssistant(k), focused: data.tab === tab.id }];
  });
}

// Which session leads, in the lead's space: { session: one of windowSessions() | undefined, tabs: the ids of its tabs }.
// tabName: the lead tab's name, null when the lead is the space's Assistant (its chat may have no session yet: tabs has it).
export function leadIn(space, tabName, data) {
  const all = windowSessions(space, data);
  if (tabName) {
    const tabs = leadTabs(space.tabs, tabName).map((tab) => tab.id);
    return { tabs, session: all.find((s) => tabs.includes(s.tab) && !s.assistant) };
  }
  const slots = isObject(data?.slots) ? list(Object.values(data.slots)) : [];
  const tabs = list(space.tabs)
    .map((tab) => tab.id)
    .filter((id) => slots.some((s) => s.tab === id && list(data.panes).some((p) => p.pane === s.pane && p.tab === id)));
  return { tabs, session: all.find((s) => s.assistant) };
}

// What the header row of one project shows and does:
//   icon     the star, or null when the project has no lead in the window (no lead, its space or its tab is not there)
//   lead     "tab", "space" or null
//   state    "working" | "blocked" | "done" | "idle", or null: not readable, so nothing is drawn
//   news     the digests that wait for a tab lead (the star's tooltip), 0: none
//   stale    true, only then: the oldest of them waits over a day (a warning mark)
//   open     what a click opens: { pane } | { space, tab } | { space }; null: the header folds as it does without a lead
//   session  the address of the lead's session the header stands for, or null
//   hide/dim the addresses whose row under the lead space goes away / is dimmed: a tab lead's session, nothing else
//   focused  that session has the focus
// group: one of projectGroups(); space: the lead space's SpaceInfo; data: see windowSessions; news: inboxCount of the project.
export function headerModel(given) {
  const { group, space, data, news, stale, showLeadTab } = isObject(given) ? given : {};
  const none = {
    project: group?.project, title: group?.title, icon: null, lead: null, state: null, news: 0, open: null, session: null, hide: [], dim: [], focused: false,
  };
  try {
    if (!isObject(group?.lead)) return none;
    const tabName = group.lead.tab;
    const kind = tabName ? "tab" : "space";
    const count = tabName && Number.isInteger(news) && news > 0 ? news : 0;
    const base = { ...none, lead: kind, news: count, ...(count && stale === true ? { stale: true } : {}) };
    if (!isObject(space)) return base;
    const { session, tabs } = leadIn(space, tabName, data);
    if (tabName && !tabs.length) return base; // no lead until a tab of that name exists (WHO-17)
    const at = session?.tab ?? tabs[0];
    const own = kind === "tab" && typeof session?.address === "string" ? [session.address] : [];
    return {
      ...base,
      icon: group.icon,
      state: STATES.includes(session?.status) ? session.status : null,
      open: session?.pane ? { pane: session.pane } : at ? { space: space.id, tab: at } : { space: space.id },
      session: session?.address ?? null,
      hide: showLeadTab === true ? [] : own,
      dim: showLeadTab === true ? own : [],
      focused: session?.focused === true,
    };
  } catch {
    return none;
  }
}
