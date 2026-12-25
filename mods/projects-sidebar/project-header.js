// The project's header row as the lead's row: its star, the state of the lead's session, the news that waits for a tab lead,
// what a click opens and which row of the lead space the header stands for.
// Pure: no herdr import, no file, no clock; nothing here throws or writes. Contract: docs/projects/sidebar-contract.md section 9.
import { parseLead, readRoot } from "./lead-icons.js";
import { leadTabs } from "./project-groups.js";
import { MARK } from "./project-lead.js";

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
    const chat = paneTab.get(k.labels?.["herdr.chat"]);
    const tab = chat ?? named;
    if (!tab) continue;
    if (!seats.has(tab)) seats.set(tab, new Map());
    const seat = chat ? k.labels["herdr.chat"] : null;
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
    .map((term) => ({ term, pane: term.labels?.["herdr.chat"] }))
    .filter(({ term, pane }) => !mine.length || (paneAt.has(pane) && !ended(term) && !mine.some((a) => a.address === term.address)));
  const at = (x) => paneAt.get(x.a ? x.a.pane : x.pane) ?? 0;
  const all = [...mine.map((a) => ({ a })), ...behind].sort((x, y) => at(x) - at(y));
  return all.length > 1 ? all : all.map(({ a, term }) => (a ? { a } : { term }));
}

// The AI sessions of one space, tab by tab and pane by pane: { tab, pane | null, address, status | null, assistant, focused, lead, task }.
// pane: null for one behind its chat, unless others are in its tab: then the chat's. lead: the project its mark names; task: a task's agent.
// data: { agents, terminals, panes, slots, tab, seen }: agents(), terminals(), panes(), shared("coordinator.slots"),
// focused().tab and shared("chat.seen"). The sessions of a tab are tabSessions()'s, as in lists.js, but a settled tab's detached one counts.
export function windowSessions(space, data) {
  const agents = list(data?.agents);
  const terminals = list(data?.terminals);
  const panes = list(data?.panes);
  const byAddress = new Map(terminals.map((k) => [k.address, k]));
  const paneAt = new Map(panes.map((p, i) => [p.pane, i]));
  const detached = detachedByTab(terminals, panes);
  const more = (k) => ({ assistant: isAssistant(k), lead: k?.labels?.[MARK] || null, task: Boolean(k?.labels?.["herdr.task"]) });
  return list(space?.tabs).flatMap((tab) =>
    tabSessions({ ...tab, settled: false }, agents.filter((a) => a.tab === tab.id), paneAt, detached).map(({ a, term: k, pane }) =>
      a
        ? { tab: tab.id, pane: a.pane ?? null, address: a.address, status: a.status, focused: a.focused === true, ...more(byAddress.get(a.address)) }
        : {
            tab: tab.id, pane: pane ?? null, address: k.address, status: k.state === "live" ? detachedStatus(k, data?.seen) : null, ...more(k),
            focused: data?.tab === tab.id && (pane === undefined || panes.some((p) => p.pane === pane && p.focused === true)),
          }));
}

// Which session leads, in the lead's space: { session: one of windowSessions() | undefined, tabs: the ids of its tabs, lost }.
// lead: { tab, project, bound }: tab is the lead tab's name, null when the lead is the space's Assistant (its chat may have no session yet: tabs
// has it); bound (project-lead.js): the session with the project's mark leads, wherever in the space. lost: its session is closed, so nobody leads.
export function leadIn(space, lead, data) {
  const all = windowSessions(space, data);
  if (lead?.tab && lead.bound) {
    const session = all.find((s) => s.lead === lead.project && !s.assistant && s.status !== null);
    if (session) return { tabs: [session.tab], session, lost: false };
    // its terminal runs on with no agent in it (it can still be resumed there), or has no place in the window yet
    const terminals = list(data?.terminals);
    const k = terminals.find((x) => x.state === "live" && x.labels?.[MARK] === lead.project && !isAssistant(x));
    const at = k && (list(data?.panes).find((p) => p.terminal === k.address)?.tab ?? k.labels["herdr.tab"]);
    return { tabs: list(space.tabs).some((tab) => tab.id === at) ? [at] : [], session: undefined, lost: terminals.length > 0 && !k };
  }
  if (lead?.tab) {
    const tabs = leadTabs(space.tabs, lead.tab).map((tab) => tab.id);
    return { tabs, session: all.find((s) => tabs.includes(s.tab) && !s.assistant), lost: false };
  }
  const slots = isObject(data?.slots) ? list(Object.values(data.slots)) : [];
  const tabs = list(space.tabs)
    .map((tab) => tab.id)
    .filter((id) => slots.some((s) => s.tab === id && list(data.panes).some((p) => p.pane === s.pane && p.tab === id)));
  return { tabs, session: all.find((s) => s.assistant), lost: false };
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
//   lost     true, only then: the lead's session is closed, so the project has no lead until the person picks one
// bound: herdr-task keeps which session leads (project-lead.js). group: one of projectGroups(); space: the lead space's SpaceInfo; data: see windowSessions; news: inboxCount of the project.
export function headerModel(given) {
  const { group, space, data, news, stale, showLeadTab, bound } = isObject(given) ? given : {};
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
    const { session, tabs, lost } = leadIn(space, { tab: tabName, project: group.project, bound: bound === true }, data);
    if (lost) return { ...base, lost: true };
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
