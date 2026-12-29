// The Agents tab in its two orders (spec SB-63 and SB-64, sidebar contract section 25): "By project" (SF-220, agentRows) and "By
// state" (SF-221, stateRows). Which rows it has, in which order, what the counts line says, what is quiet, and since when a row says
// its word. views/agents.js draws it.
// Pure: no herdr import, no file, no clock; nothing here throws. Tests: test/projects/sidebar/agents-view.test.js.
import { groupWord } from "./core/session-state.js";
import { duration } from "./core/session-list.js";

export const LONG_MS = 30 * 60000; // a word says its time from here on
export const QUIET_MS = 24 * 3600000; // a session that has said nothing for so long is quiet
export const FILTERS = ["red", "green", "quiet"]; // waiting, ready, working: the tones of core/session-state.js
const DEEPEST = 2; // from the third level on the step stays the same

// ---- since when --------------------------------------------------------------------------------------------------------------

// Before SF-220 a stamp had Herdr's state (s), not the word (w): one that can be this word's keeps its time.
const WAS = { idle: ["idle", "ready"], working: ["working"], blocked: ["question", "needs", "error"] };
const quietly = (word) => word === "idle" || word === "ready";

// Stamps each session whose word changed (changed: address -> { w: the word, at, n: its turn, u: true when nobody knows the time },
// kept by the caller across restarts); true when it did. The time is that of the word: a session at work for 48 minutes that asks
// now asks since now. said: [{ address, word: a word's kind or "idle", source: when the word began by what it comes from
// (a card, a task, Herdr's own status), or null, turn, own: the source is Herdr's status }]. met: the addresses seen since the start.
// Looking at a ready session makes it idle, which is no change of the session's.
export function stampWords(changed, said, met, now) {
  let dirty = false;
  const put = (address, stamp) => {
    changed[address] = stamp;
    dirty = true;
  };
  for (const { address, word, source = null, turn = 0, own = false } of said) {
    const seen = met.has(address);
    met.add(address);
    let had = changed[address];
    if (had && had.w === undefined) {
      had = WAS[had.s]?.includes(word) && Number.isFinite(had.at) ? { w: word, at: had.at, n: turn } : null;
      if (had) put(address, had);
    }
    const from = Number.isFinite(source) && source > 0 ? Math.min(source, now) : null;
    if (!had) {
      put(address, from === null ? { w: word, at: now, n: turn, u: true, first: true } : { w: word, at: from, n: turn });
      continue;
    }
    const newer = from !== null && from > had.at;
    if (had.w === word) {
      // Seen first without a time, and now it comes.
      if (had.first && from !== null) {
        put(address, { w: word, at: from, n: turn });
        continue;
      }
      // The same word again: another question, another turn, also while this window was closed. A finished session's status may
      // move when somebody looks at it, so there only a new turn counts.
      if (newer && (!quietly(word) || !own || had.n !== turn)) put(address, { w: word, at: from, n: turn });
      continue;
    }
    if (had.w === "ready" && word === "idle" && had.n === turn) put(address, { ...had, w: word });
    else if (had.w === "idle" && word === "ready" && had.n === turn && from !== null && !newer) put(address, { ...had, w: word });
    else if (newer) put(address, { w: word, at: from, n: turn });
    else put(address, { w: word, at: now, n: turn, ...(seen ? {} : { u: true }) });
  }
  if (!dirty) return false;
  const listed = new Set(said.map((x) => x.address));
  for (const [address, stamp] of Object.entries(changed)) if (!listed.has(address) && now - stamp.at > 30 * 86400000) delete changed[address];
  return true;
}

// How long a row has said its word, from half an hour on; else null. stamp: stampWords()'.
export const longFor = (stamp, now) => (stamp && !stamp.u && now - stamp.at >= LONG_MS ? duration(now - stamp.at) : null);
// How long, whatever it is (a tooltip); null when nobody knows.
export const saidFor = (stamp, now) => (stamp && !stamp.u ? duration(now - stamp.at) : null);

// ---- the rows ------------------------------------------------------------------------------------------------------------------

const walk = (node) => [node, ...node.kids.flatMap(walk)];
export const all = (nodes) => nodes.flatMap(walk);

