import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONF, deliver, open, overlay } from "./fake/window.js";
import { menuHeight, menuItems, newItems } from "../../../mods/projects-sidebar/project-menu.js";

// The project menu (docs/projects/sidebar-contract.md section 11) in the real views on stand-ins for herdr and gpui: what opens it, what each
// entry runs, what is shown before anything is written. Whether Herdr's window really does it is L-27.1.
const fixture = (name) => JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-" + name + ".json", import.meta.url), "utf8"));
const HP = "/home/p/.config/herdr-app/mods/projects-sidebar/bin/hp";
const BOX = "projects-sidebar.menu";
const ok = (o) => ({ code: 0, stderr: "", stdout: JSON.stringify({ schema: 1, id: "shop", plan: [], diff: [], changed: true, written: true, notes: [], ...o }) });
// hp's card (lib/hp/words.py): a question, its rows, the button.
const said = (title, button, rows = [], more = {}) => ({ title, button, rows, note: "You can undo this.", toast: "Its tabs stay.", ...more });
const UNDO_CARD = said("Undo the rename of Store?", "Undo", [["Back", 'the name "Shop".']], { note: null, toast: "It is as it was before." });
const PLAN = ok({ plan: ["Plan: undo the last change (rename Shop Store)"], diff: ["-  Store", "+  Shop"], written: false, card: UNDO_CARD });
const DONE = ok({ plan: ["Plan: undo the last change (rename Shop Store)"], diff: ["-  Store", "+  Shop"], card: UNDO_CARD });

// What hp says the next undo takes back, unless a test says otherwise (`hp project undo --next`): the sidebar asks it on its own.
const NEXT = "project undo --next --json";
const nextSaid = (next = { shop: "rename" }, deleted = null, changes = {}) => ({ code: 0, stderr: "", stdout: JSON.stringify({ schema: 1, next, changes, deleted }) });
// The sidebar with a scripted `hp`: answers[<words>] is a result, a list of results, or an Error.
async function sidebar(name, answers = {}, more = {}) {
  const calls = [];
  const exec = async (command, args, options) => {
    if (command !== "env") return { code: 1, stdout: "", stderr: "not a git repository" };
    assert.deepEqual(args.slice(0, 3), ["-u", "HC_TERMINAL_ID", HP]);
    const words = args.slice(3);
    if (words.join(" ") === NEXT) {
      const said = answers[NEXT] ?? nextSaid();
      return Array.isArray(said) ? (said.length > 1 ? said.shift() : said[0]) : said;
    }
    calls.push({ words, options });
    let answer = answers[words.join(" ")];
    if (Array.isArray(answer)) answer = answer.length > 1 ? answer.shift() : answer[0];
    if (answer === undefined) throw new Error("not scripted: " + words.join(" "));
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer() : answer;
  };
  const input = fixture(name);
  const view = await open({ ...input, ...more, more: { exec, ...more.more } });
  const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");
  const overlays = () => ran().filter(([n]) => n === "openOverlay").map(([, spec]) => spec);
  const raw = () => ran().filter(([n]) => n === "notify").map(([, n]) => n);
  // the command of a toast's Undo ends in a token of its own: "#" here; undoButton() presses it
  const toasts = () => raw().map((n) => (n.action ? { ...n, action: { ...n.action, name: n.action.name.replace(/-[a-z0-9]+$/, "-#") } } : n));
  const undoButton = () => deliver(raw().findLast((n) => n.action).action.name.slice("projects-sidebar.".length));
  const draw = () => view.draw().get("project-shop");
  return { ...view, calls, words: () => calls.map((c) => c.words.join(" ")), ran, overlays, toasts, undoButton, header: draw };
}
// Right click on the header, as Herdr would: the menu's overlay, opened.
async function menuOf(view) {
  const header = view.header();
  header.calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right")[2]({}, { stop_propagation() {} });
  const spec = view.overlays().at(-1);
  return { spec, ...(await overlay(spec)) };
}
// One entry chosen and, like Herdr, the command it ran delivered to the sidebar that stays.
// A request as a popup leaves it (the settings page's switch, a swatch, Take out), delivered to the sidebar that stays.
async function ask(view, job) {
  globalThis.fake.shared[BOX] = [{ ...job, at: Date.now() }];
  assert.equal(deliver("menu"), true);
  await view.settle();
  return view;
}
const pausing = (view, title = "Shop") => ask(view, { action: "pause", project: title });
// The project settings page, as the menu's entry opens it, with the file read.
async function settingsOf(view, project = "shop", title = "Shop") {
  const page = await overlay({ props: { view: "project-settings", project, title, machine: "mac-a" } });
  await page.settle();
  return page;
}
async function choose(view, id) {
  const menu = await menuOf(view);
  menu.draw().get("menu-" + id).click();
  return after(view);
}
async function after(view) {
  for (const [n] of view.ran().filter(([name]) => name.startsWith("projects-sidebar.")).slice(view.delivered ?? 0)) {
    view.delivered = (view.delivered ?? 0) + 1;
    assert.equal(deliver(n.slice("projects-sidebar.".length)), true);
    await view.settle();
  }
  return view;
}

