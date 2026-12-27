// One chat open in several tabs (mods/chat, one-draft.js): one draft, a held message sent once, an answer read once, and
// no copy ends or silences the agent. The real Chat class runs its own init(), loops and close() on a clock of its own;
// Herdr, gpui and the agent's terminal are stand-ins, the files are real.
import { afterAll, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let app = "", props: any = {}, terms: any[] = [], panes: any[] = [], at: any = {}, active = true;
let sh: Record<string, any> = {}, programs: string[][] = [], sent: string[] = [], runs: any[] = [], toasts: any[] = [], sounds = 0;
let onSend: (text: string) => void = () => {};
let slow = 0, screen = "", stopSleep = false, stuck: (() => void)[] = [];

// ---- a clock the test moves ----
let now = 1_800_000_000_000;
let timers: { at: number; every?: number; fn: () => void; of: any }[] = [];
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const disk = async () => { for (let i = 0; i < 6; i++) await Bun.sleep(1); }; // the files are real: their time is too
async function pass(ms: number) {
  const end = now + ms;
  let second = now;
  await disk();
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const t = timers[0];
    if (!t || t.at > end) break;
    now = Math.max(now, t.at);
    setSystemTime(new Date(now));
    if (t.every) t.at = now + t.every; else timers.shift();
    t.fn();
    await settle();
    if (now - second >= 1000) { second = now; await Bun.sleep(1); }
  }
  now = end;
  setSystemTime(new Date(now));
  await disk();
}
const after = (ms: number, fn: () => void, of: any = null, every?: number) => { timers.push({ at: now + ms, fn, of, every }); };
const sleep = (ms: number, of: any = null) => new Promise<void>((r) => after(ms, r, of));

const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null);
const own = (name: string) => terms.find((t) => t.address === name);
mock.module("herdr", () => fakeHerdr({
  appHome: () => app, home: () => app, shared: (k: string) => sh[k], setShared: (k: string, v: any) => { sh[k] = v; },
  terminals: () => terms, agents: () => [], panes: () => panes, spaces: () => [], machines: () => [], knownAgents: () => [],
  focused: () => at, window: () => ({ active, visible: true, platform: "linux" }), settings: () => ({}),
  theme: () => new Proxy({}, { get: () => "#000000" }), props: () => props, playSound: () => { sounds++; }, notify: (t: any) => { toasts.push(t); },
  run: (...a: any[]) => { runs.push(a); }, nextCommand: () => new Promise(() => {}), watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  readTextFile: async (p: string) => read(p),
  // Herdr's own: only over what the caller read, null makes a new file
  writeTextFile: async (p: string, text: string, was?: string | null) => {
    if (was !== undefined && read(p) !== was) throw new Error("stale");
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(`${p}.new`, text);
    renameSync(`${p}.new`, p);
  },
  exec: async (bin: string, a: string[] = []) => {
    programs.push([bin, ...a]);
    if (bin === "herdr-app") return { code: 0, stdout: '{"overlays":[]}', stderr: "" };
    // the model menu's restart (mods/coordinator/restart.sh): the old agent ends a while before the new one runs
    if (a.some((x) => String(x).endsWith("restart.sh"))) {
      const was = terms[0];
      runs.push(["restarted behind", a[3]]);
      terms = [{ ...was, state: "exited" }];
      await sleep(9000);
      terms = [{ ...was, address: "t9", turn: 0 }];
      return { code: 0, stdout: "t9\n", stderr: "" };
    }
    if (bin === "sleep") { if (stopSleep && Number(a[0]) < 20) await new Promise<void>((r) => stuck.push(r)); await sleep(Number(a[0]) * 1000); }
    // the agent hasn't written its log yet: an empty chat, ready
    if (a[2] === "chat") return { code: 0, stdout: "pending\n", stderr: "" };
    if (String(a[1]).includes("turn_id")) runs.push(["asks released"]);
    if (String(a[1]).includes('rm -f "$1/open')) runs.push(["flag removed"]);
    return { code: 0, stdout: "", stderr: "" };
  },
  hc: async (a: string[]) => {
    programs.push(["hc", ...a]);
    const t = own(a[1]);
    if (a[0] === "get") return t ? { code: 0, stdout: JSON.stringify(t), stderr: "" } : { code: 1, stdout: '{"error":{"kind":"not_found"}}', stderr: "" };
    if (a[0] === "label" && t) for (const kv of a.slice(2)) { const [k, ...v] = kv.split("="); if (v.join("=")) t.labels[k] = v.join("="); else delete t.labels[k]; }
    if (a[0] === "read" && screen) return { code: 0, stdout: screen, stderr: "" };
    if (a[0] === "keys" && a.includes("ctrl+u")) screen = screen && prompt("");
    if (a[0] === "send") { if (slow) await sleep(slow); sent.push(a[2]); onSend(a[2]); }
    return { code: 0, stdout: "{}", stderr: "" };
  },
}));
const el: any = new Proxy(() => {}, { get: (_t, k) => (k === "then" ? undefined : k === "when" ? (c: any, f: any) => (c ? f(el) : el) : () => el) });
const state = () => {
  const on: Record<string, any> = {};
  let v = "";
  const s: any = {
    value: () => v, on: (name: string, fn: any) => { on[name] = fn; }, focus: () => on.focus?.({}, s.cx), release() { s.released = true; }, set_rows() {}, set_selected_range() {}, set_placeholder() {},
    // as the textarea: a value set by the chat says "change" too
    set_value: (x: string) => { const was = v; v = x; if (x !== was) on.change?.({}, s.cx); },
    emit: (name: string) => on[name]?.({}, s.cx),
  };
  return s;
};
mock.module("gpui-kit", () => fakeGpuiKit({ View: class {}, div: () => el, svg: () => el, image: () => el }));
mock.module("gpui-base", () => fakeGpuiBase({ v_flex: () => el, h_flex: () => el, TextareaState: { new: state }, InputState: { new: state } }));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Chat } = await import(process.env.CHAT_MAIN ?? "../mods/chat/main.js");
const { Talks, talks } = await import("../mods/chat/one-draft.js");

