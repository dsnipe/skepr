import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open } from "./fake/window.js";
import { leadPlacesOf } from "../../../mods/projects-sidebar/lead-places.js";
import { ownIcons } from "../../../mods/projects-sidebar/lead-icons.js";

const { leadPaneName } = await import("../../../mods/projects-sidebar/lead-tab.js"); // needs the stand-ins
// Who leads which space, as the left panel tells the tab bar (SF-223, contract section 24), and the Lead button that goes to
// the lead's pinned tab of the space on screen.
const KEY = "projects-sidebar.lead-places";
const fixture = (name) => JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-" + name + ".json", import.meta.url), "utf8"));
const LOCAL = [{ name: null, layout: "ready" }];
const show = async (name, { more = {}, change = () => {}, ...rest } = {}) => {
  const given = fixture(name);
  change(given);
  const view = await open({ ...given, ...rest, more: { machines: LOCAL, ...more } });
  const root = view.draw();
  view.lists.spaces.checkNew(view.cx);
  return { ...view, root, told: globalThis.fake.shared[KEY] };
};
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");

test("a tab lead: its space, tab and session, and every space of the project", async () => {
  const { told } = await show("tab-lead-working");
  const { dark, light, ...lead } = told.leads.shop;
  assert.deepEqual(lead, { title: "Shop", address: "t2", space: "spA", tab: "tA2", assistant: false });
  assert.match(dark + light, /^(#[0-9a-f]{6}){2}$/i);
  assert.deepEqual(told.spaces, { spA: "shop", spB: "shop", spC: "shop" });
});

test("an Assistant that leads, one that hasn't started, and a project without a lead", async () => {
  const space = (await show("space-lead")).told;
  assert.equal(space.leads.shop.assistant, true);
  assert.equal(space.leads.shop.address, "t1");
  const waiting = (await show("space-lead-slot-only", { more: { terminals: [{ address: "t9", labels: {} }] } })).told.leads.shop; // no terminal at all would mean: not read yet
  assert.deepEqual([waiting.address, waiting.assistant, typeof waiting.tab], [null, true, "string"]);
  const { titles, ...leadless } = (await show("leadless")).told;
  assert.deepEqual(leadless, { machine: "mac-a", leads: {}, spaces: {} });
  assert.ok(Object.values(titles).includes("Shop"), "a project nobody leads still names its spaces");
  assert.deepEqual((await show("tab-lead-not-found")).told.leads, {}, "no tab of the lead's name");
});

test("a project of one open space: only the lead's own space has a lead", async () => {
  const one = (change) => show("tab-lead-working", { change: (g) => { g.projects.projects.shop.members = []; change?.(g); } });
  assert.deepEqual((await one()).told.spaces, { spA: "shop" });
  assert.deepEqual((await one((g) => { g.projects.projects.shop = { title: "Shop", lead: "gone", members: ["spB"] }; })).told, { machine: "mac-a", leads: {}, spaces: {}, titles: { spB: "Shop" } });
});

test("told once, and again only when something of it changed; the lead gone, the space out of the project", async () => {
  const view = await show("tab-lead-working");
  const first = globalThis.fake.shared[KEY];
  const again = () => { view.draw(); view.lists.spaces.checkNew(view.cx); return globalThis.fake.shared[KEY]; };
  assert.equal(again(), first);
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = JSON.stringify({ version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "tab:spA#Coordinator", members: ["spB"] } } });
  await view.reread();
  assert.deepEqual(again().spaces, { spA: "shop", spB: "shop" });
});

test("nothing is told before the file, the lists and this computer's spaces are read: the tabs of a running window stay", async () => {
  for (const more of [{ machines: [{ name: null, layout: "loading" }] }, { terminals: [] }]) assert.equal((await show("tab-lead-working", { more })).told, undefined);
  const view = await show("tab-lead-working");
  const before = globalThis.fake.shared[KEY];
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = new Error("busy");
  await view.reread();
  view.draw();
  view.lists.spaces.checkNew(view.cx);
  assert.equal(globalThis.fake.shared[KEY], before, "unreadable is not empty");
});

