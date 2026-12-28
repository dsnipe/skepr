import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";

// The space list: projects first, then the spaces of no project under a quiet "No project" (contract section 8). The real
// views on stand-ins, with invented data. What is drawn is told as a list of lines, top to bottom; colours and pixels can
// only be seen in the window.
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
// Herdr's order: the spaces of no project stand between and before the projects' spaces.
const SPACES = ["notes", "shop-site", "scratch", "blog", "shop-api", "billing"];
const PROJECTS = { version: 1, machine: "mac-a", projects: {
  shop: { title: "Shop", color: "teal", lead: "shop-site", members: ["shop-api"] },
  blog: { title: "Blog", color: "copper", members: ["blog"] },
} };
const NONE = { version: 1, machine: "mac-a", projects: {} };
const world = (ids, active) => {
  const at = ids.map((id, i) => ({ id, address: "t" + (i + 1), machine: id.includes("/") ? id.split("/")[0] : null }));
  return {
    spaces: at.map((s) => ({ id: s.id, name: s.id.split("/").pop(), machine: s.machine, active: s.id === active, tabs: [{ id: "tab-" + s.address, name: "Assistant" }] })),
    agents: at.map((s) => ({ address: s.address, space: s.id, tab: "tab-" + s.address, tab_name: "Assistant", pane: "p-" + s.address, status: "idle", focused: s.id === active, program: CLAUDE })),
    panes: at.map((s) => ({ pane: "p-" + s.address, tab: "tab-" + s.address })),
    terminals: at.map((s) => ({ address: s.address, state: "live", status: "idle", turn: 1, program: CLAUDE, labels: { "herdr.role": "coordinator" } })),
    slots: {},
    tab: "tab-t" + (ids.indexOf(active) + 1),
  };
};
const show = async ({ ids = SPACES, active = ids[0], projects = PROJECTS, settings = {}, stored = {}, width, more = {} } = {}) => {
  const view = await open({ window: world(ids, active), projects, settings, stored, width, more });
  view.lists.spaces.coreName = "mac-a";
  return { ...view, root: view.draw() };
};

// The list as drawn: "# <title>" a project's heading, "-- No project", "@ <machine>" a machine's header, "-" the rail's line,
// else a space's id.
const listed = (root, ids = SPACES) => root.get("spaces-list").all().flatMap((el) => {
  const id = String(el.arg("id") ?? "");
  const heading = id.match(/^project-(shop|blog)$/)?.[1];
  if (heading) return ["# " + heading];
  if (id.startsWith("no-project-rail-")) return ["-"];
  if (id.startsWith("no-project-")) return ["-- " + el.text()];
  if (/^machine-vm-[a-z]$/.test(id)) return ["@ " + id.slice(8)];
  const space = id.match(/^space-(.*)$/)?.[1];
  return ids.includes(space) ? [space] : [];
});
const MIXED = ["# shop", "shop-site", "shop-api", "# blog", "blog", "-- No project", "notes", "scratch", "billing"];

test("mixed: the projects first, in their order, then the label and the spaces of no project in theirs", async () => {
  assert.deepEqual(listed((await show()).root), MIXED);
});

test("no project at all: the spaces as they are, and no label", async () => {
  assert.deepEqual(listed((await show({ projects: NONE })).root), SPACES);
  assert.deepEqual(listed((await show({ projects: "" })).root), SPACES, "no projects file");
});

test("every space in a project: no label", async () => {
  const ids = ["shop-site", "blog", "shop-api"];
  assert.deepEqual(listed((await show({ ids })).root, ids), ["# shop", "shop-site", "shop-api", "# blog", "blog"]);
});

test("the label is words only: not a button, no menu, no count, no colour of its own", async () => {
  const label = (await show()).root.get("no-project-local");
  assert.equal(label.text(), "No project");
  for (const el of label.all()) {
    for (const [name] of el.calls) assert.ok(!/^(on_|cursor|hover|bg$|tooltip)/.test(name), name);
  }
  assert.equal(label.all().find((el) => el.arg("text_color")).arg("text_color"), "dim");
});

test("folded projects stay above; folding never moves the label below a space", async () => {
  const { root } = await show({ stored: { "projects.folded": '["shop","blog"]' } });
  assert.deepEqual(listed(root), ["# shop", "# blog", "-- No project", "notes", "scratch", "billing"]);
});

