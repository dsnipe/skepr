// New project's "Add a folder…" (SF-250, contract section 12): the folder's line, one thing at a time (it will be made, it cannot be
// made, it is on another machine), what "Create project" leaves for the tab bar, and what the sidebar writes once the space is there.
// The folder is looked at by the real shell script, in a throwaway folder; hp and the window are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver, open, overlay } from "./fake/window.js";
import { FOLDER_STATE } from "../../../core/newspace.js";

const HP = "/home/p/.config/herdr-app/mods/projects-sidebar/bin/hp";
const root = mkdtempSync(join(tmpdir(), "new-folder-"));
mkdirSync(join(root, "there"));
mkdirSync(join(root, "repo"));
mkdirSync(join(root, "locked"));
writeFileSync(join(root, "a-file"), "");
chmodSync(join(root, "locked"), 0o500);
test.after(() => {
  chmodSync(join(root, "locked"), 0o700);
  rmSync(root, { recursive: true, force: true });
});

const run = (args, path) => execFileSync("sh", ["-c", args, "x", path]).toString().trim();
const asRoot = process.getuid?.() === 0;

test("the folder's state, as the real shell says it", () => {
  assert.equal(run(FOLDER_STATE, join(root, "there")), "dir");
  assert.equal(run(FOLDER_STATE, join(root, "shop-app")), "missing");
  assert.equal(run(FOLDER_STATE, join(root, "a", "b", "c")), "missing");
  assert.equal(run(FOLDER_STATE, join(root, "a-file")), "file");
  assert.equal(run(FOLDER_STATE, join(root, "a-file", "under")), "file");
});
test("a folder under one that cannot be written", { skip: asRoot }, () => {
  assert.equal(run(FOLDER_STATE, join(root, "locked", "shop-app")), "denied");
});

const PROJECTS = { version: 1, machine: "mac-a", projects: { a: { title: "Project A", members: ["spA"] } } };
const win = (spaces, machines) => ({ spaces: spaces.map((s, i) => ({ machine: null, active: i === 0, tabs: [], ...s })), agents: [], panes: [], terminals: [], slots: {}, tab: null, ...(machines ? { machines } : {}) });
const ONE = [{ id: "spA", name: "shop-site", folder: "/nowhere/shop-site" }];
const answer = (more) => ({ code: 0, stderr: "", stdout: JSON.stringify({ schema: 1, id: "b", plan: ["Plan: x"], diff: ["+x"], changed: true, written: true, notes: [], card: { title: "?", rows: [], button: "Go", toast: "ok" }, ...more }) });

