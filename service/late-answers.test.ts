// An answer that comes after the draw which asked for it is drawn when it comes. Herdr redraws a view for its own
// cx.notify() and for the shared keys it read (fake-redraws.ts), so nothing here may count on another mod's change.
// No window runs: gpui and herdr are stand-ins.
import { beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { redraws } from "./fake-redraws";

const gate = () => { let open = (_v: any) => {}; const p = new Promise<any>((r) => { open = r; }); return { p, open }; };
let w = redraws(), given: any = {}, spaces: any[] = [], terminals: any[] = [], machines: any[] = [];
let answer: (cmd: string, args: string[], opts: any) => any = () => null;
let text: (path: string) => any = () => null;
let ran: string[][] = [];
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });

mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/h/.config/herdr-app",
  shared: (k: string) => w.shared(k), setShared: (k: string, v: unknown) => w.setShared(k, v),
  exec: async (cmd: string, args: string[] = [], opts: any = {}) => { ran.push([cmd, ...args]); return (await answer(cmd, args, opts)) ?? { code: 1, stdout: "", stderr: "" }; },
  hc: async () => ({ code: 1, stdout: "", stderr: "" }), readTextFile: async (p: string) => (await text(p)) ?? null, writeTextFile: async () => {},
  layout: () => ({}), layoutOptions: () => ({}), layouts: async () => [], settings: () => ({}), machines: () => machines, agents: () => [], panes: () => [], focused: () => null,
  spaces: () => spaces, terminals: () => terminals, knownAgents: async () => [], commands: () => [], keys: () => [], updates: () => ({ app: {} }), props: () => given,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: "linux", active: true }),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {} };

const { default: Settings } = await import("../mods/skepr-settings/main.js");
const { default: Tabs } = await import("../mods/tabs-tasks/main.js");
const { watchNewSpaces } = await import("../mods/tabs-tasks/coordinator.js");

const says = () => built.flatMap((e) => e.kids.filter((k: unknown) => typeof k === "string")).join("\n");
const draw = (view: any) => w.mount(view, () => { built.length = 0; });

beforeEach(() => { w = redraws(); given = {}; spaces = []; terminals = []; machines = [{ name: null, layout: "ready" }]; answer = () => null; text = () => null; ran = []; built.length = 0; });

test("Settings › Phone & web shows its link once the service's file is read, and a change of it later", async () => {
  const file = gate();
  let now = file.p;
  text = (p) => (p.endsWith("/web.json") ? now : null);
  given = { section: "web" };
  const v = draw(new (Settings as any)());
  await v.settle();
  expect(says()).not.toContain("https://shop-site.example/skepr");
  file.open(JSON.stringify({ link: "https://shop-site.example/skepr" }));
  await v.settle();
  await v.tick(1000);
  expect(says()).toContain("https://shop-site.example/skepr");
  // nothing new: the page isn't drawn every second for it
  const drawn = v.draws();
  await v.tick(1000);
  expect(v.draws()).toBe(drawn);
});

test("Settings › Secrets names the machine that keeps them, and another one when they move while it shows", async () => {
  let name = "vm-demo";
  answer = (cmd, args) => (cmd.endsWith("/herdr-secret") && args[0] === "where" ? ok(JSON.stringify({ here: false, set: true, id: "x", name })) : null);
  given = { section: "secrets" };
  const v = draw(new (Settings as any)());
  await v.settle();
  await v.tick(1000);
  expect(says()).toContain("vm-demo");
  name = "vm-other";
  setSystemTime(new Date(Date.now() + 16_000)); // it is asked again every 15 s
  try {
    await v.tick(1000);
    await v.tick(1000);
    expect(says()).toContain("vm-other");
  } finally { setSystemTime(); }
});

test("a space's Base branch names the branch its folder has checked out once git says it", async () => {
  const git = gate();
  answer = (cmd, args) => (cmd === "git" && args.includes("symbolic-ref") ? git.p : null);
  spaces = [{ id: "sp1", name: "shop-site", folder: "/h/shop-site", machine: null, tabs: [] }];
  given = { section: "tasks", space: "sp1" };
  const v = draw(new (Settings as any)());
  await v.settle();
  expect(says()).not.toContain("trunk-demo");
  git.open(ok("trunk-demo\n"));
  await v.settle();
  await v.tick(1000);
  expect(says()).toContain("trunk-demo");
});

test("a new space on another machine is looked at again once it is known whose window it is", async () => {
  const own = gate();
  answer = (cmd, args) => (cmd === "sh" && String(args[1]).includes("test -d") ? own.p : null);
  machines = [{ name: null, layout: "ready" }, { name: "vm-demo", layout: "ready" }];
  w = redraws({ "coordinator.seen": [], "coordinator.seen.remote": { "vm-demo": [] }, "coordinator.creating": Date.now() });
  const v = draw({ render: () => watchNewSpaces(spaces) });
  await v.settle();
  spaces = [{ id: "vm-demo/sp2", name: "shop-site", machine: "vm-demo", tabs: [] }];
  v.cx.notify(); // Herdr's own list changed
  await v.settle();
  expect((w.kept["coordinator.seen.remote"] as any)["vm-demo"]).toEqual([]);
  own.open(ok());
  await v.settle();
  expect((w.kept["coordinator.seen.remote"] as any)["vm-demo"]).toEqual(["vm-demo/sp2"]);
});

test("a secret another machine's agent waits for at a start is served once it is known who keeps them", async () => {
  const where = gate();
  answer = (cmd, args) => (cmd.endsWith("/herdr-secret") && args[0] === "where" ? where.p : null);
  terminals = [{ address: "vm-demo/t3", state: "live", labels: { "herdr.secret.want": "r1" } }];
  const view: any = new (Tabs as any)();
  view.render = () => {}; // its timers are what is asked here, not what it draws
  const v = draw(view);
  await v.settle();
  await v.tick(5000);
  const served = () => ran.filter((r) => r[1] === "serve").map((r) => r[2]);
  expect(served()).toEqual([]);
  where.open(ok(JSON.stringify({ here: true, set: true, id: "x", name: "" })));
  await v.settle();
  await v.tick(5000);
  expect(served()).toEqual(["vm-demo/t3"]);
});
