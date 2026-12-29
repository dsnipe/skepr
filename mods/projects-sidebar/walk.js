// Where Alt+Up/Down (the main stops) and Alt+Shift+Up/Down (every session) go, over the left list. The left panel builds the stops
// from what it draws (mods/projects-sidebar) and says them in shared STOPS; the tab bar steps through them (mods/tabs-tasks), and
// builds them itself, with no projects, where nothing is said. Spec SB-66.
// Pure: no herdr import, no file, no clock; nothing here throws.
// Shared: the source is lib/walk.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/walk.js, never a mod's copy, then run bin/sync-shared.

import { detachedByTab, tabSessions } from "./core/session-list.js";
import { chatPane } from "./core/spaces.js";

// { main: [stop], all: [stop] }, stop: { space, tab, pane?, address?, lead?, own?, home?, covers? }.
//   lead   the project this stop is the lead of
//   own    any tab of its space counts as this stop (a space with no Assistant)
//   home   where Up goes from a tab of its space that is no stop (and Down goes past it)
//   covers the spaces of a folded project, which is one stop
export const STOPS = "sidebar.stops";

const isAssistant = (k) =>
  k?.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator");

// What every space of one `data` is read by, made once for it.
const indexes = new WeakMap();
function indexed(data) {
  let at = indexes.get(data);
  if (!at) {
    const agents = data.agents ?? [], terminals = data.terminals ?? [], panes = data.panes ?? [];
    indexes.set(data, (at = {
      agents, panes,
      terms: new Map(terminals.map((k) => [k.address, k])),
      detached: detachedByTab(terminals, panes),
      paneAt: new Map(panes.map((p, i) => [p.pane, i])),
      slots: Object.values(data.slots ?? {}),
    }));
  }
  return at;
}

// One space's sessions as the left list has them (the Assistant's tab first, then the tabs' own order), tab by tab:
// { tab, a } or { tab, term, pane }, as tabSessions gives them, with `assistant`: the tab is the Assistant's.
// data: { agents, terminals, panes, slots }.
export function spaceSessions(space, data) {
  const { agents, panes, terms, detached, paneAt, slots } = indexed(data);
  const assistantTab = (tab) =>
    Boolean(detached.get(tab.id)?.some(isAssistant) || agents.some((a) => a.tab === tab.id && isAssistant(terms.get(a.address)))
      || slots.some((s) => s?.tab === tab.id && panes.some((p) => p.pane === s.pane && p.tab === tab.id)));
  return [...(space.tabs ?? [])]
    .map((tab) => ({ tab, assistant: assistantTab(tab) }))
    .sort((a, b) => b.assistant - a.assistant)
    .flatMap(({ tab, assistant }) => {
      const mine = tabSessions(tab, agents.filter((a) => a.tab === tab.id), paneAt, detached)
        .map((x) => ({ ...x, tab, assistant: assistant && isAssistant(x.a ? terms.get(x.a.address) : x.term) }));
      return assistant && !mine.some((x) => x.assistant) ? [{ tab, assistant, waiting: true }, ...mine] : mine;
    });
}

// One space's stops: { id, main, sessions }. main: its Assistant; with none, the tab of its own the person was last on (the shown
// one, else `before`, else the first). Never the lead's tab (leadTab, or a tab that only holds a view of a lead, as isView says of a pane).
// A stop whose tab holds such a view too names the pane beside it: picking the tab alone could land on the view.
export function spaceStops(space, data, { leadTab = null, before = null, isView = () => false } = {}) {
  const all = spaceSessions(space, data);
  const panes = data.panes ?? [];
  const inTab = (tab) => panes.filter((p) => p.tab === tab);
  const onlyView = (tab) => inTab(tab).length > 0 && inTab(tab).every(isView);
  const beside = (tab) => (inTab(tab).some(isView) ? inTab(tab).find((p) => !isView(p))?.pane : undefined);
  const stop = (x) => {
    const k = x.a ?? x.term, tab = x.tab.id;
    // tabSessions names no pane for a chat that is alone in its tab
    const chat = x.term && inTab(tab).find((p) => p.pane === chatPane(x.term))?.pane;
    const pane = x.a?.pane ?? x.pane ?? chat ?? beside(tab);
    return { space: space.id, tab, ...(pane ? { pane } : {}), ...(k?.address ? { address: k.address } : {}) };
  };
  const assistant = all.find((x) => x.assistant);
  let main = assistant ? stop(assistant) : null;
  if (!main) {
    const own = (space.tabs ?? []).map((t) => t.id).filter((id) => id !== leadTab && !onlyView(id));
    const shown = space.tabs?.find((t) => t.active)?.id;
    const tab = [shown, before, ...own].find((id) => own.includes(id));
    if (tab) main = { space: space.id, tab, ...(beside(tab) ? { pane: beside(tab) } : {}), own: true };
  }
  return { id: space.id, main, sessions: all.filter((x) => !x.waiting).map(stop) };
}

