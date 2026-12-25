// A stand-in for Herdr's own module: what the sidebar's views ask of it, answered from globalThis.fake (test/projects/sidebar/fake/window.js).
const f = () => globalThis.fake;
export const spaces = () => f().spaces;
export const agents = () => f().agents;
export const terminals = () => f().terminals;
export const panes = () => f().panes;
export const machines = () => f().machines ?? [];
export const knownAgents = async () => [];
export const focused = () => f().focused ?? null;
export const shared = (key) => f().shared[key];
export const setShared = (key, value) => void (f().shared[key] = value);
export const theme = () => f().theme;
export const window = () => f().win ?? { platform: "macos", active: true };
export const layout = () => f().layout ?? {};
export const layoutOptions = () => f().options ?? {}; // { calm_look: true }: the Calm look is on
export const props = () => f().props ?? {};
export const appHome = () => {
  if (f().noAppHome) throw new Error("no app home");
  return "/home/p/.config/herdr-app";
};
export const home = () => {
  if (f().noHome) throw new Error("no home");
  return "/home/p";
};
export const run = (name, args) => void f().ran.push([name, args]);
export const setAgentOrder = (list) => void (f().order = list);
export const readTextFile = async (path) => {
  f().read.push(path);
  const text = f().files[path];
  if (text instanceof Error) throw text;
  return text ?? null;
};
const asked = (what) => void (f().asked ??= []).push(what); // every call that would leave the window (SB-49 counts them)
export const hc = async (args) => (asked(["hc", ...args]), { code: 0, stdout: args[0] === "server" ? '{"core":{"name":"mac-a"}}' : '{"machines":[]}', stderr: "" });
export const exec = async (...args) => (asked(["exec", ...args]), f().exec?.(...args))
  // the task lists' read (waits.js) finds none; anything else is git finding no repository
  ?? (args[0] === "sh" ? { code: 0, stdout: "", stderr: "" } : { code: 1, stdout: "", stderr: "not a git repository" });
export const openOverlay = (spec) => void f().ran.push(["openOverlay", spec]);
export const closeOverlay = (id) => void f().ran.push(["closeOverlay", id]);
export const checking = () => f().checking ?? false;
export const nextCommand = () => {
  const next = f().commands?.shift();
  return next ? Promise.resolve(next) : new Promise((resolve) => void (f().waiting = resolve)); // window.js deliver() answers it
};
export const settings = () => f().appSettings ?? {}; // Herdr's own settings: { dark: false } is the light theme
export const updates = () => ({ app: { ready: false } });
export const notify = (n) => void f().ran.push(["notify", n]);
export const playSound = () => {};
export const writeTextFile = async () => {};
export const watchFolder = () => f().watch?.() ?? new Promise(() => {}); // nothing changes unless a test says so
