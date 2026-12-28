import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open } from "./fake/window.js";

// The real views (views/lists.js, views/spaces.js) on stand-ins: a project's header dragged like a space (SB-40..SB-43). The look itself
// (pixels, the line's colour, the pointer) can only be seen in the window (L-37.1).
const base = JSON.parse(readFileSync(new URL("../fixtures/sidebar-pins-view/shop.json", import.meta.url), "utf8"));
const TOOLS = { title: "Tools", lead: "spE", members: ["spF"] };
const show = async ({ order = ["spA", "spB", "spC", "spE", "spF"], projects = {}, remote = [], ...more } = {}) => {
  const byId = Object.fromEntries(base.window.spaces.map((s) => [s.id, s]));
  const spaces = order.map((id) => byId[id] ?? { id, machine: null, tabs: [] }).map((s) => ({ ...s, machine: s.id.includes("/") ? s.id.split("/")[0] : remote.includes(s.id) ? "vm-b" : null }));
  const file = { ...base.projects, projects: { shop: base.projects.projects.shop, ...projects } };
  const view = await open({ ...base, projects: file, window: { ...base.window, spaces }, ...more });
  return { ...view, root: view.draw() };
};
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");
const ids = (root) => root.all().map((el) => el.arg("id")).filter((id) => /^(project-shop|project-tools|project-drop|space-sp)/.test(id ?? ""));
const press = (el) => el.fire("on_mouse_down", "left");
const move = (el) => el.fire("on_mouse_move");
const release = async (el) => {
  el.fire("on_mouse_up", "left");
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); // the steps run one after the other
};