const same = (a, b) => Boolean(a && b) && a.space === b.space && a.tab === b.tab && a.address === b.address;

// The two walks. groups, in the list's order: [{ project | null, folded, lead: stop | null, spaces: [spaceStops()] }]; a project
// drawn on two machines is two groups. pinned: the addresses of the pinned sessions, which the list draws above everything.
export function walkStops(groups, pinned = []) {
  const main = [], all = [], done = new Set(), pins = new Map();
  for (const g of groups) {
    const lead = g.lead ? { ...g.lead, lead: g.project } : null;
    for (const s of [...(lead ? [lead] : []), ...g.spaces.flatMap((sp) => sp.sessions)])
      if (pinned.includes(s.address) && !pins.has(s.address)) pins.set(s.address, s);
    if (g.folded) {
      if (done.has(g.project)) continue;
      const of = groups.filter((x) => x.project === g.project);
      const head = of.find((x) => x.lead)?.lead;
      const one = head ? { ...head, lead: g.project } : of.flatMap((x) => x.spaces).find((sp) => sp.main)?.main;
      if (!one) continue;
      done.add(g.project);
      const stop = { ...one, covers: of.flatMap((x) => x.spaces.map((sp) => sp.id)) };
      main.push(stop);
      all.push(stop);
      continue;
    }
    // A lead counts once: an Assistant that leads is this stop and no other.
    const isLead = (s) => Boolean(lead) && (s.address && lead.address ? s.address === lead.address : same(s, lead));
    if (lead) {
      const home = g.spaces.find((sp) => sp.id === lead.space);
      const leads = Boolean(home?.main && isLead(home.main));
      main.push(leads ? { ...lead, home: true } : lead);
      all.push(leads ? { ...lead, home: true } : lead);
    }
    for (const sp of g.spaces) {
      if (sp.main && !isLead(sp.main)) main.push({ ...sp.main, home: true });
      sp.sessions.filter((s) => !isLead(s)).forEach((s, i) => all.push(i ? s : { ...s, home: true }));
    }
  }
  // as it stands in its place, where it has one: with what says where Up and Down go from a tab that is no stop
  const top = pinned.map((p) => all.find((s) => s.address === p) ?? pins.get(p)).filter(Boolean);
  return { main, all: [...top, ...all.filter((s) => !pins.has(s.address))] };
}

// The stop `step` (1 or -1) from where the person is, around the ends; null: nowhere else to go.
// here: { space, tab, pane, view: the project whose lead's view the shown tab is }.
export function stepStop(stops, here, step) {
  if (!Array.isArray(stops) || !stops.length) return null;
  const n = stops.length;
  const inTab = (s) => s.space === here.space && s.tab === here.tab;
  let at = here.view ? stops.findIndex((s) => s.lead === here.view) : -1;
  if (at < 0) at = stops.findIndex((s) => inTab(s) && s.pane && s.pane === here.pane);
  if (at < 0) at = stops.findIndex(inTab);
  if (at < 0 && !here.view) at = stops.findIndex((s) => s.own && s.space === here.space);
  if (at >= 0) return n > 1 ? stops[(at + step + n) % n] : null;
  // A tab that is no stop: up to its space's own (a folded project's one), down to what comes after it.
  let from = stops.findIndex((s) => s.space === here.space && s.home);
  if (from < 0) from = stops.findIndex((s) => s.covers?.includes(here.space));
  if (from < 0) from = stops.findIndex((s) => s.space === here.space);
  if (from >= 0) return step < 0 ? stops[from] : stops[(from + 1) % n];
  return step > 0 ? stops[0] : stops[n - 1];
}
