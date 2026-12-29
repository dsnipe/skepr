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

// SF-284: the space's folder was renamed after it was made, and two spaces share another folder
test("a task goes by its own space: its place, name and colour; else by its folder", () => {
  const c = new Compat() as any;
  c.shared = { value: (k: string) => (k === "space.colors" ? { sp2: "ansi6" } : undefined), set: async () => {} };
  const space = (id: string, folder: string, name: string) => ({ id, machine: null, folder, name, tabs: [] });
  const row = (id: number, folder: string, sp?: string) => ({ section: "queued", ref: `T-${id}`, machine: null, folder, slug: "x", id, title: "t", list: "new-name", ...(sp ? { space: sp } : {}) });
  const got = c.snapshot({ host: "mini", user: "me", machines: [], sections: [], spaces: [space("sp1", "/old-name", "Project A"), space("sp2", "/old-name", "Project B")],
    rows: [row(1, "/new-name", "sp1"), row(2, "/new-name", "sp2"), row(3, "/old-name"), row(4, "/new-name")] }).tasks;
  expect(got.map((t: any) => [t.place, t.listName, t.colour])).toEqual([["sp1", "Project A", undefined], ["sp2", "Project B", "#22a99a"], ["sp1", "Project A", undefined], ["", "new-name", undefined]]);
});

test("SF-284: a space whose folder is no more says so, on any machine", () => {
  const space = (id: string, machine: string | null, folder: string) => ({ id, machine, folder, name: id, tabs: [] });
  const got = (new Compat() as any).snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [space("sp1", null, "/a"), space("vm/sp2", "vm", "/b"), space("sp3", null, "/c")],
    gone: [":/a", "vm:/b"] }).places.filter((p: any) => p.gone).map((p: any) => p.id);
  expect(got).toEqual(["sp1", "vm/sp2"]);
});
