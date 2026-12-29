import test from "node:test";
import assert from "node:assert/strict";
import { CONF, deliver, open } from "./fake/window.js";

// "Make it a project" and the name written in the list (SF-247, contract section 11): the real views on stand-ins, with a
// scripted hp. What is drawn and what hp is asked are told; whether Herdr's window really does it is not.
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const HP = "/home/p/.config/herdr-app/mods/projects-sidebar/bin/hp";
const PROJECTS = { version: 1, machine: "mac-a", projects: { blog: { title: "Blog", color: "copper", members: ["blog"] } }, names: {} };
const world = (ids, active) => {
  const at = ids.map((id, i) => ({ id, address: "t" + (i + 1) }));
  return {
    spaces: at.map((s) => ({ id: s.id, name: s.id, machine: null, active: s.id === active, tabs: [{ id: "tab-" + s.address, name: "Assistant" }] })),
    agents: at.map((s) => ({ address: s.address, space: s.id, tab: "tab-" + s.address, tab_name: "Assistant", pane: "p-" + s.address, status: "idle", focused: s.id === active, program: CLAUDE })),
    panes: at.map((s) => ({ pane: "p-" + s.address, tab: "tab-" + s.address })),
    terminals: at.map((s) => ({ address: s.address, state: "live", status: "idle", turn: 1, program: CLAUDE, labels: { "herdr.role": "coordinator" } })),
    slots: {},
    tab: "tab-t1",
  };
};
const said = (slug, more = {}) => ({ code: 0, stderr: "", stdout: JSON.stringify({ schema: 1, id: slug, plan: ["Plan: a change"], diff: ["+x"], changed: true, written: true, notes: [], change: "c", card: { title: "Do it?", button: "Do it", rows: [], toast: "Its tabs stay." }, ...more }) });
const next = (table) => ({ code: 0, stderr: "", stdout: JSON.stringify({ schema: 1, next: table, changes: Object.fromEntries(Object.entries(table).map(([slug, words]) => [slug, words === "make it a project" ? "c" : "other"])), deleted: null }) });

// answers: hp's words -> a result, or a function that may change the file and returns one.
async function sidebar({ projects = PROJECTS, answers = {}, ids = ["shop-site", "blog", "notes"], width, nexts = {} } = {}) {
  const calls = [];
  const exec = async (command, args) => {
    if (command !== "env") return { code: 1, stdout: "", stderr: "not a git repository" };
    assert.deepEqual(args.slice(0, 3), ["-u", "HC_TERMINAL_ID", HP]);
    const words = args.slice(3).join(" ");
    if (words === "project undo --next --json") return next(nexts);
    calls.push(words);
    const answer = answers[words];
    if (answer === undefined) throw new Error("not scripted: " + words);
    return typeof answer === "function" ? answer() : answer;
  };
  const view = await open({ window: world(ids, "shop-site"), projects, width, settings: {}, more: { exec, focused: { tab: "tab-t1", pane: "p-t1" } } });
  view.lists.spaces.coreName = "mac-a";
  const spaces = view.lists.spaces;
  let focused = 0;
  spaces.rowFocus = { focus: () => (focused += 1) };
  const ran = (name) => globalThis.fake.ran.filter(([n]) => n === name).map(([, a]) => a);
  const toasts = () => ran("notify");
  let delivered = 0;
  const runner = async () => {
    for (const [n] of globalThis.fake.ran.filter(([x]) => x.startsWith("projects-sidebar.")).slice(delivered)) {
      delivered += 1;
      assert.equal(deliver(n.slice("projects-sidebar.".length)), true);
      await view.settle();
    }
  };
  const list = () => view.draw().get("spaces-list");
  const input = () => (list().all().some((el) => String(el.arg("id") ?? "").startsWith("project-naming-")) ? { state: spaces.naming.input } : undefined);
  return { ...view, calls, ran, toasts, runner, list, input, spaces, focused: () => focused };
}
// What menu-tasks does for "Make it a project".
const make = async (view, id) => {
  globalThis.fake.shared["projects-sidebar.menu"] = [{ action: "make", args: { space: id }, at: Date.now() }];
  globalThis.fake.ran.push(["projects-sidebar.menu"]);
  await view.runner();
};
const withProject = (slug, title, members) => () => {
  const file = JSON.parse(globalThis.fake.files[CONF]);
  file.projects[slug] = { title, members };
  globalThis.fake.files[CONF] = JSON.stringify(file);
  return said(slug);
};
const NEW = "project new --from-space --json --yes --space=shop-site -- shop-site";
const made = () => ({ [NEW]: withProject("shop-site", "shop-site", ["shop-site"]) });
const type = async (view, text) => {
  const field = view.input();
  field.state.set_value(text);
  field.state.fire("submit");
  await view.runner();
};
const key = (el, name) => el.arg("on_key_down")({ key: name }, { notify() {}, stop_propagation() {} });
const rows = (view) => view.list().all().filter((el) => String(el.arg("id") ?? "").startsWith("space-shop-site")).map((el) => el.text());