test("a right click on the header opens the menu at the pointer, as a popup of this mod as tall as its entries", async () => {
  const view = await sidebar("tab-lead-working");
  const { spec, draw } = await menuOf(view);
  assert.deepEqual(spec, { mod: "projects-sidebar", kind: "popup", width: 210, height: 214, props: { view: "project-menu", project: "shop", title: "Shop", open: { pane: "pA2" }, machine: "mac-a", lead: { label: "Make lead…", disabled: null }, stale: false } });
  assert.equal(draw().text(), "Open the lead Alt+0 Add a space… Show status Rename Project settings… Delete project…");
  assert.deepEqual(draw().icons(), ["lead-cells-14", "folder-plus", "list-checks", "square-pen", "settings", "trash-2"]);
  assert.deepEqual(view.ran().map(([n]) => n), ["openOverlay"]); // nothing else ran: no click, no fold
});
test("the … button is there while the pointer is on the header and opens the same menu; the header's click is not run", async () => {
  const view = await sidebar("tab-lead-working");
  assert.equal(view.header().get("project-more-shop"), undefined);
  let drawn = 0;
  const cx = { notify: () => (drawn += 1), stop_propagation() {} };
  view.header().arg("on_hover")(true, cx);
  assert.equal(drawn, 1);
  const more = view.header().get("project-more-shop");
  assert.equal(more.text(), "…");
  assert.equal(more.click().stopped, true);
  assert.equal(view.overlays().length, 1);
  assert.equal(view.overlays()[0].props.view, "project-menu");
  assert.deepEqual(view.ran().map(([n]) => n), ["openOverlay"]);
  for (const press of ["on_mouse_down", "on_mouse_up"]) {
    let stopped = false;
    more.calls.find((c) => c[0] === press && c[1] === "left")[2]({}, { stop_propagation: () => (stopped = true) });
    assert.equal(stopped, true, press);
  }
  view.header().arg("on_hover")(false, cx);
  assert.equal(view.header().get("project-more-shop"), undefined);
});
test("leaving one header after entering the next keeps the next one's button", async () => {
  const view = await sidebar("two-projects");
  const cx = { notify() {} };
  const head = (id) => view.draw().get("project-" + id);
  head("shop").arg("on_hover")(true, cx);
  head("tools").arg("on_hover")(true, cx);
  head("shop").arg("on_hover")(false, cx);
  assert.ok(head("tools").get("project-more-tools"));
  assert.equal(head("shop").get("project-more-shop"), undefined);
});
test("Open the lead runs what the header's Lead button runs; a project without a lead offers Choose a lead… instead", async () => {
  let view = await choose(await sidebar("tab-lead-working"), "open");
  assert.deepEqual(view.ran().slice(1), [["closeOverlay", "o1"], ["pane.focus", { pane: "pA2" }]]);
  view = await choose(await sidebar("tab-lead-detached-chat"), "open");
  assert.deepEqual(view.ran().slice(2), [["space.select", { id: "spA" }], ["tab.select", { id: "tA2" }]]);
  view = await sidebar("leadless");
  const menu = await menuOf(view);
  assert.equal(menu.draw().get("menu-open"), undefined);
  assert.equal(menu.draw().text(), "Choose a lead… Add a space… Show status Rename Project settings… Delete project…");
  assert.equal(menu.spec.height, 214);
  menu.draw().get("menu-lead").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" });
});
test("Show status opens a card that runs hp status and shows what it printed", async () => {
  const view = await choose(await sidebar("tab-lead-working", { "status -- Shop": { code: 0, stdout: "Project shop \"Shop\" (active)\n  shop-site  ready 1\n", stderr: "" } }), "status");
  const spec = view.overlays().at(-1);
  assert.deepEqual([spec.mod, spec.kind, spec.props], ["projects-sidebar", "dialog", { view: "project-status", title: "Shop" }]);
  assert.deepEqual(view.words(), []); // the card asks, not the menu
  const card = await overlay(spec);
  assert.deepEqual(view.words(), ["status -- Shop"]);
  await card.settle();
  assert.match(card.draw().text(), /^Status of Shop Project shop "Shop" \(active\)   shop-site  ready 1/);
  card.draw().get("card-close").click();
  assert.deepEqual(view.ran().at(-1), ["closeOverlay", "o1"]);
});
test("the status card says it is reading, and says so when hp fails or does not answer", async () => {
  const view = await sidebar("tab-lead-working", { "status -- Shop": [new Error("timed out"), { code: 2, stdout: "", stderr: "hp: no project 'Shop'\n" }] });
  for (const words of [/No answer from hp: timed out/, /no project 'Shop'/]) {
    const pending = overlay({ props: { view: "project-status", title: "Shop" } });
    const card = await pending;
    assert.match(card.draw().text(), /Reading…/);
    await card.settle();
    assert.match(card.draw().text(), words);
  }
  assert.ok(view);
});
test("News to the lead off: one hp project pause by the project's name, a toast with Undo, no card", async () => {
  const view = await pausing(await sidebar("tab-lead-working", { "project pause --json --yes -- Shop": ok({ plan: ["Plan: pause Shop"], change: "00000001.json t", card: { toast: "x" } }) }));
  assert.deepEqual(view.words(), ["project pause --json --yes -- Shop"]);
  assert.deepEqual(view.overlays(), []);
  assert.deepEqual(view.toasts(), [{ title: "News to Shop's lead is off", body: "Tasks keep running. The lead isn't told what happens, now or later.", level: "info", timeout: 12000, action: { name: "projects-sidebar.undo-#", label: "Undo" } }]);
  assert.deepEqual(globalThis.fake.shared[BOX], []); // the request was taken
});
test("News to the lead on again runs hp project resume", async () => {
  const view = await ask(await sidebar("tab-lead-working", { "project resume --json --yes -- Shop": ok({ plan: ["Plan: resume Shop"] }) }), { action: "resume", project: "Shop" });
  assert.deepEqual(view.words(), ["project resume --json --yes -- Shop"]);
  assert.equal(view.toasts()[0].title, "News to Shop's lead is on");
});
test("a pause that fails is a red toast with hp's one line and no Undo", async () => {
  for (const [answer, title, body] of [
    [{ code: 2, stdout: "", stderr: "hp project: no project 'Shop' (the projects: tools)\n" }, "Could not pause Shop", "no project 'Shop' (the projects: tools)"],
    [new Error("timed out after 10000 ms"), "No answer while trying to pause Shop", "timed out after 10000 ms. Look at the project before you try again"],
  ]) {
    const view = await pausing(await sidebar("tab-lead-working", { "project pause --json --yes -- Shop": answer }));
    assert.deepEqual(view.toasts(), [{ title, body, level: "error", timeout: 12000 }]);
  }
});
test("an hp that does not say the project's id gets no Undo button: a name could undo another project's change", async () => {
  const view = await pausing(await sidebar("tab-lead-working", { "project pause --json --yes -- Shop": ok({ id: undefined, plan: ["Plan: pause Shop"] }) }));
  assert.equal(view.toasts()[0].action, undefined);
});
test("an hp that does not answer what can be taken back keeps the last answer and is asked again", async () => {
  const view = await sidebar("tab-lead-working", { "project undo --next --json": [nextSaid(), { code: 1, stdout: "", stderr: "busy" }, nextSaid({ shop: "pause" })] });
  assert.equal(view.lists.spaces.undos.next.shop, "rename");
  const data = JSON.parse(globalThis.fake.files[CONF]);
  data.projects.shop.title = "Store";
  globalThis.fake.files[CONF] = JSON.stringify(data);
  view.lists.spaces.readLeads(view.cx); // the file was written: asked, and hp fails
  await view.settle();
  assert.equal(view.lists.spaces.undos.next.shop, "rename");
  view.lists.spaces.readLeads(view.cx); // nothing written since: asked again because the read failed
  await view.settle();
  assert.equal(view.lists.spaces.undos.next.shop, "pause");
});
test("the toast's Undo takes its own change back at once, by the project's id, and says so", async () => {
  const view = await sidebar("tab-lead-working", {
    [NEXT]: nextSaid({ shop: "pause" }, null, { shop: "00000001.json t" }),
    "project pause --json --yes -- Shop": ok({ plan: ["Plan: pause Shop"], change: "00000001.json t" }),
    "project undo --json --yes --id -- shop": DONE,
  });
  await pausing(view);
  view.undoButton();
  await view.settle();
  assert.deepEqual(view.words(), ["project pause --json --yes -- Shop", "project undo --json --yes --id -- shop"]);
  assert.deepEqual(view.overlays(), []); // no card
  assert.deepEqual(view.toasts().at(-1), { title: "Undone", body: "It is as it was before.", level: "info", timeout: 8000 });
  assert.equal(deliver("undo-nobody"), true); // a button whose project was not kept: nothing is taken back
  await view.settle();
  assert.equal(view.words().length, 2);
});
test("a toast's Undo after somebody else's change writes nothing: the card says what would go back", async () => {
  for (const [changes, change] of [[{ shop: "00000002.json t" }, "00000001.json t"], [{}, "00000001.json t"], [{ shop: "00000001.json t" }, undefined]]) {
    const view = await sidebar("tab-lead-working", {
      [NEXT]: nextSaid({ shop: "rename" }, null, changes),
      "project pause --json --yes -- Shop": ok({ plan: ["Plan: pause Shop"], change }),
    });
    await pausing(view);
    view.undoButton();
    await view.settle();
    assert.deepEqual(view.words(), ["project pause --json --yes -- Shop"]);
    assert.deepEqual(view.overlays().map((s) => [s.kind, s.props]), [["dialog", { view: "project-plan", action: "undo", changed: false, project: "shop" }]]);
  }
});
test("the card of an undo shows the plan; only Apply writes, and only the plan that was shown", async () => {
  const view = await sidebar("tab-lead-working", { "project undo --json --dry-run --id -- shop": PLAN, "project undo --json --yes --id -- shop": DONE });
  const card = await overlay({ props: { view: "project-plan", action: "undo", changed: false, project: "shop" } });
  assert.match(card.draw().text(), /Reading…/);
  assert.equal(card.draw().get("card-apply"), undefined);
  await card.settle();
  assert.equal(card.draw().text(), 'Undo the rename of Store? Back the name "Shop". Details Cancel Undo ⌘⏎'); // the file only under Details
  card.draw().get("card-details").click();
  assert.equal(card.draw().text(), 'Undo the rename of Store? Back the name "Shop". projects.json -  Store +  Shop A backup is kept. Details Cancel Undo ⌘⏎');
  assert.deepEqual(view.words(), ["project undo --json --dry-run --id -- shop"]);
  card.draw().get("card-apply").click();
  assert.deepEqual(view.ran().slice(-2).map(([n]) => n), ["closeOverlay", "projects-sidebar.menu"]);
  await after(view);
  assert.deepEqual(view.words(), ["project undo --json --dry-run --id -- shop", "project undo --json --dry-run --id -- shop", "project undo --json --yes --id -- shop"]);
  assert.deepEqual(view.toasts(), [{ title: "Undone", body: "It is as it was before.", level: "info", timeout: 8000 }]);
});
test("a plan that changed while the card was open is shown again, not applied", async () => {
  const other = ok({ plan: ["Plan: undo the last change (add Shop shop-data)"], diff: ["-  sp"], written: false, card: said("Undo adding shop-data to Shop?", "Undo", [["Goes", "shop-data from Shop."]]) });
  const view = await sidebar("tab-lead-working", { "project undo --json --dry-run --id -- shop": [PLAN, other] });
  const card = await overlay({ props: { view: "project-plan", action: "undo", changed: false, project: "shop" } });
  await card.settle();
  card.draw().get("card-apply").click();
  await after(view);
  assert.ok(view.words().every((w) => w === "project undo --json --dry-run --id -- shop")); // no write
  const spec = view.overlays().at(-1);
  assert.deepEqual(spec.props, { view: "project-plan", action: "undo", changed: true, project: "shop" });
  const again = await overlay(spec);
  await again.settle();
  assert.match(again.draw().text(), /The plan changed while the card was open: look again Goes shop-data from Shop\./);
});
test("Cancel, Esc and Enter: Enter applies only once the plan is there, Esc and Cancel write nothing", async () => {
  const view = await sidebar("tab-lead-working", { "project undo --json --dry-run": PLAN });
  const key = (card, name) => card.draw().get("project-card").arg("on_key_down")({ key: name }, { stop_propagation() {}, notify() {} });
  let card = await overlay({ props: { view: "project-plan", action: "undo" } });
  key(card, "enter"); // still reading
  assert.deepEqual(globalThis.fake.shared[BOX], undefined);
  await card.settle();
  key(card, "escape");
  card.draw().get("card-close").click();
  assert.deepEqual(view.ran(), [["closeOverlay", "o1"], ["closeOverlay", "o1"]]);
  card = await overlay({ props: { view: "project-plan", action: "undo" } });
  await card.settle();
  key(card, "enter");
  key(card, "enter"); // a second Enter before the card is gone
  assert.equal(globalThis.fake.shared[BOX].length, 1);
  assert.equal(globalThis.fake.shared[BOX][0].action, "undo");
});
test("with nothing to undo the card says why and has no Apply", async () => {
  await sidebar("tab-lead-working", { "project undo --json --dry-run": { code: 2, stdout: "", stderr: "hp project: nothing to undo: there is no backup\n" } });
  const card = await overlay({ props: { view: "project-plan", action: "undo" } });
  await card.settle();
  assert.match(card.draw().text(), /nothing to undo: there is no backup Close$/);
  assert.equal(card.draw().get("card-apply"), undefined);
});
test("the menu's keys: arrows move over the entries, Enter runs the lit one, Esc closes", async () => {
  const view = await sidebar("tab-lead-working");
  const menu = await menuOf(view);
  const key = (name) => menu.draw().arg("on_key_down")({ key: name }, { stop_propagation() {}, notify() {} });
  const lit = () => menu.draw().all().filter((el) => /^menu-/.test(el.arg("id") ?? "") && el.arg("bg") === "selected").map((el) => el.arg("id"));
  assert.deepEqual(lit(), ["menu-open"]);
  key("up");
  assert.deepEqual(lit(), ["menu-delete"]);
  key("down");
  key("down");
  key("down");
  key("down");
  assert.deepEqual(lit(), ["menu-rename"]);
  key("escape");
  assert.deepEqual(view.ran().at(-1), ["closeOverlay", "o1"]);
  key("up");
  key("up");
  key("up");
  key("enter");
  assert.deepEqual(view.ran().at(-1), ["pane.focus", { pane: "pA2" }]);
});
test("requests wait in order, a stale or foreign one is dropped, and one that fails does not stop the next", async () => {
  const pause = (title) => `project pause --json --yes -- ${title}`;
  const view = await sidebar("tab-lead-working", { [pause("A")]: new Error("boom"), [pause("B")]: ok({ plan: ["Plan: pause B"] }) });
  const at = Date.now();
  globalThis.fake.shared[BOX] = [{ action: "pause", project: "Old", at: at - 60000 }, { action: "set", project: "Shop", at }, { action: "pause", project: "A", at }, { action: "pause", project: "B", at }];
  deliver("menu");
  await view.settle();
  assert.deepEqual(view.words(), [pause("A"), pause("B")]);
  assert.deepEqual(view.toasts().map((t) => t.title), ["No answer while trying to pause A", "News to B's lead is off"]);
  assert.equal(deliver("menu"), true); // an empty box runs nothing, and the sidebar still listens
  await view.settle();
  assert.equal(view.words().length, 2);
});
test("a second sidebar in the window does not run the same request twice", async () => {
  const view = await sidebar("tab-lead-working", { "project pause --json --yes -- Shop": ok({ plan: ["Plan: pause Shop"] }) });
  const first = globalThis.fake.waiting;
  const { Spaces } = await import("../../../mods/projects-sidebar/views/spaces.js");
  new Spaces().init({}, view.cx);
  await view.settle();
  const second = globalThis.fake.waiting;
  assert.notEqual(first, second);
  globalThis.fake.shared[BOX] = [{ action: "pause", project: "Shop", at: Date.now() }];
  first("menu");
  second("menu");
  await view.settle();
  assert.deepEqual(view.words(), ["project pause --json --yes -- Shop"]);
});
test("a command that cannot be done is said in the console and the sidebar keeps listening", async (t) => {
  const warned = [];
  t.mock.method(console, "warn", (line) => warned.push(line));
  const view = await sidebar("tab-lead-working", { "project pause --json --yes -- Shop": ok({ plan: ["Plan: pause Shop"] }) });
  const ran = globalThis.fake.ran;
  globalThis.fake.ran = { push: () => { throw new Error("no overlay"); }, filter: () => [] }; // openOverlay throws
  globalThis.fake.shared["projects-sidebar.undos"] = { a: { project: "shop", change: null } };
  assert.equal(deliver("undo-a"), true);
  await view.settle();
  globalThis.fake.ran = ran;
  assert.deepEqual(warned, ["projects-sidebar: the change undo failed: no overlay"]);
  globalThis.fake.shared[BOX] = [{ action: "pause", project: "Shop", at: Date.now() }];
  assert.equal(deliver("menu"), true); // it still listens
  await view.settle();
  assert.equal(view.toasts()[0].title, "News to Shop's lead is off");
});
test("a toast that cannot be shown does not stop the next request", async (t) => {
  t.mock.method(console, "warn", () => {});
  const pause = (title) => `project pause --json --yes -- ${title}`;
  const view = await sidebar("tab-lead-working", { [pause("A")]: ok({ plan: ["Plan: pause A"] }), [pause("B")]: ok({ plan: ["Plan: pause B"] }) });
  const ran = globalThis.fake.ran;
  let thrown = 0;
  globalThis.fake.ran = new Proxy(ran, { get: (list, key) => (key === "push" ? (entry) => { if (entry[0] === "notify" && !thrown) { thrown += 1; throw new Error("no toast"); } return list.push(entry); } : Reflect.get(list, key)) });
  globalThis.fake.shared[BOX] = [{ action: "pause", project: "A", at: Date.now() }, { action: "pause", project: "B", at: Date.now() }];
  const reads = () => globalThis.fake.read.filter((p) => p.endsWith("/projects.json")).length;
  let before;
  const answer = globalThis.fake.exec;
  globalThis.fake.exec = async (...args) => {
    if (args[1]?.at(-1) === "B") before = reads(); // A is done, its toast thrown
    return answer(...args);
  };
  const atFirst = reads();
  deliver("menu");
  await view.settle();
  assert.equal(thrown, 1);
  assert.equal(before, atFirst + 1); // the file was read again after A all the same
  assert.deepEqual(view.words(), [pause("A"), pause("B")]);
  assert.deepEqual(view.toasts().map((n) => n.title), ["News to B's lead is off"]);
});
test("an undo request without the plan that was shown never writes", async () => {
  const view = await sidebar("tab-lead-working", { "project undo --json --dry-run": PLAN, "project undo --json --yes": DONE });
  globalThis.fake.shared[BOX] = [{ action: "undo", project: null, at: Date.now() }];
  deliver("menu");
  await view.settle();
  assert.deepEqual(view.words(), ["project undo --json --dry-run"]);
  assert.equal(view.overlays().at(-1).props.view, "project-plan");
});
test("hp has its own limits: ten seconds for a change or a plan, longer for the status", async () => {
  const view = await pausing(await sidebar("tab-lead-working", { "project pause --json --yes -- Shop": ok({ plan: ["Plan: pause Shop"] }), "project undo --json --dry-run": PLAN, "status -- Shop": { code: 0, stdout: "x", stderr: "" } }));
  await overlay({ props: { view: "project-plan", action: "undo" } });
  await overlay({ props: { view: "project-status", title: "Shop" } });
  await view.settle();
  assert.deepEqual(view.calls.map((c) => c.options), [{ timeout: 10000 }, { timeout: 10000 }, { timeout: 60000 }]);
});
test("without an app home folder hp cannot run: a toast says so and nothing throws", async () => {
  const view = await sidebar("tab-lead-working");
  globalThis.fake.noAppHome = true;
  await pausing(view);
  assert.equal(view.toasts()[0].level, "error");
  assert.deepEqual(view.calls, []);
});
test("the narrow rail has no header and so no menu; a folded project has both", async () => {
  assert.equal((await sidebar("tab-lead-working", {}, { width: 60 })).draw().get("project-shop"), undefined);
  const view = await sidebar("tab-lead-working", {}, { stored: { "projects.folded": '["shop"]' } });
  assert.match((await menuOf(view)).draw().text(), /Project settings…/);
});
test("under herdr-app check nothing is started and no command is waited for", async () => {
  const view = await sidebar("tab-lead-working", {}, { more: { checking: true } });
  assert.equal(globalThis.fake.waiting, undefined);
  for (const props of [{ view: "project-menu", title: "Shop" }, { view: "project-status", title: "Shop" }, { view: "project-plan", action: "undo" }, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" }]) {
    const card = await overlay({ props });
    await card.settle();
    card.draw();
  }
  assert.deepEqual(view.calls, []);
});
test("the menu's code writes no file and builds no hp argument of its own", () => {
  const read = (name) => readFileSync(new URL("../../../mods/projects-sidebar/" + name, import.meta.url), "utf8");
  for (const name of ["project-menu.js", "project-pick.js", "views/project-menu.js", "views/project-dialogs.js", "views/spaces.js"]) assert.doesNotMatch(read(name), /writeTextFile/);
  assert.doesNotMatch(read("views/project-menu.js"), /--yes|--json|--dry-run|--space|--tab|--none|"project"|"pause"|"resume"/);
  assert.doesNotMatch(read("views/project-dialogs.js"), /--yes|--json|--dry-run|--space|--tab|--none|"project"|\bargv\b/); // the dialogs only name the action and its names
  assert.doesNotMatch(read("views/spaces.js"), /hpWrite|hpCall|\bexec\b/);
});

// ---- U2 and U3: Rename, New project, Add space, Remove space (docs/projects/sidebar-contract.md sections 11 and 12; SB-20..SB-24) ----------------------

const NAMES = { spA: "shop-site", spB: "shop-data", spC: "shop-ops" };
// The window with names, and two spaces that are in no project.
function named(name = "tab-lead-working") {
  const input = fixture(name);
  for (const s of input.window.spaces) s.name = NAMES[s.id] ?? s.id;
  input.window.spaces.push({ id: "spD", name: "notes", machine: null, tabs: [] }, { id: "spE", name: "scratch", machine: null, tabs: [] });
  return input.window;
}
const spec = (view, kind) => view.overlays().filter((s) => s.props?.view === kind).at(-1);
const keyOf = (dialog) => (name) => dialog.draw().arg("on_key_down")({ key: name }, { stop_propagation() {}, notify() {} });
const dialogOf = async (view, id, kind) => {
  await choose(view, id);
  const open = spec(view, kind);
  assert.ok(open, "no " + kind + " dialog was opened");
  const dialog = await overlay(open);
  await dialog.settle();
  return { open, ...dialog };
};
const typed = (dialog, text, name = "input") => {
  dialog.view.part[name].set(text);
  dialog.view.part[name].fire("change");
};

const rail = () => sidebar("tab-lead-working", { "project rename --json --yes -- Shop Store": ok({ plan: ['Plan: rename Shop to "Store"'], card: said("Rename Shop to Store?", "Rename") }) }, { width: 60 });
// The strip has no heading, so no header to press: the dialog is opened as the menu's "Rename…" there does (rail: true).
const renameDialog = async (view) => {
  const dialog = await overlay({ props: { view: "project-rename", project: "Shop" } });
  await dialog.settle();
  return dialog;
};

test("in the narrow rail Rename… opens a dialog with the title selected, and Enter renames at once, with Undo", async () => {
  const view = await rail();
  const dialog = await renameDialog(view);
  assert.match(dialog.draw().text(), /^Rename Shop/);
  assert.equal(dialog.view.part.input.value(), "Shop");
  assert.deepEqual(dialog.view.part.input.selected_range(), { start: 0, end: 4 });
  dialog.view.part.input.set(" Store ");
  dialog.view.part.input.fire("submit");
  assert.deepEqual(view.ran().at(-2), ["closeOverlay", "o1"]);
  await after(view);
  assert.deepEqual(view.words(), ["project rename --json --yes -- Shop Store"]);
  assert.equal(view.toasts().at(-1).title, "Renamed Shop to Store");
  assert.equal(view.toasts().at(-1).action.label, "Undo");
});
test("Rename… says what is wrong with the name and goes no further; Esc and Cancel write nothing", async () => {
  const view = await rail();
  const dialog = await renameDialog(view);
  const before = view.ran().length;
  for (const [text, problem] of [["Shop", "That is the name already"], ["  ", "Type a name"], ["a\nb", "Use one line of text"]]) {
    dialog.view.part.input.set(text);
    dialog.view.part.input.fire("submit");
    assert.equal(dialog.draw().get("dialog-error").text(), problem);
  }
  assert.equal(view.ran().length, before); // nothing was closed or opened
  typed(dialog, "Store");
  assert.equal(dialog.draw().get("dialog-error"), undefined);
  keyOf(dialog)("escape");
  dialog.draw().get("card-close").click();
  assert.deepEqual(view.ran().slice(before), [["closeOverlay", "o1"], ["closeOverlay", "o1"]]);
  assert.deepEqual(view.words(), []);
});
test("the dialog asks for the keyboard again after a moment, because the closing menu takes it", async () => {
  await rail();
  const timers = [];
  globalThis.fake.props = { overlay: "o1", view: "project-rename", project: "Shop" };
  const { default: Mod } = await import("../../../mods/projects-sidebar/main.js");
  const dialog = new Mod();
  dialog.init({}, { notify() {}, stop_propagation() {}, timer: { every() {}, after: (ms, fn) => timers.push([ms, fn]) }, focus_handle: () => ({ focus() {} }), spawn: (fn) => void fn({}) });
  assert.equal(dialog.part.input.focused, 1);
  assert.ok(timers.length >= 1 && timers.every(([ms]) => ms > 0));
  for (const [, fn] of timers) fn();
  assert.ok(dialog.part.input.focused >= 2);
});

test("Add a space… ticks any number of the spaces the project does not hold, on every machine, and says what moves", async () => {
  const input = fixture("tab-lead-working");
  input.projects.projects.shop = { title: "Shop", members: ["spA"] };
  input.projects.projects.tools = { title: "Tools", lead: "spE", members: ["spF"] };
  const window = twoMachines();
  window.spaces.push({ id: "spF", name: "infra", machine: null, tabs: [] });
  const view = await sidebar("tab-lead-working", {}, { window: { ...window, hc: listing("connected") }, projects: input.projects });
  const dialog = await dialogOf(view, "add", "project-add");
  assert.deepEqual(dialog.open.props, { view: "project-add", project: "shop", title: "Shop", machine: "mac-a" });
  assert.match(dialog.draw().text(), /^Add to Shop/);
  assert.equal(row(dialog, "spA"), undefined); // the project's own
  assert.equal(row(dialog, "vm-demo/sp1").text(), "billing vm-demo ~/billing");
  assert.equal(row(dialog, "spE").text(), "scratch leads Tools");
  assert.equal(row(dialog, "spF").text(), "infra moves out of Tools");
  assert.equal(create(dialog).arg("opacity"), 0.5); // nothing ticked
  create(dialog).click();
  assert.deepEqual(view.words(), []);
});
test("Add a space… writes at once, with Undo, when no lead is concerned", async () => {
  const projects = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", members: ["spA"] } } };
  const view = await sidebar("tab-lead-working", { "project add --json --dry-run -- Shop notes billing": planned(false, "Add notes and billing to Shop?", "Add"), "project add --json --yes -- Shop notes billing": wrote("Plan: add notes, billing to Shop", "Their tabs and sessions stay as they are.") }, { window: twoMachines(), projects });
  const dialog = await dialogOf(view, "add", "project-add");
  row(dialog, "vm-demo/sp1").click();
  row(dialog, "spD").click();
  assert.equal(dialog.draw().get("dialog-said-0"), undefined);
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), ["project add --json --dry-run -- Shop notes billing", "project add --json --yes -- Shop notes billing"]);
  const [toast] = view.toasts();
  assert.deepEqual([toast.title, toast.action.label], ["Added notes and billing to Shop", "Undo"]);
});
test("Add a space… into a project with a lead says so in the dialog, then the card asks", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: FREE });
  const dialog = await dialogOf(view, "add", "project-add");
  row(dialog, "spD").click();
  assert.equal(dialog.draw().get("dialog-said-0").text(), "Shop has a lead. Between spaces, its Assistant will write to the lead, and the lead hears the news of its tasks.");
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), []);
  assert.equal(view.overlays().at(-1).props.view, "project-plan"); // nothing written without it
});
test("Add a space… of another computer than the lead's says that the lead hears no news of it", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: twoMachines(), projects: FREE });
  const dialog = await dialogOf(view, "add", "project-add");
  const line = () => dialog.draw().get("dialog-said-0").text();
  row(dialog, "vm-demo/sp1").click();
  assert.equal(line(), "Shop has a lead. Between spaces, its Assistant will write to the lead, and the lead hears no news of its tasks, which are on another computer.");
  row(dialog, "spD").click();
  assert.equal(line(), "Shop has a lead. Between spaces, their Assistants will write to the lead, and the lead hears the news of their tasks on this computer.");
});
test("Add a space… that takes a lead's space goes to the card, with arrows and Space to tick and Enter to add", async () => {
  const input = fixture("tab-lead-working");
  input.projects.projects.tools = { title: "Tools", lead: "spE", members: [] };
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: input.projects });
  const dialog = await dialogOf(view, "add", "project-add");
  keyOf(dialog)("down");
  keyOf(dialog)("space");
  assert.equal(row(dialog, "spE").arg("bg"), "selected");
  assert.equal(dialog.draw().get("dialog-said-1").text(), "Tools has no other space, so it is deleted. Undo brings it back.");
  keyOf(dialog)("enter");
  await dialog.settle();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "add", changed: false, project: "Shop", args: { spaces: ["scratch"], names: ["scratch"] } });
});
test("the picker with nothing in it says why, and a broken projects.json says so", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: { ...named(), spaces: named().spaces.slice(0, 3) } });
  let dialog = await dialogOf(view, "add", "project-add");
  assert.match(dialog.draw().text(), /Every space is in this project already/);
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = "{";
  dialog = await overlay(dialog.open);
  await dialog.settle();
  assert.match(dialog.draw().text(), /projects\.json could not be read/);
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = new Error("denied");
  dialog = await overlay(dialog.open ?? spec(view, "project-add"));
  await dialog.settle();
  assert.match(dialog.draw().text(), /projects\.json could not be read/);
});
test("Add a space… that takes another project's last space, no lead anywhere: hp says it asks, so the card comes first", async () => {
  const projects = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", members: ["spA"] }, a: { title: "Project A", members: ["spE"] } } };
  const view = await sidebar("tab-lead-working", { "project add --json --dry-run -- Shop scratch": planned(true, "Move scratch to Shop?", "Move") }, { window: named(), projects });
  const dialog = await dialogOf(view, "add", "project-add");
  row(dialog, "spE").click();
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), ["project add --json --dry-run -- Shop scratch"]); // nothing written
  assert.equal(view.overlays().at(-1).props.view, "project-plan");
});

