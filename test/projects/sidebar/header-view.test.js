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
// The "Lead" button, and the line of its tooltip for a lead that has had none of the project's news for over a day, "" with none.
const button = (header) => header.get("project-lead-shop");
const STALE = "The lead hasn't had the project's news for over a day.\nWrite anything to it and it gets them.";
const staleTip = (header) => (button(header)?.arg("tooltip").includes(STALE) ? STALE : "");
const FOLDED = { "projects.folded": '["shop"]' };
const active = (name, space) => { const given = fixture(name); given.window.spaces.find((s) => s.id === space).active = true; return { window: given.window }; };
test("a tab lead: the heading has the title and the Lead button, and stands for the lead: no row of its own under its open space", async () => {
  const { root, header } = await show("tab-lead-working", active("tab-lead-working", "spA"));
  assert.match(header.text(), /^Shop/);
  assert.equal(button(header).text(), "working Lead", "the button says what the lead does");
  assert.equal(stars(root), 0, "no star in words: the button has its icon");
  assert.deepEqual(ids(root), ["project-shop", "space-spA", "ag-t1", "space-spB", "space-spC"]);
  const folded = await show("tab-lead-working", { stored: FOLDED });
  assert.equal(button(folded.header).text(), "working Lead", "folded too");
});
const waitsOf = (header) => header.all().find((el) => el.arg("id") === "project-waits-shop")?.text() ?? "";
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");

