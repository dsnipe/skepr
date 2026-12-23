import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { open, deliver, SETTINGS } from "./fake/window.js";

// The project scope in the view (SB-52, setting project_scope with flat_projects, contract section 21), drawn by the real views on
// the stand-ins: the strip of chips under the tabs, the scope's folds, the dashed line, the keys, the rail's avatars and "+N".
// Golden: test/projects/fixtures/sidebar-scope-view/strips.txt, the strips as the view draws them (UPDATE_GOLDEN=1 writes it again).
// The look itself (pixels) can only be seen in the window (L-SF31.1).
const GOLDEN = fileURLToPath(new URL("../fixtures/sidebar-scope-view/", import.meta.url));
const ON = { flat_projects: true, project_scope: true };
const L = (i) => String.fromCharCode(97 + i);

// A window of n projects of two spaces each (project-a: spaces a1, a2; ...), the spaces "home" and "notes" of no project, and
// optionally projects of one space. waiting: space ids whose session waits for you.
function world(n, { solo = [], waiting = [], active = null, remote = [] } = {}) {
  const ids = ["home"];
  const projects = {};
  for (let i = 0; i < n; i += 1) {
    const l = L(i);
    const one = solo.includes(l);
    projects[`project-${l}`] = { title: `Project ${l.toUpperCase()}`, lead: `${l}1`, members: one ? [] : [`${l}2`] };
    ids.push(`${l}1`, ...(one ? [] : [`${l}2`]));
  }
  ids.push("notes", ...remote.map((r) => `vm-b/${r}`));
  const window = {
    spaces: ids.map((id) => ({ id, name: id.replace(/^vm-b\//, ""), machine: id.startsWith("vm-b/") ? "vm-b" : null, active: id === active, tabs: [{ id: `t-${id}`, name: "Assistant" }] })),
    agents: ids.map((id) => ({ address: id, space: id, tab: `t-${id}`, pane: `p-${id}`, status: waiting.includes(id) ? "blocked" : "idle", focused: false })),
    terminals: ids.map((id) => ({ address: id, state: "live", program: { key: "claude", name: "Claude Code", agent: true }, labels: {} })),
    panes: ids.map((id) => ({ pane: `p-${id}`, tab: `t-${id}` })),
    slots: {},
    tab: null,
  };
  return { window, projects: { version: 1, machine: "mac-a", projects } };
}
const show = async (n, { settings = ON, stored = {}, width = 391, ...more } = {}) => {
  const machines = more.remote?.length ? { machines: [{ name: null, layout: "ready" }, { name: "vm-b", layout: "ready" }] } : {};
  const view = await open({ ...world(n, more), settings, stored, width, more: { appSettings: { dark: true }, ...machines } });
  return view;
};

// The strip as words: [x] picked, (n) a red count, "o" a ring with its letter, "+N ▾" the menu.
function strip(root) {
  const el = root.get("scope-strip");
  if (!el) return "(no strip)";
  return el.kids
    .map((k) => {
      const id = k.arg("id") ?? k.arg("trigger")?.arg("id") ?? "";
      const on = k.calls.some((c) => c[0] === "bg") || (id.startsWith("scope-ring-") && k.kids[0]?.calls?.some((c) => c[0] === "bg"));
      if (id === "scope-more" || k.kind === "popover") return k.arg("trigger").text().trim() + " ▾";
      if (id.startsWith("scope-ring-")) {
        const [ring, count] = k.kids;
        return (on ? `[o${ring.text()}]` : `o${ring.text()}`) + (count ? `(${count.text()})` : "");
      }
      const [label, count] = k.kids.filter((x) => typeof x === "string" || x.kids?.length);
      const words = typeof label === "string" ? label : label.text();
      return (on ? `[${words}]` : words) + (count ? `(${count.text()})` : "");
    })
    .join("  ");
}
// The list's top-level rows by id: a region with its kids' ids, folded or open.
const rows = (root) =>
  root
    .get("spaces-list")
    .kids.map((k) => {
      const id = k.arg("id") ?? "";
      if (id.startsWith("project-region-")) return `${id.slice(15)}${k.kids.length === 1 ? " (folded)" : ` [${k.kids.slice(1).map((x) => x.arg("id")).filter(Boolean).join(" ")}]`}`;
      if (id === "scope-line") return `line "${k.text()}"`;
      return id;
    })
    .filter((id) => id && !id.startsWith("ag-"));

test("golden: the strip as the view draws it, 2, 5 and 12 projects, at 268 and 391 px, nothing picked and Project A picked", async () => {
  const lines = [];
  for (const width of [268, 391])
    for (const [n, waiting] of [[2, []], [5, ["b1"]], [12, ["b1", "k1", "k2"]]])
      for (const scope of [null, "project-a"]) {
        const view = await show(n, { width, waiting, active: "a1", stored: scope ? { "lists.scope": scope } : {} });
        lines.push(`${width} px, ${n} projects, ${scope ? "Project A picked" : "All"}:`.padEnd(39) + strip(view.draw()));
      }
  const got = lines.join("\n") + "\n";
  const file = GOLDEN + "strips.txt";
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(file, got);
  }
  assert.ok(existsSync(file), `golden missing: ${file} (UPDATE_GOLDEN=1 writes it)`);
  assert.equal(got, readFileSync(file, "utf8"));
});

test("off, the default, or without flat_projects: no strip, and the sidebar is drawn exactly as without the setting", async () => {
  const plain = JSON.stringify((await show(3, { settings: { flat_projects: true } })).draw().all().map((e) => e.calls));
  const off = await show(3, { settings: { flat_projects: true, project_scope: false }, stored: { "lists.scope": "project-b" } });
  assert.equal(off.draw().get("scope-strip"), undefined);
  assert.equal(JSON.stringify(off.draw().all().map((e) => e.calls)), plain);
  const indented = JSON.stringify((await show(3, { settings: {} })).draw().all().map((e) => e.calls));
  const alone = await show(3, { settings: { project_scope: true }, stored: { "lists.scope": "project-b" } });
  assert.equal(alone.draw().get("scope-strip"), undefined);
  assert.equal(JSON.stringify(alone.draw().all().map((e) => e.calls)), indented);
  deliver("scope-1");
  await alone.settle();
  assert.equal(alone.store.get("lists.scope"), "project-b", "a key does nothing while it is off");
});

test("the strip sits under the tabs, 26 px, never wrapping; All first and picked by default", async () => {
  const view = await show(2);
  const root = view.draw();
  const kids = root.kids.map((k) => k.arg("id") ?? k.kind);
  assert.equal(kids.indexOf("scope-strip"), kids.indexOf("spaces-list") - 1);
  const s = root.get("scope-strip");
  assert.equal(s.arg("h"), 26);
  assert.ok(s.calls.some((c) => c[0] === "overflow_hidden"));
  assert.equal(strip(root), "[All]  Project A  Project B");
  assert.equal(root.get("scope-chip-project-a").arg("tooltip"), "Project A\nCtrl+Alt+1");
  // the agents tab has no strip
  view.lists.pick("agents", view.cx);
  assert.equal(view.draw().get("scope-strip"), undefined);
});

test("a pick: the project first and open, the others folded to their label, the loose spaces in one dashed line; All restores the person's folds", async () => {
  const view = await show(3, { stored: { "projects.folded": '["project-a"]' } });
  assert.deepEqual(rows(view.draw()), ["space-home", "project-a (folded)", "project-b [space-b1 space-b2]", "project-c [space-c1 space-c2]", "space-notes"]);
  view.draw().get("scope-chip-project-b").click();
  assert.equal(view.store.get("lists.scope"), "project-b");
  let root = view.draw();
  assert.deepEqual(rows(root), ["project-b [space-b1 space-b2]", "project-a (folded)", "project-c (folded)", 'line "Not in Project B: home · notes"']);
  assert.equal(root.get("scope-line").arg("h"), 24);
  assert.ok(root.get("scope-line").calls.some((c) => c[0] === "border_dashed"));
  assert.equal(view.store.get("projects.folded"), '["project-a"]', "the scope does not change the person's own folds");
  // the picked project is open even when the person folded it
  view.draw().get("scope-chip-project-a").click();
  assert.deepEqual(rows(view.draw())[0], "project-a [space-a1 space-a2]");
  // a chip never opens the lead
  assert.equal(globalThis.fake.ran.filter((r) => r[0] === "pane.focus").length, 0);
  view.draw().get("scope-chip-all").click();
  assert.equal(view.store.get("lists.scope"), "");
  assert.deepEqual(rows(view.draw()), ["space-home", "project-a (folded)", "project-b [space-b1 space-b2]", "project-c [space-c1 space-c2]", "space-notes"]);
});

test("a second click on the picked chip goes back to All", async () => {
  const view = await show(2);
  view.draw().get("scope-chip-project-b").click();
  assert.equal(view.store.get("lists.scope"), "project-b");
  view.draw().get("scope-chip-project-b").click();
  assert.equal(view.store.get("lists.scope"), "");
  assert.equal(strip(view.draw()), "[All]  Project A  Project B");
});

test("under a scope the chevron opens or closes a project for the moment; the dashed line opens the loose spaces for the moment", async () => {
  const view = await show(3, { stored: { "lists.scope": "project-b" } });
  view.draw().get("project-fold-project-a").click();
  assert.deepEqual(rows(view.draw()).slice(0, 2), ["project-b [space-b1 space-b2]", "project-a [space-a1 space-a2]"]);
  assert.equal(view.store.get("projects.folded"), undefined, "no own fold written");
  view.draw().get("project-fold-project-b").click();
  assert.equal(rows(view.draw())[0], "project-b (folded)");
  view.draw().get("scope-line").click();
  assert.deepEqual(rows(view.draw()).slice(-3), ['line "Not in Project B: home · notes"', "space-home", "space-notes"]);
  // a new scope starts from the scope's own folds again
  view.draw().get("scope-chip-project-c").click();
  assert.deepEqual(rows(view.draw()), ["project-c [space-c1 space-c2]", "project-a (folded)", "project-b (folded)", 'line "Not in Project C: home · notes"']);
});

test("a one-space project has a chip; picked, its space stands alone at the top, no label", async () => {
  const view = await show(3, { solo: ["c"], stored: { "lists.scope": "project-c" } });
  const root = view.draw();
  assert.match(strip(root), /\[Project C\]/);
  assert.deepEqual(rows(root), ["space-c1", "project-a (folded)", "project-b (folded)", 'line "Not in Project C: home · notes"']);
  // scoped to another project, it folds into the line
  root.get("scope-chip-project-a").click();
  assert.deepEqual(rows(view.draw()).at(-1), 'line "Not in Project A: home · c1 · notes"');
});

test("nothing that waits leaves the screen: red counts on chips, folded labels and the line; the keys still walk to it", async () => {
  const view = await show(3, { waiting: ["a2", "home"], stored: { "lists.scope": "project-b" } });
  const root = view.draw();
  assert.equal(strip(root), "All  Project A(1)  [Project B]  Project C");
  // the folded label keeps its red count, the line its count
  assert.match(root.get("project-project-a").text(), /1$/);
  assert.match(root.get("scope-line").text(), /1$/);
  // next-agent keys: what is shown (b1, b2), then every waiting session (a2, home); not a1, c1, c2, notes
  assert.deepEqual([...globalThis.fake.order].sort(), ["a2", "b1", "b2", "home"]);
  // All: the order is as before the scope
  root.get("scope-chip-all").click();
  view.draw();
  assert.deepEqual(globalThis.fake.order, ["home", "a1", "a2", "b1", "b2", "c1", "c2", "notes"]);
});

test("Ctrl+Alt+0..Ctrl+Alt+9: 0 is All, n the n-th project in the sidebar's order, again the same goes back to All, past the last nothing", async () => {
  const view = await show(3);
  deliver("scope-2");
  await view.settle();
  assert.equal(view.store.get("lists.scope"), "project-b");
  deliver("scope-2");
  await view.settle();
  assert.equal(view.store.get("lists.scope"), "");
  deliver("scope-3");
  await view.settle();
  deliver("scope-0");
  await view.settle();
  assert.equal(view.store.get("lists.scope"), "");
  deliver("scope-1");
  await view.settle();
  deliver("scope-9");
  await view.settle();
  assert.equal(view.store.get("lists.scope"), "project-a");
  deliver("menu"); // the project menu's own command still goes to the menu
  await view.settle();
  assert.equal(view.store.get("lists.scope"), "project-a");
});

test("the scope is kept per window like the lists' tab: a reload starts with it; a project gone from the file is All, its saved scope kept", async () => {
  const view = await show(3, { stored: { "lists.scope": "project-c" } });
  assert.match(strip(view.draw()), /\[Project C\]/);
  const gone = await show(2, { stored: { "lists.scope": "project-c" } });
  assert.equal(strip(gone.draw()), "[All]  Project A  Project B");
  assert.equal(gone.store.get("lists.scope"), "project-c");
});

test("12 projects: rings, waiting ones first, and +N opens a menu of every project with a filter field", async () => {
  const view = await show(12, { width: 268, waiting: ["k1"], active: "e1" });
  let root = view.draw();
  assert.equal(strip(root), "[All]  oK(1)  oE  oA  oB  oC  oD  +6 ▾");
  assert.equal(root.get("scope-ring-project-k").arg("tooltip"), "Project K");
  assert.equal(root.get("scope-ring-project-e").arg("tooltip"), "Project E\nCtrl+Alt+5");
  const menu = root.all().find((e) => e.kind === "popover");
  menu.arg("on_open_change")(true, { notify() {} });
  const body = () => view.draw().all().find((e) => e.kind === "popover").arg("content"); // the popover's content, drawn only while open
  assert.equal(body().get("scope-more-list").kids.length, 12);
  assert.ok(body().all().some((e) => e.kind === "input"), "a filter field");
  view.lists.spaces.moreFilter.set_value("project l");
  assert.deepEqual(body().get("scope-more-list").kids.map((k) => k.arg("id")), ["scope-menu-project-l"]);
  body().get("scope-menu-project-l").click();
  assert.equal(view.store.get("lists.scope"), "project-l");
  assert.equal(view.lists.spaces.moreOpen, false);
});

test("the rail (76 px): All and one avatar per project with its colour and red count, a line, then the numbers with the colour on their edge; scoped, only that project's", async () => {
  const view = await show(3, { width: 76, waiting: ["c2"] });
  let root = view.draw();
  assert.equal(root.get("scope-strip"), undefined);
  const ids = root.get("spaces-list").kids.map((k) => k.arg("id"));
  assert.deepEqual(ids, ["scope-avatar-all", "scope-avatar-project-a", "scope-avatar-project-b", "scope-avatar-project-c", "scope-rail-line", "space-home", "space-a1", "space-a2", "space-b1", "space-b2", "space-c1", "space-c2", "space-notes"]);
  assert.equal(root.get("space-a1").arg("border_l"), 3);
  assert.equal(root.get("space-home").arg("border_l"), undefined);
  assert.match(root.get("scope-avatar-project-c").text(), /C 1/);
  root.get("scope-avatar-project-b").click();
  root = view.draw();
  assert.deepEqual(root.get("spaces-list").kids.map((k) => k.arg("id")).slice(5), ["space-b1", "space-b2"]);
  assert.match(root.get("scope-avatar-project-c").text(), /C 1/, "the avatars keep every wait in sight");
  // the plain rail (off) has none of it
  const off = await show(3, { width: 76, settings: { flat_projects: true } });
  assert.equal(off.draw().get("scope-avatar-all"), undefined);
});

test("the add-on switched off: no strip, no avatars", async () => {
  const view = await show(3);
  globalThis.fake.shared["addons.off"] = ["projects"];
  const root = view.draw();
  assert.equal(root.get("scope-strip"), undefined);
  const rail = await show(3, { width: 76 });
  globalThis.fake.shared["addons.off"] = ["projects"];
  assert.equal(rail.draw().get("scope-avatar-all"), undefined);
  assert.equal(rail.draw().get("space-a1").arg("border_l"), undefined);
});

test("another machine with no project: under a scope its spaces fold into its own dashed line too", async () => {
  const view = await show(2, { remote: ["r1", "r2"], waiting: ["vm-b/r2"], stored: { "lists.scope": "project-a" } });
  const root = view.draw();
  const line = root.get("scope-line-vm-b");
  assert.ok(line, "the other machine's line");
  assert.match(line.text(), /^Not in Project A: r1 · r2 1$/);
  assert.equal(root.get("space-vm-b/r1"), undefined);
  assert.ok(root.get("scope-line"), "this machine's line");
  // the next-agent keys still reach the waiting session there
  assert.ok(globalThis.fake.order.includes("vm-b/r2"));
  // All: the other machine's spaces as before
  root.get("scope-chip-all").click();
  assert.ok(view.draw().get("space-vm-b/r1"));
  assert.equal(view.draw().get("scope-line-vm-b"), undefined);
});

test("under a scope a folded label shows the red count its chip has, and a label press starts no project drag", async () => {
  const view = await show(3, { waiting: ["a1", "a2"], stored: { "lists.scope": "project-b" } });
  const root = view.draw();
  assert.equal(strip(root), "All  Project A(2)  [Project B]  Project C");
  const label = root.get("project-project-a");
  assert.match(label.text(), /2$/, "the count at the label's end");
  assert.equal(label.kids.some((k) => k?.calls?.some?.((c) => c[0] === "size" && c[1] === 7)), false, "no dot beside the count");
  label.fire("on_mouse_down", "left");
  assert.equal(view.lists.spaces.dragProject, null);
  // without a scope the press starts a drag as before
  root.get("scope-chip-all").click();
  view.draw().get("project-project-a").fire("on_mouse_down", "left");
  assert.equal(view.lists.spaces.dragProject?.project, "project-a");
});

test("the strip is drawn again when the sidebar's width changes (the chips go by what fits)", async () => {
  const view = await show(5, { width: 391 });
  let notified = 0;
  view.lists.spaces.resized({ width: 300 }, { notify: () => (notified += 1) });
  assert.equal(notified, 1);
  const off = await show(5, { width: 391, settings: { flat_projects: true } });
  let quiet = 0;
  off.lists.spaces.resized({ width: 300 }, { notify: () => (quiet += 1) });
  assert.equal(quiet, 0, "off: only the rail's switch redraws, as before");
});

test("under a scope a space row is not dragged (its rows are not in Herdr's order); a click still selects it", async () => {
  const view = await show(3, { stored: { "lists.scope": "project-b" } });
  view.draw().get("scope-line").click();
  const home = view.draw().get("space-home");
  home.fire("on_mouse_down", "left");
  view.draw().get("space-b1").fire("on_mouse_move");
  view.draw().get("space-b1").fire("on_mouse_up", "left");
  assert.deepEqual(globalThis.fake.ran.filter((r) => r[0] === "space.move"), []);
  view.draw().get("space-home").fire("on_mouse_down", "left");
  view.draw().get("space-home").fire("on_mouse_up", "left");
  assert.deepEqual(globalThis.fake.ran.at(-1), ["space.select", { id: "home" }]);
});

test("the +N menu's filter: Enter picks the project when only one is left", async () => {
  const view = await show(12, { width: 268 });
  view.draw().all().find((e) => e.kind === "popover").arg("on_open_change")(true, { notify() {} });
  const filter = view.lists.spaces.moreFilter;
  filter.set_value("project");
  filter.fire("submit");
  assert.equal(view.store.get("lists.scope"), undefined, "twelve left: nothing picked");
  filter.set_value("Project H");
  filter.fire("submit");
  assert.equal(view.store.get("lists.scope"), "project-h");
});

// SF-32 (SB-55): a colour picked in projects.json is the chips' colour too, on the strip and on the rail, not the hash.
test("a colour picked by hand is the chip's dot, the rail's avatar and the rail number's edge (SB-55)", async () => {
  const colours = (el) => el.all().map((x) => x.arg("bg")).filter(Boolean);
  const picked = async (width) => {
    const w = world(3);
    w.projects.projects["project-a"].color = "violet";
    return open({ ...w, settings: ON, stored: {}, width, more: { appSettings: { dark: true } } });
  };
  let root = (await picked(391)).draw();
  assert.ok(colours(root.get("scope-chip-project-a")).includes("#c096e5"));
  assert.ok(!colours(root.get("scope-chip-project-a")).includes("#a8b455")); // project-a's hash: olive
  assert.ok(colours(root.get("scope-chip-project-b")).includes("#31c3b5")); // no pick: its hash, teal
  root = (await picked(76)).draw();
  assert.ok(root.get("scope-avatar-project-a").all().some((x) => x.arg("border_color") === "#c096e5")); // the avatar's 3 px underline
  assert.equal(root.get("space-a1").arg("border_color"), "#c096e5");
});