// hp's plan says whether a change asks (ask: false, no lead and no last space); then it is written at once, with Undo.
const planned = (ask, title, button, rows = []) => ok({ id: "shop", ask, plan: ["Plan: x"], diff: ["+a"], written: false, card: said(title, button, rows, { toast: "Its tabs stay." }) });

// The fake hp writes what the real one would, so what the list behind shows next comes from the file.
const writes = (change, more = {}) => () => {
  const data = JSON.parse(globalThis.fake.files[CONF]);
  change(data.projects.shop);
  globalThis.fake.files[CONF] = JSON.stringify(data);
  return ok({ plan: ["Plan: x"], change: "c", ...more });
};

test("a name written in Project settings is in the list at once, and the toast's Undo takes it back", async () => {
  const view = await sidebar("tab-lead-working", {
    [NEXT]: nextSaid({ shop: "rename" }, null, { shop: "c" }),
    "project rename --json --yes -- Shop Store": writes((p) => (p.title = "Store")),
    "project undo --json --yes --id -- shop": writes((p) => (p.title = "Shop")),
  });
  const page = await settingsOf(view);
  page.view.part.input.set("Store");
  page.view.part.input.fire("submit");
  await after(view);
  assert.ok(view.header().text().startsWith("Store"), view.header().text());
  view.undoButton();
  await view.settle();
  assert.ok(view.header().text().startsWith("Shop"), view.header().text());
});
test("a name Project settings cannot take is said under the field and nothing is run", async () => {
  const view = await sidebar("tab-lead-working");
  const page = await settingsOf(view);
  page.view.part.input.set("  ");
  page.view.part.input.fire("submit");
  assert.ok(page.draw().get("settings-error"));
  assert.deepEqual(view.words(), []);
});
test("a swatch in Project settings writes the colour, seen in the list at once, and Undo takes it back", async () => {
  const view = await sidebar("tab-lead-working", {
    [NEXT]: nextSaid({ shop: "colour" }, null, { shop: "c" }),
    "project set --json --yes -- Shop color violet": writes((p) => (p.color = "violet")),
    "project undo --json --yes --id -- shop": writes((p) => delete p.color),
  });
  const page = await settingsOf(view);
  const written = () => JSON.parse(globalThis.fake.files[CONF]).projects.shop.color;
  page.draw().get("settings-colour-violet").click();
  await after(view);
  assert.equal(written(), "violet");
  assert.equal(view.lists.spaces.projectsText, globalThis.fake.files[CONF]);
  view.undoButton();
  await view.settle();
  assert.equal(written(), undefined);
  assert.equal(view.lists.spaces.projectsText, globalThis.fake.files[CONF]);
});
test("the switch in Project settings pauses the news, and resumes a paused project's", async () => {
  for (const [status, command] of [[undefined, "pause"], ["paused", "resume"]]) {
    const input = fixture("tab-lead-working");
    if (status) input.projects.projects.shop.status = status;
    const view = await sidebar("tab-lead-working", { [`project ${command} --json --yes -- Shop`]: ok({ plan: ["Plan: x"] }) }, { projects: input.projects });
    const page = await settingsOf(view);
    assert.equal(page.draw().get("settings-news-said").text().startsWith("Tasks keep running"), Boolean(status));
    page.draw().get("settings-news-switch").click();
    await after(view);
    assert.deepEqual(view.words(), [`project ${command} --json --yes -- Shop`]);
  }
});
// The lead of Shop is the session t2 (.leads.json, PJ-46), with its mark while it runs.
const KEPT = "/home/p/.local/share/skepr/tasks/.leads.json";
const keep = (lead, at) => { globalThis.fake.files[KEPT] = JSON.stringify({ shop: { lead, at, session: "s" } }); };
const marked = (address, window = named()) => ({ ...window, terminals: window.terminals.map((k) => (k.address === address ? { ...k, labels: { "herdr.lead": "shop" } } : k)) });
const again = (page) => page.view.part.read({ notify() {} });
test("Project settings knows that the lead's session is closed: no lead, no switch, and the picker hears it", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named() });
  keep("spA#Coordinator", "t7"); // no such terminal any more
  const page = await settingsOf(view);
  assert.equal(page.draw().get("settings-lead").text(), "No lead");
  assert.equal(page.draw().get("settings-news"), undefined);
  page.draw().get("settings-lead").click();
  assert.deepEqual(view.overlays().at(-1).props.now, { bound: true, session: null });
});
test("an open page follows the lead: a closed one picked again is named, and taken back it is not", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: marked("t2") });
  keep("spA#Coordinator", "t7");
  globalThis.fake.terminals = named().terminals;
  const page = await settingsOf(view);
  assert.equal(page.draw().get("settings-lead").text(), "No lead");
  globalThis.fake.terminals = marked("t2").terminals; // picked again: projects.json is as it was
  await again(page);
  assert.equal(page.draw().get("settings-lead").text(), "tab Coordinator in shop-site");
  assert.ok(page.draw().get("settings-news"));
  globalThis.fake.terminals = named().terminals; // undone
  await again(page);
  assert.equal(page.draw().get("settings-lead").text(), "No lead");
});
test("the lead changed from an open page: the picker marks the new one", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: marked("t2") });
  keep("spA#Coordinator", "t2");
  const page = await settingsOf(view);
  const now = () => { page.draw().get("settings-lead").click(); return view.overlays().at(-1).props.now; };
  assert.deepEqual(now(), { bound: true, session: "t2" });
  globalThis.fake.files[CONF] = globalThis.fake.files[CONF].replace("tab:spA#Coordinator", "spA");
  globalThis.fake.files[KEPT] = "{}";
  await again(page);
  assert.equal(page.draw().get("settings-lead").text(), "shop-site's Assistant");
  assert.equal(now(), undefined);
  const picker = await overlay(view.overlays().at(-1));
  await picker.settle();
  assert.match(picker.draw().get("lead-space:spA").text(), /the lead now/);
});
test("a lead at work whose tab was renamed can still be changed from the page", async () => {
  const gone = JSON.parse(JSON.stringify(fixture("tab-lead-working").projects).replaceAll("#Coordinator", "#Gone"));
  const view = await sidebar("tab-lead-working", {}, { projects: gone, window: marked("t2") });
  keep("spA#Gone", "t2");
  const page = await settingsOf(view);
  page.draw().get("settings-lead").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a", now: { bound: true, session: "t2" } });
});
test("a name changed elsewhere while the field was left alone is not written back", async () => {
  const view = await sidebar("tab-lead-working");
  const page = await settingsOf(view);
  const data = JSON.parse(globalThis.fake.files[CONF]);
  data.projects.shop.title = "Store";
  globalThis.fake.files[CONF] = JSON.stringify(data);
  page.view.part.typing = true;
  await page.view.part.read({ notify() {} });
  page.view.part.input.fire("submit");
  assert.equal(page.view.part.input.value(), "Store");
  assert.deepEqual(view.ran().filter(([n]) => n === "projects-sidebar.menu"), []);
});
test("a rename hp refuses is taken back from the page: what follows names the project as the file does", async () => {
  const view = await sidebar("tab-lead-working", {
    "project rename --json --yes -- Shop Store": { code: 2, stdout: "", stderr: "hp project: no\n" },
    "project set --json --yes -- Shop color violet": ok({ plan: ["Plan: x"] }),
  });
  const page = await settingsOf(view);
  page.view.part.input.set("Store");
  page.view.part.input.fire("submit");
  await after(view);
  await page.view.part.read({ notify() {} });
  assert.equal(page.view.part.input.value(), "Shop");
  page.draw().get("settings-colour-violet").click();
  await after(view);
  assert.equal(view.words().at(-1), "project set --json --yes -- Shop color violet");
});
test("Take out of a space that has left the window says so, not that a new one didn't show up", async () => {
  await sidebar("tab-lead-working");
  const { MenuRunner } = await import("../../../mods/projects-sidebar/views/project-menu.js");
  await new MenuRunner(() => {}).one({ action: "takeout", project: "Shop", args: { id: "gone" } }, { sleep: async () => {} });
  assert.equal(globalThis.fake.ran.at(-1)[1].body, "That space is no longer in the window.");
});
test("Project settings lists the project's spaces with Take out; with no lead concerned one leaves at once, with Undo", async () => {
  const view = await sidebar("tab-lead-working", {
    "project remove --json --dry-run -- Shop shop-ops": planned(false, "Take shop-ops out of Shop?", "Take out"),
    "project remove --json --yes -- Shop shop-ops": ok({ id: "shop", plan: ["Plan: x"], change: "c", card: said("Take shop-ops out of Shop?", "Take out", [], { toast: "Its tabs stay." }) }),
  }, { window: named() });
  const page = await settingsOf(view);
  const rows = () => page.draw().all().filter((el) => /^settings-space-/.test(el.arg("id") ?? "")).map((el) => el.arg("id"));
  assert.deepEqual(rows(), ["settings-space-spB", "settings-space-spA", "settings-space-spC"]); // window order
  assert.equal(page.draw().get("settings-space-spC").text(), "shop-ops /f/spC Take out");
  page.draw().get("settings-takeout-spC").click();
  await after(view);
  assert.deepEqual(view.words(), ["project remove --json --dry-run -- Shop shop-ops", "project remove --json --yes -- Shop shop-ops"]);
  assert.equal(view.overlays().length, 0); // no card, and the page stays
  const toast = view.toasts().at(-1);
  assert.deepEqual([toast.title, toast.body, toast.action.label], ["Took shop-ops out of Shop", "Its tabs stay.", "Undo"]);
});
test("Take out opens the card when hp says it asks", async () => {
  const view = await sidebar("tab-lead-working", { "project remove --json --dry-run -- Shop shop-ops": planned(true, "Take shop-ops out of Shop?", "Take out") }, { window: named() });
  const page = await settingsOf(view);
  page.draw().get("settings-takeout-spC").click();
  await after(view);
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "remove", changed: false, project: "Shop", args: { space: "shop-ops", names: ["shop-ops"] } });
  assert.deepEqual(view.words(), ["project remove --json --dry-run -- Shop shop-ops"]);
});
test("Apply on the add card writes the plan that was shown and says what hp said about a move", async () => {
  const card_ = said("Move notes to Shop?", "Move", [["Goes", "the place of notes in Tools."]], { toast: "It left Tools." });
  const plan = ok({ plan: ["Plan: add notes to Shop", "  moves notes out of Tools"], diff: ["+n"], written: false, card: card_ });
  const view = await sidebar("tab-lead-working", { "project add --json --dry-run -- Shop notes": plan, "project add --json --yes -- Shop notes": ok({ plan: ["Plan: add notes to Shop"], card: card_ }) });
  const card = await overlay({ props: { view: "project-plan", action: "add", project: "Shop", args: { space: "notes" } } });
  await card.settle();
  assert.match(card.draw().text(), /^Move notes to Shop\? Goes the place of notes in Tools\./);
  card.draw().get("card-apply").click();
  await after(view);
  assert.deepEqual(view.toasts(), [{ title: "Moved notes to Shop", body: "It left Tools.", level: "info", timeout: 12000, action: { name: "projects-sidebar.undo-#", label: "Undo" } }]);
});
test("a plan that changed while an add card was open is shown again with the same project and space, not applied", async () => {
  const one = ok({ plan: ["Plan: add notes to Shop"], diff: ["+a"], written: false, card: said("Add notes to Shop?", "Add") });
  const two = ok({ plan: ["Plan: add notes to Shop"], diff: ["+b"], written: false, card: said("Move notes to Shop?", "Move") });
  const view = await sidebar("tab-lead-working", { "project add --json --dry-run -- Shop notes": [one, two] });
  const card = await overlay({ props: { view: "project-plan", action: "add", project: "Shop", args: { space: "notes" } } });
  await card.settle();
  card.draw().get("card-apply").click();
  await after(view);
  assert.ok(view.words().every((w) => w.includes("--dry-run"))); // no write
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "add", changed: true, project: "Shop", args: { space: "notes" } });
});