// Outside agentRows(): a function in it that named itself would keep that draw's rows (docs/develop.md, The window's memory).
function lift(node, place, pinned) {
  node.kids = node.kids.filter((kid) => {
    lift(kid, place, pinned);
    if (!place.has(kid.address)) return true;
    pinned.push(kid);
    return false;
  });
}
function teamRows(add, shows, list, depth, more = {}, parent = null) {
  for (const node of list) {
    const on = shows(node);
    if (on) add({ kind: "session", node, depth: Math.min(depth, DEEPEST), parent, ...more });
    teamRows(add, shows, node.kids, on ? depth + 1 : depth, {}, on ? node : null);
  }
}

// Has said nothing for a day or more: never an Assistant, a lead or the one on screen.
const longQuiet = (n, now) => !n.say && !n.role && !n.shown && Boolean(n.stamp) && !n.stamp.u && now - n.stamp.at >= QUIET_MS;

// The session of this address when it may be ended as quiet: it and everything under it quiet for a day or more, and it isn't
// pinned, nor is anything under it. null when not, or when it isn't there.
export function endable(nodes, address, pins, now) {
  const at = new Map(all(nodes).map((n) => [n.address, n]));
  const node = at.get(address);
  if (!node) return null;
  return under(node).every((a) => !pins.includes(a) && at.has(a) && longQuiet(at.get(a), now)) ? node : null;
}

// The addresses of every session that may be ended so. Asked before agentRows(), which takes quiet and pinned kids out of the nodes.
export const endables = (nodes, pins, now) => new Set(all(nodes).filter((n) => endable(nodes, n.address, pins, now)).map((n) => n.address));

// The addresses that end with a session, itself first: its sub-agents, also those with a row of their own (node.down).
export const under = (node) => [...new Set([...walk(node).map((n) => n.address), ...(node.down ?? [])])];

// Which space each session stands in (node.at, null: none that is listed), and each space's project.
function placing(items, nodes) {
  const spaceOf = new Map(), itemOf = new Map(), tabAt = new Map();
  for (const item of items) for (const w of item.spaces) {
    spaceOf.set(w.id, w);
    itemOf.set(w.id, item);
    for (const tab of w.tabs ?? []) tabAt.set(tab.id, w.id);
  }
  for (const node of nodes) {
    const at = node.tab ? tabAt.get(node.tab) : spaceOf.has(node.space) ? node.space : undefined;
    for (const x of walk(node)) x.at = at ?? null;
  }
  return { spaceOf, itemOf };
}

// Takes the quiet ones out of a list of nodes and puts them into `out`, in order. One leaves only with everything under it, so that a
// sub-agent never loses the session it stands under. stays(node): never quiet.
function sift(nodes, quiet, out) {
  return nodes.filter((node) => {
    if (all([node]).every(quiet)) {
      out.push(...walk(node));
      return false;
    }
    node.kids = sift(node.kids, quiet, out);
    return true;
  });
}

