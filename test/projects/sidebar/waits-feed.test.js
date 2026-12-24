// The feed behind a project row's number (SF-177): a read that hangs, fails or is cut off by Herdr must not stop the
// later ones, a late answer must not overwrite a newer one, and old lists give no number.
import test from "node:test";
import assert from "node:assert/strict";
import "./fake/stand-ins.js";

globalThis.fake = { shared: {}, files: {}, read: [] }; // dirs.js asks for the home folder as it loads
const { WaitsFeed, countByProject } = await import("../../../mods/projects-sidebar/waits.js");

const PROJECTS = JSON.stringify({ version: 1, projects: { "project-a": { members: ["w1"] } }, folders: { w1: "/f/shop-site" } });
const out = (state, at) => `shop-site.json\t${at}\n${JSON.stringify({ folder: "/f/shop-site", name: "shop-site", tasks: [{ id: 1, title: "Invented", state, status: state }] })}\n@@herdr-task-list@@\n`;
const ok = (stdout) => ({ code: 0, stdout, stderr: "" });

// A window with nothing live; `reads` answers each read of the lists in turn.
function open(reads, { machines = [], files = {} } = {}) {
  globalThis.fake = { spaces: [], agents: [], terminals: [], panes: [], machines, shared: {}, files, read: [], exec: () => reads.shift()() };
  const feed = new WaitsFeed();
  feed.on = () => true; // start() sets it; these call read() and update() themselves
  return feed;
}
const numbers = (feed) => (feed.update(), countByProject(feed.now ?? [], PROJECTS).get("project-a") ?? 0);
const clock = (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  return (ms) => (now += ms);
};
const never = () => new Promise(() => {});

test("a read that never settles stops no later one", async (t) => {
  const wait = clock(t);
  const feed = open([() => ok(out("ready", 1)), never, () => ok(out("done", 2))]);
  await feed.read();
  assert.equal(numbers(feed), 1);
  feed.read(); // hangs
  assert.equal(await feed.read(), false, "one read at a time while it has time");
  wait(46_000);
  assert.equal(await feed.read(), true);
  assert.equal(numbers(feed), 0);
});

test("a late answer never overwrites a newer one", async (t) => {
  const wait = clock(t);
  let answer;
  const feed = open([() => new Promise((r) => (answer = r)), () => ok(out("done", 2))]);
  const slow = feed.read();
  wait(46_000);
  await feed.read();
  answer(ok(out("ready", 1)));
  assert.equal(await slow, false);
  assert.equal(numbers(feed), 0);
});

test("lists not read for a while give no number, and the next read brings it back", async (t) => {
  const wait = clock(t);
  const fail = () => ({ code: 1, stdout: "", stderr: "no" });
  const feed = open([() => ok(out("ready", 1)), fail, () => ok(out("ready", 1))]);
  await feed.read();
  wait(60_000);
  await feed.read();
  assert.equal(numbers(feed), 1, "one failed read keeps the lists last read");
  wait(31_000);
  assert.equal(numbers(feed), 0);
  await feed.read();
  assert.equal(numbers(feed), 1);
});

test("a machine whose cache read hangs holds up neither this computer's lists nor its own for good", async (t) => {
  const wait = clock(t);
  const path = "/home/p/.config/herdr-app/data/list-all/m-vm-demo.json";
  const cache = () => `${Date.now() - 100} ${Date.now()}\n${JSON.stringify([{ folder: "/f/shop-site", name: "shop-site", tasks: [{ id: 2, key: "shop-site#2", title: "Invented", state: "ready", status: "ready" }] }])}`;
  const feed = open([() => ok(""), () => ok(out("ready", 1)), () => ok(out("ready", 1))], { machines: [{ name: "vm-demo", layout: "ready" }] });
  Object.defineProperty(globalThis.fake.files, path, { get: cache, configurable: true });
  await feed.read();
  assert.equal(feed.lists().length, 1);
  Object.defineProperty(globalThis.fake.files, path, { get: never, configurable: true });
  feed.read(); // the machine's read hangs
  await new Promise((r) => setImmediate(r));
  assert.ok(feed.lists().some((l) => !l.machine), "this computer's lists were read meanwhile");
  wait(91_000);
  assert.ok(!feed.lists().some((l) => l.machine), "old lists of a connected machine aren't counted");
  Object.defineProperty(globalThis.fake.files, path, { get: cache, configurable: true });
  await feed.read();
  assert.ok(feed.lists().some((l) => l.machine === "vm-demo"));
});
