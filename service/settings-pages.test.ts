// The web app's Settings pages (service/settings-pages.ts, SF-263): the service's rows on the window's pages, in its order,
// the rare ones folded, and each still set by the key it always had.
import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const file = join(mkdtempSync(join(tmpdir(), "skepr-pages-")), "settings.json");
process.env.HERDR_TASK_SETTINGS = file;
const { Settings } = await import("./settings.ts");
const { pages } = await import("./settings-pages.ts");
const C: any = await import("../core/settings.js");
const site = { id: "sp-site", name: "shop-site", machine: null, folder: "/work/shop-site" };
let s: InstanceType<typeof Settings>;
const kept = () => JSON.parse(readFileSync(file, "utf8"));
const start = (cfg: unknown) => { writeFileSync(file, JSON.stringify(cfg)); s = new Settings(); (s as any).file = file; s.start(); };
const all = () => pages(s.sections({ on: true, link: "https://box.example/skepr/", why: null } as any, [site], ["vm-demo"], "box"));
const page = (name: string, level = "all") => all().find((p) => p.name === name && (p.level ?? "all") === level)!;
const keys = (name: string, level?: string) => page(name, level).rows.map((r) => r.key);
const row = (name: string, key: string, level?: string) => page(name, level).rows.flatMap((r) => [r, ...(r.parts ?? [])]).find((r) => r.key === key)!;
beforeEach(() => start({}));

test("Tasks: the window's rows and order, the rare ones folded", () => {
  expect(keys("Tasks")).toEqual(C.PAGES.tasks.groups.flatMap((g: any) => g.keys).concat(C.PAGES.tasks.advanced));
  expect(page("Tasks").rows.filter((r) => r.fold).map((r) => r.key)).toEqual(C.PAGES.tasks.advanced);
  expect(page("Tasks").folded).toEqual({ words: C.PAGES.tasks.folded, changed: false });
  expect(keys("Tasks", site.id)).toContain("tasks.base");
});

test("a folded value that isn't the default is named on the fold's line", () => {
  start({ everywhere: { tasks: { archive_after: 1, overload: 35 } } });
  expect(page("Tasks").folded).toEqual({ words: C.foldWords("tasks", ["Archive done tasks after"]), changed: true });
  expect(page("Machines").folded).toEqual({ words: C.foldWords("machines", [C.MACHINES.overload.title]), changed: true });
});

test("Review opens Rounds and Must fix; a space's own of either shows, and Reset takes back both", () => {
  start({ everywhere: { tasks: { review_rounds: 2 } }, spaces: { [site.id]: { folder: site.folder, tasks: { must_fix: "blockers", max_running: 4 } } } });
  expect(row("Tasks", "tasks.review")).toMatchObject({ value: C.reviewWords("2 rounds", row("Tasks", "tasks.must_fix").value), others: [{ id: site.id, name: "shop-site" }] });
  expect(row("Tasks", "tasks.review", site.id).inherits).toBeDefined();
  expect(row("Tasks", "tasks.proof", site.id).inherits).toBeUndefined();
  s.set("tasks.review", null, site.id, site);
  expect(kept().spaces[site.id].tasks).toEqual({ max_running: 4 });
  expect(row("Tasks", "tasks.review", site.id).inherits).toBeUndefined();
});

test("Machines: the switch off keeps the limits and greys them; the long overload is every space's or a machine's, never a space's", () => {
  s.set("machine.start_memory", "80%", "all");
  s.set("machine.hold", "off", "all");
  expect(kept().everywhere.machine).toEqual({ start_memory: 80, hold: false });
  expect(row("Machines", "machine.start_memory").disabled).toBe(true);
  s.set("machine.hold", "on", "all");
  expect(kept().everywhere.machine).toEqual({ start_memory: 80 });
  s.set("machine.overload", "15× cores", "all");
  s.set("machine.overload@vm-demo", "Off", "all");
  expect([kept().everywhere.tasks, kept().machines["vm-demo"].tasks]).toEqual([{ overload: 15 }, { overload: 0 }]);
  expect(row("Machines", "machine.limits@vm-demo").value).toBe(C.MACHINES.own.some(1));
  // a page from before still says tasks.overload
  s.set("tasks.overload", "25× cores", "all");
  expect(kept().everywhere?.tasks?.overload ?? 25).toBe(25);
  expect(() => s.set("tasks.overload", "35× cores", site.id, site)).toThrow();
});

test("a space has only its pages", () => {
  expect(all().filter((p) => p.level === site.id).map((p) => p.name)).toEqual(["Agents", "Tasks"]);
});
