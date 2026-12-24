// Loads the real views on the stand-ins and draws one window from a snapshot. Not a test file itself.
import "./stand-ins.js";

export const CONF = "/home/p/.config/herdr-projects/projects.json";
export const INBOX = "/home/p/.local/share/herdr-projects/state/news/lead-inbox/";
export const SETTINGS = "/home/p/.config/herdr-projects/sidebar.json";
const colors = Object.fromEntries(["chrome", "border", "foreground", "muted", "dim", "accent", "selected", "hover", "raised", "input", "popover", "working", "done", "idle"].map((c) => [c, c]));

// What Herdr does with `run("projects-sidebar.<command>")` and a toast's action: nextCommand() of the open sidebar gets it.
export function deliver(command) {
  const take = globalThis.fake.waiting;
  globalThis.fake.waiting = undefined;
  take?.(command);
  return Boolean(take);
}

// Opens the mod as an overlay with the props the sidebar gave (as Herdr does) and lets its first tasks end.
export async function overlay(spec) {
  globalThis.fake.props = { overlay: "o1", ...spec.props };
  const { default: Mod } = await import("../../../../mods/projects-sidebar/main.js");
  const view = new Mod();
  const cx = { notify() {}, stop_propagation() {}, timer: { every() {}, after() {} }, sleep: () => new Promise(() => {}), focus_handle: () => ({ focus() {} }), spawn: (fn) => void fn(cx) };
  view.init({}, cx);
  const settle = async () => {
    for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r));
  };
  return { view, settle, draw: () => view.render(cx) };
}

// data: the window snapshot of a header fixture; projects: the parsed projects.json; inbox: { slug: text }.
export async function open({ window: data, projects, inbox = {}, settings, width, stored = {}, more = {} }) {
  const files = { [CONF]: typeof projects === "string" ? projects : JSON.stringify(projects) };
  if (settings !== undefined) files[SETTINGS] = typeof settings === "string" ? settings : JSON.stringify(settings);
  for (const [slug, text] of Object.entries(inbox)) files[INBOX + slug + ".json"] = text;
  const store = new Map(Object.entries(stored));
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
  globalThis.fake = {
    ...data,
    spaces: data.spaces.map((s, i) => ({ index: i + 1, name: s.name ?? s.id, folder: "/f/" + s.id, active: false, status: null, ...s, tabs: (s.tabs ?? []).map((t, n) => ({ index: n + 1, ...t })) })),
    agents: data.agents.map((a) => ({ seq: 1, title: "", tab_name: a.tab, space_name: a.space, program: { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true }, ...a })),
    panes: data.panes.map((p) => ({ cwd: null, terminal: data.agents.find((a) => a.pane === p.pane)?.address ?? null, ...p })),
    // Herdr's terminal says its agent's status too (inbox.js reads a waiting one from it); an agent has a terminal
    terminals: [...(data.terminals ?? []).map((t) => ({ status: data.agents.find((a) => a.address === t.address)?.status, ...t })),
      ...data.agents.filter((a) => !(data.terminals ?? []).some((t) => t.address === a.address)).map((a) => ({ address: a.address, state: "live", status: a.status, labels: {}, program: { key: "claude", agent: true } }))],
    focused: { tab: data.tab },
    shared: { "coordinator.slots": data.slots, "space.colors": {} },
    theme: { ...colors, blocked: "#ff0000" },
    files,
    ran: [],
    read: [],
    order: [],
    ...more,
  };
  const { Lists } = await import("../../../../mods/projects-sidebar/views/lists.js");
  const cx = { notify() {}, timer: { every() {}, after() {} }, sleep: () => new Promise(() => {}), focus_handle: () => ({ focus() {} }), spawn: (fn) => void fn(cx) };
  const lists = new Lists();
  lists.init({}, cx);
  const settle = async () => {
    for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r));
  };
  await settle();
  if (width) lists.spaces.resized({ width }, cx);
  return {
    lists,
    store,
    cx,
    settle,
    draw: () => lists.render(),
    reread: async () => {
      lists.spaces.readLeads(cx);
      await settle();
    },
  };
}
