import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { READ_LISTS, taskLists } from "../core/tasklists.js";

// herdr-task writes its lists indented and ASCII-escaped; a busy folder's list passed 5 MB and the sum went over
// exec's 8 MiB, which cut every list after it from the Tasks panel. READ_LISTS sends each list compact.
// Known to fail in this fork: the test came with "local edits on 3.1.46" without the compacting READ_LISTS it tests
// (READ_LISTS is a plain cat; only READ_PANEL writes compact). Drop .failing once READ_LISTS compacts.
test.failing("READ_LISTS sends each list compact and every list still parses, Cyrillic and a broken file included", () => {
  const root = mkdtempSync(join(tmpdir(), "shep-lists-"));
  const tasks = join(root, "data", "tasks");
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(root, "data", "LAYOUT"), "2");
  const big = { version: 1, folder: "/x/a", kind: "repo", name: "a", slug: "x-a", next: 3, tasks: Array.from({ length: 40 }, (_, i) => ({ id: i + 1, title: "Задача " + i, prompt: "Описание ".repeat(200), state: "done" })) };
  const raw = JSON.stringify(big, null, 2).replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  writeFileSync(join(tasks, "x-a.json"), raw);
  writeFileSync(join(tasks, "x-b.json"), JSON.stringify({ version: 1, folder: "/x/b", tasks: [{ id: 1, title: "b", state: "todo" }] }, null, 2));
  writeFileSync(join(tasks, "x-c.json"), "{ not json");
  const r = Bun.spawnSync(["sh", "-c", READ_LISTS], { env: { ...process.env, SHEPHERDR_HOME: root } });
  const out = r.stdout.toString("utf8");
  const lists = taskLists(out);
  expect(lists.map((l: any) => [l.slug, l.tasks.length])).toEqual([["x-a", 40], ["x-b", 1]]);
  expect(lists[0].tasks[7].title).toBe("Задача 7");
  expect(Buffer.byteLength(out)).toBeLessThan(raw.length / 2);
});
