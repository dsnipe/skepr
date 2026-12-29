import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deliver, open, overlay } from "./fake/window.js";
import { leadOffered, offerItems } from "../../../mods/projects-sidebar/project-pick.js";

// "Add a lead" in a project's heading (docs/projects/09b-spec-install-prompts-ui.md SB-82), the real views on stand-ins.
const NO_OFFER = "projects.no-lead-offer";
const named = { spA: "shop-site", spB: "shop-api", spC: "notes" };
const fixture = (change = () => {}) => {
  const given = JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-leadless.json", import.meta.url), "utf8"));
  for (const s of given.window.spaces) s.name = named[s.id];
  change(given.projects.projects, given.window);
  return given;
};
const show = async (change, rest = {}) => {
  const view = await open({ ...fixture(change), ...rest });
  const offer = () => view.draw().get("project-offer-shop");
  const overlays = () => globalThis.fake.ran.filter(([n]) => n === "openOverlay").map(([, spec]) => spec);
  const menu = async () => { offer().click(); return overlay(overlays().at(-1)); };
  return { ...view, offer, overlays, menu };
};

test("T-SB-119 the heading offers a lead to a project of two spaces without one, quietly", async () => {
  const view = await show();
  assert.equal(view.offer().text(), "Add a lead");
  assert.equal(view.offer().arg("text_color"), "dim");
  assert.match(view.offer().arg("tooltip"), /One voice for the whole project/);
  assert.equal(view.offer().fire("on_mouse_down", "left").stopped, true, "no header drag starts on it");
  for (const [why, change] of [["one space", (p) => { p.shop.members = ["spA"]; }], ["a lead", (p) => { p.shop.lead = "spA"; p.shop.members = ["spB"]; }],
    ["a lead whose space isn't in the window", (p) => { p.shop.lead = "sp" + "f".repeat(32); }], ["the other space is closed", (p, w) => { w.spaces = w.spaces.filter((s) => s.id !== "spB"); p.shop.members = ["spA"]; }]])
    assert.equal((await show(change)).offer(), undefined, why);
});
test("T-SB-119 its menu: each Assistant, a session of your own, Not now", async () => {
  const view = await show();
  const menu = await view.menu();
  assert.equal(view.store.get("projects.folded"), undefined, "a click on it folds nothing");
  assert.equal(menu.draw().text(), "shop-api's Assistant shop-site's Assistant A session of your own… Not now");
  menu.draw().get("menu-space:spA").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "lead", changed: false, project: "Shop", args: { kind: "space", space: "shop-site" } }, "the card asks");
  (await view.menu()).draw().get("menu-pick").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" });
});
test("T-SB-120 Not now takes the offer away, also after a restart, and the menu keeps its way", async () => {
  const view = await show();
  (await view.menu()).draw().get("menu-later").click();
  assert.equal(deliver("menu"), true);
  await view.settle();
  assert.equal(view.offer(), undefined);
  assert.equal(view.store.get(NO_OFFER), '["shop"]');
  const next = await show(undefined, { stored: Object.fromEntries(view.store) }); // the window starts again with what it kept
  assert.equal(next.offer(), undefined);
  next.draw().get("project-shop").fire("on_mouse_down", "right");
  assert.match((await overlay(next.overlays().at(-1))).draw().text(), /^Choose a lead…/);
  const other = await show((p) => { p.other = { title: "Project B", members: ["spC", "spB"] }; p.shop.members = ["spA"]; }, { stored: { [NO_OFFER]: '["shop"]' } });
  assert.ok(other.draw().get("project-offer-other"), "another project keeps its own offer");
});
test("T-SB-120 junk in what was kept is no answer", async () => {
  for (const bad of ["{", "5", '[1,null]']) assert.ok((await show(undefined, { stored: { [NO_OFFER]: bad } })).offer(), bad);
});
test("T-SB-119 the pure half: another machine's spaces, closed ones, many, and a name that can't be taken", () => {
  const { projects } = fixture();
  const spaces = Object.entries(named).map(([id, name]) => ({ id, name, tabs: [] }));
  const given = (members, more = {}) => ({ project: "shop", machine: "mac-a", spaces, projectsText: JSON.stringify({ ...projects, projects: { shop: { title: "Shop", members } } }), ...more });
  assert.equal(leadOffered(given(["spA", "vm-demo/sp1"])), true, "one here, one there");
  assert.equal(leadOffered(given(["vm-demo/sp1", "vm-demo/sp2"])), false, "nobody here can lead");
  assert.equal(leadOffered(given(["spA", "spB"], { gone: 1 })), false);
  for (const junk of [undefined, null, {}, given(["spA", "spB"], { projectsText: "{" })]) assert.equal(leadOffered(junk), false);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: "s" + i, name: "space-" + i, tabs: [] }));
  const items = offerItems({ ...given(many.map((s) => s.id)), spaces: many });
  assert.equal(items.length, 9);
  assert.equal(items[6].label, "Another Assistant or a session…");
  const twice = offerItems({ ...given(["spA", "spB"]), spaces: [...spaces, { id: "x", name: "shop-api" }] });
  assert.deepEqual(twice.map((it) => it.disabled), [undefined, "another space has this name", undefined, undefined, undefined]);
});