// A chat as the window makes it. win: another window (its own memory, the same files).
let open: any[] = [];
// In the task's dialog a chat is made by its panel, with its own props.
function chat(P: any, win: any = null): any {
  props = P.inner ? {} : P;
  const c: any = new (Chat as any)();
  const cx: any = {
    notify() {}, focus_handle: () => ({ focus() {} }), bind_keys() {}, stop_propagation() {},
    sleep: (ms: number) => new Promise<void>((r) => after(ms, () => { if (!c.gone) r(); }, c)),
    spawn: (f: any) => f(cx),
    timer: { after: (ms: number, f: any) => after(ms, () => { if (!c.gone) f(cx); }, c), every: (ms: number, f: any) => after(ms, () => f(cx), c, ms) },
  };
  if (win) c.drafts = win;
  c.cx = cx;
  c.sizeBox = () => {};
  c.init(P.inner ? P : {}, cx);
  c.box.cx = cx;
  open.push(c);
  return c;
}
const DIALOG = { inner: true, thread: true, detaches: true, terminal: "t1" };
const LEAD = { terminal: "t1" }, COPY = { terminal: "t1", copy: true };
// The person types in a copy's box, a key at a time.
const type = async (c: any, words: string) => { for (const k of words) { c.box.set_value(c.box.value() + k); await settle(); } };
// The person goes to a tab: Herdr shows it and draws what is in it.
const go = async (tab: string, c: any = null) => { at = { tab, pane: panes.find((p) => p.tab === tab)?.pane }; if (c) { draw(c); c.box.emit("focus"); await pass(10); } };
// (only what draw() does before it builds the picture is asked here)
const draw = (c: any) => { try { c.draw(c.cx); } catch {} };
const shut = async (c: any) => { const done = c.close(c.cx); await pass(5000); await done; c.gone = true; timers = timers.filter((t) => t.of !== c); };
const status = (s: string) => { terms = terms.map((t) => (t.address === "t1" ? { ...t, status: s, turn: s === "working" ? t.turn : t.turn + 1 } : t)); };
// Claude Code's screen with this in its prompt.
const prompt = (words: string) => `${"─".repeat(60)}\n❯ ${words}\n${"─".repeat(60)}`;
// Closed, and nothing it asked its cx for comes back any more.
const kill = async (c: any) => { c.close(c.cx); c.gone = true; await pass(100); };
const saved = () => JSON.parse(read(join(app, "data/chat-drafts/t1.json")) ?? "{}").text ?? "";
const file = (name: string) => ({ name, path: `/tmp/${name}`, image: false });
const texts = (c: any) => c.queue.map((m: any) => m.text);

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "chat-copies-"));
  talks.all.clear();
  timers = []; open = []; programs = []; sent = []; runs = []; toasts = []; sounds = 0; sh = {}; active = true; slow = 0; screen = ""; stopSleep = false; onSend = () => {};
  setSystemTime(new Date(now));
  terms = [{ address: "t1", state: "live", status: "idle", turn: 3, keep: true, labels: { "herdr.chat": "p1", "herdr.chat.origin": "t1" }, foreground: { name: "claude", pid: 7, argv: ["claude"] }, cwd: "/work" }];
  panes = [{ pane: "p1", tab: "lead", mod: "chat" }, { pane: "p2", tab: "shop-site", mod: "chat" }, { pane: "p3", tab: "shop-api", mod: "chat" }];
  at = { tab: "lead", pane: "p1" };
});
afterAll(() => setSystemTime());

