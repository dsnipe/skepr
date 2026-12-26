import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";
import { lineColour } from "../../../mods/projects-sidebar/project-colour.js";

// The Calm look's line under a project's heading (SF-226): its colour and where it is drawn, the gaps that say where a project
// ends, the 15 px strip left of the rows (it does what its row does) and the rail. The pixels can only be seen in the window.
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
// this computer: notes (loose), shop (two spaces), blog (one space), scratch (loose)
const SPACES = ["notes", "shop-site", "shop-api", "blog", "scratch"];
const PROJECTS = { version: 1, machine: "mac-a", projects: {
  shop: { title: "Shop", color: "teal", lead: "shop-site", members: ["shop-api"] },
  blog: { title: "Blog", color: "copper", members: ["blog"] },
} };
const world = (ids = SPACES, active = "shop-site") => {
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
const show = async ({ ids, active, projects = PROJECTS, settings = {}, options = { calm_look: true }, dark = true, stored = {}, width, more = {} } = {}) => {
  const view = await open({ window: world(ids, active), projects, settings, stored, width, more: { options, appSettings: { dark }, ...more } });
  view.lists.spaces.coreName = "mac-a";
  return { ...view, root: view.draw() };
};
const list = (root) => root.get("spaces-list");
const line = (root, project = "shop") => root.get(`project-line-${project}`);
const pt = (el) => el?.arg("pt") ?? 0;
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");
const reset = () => (globalThis.fake.ran.length = 0);

test("an open project of two spaces: a wrapper with a line in its colour, fainter in the light theme; the heading has no margin", async () => {
  const dark = (await show()).root;
  assert.equal(line(dark).arg("bg"), "#31c3b573");
  assert.deepEqual([line(dark).arg("left"), line(dark).arg("w"), line(dark).arg("top"), line(dark).arg("bottom")], [11, 2, 33, 6], "under the square's centre: the gap (8) + 25");
  assert.equal(dark.get("project-shop").arg("mt"), undefined);
  assert.equal((await show({ dark: false })).root.get("project-line-shop").arg("bg"), "#00897b66");
  assert.equal(lineColour("teal", true), null);
  assert.equal(lineColour(null, false), null);
});

test("no line: a folded project, a project of one space", async () => {
  const { root } = await show({ stored: { "projects.folded": '["shop"]' } });
  assert.equal(line(root), undefined);
  assert.ok(root.get("project-body-shop"), "its gap stays");
  assert.equal(line(root, "blog"), undefined);
});

test("the gaps: by what stands above", async () => {
  const { root } = await show();
  assert.equal(root.get("loose-gap-notes"), undefined, "nothing above a space of no project: no gap");
  assert.equal(pt(root.get("project-body-shop")), 8, "a heading after anything else");
  assert.equal(pt(root.get("project-solo-blog")), 8, "anything after an open project");
  assert.equal(root.get("loose-gap-scratch"), undefined, "a loose space after a one-space project");
  const first = (await show({ ids: ["shop-site", "shop-api", "scratch"] })).root;
  assert.equal(pt(first.get("project-body-shop")), 6, "a heading with nothing above");
  assert.equal(pt(first.get("loose-gap-scratch")), 8);
  const folded = (await show({ stored: { "projects.folded": '["shop"]' } })).root;
  assert.equal(pt(folded.get("project-body-shop")), 6);
  assert.equal(folded.get("project-solo-blog").arg("pt"), 0);
});

test("two machines: with machine_tags what stood above is carried over; with headers each machine starts anew", async () => {
  const ids = ["shop-site", "shop-api", "vm-b/backup"];
  const more = { machines: [{ name: null, layout: "ready" }, { name: "vm-b", layout: "ready" }] };
  const tagged = (await show({ ids, settings: { machine_tags: true }, more })).root;
  assert.equal(pt(tagged.get("loose-gap-vm-b/backup")), 8);
  const headed = (await show({ ids, more })).root;
  assert.ok(headed.get("machine-vm-b"));
  assert.equal(headed.get("loose-gap-vm-b/backup"), undefined);
});

test("the dashed line: no gap of its own, and the space after it gets none", async () => {
  const settings = { flat_projects: true, project_scope: true };
  const { lists, draw } = await show({ settings, stored: { "lists.scope": "shop" } });
  let root = draw();
  assert.equal(root.get("scope-line").arg("mt"), 4);
  lists.spaces.moment = { flipped: [], line: true };
  root = draw();
  assert.ok(root.get("space-blog"));
  assert.equal(root.get("loose-gap-notes"), undefined);
});

test("flat_projects on and off give the same tree on the dark theme, but for the strip", async () => {
  const shape = (el) => {
    const args = el.calls.map(([name, a]) => `${name}=${typeof a === "function" ? "ƒ" : JSON.stringify(a)}`).join(" ");
    return `${el.kind} ${args} [${el.kids.map((k) => (k && typeof k === "object" && "kids" in k ? shape(k) : String(k))).join(",")}]`;
  };
  const off = shape(list((await show({ settings: { flat_projects: false } })).root));
  const on = shape(list((await show({ settings: { flat_projects: true } })).root));
  assert.equal(on, off);
});

test("the one-space project's square stands left, once; a space of no project has none", async () => {
  for (const combined of [true, false]) {
    const { root } = await show({ settings: { combined, flat_projects: true } });
    const squares = list(root).all().filter((el) => String(el.arg("id") ?? "").startsWith("solo-square-"));
    assert.deepEqual(squares.map((el) => el.arg("id")), ["solo-square-blog"]);
    assert.deepEqual([squares[0].arg("left"), squares[0].arg("size"), squares[0].arg("tooltip")], [8, 8, "Project Blog"]);
    assert.ok(root.get("strip-space-blog"), "its name starts where a project's spaces do");
    assert.equal(root.get("strip-space-notes"), undefined);
    assert.equal(root.get("strip-space-scratch"), undefined);
  }
});

test("the strip left of a space's row, and of a one-space project's square, does what the row does", async () => {
  const { draw } = await show();
  for (const id of ["shop-api", "blog"]) {
    const strip = draw().get(`strip-space-${id}`);
    assert.equal(strip.arg("w"), 15);
    reset();
    strip.fire("on_mouse_down", "left");
    draw().get(`strip-space-${id}`).fire("on_mouse_up", "left");
    assert.deepEqual(ran(), [["space.select", { id }]], "one press, once");
    reset();
    strip.fire("on_mouse_down", "right");
    assert.equal(ran().length, 1);
    assert.equal(ran()[0][1].mod, "menu-tasks");
  }
});

test("a space dragged by its strip moves as by its row, and the drop line starts where the row does", async () => {
  const { draw } = await show();
  reset();
  draw().get("strip-space-shop-api").fire("on_mouse_down", "left");
  draw().get("strip-space-shop-site").fire("on_mouse_move");
  const target = draw().get("space-shop-site");
  assert.ok(target.kids.some((k) => k.calls?.some((c) => c[0] === "bg" && c[1] === "accent")), "the line is in the row, not the strip");
  draw().get("strip-space-shop-site").fire("on_mouse_up", "left");
  assert.deepEqual(ran(), [["space.move", { id: "shop-api", index: 2 }]]);
});

test("a project dragged over a strip shows the drop line, and a release there moves it as over the row", async () => {
  const drag = async (over) => {
    const { draw, settle } = await show();
    reset();
    draw().get("project-shop").fire("on_mouse_down", "left");
    draw().get(over).fire("on_mouse_move");
    assert.ok(draw().get("project-drop-line"), over);
    draw().get(over).fire("on_mouse_up", "left");
    await settle();
    return ran();
  };
  const moved = await drag("strip-space-blog");
  assert.ok(moved.length && moved.every(([n]) => n === "space.move"));
  assert.deepEqual(moved, await drag("space-blog"));
});

test("the strip left of a session's row does what the row does", async () => {
  const { draw } = await show();
  const strip = draw().get("strip-ag-t2");
  assert.ok(strip, "the open space's session");
  assert.equal(strip.arg("w"), 15);
  reset();
  strip.click();
  const clicked = ran();
  reset();
  draw().get("ag-t2").click();
  assert.deepEqual(clicked, ran());
  reset();
  assert.ok(strip.fire("on_mouse_down", "right").stopped);
  assert.equal(ran()[0][1].mod, "menu-tasks");
});

test("a tab with no agent under a project's space: its strip does what its row does", async () => {
  const given = world();
  given.agents = given.agents.filter((a) => a.address !== "t2");
  given.terminals.find((k) => k.address === "t2").labels = { "herdr.tab": "tab-t2" }; // a chat of the tab, with no pane there
  const view = await open({ window: given, projects: PROJECTS, more: { options: { calm_look: true } } });
  view.lists.spaces.coreName = "mac-a";
  const strip = view.draw().get("strip-tab-tab-t2-t2");
  reset();
  strip.click();
  const clicked = ran();
  reset();
  view.draw().get("tab-tab-t2").click();
  assert.deepEqual(clicked, ran());
  reset();
  strip.fire("on_mouse_down", "right");
  assert.equal(ran()[0][1].mod, "menu-tasks");
});

test("a worktree in a project stands one step further in, after its strip", async () => {
  // shop-api's folder is a worktree of shop-site's repository
  const exec = async (cmd, args, { cwd } = {}) => {
    if (cmd !== "git" || !["/f/shop-site", "/f/shop-api"].includes(cwd)) return null;
    return { code: 0, stdout: args.includes("--git-common-dir") ? "/f/shop-site/.git\n" : cwd + "\n", stderr: "" };
  };
  const view = await open({ window: world(), projects: PROJECTS, more: { options: { calm_look: true }, exec } });
  view.lists.spaces.coreName = "mac-a";
  view.lists.spaces.checkNew(view.cx);
  await view.settle();
  const root = view.draw();
  const row = root.all().find((el) => el.kids.some((k) => k.arg?.("id") === "strip-space-shop-api"));
  const [strip, placed] = row.kids;
  assert.equal(strip.arg("w"), 15);
  assert.equal(placed.kids[0].arg("w"), 14, "the worktree's own step");
  assert.ok(placed.get("space-shop-api"));
});

test("a closed space's dim row: its strip opens Repair, takes a project's drag", async () => {
  const projects = structuredClone(PROJECTS);
  projects.projects.shop.members.push("gone");
  projects.projects.atlas = { title: "Atlas", lead: "atlas-web", members: ["atlas-docs"] };
  projects.names = { gone: "old-notes" };
  const { draw, settle } = await show({ projects, ids: ["shop-site", "shop-api", "atlas-web", "atlas-docs"] });
  const id = "strip-gone-shop-mac-a/gone";
  reset();
  draw().get(id).click();
  assert.deepEqual(ran().map(([n]) => n), ["openOverlay"]);
  reset();
  draw().get("project-atlas").fire("on_mouse_down", "left");
  draw().get(id).fire("on_mouse_move");
  assert.ok(draw().get("project-drop-line"));
  draw().get(id).fire("on_mouse_up", "left");
  await settle();
  assert.ok(ran().length && ran().every(([n]) => n === "space.move"));
});

test("the switch off: no wrapper, line or strip", async () => {
  const { root } = await show({ options: {} });
  const ids = list(root).all().map((el) => String(el.arg("id") ?? ""));
  assert.deepEqual(ids.filter((id) => /^(project-(body|line|solo|run)|strip-|loose-gap)/.test(id)), []);
});

test("the rail: a soft line beside each run of one project's numbers, none for a number of no project", async () => {
  const projects = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", color: "teal", lead: "a1", members: ["a2", "a3"] } } };
  const given = { ids: ["a1", "a2", "notes", "a3"], active: "a1", projects, settings: { flat_projects: true, project_scope: true }, width: 60, more: { layout: { id: "sidebar", size: { px: 60 } } } };
  const { root } = await show(given);
  const lines = list(root).all().filter((el) => String(el.arg("id") ?? "").startsWith("project-line-"));
  assert.deepEqual(lines.map((el) => [el.arg("id"), el.arg("left"), el.arg("w"), el.arg("top"), el.arg("bottom"), el.arg("bg")]), [
    ["project-line-a1", 4, 2, 4, 4, "#31c3b573"],
    ["project-line-a3", 4, 2, 4, 4, "#31c3b573"],
  ]);
  for (const id of ["a1", "a2", "notes", "a3"]) assert.equal(root.get(`space-${id}`).arg("border_l"), undefined);
});