test("a closed space's dim row stays with its project, above the label", async () => {
  const projects = structuredClone(PROJECTS);
  projects.projects.shop.members.push("gone");
  projects.names = { gone: "old-notes" };
  const { root } = await show({ projects });
  const ids = root.get("spaces-list").all().map((el) => el.arg("id")).filter((id) => /^(gone-shop|no-project)/.test(id ?? ""));
  assert.deepEqual(ids, ["gone-shop-mac-a/gone", "no-project-local"]);
});

const TWO = ["notes", "vm-b/backup", "shop-site", "vm-b/db", "shop-api", "blog"];
const TWO_PROJECTS = { version: 1, machine: "mac-a", projects: { ...PROJECTS.projects, blog: { title: "Blog", members: ["blog", "vm-b/db"] } } };
const machines = [{ name: null, layout: "ready" }, { name: "vm-b", layout: "ready" }];

test("two machines: each has its own projects and its own label", async () => {
  const { root } = await show({ ids: TWO, projects: TWO_PROJECTS, more: { machines } });
  assert.deepEqual(listed(root, TWO), ["# shop", "shop-site", "shop-api", "# blog", "blog", "-- No project", "notes",
    "@ vm-b", "# blog", "vm-b/db", "-- No project", "vm-b/backup"]);
});

test("two machines: a machine with no project has no label under its header; with none without a project neither", async () => {
  const ids = ["notes", "shop-site", "shop-api", "vm-b/backup"];
  const { root } = await show({ ids, more: { machines } });
  assert.deepEqual(listed(root, ids), ["# shop", "shop-site", "shop-api", "-- No project", "notes", "@ vm-b", "vm-b/backup"]);
});

test("two machines with machine_tags: no headers, the same groups and labels", async () => {
  const { root } = await show({ ids: TWO, projects: TWO_PROJECTS, settings: { machine_tags: true }, more: { machines } });
  assert.deepEqual(listed(root, TWO), ["# shop", "shop-site", "shop-api", "# blog", "blog", "-- No project", "notes",
    "# blog", "vm-b/db", "-- No project", "vm-b/backup"]);
});

test("machine_tags: another machine's spaces of no project don't look like a project's, so they get the label", async () => {
  const ids = ["shop-site", "shop-api", "vm-b/backup"];
  const { root } = await show({ ids, settings: { machine_tags: true }, more: { machines } });
  assert.deepEqual(listed(root, ids), ["# shop", "shop-site", "shop-api", "-- No project", "vm-b/backup"]);
});

test("pinned sessions stay above the whole list", async () => {
  const { root } = await show({ stored: { pins: '["t1"]' } });
  const ids = root.get("spaces-list").all().map((el) => el.arg("id")).filter((id) => /^(ag-t1|project-shop|no-project-local)$/.test(id ?? ""));
  assert.deepEqual(ids, ["ag-t1", "project-shop", "no-project-local"]);
});

// A worktree hangs from its main space, in the projects and below them alike.
test("worktrees: they move with their main space, into the project or under the label", async () => {
  const trees = { "/f/shop-site": ["/f/shop-site", "/f/shop-api"], "/f/notes": ["/f/notes", "/f/billing"] };
  const exec = async (cmd, args, { cwd } = {}) => {
    const main = Object.keys(trees).find((m) => trees[m].includes(cwd));
    if (cmd !== "git" || !main) return null;
    return { code: 0, stdout: args.includes("--git-common-dir") ? main + "/.git\n" : cwd + "\n", stderr: "" };
  };
  const projects = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", members: ["shop-site"] } } };
  const view = await show({ projects, more: { exec } });
  view.lists.spaces.checkNew(view.cx);
  await view.settle();
  assert.deepEqual(listed(view.draw()), ["# shop", "shop-site", "shop-api", "-- No project", "notes", "billing", "scratch", "blog"]);
});

// ---- the widths -------------------------------------------------------------------------------------------------------
test("narrow panel (229) lists the same as the wide one (391)", async () => {
  for (const width of [391, 229]) assert.deepEqual(listed((await show({ width })).root), MIXED, String(width));
});

const rail = (more = {}) => show({ width: 64, more: { layout: { id: "sidebar", size: { px: 64 } } }, ...more });
const numbers = (root, ids = SPACES) => root.get("spaces-list").all().flatMap((el) => {
  const id = String(el.arg("id") ?? "");
  if (id.startsWith("no-project-rail-")) return ["-"];
  const space = id.match(/^space-(.*)$/)?.[1];
  return ids.includes(space) ? [el.kids[0].text() + " " + space] : [];
});