test("the menu of a space of no project says so to the popup; a space of a project's and the add-on off don't", async () => {
  const view = await sidebar();
  const open_ = (id) => {
    view.draw();
    view.spaces.menu({ id, name: id });
    return view.ran("openOverlay").at(-1).props;
  };
  assert.equal(open_("shop-site").project, true);
  assert.equal(open_("blog").project, undefined);
  globalThis.fake.shared["addons.off"] = ["projects"];
  assert.equal(open_("shop-site").project, undefined);
});

test("one press: the project is made with the space's name, the name is written in the list, a toast has Undo", async () => {
  const view = await sidebar({ answers: made() });
  const before = rows(view);
  await make(view, "shop-site");
  assert.deepEqual(view.calls, [NEW]);
  assert.equal(view.input().state.value(), "shop-site");
  assert.deepEqual(view.input().state.selected_range(), { start: 0, end: 9 });
  assert.deepEqual(rows(view), before, "the space's row is as it was");
  const toast = view.toasts().at(-1);
  assert.equal(toast.title, "shop-site is a project now");
  assert.equal(toast.body, "Its tabs and tasks are unchanged");
  assert.equal(toast.action.label, "Undo");
  // nothing of the window's is touched: no tab, space, session or task command
  assert.deepEqual(globalThis.fake.ran.map(([n]) => n).filter((n) => !["notify", "projects-sidebar.menu"].includes(n)), []);
});

test("Enter names it as part of the making; the focus returns to the row", async () => {
  const RENAME = "project rename --naming --json --yes -- shop-site Project A";
  const view = await sidebar({ answers: { ...made(), [RENAME]: said("shop-site") } });
  await make(view, "shop-site");
  await type(view, "Project A");
  assert.deepEqual(view.calls, [NEW, RENAME]);
  assert.equal(view.input(), undefined);
  assert.equal(view.focused(), 1);
  assert.equal(view.toasts().length, 1, "the making's toast only");
});

test("Esc saves nothing and the focus returns to the row", async () => {
  const view = await sidebar({ answers: made() });
  await make(view, "shop-site");
  view.input().state.set_value("Other");
  key(view.list().all().find((el) => String(el.arg("id") ?? "") === "project-naming-shop-site"), "escape");
  await view.runner();
  assert.deepEqual(view.calls, [NEW]);
  assert.equal(view.input(), undefined);
  assert.equal(view.focused(), 1);
});

test("a name that is taken is said under the field, and hp is not asked", async () => {
  const view = await sidebar({ answers: made() });
  await make(view, "shop-site");
  await type(view, "blog");
  assert.deepEqual(view.calls, [NEW]);
  assert.match(view.list().text(), /There is already a Blog/);
  assert.ok(view.input());
});

test("a space named like a project gets a number after its name", async () => {
  const words = "project new --from-space --json --yes --space=blog-x -- blog-x 2";
  const view = await sidebar({
    ids: ["blog-x", "blog"],
    projects: { ...PROJECTS, projects: { blog: { title: "BLOG-X", members: ["blog"] } } },
    answers: { [words]: withProject("blog-x-2", "blog-x 2", ["blog-x"]) },
  });
  await make(view, "blog-x");
  assert.deepEqual(view.calls, [words]);
});

test("two spaces of one name: the space is given by its id", async () => {
  const words = "project new --from-space --json --yes --space=mac-a/w2 -- notes";
  const { toMake } = await import("../../../mods/projects-sidebar/project-menu.js");
  const spaces = [{ id: "w1", name: "notes" }, { id: "w2", name: "notes" }];
  // with the machine: hp reads a bare id as the first of that id among all machines
  const got = toMake(spaces, JSON.stringify(PROJECTS), "w2", "mac-a");
  assert.deepEqual([got.space, got.title], ["mac-a/w2", "notes"], words);
  assert.equal(toMake([...spaces, { id: "vm/w2", name: "notes" }], JSON.stringify(PROJECTS), "vm/w2", "mac-a").space, "vm/w2");
});

test("Rename of the project menu writes the name in the list, and the toast says it with Undo", async () => {
  const RENAME = "project rename --json --yes -- Blog Journal";
  const view = await sidebar({ answers: { [RENAME]: said("blog") } });
  globalThis.fake.shared["projects-sidebar.menu"] = [{ action: "name", project: "blog", args: {}, at: Date.now() }];
  globalThis.fake.ran.push(["projects-sidebar.menu"]);
  await view.runner();
  assert.equal(view.input().state.value(), "Blog");
  await type(view, "Journal");
  assert.deepEqual(view.calls, [RENAME]);
  assert.equal(view.toasts().at(-1).title, "Renamed Blog to Journal");
  assert.equal(view.toasts().at(-1).action.label, "Undo");
});

test("Undo of the making's toast takes it back at once while it is still the last change", async () => {
  const UNDO = "project undo --json --yes --id -- shop-site";
  const view = await sidebar({ answers: { ...made(), [UNDO]: said("shop-site") }, nexts: { "shop-site": "make it a project" } });
  await make(view, "shop-site");
  const action = view.toasts().at(-1).action.name;
  globalThis.fake.ran.push([action]);
  await view.runner();
  assert.deepEqual(view.calls, [NEW, UNDO]);
  assert.equal(view.ran("openOverlay").length, 0, "no card");
});