// What the tab shows. given:
//   items    the spaces in the order of the Spaces tab: [{ project, title, colour, machine, spaces: [{ id, name, machine, tabs }] }];
//            project null: of no project; every project has a heading
//   nodes    the sessions: [{ address, space, tab, role: "assistant" | "lead" | null, say, stamp, shown, kids: [nodes] }], in tab order;
//            tab null: a task's agent whose parent is not listed (space: its task's, null when that isn't open)
//   pins     the pinned addresses, in their order
//   scope    the picked project, or null; elseOpen: "Everything else" is open for the moment
//   filter   one of FILTERS, or null; step: go to the next one (nextFilter)
//   folded   Set of fold ids: "p:<project>", "s:<space id>", an address (a pinned Assistant's team), "pinned", "orphans", "other",
//            and "open:quiet" while the quiet ones are open (they are folded at first)
// -> { rows, order, counts: { red, green, quiet }, filter, total }: order is every session from top to bottom, folded, filtered and
//    unpicked ones too; filter is null again once nothing says that word; total: how many sessions there are.
// A row: { kind, gap, ... }: "project" { id, item, folded, count, say }, "space" { space, item, node | null, fold, folded, count,
// say }, "session" { node, depth, parent, fold?, folded?, count?, say?, pinned? }, "section" { id, label, folded, count, say }, "quiet" { node, space }, "else" { count, say, open }.
export function agentRows({ items, nodes, pins = [], scope = null, elseOpen = false, filter = null, step = false, folded = new Set(), now }) {
  const { spaceOf, itemOf } = placing(items, nodes);
  const inScope = (node) => scope === null || (itemOf.get(node.at)?.project ?? null) === scope;

  // Where each stands.
  const pinned = [], orphans = [], other = [];
  const blocks = new Map(); // space id -> { head: its Assistant, lead, others, lost }
  const place = new Map(pins.map((address, i) => [address, i]));
  // A pinned sub-agent leaves its parent for Pinned.
  for (const node of nodes) lift(node, place, pinned);
  for (const node of nodes) {
    const at = node.at;
    if (place.has(node.address)) {
      pinned.push(node);
      continue;
    }
    if (at === null) {
      (!node.tab && !node.space ? orphans : other).push(node);
      continue;
    }
    if (!blocks.has(at)) blocks.set(at, { head: null, leads: [], others: [], lost: [] });
    const block = blocks.get(at);
    if (node.role === "assistant" && !block.head) block.head = node;
    else if (!node.tab) block.lost.push(node);
    else (node.role === "lead" ? block.leads : block.others).push(node);
  }
  pinned.sort((x, y) => place.get(x.address) - place.get(y.address));

  // The quiet ones leave their places.
  const quiet = (n) => longQuiet(n, now);
  const still = [];
  const teams = new Map(); // space id -> what stands under its row
  for (const item of items) for (const w of item.spaces) {
    const block = blocks.get(w.id);
    if (!block) continue;
    const under = [...block.leads, ...block.others, ...(block.head?.kids ?? []), ...block.lost];
    teams.set(w.id, sift(under, quiet, still));
  }
  const lostOnes = sift(orphans, quiet, still), rest = sift(other, quiet, still);

  // The sessions of one space, of one item, of a list.
  const inSpace = (w) => (teams.has(w.id) ? [...(blocks.get(w.id).head ? [blocks.get(w.id).head] : []), ...all(teams.get(w.id))] : []);
  const inItem = (item) => item.spaces.flatMap(inSpace);
  const mine = (item) => scope === null || item.project === scope;
  const picked = items.filter(mine), others = items.filter((item) => !mine(item));
  const quietHere = still.filter(inScope), quietElse = still.filter((n) => !inScope(n));
  const elsewhere = scope === null ? [] : [...others.flatMap(inItem), ...all(lostOnes), ...all(rest), ...quietElse];

  const counted = [...all(pinned).filter(inScope), ...picked.flatMap(inItem), ...(scope === null ? [...all(lostOnes), ...all(rest)] : [])];
  const counts = Object.fromEntries(FILTERS.map((tone) => [tone, counted.filter((n) => n.say?.tone === tone).length]));
  const only = step ? nextFilter(filter, counts) : counts[filter] ? filter : null;
  const passes = (node) => node.say?.tone === only;

  const rows = [];
  let above = null; // what the last row belongs to: null (nothing yet), "project", "loose" or "section"
  const add = (row, gap = 0) => rows.push({ ...row, gap });
  // Nodes and what is under them; filtered, only those that say the word, a step in for one whose parent is there.
  const team = (list, depth, more, parent) => teamRows(add, only ? passes : () => true, list, depth, more, parent);
  const words = (list) => groupWord(list.map((n) => n.say));

  const section = (id, label, list, draw, open = !folded.has(id)) => {
    const hits = only ? list.filter(passes) : list;
    if (!hits.length) return;
    const shut = !open && !only;
    add({ kind: "section", id, label, folded: shut, count: list.length, say: shut ? words(list) : null }, above ? 12 : 10);
    if (!shut) draw();
    above = "section";
  };
  const spaceRow = (w, item, gap) => {
    const { head } = blocks.get(w.id), under = teams.get(w.id), hidden = all(under), fold = `s:${w.id}`;
    const shut = !only && hidden.length > 0 && folded.has(fold);
    const own = head && (!only || passes(head)) ? head : null;
    add({ kind: "space", space: w, item, node: own, fold: hidden.length && !only ? fold : null, folded: shut, count: hidden.length, say: shut ? words(hidden) : null }, gap);
    if (!shut) team(under, 1, {}, own);
  };
  const draw = (list) => {
    for (const item of list) {
      const has = item.spaces.filter((w) => inSpace(w).some((n) => !only || passes(n)));
      if (!has.length) continue;
      if (!item.project) {
        has.forEach((w, i) => spaceRow(w, item, i || above === "loose" ? 0 : above ? 10 : 14));
        above = "loose";
        continue;
      }
      const inside = inItem(item), shut = !only && folded.has(`p:${item.project}`);
      add({ kind: "project", id: item.project + (item.machine ? `-${item.machine}` : ""), item, folded: shut, count: inside.length, say: shut ? words(inside) : null }, above ? 6 : 10);
      if (!shut) for (const w of has) spaceRow(w, item, 0);
      above = "project";
    }
  };
  const lastOnes = (list, id) => section(id, "Quiet for a day or more", list, () => {
    for (const node of list) add({ kind: "quiet", node, space: spaceOf.get(node.at) ?? null });
  }, folded.has("open:quiet"));
  const loose = () => {
    section("orphans", "Other task workers", all(lostOnes), () => team(lostOnes, 1));
    section("other", "Other sessions", all(rest), () => team(rest, 1));
  };

  // A pin of another project stays in sight under a pick; the filter shows what the line counts, so it leaves that out.
  const pinsHere = only ? pinned.filter(inScope) : pinned;
  section("pinned", "Pinned", all(pinsHere), () => {
    for (const node of pinsHere) {
      const hidden = all(node.kids), shut = !only && hidden.length > 0 && folded.has(node.address);
      if (!only) add({ kind: "session", node, depth: 0, parent: null, pinned: true, fold: hidden.length ? node.address : null, folded: shut, count: hidden.length, say: shut ? words(hidden) : null });
      else if (passes(node)) add({ kind: "session", node, depth: 0, parent: null, pinned: true });
      if (!shut) team(node.kids, 1, {}, !only || passes(node) ? node : null);
    }
  });
  draw(picked);
  if (scope === null) loose();
  lastOnes(quietHere, "quiet");
  if (elsewhere.length) {
    const red = elsewhere.filter((n) => n.say?.tone === "red").length;
    add({ kind: "else", count: elsewhere.length, open: elseOpen, say: red ? { kind: "waiting", word: `${red} waiting`, tone: "red" } : null }, above ? 12 : 10);
    if (elseOpen) {
      above = "section";
      draw(others);
      loose();
      lastOnes(quietElse, "quiet-else");
    }
  }

  const order = [...all(pinned), ...picked.flatMap(inItem), ...(scope === null ? [...all(lostOnes), ...all(rest)] : []), ...quietHere, ...elsewhere];
  return { rows, order: order.map((n) => n.address), counts, filter: only, total: order.length };
}