// ---- New project (docs/projects/sidebar-contract.md section 12; SF-249) ------------------------------------------------------------------------

// Writes at once: the words of a `hp project new|add --yes`, and hp's answer to it.
const wrote = (plan, toast) => ok({ id: "docs", plan: [plan], card: { toast } });
const rowIds = (dialog) => dialog.draw().all().filter((el) => /^(new-space-)/.test(el.arg("id") ?? "")).map((el) => el.arg("id").slice("new-space-".length));
const row = (dialog, id) => dialog.draw().get("new-space-" + id);
const said_ = (dialog) => dialog.draw().get("dialog-said").text();
const create = (dialog) => dialog.draw().get("dialog-go");
const newDialog = async (view) => {
  view.draw().get("space-new").click();
  (await overlay(view.overlays().at(-1))).draw().get("menu-new").click();
  const open = spec(view, "project-new");
  const dialog = await overlay(open);
  await dialog.settle();
  return { open, ...dialog };
};
// The window of `named`, plus a space of another machine; Project A holds one space and no lead.
function twoMachines(machine = "ready") {
  const window = named();
  window.spaces.push({ id: "vm-demo/sp1", name: "billing", machine: "vm-demo", folder: ["", "home", "dev", "billing"].join("/"), tabs: [] });
  window.machines = [{ name: null, layout: "ready" }, { name: "vm-demo", layout: machine }];
  return window;
}
const FREE = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "spA", members: ["spB", "spC"] }, a: { title: "Project A", members: ["spE"] } } };
const listing = (state) => (args) => ({ code: 0, stdout: args[0] === "server" ? '{"core":{"name":"mac-a"}}' : JSON.stringify({ machines: [{ name: "vm-demo", state }] }), stderr: "" });