test("the Projects add-on off: nobody leads", async () => {
  const view = await show("tab-lead-working");
  globalThis.fake.shared["addons.off"] = ["projects"];
  view.draw();
  view.lists.spaces.checkNew(view.cx);
  assert.deepEqual(globalThis.fake.shared[KEY], { machine: "mac-a", leads: {}, spaces: {} });
});

test("a lead on a machine that isn't connected is away, not gone", () => {
  const text = JSON.stringify({ version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "tab:vm-b/sp1#Lead", members: ["sp2", "sp3"] } } });
  const of = (ready) => leadPlacesOf({ text, machine: "mac-a", window: { rows: [["mac-a/sp2", "a", "/a"], ["mac-a/sp3", "b", "/b"]], complete: true, machines: { "vm-b": ready } },
    spaces: ["sp2", "sp3"].map((id) => ["mac-a/" + id, { id, tabs: [] }]), boundTo: () => false, data: {} });
  assert.deepEqual([of(false).leads.shop.away, of(false).leads.shop.address, of(false).spaces], [true, null, { sp2: "shop", sp3: "shop" }]);
  assert.deepEqual(of(true), { machine: "mac-a", leads: {}, spaces: {}, titles: { sp2: "Shop", sp3: "Shop" } }, "connected, and its space isn't there: closed");
});

test("a worktree space goes by its repo's main space, for its project name too", () => {
  const text = JSON.stringify({ version: 1, machine: "mac-a", projects: { shop: { title: "Shop", members: ["sp1", "spT"] }, docs: { title: "Docs", members: ["sp2"] } } });
  const of = (worktrees) => leadPlacesOf({ text, machine: "mac-a", window: { rows: ["sp1", "spW", "sp2", "spT"].map((id) => ["mac-a/" + id, id, "/" + id]), complete: true, machines: {} },
    spaces: ["sp1", "spW", "sp2", "spT"].map((id) => ["mac-a/" + id, { id, tabs: [] }]), boundTo: () => false, data: {}, worktrees }).titles;
  assert.deepEqual(of(), { sp1: "Shop", sp2: "Docs", spT: "Shop" });
  assert.deepEqual(of([["spW", "sp1"]]), { sp1: "Shop", spW: "Shop", sp2: "Docs", spT: "Shop" });
  assert.deepEqual(of([["spT", "spX"]]), { sp1: "Shop", sp2: "Docs" }, "its main space is in no project");
});

test("the Lead button: here when the space on screen is the project's, else where the lead lives", async () => {
  const press = async (active, view = true) => {
    const { root, view: _v, ...v } = await show("tab-lead-working", { change: (g) => {
      g.window.spaces.find((s) => s.id === active).active = true;
      if (view) { g.window.spaces.find((s) => s.id === "spB").tabs.push({ id: "tB9", name: "Lead · Shop" }); g.window.panes.push({ pane: "pB9", tab: "tB9", mod: "chat", name: leadPaneName("shop", "mac-a") }); }
    } });
    globalThis.fake.ran.length = 0;
    v.draw().get("project-lead-shop").click();
    return ran();
  };
  assert.deepEqual(await press("spB"), [["tab.select", { id: "tB9" }], ["pane.focus", { pane: "pB9" }]]);
  assert.deepEqual(await press("spA"), [["pane.focus", { pane: "pA2" }]], "at home it is the real tab");
  assert.deepEqual(await press("spB", false), [["pane.focus", { pane: "pA2" }]], "its tab isn't made yet");
});

test("an icon the project chose is told from the default", () => {
  const text = JSON.stringify({ version: 1, machine: "m", projects: { a: { lead: "s1", icon: "🛒" }, b: { lead: "s2" }, c: { icon: "🔧" }, d: 5 } });
  assert.deepEqual(ownIcons(text, "m"), { spaces: { "m/s1": true }, projects: { a: true, c: true } });
  assert.deepEqual(ownIcons("{", "m"), { spaces: {}, projects: {} });
});
