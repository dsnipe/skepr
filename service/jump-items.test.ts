// Jump (Ctrl+K) builds every space, task and artifact to search them: what Herdr knows is asked once for the lot, not
// once an item. Counted at 200 and 2000 artifacts and tasks, with nothing typed and with a search.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let calls: Record<string, number> = {};
const count = (name: string, out: unknown) => () => { calls[name] = (calls[name] ?? 0) + 1; return out; };
mock.module("herdr", () => fakeHerdr({
  spaces: count("spaces", [{ id: "sp1", folder: "/h/shop-site", machine: null, tabs: [], name: "shop-site" }]),
  agents: count("agents", []), terminals: count("terminals", []), panes: count("panes", []), machines: count("machines", []),
  home: count("home", "/h"), shared: count("shared", undefined), appHome: () => "/app", exec: async () => ({ code: 0, stdout: "", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { default: Jump } = await import("../mods/jump/main.js");

function jump(n: number) {
  const t: any = Object.create(Jump.prototype);
  t.repos = new Map();
  t.more = new Set();
  t.lists = new Map([["", [{ machine: null, folder: "/h/shop-site", slug: "shop", prefix: "SHOP", name: "shop-site",
    tasks: Array.from({ length: n }, (_, i) => ({ id: i + 1, title: `Task ${i}`, state: i % 2 ? "running" : "done", agents: [] })) }]]]);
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

test("Jump asks Herdr once for all its items, however many", () => {
  for (const q of ["", "report"]) {
    const small = ask(200, q), big = ask(2000, q);
    expect(big.calls).toEqual(small.calls);
    // shared state: one read a key (the icons, the sessions' leads, slots and names), not one an item
    for (const [name, n] of Object.entries(big.calls)) expect([name, n <= (name === "shared" ? 6 : 2)]).toEqual([name, true]);
  }
  // a task's space and an artifact's folder are still named as before
  const rows = ask(4, "").rows;
  expect(rows.find((r: any) => r.kind === "task").sub).toContain("shop-site");
  expect(rows.find((r: any) => r.kind === "artifact" && r.label === "Report 2").sub).toContain("~/other");
});