test("New project lists the spaces of every machine, the free ones first, each with its folder or why it moves", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: { ...twoMachines(), hc: listing("connected") }, projects: FREE });
  const dialog = await newDialog(view);
  assert.deepEqual(dialog.open.props, { view: "project-new", machine: "mac-a" });
  assert.match(dialog.draw().text(), /^New project Name What belongs in it none chosen/);
  assert.deepEqual(rowIds(dialog), ["spD", "vm-demo/sp1", "spB", "spA", "spC", "spE"]);
  assert.equal(row(dialog, "spD").text(), "notes /f/spD");
  assert.equal(row(dialog, "vm-demo/sp1").text(), "billing vm-demo ~/billing");
  assert.equal(row(dialog, "spB").text(), "shop-data moves out of Shop");
  assert.equal(row(dialog, "spE").text(), "scratch the last one in Project A");
  assert.equal(row(dialog, "spA").text(), "shop-site leads Shop");
  assert.equal(said_(dialog), "No lead, automatic colour. Change both later in Project settings.");
});
test("Create project writes at once, chosen in the list's order, and its toast holds the Undo", async () => {
  const view = await sidebar("tab-lead-working", { "project new --json --yes --space=notes --space=billing -- Docs": wrote('Plan: new project "Docs"', "Docs is a heading now.") }, { window: twoMachines(), projects: FREE });
  const dialog = await newDialog(view);
  for (const id of ["vm-demo/sp1", "spD", "spE", "spE"]) row(dialog, id).click();
  assert.equal(row(dialog, "spD").arg("bg"), "selected");
  assert.match(dialog.draw().text(), /2 chosen/);
  typed(dialog, " Docs ");
  create(dialog).click();
  create(dialog).click(); // a second press before the dialog is gone makes no second project
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), ["project new --json --yes --space=notes --space=billing -- Docs"]);
  assert.ok(view.ran().some(([n]) => n === "closeOverlay"));
  assert.equal(view.overlays().length, 2); // the menu and the dialog: no card
  const [toast] = view.toasts();
  assert.deepEqual([toast.title, toast.body, toast.action.label], ["Created Docs", "Docs is a heading now.", "Undo"]);
  view.undoButton();
  await view.settle();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "undo", changed: false, project: "docs" });
});
test("New project says what is wrong with the name or the choice and goes no further", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: FREE });
  const dialog = await newDialog(view);
  const enter = (text) => {
    typed(dialog, text);
    dialog.view.part.input.fire("submit");
    return dialog.draw().get("dialog-error")?.text();
  };
  assert.equal(enter(""), "Type a name");
  assert.equal(enter("a\nb"), "Use one line of text");
  assert.equal(enter("Docs"), "Choose at least one space");
  row(dialog, "spD").click();
  assert.equal(dialog.draw().get("dialog-error"), undefined);
  assert.deepEqual(view.words(), []);
});
test("a name that is taken is said under the field: that project's spaces leave the list and Create does nothing", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: FREE });
  const dialog = await newDialog(view);
  row(dialog, "spD").click();
  row(dialog, "spE").click(); // Project A's own
  typed(dialog, "  project a ");
  assert.equal(dialog.draw().get("dialog-taken").text(), "There is already a Project A.");
  assert.deepEqual(rowIds(dialog), ["spD", "spB", "spA", "spC"]);
  assert.match(dialog.draw().text(), /1 chosen/);
  assert.equal(create(dialog).arg("opacity"), 0.5);
  create(dialog).click();
  dialog.view.part.input.fire("submit");
  assert.deepEqual(view.words(), []);
  typed(dialog, "Project B");
  assert.equal(dialog.draw().get("dialog-taken"), undefined);
  assert.equal(create(dialog).arg("opacity"), undefined);
});
test("\"Add these spaces to it\" adds the chosen ones to the project that has the name, at once when no lead is concerned", async () => {
  const view = await sidebar("tab-lead-working", { "project add --json --dry-run -- Project A notes": planned(false, "Add notes to Project A?", "Add"), "project add --json --yes -- Project A notes": wrote("Plan: add notes to Project A", "notes is in Project A.") }, { window: named(), projects: FREE });
  const dialog = await newDialog(view);
  typed(dialog, "Project A");
  assert.equal(dialog.draw().get("dialog-add-to"), undefined); // nothing chosen yet
  row(dialog, "spD").click();
  dialog.draw().get("dialog-add-to").click();
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), ["project add --json --dry-run -- Project A notes", "project add --json --yes -- Project A notes"]);
  assert.equal(view.toasts()[0].title, "Added notes to Project A");
  assert.equal(view.toasts()[0].action.label, "Undo");
});
test("\"Add these spaces to it\" shows the card when that project has a lead", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: FREE });
  const dialog = await newDialog(view);
  typed(dialog, "Shop");
  row(dialog, "spD").click();
  dialog.draw().get("dialog-add-to").click();
  await dialog.settle();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "add", changed: false, project: "Shop", args: { spaces: ["notes"], names: ["notes"] } });
  assert.deepEqual(view.words(), []);
});
test("\"Add these spaces to it\" that takes another project's last space shows the card, with no lead anywhere", async () => {
  const projects = { ...FREE, projects: { ...FREE.projects, n: { title: "Notes", members: ["spD"] } } };
  const view = await sidebar("tab-lead-working", { "project add --json --dry-run -- Notes scratch": planned(true, "Add scratch to Notes?", "Add") }, { window: named(), projects });
  const dialog = await newDialog(view);
  typed(dialog, "Notes");
  row(dialog, "spE").click();
  dialog.draw().get("dialog-add-to").click();
  await dialog.settle();
  await after(view);
  assert.equal(view.overlays().at(-1).props.view, "project-plan");
  assert.deepEqual(view.words(), ["project add --json --dry-run -- Notes scratch"]); // asked, nothing written
});
test("another project's last space says so before the button, and still writes at once", async () => {
  const view = await sidebar("tab-lead-working", { "project new --json --yes --space=scratch -- Docs": wrote('Plan: new project "Docs"', "Done.") }, { window: named(), projects: FREE });
  const dialog = await newDialog(view);
  row(dialog, "spE").click();
  assert.equal(said_(dialog), "Project A has no other space, so it is deleted. Undo brings it back.");
  typed(dialog, "Docs");
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), ["project new --json --yes --space=scratch -- Docs"]);
});
test("a space that leaves a project with a lead goes to the plan card first", async () => {
  const view = await sidebar("tab-lead-working", { "project new --json --dry-run --space=shop-data -- Docs": ok({ plan: ['Plan: new project "Docs"'], diff: ["+d"], written: false, card: said("Make project Docs?", "Make") }) }, { window: named(), projects: FREE });
  const dialog = await newDialog(view);
  row(dialog, "spB").click();
  typed(dialog, "Docs");
  create(dialog).click();
  await dialog.settle();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "new", changed: false, project: "Docs", args: { spaces: ["shop-data"] } });
  assert.deepEqual(view.words(), []);
});
test("a sleeping machine's space is grey, says why and cannot be taken; a machine with no space listed has a line of its own", async () => {
  const window = { ...twoMachines("unavailable"), hc: listing("asleep") };
  const view = await sidebar("tab-lead-working", {}, { window, projects: FREE });
  const dialog = await newDialog(view);
  assert.equal(row(dialog, "vm-demo/sp1").text(), "billing vm-demo · asleep add it later");
  assert.equal(row(dialog, "vm-demo/sp1").arg("on_click"), undefined);
  assert.equal(row(dialog, "vm-demo/sp1").arg("text_color"), "dim");
  const empty = await sidebar("tab-lead-working", {}, { window: { ...named(), hc: listing("needs_login") }, projects: FREE });
  const other = await newDialog(empty);
  assert.equal(row(other, "machine-vm-demo").text(), "Its spaces vm-demo · needs login add them later");
  assert.equal(row(other, "machine-vm-demo").arg("on_click"), undefined);
});
test("a space chosen before its machine went to sleep is not counted or sent", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: twoMachines(), projects: FREE });
  const dialog = await newDialog(view);
  row(dialog, "vm-demo/sp1").click();
  globalThis.fake.machines = [{ name: "vm-demo", layout: "unavailable" }];
  assert.match(dialog.draw().text(), /none chosen/);
  typed(dialog, "Docs");
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.equal(dialog.draw().get("dialog-error").text(), "Choose at least one space");
  assert.deepEqual(view.words(), []);
});
test("only another machine's spaces chosen: the line says where a lead comes from", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: twoMachines(), projects: FREE });
  const dialog = await newDialog(view);
  row(dialog, "vm-demo/sp1").click();
  assert.equal(said_(dialog), "No lead, automatic colour. A lead can be picked once it has a space on this computer.");
  row(dialog, "spD").click();
  assert.equal(said_(dialog), "No lead, automatic colour. Change both later in Project settings.");
});
test("projects.json is read again at Create: a lead set meanwhile asks first, and a new emptied project is said before anything is written", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: FREE });
  const file = "/home/p/.config/herdr-projects/projects.json";
  let dialog = await newDialog(view);
  row(dialog, "spD").click();
  typed(dialog, "Docs");
  globalThis.fake.files[file] = JSON.stringify({ ...FREE, projects: { ...FREE.projects, n: { title: "Notes", lead: "spA", members: ["spD", "spB"] } } });
  create(dialog).click();
  await dialog.settle();
  assert.equal(view.overlays().at(-1).props.view, "project-plan");
  globalThis.fake.files[file] = JSON.stringify(FREE);
  dialog = await overlay(dialog.open);
  await dialog.settle();
  row(dialog, "spD").click();
  typed(dialog, "Docs");
  globalThis.fake.files[file] = JSON.stringify({ ...FREE, projects: { ...FREE.projects, n: { title: "Notes", members: ["spD"] } } });
  const before = view.overlays().length;
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.equal(said_(dialog), "Notes has no other space, so it is deleted. Undo brings it back.");
  assert.equal(view.overlays().length, before);
  assert.deepEqual(view.words(), []);
});
test("two spaces of one name: the row says why it moves before the folder that tells them apart", async () => {
  const window = twoMachines();
  window.spaces.find((s) => s.id === "spE").folder = "/home/p/dev/scratch";
  window.spaces.push({ id: "vm-demo/sp2", name: "scratch", machine: "vm-demo", folder: null, tabs: [] });
  const view = await sidebar("tab-lead-working", {}, { window, projects: FREE });
  const dialog = await newDialog(view);
  assert.equal(row(dialog, "spE").text(), "scratch the last one in Project A · ~/dev/scratch");
});
test("a ticked space that became a lead meanwhile is not dropped silently: the list is drawn again and nothing is written", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: FREE });
  const file = "/home/p/.config/herdr-projects/projects.json";
  const dialog = await newDialog(view);
  row(dialog, "spD").click();
  row(dialog, "spB").click();
  typed(dialog, "Docs");
  globalThis.fake.files[file] = JSON.stringify({ ...FREE, projects: { ...FREE.projects, n: { title: "Notes", lead: "spD", members: ["spA"] } } });
  const before = view.overlays().length;
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.match(dialog.draw().text(), /2 chosen/);
  assert.equal(view.overlays().length, before); // the free ones come first, so the order under the person changed
  assert.deepEqual(view.words(), []);
});
test("a refused New project says hp's reason on the card and offers no button to apply", async () => {
  const view = await sidebar("tab-lead-working", { "project new --json --dry-run --space=notes -- Shop": { code: 2, stdout: "", stderr: 'hp project: a project called "Shop" exists already\n' } });
  const card = await overlay({ props: { view: "project-plan", action: "new", project: "Shop", args: { spaces: ["notes"] } } });
  await card.settle();
  assert.match(card.draw().text(), /a project called "Shop" exists already Close$/);
  assert.equal(card.draw().get("card-apply"), undefined);
  assert.ok(view);
});