// The lead's own chat and one more tab in two spaces, each drawn once in its own tab.
async function three() {
  const lead = chat(LEAD), site = chat(COPY), api = chat(COPY);
  await pass(100);
  await go("shop-site", site); await go("shop-api", api); await go("lead", lead);
  await pass(5000);
  return [lead, site, api];
}

// ---- the trial's losses ----

test("a half-written text goes on in another tab, and back", async () => {
  const [lead, site, api] = await three();
  await go("shop-site", site);
  await type(site, "Please move the release to");
  await go("shop-api", api); // at once: nothing was saved to the disk yet
  expect(api.box.value()).toBe("Please move the release to");
  await type(api, " Friday");
  await go("shop-site", site);
  expect(site.box.value()).toBe("Please move the release to Friday");
  await go("lead", lead);
  expect(lead.box.value()).toBe("Please move the release to Friday");
  await pass(1000);
  for (const c of [site, api, lead]) await shut(c);
  const again = chat(COPY);
  await pass(100);
  expect(again.box.value()).toBe("Please move the release to Friday");
});

test("a held message goes once with three copies open", async () => {
  const [lead, site] = await three();
  status("working");
  site.box.set_value("Then tell the shop-api worker");
  site.send(site.cx, true);
  await pass(5000);
  expect(sent).toEqual([]);
  expect(texts(lead)).toEqual(["Then tell the shop-api worker"]); // held in every copy
  status("done");
  await pass(30_000);
  expect(sent).toEqual(["Then tell the shop-api worker"]);
  expect(open.map((c) => c.queue.length)).toEqual([0, 0, 0]);
});

test("an answer read in one copy is read", async () => {
  const [, site] = await three();
  status("working");
  await go("shop-site", site);
  await pass(5000);
  status("done");
  await pass(5000);
  expect(sh["chat.seen"]?.t1).toBe(4);
});

// ---- the draft ----

test("two copies side by side show each key at once", async () => {
  panes[2].tab = "shop-site";
  const [, site, api] = await three();
  await go("shop-site", site); draw(api);
  await type(site, "one");
  expect(api.box.value()).toBe("one");
});

test("closing a copy loses no key typed a moment before", async () => {
  const [, site] = await three();
  await type(site, "typed and closed");
  await shut(site);
  const again = chat(COPY);
  await pass(100);
  expect(again.box.value()).toBe("typed and closed");
});

test("words sent from one copy leave the box of every copy", async () => {
  const [lead, site, api] = await three();
  await type(site, "ship it");
  site.send(site.cx);
  await pass(1000);
  for (const [tab, c] of [["lead", lead], ["shop-api", api]] as const) { await go(tab, c); expect(c.box.value()).toBe(""); }
  expect(sent).toEqual(["ship it"]);
});

test("a long draft stays text in another copy, not a file", async () => {
  const [, site, api] = await three();
  let long = "";
  while (long.length < 9000) { long += "a line of the draft\n"; site.box.set_value(long); }
  await go("shop-api", api);
  expect(api.box.value()).toBe(long);
  expect(api.files).toEqual([]);
});

test("files, a quote and picked mentions go along with the words", async () => {
  const [, site, api] = await three();
  await type(site, "look at ");
  site.addFiles([file("plan.txt")]);
  site.quote = { text: "as you said" };
  site.pick({ task: { id: 4, ref: "SHOP-4", title: "Checkout", folder: "/elsewhere" }, name: "@SHOP-4" }, site.cx);
  site.saveSoon(site.cx);
  await go("shop-api", api);
  expect(api.box.value()).toBe(site.box.value());
  expect(api.files.map((f: any) => f.name)).toEqual(["plan.txt"]);
  expect(api.quote.text).toBe("as you said");
  expect(api.pickedTasks.map((t: any) => t.ref)).toEqual(["SHOP-4"]);
  await type(api, "now");
  await go("shop-site", site);
  expect(site.files.map((f: any) => f.name)).toEqual(["plan.txt"]);
  expect(site.pickedTasks.length).toBe(1);
});

test("a task's window and the task's own tab are one chat too", async () => {
  const tab = chat(LEAD), dialog = chat(DIALOG);
  await pass(1000);
  await type(dialog, "from the dialog");
  await pass(10);
  expect(tab.box.value()).toBe("from the dialog");
  status("working");
  dialog.send(dialog.cx, true);
  await shut(dialog);
  expect(texts(tab)).toEqual(["from the dialog"]);
  status("done");
  await pass(30_000);
  expect(sent).toEqual(["from the dialog"]);
});

test("the task's window closed alone keeps its held message for the next look", async () => {
  const dialog = chat(DIALOG);
  await pass(1000);
  status("working");
  dialog.box.set_value("and then run the tests");
  dialog.send(dialog.cx, true);
  await shut(dialog);
  status("done");
  await pass(10_000);
  expect(sent).toEqual([]);
  chat(DIALOG);
  await pass(10_000);
  expect(sent).toEqual(["and then run the tests"]);
});