const digest = (id, ago) => ({ id, ts: new Date(Date.now() - ago).toISOString().replace(/\.\d+Z$/, "Z"), text: "x" });
const inboxOf = (...digests) => ({ shop: JSON.stringify({ next: 9, digests }) });
const HOUR = 3600000;
const warned = (header) => Boolean(header.get("project-stale-shop"));
test("news that waits is not said on the button: no count, no line in the tooltip", async () => {
  const { header } = await show("tab-lead-working", { inbox: inboxOf(digest(1, 23 * HOUR), digest(2, HOUR)) });
  assert.equal(button(header).text(), "working Lead");
  assert.doesNotMatch(button(header).arg("tooltip"), /news|\d/);
  assert.equal(warned(header), false);
});
test("a warning mark only once the lead has had none of its oldest news for over 24 hours; gone once it is handed over", async () => {
  for (const inbox of [{}, { shop: "{" }, { shop: "" }, { shop: new Error("no") }, { shop: '{"next":1,"digests":[]}' }])
    assert.equal(warned((await show("tab-lead-working", { inbox })).header), false);
  // the oldest of them counts, wherever it is in the file
  const view = await show("tab-lead-working", { inbox: inboxOf(digest(2, HOUR), digest(1, 25 * HOUR)) });
  assert.equal(warned(view.header), true);
  assert.equal(staleTip(view.header), STALE);
  assert.doesNotMatch(button(view.header).text(), /new/);
  globalThis.fake.files[INBOX + "shop.json"] = '{"next":9,"digests":[]}';
  await view.reread();
  const header = view.draw().get("project-shop");
  assert.deepEqual([warned(header), staleTip(header)], [false, ""]);
});
test("the inbox is read with projects.json, for tab leads only, and a change in it is drawn", async () => {
  const view = await show("two-projects", { inbox: inboxOf(digest(1, 25 * HOUR)) });
  assert.deepEqual(globalThis.fake.read.filter((p) => p.startsWith(INBOX)), [INBOX + "shop.json"]);
  assert.equal(staleTip(view.header), STALE);
  globalThis.fake.files[INBOX + "shop.json"] = null;
  await view.reread();
  assert.equal(staleTip(view.draw().get("project-shop")), "");
  assert.equal(globalThis.fake.read.filter((p) => p === CONF).length, 2);
});
test("a click on the number opens Tasks on the project's Waits on you: nothing folds, the lead does not open", async () => {
  const view = await show("tab-lead-blocked", { stored: FOLDED });
  const badge = view.header.get("project-waits-shop");
  const event = badge.click();
  assert.equal(event.stopped, true);
  assert.equal(badge.fire("on_mouse_down", "left").stopped, true); // no header drag starts
  assert.deepEqual(ran(), [["layout.select", { stack: "panel-body", child: "tasks" }], ["layout.select", { stack: "tasks", child: "tasks-list" }], ["layout.show", { id: "panel" }]]);
  const { shared } = globalThis.fake;
  assert.equal(shared["tasks.scope"], "p:shop");
  assert.equal(shared["tasks.view"], "list");
  assert.equal(shared["tasks.scopereq"].waits, "p:shop");
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("nothing waits: no number on the row", async () => {
  const { header } = await show("tab-lead-idle");
  assert.equal(header.get("project-waits-shop"), undefined);
});
test("the settings are sidebar.json: read with projects.json, re-read, and never mod.json", async () => {
  const view = await show("tab-lead-working");
  assert.equal(view.root.get("scope-strip"), undefined); // no file: the defaults
  const files = globalThis.fake.files;
  const drawn = async (text) => {
    files[SETTINGS] = text;
    await view.reread();
    return Boolean(view.draw().get("scope-strip"));
  };
  for (const bad of [null, "", "{", "[]", '{"project_scope": "yes"}', new Error("no")]) {
    assert.equal(await drawn('{"project_scope": true}'), true);
    assert.equal(await drawn(bad), false, String(bad)); // a missing, broken or wrong file: the defaults
  }
  assert.equal(globalThis.fake.read.filter((p) => p.endsWith("mod.json")).length, 0);
  assert.equal(globalThis.fake.read.filter((p) => p === SETTINGS).length, globalThis.fake.read.filter((p) => p === CONF).length);
});
test("Settings' switch for the strip (shared projects.strip) and the file: the one changed last counts, at once and after a restart", async () => {
  const view = await show("tab-lead-working");
  const files = globalThis.fake.files, on = () => Boolean(view.draw().get("scope-strip"));
  const flip = (value) => { globalThis.fake.shared["projects.strip"] = value; };
  flip(true);
  assert.equal(on(), true); // the switch alone, no file, without a read
  await view.reread();
  assert.equal(on(), true);
  files[SETTINGS] = '{"project_scope": true}';
  await view.reread();
  flip(false);
  await view.reread();
  assert.equal(on(), false); // off by the switch while the file still says on
  for (const text of ["{", '{"project_scope": true}']) {
    files[SETTINGS] = text;
    await view.reread();
    assert.equal(on(), false, text); // a broken file changes nothing the switch said, nor does its repair
  }
  files[SETTINGS] = '{"project_scope": false}';
  await view.reread();
  files[SETTINGS] = '{"project_scope": true}';
  await view.reread();
  assert.equal(on(), true); // the file was changed since: it counts
  assert.equal(files[SETTINGS], '{"project_scope": true}'); // and is never written
});
test("a broken sidebar.json is told once in the console, not every five seconds, and does not stop the rest", async (t) => {
  const warned = [];
  t.mock.method(console, "warn", (line) => warned.push(line));
  const view = await show("tab-lead-blocked", { settings: '{"combined": 1}' });
  await view.reread();
  await view.reread();
  assert.deepEqual(warned, ["projects-sidebar: sidebar.json: combined must be true or false"]);
  assert.equal(button(view.draw().get("project-shop")).text(), "question Lead");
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
test("a state Herdr's lists don't have is said from the session's own record", async () => {
  const { header } = await show("tab-lead-state-unknown", { stored: FOLDED });
  assert.equal(header.get("project-lead-state-shop").text(), "error");
});
test("a detached lead: the button selects its space and tab, and it has no row among the space's", async () => {
  const { root, header } = await show("tab-lead-detached-chat", active("tab-lead-detached-chat", "spA"));
  assert.ok(root.get("tab-tA1") && !root.get("tab-tA2"));
  button(header).click();
  assert.deepEqual(ran(), [["space.select", { id: "spA" }], ["tab.select", { id: "tA2" }]]);
  assert.equal(header.arg("bg"), "selected"); // its tab is shown
});
test("a lead tab without an AI session: the button opens the tab", async () => {
  const { header } = await show("tab-lead-no-session");
  button(header).click();
  assert.deepEqual(ran(), [["space.select", { id: "spA" }], ["tab.select", { id: "tA2" }]]);
});
test("a lead tab that is not there: no button, no state, the header folds, the other rows stay", async () => {
  const view = await show("tab-lead-not-found", active("tab-lead-not-found", "spA"));
  assert.equal(stars(view.root), 0);
  assert.ok(view.root.get("ag-t2"));
  assert.equal(button(view.header), undefined);
  view.header.click();
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("a bare-space lead: the button opens the Assistant", async () => {
  const { root, header } = await show("space-lead", active("space-lead", "spA"));
  assert.ok(root.get("ag-t1") && root.get("ag-t2"));
  assert.equal(button(header).text(), "Lead");
  button(header).click();
  assert.deepEqual(ran(), [["pane.focus", { pane: "pA1" }]]);
});
test("a one-space project has its header with the lead's button; the lead has no row of its own", async () => {
  const { root } = await show("one-space-project", active("one-space-project", "spA"));
  assert.ok(root.get("project-shop"));
  assert.ok(button(root.get("project-shop")));
  assert.equal(root.get("ag-t2"), undefined);
});
test("the next-agent keys reach the lead at the heading that stands for it, open or folded", async () => {
  await show("tab-lead-working");
  assert.deepEqual(globalThis.fake.order, ["t2", "t1", "t5"]);
  await show("tab-lead-working", { stored: { "projects.folded": '["shop"]' } });
  assert.deepEqual(globalThis.fake.order, ["t2"]);
});
test("a pinned lead stays in the Pinned group and is not listed twice", async () => {
  const { root } = await show("tab-lead-working", { stored: { pins: '["t2"]' } });
  assert.equal(root.all().filter((el) => el.arg("id") === "ag-t2").length, 1);
  assert.deepEqual(globalThis.fake.order, ["t2", "t1", "t5"]);
});
test("a renamed tab takes the button away at the next draw", async () => {
  const view = await show("tab-lead-working");
  assert.ok(button(view.header));
  globalThis.fake.spaces[1].tabs[1].name = "Other";
  assert.equal(button(view.draw().get("project-shop")), undefined);
});
test("the narrow rail and an unusable projects.json hide nothing and draw no header", async () => {
  const rail = await show("tab-lead-working", { width: 60 });
  assert.equal(rail.header, undefined);
  for (const projects of ["", "{", '{"version":2}']) {
    const { root } = await show("tab-lead-working", { ...active("tab-lead-working", "spA"), projects });
    assert.equal(root.get("project-shop"), undefined);
    assert.ok(root.get("ag-t2"));
    assert.equal(stars(root), 0);
  }
});
test("the plain list (combined off): the header has the lead's button, the space's avatar no star", async () => {
  const { root, header } = await show("tab-lead-working", { settings: { combined: false } });
  assert.equal(stars(root), 0);
  button(header).click();
  assert.deepEqual(ran(), [["pane.focus", { pane: "pA2" }]]);
});
test("a lead that isn't the open tab leaves the header unlit, pinned or in the plain view", async () => {
  for (const more of [{ stored: { pins: '["t2"]' } }, { settings: { combined: false } }]) {
    const { header } = await show("tab-lead-idle", more);
    assert.equal(header.arg("bg"), undefined);
  }
});
test("a read of projects.json or the inbox that fails never stops the next one", async () => {
  const view = await show("tab-lead-blocked");
  const files = globalThis.fake.files;
  globalThis.fake.noHome = true;
  await view.reread();
  assert.equal(staleTip(view.draw().get("project-shop")), "");
  globalThis.fake.noHome = false;
  await view.reread();
  assert.equal(staleTip(view.draw().get("project-shop")), STALE);
  globalThis.fake.files = { ...files, [CONF]: null };
  await view.reread();
  assert.equal(view.draw().get("project-shop"), undefined);
});

// A terminal behind a chat is parked, so Herdr never sees the person look at it: the chat notes the turn it showed
// (shared "chat.seen"), and its row and the lead's header read done only past that turn.
const parkedDone = (turn, seen) => {
  const f = fixture("tab-lead-detached-chat");
  for (const k of f.window.terminals) if (k.address !== "t3") Object.assign(k, { status: "done", turn });
  f.window.spaces.find((s) => s.id === "spA").active = true;
  return open({ ...f, more: { shared: { "coordinator.slots": f.window.slots, "space.colors": {}, "chat.seen": seen } } });
};
const said = (root) => [root.get("state-t1")?.text(), root.get("project-lead-state-shop")?.kids[0].arg("bg")]; // the row's word, the button's dot
const READY = ["ready", "#3dd68c"], READ = [undefined, undefined];
test("a done agent behind a chat that nobody read says so, on its row and on the lead's button", async () => {
  const root = (await parkedDone(4, {})).draw();
  assert.deepEqual(said(root), READY);
});
test("read in its chat: the word goes, on the row and on the button", async () => {
  const root = (await parkedDone(4, { t1: 4, t2: 4 })).draw();
  assert.deepEqual(said(root), READ);
});
test("a newer reply than the one read brings the word back", async () => {
  const root = (await parkedDone(5, { t1: 4, t2: 4 })).draw();
  assert.deepEqual(said(root), READY);
});
test("read on another device (the label herdr.chat.read): the word goes too", async () => {
  const f = fixture("tab-lead-detached-chat");
  f.window.spaces.find((s) => s.id === "spA").active = true;
  for (const k of f.window.terminals) if (k.address !== "t3") Object.assign(k, { status: "done", turn: 4, labels: { ...k.labels, "herdr.chat.read": "4" } });
  const root = (await open(f)).draw();
  assert.deepEqual(said(root), READ);
});
