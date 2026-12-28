// SF-250: New space's Project field, and what the tab bar leaves for the projects sidebar once a space a dialog asked for
// is made (New space's Project, New project's "Add a folder…"). No window runs: gpui and herdr are stand-ins.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let kept: Record<string, any> = {};
let ran: any[] = [];
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/h/.config/herdr-app", props: () => ({ overlay: "o1" }), theme: () => new Proxy({}, { get: () => "#000000" }),
  shared: (k: string) => kept[k], setShared: (k: string, v: unknown) => { kept[k] = v; },
  run: (name: string, args: any) => { ran.push([name, args]); },
  exec: async (cmd: string, args: string[] = []) => {
    ran.push([cmd, ...args]);
    if (cmd === "herdr-app" && args[1] === "space.new") return ok(JSON.stringify({ space: "sp9", tab: "tb9", terminal: "t9" }));
    if (cmd === "herdr-app" && args[0] === "ls") return ok(JSON.stringify({ spaces: [{ id: "sp9", named: true }] }));
    return { code: 1, stdout: "", stderr: "" };
  },
  hc: async () => ({ code: 1, stdout: "", stderr: "" }), readTextFile: async () => null, writeTextFile: async () => {},
  machines: () => [{ name: null, layout: "ready" }], spaces: () => [], agents: () => [], panes: () => [], terminals: () => [], focused: () => null,
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { default: NewSpace } = await import("../mods/newspace/main.js");
const { watchNewSpaces, newSpaceHeight, NEWSPACE: K, PROJECT_TITLES } = await import("../mods/tabs-tasks/coordinator.js");
const cx: any = new Proxy({ timer: { after: () => {}, every: () => {} } }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const event: any = { stop_propagation: () => {} };
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

const dialog = () => {
  const d: any = Object.create(NewSpace.prototype);
  Object.assign(d, {
    machine: null, machineOpen: false, project: null, projectOpen: false, listOpen: false, hi: -1, picked: 0, text: "/srv/shop-site", icon: null,
    extra: [], recent: [], exists: new Map([["/srv/shop-site", true]]), repo: new Map([["/srv/shop-site", true]]), makeRepo: true, busy: false,
    error: "", input: { focus: () => {} }, browse: null, focused: false, close: () => {},
  });
  return d;
};
const press = (id: string) => byId(id).calls.findLast(([n]: any) => n === "on_mouse_down")[1][1](event, cx);
const draw = (d: any) => { built.length = 0; d.draw(cx); };
const spawned = { ...cx, notify: () => {}, spawn: (fn: any) => void fn(spawned) };

beforeEach(() => { kept = { "coordinator.auto": false }; ran = []; built.length = 0; });

test("New space has no Project field without the projects sidebar", () => {
  draw(dialog());
  expect(byId("project")).toBeUndefined();
});

test("New space's Project field: No project, or one of the projects, which the sidebar then takes the space into", async () => {
  kept[PROJECT_TITLES] = ["Project A"];
  const d = dialog();
  draw(d);
  press("project");
  draw(d);
  press("project-1");
  expect(d.project).toBe("Project A");
  d.create(spawned);
  await settle();
  expect(kept["newspace.createreq"].then).toEqual({ action: "join", project: "Project A" });
});

test("New space with No project asks the sidebar for nothing", async () => {
  kept[PROJECT_TITLES] = [];
  const d = dialog();
  d.create(spawned);
  await settle();
  expect(kept["newspace.createreq"].then).toBeUndefined();
});

test("the panel is taller by the Project field", () => {
  expect(newSpaceHeight(2, false, true) - newSpaceHeight(2)).toBe(K.label + K.gap + K.field + K.section);
});

test("once the space is made the tab bar leaves the sidebar its job", async () => {
  for (const [then, job] of [
    [{ action: "join", project: "Project A" }, { action: "join", project: "Project A", args: { id: "sp9" } }],
    [{ action: "new", project: "Project B", args: { spaces: [] }, ask: false }, { action: "new", project: "Project B", args: { spaces: [] }, ask: false, space: "sp9" }],
  ] as const) {
    kept = { "coordinator.auto": false, "coordinator.seen": [], "newspace.createreq": { folder: "/srv/shop-app", machine: null, icon: null, then, at: Date.now() } };
    ran = [];
    watchNewSpaces([]);
    await settle();
    const [{ at, ...left }] = kept["projects-sidebar.menu"];
    expect(left).toEqual(job);
    expect(ran.some(([n]) => n === "projects-sidebar.menu")).toBe(true);
    // no settings in the request and "Open the Assistant" off: no Assistant tab
    expect(ran.some(([, , a]) => a === "tab.new")).toBe(false);
  }
});
