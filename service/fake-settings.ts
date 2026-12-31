// The settings window (mods/skepr-settings) opened outside Herdr, on made-up spaces, machines and a settings file kept in
// memory: for its tests and for the pictures (docs/overview/make-pictures/settings.ts). The gpui and herdr stand-ins are
// fake-gpui.ts and fake-herdr.ts. Nothing real is read or written.
import { mock } from "bun:test";
import { readFileSync } from "node:fs";
import { built, element, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui.ts";
import { fakeHerdr } from "./fake-herdr.ts";
import * as C from "../core/settings.js";

const ROOT = new URL("..", import.meta.url).pathname;
export const SITE = "site", API = "api";
/** What the window reads: set it before open(), and look in it for what the window wrote. */
export const world: any = {};
export function reset() {
  Object.assign(world, {
    cfg: {}, shared: {}, theme: null, props: {}, updates: {}, ran: [], files: {},
    spaces: [{ id: SITE, name: "shop-site", folder: "/h/dev/shop-site", machine: null }, { id: API, name: "shop-api", folder: "/h/dev/shop-api", machine: null }],
    machines: [{ name: "vm-demo", layout: "ready" }], secrets: [], where: { here: true, auto: true, serve: null }, dictation: null,
  });
}
reset();

const answer = (stdout: unknown = "", code = 0) => ({ code, stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout), stderr: "" });
async function exec(_cmd: string, args: string[] = []) {
  if (args.includes("dictation")) return answer(args.includes("status") ? world.dictation ?? {} : "");
  if (args.includes("names")) return answer({ secrets: world.secrets });
  if (args.includes("where")) return answer(world.where);
  if (args.includes("rev-parse")) return answer(args[1]);
  if (args.includes("symbolic-ref")) return answer("main");
  if (args.includes("flags")) return answer({ flags: args.at(-1)!.split(/\s+/) });
  if (args.includes("show-ref")) return answer("", args.at(-1) === "refs/heads/develop" ? 0 : 1);
  return answer("", 1);
}
async function readTextFile(path: string) {
  if (path.endsWith("/lib/addons.json")) return readFileSync(ROOT + "lib/addons.json", "utf8");
  for (const [end, text] of Object.entries(world.files)) if (path.endsWith(end)) return typeof text === "string" ? text : JSON.stringify(text);
  return /settings\.json$/.test(path) && !path.includes(".claude") ? JSON.stringify(world.cfg) : null;
}
async function writeTextFile(path: string, text: string) { if (/settings\.json$/.test(path)) world.cfg = JSON.parse(text); }

// A text box that keeps what is put in it (fake-gpui's own says nothing).
class Box {
  on_: Record<string, any> = {}; v = ""; opts: any;
  constructor(opts: any) { this.opts = opts ?? {}; }
  static new(opts: any) { return new Box(opts); }
  value() { return this.v; }
  set_value(v: string) { this.v = String(v ?? ""); this.on_.change?.({}, cx); }
  on(name: string, f: any) { this.on_[name] = f; }
  set_masked() {} set_auto_grow() {} focus() {}
}
const input = (kind: string) => ({ new: (box: Box) => { const e = element(kind); if (box?.value()) e.child(box.value()); else if (box?.opts?.placeholder) e.child(element().text_color(theme().dim).child(box.opts.placeholder)); return e; } });
const theme = () => world.theme ?? new Proxy({}, { get: (_t, k) => (typeof k === "string" ? `#${k}` : undefined) });

const jobs: Promise<unknown>[] = [];
export const cx: any = { notify() {}, stop_propagation() {}, write_to_clipboard() {}, focus_handle: () => ({ focus() {} }), timer: { every: () => ({}), after: () => ({}) },
  sleep: async () => {}, spawn: (f: any) => { jobs.push(Promise.resolve(f(cx))); } };
/** Everything the window started is done (and what that started). */
export async function settled() { for (let i = 0; i < 12; i++) { await Promise.allSettled(jobs.splice(0)); await new Promise((r) => setTimeout(r, 0)); } }

mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/h/.config/herdr-app", theme, settings: () => ({ dark: world.dark !== false }), window: () => ({ platform: "macos" }), layout: () => ({}), keys: () => [],
  spaces: () => world.spaces, panes: () => [], terminals: () => [], agents: () => [], machines: () => world.machines, focused: () => null, props: () => world.props,
  shared: (k: string) => world.shared[k], setShared: (k: string, v: unknown) => { if (v == null) delete world.shared[k]; else world.shared[k] = v; },
  run: (...a: unknown[]) => { world.ran.push(a); }, updates: () => world.updates, openOverlay: (o: unknown) => { world.ran.push(["open", o]); }, closeOverlay: () => { world.ran.push(["close"]); },
  exec, hc: exec, readTextFile, writeTextFile, knownAgents: async () => [],
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Box, TextareaState: Box, Input: input("Input"), Textarea: input("Textarea") }));

const { default: SkeprSettings } = await import("../mods/skepr-settings/main.js");
const { on: addonOn } = await import("../mods/skepr-settings/addons.js");
export { addonOn };

/** The window, open on a page (and a space): `draw()` draws it, `press(id)` presses what has that id and waits for it. */
export async function open(section?: string, space: string | null = null) {
  world.props = { section, space };
  const view: any = new (SkeprSettings as any)();
  view.init({}, cx);
  await settled();
  view.data = (C as any).choicesFrom({ claude: { model: "opus", effort: "high", per: {} }, codex: { models: [{ id: "gpt-5", label: "GPT-5", efforts: ["low", "medium", "high"] }] } });
  view.resetRoles();
  const draw = () => { built.length = 0; return view.render(cx); };
  draw();
  await settled();
  const root = draw();
  const at = (id: string) => built.find((e) => e.calls.some(([n, a]: any) => n === "id" && a[0] === id));
  return { view, root, draw, at, async press(id: string) {
    draw();
    const e = at(id), f = e && handler(e, "on_click");
    if (!f) throw new Error(`nothing to press with the id ${id}; there are: ${built.map((x) => x.calls.find(([n]: any) => n === "id")?.[1][0]).filter(Boolean).join(" ")}`);
    f({}, cx);
    await settled();
    return draw();
  } };
}
/** Every word drawn under an element, in order. */
export const words = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "string" || typeof k === "number" ? [String(k)] : words(k)));