test("the header dragged below another project: the drop line below it, the group moves as one on release, the lead is not opened", async () => {
  const view = await show({ projects: { tools: TOOLS } });
  const header = view.root.get("project-shop");
  press(header);
  move(view.root.get("space-spE"));
  const root = view.draw();
  assert.deepEqual(ids(root), ["project-shop", "space-spA", "space-spB", "space-spC", "project-drop-1", "project-tools", "space-spE", "space-spF", "project-drop-line"]);
  const wrap = root.get("project-drop-1");
  assert.ok(wrap, "a wrapper at the layout item of tools");
  assert.deepEqual(wrap.get("project-drop-line").calls.filter(([n]) => n === "bottom" || n === "top").map(([n]) => n), ["bottom"]);
  assert.deepEqual(ran(), []); // nothing runs while the pointer is down
  await release(root.get("space-spE"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 1 }], ["space.move", { id: "spF", index: 2 }]]);
  view.draw().get("project-shop").click(); // the click that follows a drag is not a click
  assert.deepEqual(ran().map(([n]) => n), ["space.move", "space.move"]);
});
test("above another project the line is on top and the project goes before it", async () => {
  const view = await show({ order: ["spE", "spA", "spB", "spC", "spF"], projects: { tools: TOOLS } });
  press(view.root.get("project-shop"));
  move(view.root.get("space-spE"));
  const wrap = view.draw().get("project-drop-0");
  assert.deepEqual(wrap.get("project-drop-line").calls.filter(([n]) => n === "bottom" || n === "top").map(([n]) => n), ["top"]);
  await release(wrap.get("space-spE"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 4 }]]);
});
test("over another project's member row: before or after that whole project, never inside it", async () => {
  const view = await show({ projects: { tools: TOOLS } });
  press(view.root.get("project-shop"));
  move(view.root.get("space-spF"));
  const root = view.draw();
  assert.ok(root.get("project-drop-1").get("project-tools"), "the line wraps the whole other project");
  await release(root.get("space-spF"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 1 }], ["space.move", { id: "spF", index: 2 }]]);
});
test("another project's header is a drop target too, upward", async () => {
  const view = await show({ order: ["spE", "spF", "spA", "spB", "spC"], projects: { tools: TOOLS } });
  press(view.root.get("project-shop"));
  move(view.root.get("project-tools"));
  await release(view.draw().get("project-tools"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 5 }], ["space.move", { id: "spF", index: 5 }]]);
});
test("a drop on the project's own rows is no move, no line, and not a click", async () => {
  const view = await show();
  press(view.root.get("project-shop"));
  move(view.root.get("space-spB"));
  const root = view.draw();
  assert.equal(root.get("project-drop-line"), undefined);
  await release(root.get("space-spB"));
  view.draw().get("project-shop").click();
  assert.deepEqual(ran(), []);
});
test("a press that does not leave the header is a click: it folds", async () => {
  const view = await show();
  const header = view.root.get("project-shop");
  press(header);
  move(header);
  await release(header);
  header.click();
  assert.deepEqual(ran(), []);
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("a drag released over nothing is cancelled, and the next click works", async () => {
  const view = await show();
  press(view.root.get("project-shop"));
  move(view.root.get("space-spE"));
  view.draw().get("spaces-list").fire("on_mouse_up", "left");
  assert.deepEqual(ran(), []);
  assert.equal(view.draw().get("project-drop-line"), undefined);
  const header = view.draw().get("project-shop");
  press(header);
  await release(header);
  header.click();
  assert.deepEqual(ran(), []);
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("a folded project drags like an open one", async () => {
  const view = await show({ stored: { "projects.folded": '["shop"]' }, projects: { tools: TOOLS } });
  press(view.root.get("project-shop"));
  move(view.root.get("space-spE"));
  await release(view.draw().get("space-spE"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 1 }], ["space.move", { id: "spF", index: 2 }]]);
});
test("a space of another machine is no target: no line, no move", async () => {
  const view = await show({ remote: ["spE"] });
  press(view.root.get("project-shop"));
  move(view.root.get("space-spE"));
  const root = view.draw();
  assert.equal(root.get("project-drop-line"), undefined);
  await release(root.get("space-spE"));
  assert.deepEqual(ran(), []);
});
test("a space of no project dragged onto a project goes to the top of its own; a member row dropped among its rows reorders them", async () => {
  const view = await show();
  press(view.root.get("space-spF"));
  move(view.root.get("space-spA"));
  assert.ok(view.draw().get("space-spA").all().length > 0);
  await release(view.draw().get("space-spA"));
  assert.deepEqual(ran(), [["space.move", { id: "spF", index: 4 }]]);
  globalThis.fake.ran.length = 0;
  press(view.draw().get("space-spC"));
  move(view.draw().get("space-spB"));
  await release(view.draw().get("space-spB"));
  assert.deepEqual(ran(), [["space.move", { id: "spC", index: 2 }]]);
});
test("nothing is written but space.move: no hp, no file", async () => {
  const view = await show();
  press(view.root.get("project-shop"));
  move(view.root.get("space-spE"));
  await release(view.draw().get("space-spE"));
  assert.ok(ran().every(([n]) => n === "space.move"));
  assert.deepEqual(globalThis.fake.written ?? [], []);
});
test("a drag left over from a release outside the window is ended by the next press on a button, not run as a move", async () => {
  const view = await show({ order: ["spE", "spF", "spA", "spB", "spC"], projects: { tools: TOOLS } });
  press(view.root.get("project-shop"));
  move(view.root.get("project-tools")); // released outside the window: no release arrives
  view.draw().get("project-tools").arg("on_hover")(true, view.cx); // the arrow is drawn on the hovered header
  press(view.draw().get("project-fold-tools"));
  await release(view.draw().get("project-fold-tools"));
  assert.deepEqual(ran(), []);
  assert.equal(view.draw().get("project-drop-line"), undefined);
});
test("a project on two machines: each header moves its own machine's part", async () => {
  const projects = { shop: { ...base.projects.projects.shop, members: ["spB", "spC", "vm-b/sp1", "vm-b/sp2"] } };
  const order = ["spA", "spB", "spC", "spE", "vm-b/sp1", "vm-b/sp2", "vm-b/spX"];
  projects.tools = { title: "Tools", members: ["spE", "vm-b/spX"] };
  const view = await show({ order, projects });
  const headers = view.root.all().filter((el) => el.arg("id") === "project-shop");
  assert.equal(headers.length, 2);
  press(headers[0]);
  move(view.root.get("space-spE"));
  await release(view.draw().get("space-spE"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 1 }]]);
  globalThis.fake.ran.length = 0;
  press(headers[1]);
  move(view.draw().get("space-vm-b/spX"));
  assert.ok(view.draw().get("project-drop-line"));
  await release(view.draw().get("space-vm-b/spX"));
  assert.deepEqual(ran(), [["space.move", { id: "vm-b/spX", index: 5 }]]);
});
test("a drag released over a chevron or a menu button still ends, and the next click works", async () => {
  const view = await show({ order: ["spE", "spF", "spA", "spB", "spC"], projects: { tools: TOOLS } });
  press(view.root.get("project-shop"));
  move(view.root.get("project-tools"));
  view.draw().get("project-tools").arg("on_hover")(true, view.cx); // the arrow and the "…" are drawn on the hovered header
  await release(view.draw().get("project-fold-tools"));
  assert.deepEqual(ran(), [["space.move", { id: "spE", index: 5 }], ["space.move", { id: "spF", index: 5 }]]);
  globalThis.fake.ran.length = 0;
  press(view.draw().get("project-shop"));
  move(view.draw().get("space-spE"));
  await release(view.draw().get("project-more-tools"));
  assert.equal(view.draw().get("project-drop-line"), undefined);
  assert.equal(view.draw().get("project-shop").arg("opacity"), undefined);
  const header = view.draw().get("project-shop");
  press(header);
  await release(header);
  header.click();
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