test("strip (64): numbers count as drawn, a short line instead of the label", async () => {
  assert.deepEqual(numbers((await rail()).root), ["1 shop-site", "2 shop-api", "3 blog", "-", "4 notes", "5 scratch", "6 billing"]);
  assert.equal((await rail()).root.get("no-project-local"), undefined);
});

test("strip: no line without projects, or with every space in one", async () => {
  assert.deepEqual(numbers((await rail({ projects: NONE })).root), SPACES.map((id, i) => `${i + 1} ${id}`));
  const ids = ["shop-site", "blog", "shop-api"];
  assert.deepEqual(numbers((await rail({ ids })).root, ids), ["1 shop-site", "2 shop-api", "3 blog"]);
});

test("strip, two machines: the numbers run through both", async () => {
  const { root } = await rail({ ids: TWO, projects: TWO_PROJECTS, more: { machines, layout: { id: "sidebar", size: { px: 64 } } } });
  assert.deepEqual(numbers(root, TWO), ["1 shop-site", "2 shop-api", "3 blog", "-", "4 notes", "5 vm-b/db", "-", "6 vm-b/backup"]);
});

// ---- the project scope ------------------------------------------------------------------------------------------------
test("under a picked project the dashed line stands for the spaces of no project: no label", async () => {
  const { root } = await show({ settings: { project_scope: true }, stored: { "lists.scope": "shop" } });
  assert.equal(root.get("no-project-local"), undefined);
  assert.ok(root.get("scope-line"));
});

// ---- dragging: only the order, never membership -----------------------------------------------------------------------
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");
const reset = () => (globalThis.fake.ran.length = 0);
const settleMoves = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
};
// Herdr's order after the moves that were run, as Herdr does them.
const moved = (ids) => {
  const order = [...ids];
  for (const [name, { id, index }] of ran()) {
    assert.equal(name, "space.move", "only space.move: nothing writes who belongs to a project");
    order.splice(order.indexOf(id), 1);
    order.splice(index - 1, 0, id);
  }
  return order;
};
const drag = async (from, over, opts = {}) => {
  const view = await show(opts);
  reset();
  view.draw().get(from).fire("on_mouse_down", "left");
  view.draw().get(over).fire("on_mouse_move");
  const root = view.draw();
  const line = root.all().some((el) => el.calls.some(([n, v]) => n === "bg" && v === "accent"));
  root.get(over).fire("on_mouse_up", "left");
  await settleMoves();
  return { line, order: moved(opts.ids ?? SPACES), view };
};
const after = async (order) => listed((await show({ ids: order, active: order[0] })).root);

test("a space of no project dragged onto a project's row goes to the top of No project; it joins nothing", async () => {
  for (const over of ["space-shop-site", "space-shop-api", "space-blog"]) {
    const { line, order } = await drag("space-billing", over);
    assert.ok(line, over);
    assert.deepEqual(await after(order), ["# shop", "shop-site", "shop-api", "# blog", "blog", "-- No project", "billing", "notes", "scratch"], over);
  }
});

test("the drop line of that drag is at the top of No project, not at the row under the pointer", async () => {
  const view = await show();
  view.draw().get("space-billing").fire("on_mouse_down", "left");
  view.draw().get("space-shop-api").fire("on_mouse_move");
  const root = view.draw();
  const has = (id) => root.get(id).all().some((el) => el.calls.some(([n, v]) => n === "bg" && v === "accent"));
  assert.ok(has("space-notes"));
  assert.ok(!has("space-shop-api"));
});

test("the first space of No project dragged above the projects does not move", async () => {
  const { line, order } = await drag("space-notes", "space-shop-site");
  assert.ok(!line);
  assert.deepEqual(order, SPACES);
});

test("among themselves the spaces of no project are dragged as before", async () => {
  const { line, order } = await drag("space-billing", "space-scratch");
  assert.ok(line);
  assert.deepEqual(await after(order), ["# shop", "shop-site", "shop-api", "# blog", "blog", "-- No project", "notes", "billing", "scratch"]);
});

test("a project's space dragged onto a space of no project stays put: it leaves no project", async () => {
  const { line, order } = await drag("space-shop-site", "space-billing");
  assert.ok(!line);
  assert.deepEqual(order, SPACES);
});