// ---- what waits to be sent ----

test("a held message goes once when the lead's own tab was never opened, and when its copy closed", async () => {
  const site = chat(COPY), api = chat(COPY);
  await pass(100);
  await go("shop-site", site); await go("shop-api", api);
  status("working");
  site.box.set_value("after this, run the tests");
  site.send(site.cx, true);
  await shut(site);
  status("done");
  await pass(40_000);
  expect(sent).toEqual(["after this, run the tests"]);
});

test("with every copy closed it waits, and goes once when one is opened", async () => {
  const site = chat(COPY);
  await pass(100);
  await go("shop-site", site);
  status("working");
  site.box.set_value("later");
  site.send(site.cx, true);
  await shut(site);
  expect(toasts.length + programs.filter((p) => p.join(" ").includes("held message")).length).toBeGreaterThan(0);
  status("done");
  await pass(10_000);
  expect(sent).toEqual([]);
  chat(COPY); chat(COPY);
  await pass(10_000);
  expect(sent).toEqual(["later"]);
});

test("a copy that closes while it sends sends once, whole", async () => {
  const [, site] = await three();
  slow = 1500;
  site.box.set_value("slow one");
  site.send(site.cx);
  await pass(100);
  await shut(site);
  await pass(20_000);
  expect(sent).toEqual(["slow one"]);
  expect(open[0].box.value()).toBe("");
});

test("a message that couldn't be sent is back in the draft when its copy closes", async () => {
  const [lead, site] = await three();
  onSend = () => { throw new Error("no connection"); };
  site.box.set_value("keep me");
  site.send(site.cx);
  await pass(20_000);
  await shut(site);
  await go("lead", lead);
  expect(lead.box.value()).toBe("keep me");
});

test("a held message edited or cancelled in one copy is gone from all", async () => {
  const [lead, site, api] = await three();
  status("working");
  for (const x of ["first", "second"]) { site.box.set_value(x); site.send(site.cx, true); await pass(10); }
  api.editQueued(api.queue[0], api.cx);
  await pass(1000);
  expect(texts(lead)).toEqual(["second"]);
  await go("lead", lead);
  expect(lead.box.value()).toBe("first");
  lead.cancelQueued(lead.queue[0], lead.cx);
  await pass(1000);
  status("done");
  await pass(30_000);
  expect(sent).toEqual([]);
});

test("a model switch waits for every copy and is made once", async () => {
  const [lead, site, api] = await three();
  const made: string[] = [];
  for (const c of open) c.makeSwitch = (w: any) => made.push(w.pick.model);
  status("working");
  site.waitSwitch({ addr: "t1", pick: { model: "opus" } });
  await pass(5000);
  expect([lead, api].map((c) => c.switchWait?.pick.model)).toEqual(["opus", "opus"]);
  status("done");
  await pass(30_000);
  expect(made).toEqual(["opus"]);
});

test("a copy closed in the middle of a model switch doesn't stop the others from sending", async () => {
  const [lead, site] = await three();
  site.switching = { model: "opus" };
  await shut(site);
  expect(lead.switching).toBe(null);
  lead.box.set_value("go on");
  lead.send(lead.cx);
  await pass(5000);
  expect(sent).toEqual(["go on"]);
});

test("the others wait while a closed copy's model switch is still typed", async () => {
  const [lead, site] = await three();
  site.switching = { model: "opus" };
  site.talk.switched = sleep(3000);
  const closing = shut(site);
  await settle();
  expect(lead.sending()).toBe(true);
  await closing;
  expect(lead.sending()).toBe(false);
});

test("closing waits for no switch and no message on its way: the draft is saved at once", async () => {
  const [lead, site, api] = await three();
  for (const [c, words] of [[site, "typed before a switch"], [api, " and before a send"]] as const) {
    if (c === site) { c.switching = { model: "opus" }; c.talk.switched = new Promise(() => {}); }
    else { slow = 2000; c.box.set_value("on its way"); c.send(c.cx); slow = 0; }
    await settle();
    await go(c === site ? "shop-site" : "shop-api", c);
    await type(c, words);
    let done = false;
    c.close(c.cx).then(() => { done = true; });
    await pass(50);
    expect(done).toBe(true);
    expect(JSON.parse(read(join(app, "data/chat-drafts/t1.json"))!).text).toContain(words);
  }
  expect(lead.sending()).toBe(true); // the switch may still be typed
  await pass(61_000);
  expect(lead.switching).toBe(null);
});

test("a message that fails after its copy closed is back in the draft", async () => {
  const [lead, site] = await three();
  slow = 2000;
  onSend = () => { throw new Error("no connection"); };
  site.box.set_value("nearly gone");
  site.send(site.cx);
  await pass(100);
  site.close(site.cx);
  await pass(100);
  expect(lead.box.value()).toBe("");
  expect(lead.sending()).toBe(true);
  await pass(20_000);
  expect([lead.box.value(), lead.sending()]).toEqual(["nearly gone", false]);
});

