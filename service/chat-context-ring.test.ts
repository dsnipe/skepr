// The window's context ring (SF-55): mods/chat ringPart, taken from its text and run with stand-in elements.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contextFill } from "../core/agents.js";

const src = readFileSync(join(import.meta.dir, "../mods/chat/main.js"), "utf8");
const body = /\n  ringPart\(t\) \{\n([\s\S]*?)\n  \}\n/.exec(src)![1];
// an element that keeps what was set on it, whatever the method
const el = (kind: string, arg?: string): any => {
  const made: any = { kind, arg, set: {} as Record<string, any[]>, kids: [] as any[] };
  const p: any = new Proxy(made, { get: (m, k: string) => (k in m ? m[k] : (...a: any[]) => {
    if (k === "child") m.kids.push(a[0]);
    else if (k === "when") { if (a[0]) a[1](p); }
    else m.set[k] = a;
    return p;
  }) });
  return p;
};
const ringPart = new Function("t", "contextFill", "div", "h_flex", "svg", "ROUND", body);
const t = { muted: "muted", working: "amber", blocked: "red", hover: "hover" };
const run = (c: any, self: any = {}) => ringPart.call({ current: () => c, width: 600, ...self }, t, contextFill,
  () => el("div"), () => el("row"), (path: string) => el("svg", path), 26);

test("no ring until the log says how full it is, or in a very narrow chat", () => {
  expect(run({ used: null, window: 200000 })).toEqual([]);
  expect(run({ used: 1000, window: 200000 }, { width: 320 })).toEqual([]);
});

test("the picture of its step, the level's colour, and its words to a screen reader", () => {
  for (const [used, step, color] of [[1000, 0, "muted"], [155000, 80, "amber"], [199000, 100, "red"]] as const) {
    const [ring] = run({ used, window: 200000 });
    expect(ring.kids[0].arg).toBe(`mods/chat/ring/${step}.svg`);
    expect(ring.kids[0].set.text_color).toEqual([color]);
    expect(existsSync(join(import.meta.dir, "..", ring.kids[0].arg))).toBe(true);
    expect(ring.kids.length).toBe(1);
    expect(ring.set.accessibility_label[0]).toContain("of context used");
  }
});

test("a press shows the percent and the tokens", () => {
  const self: any = { current: () => ({ used: 380000, window: 1000000 }), width: 600 };
  const [ring] = run(self.current(), self);
  expect(ring.kids.length).toBe(1);
  const [shown] = run(self.current(), { ringSaid: true });
  expect(shown.kids.length).toBe(2);
  expect(shown.kids[1].kids).toEqual(["38% · 380k of 1M"]);
});