test("one + in the head opens New space… and New project…, in the narrow rail too, and there is no second icon", async () => {
  for (const [combined, width] of [[true], [false], [true, 60]]) {
    const view = await sidebar("tab-lead-working", {}, { settings: { combined }, window: named(), width });
    const tree = view.draw();
    assert.equal(tree.get("project-new"), undefined);
    tree.get("space-new").click();
    const spec = view.overlays().at(-1);
    assert.deepEqual([spec.kind, spec.props], ["popup", { view: "project-new-menu", machine: "mac-a", deleted: null }]);
    const menu = await overlay(spec);
    assert.equal(menu.draw().text(), "New space… Ctrl+Shift+N New project…");
    menu.draw().get("menu-new").click();
    assert.deepEqual(view.overlays().at(-1), { mod: "projects-sidebar", kind: "dialog", modal: true, width: 460, height: 520, props: { view: "project-new", machine: "mac-a" } });
  }
});
test("the first project works with no projects.json at all: every space is offered and hp makes the file", async () => {
  const view = await sidebar("tab-lead-working", { "project new --json --yes --space=notes -- Docs": wrote('Plan: new project "Docs"', "Done.") }, { window: named(), projects: null });
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = null;
  view.draw().get("space-new").click();
  (await overlay(view.overlays().at(-1))).draw().get("menu-new").click();
  const dialog = await overlay(view.overlays().at(-1));
  await dialog.settle();
  assert.equal(rowIds(dialog).length, 5);
  typed(dialog, "Docs");
  row(dialog, "spD").click();
  create(dialog).click();
  await dialog.settle();
  await after(view);
  assert.deepEqual(view.words(), ["project new --json --yes --space=notes -- Docs"]);
});
// ---- U4: Make lead… (docs/projects/sidebar-contract.md section 15; SB-30..SB-33) -------------------------------------------------------------------

// "Lead" in Project settings opens the picker; here it is opened as that field does.
const leadPicker = async (view) => {
  const props = { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" };
  const dialog = await overlay({ props });
  await dialog.settle();
  return { open: { props }, ...dialog };
};
const leadRows = (dialog) => dialog.draw().all().filter((el) => /^lead-/.test(el.arg("id") ?? ""));
const leadIds = (dialog) => leadRows(dialog).map((el) => el.arg("id"));
const LEAD_CARD = said("Make tab Assistant in shop-data the lead?", "Make lead", [["Stops", "tab Coordinator in shop-site leads no more."]], { toast: "shop-data leads now." });
const LEAD_PLAN = ok({ plan: ["Plan: Shop: the lead becomes the tab \"Assistant\" in shop-data"], diff: ["+l"], written: false, card: LEAD_CARD });

test("Project settings shows who leads, and the Lead field opens the picker for the project", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named() });
  const page = await settingsOf(view);
  assert.equal(page.draw().get("settings-lead").text(), "tab Coordinator in shop-site");
  page.draw().get("settings-lead").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" });
  const none = await settingsOf(await sidebar("leadless"));
  assert.equal(none.draw().get("settings-lead").text(), "No lead");
  assert.equal(none.draw().get("settings-news"), undefined); // without a lead there is no switch
});
test("Make lead… opens a dialog of the project's spaces, each Assistant followed by its named tabs, the lead now marked and No lead last", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named() });
  const dialog = await leadPicker(view);
  assert.deepEqual(dialog.open.props, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" });
  assert.match(dialog.draw().text(), /^Make a lead for Shop/);
  assert.deepEqual(leadIds(dialog), [
    "lead-space:spB", "lead-tab:spB#Assistant",
    "lead-space:spA", "lead-tab:spA#Assistant", "lead-tab:spA#Coordinator", "lead-tab:spA#zsh",
    "lead-space:spC", "lead-tab:spC#Assistant",
    "lead-none",
  ]); // window order; spD and spE are in no project
  assert.equal(dialog.draw().get("lead-space:spB").text(), "shop-data's Assistant");
  assert.equal(dialog.draw().get("lead-tab:spB#Assistant").text(), "tab Assistant in shop-data");
  assert.match(dialog.draw().get("lead-tab:spA#Coordinator").text(), /tab Coordinator in shop-site.*the lead now/);
  assert.equal(dialog.draw().get("lead-tab:spA#Coordinator").arg("on_click"), undefined); // the lead now cannot be taken again
  assert.match(dialog.draw().get("lead-none").text(), /No lead.*the spaces stay a group/);
});
test("a click on an Assistant, a tab or No lead goes to the plan card with the names", async () => {
  let view = await sidebar("tab-lead-working", {}, { window: named() });
  let dialog = await leadPicker(view);
  dialog.draw().get("lead-space:spB").click();
  assert.deepEqual(view.ran().at(-2), ["closeOverlay", "o1"]);
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "lead", changed: false, project: "Shop", args: { kind: "space", space: "shop-data" } });
  dialog.draw().get("lead-tab:spB#Assistant").click();
  assert.deepEqual(view.overlays().at(-1).props.args, { kind: "tab", space: "shop-data", tab: "Assistant" });
  dialog.draw().get("lead-none").click();
  assert.deepEqual(view.overlays().at(-1).props.args, { kind: "none" });
  view = await sidebar("leadless", {}, { window: named("leadless") });
  dialog = await leadPicker(view);
  assert.equal(dialog.draw().get("lead-none"), undefined); // nothing to take away
  dialog.draw().get("lead-space:spA").click();
  assert.deepEqual(view.overlays().at(-1).props.args, { kind: "space", space: "shop-site" });
});
test("Make lead…: the filter narrows the rows, arrows move over the ones that can be taken and Enter takes the lit one", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named() });
  const dialog = await leadPicker(view);
  const lit = () => leadRows(dialog).filter((el) => el.arg("bg") === "selected").map((el) => el.arg("id"));
  assert.deepEqual(lit(), ["lead-space:spB"]);
  keyOf(dialog)("down");
  assert.deepEqual(lit(), ["lead-tab:spB#Assistant"]);
  keyOf(dialog)("up");
  typed(dialog, "coord", "filter");
  assert.deepEqual(leadIds(dialog), ["lead-tab:spA#Coordinator"]);
  assert.deepEqual(lit(), []); // the only row left is the lead now: nothing to take
  typed(dialog, "zsh", "filter");
  dialog.view.part.filter.fire("submit");
  assert.deepEqual(view.overlays().at(-1).props.args, { kind: "tab", space: "shop-site", tab: "zsh" });
  typed(dialog, "nothing like it", "filter");
  assert.match(dialog.draw().text(), /No space matches/);
});
test("the card of a lead change asks hp for the dry run with the choice, shows its words, and Apply writes the plan that was shown", async () => {
  const words = (how) => `project lead --json ${how} --tab=shop-data#Assistant -- Shop`;
  const view = await sidebar("tab-lead-working", { [words("--dry-run")]: LEAD_PLAN, [words("--yes")]: ok({ plan: ["Plan: Shop: the lead becomes the tab \"Assistant\" in shop-data"], card: LEAD_CARD }) });
  const props = { view: "project-plan", action: "lead", project: "Shop", args: { kind: "tab", space: "shop-data", tab: "Assistant" } };
  const card = await overlay({ props });
  await card.settle();
  assert.deepEqual(view.words(), [words("--dry-run")]);
  const text = card.draw().text();
  assert.equal(text, "Make tab Assistant in shop-data the lead? Stops tab Coordinator in shop-site leads no more. You can undo this. Details Cancel Make lead ⌘⏎");
  card.draw().get("card-apply").click();
  await after(view);
  assert.deepEqual(view.words(), [words("--dry-run"), words("--dry-run"), words("--yes")]); // the plan again, then the write
  assert.deepEqual(view.toasts().at(-1), { title: "Tab Assistant in shop-data now leads Shop", body: "shop-data leads now.", level: "info", timeout: 12000, action: { name: "projects-sidebar.undo-#", label: "Undo" } });
});
test("Make lead… with No lead: the card says who stops leading and its button says Remove lead", async () => {
  const words = "project lead --json --dry-run --none -- Shop";
  const view = await sidebar("tab-lead-working", { [words]: ok({ plan: ["Plan: Shop: the lead becomes none"], diff: ["-l"], written: false, card: said("Remove the lead of Shop?", "Remove lead", [["Stops", "shop-site's Assistant leads no more."]]) }) });
  const card = await overlay({ props: { view: "project-plan", action: "lead", project: "Shop", args: { kind: "none" } } });
  await card.settle();
  assert.match(card.draw().text(), /Stops shop-site's Assistant leads no more\./);
  assert.match(card.draw().text(), /Cancel Remove lead ⌘⏎$/);
  assert.equal(view.words().length, 1);
});
test("a lead change that hp refuses is its reason on the card with no button", async () => {
  const view = await sidebar("tab-lead-working", { "project lead --json --dry-run --space=notes -- Shop": { code: 2, stdout: "", stderr: "hp project: refused: notes is in Tools: add it to Shop first\n" } });
  const card = await overlay({ props: { view: "project-plan", action: "lead", project: "Shop", args: { kind: "space", space: "notes" } } });
  await card.settle();
  assert.match(card.draw().text(), /notes is in Tools: add it to Shop first/);
  assert.equal(card.draw().get("card-apply"), undefined);
  assert.equal(view.words().length, 1);
});
test("a plan that changed while a lead card was open is shown again with the same project and choice, not applied", async () => {
  const words = (how) => `project lead --json ${how} --space=shop-data -- Shop`;
  const shown = ok({ plan: ["Plan: x"], diff: ["+a"], written: false, card: said("Make shop-data's Assistant the lead?", "Make lead") });
  const view = await sidebar("tab-lead-working", { [words("--dry-run")]: [shown, ok({ plan: ["Plan: x"], diff: ["+b"], written: false, card: said("Make shop-data's Assistant the lead?", "Make lead") })], [words("--yes")]: ok({}) });
  const props = { view: "project-plan", action: "lead", project: "Shop", args: { kind: "space", space: "shop-data" } };
  const card = await overlay({ props });
  await card.settle();
  card.draw().get("card-apply").click();
  await after(view);
  assert.deepEqual(view.words(), [words("--dry-run"), words("--dry-run")]); // nothing was written
  assert.deepEqual(view.overlays().at(-1).props, { ...props, changed: true });
});
test("a lead that this window cannot show makes the Lead field say why in a toast, with no dialog", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: { ...named(), spaces: named().spaces.filter((s) => s.id !== "spA") } });
  const page = await settingsOf(view);
  page.draw().get("settings-lead").click();
  assert.deepEqual(view.toasts().at(-1), { title: "The lead cannot be changed here", body: "The lead's space is not in this window", level: "info", timeout: 8000 });
  assert.equal(view.overlays().filter((s) => s.props?.view === "project-lead").length, 0);
  const menu = await menuOf(view);
  assert.equal(menu.draw().get("menu-open").arg("text_color"), "dim");
  assert.equal(menu.spec.props.lead.disabled, "The lead's space is not in this window");
});
test("a lead tab that is gone and a lead on another machine are each said on the disabled entry", async () => {
  const gone = fixture("tab-lead-working");
  gone.projects.projects.shop.lead = "tab:spA#Gone";
  assert.equal((await menuOf(await sidebar("tab-lead-working", {}, { window: named(), projects: gone.projects }))).spec.props.lead.disabled, "The lead's tab is not in this window");
  const far = fixture("tab-lead-working");
  far.projects.projects.shop.lead = "far/spA";
  assert.equal((await menuOf(await sidebar("tab-lead-working", {}, { window: named(), projects: far.projects }))).spec.props.lead.disabled, "The lead is on another machine");});
