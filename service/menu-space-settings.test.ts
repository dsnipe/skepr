// SF-192: a space's right-click menu in the list with projects (mods/menu-tasks) offers Space settings…, and it opens
// Settings on that space, by click and by key; the other rows do what they did.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

import { spaceMenu } from "../core/menus.js";

const opened: any[] = [], closed: any[] = [], ran: any[] = [];
let target = "sp1";
let linked: boolean | null = null; // null: not a repo
let heading: { space: string; project: string } | undefined; // the narrow rail's "shop-api · Project A"
mock.module("herdr", () => fakeHerdr({
  spaces: () => [{ id: "sp1", name: "shop-site", folder: "/w/shop", machine: null, tabs: [] }, { id: "vm-demo/sp2", name: "api", folder: "/w/api", machine: "vm-demo", tabs: [] }],
  panes: () => [], terminals: () => [], agents: () => [], machines: () => [], keys: () => [], shared: () => undefined,
  window: () => ({ platform: "macos" }), theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({ dark: true }),
  props: () => ({ overlay: "o", tab: "space", target: { id: target }, ...(heading ? { heading } : {}) }), appHome: () => "/app", home: () => "/h",
  exec: async (_c: string, args: string[]) => linked === null ? { code: 1, stdout: "", stderr: "" }
    : { code: 0, stderr: "", stdout: args.includes("--show-toplevel") ? "/w/shop" : linked ? "/w/main/.git" : "/w/shop/.git" },
  knownAgents: async () => [], run: (...a: any[]) => { ran.push(a); }, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: (o: any) => { closed.push(o); },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({}));
const { default: Menu } = await import("../mods/menu-tasks/main.js");

const cx: any = { notify() {}, stop_propagation() {} };
async function menu(id: string, repo: boolean | null = null) {
  target = id; linked = repo;
  const loads: any[] = [];
  const m: any = new Menu();
  m.init({}, { focus_handle: () => ({ focus() {} }), spawn: (f: any) => { loads.push(f); } });
  for (const f of loads) await f(cx);
  built.length = 0;
  const root = m.draw(cx);
  const rows: any[] = [];
  for (let i = 0, row; (row = byId(`mi-${i}`)); i++) rows.push(row);
  const label = (row: any) => row.kids.flatMap((k: any) => k.kids).find((k: any) => typeof k === "string");
  return { rows, words: rows.map(label), row: (l: string) => rows.find((r) => label(r) === l), key: (key: string) => handler(root, "on_key_down")!({ key }, cx) };
}
beforeEach(() => { opened.length = closed.length = ran.length = 0; });

test("Space settings… is under Rename…, in the plain list's words and order, in a repo and out of one", async () => {
  expect((await menu("sp1")).words).toEqual(["Rename…", "Space settings…", "Close…"]);
  expect((await menu("sp1", false)).words).toEqual(["Rename…", "Space settings…", "New worktree", "Open worktree", "Close…"]);
  const all = (await menu("sp1", true)).words;
  expect(all).toEqual(["Rename…", "Space settings…", "New worktree", "Open worktree", "Remove worktree", "Close…"]);
  expect(spaceMenu({ git: "linked" } as any).map((i: any) => i.label).filter((l: any) => all.includes(l))).toEqual(all);
});

test("a click closes the menu and opens Settings on that space, another machine's too; no Herdr command runs", async () => {
  for (const id of ["sp1", "vm-demo/sp2"]) {
    opened.length = closed.length = 0;
    handler((await menu(id)).row("Space settings…"), "on_click")!({}, cx);
    expect(closed).toEqual(["o"]);
    expect(opened.map((o) => [o.mod, o.kind, o.props])).toEqual([["skepr-settings", "dialog", { space: id }]]);
  }
  expect(ran).toEqual([]);
});

test("↓ then Enter opens it too", async () => {
  const m = await menu("sp1");
  m.key("down"); m.key("enter");
  expect(opened.map((o) => [o.mod, o.props])).toEqual([["skepr-settings", { space: "sp1" }]]);
});

test("the other rows open their dialogs on that space", async () => {
  const m = await menu("sp1", true);
  for (const l of ["Rename…", "New worktree", "Open worktree", "Remove worktree", "Close…"]) handler(m.row(l), "on_click")!({}, cx);
  expect(opened.map((o) => o.mod)).toEqual(["spaces-chat", "worktree", "worktree", "worktree", "confirm-chat"]);
  expect(opened[0].props.space).toBe("sp1");
  expect(opened.slice(1, 4).map((o) => o.props)).toEqual(["new", "open", "remove"].map((action) => ({ space: "sp1", action })));
  expect(opened[4].props.command).toEqual({ name: "space.close", args: { id: "sp1", confirmed: true } });
});

test("a heading stands above the rows, the space and its project (SF-240, the narrow rail); without one there is no line", async () => {
  heading = { space: "shop-site", project: "Project A" };
  const m = await menu("sp1");
  expect(byId("mi-heading").kids.map((k: any) => k.kids[0])).toEqual(["shop-site", "· Project A"]);
  // the space's name is the one cut when the two don't fit
  const shrink = (i: number) => byId("mi-heading").kids[i].calls.find(([n]: any) => n === "flex_shrink")[1][0];
  expect(shrink(0)).toBeGreaterThan(shrink(1));
  expect(m.words).toEqual(["Rename…", "Space settings…", "Close…"]);
  heading = undefined;
  await menu("sp1");
  expect(byId("mi-heading")).toBeUndefined();
});
