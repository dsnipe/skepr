import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";
import { stepSpace } from "../../../mods/tabs-tasks/space-order.js";

// Next and previous space go by the list as the Projects sidebar draws it, not by Herdr's order (contract section 8).
const HERDR = ["notes", "shop-site", "scratch", "shop-api"];
const DRAWN = ["shop-site", "shop-api", "notes", "scratch"];

test("the next and the previous space in the drawn order, around the ends", () => {
  assert.equal(stepSpace(DRAWN, HERDR, "shop-api", 1), "notes");
  assert.equal(stepSpace(DRAWN, HERDR, "notes", -1), "shop-api");
  assert.equal(stepSpace(DRAWN, HERDR, "scratch", 1), "shop-site");
  assert.equal(stepSpace(DRAWN, HERDR, "shop-site", -1), "scratch");
});

test("a space closed since is skipped, one opened since comes at the end", () => {
  assert.equal(stepSpace(DRAWN, ["notes", "shop-site", "scratch"], "shop-site", 1), "notes");
  assert.equal(stepSpace(DRAWN, [...HERDR, "new"], "scratch", 1), "new");
  assert.equal(stepSpace(DRAWN, [...HERDR, "new"], "new", 1), "shop-site");
});

test("nothing told, or nothing to step from: null, so Herdr's own order is used", () => {
  for (const bad of [undefined, null, "x", [], {}]) assert.equal(stepSpace(bad, HERDR, "notes", 1), null);
  assert.equal(stepSpace(DRAWN, HERDR, undefined, 1), null);
  assert.equal(stepSpace(DRAWN, ["notes"], "notes", 1), null, "one space");
});

test("the sidebar tells the order it draws, and tells it again when the list changes", async () => {
  const world = {
    spaces: HERDR.map((id) => ({ id, machine: null, tabs: [] })), agents: [], panes: [], terminals: [], slots: {},
  };
  const projects = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", members: ["shop-site", "shop-api"] } } };
  const view = await open({ window: world, projects });
  view.lists.spaces.coreName = "mac-a";
  view.lists.spaces.checkNew(view.cx);
  assert.deepEqual(globalThis.fake.shared["sidebar.order"], DRAWN);
  globalThis.fake.spaces.reverse();
  view.lists.spaces.orderAt = 0;
  view.lists.spaces.checkNew(view.cx);
  assert.deepEqual(globalThis.fake.shared["sidebar.order"], ["shop-site", "shop-api", "scratch", "notes"]); // a project's spaces keep the file's order
});
