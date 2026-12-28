import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean, FIELDS, TABS, lines, sinceDelete, APPEND, CAP, DELETE, DELETED_AT } from "./usage.js";

test("keeps kinds, ids, counts and times; drops words and unknown fields", () => {
  const e = clean({ kind: "send", from: "phone", n: 2, text: "my secret plan", task: "SHEP-7", at: 5 }, 10);
  expect(e).toEqual({ at: 5, kind: "send", from: "phone", n: 2, task: "SHEP-7" });
  // a field holding words (spaces), or a value that isn't a count, is dropped
  expect(clean({ kind: "act", from: "web", type: "rename to Big Plans", ms: -3, status: "500" }, 10)).toEqual({ at: 10, kind: "act", from: "web" });
  expect(clean({ kind: "view", from: "window", view: "settings", section: "agents", space: "sp1", ms: 1200 }, 10))
    .toEqual({ at: 10, kind: "view", from: "window", view: "settings", section: "agents", space: "sp1", ms: 1200 });
});

// SF-261: the promise of docs/insights.md ("never your words, names or paths"), field by field.
test("every field there is, and what of a value gets through: no words, paths, machine names or titles", () => {
  expect(Object.keys(FIELDS)).toEqual(["view", "space", "task", "tab", "artifact", "section", "type", "key", "ms", "n", "status"]);
  const kept = (field, v) => clean({ kind: "act", from: "web", [field]: v }, 10)[field];
  // another machine's ids begin with its name; an artifact's is its title's words; a machine's setting ends with its name
  expect(kept("space", "vm-demo/sp1")).toBe("sp1");
  expect(kept("task", "vm-demo:SHOP-2")).toBe("SHOP-2");
  expect(kept("tab", "vm-demo/tb3")).toBe("tb3");
  expect(kept("artifact", "shop-launch-plan-3f2a")).toBe("3f2a");
  expect(kept("key", "machine.home@vm-demo")).toBe("machine.home");
  const text = ["fix the login page", "/srv/demo/dev/shop", "~/dev/shop", "src/pay.ts", "https://shop.test/a", "demo@example.com", "C:\\dev\\shop", "оплата", "a\nb", "", "x".repeat(61), { a: 1 }, ["a"], 7, true, null];
  for (const field of ["view", "section", "type"]) for (const v of text) expect([field, v, kept(field, v)]).toEqual([field, v, undefined]);
  for (const field of ["task", "artifact"]) for (const v of [...text, "shop", "Shop launch plan"]) expect([field, v, kept(field, v)]).toEqual([field, v, undefined]);
  // a space named in a link ("vm-demo/shop"), a machine's place, a file: only Herdr's ids and the web app's own tabs get through
  for (const field of ["space", "tab"]) for (const v of [...text, "shop", "vm-demo/shop", "p:vm-demo:shop", "m:vm-demo", "vm-demo/sport", "all"]) expect([field, v, kept(field, v)]).toEqual([field, v, undefined]);
  expect(kept("space", "vm-demo/sp21d8c906a47eac49bd1ce8a5d87ad1e3")).toBe("sp21d8c906a47eac49bd1ce8a5d87ad1e3");
  for (const v of TABS) expect([kept("tab", v), kept("space", v)]).toEqual([v, undefined]);
  for (const v of ["fix the login page", "/srv/demo", "src/pay.ts", ""]) expect(kept("key", v)).toBeUndefined();
  for (const field of ["ms", "n", "status"]) for (const v of ["7", 1.5, -1, NaN]) expect(kept(field, v)).toBeUndefined();
  // a line has nothing but these fields, at, kind and from
  const all = Object.fromEntries([...Object.keys(FIELDS), "text", "title", "prompt", "folder", "machine", "value", "why"].map((k) => [k, "one"]));
  expect(Object.keys(clean({ ...all, kind: "act", from: "web" }, 10)).sort()).toEqual(["at", "from", "key", "kind", "section", "type", "view"]);
});

