// The Agents tab in the order "By project" (SF-220, spec SB-58, sidebar contract section 25): which rows it has, in which order, what
// the counts line says, what stands in "Quiet for a day or more", and since when a row says its word. views/agents.js draws it.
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
const all = (nodes) => nodes.flatMap(walk);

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
//   items    the spaces in the order of the Spaces tab: [{ project, title, colour, machine, group, spaces: [{ id, name, machine, tabs }] }];
//            group: the project has a heading; project null: of no project
//   nodes    the sessions: [{ address, space, tab, role: "assistant" | "lead" | null, say, stamp, shown, kids: [nodes] }], in tab order;
//            tab null: a task's agent whose parent is not listed (space: its task's, null when that isn't open)
//   pins     the pinned addresses, in their order
//   scope    the picked project, or null; elseOpen: "Everything else" is open for the moment
//   filter   one of FILTERS, or null; step: go to the next one (nextFilter)
//   folded   Set of fold ids: "p:<project>", "s:<space id>", an address (a pinned Assistant's team), "pinned", "orphans", "other",
//            and "open:quiet" while the quiet ones are open (they are folded at first)
// -> { rows, order, counts: { red, green, quiet }, filter, total }: order is every session from top to bottom, folded, filtered and
//    unpicked ones too; filter is null again once nothing says that word; total: how many sessions there are.
// A row: { kind, gap, ... }: "project" { id, item, folded, count, say }, "space" { space, item, square, node | null, fold, folded, count,
// say }, "session" { node, depth, parent, fold?, folded?, count?, say?, pinned? }, "section" { id, label, folded, count, say }, "quiet" { node, space }, "else" { count, say, open }.
export function agentRows({ items, nodes, pins = [], scope = null, elseOpen = false, filter = null, step = false, folded = new Set(), now }) {
  const spaceOf = new Map(), itemOf = new Map(), tabAt = new Map();
  for (const item of items) for (const w of item.spaces) {
    spaceOf.set(w.id, w);
    itemOf.set(w.id, item);
    for (const tab of w.tabs ?? []) tabAt.set(tab.id, w.id);
  }
  const inScope = (node) => scope === null || (itemOf.get(node.at)?.project ?? null) === scope;

  // Where each stands.
  const pinned = [], orphans = [], other = [];
  const blocks = new Map(); // space id -> { head: its Assistant, lead, others, lost }
  const place = new Map(pins.map((address, i) => [address, i]));
  for (const node of nodes) {
    const at = node.tab ? tabAt.get(node.tab) : spaceOf.has(node.space) ? node.space : undefined;
    for (const x of walk(node)) x.at = at ?? null;
    if (place.has(node.address)) {
      pinned.push(node);
      continue;
    }
    if (at === undefined) {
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
  const quiet = (n) => !n.say && !n.role && !n.shown && Boolean(n.stamp) && !n.stamp.u && now - n.stamp.at >= QUIET_MS;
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
  const team = (list, depth, more = {}, parent = null) => {
    for (const node of list) {
      const on = !only || passes(node);
      if (on) add({ kind: "session", node, depth: Math.min(depth, DEEPEST), parent, ...more });
      team(node.kids, on ? depth + 1 : depth, {}, on ? node : null);
    }
  };
  const words = (list) => groupWord(list.map((n) => n.say));

  const section = (id, label, list, draw, open = !folded.has(id)) => {
    const hits = only ? list.filter(passes) : list;
    if (!hits.length) return;
    const shut = !open && !only;
    add({ kind: "section", id, label, folded: shut, count: list.length, say: shut ? words(list) : null }, above ? 12 : 10);
    if (!shut) draw();
    above = "section";
  };
  const spaceRow = (w, item, square, gap) => {
    const { head } = blocks.get(w.id), under = teams.get(w.id), hidden = all(under), fold = `s:${w.id}`;
    const shut = !only && hidden.length > 0 && folded.has(fold);
    const own = head && (!only || passes(head)) ? head : null;
    add({ kind: "space", space: w, item, square, node: own, fold: hidden.length && !only ? fold : null, folded: shut, count: hidden.length, say: shut ? words(hidden) : null }, gap);
    if (!shut) team(under, 1, {}, own);
  };
  const draw = (list) => {
    for (const item of list) {
      const has = item.spaces.filter((w) => inSpace(w).some((n) => !only || passes(n)));
      if (!has.length) continue;
      if (!item.group) {
        has.forEach((w, i) => spaceRow(w, item, item.project && !i ? item.colour : null, i || above === "loose" ? 0 : above ? 10 : 14));
        above = "loose";
        continue;
      }
      const inside = inItem(item), shut = !only && folded.has(`p:${item.project}`);
      add({ kind: "project", id: item.project + (item.machine ? `-${item.machine}` : ""), item, folded: shut, count: inside.length, say: shut ? words(inside) : null }, above ? 6 : 10);
      if (!shut) for (const w of has) spaceRow(w, item, null, 0);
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
