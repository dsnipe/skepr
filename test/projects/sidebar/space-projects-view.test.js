// A space's menu and its projects (SF-248, contract section 11): Add to a project, Move to a project, Take out and New project…,
// the real views on stand-ins with a scripted hp, and the card's "Who leads after that?" with its Now and After.
import test from "node:test";
import assert from "node:assert/strict";
import { CONF, deliver, open, overlay } from "./fake/window.js";

const HP = "/home/p/.config/herdr-app/mods/projects-sidebar/bin/hp";
const PROJECTS = { version: 1, machine: "mac-a", projects: { a: { title: "Project A", members: ["shop-site", "shop-api"] }, b: { title: "Project B", members: ["blog"] } }, names: {} };
const world = (spaces) => ({ spaces: spaces.map((s, i) => ({ machine: null, active: i === 0, tabs: [], name: s.id, ...s })), agents: [], panes: [], terminals: [], slots: {}, tab: null });
const IDS = [{ id: "shop-site" }, { id: "shop-api" }, { id: "blog" }, { id: "notes" }];
const answer = (more) => ({ code: 0, stderr: "", stdout: JSON.stringify({ schema: 1, id: "b", plan: ["Plan: x"], diff: ["+x"], changed: true, written: false, notes: [], ...more }) });
const card = (title, button, more = {}) => ({ title, button, rows: [["Stays", "its tabs, sessions, Assistant and tasks."]], note: "Undo.", toast: "Its tabs stay.", ...more });

async function sidebar({ answers = {}, spaces = IDS, projects = PROJECTS, core = "mac-a" } = {}) {
  const calls = [];
  const exec = async (command, args) => {
    if (command !== "env") return { code: 1, stdout: "", stderr: "not a git repository" };
    assert.deepEqual(args.slice(0, 3), ["-u", "HC_TERMINAL_ID", HP]);
    const words = args.slice(3).join(" ");
    if (words === "project undo --next --json") return { code: 0, stderr: "", stdout: JSON.stringify({ next: {}, deleted: null }) };
    calls.push(words);
    const a = answers[words];
    if (a === undefined) throw new Error("not scripted: " + words);
    return a;
  };
  const view = await open({ window: world(spaces), projects, settings: {}, more: { exec } });
  view.lists.spaces.coreName = core;
  const ran = (name) => globalThis.fake.ran.filter(([n]) => n === name).map(([, a]) => a);
  let delivered = 0;
  const job = async (value) => {
    globalThis.fake.shared["projects-sidebar.menu"] = [{ ...value, at: Date.now() }];
    globalThis.fake.ran.push(["projects-sidebar.menu"]);
    for (const [n] of globalThis.fake.ran.filter(([x]) => x.startsWith("projects-sidebar.")).slice(delivered)) {
      delivered += 1;
      deliver(n.slice("projects-sidebar.".length));
      await view.settle();
    }
  };
  const open_ = (id) => {
    view.draw();
    view.lists.spaces.menu({ id, name: id });
    return ran("openOverlay").at(-1).props;
  };
  // what a card left for the sidebar, run as the sidebar runs it
  const pump = async () => {
    for (const [n] of globalThis.fake.ran.filter(([x]) => x.startsWith("projects-sidebar.")).slice(delivered)) {
      delivered += 1;
      deliver(n.slice("projects-sidebar.".length));
      await view.settle();
    }
  };
  return { ...view, calls, ran, job, pump, open_, toasts: () => ran("notify"), overlays: () => ran("openOverlay") };
}
const rows = (el) => el.all().filter((x) => /^to-/.test(x.arg("id") ?? "")).map((x) => x.text());

test("a space of a project offers Take out of it and the other projects; a space of none offers to add it", async () => {
  const view = await sidebar();
  const inA = view.open_("shop-api");
  assert.equal(inA.member, "Project A");
  assert.deepEqual(inA.to.map((p) => p.title), ["Project B"]);
  assert.equal(inA.project, undefined);
  const loose = view.open_("notes");
  assert.equal(loose.member, undefined);
  assert.equal(loose.project, true);
  assert.deepEqual(loose.to.map((p) => p.title), ["Project A", "Project B"]);
  globalThis.fake.shared["addons.off"] = ["projects"];
  assert.deepEqual(Object.keys(view.open_("notes")).sort(), ["tab", "target"]);
});

