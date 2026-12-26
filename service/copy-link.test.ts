// SF-201: a tab's Copy link (mods/menu-tasks): herdr-task on the session's machine makes the link, the menu stays until it is
// on the clipboard, and says so; the chat's two lists offer sessions (mods/chat reads them the same way, core/mentions.js).
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const LINK = "[@Designer · shop-site](session:c1/sp1/Look?c=abc)";
let terminals: any[], panes: any[], answer: any, shown: any;
const did: any[] = [];
mock.module("herdr", () => fakeHerdr({
  spaces: () => [{ id: "sp1", name: "shop-site", machine: null, tabs: [{ id: "tb1", name: "Look" }] }],
  panes: () => panes, terminals: () => terminals, agents: () => [], machines: () => [], keys: () => [], shared: () => null,
  window: () => ({ platform: "macos" }), theme: () => new Proxy({}, { get: (_t, k) => String(k) }), settings: () => ({ dark: true }), layout: () => null, layoutOptions: () => ({}),
  props: () => ({ overlay: "o", ...shown }), appHome: () => "/app", home: () => "/h", knownAgents: async () => [],
  exec: async (cmd: string, args: string[]) => { if (cmd !== "herdr-task") return { code: 1, stdout: "", stderr: "" }; did.push([cmd, ...args]); return answer; },
  run: (...a: any[]) => { did.push(a); }, openOverlay: () => {}, closeOverlay: () => { did.push("closed"); }, notify: (n: any) => { did.push(["notify", n.title, n.level ?? ""]); },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: class {} }));
const { default: Menu } = await import("../mods/menu-tasks/main.js");

const work: Promise<any>[] = [];
const cx: any = { notify() {}, stop_propagation() {}, timer: { after() {} }, focus_handle: () => ({ focus() {} }), write_to_clipboard: (t: string) => { did.push(["clipboard", t]); } };
cx.spawn = (f: any) => { work.push(f(cx)); };
const settle = async () => { while (work.length) await work.shift(); };
const text = (e: any): string => (typeof e === "object" ? e.kids.map(text).join("") : String(e));
async function menu() {
  const m: any = new Menu();
  m.init({}, cx); await settle();
  const rows = () => { built.length = 0; m.render(cx); const out: any[] = []; for (let i = 0, r; (r = byId(`mi-${i}`)); i++) out.push(r); return out; };
  return { rows, words: () => rows().map(text), press: (label: string) => handler(rows().find((r) => text(r) === label)!, "on_click")!({}, cx) };
}

beforeEach(() => {
  shown = { tab: "tab", target: { id: "tb1", space: "sp1" } };
  did.length = 0; answer = { code: 0, stdout: LINK + "\n", stderr: "" };
  terminals = [{ address: "t1", state: "live", status: "idle", program: CLAUDE, labels: {} }];
  panes = [{ pane: "p1", tab: "tb1", terminal: "t1", program: CLAUDE }];
});

test("Copy link puts the session's link on the clipboard, once, and closes after", async () => {
  const m = await menu();
  m.press("Copy link");
  expect(m.words()).toContain("Copying link…");
  m.press("Copying link…");
  expect(did).not.toContain("closed");
  await settle();
  expect(did).toEqual([["herdr-task", "session-link", "t1"], ["clipboard", LINK], ["notify", "Link copied", ""], "closed"]);
});

test("a session on another machine: that machine makes its link", async () => {
  terminals[0].address = "vm-demo/t1"; panes[0].terminal = "vm-demo/t1";
  const m = await menu();
  m.press("Copy link"); await settle();
  expect(did[0]).toEqual(["herdr-task", "--on", "vm-demo", "session-link", "t1"]);
});

test("no link: nothing is copied and it says why; a tab without a session has no Copy link", async () => {
  answer = { code: 1, stdout: "", stderr: "herdr-task: no session there" };
  const m = await menu();
  m.press("Copy link"); await settle();
  expect(did.slice(1)).toEqual([["notify", "Couldn't copy the link", "error"], "closed"]);
  terminals = []; panes = [{ pane: "p1", tab: "tb1", terminal: "t9", program: { name: "zsh", shell: true } }];
  expect((await menu()).words()).not.toContain("Copy link");
});

test("a session's row without a tab (a worker, a reviewer): Copy link alone, for that session", async () => {
  shown = { tab: "session", target: { terminal: "vm-demo/t7" } };
  const m = await menu();
  expect(m.words()).toEqual(["Copy link"]);
  m.press("Copy link"); await settle();
  expect(did[0]).toEqual(["herdr-task", "--on", "vm-demo", "session-link", "t7"]);
});

test("a pane's menu has the link to its own session, a tab's second one too; a plain shell has none", async () => {
  terminals.push({ address: "t2", state: "live", status: "idle", program: CLAUDE, labels: {} });
  panes.push({ pane: "p2", tab: "tb1", terminal: "t2", program: CLAUDE });
  shown = { tab: "pane", target: { pane: "p2", terminal: "t2" } };
  const m = await menu();
  m.press("Copy link"); await settle();
  expect(did[0]).toEqual(["herdr-task", "session-link", "t2"]);
  terminals.push({ address: "t3", state: "live", status: "idle", labels: {} });
  shown = { tab: "pane", target: { pane: "p3", terminal: "t3" } };
  expect((await menu()).words()).not.toContain("Copy link");
});