// ---- by state ------------------------------------------------------------------------------------------------------------------

// The sections, in their order. tone: which words stand there ("quiet" is the tone of work); the last takes the rest.
const SECTIONS = [["red", "Waiting"], ["green", "Ready"], ["quiet", "Working"], [null, "Quiet"]];
export const STATE_QUIET = "open:state-quiet"; // the fold id while the person holds Quiet open
const sectionId = (tone) => `state-${tone ?? "none"}`;
const since = (n) => (n.stamp && !n.stamp.u ? n.stamp.at : null);
// Waiting: longest first; the others: newest first. A row without a time is last.
const byTime = (oldestFirst) => (x, y) => {
  const a = since(x), b = since(y);
  if (a === null || b === null) return (a === null) - (b === null);
  return oldestFirst ? a - b : b - a;
};

// The order "By state": every session a row of its own, under what it says. Given what agentRows() takes, but:
//   elseOpen, scope as there; quietShut: the person closed Quiet while it stood open by itself
//   held     Set of the addresses whose rows stay put (the one under the pointer, the one on screen); places: the last draw's
//            "places", address -> { section, index }
// -> { rows, order, counts, filter: null, total, nobody, places }. A row: agentRows()'s "section" (quiet: { open } on the last
// one) and "else", and { kind: "state", node, space, colour, pinned? }.
export function stateRows({ items, nodes, pins = [], scope = null, elseOpen = false, folded = new Set(), quietShut = false, held = new Set(), places = new Map(), now }) {
  const { spaceOf, itemOf } = placing(items, nodes);
  const flat = all(nodes);
  // Who each stands under, for a row that names it (a reviewer's).
  // (only what is read of it: the node itself would make a ring of the two)
  for (const node of flat) for (const kid of node.kids) kid.under = { address: node.address, entry: node.entry, kid: node.kid };
  const inScope = (node) => scope === null || (itemOf.get(node.at)?.project ?? null) === scope;
  const place = new Map(pins.map((address, i) => [address, i]));
  const pinned = flat.filter((n) => place.has(n.address)).sort((x, y) => place.get(x.address) - place.get(y.address));
  const rest = flat.filter((n) => !place.has(n.address));
  const here = rest.filter(inScope), elsewhere = rest.filter((n) => !inScope(n));

  const counted = [...pinned.filter(inScope), ...here];
  const counts = Object.fromEntries(FILTERS.map((tone) => [tone, counted.filter((n) => n.say?.tone === tone).length]));
  const nobody = !FILTERS.some((tone) => counts[tone]);

  const sectionsOf = (list, suffix) => SECTIONS.map(([tone]) => {
    const id = sectionId(tone) + suffix;
    const members = list.filter((n) => (tone ? n.say?.tone === tone : !FILTERS.includes(n.say?.tone))).sort(byTime(tone === "red"));
    return { id, members };
  });
  // The held rows go back where they were: the section and the place in it of the last draw.
  const keep = (sections) => {
    const back = [];
    for (const s of sections) s.members = s.members.filter((n) => {
      const was = places.get(n.address);
      if (!held.has(n.address) || !was || !sections.some((x) => x.id === was.section)) return true;
      back.push({ n, was });
      return false;
    });
    for (const { n, was } of back.sort((a, b) => a.was.index - b.was.index)) sections.find((x) => x.id === was.section).members.splice(was.index, 0, n);
    return sections;
  };

  const rows = [], order = [...pinned], drawn = new Map();
  let above = false;
  const add = (row, gap = 0) => rows.push({ ...row, gap });
  const row = (node, more = {}) => add({ kind: "state", node, space: spaceOf.get(node.at) ?? null, colour: itemOf.get(node.at)?.project ? itemOf.get(node.at).colour : null, ...more });
  const heading = (id, label, list, open, more = {}) => {
    add({ kind: "section", id, label, folded: !open, count: list.length, say: open ? null : groupWord(list.map((n) => n.say)), ...more }, above ? 12 : 10);
    above = true;
  };
  const draw = (list, suffix, show) => {
    keep(sectionsOf(list, suffix)).forEach(({ id, members }, i) => {
      if (!members.length) return;
      order.push(...members);
      members.forEach((n, index) => drawn.set(n.address, { section: id, index }));
      if (!show) return;
      const last = SECTIONS[i][0] === null;
      // Quiet is folded unless the person opened it, and open by itself while nobody works, waits or is ready.
      const open = last ? (nobody ? !quietShut : folded.has(STATE_QUIET)) : !folded.has(id);
      heading(id, SECTIONS[i][1], members, open, last ? { quiet: true } : {});
      if (open) for (const n of members) row(n);
    });
  };

  if (pinned.length) {
    const open = !folded.has("pinned");
    heading("pinned", "Pinned", pinned, open);
    if (open) for (const n of pinned) row(n, { pinned: true });
  }
  draw(here, "", true);
  if (elsewhere.length) {
    const red = elsewhere.filter((n) => n.say?.tone === "red").length;
    add({ kind: "else", count: elsewhere.length, open: elseOpen, say: red ? { kind: "waiting", word: `${red} waiting`, tone: "red" } : null }, above ? 12 : 10);
    above = true;
    draw(elsewhere, "-else", elseOpen);
  }
  return { rows, order: order.map((n) => n.address), counts, filter: null, total: order.length, nobody, places: drawn };
}

// The filter after the command that walks them: waiting, ready, working, all; one that nothing says is passed over.
export function nextFilter(filter, counts) {
  const from = FILTERS.indexOf(filter) + 1;
  return FILTERS.slice(from).find((tone) => counts?.[tone] > 0) ?? null;
}

// The folds kept in localStorage ("agents.folded"), a JSON list; anything broken is none. The newest 300: a space or session that is gone leaves its fold.
export function readFolds(text) {
  try {
    const list = JSON.parse(text ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
export const writeFolds = (folded) => JSON.stringify([...folded].slice(-300));
