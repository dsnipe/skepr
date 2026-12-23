import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// a throwaway app home
process.env.HERDR_APP_HOME = mkdtempSync(join(tmpdir(), "shep-task-colour-"));
const { Compat } = await import("./compat.ts");

// SF-41: a task's colour is its list's space's, from the window's shared "space.colors"
test("a task carries its space's sidebar colour, by machine and folder; none when unset", () => {
  const c = new Compat() as any;
  c.shared = { value: (k: string) => (k === "space.colors" ? { sp1: "ansi6", "vm/sp2": "#123456" } : undefined), set: async () => {} };
  const space = (id: string, machine: string | null, folder: string) => ({ id, machine, folder, name: id, tabs: [] });
  const row = (id: number, machine: string | null, folder: string) => ({ section: "todo", ref: `T-${id}`, machine, folder, slug: "x", id, title: "t" });
  const got = c.snapshot({ host: "mini", user: "me", machines: [], sections: [], spaces: [space("sp1", null, "/a"), space("vm/sp2", "vm", "/a"), space("sp3", null, "/c")],
    rows: [row(1, null, "/a"), row(2, "vm", "/a"), row(3, null, "/c"), row(4, null, "/d")] }).tasks;
  expect(got.map((t: any) => t.colour)).toEqual(["#22a99a", "#123456", undefined, undefined]);
});
