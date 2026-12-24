import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";

// What the sidebar still asks Git for: which repository a space is in. A worktree is listed under its main space, and the
// agents block is told each space's main space (views/spaces.js publishParents; views/agents.js "Grouped by main space").
const git = async (_program, args, { cwd }) => {
  if (cwd === "/f/plain") return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
  const top = args.includes("--show-toplevel");
  return { code: 0, stdout: (top ? cwd : "/f/main/.git") + "\n", stderr: "" };
};
const data = {
  spaces: [{ id: "wt", name: "feature" }, { id: "plain" }, { id: "main", name: "shop" }].map((s) => ({ ...s, tabs: [] })),
  agents: [], terminals: [], panes: [], slots: {},
};

test("a worktree space is listed under its main space, and the parents are published", async () => {
  const view = await open({ window: data, projects: "", more: { exec: git } });
  view.lists.spaces.checkNew(view.cx);
  await view.settle();
  assert.deepEqual(view.lists.spaces.ordered().map((r) => [r.w.id, Boolean(r.tree)]), [["plain", false], ["main", false], ["wt", true]]);
  view.lists.spaces.checkNew(view.cx);
  const parents = globalThis.fake.shared["projects-sidebar.space-parents"];
  assert.deepEqual(Object.keys(parents).sort(), ["main", "wt"]);
  assert.equal(parents.wt.label, "shop");
});

test("only rev-parse is asked of Git, and no other program is run but the machine reader and the task lists' read", async () => {
  const view = await open({ window: data, projects: "", more: { exec: git } });
  view.lists.spaces.checkNew(view.cx);
  await view.settle();
  // The machine reader (health and plan limits for the chats' meters, SF-119) is the one other program.
  const reader = ([, program, args]) => program === "python3" && args[0].endsWith("/mods/tasks/bin/herdr_task/machine.py");
  const all = globalThis.fake.asked.filter(([kind]) => kind === "exec");
  assert.ok(all.some(reader));
  // and the task lists' read (SF-160: what waits on the person), as the Tasks panel reads them
  const lists = ([, program, args]) => program === "sh" && args[1].includes("$SHEP_TASKS");
  const calls = all.filter((c) => !reader(c) && !lists(c));
  assert.ok(calls.length > 0);
  for (const [, program, args] of calls) assert.deepEqual([program, args[0]], ["git", "rev-parse"]);
});

test("'Grouped by main space' reads the parents the spaces block publishes, and never the key's old name", async () => {
  const agent = { address: "t1", space: "wt", tab: "x", pane: "p1", status: "idle", state: "live" };
  const view = await open({ window: { ...data, spaces: [{ id: "wt", tabs: [] }], agents: [agent] }, projects: "", settings: { combined: false } });
  const { shared } = globalThis.fake;
  shared["agents.sort"] = "parent";
  delete shared["projects-sidebar.space-parents"];
  shared["better-sidebar.space-parents"] = { wt: { key: "k", label: "from-the-old-key" } };
  assert.doesNotMatch(view.draw().text(), /from-the-old-key/);
  shared["projects-sidebar.space-parents"] = { wt: { key: "k", label: "from-the-new-key" } };
  assert.match(view.draw().text(), /from-the-new-key/);
});

// When a place is read again (views/spaces.js due), by a fake clock: the folder "/f/x" with one pane.
const space = { id: "x", folder: "/f/x", tabs: [{ id: "tx" }] };
const pane = (more = {}) => ({ pane: "p", tab: "tx", cwd: "/f/x", terminal: "t", branch: null, status: "idle", program: { shell: true }, ...more });
const KEY = JSON.stringify([null, "/f/x"]);
const spacesView = async () => {
  const view = await open({ window: { ...data, spaces: [] }, projects: "" });
  const s = view.lists.spaces;
  const now = Date.now();
  const due = (at, paneList = [pane()], list = [space]) => [...s.due(now + at, list, paneList)];
  const read = (info) => {
    s.git[KEY] = info;
    s.checked[KEY] = now;
  };
  return { s, due, read };
};
const repo = { repo: JSON.stringify([null, "/f/x/.git"]), linked: false };

test("a place is read when it is new, and not again by time alone", async () => {
  const { due, read } = await spacesView();
  assert.deepEqual(due(0), [KEY]);
  read(repo);
  assert.deepEqual(due(3600000), []);
});
test("a space that arrives at a folder another one had is read again", async () => {
  const { due, read } = await spacesView();
  due(0);
  read(repo);
  due(10, [], []);
  assert.deepEqual(due(20, [pane()], [{ ...space, id: "y" }]), [KEY]);
});
test("a folder that is no repository is read again when it gets a branch", async () => {
  const { due, read } = await spacesView();
  due(0);
  read(null);
  assert.deepEqual(due(2000), []);
  assert.deepEqual(due(500, [pane({ branch: "main" })]), []); // not within a second of the last read
  assert.deepEqual(due(2000, [pane({ branch: "main" })]), [KEY]);
});
test("a failed read is tried again after 15 s", async () => {
  const { s, due, read } = await spacesView();
  due(0);
  read(null);
  s.unsure.add(KEY);
  assert.deepEqual(due(14000), []);
  assert.deepEqual(due(16000), [KEY]);
});
test("a finished command reads the place again", async () => {
  const { due, read } = await spacesView();
  due(0);
  read(repo);
  assert.deepEqual(due(10, [pane({ program: { shell: false } })]), []);
  assert.deepEqual(due(20), [KEY]);
});