test("a project dragged onto a space of no project goes to the end of the projects, not below it", async () => {
  const { line, order } = await drag("project-shop", "space-scratch");
  assert.ok(line);
  assert.deepEqual(await after(order), ["# blog", "blog", "# shop", "shop-site", "shop-api", "-- No project", "notes", "scratch", "billing"]);
});

test("the last project dragged onto a space of no project: no line, no move", async () => {
  const { line, order } = await drag("project-blog", "space-billing");
  assert.ok(!line);
  assert.deepEqual(order, SPACES);
});

test("a restart draws the saved order: nothing is moved or rewritten when this version starts", async () => {
  const first = await show();
  await first.settle();
  assert.deepEqual(ran().filter(([n]) => n === "space.move"), []);
  const { order } = await drag("space-billing", "space-notes");
  assert.deepEqual(await after(order), ["# shop", "shop-site", "shop-api", "# blog", "blog", "-- No project", "billing", "notes", "scratch"]);
});

test("a space of no project let go on a project's heading goes to the top of No project, folded or not", async () => {
  for (const stored of [{}, { "projects.folded": '["shop","blog"]' }]) {
    for (const over of ["project-shop", "project-blog"]) {
      const { line, order } = await drag("space-billing", over, { stored });
      assert.equal(line, true, over);
      assert.deepEqual(listed((await show({ ids: order, active: order[0], stored })).root).filter((x) => ["notes", "scratch", "billing"].includes(x)), ["billing", "notes", "scratch"], over);
    }
  }
});

test("a space of no project let go on a closed space's row goes there too", async () => {
  const projects = structuredClone(PROJECTS);
  projects.projects.shop.members.push("gone");
  projects.names = { gone: "old-notes" };
  const probe = await show({ projects });
  const gone = probe.root.get("spaces-list").all().map((el) => String(el.arg("id") ?? "")).find((id) => id.startsWith("gone-shop-"));
  const { order } = await drag("space-billing", gone, { projects });
  assert.ok(order.indexOf("billing") < order.indexOf("notes"));
});

test("a project's space let go on a heading stays put", async () => {
  const { line, order } = await drag("space-shop-api", "project-blog");
  assert.equal(line, false);
  assert.deepEqual(order, SPACES);
});

test("under a picked project the walk and the numbers count it first, as it is drawn", async () => {
  const view = await show({ settings: { project_scope: true }, stored: { "lists.scope": "blog" } });
  await view.settle();
  assert.deepEqual(view.lists.spaces.drawnOrder().slice(0, 3), ["blog", "shop-site", "shop-api"]);
});

const BUTTONS = ["project-lead-shop", "project-more-shop", "project-fold-shop"];

// A press on a row, the pointer onto the heading, and let go on one of the heading's own buttons.
const dragToButton = async (button, opts = {}) => {
  const view = await show(opts);
  reset();
  view.draw().get("space-billing").fire("on_mouse_down", "left");
  view.draw().get("project-shop").fire("on_hover");
  view.draw().get("project-shop").fire("on_mouse_move");
  const el = view.draw().get(button);
  assert.ok(el, button);
  el.fire("on_mouse_up", "left");
  await settleMoves();
  return moved(SPACES);
};

test("a space of no project let go on a heading's buttons lands like on the heading", async () => {
  for (const button of BUTTONS) {
    const order = await dragToButton(button, button === "project-fold-shop" ? { stored: { "projects.folded": '["shop"]' } } : {});
    assert.ok(order.indexOf("billing") < order.indexOf("notes"), button);
  }
});

test("a drag left over from a release outside the window is ended by a press on a heading's button, not run as a move", async () => {
  for (const button of BUTTONS) {
    const view = await show(button === "project-fold-shop" ? { stored: { "projects.folded": '["shop"]' } } : {});
    reset();
    view.draw().get("space-billing").fire("on_mouse_down", "left"); // released outside the window: no release arrives
    view.draw().get("project-shop").fire("on_hover");
    view.draw().get("project-shop").fire("on_mouse_move");
    view.draw().get(button).fire("on_mouse_down", "left");
    view.draw().get(button).fire("on_mouse_up", "left");
    await settleMoves();
    assert.deepEqual(ran().filter(([n]) => n === "space.move"), [], button);
  }
});
