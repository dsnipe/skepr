// Space identity (HP-41): what a recorded space id means NOW. The JavaScript twin of
// lib/hp/identity.py (PJ-44); both run the golden fixtures test/projects/fixtures/space-identity. Pure: no herdr import, no file, no clock;
// nothing here writes or changes what it is given. Contract: docs/projects/sidebar-contract.md section 18.
//
// A recorded id R resolves to one of five states:
//   live       the machine's list has R;
//   unknown    the list could not be read, is empty, or R is on another machine the list does not show: nothing else is judged
//              (reason "cannot-tell" or "away"; never "closed");
//   reopened   exactly one live space on the same machine has R's recorded name (NFC, trimmed, case kept) AND R's recorded folder,
//              is held by no other project or by home, and is the match of no other dead id;
//   ambiguous  several such spaces, or one such space that two dead ids both match (reason "several" or "shared");
//   closed     none (reason "none", "no-name", or "held": the only match belongs to another project or home).
// A dead id whose folder was never recorded is never "reopened": its same-name space is only offered (target, basis "name").
// Shared: the source is lib/space-identity.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { canonical, parseLead } from "./lead-icons.js";

const isText = (v) => typeof v === "string" && v !== "";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, key) => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);

// The characters Python's str.strip() removes. JavaScript's trim() differs (it keeps the information separators and the next-line
// character, and removes the byte order mark), and the two rules must give one answer.
const SPACE = String.raw`[\t-\r\u{1c}-\u{20}\u{85}\u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}]`;
const EDGES = new RegExp(`^${SPACE}+|(?<!${SPACE})${SPACE}+$`, "gu");
export const norm = (text) => (typeof text === "string" ? text.replace(EDGES, "").normalize("NFC") : "");

const machineOf = (id) => id.slice(0, Math.max(id.lastIndexOf("/"), 0));
const resolution = (state, more) => ({ state, live: null, candidates: [], target: null, basis: null, reason: null, holder: null, ...more });
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// { recorded id: { state, live, candidates, target, basis, reason, holder } }, the same keys and values as the Python rule.
//   recorded: { canonical id: [projects that name it] }; names, folders: { canonical id: text } as the file records them;
//   live: [[canonical id, name, folder]] of the window; local: this machine's name; complete: true when this machine's list was read;
//   holders: { canonical id: [projects (or "" for home) that hold it as lead or member] };
//   machines: { machine name: connected? }, absent: every id of another machine the list does not show is "away"; a connected one is
//   judged like this one when the list shows at least one of its spaces; openIds: ids a weaker source knows to be open.
export function resolve({ recorded, names, folders, live, local, complete, holders, machines, openIds }) {
  const rows = Array.isArray(live) ? live : [];
  const open = new Set(Array.isArray(openIds) ? openIds : []);
  const seen = new Set(); // machines the list shows
  const byName = new Map(); // "<machine>/<name>" -> its rows in the list's order, so a dead id looks one list up, not through all rows
  for (const row of rows) {
    const id = row[0];
    open.add(id);
    const machine = machineOf(id);
    seen.add(machine);
    const key = JSON.stringify([machine, norm(row[1])]);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push({ id, folder: row[2] || "" });
  }
  const usable = Boolean(complete) && rows.length > 0;
  const out = {};
  const wants = new Map(); // target -> recorded ids that want it
  for (const rid of Object.keys(recorded ?? {}).sort(byCode)) {
    const machine = machineOf(rid);
    if (open.has(rid)) out[rid] = resolution("live", { live: rid });
    else if (machine !== local && own(machines, machine) !== true) out[rid] = resolution("unknown", { reason: "away" });
    else if (!usable || !seen.has(machine)) out[rid] = resolution("unknown", { reason: "cannot-tell" });
    else {
      const name = norm(own(names, rid));
      out[rid] = dead(recorded[rid], name, own(folders, rid), byName.get(JSON.stringify([machine, name])) ?? [], holders);
      const target = out[rid].target;
      if (target) wants.set(target, [...(wants.get(target) ?? []), rid]);
    }
  }
  for (const [target, rids] of wants) {
    const exact = rids.filter((r) => out[r].basis === "folder");
    if (exact.length > 1 || (!exact.length && rids.length > 1)) {
      // One live space stands for at most one dead id.
      for (const rid of rids) {
        const byFolder = out[rid].basis === "folder";
        out[rid] = resolution(byFolder ? "ambiguous" : "closed", { candidates: byFolder ? [target] : [], reason: "shared" });
      }
    } else if (exact.length && rids.length > 1) {
      // A name-only offer never vetoes a match by name and folder: it just loses its offer.
      for (const rid of rids) if (!exact.includes(rid)) out[rid] = resolution("closed", { reason: "shared" });
    }
  }
  return out;
}