test("the menu of a project of one space has every line, and Take out is in Project settings: the card says before the button that the project goes with it", async () => {
  const input = fixture("tab-lead-working");
  for (const [shop, gone] of [[{ title: "Shop", members: ["spA"] }, true], [{ title: "Shop", lead: "spA", members: [] }, true], [{ title: "Shop", lead: "tab:spA#Coordinator", members: [] }, true],
    [{ title: "Shop", lead: "spA", members: ["spB"] }, false], [{ title: "Shop", members: ["spA", "spZ"] }, false]]) {
    input.projects.projects.shop = shop;
    const view = await sidebar("tab-lead-working", {}, { window: named(), projects: input.projects });
    const menu = await menuOf(view);
    for (const id of ["status", "rename", "settings", "add", "delete"]) assert.ok(menu.draw().get("menu-" + id), id + gone);
    assert.equal(menu.spec.height, menuHeight(menuItems(menu.spec.props)));
    assert.ok((await settingsOf(view)).draw().get("settings-takeout-spA"), JSON.stringify(shop));
  }
});
test("a project of one space still offers its Assistant and tabs, and two tabs with one name in two spaces are two rows", async () => {
  const input = fixture("tab-lead-working");
  input.projects.projects.shop = { title: "Shop", members: ["spA", "spB"] };
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: input.projects });
  assert.ok(view.draw().get("project-shop"), "a two-space project is a group");
  const dialog = await leadPicker(view);
  assert.deepEqual(leadIds(dialog).filter((id) => id.endsWith("#Assistant")), ["lead-tab:spB#Assistant", "lead-tab:spA#Assistant"]);
  assert.deepEqual(leadRows(dialog).filter((el) => el.text().startsWith("tab Assistant")).map((el) => el.text()), ["tab Assistant in shop-data", "tab Assistant in shop-site"]);
});
test("the dialog says why there is nothing to choose, and a broken projects.json says so", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named() });
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = "{";
  const dialog = await overlay({ props: { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a" } });
  await dialog.settle();
  assert.match(dialog.draw().text(), /projects\.json could not be read/);
  assert.equal(view.words().length, 0);
});

test("the dialogs start nothing under herdr-app check", async () => {
  const view = await sidebar("tab-lead-working", {}, { more: { checking: true }, window: named() });
  for (const props of [{ view: "project-rename", project: "Shop" }, { view: "project-add", project: "shop", title: "Shop", machine: "mac-a" }, { view: "project-new", machine: "mac-a" }]) {
    const dialog = await overlay({ props });
    await dialog.settle();
    dialog.draw();
  }
  assert.deepEqual(view.calls, []);
});

// HP-32: a space that was closed and opened again has a new id; the project still names the old one.
function withClosed(name = "tab-lead-working") {
  const input = fixture(name);
  input.projects.projects.shop.members.push("spZ");
  input.projects.names = { ...(input.projects.names ?? {}), spZ: "old-notes" };
  return input.projects;
}
test("Repair… is in the menu only while the project names a closed space, and it opens the plan card of hp project repair", async () => {
  const plain = await menuOf(await sidebar("tab-lead-working"));
  assert.equal(plain.draw().get("menu-repair"), undefined);
  const view = await sidebar("tab-lead-working", {}, { projects: withClosed() });
  const menu = await menuOf(view);
  assert.equal(view.overlays().at(-1).props.stale, true);
  assert.equal(view.overlays().at(-1).height, 245);
  assert.equal(menu.draw().text(), "Open the lead Alt+0 Add a space… Show status Rename Project settings… Repair… Delete project…");
  menu.draw().get("menu-repair").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "repair", changed: false, project: "Shop" });
  assert.deepEqual(view.words(), []); // the card asks, not the menu
});
test("Apply on the repair card writes the plan that was shown, then one toast", async () => {
  const card_ = said("Repair Shop?", "Repair", [["Changes", "old-notes: the closed space becomes the open space of that name."]], { toast: "old-notes is back." });
  const plan = ok({ plan: ["Plan: repair Shop"], diff: ["-spZ", "+spD"], written: false, card: card_ });
  const view = await sidebar("tab-lead-working", {
    "project repair --json --dry-run -- Shop": plan,
    "project repair --json --yes -- Shop": ok({ plan: ["Plan: repair Shop"], card: card_ }),
  }, { projects: withClosed() });
  const card = await overlay({ props: { view: "project-plan", action: "repair", project: "Shop" } });
  await card.settle();
  assert.match(card.draw().text(), /^Repair Shop\? Changes old-notes: the closed space becomes the open space of that name\. .*Cancel Repair ⌘⏎$/);
  card.draw().get("card-apply").click();
  await after(view);
  assert.deepEqual(view.words(), ["project repair --json --dry-run -- Shop", "project repair --json --dry-run -- Shop", "project repair --json --yes -- Shop"]);
  assert.deepEqual(view.toasts(), [{ title: "Repaired Shop", body: "old-notes is back.", level: "info", timeout: 12000, action: { name: "projects-sidebar.undo-#", label: "Undo" } }]);
});
test("a closed lead space or a closed lead tab's space leaves Open the lead dim with its reason, while Repair… stays", async () => {
  let view = await sidebar("tab-lead-working", {}, { window: named(), projects: withClosed() });
  let menu = await menuOf(view);
  assert.equal(menu.draw().get("menu-open").arg("text_color"), undefined);
  assert.ok(menu.draw().get("menu-repair"));
  for (const lead of ["tab:spX#Coordinator", "spX"]) {
    const projects = withClosed();
    projects.projects.shop.lead = lead;
    projects.names = { ...projects.names, spX: "old-lead" };
    view = await sidebar("tab-lead-working", {}, { window: named(), projects });
    menu = await menuOf(view);
    assert.equal(menu.draw().get("menu-open").arg("text_color"), "dim", lead);
    assert.ok(menu.draw().get("menu-repair"), "Repair… stays for the closed entries: " + lead);
    menu.draw().get("menu-open").click();
    assert.equal(view.toasts().at(-1).title, "Open the lead is not available");
  }
});
test("a repair that changes nothing says why on the card and has no Repair button", async () => {
  await sidebar("tab-lead-working", { "project repair --json --dry-run -- Shop": ok({ plan: ["Plan: repair Shop", '  old-notes (closed) stays as it is: no open space is called "old-notes"'], changed: false, written: false }) }, { projects: withClosed() });
  const card = await overlay({ props: { view: "project-plan", action: "repair", project: "Shop" } });
  await card.settle();
  assert.match(card.draw().text(), /stays as it is: no open space is called "old-notes" Close$/);
  assert.equal(card.draw().get("card-apply"), undefined);
});
test("Project settings lists a closed entry as <name> (closed) and its Take out names it for hp", async () => {
  const view = await sidebar("tab-lead-working", {}, { window: named(), projects: withClosed() });
  const page = await settingsOf(view);
  assert.match(page.draw().get("settings-space-mac-a/spZ").text(), /^old-notes \(closed\)/);
  page.draw().get("settings-takeout-mac-a/spZ").click();
  await after(view);
  // hp's plan says whether it must ask (here it does: an older hp says nothing)
  assert.deepEqual(view.words(), ["project remove --json --dry-run -- Shop old-notes"]);
});

// ── Delete project… (step U5) ───────────────────────────────────────────────────────────────────────────────
const DEL_CARD = said("Delete Shop?", "Delete project", [["Stays", "shop-site and shop-ops, open as plain spaces."], ["Goes", "the name and the colour."]], { danger: true, toast: "All its spaces are still open." });
const DEL_PLAN = ok({ plan: ["Plan: delete project Shop (its 2 spaces leave the project; nothing in the spaces changes)"], diff: ["-    \"shop\": {", "+  \"projects\": {}"], written: false, card: DEL_CARD });
const DEL_DONE = ok({ plan: ["Plan: delete project Shop (its 2 spaces leave the project; nothing in the spaces changes)"], diff: ["-    \"shop\": {"], card: DEL_CARD, notes: ["The roles refresh on each terminal's next prompt: nothing needs a restart."] });
const pressOn = (card, name) => card.draw().get("project-card").arg("on_key_down")({ key: name }, { stop_propagation() {}, notify() {} });

test("Delete project… is the last entry, red, and opens the plan card without asking hp itself", async () => {
  const view = await sidebar("tab-lead-working");
  const menu = await menuOf(view);
  const items = menu.draw().all().filter((el) => /^menu-(?!icon)/.test(el.arg("id") ?? ""));
  const ids = items.map((el) => el.arg("id"));
  assert.match(ids.at(-2), /^menu-sep-/);
  assert.equal(ids.at(-1), "menu-delete");
  assert.equal(menu.draw().get("menu-delete").arg("text_color"), "#ff0000"); // drawn in the theme's red; no other entry is
  assert.deepEqual(items.filter((el) => el.arg("text_color") === "#ff0000").map((el) => el.arg("id")), ["menu-delete"]);
  menu.draw().get("menu-delete").click();
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "delete", changed: false, project: "Shop" });
  assert.deepEqual(view.words(), []); // the card asks, not the menu
  assert.equal(globalThis.fake.shared[BOX], undefined);
});
test("the delete card says what stays and what goes, with a red button; the file is under Details", async () => {
  const view = await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": DEL_PLAN });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  assert.match(card.draw().text(), /Reading…/);
  assert.equal(card.draw().get("card-apply"), undefined);
  await card.settle();
  const shown = "Delete Shop? Stays shop-site and shop-ops, open as plain spaces. Goes the name and the colour. You can undo this. ";
  assert.equal(card.draw().text(), shown + "Details Cancel Delete project ⌘⏎");
  card.draw().get("card-details").click();
  assert.equal(card.draw().text(), shown + 'projects.json -    "shop": { +  "projects": {} A backup is kept. Details Cancel Delete project ⌘⏎');
  const apply = card.draw().get("card-apply");
  assert.equal(apply.arg("bg"), "#ff0000"); // red: the theme's own blocked colour
  assert.notEqual(card.draw().get("card-close").arg("bg"), "#ff0000");
  assert.deepEqual(view.words(), ["project delete --json --dry-run -- Shop"]);
});
test("Enter does nothing on the delete card, and Esc and Cancel write nothing; only a click on the red button leaves the request", async () => {
  const view = await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": DEL_PLAN, "project delete --json --yes -- Shop": DEL_DONE });
  let card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  pressOn(card, "enter"); // still reading
  await card.settle();
  pressOn(card, "enter");
  pressOn(card, "enter");
  assert.equal(globalThis.fake.shared[BOX], undefined);
  assert.deepEqual(view.ran().filter(([n]) => n !== "openOverlay" && n !== "closeOverlay"), []);
  pressOn(card, "escape");
  card.draw().get("card-close").click();
  assert.deepEqual(view.ran().map(([n]) => n), ["closeOverlay", "closeOverlay"]);
  assert.deepEqual(view.words(), ["project delete --json --dry-run -- Shop"]);
  card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  await card.settle();
  card.draw().get("card-apply").click();
  assert.equal(globalThis.fake.shared[BOX].length, 1);
  assert.equal(globalThis.fake.shared[BOX][0].action, "delete");
  card.draw().get("card-apply").click(); // a second click before the card is gone
  assert.equal(globalThis.fake.shared[BOX].length, 1);
});
test("Cmd+Enter presses the red button once: not while it reads, not a key held since before the plan came, and shows its key", async (t) => {
  await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": DEL_PLAN });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const press = () => card.draw().get("project-card").arg("on_key_down")({ key: "enter", modifiers: { platform: true } }, { stop_propagation() {}, notify() {} });
  press(); // still reading
  await card.settle();
  for (let i = 0; i < 40; i++) { now += 40; press(); }
  assert.equal(globalThis.fake.shared[BOX], undefined);
  now += 1000;
  press();
  assert.equal(globalThis.fake.shared[BOX].length, 1);
  assert.equal(globalThis.fake.shared[BOX][0].action, "delete");
  now += 1000;
  press(); // the card is on its way out
  assert.equal(globalThis.fake.shared[BOX].length, 1);
});
test("the click writes the plan that was shown, then one toast whose Undo brings the project back at once", async () => {
  const view = await sidebar("tab-lead-working", {
    [NEXT]: nextSaid({}, null, { shop: "c" }),
    "project delete --json --dry-run -- Shop": DEL_PLAN,
    "project delete --json --yes -- Shop": ok({ plan: ["Plan: delete project Shop"], diff: ["-x"], change: "c", card: DEL_CARD }),
    "project undo --json --yes --id -- shop": DONE,
  });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  await card.settle();
  card.draw().get("card-apply").click();
  await after(view);
  assert.deepEqual(view.words(), ["project delete --json --dry-run -- Shop", "project delete --json --dry-run -- Shop", "project delete --json --yes -- Shop"]);
  assert.deepEqual(view.toasts(), [{ title: "Deleted Shop", body: "All its spaces are still open.", level: "info", timeout: 30000, action: { name: "projects-sidebar.undo-#", label: "Undo" } }]);
  view.undoButton(); // the click on the toast's Undo
  await view.settle();
  assert.equal(view.words().at(-1), "project undo --json --yes --id -- shop");
  assert.equal(view.overlays().filter((o) => o.props.view === "project-plan").length, 0);
});
test("a plan that changed while the delete card was open is shown again with the same project, not applied", async () => {
  const other = ok({ plan: ["Plan: x"], diff: ["-x"], written: false, card: said("Delete Shop?", "Delete project", [["Stays", "three spaces."]], { danger: true }) });
  const view = await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": [DEL_PLAN, other] });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  await card.settle();
  card.draw().get("card-apply").click();
  await after(view);
  assert.ok(view.words().every((w) => w.endsWith("--dry-run -- Shop"))); // no write
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "delete", changed: true, project: "Shop" });
});
test("a delete that hp refuses or cannot find is its reason on the card with no button, red or other", async () => {
  const refused = "refused: you are the Assistant of shop-infra, a space of project \"Shop\"; project changes are the person's: ask the person to run this (or to confirm it in their own session)";
  await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": { code: 1, stdout: "", stderr: "hp project: " + refused + "\n" } });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  await card.settle();
  assert.equal(card.draw().text(), "Delete the project " + refused + " Close");
  assert.equal(card.draw().get("card-apply"), undefined);
});
test("a delete that fails when written is a red toast with hp's one line and no Undo", async () => {
  const view = await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": DEL_PLAN, "project delete --json --yes -- Shop": { code: 2, stdout: "", stderr: "hp project: no project 'Shop' (the projects: none)\n" } });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  await card.settle();
  card.draw().get("card-apply").click();
  await after(view);
  assert.deepEqual(view.toasts(), [{ title: "Could not delete Shop", body: "no project 'Shop' (the projects: none)", level: "error", timeout: 12000 }]);
});