test("the submenu names the projects and New project…; a choice leaves a job for the sidebar", async () => {
  await sidebar();
  globalThis.fake.props = { overlay: "o1", view: "projects", space: "notes", to: [{ title: "Project A", colour: "#31c3b5" }] };
  const { ProjectsMenu } = await import("../../../mods/menu-tasks/projects-menu.js");
  const menu = new ProjectsMenu();
  menu.init({}, { focus_handle: () => ({ focus() {} }) });
  assert.deepEqual(rows(menu.draw()), ["Project A", "New project…"]);
  menu.choose(menu.rows()[0]);
  const [first] = globalThis.fake.shared["projects-sidebar.menu"];
  assert.deepEqual([first.action, first.project, first.args], ["join", "Project A", { id: "notes" }]);
  globalThis.fake.shared["projects-sidebar.menu"] = [];
  menu.choose(menu.rows()[1]);
  const [next] = globalThis.fake.shared["projects-sidebar.menu"];
  assert.deepEqual([next.action, next.project, next.args], ["newwith", undefined, { id: "notes" }]);
});

const ADD = "project add --json --dry-run -- Project B notes";
const DONE = "project add --json --yes -- Project B notes";

test("Add to a project with no lead concerned: at once, with Undo", async () => {
  const view = await sidebar({ answers: { [ADD]: answer({ ask: false, card: card("Add notes to Project B?", "Add") }), [DONE]: answer({ written: true, card: card("Add notes to Project B?", "Add") }) } });
  await view.job({ action: "join", project: "Project B", args: { id: "notes" } });
  assert.deepEqual(view.calls, [ADD, DONE]);
  assert.equal(view.overlays().length, 0);
  const [toast] = view.toasts();
  assert.deepEqual([toast.title, toast.body, toast.action.label], ["Added notes to Project B", "Its tabs stay.", "Undo"]);
});

test("Move to a project says Moved; with a lead concerned the card asks first and nothing is written", async () => {
  const move = "project add --json --dry-run -- Project B shop-api";
  const quiet = await sidebar({ answers: { [move]: answer({ ask: false, card: card("Move shop-api to Project B?", "Move") }), "project add --json --yes -- Project B shop-api": answer({ written: true, card: card("Move shop-api to Project B?", "Move") }) } });
  await quiet.job({ action: "join", project: "Project B", args: { id: "shop-api" } });
  assert.equal(quiet.toasts()[0].title, "Moved shop-api to Project B");
  const led = await sidebar({ answers: { [move]: answer({ ask: true, card: card("Move shop-api to Project B?", "Move") }) } });
  await led.job({ action: "join", project: "Project B", args: { id: "shop-api" } });
  assert.deepEqual(led.calls, [move]);
  assert.deepEqual(led.overlays().at(-1).props, { view: "project-plan", action: "add", changed: false, project: "Project B", args: { space: "shop-api", names: ["shop-api"] } });
});

test("Take out: at once when nothing is to be asked, the card when the lead's space leaves", async () => {
  const out = "project remove --json --dry-run -- Project A shop-api";
  const quiet = await sidebar({ answers: { [out]: answer({ ask: false, card: card("Take shop-api out of Project A?", "Take out") }), "project remove --json --yes -- Project A shop-api": answer({ written: true, card: card("Take shop-api out of Project A?", "Take out") }) } });
  await quiet.job({ action: "takeout", project: "Project A", args: { id: "shop-api" } });
  assert.equal(quiet.toasts()[0].title, "Took shop-api out of Project A");
  const lead = await sidebar({ answers: { [out]: answer({ ask: true, card: null, next_lead: { question: "Q", choices: [{ label: "Nobody", kind: "none" }], picked: null } }) } });
  await lead.job({ action: "takeout", project: "Project A", args: { id: "shop-api" } });
  assert.equal(lead.overlays().at(-1).props.view, "project-plan");
  assert.deepEqual(lead.calls, [out]);
});

test("New project… from a space's menu opens the dialog with that space ticked", async () => {
  const view = await sidebar();
  await view.job({ action: "newwith", args: { id: "notes" } });
  const dialog = await overlay(view.overlays().at(-1));
  await dialog.settle();
  assert.match(dialog.draw().text(), /1 chosen/);
  assert.equal(dialog.draw().get("new-space-notes").arg("bg"), "selected");
});

