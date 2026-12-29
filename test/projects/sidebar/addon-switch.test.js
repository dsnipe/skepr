import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open, CONF } from "./fake/window.js";

// The Projects add-on's switch (SB-50): Settings > General keeps the off ids in shared "addons.off" (lib/addons.js). While
// "projects" is in it, the sidebar draws plain spaces: what it draws without a projects.json, and a "+" that makes a space at once.
const fixture = (path) => JSON.parse(readFileSync(new URL("../fixtures/" + path + ".json", import.meta.url), "utf8"));
const lead = () => {
  const given = fixture("sidebar/header-tab-lead-blocked");
  given.window.spaces.find((s) => s.id === "spA").active = true; // the open space lists its sessions
  return given;
};
const show = async (off, more = {}) => {
  const view = await open({ ...lead(), ...more });
  if (off) globalThis.fake.shared["addons.off"] = off;
  return { ...view, root: view.draw() };
};
const ids = (root) => root.all().map((el) => el.arg("id")).filter(Boolean);
const found = (root, prefix) => ids(root).filter((id) => String(id).startsWith(prefix));
const leadButtons = (root) => found(root, "project-lead-shop").length; // the heading's "Lead" button

test("on: the project is a group with its header and the Lead button, and the + opens New space and New project", async () => {
  for (const off of [null, [], ["voice", "herdr-projects"]]) {
    const { root } = await show(off);
    assert.ok(root.get("project-shop"), String(off));
    assert.equal(leadButtons(root), 1, String(off));
    assert.equal(root.get("space-new").arg("tooltip"), "New space or project", String(off));
  }
});
test("off: plain spaces, exactly as without a projects.json, and the + makes a space at once", async () => {
  const none = await show(null, { projects: "" });
  const plain = { ids: ids(none.root), text: none.root.text() };
  const { root } = await show(["projects"]);
  assert.deepEqual(ids(root), plain.ids);
  assert.equal(root.text(), plain.text);
  assert.equal(found(root, "project-").length, 0);
  assert.equal(root.get("space-new").arg("tooltip"), "New space");
  root.get("space-new").click();
  assert.equal(globalThis.fake.ran.at(-1)[0], "tabs-tasks.newspace-on");
  assert.doesNotMatch(root.text(), /Lead/); // its session's row says no such role
});
test("off: the two-list view (combined off) has no header and no Lead button either", async () => {
  const more = { settings: { combined: false } };
  assert.equal(leadButtons((await show(null, more)).root), 1);
  const { root } = await show(["projects"], more);
  assert.equal(found(root, "project-").length, 0);
});
test("off: a pinned session of a project's space has no project tag and its space no mark", async () => {
  const pins = { ...fixture("sidebar-pins-view/shop"), stored: { pins: '["t2"]' } };
  const on = await open(pins);
  assert.ok(on.draw().get("pin-tag-t2"));
  globalThis.fake.shared["addons.off"] = ["projects"];
  const root = on.draw();
  assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0);
});
test("a flip shows at the next draw, both ways, without reading projects.json again", async () => {
  const view = await show(["projects"]);
  const reads = globalThis.fake.read.filter((p) => p === CONF).length;
  globalThis.fake.shared["addons.off"] = [];
  assert.ok(view.draw().get("project-shop"));
  globalThis.fake.shared["addons.off"] = ["projects"];
  assert.equal(view.draw().get("project-shop"), undefined);
  assert.equal(globalThis.fake.read.filter((p) => p === CONF).length, reads);
});