// "Colour…" (SF-32, SB-56; contract section 11): the eight swatches and Automatic, applied at once with Undo, like Pause.
const withColour = (color) => {
  const { projects } = fixture("tab-lead-working");
  projects.projects.shop.color = color;
  return projects;
};
const COLOURED = "project set --json --yes -- Shop color violet";
const swatch = (page, name) => page.draw().get("settings-colour-" + name);
test("Project settings shows the eight colours and Automatic, the one in force ringed; nothing runs yet", async () => {
  const view = await sidebar("tab-lead-working");
  const page = await settingsOf(view);
  assert.equal(page.draw().get("settings-colour-auto").text(), "✓ Automatic");
  assert.equal(swatch(page, "teal").arg("border_color"), "foreground"); // the hash colour, ringed
  assert.equal(swatch(page, "violet").arg("border_color"), "#00000000");
  assert.deepEqual(view.words(), []);
  const picked = await settingsOf(await sidebar("tab-lead-working", {}, { projects: withColour("violet") }));
  assert.equal(picked.draw().get("settings-colour-auto").text(), "Automatic");
  assert.equal(swatch(picked, "violet").arg("border_color"), "foreground");
});
test("a swatch applies at once: one hp project set call by the project's name, a toast with Undo, no card, and the list behind is drawn in it", async () => {
  const file = (text) => () => {
    globalThis.fake.files[Object.keys(globalThis.fake.files).find((k) => k.endsWith("projects.json"))] = text;
    return ok({ plan: ["Plan: set color of Shop to violet", "  Shop will have: lead: tab Coordinator in shop-site; members: shop-api, shop-docs"], change: "c" });
  };
  const view = await sidebar("tab-lead-working", { [COLOURED]: file(JSON.stringify(withColour("violet"))), [NEXT]: nextSaid({ shop: "colour" }, null, { shop: "c" }), "project undo --json --yes --id -- shop": DONE });
  const colours = () => { const root = view.draw(); return [root.get("project-dot-shop").arg("bg"), root.get("project-line-shop").arg("bg")]; };
  assert.deepEqual(colours(), ["#31c3b5", "#31c3b573"]); // the hash: teal; the square and the line
  const page = await settingsOf(view);
  swatch(page, "violet").click();
  await after(view);
  assert.deepEqual(view.words(), [COLOURED]);
  assert.equal(view.overlays().length, 0); // no plan card
  assert.deepEqual(view.toasts(), [{ title: "Shop is violet now", body: "", level: "info", timeout: 12000, action: { name: "projects-sidebar.undo-#", label: "Undo" } }]);
  await view.settle();
  assert.deepEqual(colours(), ["#c096e5", "#c096e573"]);
  view.undoButton(); // undone at once
  await view.settle();
  assert.equal(view.words().at(-1), "project undo --json --yes --id -- shop");
});
test("Automatic runs --unset; the colour in force does nothing", async () => {
  const UNSET = "project set --json --yes --unset -- Shop color";
  const done = ok({ plan: ["Plan: set color of Shop to the automatic colour"] });
  const view = await sidebar("tab-lead-working", { [UNSET]: done }, { projects: withColour("pink") });
  const page = await settingsOf(view);
  swatch(page, "pink").click();
  await after(view);
  assert.deepEqual(view.words(), []);
  page.draw().get("settings-colour-auto").click();
  await after(view);
  assert.deepEqual(view.words(), [UNSET]);
  assert.equal(view.toasts().at(-1).title, "Shop has its automatic colour again");
});
test("an older hp that does not know color: its own refusal on the toast, nothing else", async () => {
  const OLD = { code: 2, stdout: "", stderr: "hp project: unknown setting 'color': hp project set changes notes_dir, icon, status, policy.news_nudge\n" };
  const view = await sidebar("tab-lead-working", { [COLOURED]: OLD });
  swatch(await settingsOf(view), "violet").click();
  await after(view);
  assert.deepEqual(view.toasts(), [{ title: "Could not change the colour of Shop", body: "unknown setting 'color': hp project set changes notes_dir, icon, status, policy.news_nudge", level: "error", timeout: 12000 }]);
});

// SB-69: no state colour (amber works, green and red wait for the person) in a card or a dialog; red only on the delete button.
test("the cards and dialogs draw no state colour: only the delete button is red", async () => {
  const state = (el) => ["bg", "text_color", "border_color"].map((k) => el.arg(k)).filter((v) => ["working", "done", "blocked", "#ff0000", "#00ff00", "#ff7a7e", "#b8292f", "#3dd68c", "#30a46c", "#f5b544", "#e2a336", "#d9a445", "#a87616", "#ff6369", "#e5484d"].includes(v));
  const clean = (card) => assert.deepEqual(card.draw().all().flatMap((el) => (["card-apply", "settings-delete"].includes(el.arg("id")) ? [] : state(el))), []);
  await sidebar("tab-lead-working", { "project undo --json --dry-run": PLAN, "project delete --json --dry-run -- Shop": DEL_PLAN, "project rename --json --dry-run -- Shop X": new Error("boom") });
  for (const props of [{ view: "project-plan", action: "undo", changed: true }, { view: "project-plan", action: "delete", project: "Shop" }, { view: "project-plan", action: "rename", project: "Shop", args: { title: "X" } }]) {
    const card = await overlay({ props });
    await card.settle();
    card.draw().get("card-details")?.click();
    clean(card);
  }
  // The dialogs and the status card too (a field's error is the one red they may draw, and none has one yet).
  const project = "shop", title = "Shop", machine = "mac-a";
  for (const props of [
    { view: "project-status", title },
    { view: "project-rename", project: title },
    { view: "project-add", project, title, machine },
    { view: "project-settings", project, title, machine },
    { view: "project-new", machine },
    { view: "project-lead", project, title, machine },
  ]) {
    const dialog = await overlay({ props });
    await dialog.settle();
    clean(dialog);
  }
});

// ── "Bring back" in the "+" (SF-251) ────────────────────────────────────────────────────────────────────────────
const HOUR = 3600000;
const gone = (hoursAgo) => ({ id: "gone", title: "Project A", name: "delete Project A", at: new Date(Date.now() - hoursAgo * HOUR).toISOString() });
const plus = (view) => view.draw().get("space-new");
test("the menu has no Undo line: what can be taken back is on the toast", async () => {
  const menu = await menuOf(await sidebar("tab-lead-working", { [NEXT]: nextSaid({ shop: "rename" }) }));
  assert.equal(menu.draw().get("menu-undo"), undefined);
});
test("after a delete + offers Bring back <project>, which takes the delete back at once", async () => {
  const BACK = gone(1);
  const view = await sidebar("tab-lead-working", { [NEXT]: nextSaid({}, BACK, { gone: "c" }), "project undo --json --yes --id -- gone": ok({ id: "gone", plan: ["Plan: undo"], card: { toast: "Its spaces are back under it." } }) });
  plus(view).click();
  const popup = view.overlays().at(-1);
  assert.deepEqual([popup.kind, popup.height, popup.props], ["popup", menuHeight(newItems(BACK)), { view: "project-new-menu", machine: "mac-a", deleted: { ...BACK, change: "c" } }]);
  const menu = await overlay(popup);
  assert.equal(menu.draw().text(), "New space… Ctrl+Shift+N New project… Bring back Project A");
  assert.deepEqual(menu.draw().icons(), ["plus", "layout-grid", "rotate-ccw"]);
  menu.draw().get("menu-undo").click();
  await after(view);
  assert.deepEqual(view.words(), ["project undo --json --yes --id -- gone"]);
  assert.deepEqual(view.toasts().at(-1), { title: "Brought back Project A", body: "Its spaces are back under it.", level: "info", timeout: 8000 });
});
test("Bring back after the delete was taken back elsewhere writes nothing: the card asks", async () => {
  const view = await sidebar("tab-lead-working", { [NEXT]: [nextSaid({}, gone(1), { gone: "c" }), nextSaid({}, null, { gone: "older" })] });
  plus(view).click();
  (await overlay(view.overlays().at(-1))).draw().get("menu-undo").click();
  await after(view);
  assert.deepEqual(view.words(), []);
  assert.deepEqual(view.overlays().at(-1).props, { view: "project-plan", action: "undo", changed: false, project: "gone" });
});
test("Bring back is gone after a day", async () => {
  for (const [deleted, there] of [[gone(23.9), true], [gone(24.1), false], [{ ...gone(1), at: undefined }, false]]) {
    const view = await sidebar("tab-lead-working", { [NEXT]: nextSaid({}, deleted) });
    plus(view).click();
    const menu = await overlay(view.overlays().at(-1));
    assert.equal(Boolean(menu.draw().get("menu-undo")), there, String(deleted.at));
  }
});
test("the + menu's other entries open New space and New project", async () => {
  const view = await sidebar("tab-lead-working", { [NEXT]: nextSaid({}, gone(1)) });
  plus(view).click();
  const spec = view.overlays().at(-1);
  (await overlay(spec)).draw().get("menu-space").click();
  assert.equal(globalThis.fake.ran.at(-1)[0], "tabs-tasks.newspace-on");
  (await overlay(spec)).draw().get("menu-new").click();
  assert.equal(view.overlays().at(-1).props.view, "project-new");
});
test("the plan card draws its own frame and is as tall as what it says; Details take the whole height", async () => {
  await sidebar("tab-lead-working", { "project delete --json --dry-run -- Shop": DEL_PLAN });
  const card = await overlay({ props: { view: "project-plan", action: "delete", project: "Shop" } });
  await card.settle();
  const panel = () => card.draw().get("project-card");
  const called = (name) => panel().calls.some((c) => c[0] === name);
  assert.ok(card.draw().calls.some((c) => c[0] === "justify_center"));
  assert.ok(called("max_h_full") && !called("h_full") && !called("size_full"));
  card.draw().get("card-details").click();
  assert.ok(called("h_full"));
});