test("every panel the web app opens on a task is a tab the log knows", () => {
  const plugins = new URL("../web/plugins/", import.meta.url).pathname;
  const ids = readdirSync(plugins).map((d) => join(plugins, d, "client.tsx")).filter(existsSync)
    .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/taskPanel\.push\(\{ id: '([^']+)'/g)].map((m) => m[1]));
  expect(ids).toContain("browser");
  expect(ids.filter((x) => !TABS.includes(x))).toEqual([]);
});

test("an unknown kind or surface is no event; an ask may have no surface", () => {
  expect(clean({ kind: "keystroke", from: "web" })).toBeNull();
  expect(clean({ kind: "view", from: "elsewhere" })).toBeNull();
  expect(clean({ kind: "ask", type: "plan", ms: 4000 }, 9)).toEqual({ at: 9, kind: "ask", type: "plan", ms: 4000 });
  expect(clean(null)).toBeNull();
});

test("lines: one JSON object per line; a time from the future is now", () => {
  const text = lines([{ kind: "feature", from: "web", type: "dictation", at: 99_999_999 }, { kind: "nope" }], 1000);
  expect(text).toBe('{"at":1000,"kind":"feature","from":"web","type":"dictation"}\n');
  expect(lines("not a list")).toBe("");
});

test("the window's append: creates the folder, appends, and turns a full log into the one old file", () => {
  const d = join(mkdtempSync(join(tmpdir(), "usage-")), "skepr");
  const run = (text, cap = CAP) => Bun.spawnSync(["sh", "-c", APPEND, "usage", d, text, String(cap)]);
  run('{"a":1}\n');
  run('{"a":2}\n');
  expect(readFileSync(join(d, "usage.jsonl"), "utf8")).toBe('{"a":1}\n{"a":2}\n');
  expect((statSync(join(d, "usage.jsonl")).mode & 0o777).toString(8)).toBe("600");
  expect((statSync(d).mode & 0o777).toString(8)).toBe("700");
  run('{"a":3}\n', 5);
  expect(readFileSync(join(d, "usage.1.jsonl"), "utf8")).toBe('{"a":1}\n{"a":2}\n');
  expect(readFileSync(join(d, "usage.jsonl"), "utf8")).toBe('{"a":3}\n');
  expect((statSync(join(d, "usage.1.jsonl")).mode & 0o777).toString(8)).toBe("600");
  // words with quotes and $ go in as they are, never run
  run('{"x":"$(touch pwned)"}\n');
  expect(existsSync(join(d, "pwned"))).toBe(false);
});

test("Delete on a machine: both files go, and its moment is marked for late batches", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-home-"));
  const d = join(home, ".herdr", "shepherdr");
  Bun.spawnSync(["sh", "-c", APPEND, "usage", d, '{"a":1}\n', String(CAP)]);
  writeFileSync(join(d, "usage.1.jsonl"), "old\n");
  // a throwaway HOME for this shell line only
  Bun.spawnSync(["sh", "-c", DELETE], { env: { HOME: home, PATH: process.env.PATH } });
  expect(existsSync(join(d, "usage.jsonl")) || existsSync(join(d, "usage.1.jsonl"))).toBe(false);
  expect(existsSync(join(d, "usage.deleted"))).toBe(true);
  // its time, as the window reads it before it notes a timed view
  const secs = Number(Bun.spawnSync(["sh", "-c", DELETED_AT, "usage", d]).stdout.toString().trim());
  expect(Math.abs(secs * 1000 - statSync(join(d, "usage.deleted")).mtimeMs)).toBeLessThan(1000);
  expect(Bun.spawnSync(["sh", "-c", DELETED_AT, "usage", join(home, "none")]).stdout.toString()).toBe("");
});

test("after a Delete: older events go, a view across it keeps only its time after it", () => {
  expect(sinceDelete({ kind: "act", at: 900 }, 1000)).toBeNull();
  expect(sinceDelete({ kind: "view", at: 1500, ms: 4000 }, 1000)).toEqual({ kind: "view", at: 1500, ms: 500 });
  expect(sinceDelete({ kind: "view", at: 1500, ms: 200 }, 1000)).toEqual({ kind: "view", at: 1500, ms: 200 });
  expect(sinceDelete({ kind: "view", at: 1500, ms: 4000 }, 0)).toEqual({ kind: "view", at: 1500, ms: 4000 });
});