// A dead id: matches are the rows of its machine with its name, in the list's order.
function dead(projects, name, folder, matches, holders) {
  if (!name) return resolution("closed", { reason: "no-name" });
  const recordedFolder = typeof folder === "string" ? folder : null;
  const found = recordedFolder === null ? matches : matches.filter((r) => r.folder === recordedFolder);
  const mine = new Set(projects);
  const outsiders = (id) => (own(holders, id) ?? []).filter((p) => !mine.has(p));
  const free = found.filter((r) => !outsiders(r.id).length).map((r) => r.id).sort(byCode);
  if (!free.length) {
    const held = found.find((r) => outsiders(r.id).length);
    return held ? resolution("closed", { reason: "held", holder: outsiders(held.id).sort(byCode)[0] }) : resolution("closed", { reason: "none" });
  }
  if (free.length > 1) return resolution(recordedFolder === null ? "closed" : "ambiguous", { candidates: free, reason: "several" });
  // The folder was never recorded: an offer for the repair plan, not an identity.
  if (recordedFolder === null) return resolution("closed", { target: free[0], basis: "name" });
  return resolution("reopened", { live: free[0], candidates: free, target: free[0], basis: "folder" });
}

// { live id: recorded id } for every recorded id that was reopened.
export function aliases(resolutions) {
  const out = {};
  for (const [rid, res] of Object.entries(resolutions ?? {})) if (res.state === "reopened") out[res.live] = rid;
  return out;
}

// The space id written in a link's endpoint text ("space:<id>" or "tab:<id>#<tab>"), or null.
function endpointRef(text) {
  if (typeof text !== "string") return null;
  const at = text.indexOf(":");
  const kind = at < 0 ? text : text.slice(0, at);
  if (kind !== "space" && kind !== "tab") return null;
  const rest = at < 0 ? "" : text.slice(at + 1);
  return (kind === "tab" ? rest.split("#")[0] : rest) || null;
}

// What resolve() needs from a parsed projects.json (readRoot): the tables lib/hp/stale.py builds. A lead, a member or a link end is
// "recorded" by its project; a lead or member also "holds" it; a home space is recorded and held as "". machine: this machine's name,
// used for a bare id when the file names none.
export function fileInputs(root, machine) {
  const recorded = new Map();
  const holders = new Map();
  const add = (table, id, project) => {
    if (!table.has(id)) table.set(id, new Set());
    table.get(id).add(project);
  };
  const canon = (ref) => (isText(ref) ? canonical(ref, root?.machine, machine) : null);
  for (const [slug, project] of Object.entries(isObject(root?.projects) ? root.projects : {})) {
    if (!isObject(project)) continue;
    const held = [parseLead(project.lead, root.machine, machine)?.space];
    for (const ref of Array.isArray(project.members) ? project.members : [])
      if (isText(ref) && !ref.startsWith("tab:")) held.push(canon(ref));
    for (const id of held)
      if (id) {
        add(recorded, id, slug);
        add(holders, id, slug);
      }
    for (const link of Array.isArray(project.links) ? project.links : [])
      for (const side of ["from", "to"]) {
        const id = canon(endpointRef(isObject(link) ? link[side] : null));
        if (id) add(recorded, id, slug);
      }
  }
  for (const ref of Array.isArray(root?.home) ? root.home : []) {
    const id = canon(ref);
    if (id) {
      add(recorded, id, "");
      add(holders, id, "");
    }
  }
  const table = (raw) => {
    const out = {};
    for (const [ref, value] of Object.entries(isObject(raw) ? raw : {})) {
      const id = typeof value === "string" ? canon(ref) : null;
      if (id) out[id] = value;
    }
    return out;
  };
  const lists = (map) => Object.fromEntries([...map].map(([id, set]) => [id, [...set]]));
  return { recorded: lists(recorded), holders: lists(holders), names: table(root?.names), folders: table(root?.folders) };
}