test("a message goes though its chat closed in the middle of typing it, and a half-typed line is in the draft", async () => {
  screen = prompt("half a line in the terminal");
  const c = chat(LEAD);
  await pass(1000);
  c.box.set_value("on its way");
  c.send(c.cx);
  await pass(10);
  expect(sent).toEqual([]); // the line is still being lifted out
  await kill(c);
  await pass(30_000);
  expect(sent).toEqual(["on its way"]);
  expect(saved()).toBe("half a line in the terminal");
});

test("a message whose sending never began after a close is back in the draft, and never goes", async () => {
  screen = prompt("half a line in the terminal");
  const c = chat(LEAD);
  await pass(1000);
  stopSleep = true;
  c.box.set_value("never began");
  c.send(c.cx);
  await pass(10);
  await kill(c);
  expect(saved()).toBe("");
  await pass(61_000);
  expect([sent, saved()]).toEqual([[], "never began"]);
  // it wakes after all: too late to go, and the line it lifted is kept
  stopSleep = false;
  for (const wake of stuck.splice(0)) wake();
  await pass(10_000);
  expect([sent, saved()]).toEqual([[], "half a line in the terminal\n\nnever began"]);
});

test("a message that fails long after its chat closed is in the draft, before what was written since", async () => {
  status("working");
  const c = chat(LEAD);
  await pass(1000);
  c.box.set_value("held, then late");
  c.send(c.cx, true);
  await pass(1000);
  slow = 90_000;
  onSend = () => { throw new Error("no connection"); };
  c.sendQueued(c.queue[0], c.cx);
  await pass(100);
  await kill(c);
  const next = chat(LEAD);
  await pass(1000);
  await type(next, "written since");
  await pass(1000);
  await shut(next);
  await pass(100_000);
  expect(saved()).toBe("held, then late\n\nwritten since");
  expect(readdirSync(join(app, "data/chat-held/t1"))).toEqual([]);
  const last = chat(LEAD);
  await pass(1000);
  expect(last.box.value()).toBe("held, then late\n\nwritten since");
});

test("two windows: a held message that failed is in one place", async () => {
  status("working");
  const w1 = chat(LEAD);
  await pass(1000);
  w1.box.set_value("only here");
  w1.send(w1.cx, true);
  await pass(1000);
  const w2 = chat(LEAD, new Talks());
  onSend = () => { throw new Error("no connection"); };
  status("done");
  await pass(400_000);
  const [ours, theirs] = w1.pending.length ? [w1, w2] : [w2, w1];
  await theirs.talk.list();
  expect([ours.pending.length, theirs.pending.length, theirs.queue.length, theirs.talk.now.text]).toEqual([1, 0, 0, ""]);
});

test("a message another mod sends to the lead's pane goes once", async () => {
  const [lead, site, api] = await three();
  sh["chat.sendreq"] = { pane: "p1", at: Date.now(), text: "from the Inbox" };
  for (const c of [lead, site, api]) draw(c);
  await pass(4000);
  expect(sent).toEqual(["from the Inbox"]);
});

test("held messages an earlier version kept in the draft go once", async () => {
  mkdirSync(join(app, "data/chat-drafts"), { recursive: true });
  writeFileSync(join(app, "data/chat-drafts/t1.json"), JSON.stringify({ text: "still writing", files: [], quote: null, queue: [{ id: "m1", text: "held before", files: [], quote: null }] }));
  const [, site] = await three();
  await pass(10_000);
  expect(sent).toEqual(["held before"]);
  expect(site.box.value()).toBe("still writing");
});

// ---- two windows ----

test("two windows: both write, no word is lost", async () => {
  const w1 = chat(LEAD), w2 = chat(LEAD, new Talks());
  await pass(1000);
  await type(w1, "from the first");
  await type(w2, "from the second");
  await pass(3000);
  await shut(w1); await shut(w2);
  const again = chat(LEAD, new Talks());
  await pass(100);
  expect(again.box.value()).toContain("from the first");
  expect(again.box.value()).toContain("from the second");
});

test("two windows: the draft is read again when a window comes to the front", async () => {
  const w1 = chat(LEAD), w2 = chat(LEAD, new Talks());
  await pass(1000);
  active = false; draw(w2);
  await type(w1, "written in the first");
  await pass(1000);
  active = true; draw(w2);
  await pass(100);
  expect(w2.box.value()).toBe("written in the first");
});

test("two windows: a held message goes once", async () => {
  status("working");
  const w1 = chat(LEAD);
  await pass(1000);
  w1.box.set_value("once only");
  w1.send(w1.cx, true);
  await pass(1000);
  const w2 = chat(LEAD, new Talks());
  await pass(1000);
  expect(texts(w2)).toEqual(["once only"]);
  status("done");
  await pass(30_000);
  expect(sent).toEqual(["once only"]);
  expect(readdirSync(join(app, "data/chat-held/t1"))).toEqual([]);
});

