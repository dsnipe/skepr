// Jump builds every space, task and artifact to search them: what Herdr knows is asked once for the lot, not
// once an item. Counted at 200 and 2000 artifacts and tasks, with nothing typed and with a search.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built as built_elements, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

let calls: Record<string, number> = {};
let terms: any[] = [], artsOut = "";
const count = (name: string, out: unknown) => () => { calls[name] = (calls[name] ?? 0) + 1; return out; };
mock.module("herdr", () => fakeHerdr({
  theme: () => ({}), spaces: count("spaces", [{ id: "sp1", folder: "/h/shop-site", machine: null, tabs: [], name: "shop-site" }]),
  agents: count("agents", []), terminals: () => { calls.terminals = (calls.terminals ?? 0) + 1; return terms; }, panes: count("panes", []), machines: count("machines", []),
  home: count("home", "/h"), shared: count("shared", undefined), appHome: () => "/app", exec: async (_cmd: string, args: string[]) => ({ code: 0, stdout: args[1].includes("SHEP_ARTIFACTS") ? artsOut : "", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { default: Jump } = await import("../mods/jump/main.js");

function jump(n: number) {
  const t: any = Object.create(Jump.prototype);
  t.repos = new Map();
  t.more = new Set();
  t.lists = new Map([["", [{ machine: null, folder: "/h/shop-site", slug: "shop", prefix: "SHOP", name: "shop-site",
    tasks: Array.from({ length: n }, (_, i) => ({ id: i + 1, title: `Task ${i}`, state: i % 2 ? "running" : "done", agents: [] })).concat({ id: n + 1, title: "Later", state: "queued", agents: [] }) }]]]);
  t.arts = new Map([["", Array.from({ length: n }, (_, i) => ({ id: `a${i}`, title: `Report ${i}`, at: i, machine: null, folder: i % 2 ? "/h/shop-site" : "/h/other" }))]]);
  return t;
}
// The clock stands still while it asks: inRender() keeps its copies for 250 ms only, which a loaded machine can exceed.
const ask = (n: number, q: string) => {
  const t = jump(n);
  calls = {};
  const real = Date.now, at = real();
  Date.now = () => at;
  try { const rows = t.rows(q); return { rows, calls: { ...calls } }; } finally { Date.now = real; }
};

// How often the query itself is split while the rows are made (once for each way it could have been typed).
function reads(q: string, fn: () => void) {
  const split = String.prototype.split;
  const typed = new Set([q, "кузщке"]); // "report", and as the other layout would have typed it
  let n = 0;
  String.prototype.split = function (this: string, ...args: any[]) {
    if (typed.has(String(this))) n++;
    return (split as any).apply(this, args);
  } as any;
  try { fn(); } finally { String.prototype.split = split; }
  return n;
}

test("the query is read once a search, not once a row", () => {
  // named sessions too: their rows are matched and ranked by core/search.js
  terms = Array.from({ length: 30 }, (_, i) => ({ address: `t${i}`, state: "live", program: { name: "Claude Code", key: "claude" }, labels: { "herdr.own-role": `Report ${i}` } }));
  try {
    for (const n of [20, 2000]) {
      const t = jump(n);
      let rows: any[] = [];
      // once for all the rows, whatever their number: each way it could have been typed is split into words, and once
      // more as a whole name
      expect(reads("report", () => (rows = t.rows("report")))).toBe(4);
      expect(rows.find((r: any) => r.key === "h:open").count).toBe(30);
    }
  } finally { terms = []; }
});

test("a task's status is worked out once, and never for a done or a queued one; the headings count every match", () => {
  const t = jump(100); // half running, half done
  let asked = 0;
  const status = t.status.bind(t);
  t.status = (...a: any[]) => (asked++, status(...a));
  const rows = t.rows("task");
  expect(asked).toBe(50);
  expect(rows.find((r: any) => r.key === "h:need").count).toBe(50);
  expect(rows.find((r: any) => r.key === "more:need").count).toBe(42);
  // done ones are one folded line, and no row of them is made until it opens
  expect(rows.find((r: any) => r.key === "fold:done").count).toBe(50);
  expect(rows.filter((r: any) => r.kind === "task")).toHaveLength(8);
  t.more.add("need");
  t.opened = true;
  const all = t.rows("task").filter((r: any) => r.kind === "task");
  expect(all).toHaveLength(58);
});

test("the words a row is found by are kept between keys, and made again after a read", async () => {
  const t = jump(4);
  Object.assign(t, { ver: 0, loading: new Set(), listFiles: new Map() });
  t.rows("t");
  const first = t.indexed;
  t.rows("ta");
  expect(t.indexed).toBe(first);
  // the read ends each registry with the record separator
  artsOut = JSON.stringify({ folder: "/h/shop-site", artifacts: [{ id: "n1", title: "Deploy notes", at: 1 }] }) + "\n" + String.fromCharCode(30) + "\n";
  try { await t.read({ notify() {} }, null); } finally { artsOut = ""; }
  expect(t.rows("deploy").filter((r: any) => r.kind === "artifact").map((r: any) => r.label)).toEqual(["Deploy notes"]);
});

test("up and down draw the same rows again, without searching again", () => {
  const t = jump(20);
  let built = 0;
  const build = t.build.bind(t);
  t.build = (q: string) => (built++, build(q));
  t.input = { value: () => "report" };
  t.scroll = { scroll_to_item() {} };
  t.loading = new Set();
  const cx = { notify() {} };
  const keys: any[] = [];
  const press = (key: string) => keys.at(-1)({ key, modifiers: {} }, { ...cx, stop_propagation() {} });
  const draw = () => {
    built_elements.length = 0;
    t.render(cx);
    keys.push(handler(byId("jump")!, "on_key_down"));
  };
  draw();
  press("down");
  draw();
  expect(built).toBe(1);
  draw(); // anything else that draws it again (news from Herdr) searches again
  expect(built).toBe(2);
});

test("Jump asks Herdr once for all its items, however many", () => {
  for (const q of ["", "report"]) {
    const small = ask(200, q), big = ask(2000, q);
    expect(big.calls).toEqual(small.calls);
    // shared state: one read a key (the icons, the sessions' leads, slots and names, the panel's rows and the add-ons off), not one an item
    for (const [name, n] of Object.entries(big.calls)) expect([name, n <= (name === "shared" ? 9 : 2)]).toEqual([name, true]);
  }
  // a task's space and an artifact's folder are still named as before
  const rows = ask(4, "").rows;
  expect(rows.find((r: any) => r.kind === "task").sub).toContain("shop-site");
  expect(rows.some((r: any) => r.kind === "fold")).toBe(false);
  expect(rows.find((r: any) => r.kind === "artifact" && r.label === "Report 2").sub).toContain("~/other");
});