test("two spaces of one name and no name for this computer yet: nothing is guessed, a toast says to try again", async () => {
  const spaces = [{ id: "notes" }, { id: "vm-demo/sp1", name: "notes", machine: "vm-demo" }];
  const view = await sidebar({ spaces, core: null });
  for (const job of [{ action: "join", project: "Project B", args: { id: "notes" } }, { action: "make", args: { space: "notes" } }]) await view.job(job);
  assert.deepEqual(view.calls, []);
  assert.deepEqual(view.toasts().map((t) => t.title), ["Not yet", "Not yet"]);
});

test("the card asks who leads next, starts at nobody, and Apply runs what was picked; Now and After are drawn", async () => {
  const next = (picked) => ({ question: "Its Assistant leads Project A. Who leads after that?", choices: [{ label: "Nobody: Project A goes on without a lead", kind: "none" }, { label: "shop-api's Assistant", kind: "space", space: "shop-api" }], picked });
  const none = "project remove --json --dry-run --next-none -- Project A shop-site";
  const space = "project remove --json --dry-run --next-space=shop-api -- Project A shop-site";
  const lists = { now: [{ project: "a", title: "Project A", color: null }, { space: "shop-site", moving: true }], after: [{ space: "shop-site", moving: true, loose: true }] };
  const answers = {
    "project remove --json --dry-run -- Project A shop-site": answer({ ask: true, card: null, next_lead: next(null) }),
    [none]: answer({ ask: true, card: card("Take shop-site out of Project A?", "Take out"), next_lead: next({ kind: "none" }) }),
    [space]: answer({ ask: true, card: card("Take shop-site out of Project A?", "Take out", { rows: [["Starts", "shop-api's Assistant leads Project A."]], lists }), next_lead: next({ kind: "space", space: "shop-api" }) }),
    "project remove --json --yes --next-space=shop-api -- Project A shop-site": answer({ written: true, card: card("x", "Take out") }),
  };
  const view = await sidebar({ answers });
  const plan = await overlay({ props: { view: "project-plan", action: "remove", project: "Project A", args: { space: "shop-site" } } });
  await plan.settle();
  assert.match(plan.draw().text(), /Who leads after that\? Nobody: Project A goes on without a lead/);
  assert.deepEqual(view.calls, ["project remove --json --dry-run -- Project A shop-site", none]);
  plan.draw().get("card-next").click();
  plan.draw().get("card-next-1").click();
  await plan.settle();
  assert.match(plan.draw().text(), /shop-api's Assistant/);
  assert.match(plan.draw().get("card-now").text(), /^Now Project A shop-site/);
  assert.match(plan.draw().get("card-after").text(), /shop-site in No project/);
  plan.draw().get("card-apply").click();
  await plan.settle();
  await view.pump();
  assert.equal(view.calls.at(-1), "project remove --json --yes --next-space=shop-api -- Project A shop-site");
});

test("Up and Down on the card pick who leads next", async () => {
  const next = (picked) => ({ question: "Q", choices: [{ label: "Nobody", kind: "none" }, { label: "shop-api's Assistant", kind: "space", space: "shop-api" }], picked });
  const word = (flag) => `project remove --json --dry-run ${flag}-- Project A shop-site`;
  const answers = {
    [word("")]: answer({ ask: true, card: null, next_lead: next(null) }),
    [word("--next-none ")]: answer({ ask: true, card: card("Take?", "Take out"), next_lead: next({ kind: "none" }) }),
    [word("--next-space=shop-api ")]: answer({ ask: true, card: card("Take?", "Take out"), next_lead: next({ kind: "space", space: "shop-api" }) }),
  };
  const view = await sidebar({ answers });
  const plan = await overlay({ props: { view: "project-plan", action: "remove", project: "Project A", args: { space: "shop-site" } } });
  await plan.settle();
  const press = async (key) => {
    plan.draw().get("project-card").arg("on_key_down")({ key }, { notify() {}, stop_propagation() {} });
    await plan.settle();
  };
  await press("down");
  assert.match(plan.draw().get("card-next").text(), /shop-api/);
  await press("up");
  assert.match(plan.draw().get("card-next").text(), /Nobody/);
});

test("a worktree's row under its repo offers nothing of the projects", async () => {
  const view = await sidebar();
  view.draw();
  const spaces = view.lists.spaces;
  const rows = spaces.rowsNow.bind(spaces);
  spaces.rowsNow = () => rows().map((r) => (r.w.id === "shop-api" ? { ...r, tree: "mid" } : r));
  assert.deepEqual(Object.keys(view.open_("shop-api")).sort(), ["tab", "target"]);
});
