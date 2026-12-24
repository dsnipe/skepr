import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open, CONF, INBOX, SETTINGS } from "./fake/window.js";

// The real views (views/lists.js, views/spaces.js) drawn on stand-ins for herdr and gpui: what the header row is made of, what a
// click runs, which rows are there. The look itself (pixels, colours, spacing) can only be seen in the window.
const fixture = (name) => JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-" + name + ".json", import.meta.url), "utf8"));
const show = async (name, more = {}) => {
  const view = await open({ ...fixture(name), ...more });
  const root = view.draw();
  return { ...view, root, header: root.get("project-shop") };
};
const stars = (root) => root.text().split("⭐").length - 1;
const ids = (root) => root.all().map((el) => el.arg("id")).filter((id) => /^(project-shop|project-tools|space-sp|ag-|tab-)/.test(id ?? ""));
// The lead's unread news (SF-160): the tooltip of its star, "" with none.
const newsTip = (header) => header.all().find((el) => el.arg("id") === "project-star-shop")?.arg("tooltip") ?? "";
const waitsOf = (header) => header.all().find((el) => el.arg("id") === "project-waits-shop")?.text() ?? "";
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");

test("a tab lead: the header has the title, the star and the working mark, the lead's row is not under its space", async () => {
  const { root, header } = await show("tab-lead-working");
  assert.match(header.text(), /^Shop ⭐/);
  assert.deepEqual(header.icons(), ["chevron-down", "spinner"]);
  assert.equal(stars(root), 1);
  assert.deepEqual(ids(root), ["project-shop", "space-spA", "ag-t1", "space-spB", "ag-t5", "space-spC"]);
});
test("a click on the header focuses the lead's pane and folds nothing", async () => {
  const { header, store } = await show("tab-lead-working");
  header.click();
  assert.deepEqual(ran(), [["pane.focus", { pane: "pA2" }]]);
  assert.equal(store.get("projects.folded"), undefined);
});
test("the chevron folds, is remembered, and does not open the lead", async () => {
  const view = await show("tab-lead-blocked");
  const event = view.root.get("project-fold-shop").click();
  assert.equal(event.stopped, true);
  assert.equal(view.store.get("projects.folded"), '["shop"]');
  assert.deepEqual(ran(), []);
  const root = view.draw();
  assert.deepEqual(ids(root), ["project-shop"]);
  const header = root.get("project-shop");
  assert.equal(header.icons()[0], "chevron-right");
  assert.match(header.text(), /^Shop ⭐ ! 3 2$/); // star, waiting mark, 3 spaces inside, 2 wait on you
  assert.equal(newsTip(header), "3 news waiting for the lead");
  assert.equal(waitsOf(header), "2");
  root.get("project-fold-shop").click();
  assert.equal(view.store.get("projects.folded"), "[]");
});
test("a lead that waits gives the header the waiting highlight, open or folded", async () => {
  for (const stored of [{}, { "projects.folded": '["shop"]' }]) {
    const { header } = await show("tab-lead-blocked", { stored });
    assert.equal(header.arg("text_color"), "#ff0000");
    assert.equal(header.arg("border_color"), "#ff000099");
  }
  const { header } = await show("tab-lead-idle");
  assert.notEqual(header.arg("text_color"), "#ff0000");
});
test("a folded header keeps the highlight of a member that waits and shows the lead's own state", async () => {
  const { header } = await show("tab-lead-working", { stored: { "projects.folded": '["shop"]' } });
  assert.equal(header.arg("text_color"), "#ff0000"); // t5 in spB is blocked
  assert.ok(header.icons().includes("spinner"));
});
test("the lead's unread news is in the star's tooltip, never a number on the row; none, no tooltip", async () => {
  const { header } = await show("tab-lead-blocked");
  assert.equal(newsTip(header), "3 news waiting for the lead");
  assert.equal(waitsOf(header), "2"); // the two agents stuck asking, not the news
  for (const inbox of [{}, { shop: "{" }, { shop: "" }, { shop: new Error("no") }, { shop: '{"next":1,"digests":[]}' }])
    assert.equal(newsTip((await show("tab-lead-working", { inbox })).header), "");
});
const digest = (id, ago) => ({ id, ts: new Date(Date.now() - ago).toISOString().replace(/\.\d+Z$/, "Z"), text: "x" });
const inboxOf = (...digests) => ({ shop: JSON.stringify({ next: 9, digests }) });
const stale = (header) => header.all().find((el) => el.arg("id") === "project-stale-shop")?.arg("tooltip");
test("a warning mark only once the lead has not read its oldest news for over 24 hours", async () => {
  const hour = 3600000;
  assert.equal(stale((await show("tab-lead-working", { inbox: inboxOf(digest(1, 23 * hour), digest(2, hour)) })).header), undefined);
  assert.equal(stale((await show("tab-lead-working", { inbox: {} })).header), undefined);
  // the oldest of them counts, wherever it is in the file
  const { header } = await show("tab-lead-working", { inbox: inboxOf(digest(2, hour), digest(1, 25 * hour)) });
  assert.equal(stale(header), "2 news waiting for the lead for over 24 h. Write anything to the lead.");
});
test("the inbox is read with projects.json, for tab leads only, and a new count is drawn", async () => {
  const view = await show("two-projects");
  assert.deepEqual(globalThis.fake.read.filter((p) => p.startsWith(INBOX)), [INBOX + "shop.json"]);
  assert.equal(newsTip(view.header), "1 news waiting for the lead");
  globalThis.fake.files[INBOX + "shop.json"] = null;
  await view.reread();
  assert.equal(newsTip(view.draw().get("project-shop")), "");
  assert.equal(globalThis.fake.read.filter((p) => p === CONF).length, 2);
});
test("a click on the number opens Tasks on the project's Waits on you: nothing folds, the lead does not open", async () => {
  const view = await show("tab-lead-blocked");
  const badge = view.header.get("project-waits-shop");
  const event = badge.click();
  assert.equal(event.stopped, true);
  assert.equal(badge.fire("on_mouse_down", "left").stopped, true); // no header drag starts
  assert.deepEqual(ran(), [["layout.select", { stack: "panel-body", child: "tasks" }], ["layout.select", { stack: "tasks", child: "tasks-list" }], ["layout.show", { id: "panel" }]]);
  const { shared } = globalThis.fake;
  assert.equal(shared["tasks.scope"], "p:shop");
  assert.equal(shared["tasks.view"], "list");
  assert.equal(shared["tasks.scopereq"].waits, "p:shop");
  assert.equal(view.store.get("projects.folded"), undefined);
});
test("nothing waits: no number on the row", async () => {
  const { header } = await show("tab-lead-idle");
  assert.equal(header.get("project-waits-shop"), undefined);
});
test("the setting shows the lead's row again: dimmed, without a star", async () => {
  const { root } = await show("tab-lead-working", { settings: { show_lead_tab_in_space: true } });
  const row = root.get("ag-t2");
  assert.ok(row);
  assert.equal(row.arg("opacity"), 0.55);
  assert.doesNotMatch(row.text(), /⭐/);
  assert.equal(stars(root), 1);
  assert.equal(root.get("ag-t1").arg("opacity"), undefined);
});
test("the settings are sidebar.json: read with projects.json, re-read, and never mod.json", async () => {
  const view = await show("tab-lead-working");
  assert.equal(view.root.get("ag-t2"), undefined); // no file: the defaults
  const files = globalThis.fake.files;
  const drawn = async (text) => {
    files[SETTINGS] = text;
    await view.reread();
    return Boolean(view.draw().get("ag-t2"));
  };
  assert.equal(await drawn('{"show_lead_tab_in_space": true}'), true);
  for (const bad of [null, "", "{", "[]", '{"show_lead_tab_in_space": "yes"}', new Error("no")]) {
    assert.equal(await drawn('{"show_lead_tab_in_space": true}'), true);
    assert.equal(await drawn(bad), false, String(bad)); // a missing, broken or wrong file: the defaults
  }
  assert.equal(globalThis.fake.read.filter((p) => p.endsWith("mod.json")).length, 0);
  assert.equal(globalThis.fake.read.filter((p) => p === SETTINGS).length, globalThis.fake.read.filter((p) => p === CONF).length);
});
test("a broken sidebar.json is told once in the console, not every five seconds, and does not stop the rest", async (t) => {
  const warned = [];
  t.mock.method(console, "warn", (line) => warned.push(line));
  const view = await show("tab-lead-blocked", { settings: '{"combined": 1}' });
  await view.reread();
  await view.reread();
  assert.deepEqual(warned, ["projects-sidebar: sidebar.json: combined must be true or false"]);
  assert.equal(newsTip(view.draw().get("project-shop")), "3 news waiting for the lead");
  globalThis.fake.files[SETTINGS] = "{";
  await view.reread();
  assert.equal(warned.length, 2);
  globalThis.fake.files[SETTINGS] = null;
  await view.reread();
  assert.equal(warned.length, 2);
});
test("a new setting redraws once; nothing new draws nothing", async () => {
  const view = await show("tab-lead-working");
  let drawn = 0;
  const count = { ...view.cx, notify: () => (drawn += 1), spawn: (fn) => void fn(count) };
  const read = async () => {
    view.lists.spaces.readLeads(count);
    await view.settle();
  };
  await read();
  assert.equal(drawn, 0);
  globalThis.fake.files[SETTINGS] = '{"combined": false}';
  await read();
  await read();
  assert.equal(drawn, 1);
});
test("an unreadable state draws no mark", async () => {
  const { header } = await show("tab-lead-state-unknown");
  assert.deepEqual(header.icons(), ["chevron-down"]);
  assert.doesNotMatch(header.text(), /!|Needs/);
});
test("a detached lead: the header selects its space and tab, its row is hidden", async () => {
  const { root, header } = await show("tab-lead-detached-chat");
  assert.equal(root.get("tab-tA2"), undefined);
  assert.ok(root.get("tab-tA1")); // the Assistant's row stays
  header.click();
  assert.deepEqual(ran(), [["space.select", { id: "spA" }], ["tab.select", { id: "tA2" }]]);
  assert.equal(header.arg("bg"), "selected"); // its tab is shown: the header is the lit row
});
test("a lead tab without an AI session: the star and the tab to open, nothing hidden", async () => {
  const { root, header } = await show("tab-lead-no-session");
  assert.equal(stars(root), 1);
  assert.match(header.text(), /⭐/);
  assert.ok(root.get("ag-t1"));
  header.click();
  assert.deepEqual(ran(), [["space.select", { id: "spA" }], ["tab.select", { id: "tA2" }]]);
});
test("a lead tab that is not there: no star, no state, the header folds, the other rows stay", async () => {
  const view = await show("tab-lead-not-found");
  assert.equal(stars(view.root), 0);
  assert.ok(view.root.get("ag-t2"));
  assert.equal(view.root.get("project-fold-shop"), undefined);
  view.header.click();
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("a bare-space lead: the header opens the Assistant; the space row and the Assistant row stay as they were", async () => {
  const { root, header } = await show("space-lead");
  assert.match(header.text(), /^Shop ⭐ 1$/); // one agent stuck asking in a member
  assert.deepEqual(header.icons(), ["chevron-down", "spinner"]);
  assert.ok(root.get("ag-t1") && root.get("ag-t2"));
  assert.match(root.get("space-spA").text(), /⭐/);
  header.click();
  assert.deepEqual(ran(), [["pane.focus", { pane: "pA1" }]]);
});
test("a project without a lead keeps its header: no star, no state, a click folds; what waits still counts", async () => {
  const view = await show("leadless");
  assert.equal(view.header.text(), "Shop 1");
  assert.deepEqual(view.header.icons(), ["chevron-down"]);
  assert.ok(view.root.get("ag-t2"));
  view.header.click();
  assert.deepEqual(ran(), []);
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("a one-space project has no header and its rows are the ones of today", async () => {
  const { root } = await show("one-space-project");
  assert.equal(root.get("project-shop"), undefined);
  assert.match(root.get("ag-t2").text(), /⭐/);
});
test("the header carries the lead in the next-agent order, where its row would have been", async () => {
  await show("tab-lead-working");
  assert.deepEqual(globalThis.fake.order, ["t2", "t1", "t5"]);
  await show("tab-lead-working", { stored: { "projects.folded": '["shop"]' } });
  assert.deepEqual(globalThis.fake.order, ["t2"]);
  await show("tab-lead-working", { settings: { show_lead_tab_in_space: true } });
  assert.deepEqual(globalThis.fake.order, ["t1", "t2", "t5"]);
});
test("a pinned lead stays in the Pinned group and is not listed twice", async () => {
  const { root } = await show("tab-lead-working", { stored: { pins: '["t2"]' } });
  assert.equal(root.all().filter((el) => el.arg("id") === "ag-t2").length, 1);
  assert.deepEqual(globalThis.fake.order, ["t2", "t1", "t5"]);
});
test("a closed lead space counts the sessions it still lists, not the lead's", async () => {
  const { root } = await show("tab-lead-working", { stored: { "spaces.closed": '["spA"]' } });
  assert.match(root.get("space-spA").text(), /1$/);
  assert.equal(stars(root), 1); // on the header, not on the closed space
});
test("a renamed tab brings the row back within one read and takes the star away", async () => {
  const view = await show("tab-lead-working");
  globalThis.fake.spaces[1].tabs[1].name = "Other";
  const root = view.draw();
  assert.ok(root.get("ag-t2"));
  assert.equal(stars(root), 0);
});
test("the narrow rail and an unusable projects.json hide nothing and draw no header", async () => {
  const rail = await show("tab-lead-working", { width: 60 });
  assert.equal(rail.header, undefined);
  for (const projects of ["", "{", '{"version":2}']) {
    const { root } = await show("tab-lead-working", { projects });
    assert.equal(root.get("project-shop"), undefined);
    assert.ok(root.get("ag-t2"));
    assert.equal(stars(root), 0);
  }
});
test("the plain list (combined off): the header is the lead's, the space's avatar carries no second star", async () => {
  const { root, header } = await show("tab-lead-working", { settings: { combined: false } });
  assert.match(header.text(), /^Shop ⭐/);
  assert.equal(stars(root), 1);
  header.click();
  assert.deepEqual(ran(), [["pane.focus", { pane: "pA2" }]]);
});
test("an explicitly focused lead lights the header, not its space", async () => {
  const { root, header } = await show("tab-lead-idle");
  assert.equal(header.arg("bg"), "selected");
  assert.notEqual(root.get("space-spA").arg("bg"), "selected");
});
test("only one row is lit: a focused lead that is pinned, or listed below in the plain view, leaves the header unlit", async () => {
  for (const more of [{ stored: { pins: '["t2"]' } }, { settings: { combined: false } }]) {
    const { header } = await show("tab-lead-idle", more);
    assert.equal(header.arg("bg"), undefined);
  }
});
test("a badge read that fails in any way never stops the next read", async () => {
  const view = await show("tab-lead-blocked");
  const files = globalThis.fake.files;
  globalThis.fake.noHome = true;
  await view.reread();
  assert.equal(newsTip(view.draw().get("project-shop")), "");
  globalThis.fake.noHome = false;
  await view.reread();
  assert.equal(newsTip(view.draw().get("project-shop")), "3 news waiting for the lead");
  globalThis.fake.files = { ...files, [CONF]: null };
  await view.reread();
  assert.equal(view.draw().get("project-shop"), undefined);
});

// A terminal behind a chat is parked, so Herdr never sees the person look at it: the chat notes the turn it showed
// (shared "chat.seen"), and its row and the lead's header read done only past that turn.
const parkedDone = (turn, seen) => {
  const f = fixture("tab-lead-detached-chat");
  for (const k of f.window.terminals) if (k.address !== "t3") Object.assign(k, { status: "done", turn });
  return open({ ...f, more: { shared: { "coordinator.slots": f.window.slots, "space.colors": {}, "chat.seen": seen } } });
};
const dot = (el) => el.all().some((x) => x.arg("bg") === "done");
test("a done agent behind a chat that nobody read has its dot, on its row and on the lead's header", async () => {
  const root = (await parkedDone(4, {})).draw();
  assert.ok(dot(root.get("tab-tA1")));
  assert.ok(dot(root.get("project-shop")));
});
test("read in its chat: the dot goes, on the row and on the header", async () => {
  const root = (await parkedDone(4, { t1: 4, t2: 4 })).draw();
  assert.ok(!dot(root.get("tab-tA1")));
  assert.ok(!dot(root.get("project-shop")));
});
test("a newer reply than the one read brings the dot back", async () => {
  const root = (await parkedDone(5, { t1: 4, t2: 4 })).draw();
  assert.ok(dot(root.get("tab-tA1")));
  assert.ok(dot(root.get("project-shop")));
});
test("read on another device (the label herdr.chat.read): the dot goes too", async () => {
  const f = fixture("tab-lead-detached-chat");
  for (const k of f.window.terminals) if (k.address !== "t3") Object.assign(k, { status: "done", turn: 4, labels: { ...k.labels, "herdr.chat.read": "4" } });
  const root = (await open(f)).draw();
  assert.ok(!dot(root.get("tab-tA1")));
  assert.ok(!dot(root.get("project-shop")));
});
