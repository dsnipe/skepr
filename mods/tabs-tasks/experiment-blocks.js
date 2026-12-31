// An experiment's block in Skepr's layout follows its switch (docs/experiments.md) while the window is open: off, the block
// is out of the layout's file, since a block in a layout runs even while another tab shows; on, it is back where it was. Nothing
// else in the file changes. Where it was is kept in data/skepr/blocks.json, which the installer reads and writes the same way
// (bin/skepr, TRIED: test/test_experiments.py compares the two). A block the person took out while it was on stays out.

import { appHome, layout, readTextFile, run, shared, writeTextFile } from "herdr";
import { on } from "./addons.js";
import { LAYOUT } from "./left-panel.js";

export const KEPT = "data/skepr/blocks.json";
// by the add-on's id: where its block goes the first time ("list": the part of its node it is in, else "children")
export const PLACES = {"insights": {"node": {"id": "skepr-insights", "type": "block", "content": {"mod": "skepr-insights"}}, "in": "panel-body", "after": "tasks"},
  "calls": {"node": {"id": "chat-call", "content": {"mod": "chat-call"}, "edge": "top", "align": "center"}, "in": "work-body", "before": "toasts", "list": "floating"}};

const LISTS = ["children", "floating"];
function find(node, test) {
  if (!node) return null;
  if (test(node)) return node;
  for (const part of LISTS) for (const child of node[part] ?? []) {
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}
const byId = (tree, id) => (id ? find(tree, (n) => n?.id === id) : null);
export const holder = (tree, block) => find(tree, (n) => LISTS.some((part) => n?.[part]?.some((c) => c?.id === block)));

// Takes it out of the tree. -> where it was; null: it isn't there, or is all its parent's children (that would be left empty).
function takeOut(tree, block) {
  const p = holder(tree, block);
  if (!p) return null;
  const part = p.floating?.some((c) => c?.id === block) ? "floating" : "children";
  const kids = p[part];
  if (part === "children" && kids.length < 2) return null;
  const at = kids.findIndex((c) => c?.id === block);
  const place = { node: kids[at], in: p.id ?? null, after: kids[at - 1]?.id ?? null, before: kids[at + 1]?.id ?? null, at };
  if (part === "floating") place.list = part;
  kids.splice(at, 1);
  if (part === "floating" && !kids.length) delete p.floating;
  if (p.active === block) {
    place.active = true;
    p.active = p.children.some((c) => c.id === "tasks") ? "tasks" : p.children[0].id;
  }
  return place;
}

function putIn(tree, place, first) {
  const part = first.list ?? "children";
  const fits = (p) => (part === "floating" ? p : Array.isArray(p?.children) ? p : null);
  let p = fits(byId(tree, place.in));
  if (!p) { place = first; p = fits(byId(tree, place.in)) ?? (part === "floating" ? tree : null); } // the part it was in is gone
  if (!p) return false;
  const kids = (p[part] ??= []);
  const after = kids.findIndex((c) => c?.id && c.id === place.after), before = kids.findIndex((c) => c?.id && c.id === place.before);
  kids.splice(after >= 0 ? after + 1 : before >= 0 ? before : Math.min(place.at ?? kids.length, kids.length), 0, place.node);
  if (place.active && p.active) p.active = place.node.id;
  return true;
}

/** One look at the block of experiment x: changes the tree when it has to go or come. seen: what KEPT has of it,
 *  { state: "in" | "out", place }. */
export function follow(tree, x, want, seen = {}) {
  const first = PLACES[x], block = first.node.id;
  if (holder(tree, block)) {
    if (want) return { changed: false, seen: { ...seen, state: "in" } };
    const place = takeOut(tree, block);
    return place ? { changed: true, seen: { state: "out", place } } : { changed: false, seen };
  }
  if (!want) return { changed: false, seen: seen.state === "in" ? { ...seen, state: "out" } : seen };
  if (seen.state === "in" || !putIn(tree, seen.place ?? first, first)) return { changed: false, seen };
  return { changed: true, seen: { ...seen, state: "in" } };
}

async function change(x, want) {
  const block = PLACES[x].node.id;
  const path = `${appHome()}/layouts/${LAYOUT}.json`, kept = `${appHome()}/${KEPT}`;
  for (let i = 0; ; i++) {
    const text = await readTextFile(path);
    const tree = JSON.parse(text ?? "null");
    if (!tree) return;
    let all = {};
    const had = await readTextFile(kept);
    try { all = JSON.parse(had ?? "{}") ?? {}; } catch {}
    const was = all[block] ?? {}, now = follow(tree, x, want, was);
    const note = async () => {
      if (JSON.stringify(now.seen) !== JSON.stringify(was)) await writeTextFile(kept, JSON.stringify({ ...all, [block]: now.seen }, null, 2), had); // (without "had" only a new file is written)
    };
    // where it was is written before it goes, and that it is in only once it is
    if (!want) await note();
    if (now.changed) {
      // the shown tab is about to go: the side panel closes (main.js syncPanel keeps the space's choice)
      if (!want && holder(layout(), block)?.active === block) run("layout.hide", { id: "panel" });
      try { await writeTextFile(path, JSON.stringify(tree, null, 2), text); }
      catch (e) { if (i >= 2) throw e; continue; }
    }
    if (want) await note();
    return;
  }
}

export class ExperimentBlocks {
  constructor() {
    this.ready = false; // as LeftPanel's: the switches as saved were read
    this.waitUntil = 0;
    this.done = {};     // what was last looked into, per experiment: nothing is read again until the switch or the layout is another
  }

  /** Called a few times a second. */
  async follow(now = Date.now()) {
    if (!this.ready || shared("layout") !== LAYOUT || now < this.waitUntil || this.busy) return;
    this.busy = true;
    try {
      for (const x of Object.keys(PLACES)) {
        const want = on(x), look = `${want}|${Boolean(holder(layout(), PLACES[x].node.id))}`;
        if (look === this.done[x]) continue;
        this.done[x] = look;
        try { await change(x, want); }
        catch (e) {
          delete this.done[x];
          this.waitUntil = now + 10000;
          console.error(`${x}: the layout couldn't be changed:`, e?.message ?? e);
        }
      }
    } finally { this.busy = false; }
  }
}
