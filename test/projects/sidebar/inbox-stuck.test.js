// The tab bar's reads (SF-177): a machine that never answers doesn't stop the later reads, and its tick can't stick.
import test from "node:test";
import assert from "node:assert/strict";
import "./fake/stand-ins.js";

const shared = {};
globalThis.fake = { shared, files: {}, read: [], terminals: [], panes: [], spaces: [], agents: [] };
const { startInbox } = await import("../../../mods/projects-sidebar/inbox.js");
const { startTick } = await import("../../../mods/tabs-tasks/tick.js");

const never = () => new Promise(() => {});
const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
const turn = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };
// timers by their period, run by hand
function window() {
  const every = new Map();
  return { every, cx: { spawn: (fn) => void fn(window().cx), sleep: never, timer: { every: (ms, fn) => void every.set(ms, fn), after() {} } } };
}

test("a machine that never answers doesn't stop the later reads", async () => {
  let title = "First";
  globalThis.fake.exec = (cmd, args) => {
    const all = args.join(" ");
    if (all.includes(".remote")) return ok("vm-demo\n");
    if (cmd === "python3") {
      if (all.includes("vm-demo")) return never();
      const groups = [{ folder: "/f/shop-site", name: "shop-site", tasks: [{ id: 1, ref: "#1", title, state: "running", needs: "question" }] }];
      return ok(`${Date.now()} ${Date.now()}\n${JSON.stringify(groups)}`);
    }
    return ok("[]");
  };
  const { cx, every } = window();
  startInbox(cx);
  await turn();
  assert.deepEqual(shared["inbox.tasks"].map((x) => x.title), ["First"]);
  title = "Second";
  const later = Date.now() + 121_000; // past the read's limit (one read at a time until then)
  const real = Date.now;
  Date.now = () => later;
  try {
    every.get(20000)(cx);
    await turn();
  } finally {
    Date.now = real;
  }
  assert.deepEqual(shared["inbox.tasks"].map((x) => x.title), ["Second"]);
});

test("a tick that never ends doesn't stop the later ones", async (t) => {
  let now = 1_000_000, ticks = 0;
  t.mock.method(Date, "now", () => now);
  globalThis.fake.exec = (cmd, args) => (args[0] === "tick" ? (ticks++, never()) : ok(""));
  const { cx, every } = window();
  startTick(cx);
  await turn();
  every.get(15000)(cx);
  await turn();
  assert.equal(ticks, 1, "one at a time");
  now += 151_000;
  every.get(15000)(cx);
  await turn();
  assert.equal(ticks, 2);
});
