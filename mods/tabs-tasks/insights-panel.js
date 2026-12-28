// The Insights tab's block in Skepr's layout follows its experiment (docs/experiments.md) while the window is open: off, the block
// is out of the layout's file, since a block in a layout runs even while another tab shows; on, it is back where it was. Nothing
// else in the file changes. Where it was is kept in data/skepr/blocks.json, which the installer reads and writes the same way
// (bin/skepr, TRIED: test/test_experiments.py compares the two). A block the person took out while it was on stays out.

import { appHome, layout, readTextFile, run, shared, writeTextFile } from "herdr";
import { on } from "./addons.js";
import { LAYOUT } from "./left-panel.js";

export const BLOCK = "skepr-insights";
export const KEPT = "data/skepr/blocks.json";
// where it goes the first time
export const PLACE = { node: { id: BLOCK, type: "block", content: { mod: "skepr-insights" } }, in: "panel-body", after: "tasks" };

function find(node, test) {
  if (test(node)) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}
const byId = (tree, id) => (id ? find(tree, (n) => n?.id === id) : null);
export const holder = (tree) => find(tree, (n) => (n?.children ?? []).some((c) => c?.id === BLOCK));

// Takes it out of the tree. -> where it was; null: it isn't there, or is all its parent holds (that would be left empty).
function takeOut(tree) {
  const p = holder(tree);
  if (!p || p.children.length < 2) return null;
  const at = p.children.findIndex((c) => c?.id === BLOCK);
  const place = { node: p.children[at], in: p.id ?? null, after: p.children[at - 1]?.id ?? null, before: p.children[at + 1]?.id ?? null, at };
  p.children.splice(at, 1);
  if (p.active === BLOCK) {
    place.active = true;
    p.active = p.children.some((c) => c.id === "tasks") ? "tasks" : p.children[0].id;
  }
  return place;
}

function putIn(tree, place) {
  let p = byId(tree, place.in);
  if (!Array.isArray(p?.children)) { place = PLACE; p = byId(tree, place.in); } // the part it was in is gone
  if (!Array.isArray(p?.children)) return false;
  const after = p.children.findIndex((c) => c?.id && c.id === place.after), before = p.children.findIndex((c) => c?.id && c.id === place.before);
  p.children.splice(after >= 0 ? after + 1 : before >= 0 ? before : Math.min(place.at ?? p.children.length, p.children.length), 0, place.node);
  if (place.active && p.active) p.active = BLOCK;
  return true;
}

/** One look: changes the tree when the block has to go or come. seen: what KEPT has of it, { state: "in" | "out", place }. */
export function follow(tree, want, seen = {}) {
  if (holder(tree)) {
    if (want) return { changed: false, seen: { ...seen, state: "in" } };
    const place = takeOut(tree);
    return place ? { changed: true, seen: { state: "out", place } } : { changed: false, seen };
  }
  if (!want) return { changed: false, seen: seen.state === "in" ? { ...seen, state: "out" } : seen };
  if (seen.state === "in" || !putIn(tree, seen.place ?? PLACE)) return { changed: false, seen };
  return { changed: true, seen: { ...seen, state: "in" } };
}

async function change(want) {
  const path = `${appHome()}/layouts/${LAYOUT}.json`, kept = `${appHome()}/${KEPT}`;
  for (let i = 0; ; i++) {
    const text = await readTextFile(path);
    const tree = JSON.parse(text ?? "null");
    if (!tree) return;
    let all = {};
    try { all = JSON.parse((await readTextFile(kept)) ?? "{}") ?? {}; } catch {}
    const was = all[BLOCK] ?? {}, now = follow(tree, want, was);
    const note = async () => {
      if (JSON.stringify(now.seen) !== JSON.stringify(was)) await writeTextFile(kept, JSON.stringify({ ...all, [BLOCK]: now.seen }, null, 2));
    };
    // where it was is written before it goes, and that it is in only once it is
    if (!want) await note();
    if (now.changed) {
      // the shown tab is about to go: the side panel closes (main.js syncPanel keeps the space's choice)
      if (!want && holder(layout())?.active === BLOCK) run("layout.hide", { id: "panel" });
      try { await writeTextFile(path, JSON.stringify(tree, null, 2), text); }
      catch (e) { if (i >= 2) throw e; continue; }
    }
    if (want) await note();
    return;
  }
}

export class InsightsPanel {
  constructor() {
    this.ready = false; // as LeftPanel's: the switches as saved were read
    this.waitUntil = 0;
    this.done = "";     // what was last looked into: nothing is read again until the switch or the layout is another
  }

  /** Called a few times a second. */
  async follow(now = Date.now()) {
    if (!this.ready || shared("layout") !== LAYOUT || now < this.waitUntil) return;
    const want = on("insights"), look = `${want}|${Boolean(holder(layout()))}`;
    if (look === this.done) return;
    this.done = look;
    try { await change(want); }
    catch (e) {
      this.done = "";
      this.waitUntil = now + 10000;
      console.error("insights: the layout couldn't be changed:", e?.message ?? e);
    }
  }
}