// The window with the dialog open. ran: what mkdir and git were asked to do, and where; the folder is looked at for real.
async function dialog({ spaces = ONE, machines, answers = {}, git = () => ({ code: 128, stdout: "", stderr: "not a git repository" }) } = {}) {
  const calls = [];
  const made = [];
  const exec = async (command, args, options = {}) => {
    if (command === "env") {
      const words = args.slice(3).join(" ");
      if (words === "project undo --next --json") return { code: 0, stderr: "", stdout: JSON.stringify({ next: {}, deleted: null }) };
      calls.push(words);
      if (answers[words] === undefined) throw new Error("not scripted: " + words);
      return answers[words];
    }
    if (command === "sh" && args[1] === FOLDER_STATE) return { code: 0, stdout: run(FOLDER_STATE, args[3]) + "\n", stderr: "" };
    if (command === "sh") return { code: 0, stdout: "/srv/home", stderr: "" };
    if (command !== "git" && command !== "mkdir") return { code: 1, stdout: "", stderr: "" };
    made.push({ command, args, on: options.on ?? null, cwd: options.cwd ?? null });
    if (command === "git") return args[0] === "rev-parse" ? git(options.cwd) : { code: 0, stdout: "", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const view = await open({ window: win(spaces, machines), projects: PROJECTS, settings: {}, more: { exec, hc: () => ({ code: 0, stderr: "", stdout: JSON.stringify({ machines: [{ name: "vm-demo", state: "connected" }] }) }) } });
  view.lists.spaces.coreName = "mac-a";
  const d = await overlay({ props: { view: "project-new", machine: "mac-a" } });
  await d.settle();
  const get = (id) => d.draw().get(id);
  const type = async (name, text) => {
    const input = name === "name" ? d.view.part.input : d.view.part.folder.input;
    input.set(text);
    input.fire("change");
    await d.settle();
  };
  const openFolder = async () => {
    get("add-folder").click();
    await d.settle();
  };
  const create = async () => {
    get("dialog-go").click();
    await d.settle();
  };
  const request = () => globalThis.fake.shared["newspace.createreq"];
  return { ...d, view_: view, calls, made, get, type, openFolder, create, request, note: () => get("folder-note")?.text(), dim: () => get("dialog-go").arg("opacity") === 0.5 };
}

test("typing the project's name does not look at the folder again", async () => {
  const d = await dialog();
  await d.openFolder();
  await d.type("folder", join(root, "shop-app"));
  let looked = 0;
  const { folder } = d.view.part;
  const check = folder.check.bind(folder);
  folder.check = (cx) => (looked++, check(cx));
  await d.type("name", "Sh");
  await d.type("name", "Shop");
  assert.equal(looked, 0);
  await d.type("folder", join(root, "shop-api"));
  assert.equal(looked, 1);
});
test("with no space open the dialog offers a folder alone", async () => {
  const d = await dialog({ spaces: [] });
  assert.match(d.draw().text(), /^New project Name What belongs in it none chosen Add a folder… makes a space for it No lead/);
  assert.equal(d.dim(), true);
});

test("the folder's row and field stand outside the list that scrolls, also with many spaces", async () => {
  const d = await dialog({ spaces: Array.from({ length: 30 }, (_, i) => ({ id: `sp${i}`, name: `site-${i}`, folder: `/nowhere/${i}` })) });
  await d.openFolder();
  await d.type("folder", "shop-app");
  assert.equal(d.get("picker-list").get("folder-note"), undefined);
  assert.equal(d.note(), "Type a full path, like ~/dev/shop-app");
});

test("a folder that is not there will be made, and Create leaves it to the tab bar with the project", async () => {
  const d = await dialog();
  await d.type("name", "Project B");
  await d.openFolder();
  await d.type("folder", join(root, "shop-app"));
  assert.equal(d.note(), "This folder doesn't exist. It will be created, as a git repo.");
  assert.match(d.draw().text(), /1 chosen/);
  assert.equal(d.dim(), false);
  assert.deepEqual(d.made.filter((c) => c.command === "mkdir"), []); // nothing before the button
  await d.create();
  assert.deepEqual(d.made.filter((c) => c.command === "mkdir").map((c) => c.args), [["-p", "--", join(root, "shop-app")]]);
  assert.deepEqual(d.made.filter((c) => c.command === "git" && c.cwd).map((c) => c.args[0]), ["init", "-c"]);
  const { at, ...request } = d.request();
  assert.deepEqual(request, { folder: join(root, "shop-app"), machine: null, icon: null, then: { action: "new", project: "Project B", args: { spaces: [], ids: [] }, ask: false } });
  assert.deepEqual(d.calls, []); // hp only once the space is there
});

test("no rights: the reason and what to do, nothing made, Create held back even with a space ticked", { skip: asRoot }, async () => {
  const d = await dialog();
  await d.type("name", "Project B");
  d.get("new-space-spA").click();
  await d.openFolder();
  await d.type("folder", join(root, "locked", "shop-app"));
  assert.equal(d.note(), "No permission to make this folder. Choose another place.");
  assert.equal(d.get("folder-note").arg("text_color"), "#ff0000");
  assert.equal(d.dim(), true);
  await d.create();
  assert.equal(d.request(), undefined);
  assert.deepEqual(d.calls, []);
  assert.deepEqual(d.made.filter((c) => c.command !== "git"), []);
});

test("a file in the way and a word that is no path are each said, one at a time", async () => {
  const d = await dialog();
  await d.openFolder();
  await d.type("folder", join(root, "a-file"));
  assert.equal(d.note(), "A file is in the way here. Choose another place.");
  await d.type("folder", "shop-app");
  assert.equal(d.note(), "Type a full path, like ~/dev/shop-app");
});

test("a folder on another machine is looked at and made there", async () => {
  const d = await dialog({ machines: [{ name: null, layout: "ready" }, { name: "vm-demo", layout: "ready" }] });
  await d.type("name", "Project B");
  await d.openFolder();
  assert.match(d.draw().text(), /Machine This computer/);
  d.get("folder-machine").fire("on_mouse_down", "left");
  d.get("folder-machine-1").fire("on_mouse_down", "left");
  await d.settle();
  await d.type("folder", join(root, "shop-app"));
  assert.match(d.draw().text(), /A lead can be picked once it has a space on this computer/);
  await d.create();
  assert.deepEqual([...new Set(d.made.filter((c) => c.command !== "git" || c.cwd).map((c) => c.on))], ["vm-demo"]);
  assert.equal(d.request().machine, "vm-demo");
});

test("with one machine there is no Machine choice", async () => {
  const d = await dialog();
  await d.openFolder();
  assert.doesNotMatch(d.draw().text(), /Machine/);
});

test("a folder outside git offers to make it a repo, and leaves it be when unticked", async () => {
  const d = await dialog();
  await d.type("name", "Project B");
  await d.openFolder();
  await d.type("folder", join(root, "there"));
  d.get("folder-repo").click();
  await d.create();
  assert.deepEqual(d.made.filter((c) => c.command !== "git" || c.args[0] !== "rev-parse"), []);
});

test("a folder that is a space already takes that space: no second one", async () => {
  const d = await dialog({ spaces: [...ONE, { id: "spB", name: "shop-api", folder: join(root, "repo") }], git: () => ({ code: 0, stdout: "true\n", stderr: "" }), answers: { "project new --json --yes --space=shop-api -- Project B": answer({}) } });
  await d.type("name", "Project B");
  await d.openFolder();
  await d.type("folder", join(root, "repo"));
  assert.equal(d.note(), "shop-api is open on this folder already, so no new space is made.");
  assert.match(d.draw().text(), /1 chosen/);
  await d.create();
  assert.equal(d.request(), undefined);
});

// What the tab bar leaves once the space is made (coordinator.js makeSpaceAsked), run as the sidebar runs it.
async function job(d, value) {
  globalThis.fake.shared["projects-sidebar.menu"] = [{ ...value, at: Date.now() }];
  deliver("menu");
  await d.settle();
}

test("once the space is there the project is written, and the toast says Undo keeps the folder and its space", async () => {
  const words = "project new --json --yes --space=shop-app -- Project B";
  const d = await dialog({ spaces: [...ONE, { id: "spN", name: "shop-app", folder: "/nowhere/shop-app" }], answers: { [words]: answer({}) } });
  await job(d, { action: "new", project: "Project B", args: { spaces: [] }, space: "spN", ask: false });
  assert.deepEqual(d.calls, [words]);
  const [toast] = globalThis.fake.ran.filter(([n]) => n === "notify").map(([, n]) => n);
  assert.deepEqual([toast.title, toast.body, toast.action.label], ["Created Project B", "Undo keeps the folder and its space", "Undo"]);
});

test("a new space named like a ticked one: both go to hp by their ids, worded once the new one shows", async () => {
  const words = "project new --json --yes --space=mac-a/spA --space=mac-a/spN -- Project B";
  const d = await dialog({ spaces: [...ONE, { id: "spN", name: "shop-site", folder: "/nowhere/other" }], answers: { [words]: answer({}) } });
  await job(d, { action: "new", project: "Project B", args: { spaces: ["shop-site"], ids: ["spA"] }, space: "spN", ask: false });
  assert.deepEqual(d.calls, [words]);
});

test("a ticked space gone meanwhile: nothing is written, and the toast says so", async () => {
  const d = await dialog({ spaces: [{ id: "spN", name: "shop-app", folder: "/nowhere/shop-app" }] });
  await job(d, { action: "new", project: "Project B", args: { spaces: ["shop-site"], ids: ["spA"] }, space: "spN", ask: false });
  assert.deepEqual(d.calls, []);
  assert.match(globalThis.fake.ran.filter(([n]) => n === "notify").at(-1)[1].body, /A space you ticked is gone/);
});

test("a folder whose open space cannot be taken says why, under a taken name too, and nothing is added without it", async () => {
  const d = await dialog({ spaces: [...ONE, { id: "spB", name: "shop-api", folder: join(root, "repo") }, { id: "spH", name: "", folder: join(root, "there") }] });
  await d.type("name", "Project A");
  d.get("new-space-spB").click();
  await d.openFolder();
  await d.type("folder", join(root, "there"));
  assert.equal(d.note(), "A space is open on this folder and can't be taken.");
  d.get("dialog-add-to").click();
  await d.settle();
  assert.deepEqual(d.calls, []);
  assert.equal(d.request(), undefined);
});

test("a folder that was refused is asked again when Create is pressed", { skip: asRoot }, async () => {
  const d = await dialog();
  await d.type("name", "Project B");
  await d.openFolder();
  const late = join(root, "locked", "later");
  await d.type("folder", late);
  chmodSync(join(root, "locked"), 0o700);
  await d.create();
  chmodSync(join(root, "locked"), 0o500);
  assert.equal(d.note(), "This folder doesn't exist. It will be created, as a git repo.");
});

test("with a lead concerned the card asks before anything is written", async () => {
  const d = await dialog({ spaces: [...ONE, { id: "spN", name: "shop-app", folder: "/nowhere/shop-app" }] });
  await job(d, { action: "new", project: "Project B", args: { spaces: ["shop-site"], ids: ["spA"] }, space: "spN", ask: true });
  assert.deepEqual(d.calls, []);
  const card = globalThis.fake.ran.filter(([n]) => n === "openOverlay").at(-1)[1].props;
  assert.deepEqual([card.view, card.action, card.args.spaces], ["project-plan", "new", ["shop-site", "shop-app"]]);
});

test("the sidebar publishes the projects' titles for New space's Project field", async () => {
  const d = await dialog();
  await d.view_.reread();
  d.view_.draw();
  d.view_.lists.spaces.checkNew(d.view_.cx);
  assert.deepEqual(globalThis.fake.shared["projects-sidebar.titles"], ["Project A"]);
});