test("a message left half-sent by a window that went away comes back to the draft, never sent again", async () => {
  const dir = join(app, "data/chat-held/t1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "m1.json"), JSON.stringify({ id: "m1", text: "was it sent?", files: [], quote: null, heldAt: 1 }));
  writeFileSync(join(dir, "m1.taken"), JSON.stringify({ at: Date.now() - 3600_000 }));
  const lead = chat(LEAD);
  await pass(30_000);
  expect(sent).toEqual([]);
  expect(lead.box.value()).toBe("was it sent?");
});

test("one taken only a moment ago is left alone, and is back in the draft once it is old", async () => {
  const dir = join(app, "data/chat-held/t1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "m1.json"), JSON.stringify({ id: "m1", text: "was it sent?", files: [], quote: null, heldAt: 1 }));
  writeFileSync(join(dir, "m1.taken"), JSON.stringify({ at: Date.now() - 1000 }));
  const lead = chat(LEAD);
  await pass(30_000);
  expect([sent, lead.box.value()]).toEqual([[], ""]);
  await pass(300_000);
  await go("elsewhere"); await pass(2000);
  await go("lead", lead); await pass(100);
  expect([sent, lead.box.value()]).toEqual([[], "was it sent?"]);
});

test("two windows: words saved while another window empties its draft stay", async () => {
  const w1 = chat(LEAD), w2 = chat(LEAD, new Talks());
  await pass(1000);
  await type(w1, "sent now");
  await pass(1000);
  w1.send(w1.cx);
  await pass(1000);
  await type(w2, "still here");
  await pass(2000);
  await type(w1, "x"); await pass(1000);
  w1.box.set_value(w1.box.value().replace("x", "")); await pass(1000);
  await pass(2000);
  expect(w2.box.value()).toContain("still here");
  expect(JSON.parse(read(join(app, "data/chat-drafts/t1.json"))!).text).toContain("still here");
});

// ---- read ----

test("a copy drawn in a hidden tab, or in a window behind, reads nothing", async () => {
  const [, site, api] = await three();
  await go("elsewhere");
  status("done");
  for (const c of [site, api]) draw(c);
  await pass(10_000);
  expect(sh["chat.seen"]?.t1).toBeUndefined();
  active = false;
  await go("shop-site", site);
  await pass(10_000);
  expect(sh["chat.seen"]?.t1).toBeUndefined();
});

test("the lead finishing is told once, and not while a copy is looked at", async () => {
  const [, site] = await three();
  await go("elsewhere");
  status("working"); await pass(5000);
  sounds = 0;
  status("done"); await pass(40_000);
  expect(sounds).toBe(1);
  await go("shop-site", site);
  status("working"); await pass(5000);
  sounds = 0;
  status("done"); await pass(40_000);
  expect(sounds).toBe(0);
});

// ---- the lead is left alone ----

test("a copy never takes the lead's chat label", async () => {
  delete terms[0].labels["herdr.chat"];
  panes = panes.slice(1);
  const site = chat(COPY);
  await go("shop-site", site);
  await pass(60_000);
  expect(terms[0].labels["herdr.chat"]).toBeUndefined();
  expect(programs.some((p) => p[1] === "keep")).toBe(false);
});

test("closing a copy leaves a waiting question and the open flag; the lead's own chat releases it", async () => {
  const [lead, site] = await three();
  runs = [];
  await shut(site);
  expect(runs).toEqual([]);
  await shut(open[2]);
  expect(runs).toEqual([]);
  await shut(lead);
  expect(runs).toEqual([["asks released"], ["flag removed"]]);
});

test("the last copy closing never clears a question either", async () => {
  const site = chat(COPY);
  await go("shop-site", site);
  await pass(1000);
  runs = [];
  await shut(site);
  expect(runs).toEqual([["flag removed"]]);
});

test("Copy on a message still copies, in a copy too", async () => {
  const [lead, site] = await three();
  const got: string[] = [];
  for (const c of [lead, site]) c.copy("some words", "m1", { write_to_clipboard: (t: string) => got.push(t), timer: { after() {} } });
  expect(got).toEqual(["some words", "some words"]);
});

test("Terminal in a copy opens the lead's terminal and moves nothing", async () => {
  const [, site] = await three();
  runs = [];
  site.toTerminal();
  expect(runs).toEqual([["terminal.peek", { terminal: "t1" }]]);
});

// ---- hidden copies ----

test("hidden copies start no programs, and catch up when shown", async () => {
  const [lead, site, api] = await three();
  await pass(10_000);
  const by = new Set<any>();
  for (const c of [site, api]) for (const f of ["locate", "readAsks", "flag", "pull", "loadSpaceTasks"]) { const was = c[f]; c[f] = (...a: any[]) => { by.add(f); return was.apply(c, a); }; }
  await pass(120_000);
  expect([...by]).toEqual([]);
  expect(lead.asleep).toBe(false);
  await go("shop-site", site);
  await pass(500);
  expect(by.has("locate")).toBe(true);
});

test("a hidden copy with a message that failed rests", async () => {
  const [, site] = await three();
  onSend = () => { throw new Error("no connection"); };
  site.box.set_value("failed");
  site.send(site.cx);
  await pass(40_000);
  expect([Boolean(site.pending[0].failed), site.asleep]).toEqual([true, true]);
});

test("a copy never drawn rests too", async () => {
  chat(LEAD);
  const hidden = chat(COPY);
  await pass(10_000);
  expect(hidden.asleep).toBe(true);
  await go("shop-site", hidden);
  expect(hidden.asleep).toBe(false);
});

test("hidden copies rest when the lead is back at its shell, or can't be reached", async () => {
  for (const how of ["shell", "away"]) {
    talks.all.clear();
    terms = [{ ...terms[0], foreground: how === "shell" ? { name: "zsh", pid: 9 } : null, error: how === "away" ? "unreachable" : undefined }];
    chat(LEAD);
    const hidden = chat(COPY);
    await pass(30_000);
    expect([how, hidden.phase, hidden.asleep]).toEqual([how, how === "shell" ? "unsupported" : "finding", true]);
  }
});

test("a chat that wasn't resting still tells of a change when a copy closes", async () => {
  const [lead, site] = await three();
  await go("elsewhere");
  status("working"); await pass(5000);
  sounds = 0;
  status("done");
  await shut(site);
  await pass(5000);
  expect(sounds).toBe(1);
  expect(lead.lastStatus).toBe("done");
});

test("a copy never takes the pane of another agent's chat for its own", async () => {
  const [, site] = await three();
  terms.push({ address: "t5", state: "live", status: "idle", turn: 1, labels: { "herdr.chat": "p5" } });
  panes.push({ pane: "p5", tab: "shop-site", mod: "chat" });
  await pass(2000);
  at = { tab: "shop-site", pane: "p5" };
  site.box.emit("focus");
  await pass(1000);
  expect(site.myPane()).toBe("p2");
});

// ---- what the lead does ----

test("the lead restarted: every copy goes on with the new one", async () => {
  const [lead, site, api] = await three();
  terms = [{ ...terms[0], address: "t9", turn: 0 }];
  await pass(20_000);
  await go("shop-site", site); await pass(5000);
  await go("shop-api", api); await pass(5000);
  expect([lead, site, api].map((c) => c.addr)).toEqual(["t9", "t9", "t9"]);
});

test("restarted from a copy, the lead stays behind its own pane, which doesn't close meanwhile", async () => {
  const [lead, site, api] = await three();
  await go("shop-site", site);
  runs = [];
  site.restartOn({ agent: "claude", model: "opus", perm: "plan" }, site.cx);
  await pass(30_000);
  await go("shop-api", api); await pass(5000);
  expect(runs).toEqual([["restarted behind", "p1"]]);
  expect([lead, site, api].map((c) => c.addr)).toEqual(["t9", "t9", "t9"]);
});

test("a copy drawn while hidden gives the pane it took by mistake back to the copy that is there", async () => {
  const [, site, api] = [chat(LEAD), chat(COPY), chat(COPY)];
  await pass(100);
  at = { tab: "shop-site", pane: "p2" };
  draw(api);
  await pass(3000);
  await go("shop-site", site);
  expect([site.myPane(), api.myPane()]).toEqual(["p2", null]);
  await go("shop-api", api);
  expect([site.myPane(), api.myPane()]).toEqual(["p2", "p3"]);
});

test("two copies in one tab: the one the person types in learns its own pane", async () => {
  panes[2].tab = "shop-site";
  const [, site, api] = [chat(LEAD), chat(COPY), chat(COPY)];
  await pass(100);
  at = { tab: "shop-site", pane: "p3" };
  draw(site); draw(api);
  expect([site.myPane(), api.myPane()]).toEqual([null, null]);
  api.box.emit("focus");
  await pass(1000);
  draw(site);
  expect([site.myPane(), api.myPane()]).toEqual(["p2", "p3"]);
});

test("the lead ended: a copy stays to read, starts nothing, and goes on when the lead is back", async () => {
  const [lead, site] = await three();
  await shut(lead);
  await go("shop-site", site);
  await type(site, "unsent");
  await pass(1000);
  const was = terms[0];
  terms = []; runs = [];
  await pass(20_000);
  expect(runs).toEqual([]); // its pane isn't closed
  expect([site.phase, site.ended]).toEqual(["ready", true]);
  programs = [];
  await pass(60_000);
  expect(programs).toEqual([]);
  terms = [{ ...was, address: "t9", turn: 0 }];
  await pass(20_000);
  expect([site.addr, site.ended, site.box.value()]).toEqual(["t9", false, "unsent"]);
});

// ---- the lead's pinned tab: a copy with the project's name (SF-223) ----

const PLACES = "projects-sidebar.lead-places";
const leads = (address: string | null) => ({ leads: address === undefined ? {} : { shop: { title: "Shop", address, space: "sp1", tab: "lead" } }, spaces: { sp1: "shop" } });
const second = () => ({ ...terms[0], address: "t5", turn: 1, labels: { "herdr.chat": "p9", "herdr.chat.origin": "t5" } });

test("another session leads now: the view shows that one, and what was typed to the old lead stays with it", async () => {
  sh[PLACES] = leads("t1");
  terms.push(second());
  const own = chat(LEAD), view = chat({ ...COPY, lead: "shop" });
  await pass(1000);
  await go("shop-site", view);
  await type(view, "for the old lead");
  await pass(1000);
  sh[PLACES] = leads("t5");
  draw(view);
  await pass(5000);
  expect([view.addr, view.box.value(), view.extra]).toEqual(["t5", "", true]);
  expect(saved()).toBe("for the old lead");
  await go("lead", own); // out of sight a chat isn't redrawn: it shows the draft when it is looked at
  expect(own.box.value()).toBe("for the old lead");
  await go("shop-site", view);
  await type(view, "hello");
  expect([own.addr, own.box.value()]).toEqual(["t1", "for the old lead"]);
  expect(terms.map((t) => t.labels["herdr.chat"])).toEqual(["p1", "p9"]); // it took neither
});

test("made with an old address, it starts on who leads now", async () => {
  sh[PLACES] = leads("t5");
  terms.push(second());
  const view = chat({ ...COPY, lead: "shop" });
  await pass(1000);
  expect(view.addr).toBe("t5");
});

test("the lead restarts: the view goes on with its new terminal, and isn't sent back by a panel that is still behind", async () => {
  sh[PLACES] = leads("t1");
  const view = chat({ ...COPY, lead: "shop" });
  await pass(1000);
  await go("shop-site", view);
  await type(view, "unsent");
  terms = [{ ...terms[0], address: "t9", turn: 0 }];
  await pass(20_000);
  draw(view); await pass(1000);
  expect([view.addr, view.box.value()]).toEqual(["t9", "unsent"]);
  sh[PLACES] = leads(null); draw(view); await pass(1000);
  sh[PLACES] = leads("t9"); draw(view); await pass(1000);
  expect([view.addr, view.box.value()]).toEqual(["t9", "unsent"]);
});

// A tab another computer made carries that computer's address, which here names some other session.
test("a lead's tab from another computer never shows or reaches the session that has its address here", async () => {
  sh[PLACES] = { machine: "mac-b", leads: {}, spaces: {} };
  const view = chat({ ...COPY, lead: "shop", machine: "mac-a" });
  await pass(1000);
  await go("shop-site", view);
  sh["chat.sendreq"] = { pane: "p2", at: Date.now(), text: "for the lead" };
  draw(view); await pass(6000);
  expect([view.addr, view.talk ?? null, view.path, sent]).toEqual([null, null, null, []]);
  const said: string[] = [];
  view.notice = (_t: any, title: string) => { said.push(title); };
  draw(view);
  expect(said).toEqual(["This lead isn't known on this computer"]);
  // the project comes to this computer too: it shows the lead by the address it has here
  terms.push(second());
  sh[PLACES] = { ...leads("t5"), machine: "mac-b" };
  draw(view); await pass(6000);
  expect([view.addr, view.phase]).toEqual(["t5", "ready"]);
});

test("nothing told yet: a lead's tab waits; made here, it then goes on with the address it was made with while the lead has none", async () => {
  delete sh[PLACES];
  const view = chat({ ...COPY, lead: "shop", machine: "mac-a" });
  await pass(1000);
  expect([view.addr, sent]).toEqual([null, []]);
  sh[PLACES] = { ...leads("t1"), machine: "mac-a" };
  draw(view); await pass(3000);
  expect(view.addr).toBe("t1");
  sh[PLACES] = { ...leads(null), machine: "mac-a" };
  const again = chat({ ...COPY, lead: "shop", machine: "mac-a" }), elsewhere = chat({ ...COPY, lead: "shop", machine: "mac-b" });
  expect([again.addr, elsewhere.addr]).toEqual(["t1", null]);
});

test("a notice about the lead opens it where the person is; another agent's opens its own tab", async () => {
  sh[PLACES] = leads("t1");
  const own = chat(LEAD);
  await pass(100);
  expect(own.noticeAction("lead")).toMatchObject({ name: expect.any(String) });
  sh[PLACES] = leads("t5");
  expect(own.noticeAction("lead")).toEqual({ name: "tab.select", args: { id: "lead" } });
});
