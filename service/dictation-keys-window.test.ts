// Finish and send with one key (docs/dictation.md): in the window's chat, Enter while recording (or writing) sends what
// was typed and said as one message, Ctrl+Shift+D keeps it in the box, Esc cancels. The chat's own methods run on a
// stand-in box, microphone and gpui.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit, built, byId, handler } from "./fake-gpui";

let pane = "p1", holder: any = null;
mock.module("herdr", () => fakeHerdr({
  settings: () => ({ zoom: 1 }), theme: () => ({}), shared: (k: string) => (k === "keyboard.holder" ? holder : undefined), setShared: () => {},
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], knownAgents: () => [], props: () => ({}),
  window: () => ({ platform: "macos" }), focused: () => ({ pane }), home: () => "/nonexistent-home", appHome: () => "/nonexistent-app",
  exec: async () => ({ code: 0, stdout: "", stderr: "" }), hc: async () => ({ code: 0, stdout: "" }),
  readTextFile: async () => null, writeTextFile: async () => {}, watchFolder: () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Chat } = await import("../mods/chat/main.js");

const theme = new Proxy({} as Record<string, string>, { get: () => "#000000" });
let jobs: Promise<unknown>[] = [];
const cx: any = { notify() {}, stop_propagation() {}, sleep: () => Promise.resolve(), timer: { after: (ms: number, f: any) => { if (ms === 30) f(cx); } },
  spawn: (f: any) => { jobs.push(Promise.resolve(f(cx))); } };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.all(jobs); };

// The box: its words and where the cursor is, as gpui's textarea keeps them.
const boxOf = (text = "") => {
  let v = text, at = { start: text.length, end: text.length };
  return {
    value: () => v, set_value: (s: string) => { v = s; at = { start: s.length, end: s.length }; },
    selected_range: () => at, set_selected_range: (r: any) => { at = r; },
    replace: (s: string) => { v = v.slice(0, at.start) + s + v.slice(at.end); at = { start: at.start + s.length, end: at.start + s.length }; },
    focus() {}, cursor: (n: number) => { at = { start: n, end: n }; },
  };
};

let sent: any[] = [], said: string | null = "and merge it.", release: () => void = () => {};
// The microphone: recording; stop() writes down `said` when the test lets it (release()).
const micOf = () => {
  const dict: any = {
    state: "recording", n: 1, started: Date.now(), error: null, retrying: false, cancelled: 0,
    stop: () => {
      dict.state = "writing";
      dict.doneAt = Date.now();
      return new Promise<string>((done) => { release = () => { const mine = dict.state === "writing"; dict.state = "idle"; done(mine ? said ?? "" : ""); }; });
    },
    cancel: () => { dict.state = "idle"; dict.n++; dict.cancelled++; },
    discard() {},
  };
  return dict;
};

const chat = (typed = "") => {
  const c: any = Object.create(Chat.prototype);
  Object.assign(c, {
    addr: "t1", phase: "ready", ended: false, call: null, box: boxOf(typed), dict: micOf(), files: [], quote: null, recall: -1,
    picked: [], pickedTasks: [], pickedSessions: [], press: null, talk: null, dictSend: null, asks: [], pending: [], queue: [], sasks: [],
    slashSel: 0, slashOff: null, cmds: [], focused: true, recW: 700, wakes: 0,
    deliver: (m: any) => sent.push(m), hold: (m: any) => sent.push({ ...m, held: true }), saveSoon() {}, status: () => "idle",
    nextMessage: () => null, modelCommand() {}, takeBox() {}, followLevels: async () => {}, dictFlow: { stopped() {}, draw: () => null, said: "" },
  });
  return c;
};
const texts = () => sent.map((m) => m.text);
const finish = async () => { release(); await settle(); };

beforeEach(() => { jobs = []; sent = []; said = "and merge it."; pane = "p1"; holder = null; });

describe("Enter while recording", () => {
  test("finishes, writes it down and sends it with what was typed, as one message", async () => {
    const c = chat("Check the tests");
    c.enter(cx, false);
    expect(c.dict.state).toBe("writing");
    expect(sent).toEqual([]);
    await finish();
    expect(texts()).toEqual(["Check the tests and merge it."]);
    expect(c.box.value()).toBe("");
  });

  test("sends attachments and a quote with it, as Enter does today", async () => {
    const c = chat();
    c.files = [{ name: "a.png", path: "/x/a.png", image: true }];
    c.quote = { text: "their words" };
    c.enter(cx, false);
    await finish();
    expect(sent).toMatchObject([{ text: "and merge it.", quote: { text: "their words" }, files: [{ path: "/x/a.png" }] }]);
  });

  test("Ctrl+Enter holds it while the agent works", async () => {
    const c = chat();
    c.status = () => "working";
    c.enter(cx, true);
    await finish();
    expect(sent).toMatchObject([{ text: "and merge it.", held: true }]);
  });

  test("puts a space between the typed words and the said ones only at the end", async () => {
    const c = chat("one three");
    c.box.cursor(3);
    c.enter(cx, false);
    said = " two";
    await finish();
    expect(texts()).toEqual(["one two three"]);
  });

  test.each([["nothing heard, or it failed", ""], ["only spaces", "  "]])("%s: sends nothing and keeps what was typed", async (_n, words) => {
    const c = chat("Check the tests");
    c.enter(cx, false);
    said = words;
    await finish();
    expect(sent).toEqual([]);
    expect(c.box.value()).toBe("Check the tests");
  });

  test("cancelled while writing: sends nothing", async () => {
    const c = chat("typed");
    c.enter(cx, false);
    c.cancelDictation(cx);
    await finish();
    expect(sent).toEqual([]);
    expect(c.box.value()).toBe("typed");
  });

  test.each([
    ["changed the text", (c: any) => c.box.set_value("typed more")],
    ["went to another pane", () => { pane = "p2"; }],
    ["typed somewhere else in the window", () => { holder = { who: "tasks", at: Date.now() }; }],
    ["added a file", (c: any) => { c.files = [{ path: "/x/b.txt" }]; }],
  ])("the person %s meanwhile: into the box, not sent", async (_n, moved) => {
    const c = chat("typed");
    c.enter(cx, false);
    moved(c);
    await finish();
    expect(sent).toEqual([]);
    expect(c.box.value()).toContain("and merge it.");
  });

  test("a press in the chat itself is not leaving it", async () => {
    const c = chat();
    c.enter(cx, false);
    c.press = { at: Date.now() };
    await finish();
    expect(texts()).toEqual(["and merge it."]);
  });

  test("the chat follows another lead meanwhile: the words go into the old one's draft, nothing is sent", async () => {
    const c = chat("typed");
    const old: any = { now: { text: "typed", files: [], quote: null }, put(d: any) { this.now = d; }, saves: 0, async save() { this.saves++; } };
    c.talk = old;
    c.enter(cx, false);
    c.talk = {};
    c.box.set_value("");
    await finish();
    expect(sent).toEqual([]);
    expect(c.box.value()).toBe("");
    expect(old.now.text).toBe("typed and merge it.");
    expect(old.saves).toBe(1);
  });

  test.each([["Enter", true], ["Ctrl+Shift+D", false]])("the chat closes while %s's words are written: into its draft, unsent", async (_n, send) => {
    const c = chat("typed");
    const talk: any = { key: "k", now: { text: "typed", files: [], quote: null }, copies: new Set(), put(d: any) { this.now = d; }, saves: 0, async save() { this.saves++; } };
    Object.assign(c, { talk, ownDrafts: { all: new Map() }, peers: () => [], leaveTalk: async () => {}, findBox: { release() {} }, scroll: { release() {} }, detaches: false });
    c.box.release = () => {};
    if (send) c.enter(cx, false); else c.toggleDictation(cx);
    c.addr = null;
    await c.close(cx);
    expect(c.dict.cancelled).toBe(0);
    await finish();
    expect(sent).toEqual([]);
    expect([talk.now.text, talk.saves]).toEqual(["typed and merge it.", 1]);
  });

  test.each([["heard", "and merge it.", "typed and merge it."], ["nothing heard", "", "typed"]])("closed after the chat followed a new lead, %s: the old lead's draft, and no recording left", async (_n, words, draft) => {
    said = words;
    const c = chat("typed");
    const talk: any = { key: "old", now: { text: "typed", files: [], quote: null }, copies: new Set(), put(d: any) { this.now = d; }, async save() {} };
    let dropped = 0;
    c.dict.discard = () => { dropped++; };
    Object.assign(c, { talk, ownDrafts: { all: new Map() }, peers: () => [], leaveTalk: async () => {}, findBox: { release() {} }, scroll: { release() {} } });
    c.box.release = () => {};
    c.enter(cx, false);
    c.talk = { key: "new" };
    c.addr = null;
    await c.close(cx);
    await finish();
    expect(talk.now.text).toBe(draft);
    expect(dropped).toBe(1);
  });

  test("the chat closes while recording: dropped, as before", async () => {
    const c = chat();
    Object.assign(c, { addr: null, peers: () => [], leaveTalk: async () => {}, findBox: { release() {} }, scroll: { release() {} } });
    c.box.release = () => {};
    await c.close(cx);
    expect(c.dict.cancelled).toBe(1);
  });

  test("a new line the textarea added around Ctrl+Enter is no change", async () => {
    const c = chat("typed");
    c.enter(cx, true);
    c.box.set_value("typed\n");
    await finish();
    expect(texts()).toEqual(["typed and merge it."]);
  });

  test("an open / or mention list keeps Enter for itself", () => {
    const c = chat("/co");
    c.suggestions = () => [{ name: "compact" }];
    c.pick = mock(() => {});
    c.enter(cx, false);
    expect(c.pick).toHaveBeenCalled();
    expect(c.dict.state).toBe("recording");
  });
});

describe("Ctrl+Shift+D and Enter while writing", () => {
  test("Ctrl+Shift+D (and the check mark) keeps the words in the box", async () => {
    const c = chat("typed");
    c.toggleDictation(cx);
    await finish();
    expect(sent).toEqual([]);
    expect(c.box.value()).toBe("typed and merge it.");
  });

  test("Enter while that writes sends it once written", async () => {
    const c = chat("typed");
    c.toggleDictation(cx);
    c.enter(cx, false);
    expect(sent).toEqual([]);
    await finish();
    expect(texts()).toEqual(["typed and merge it."]);
  });

  test("Enter during Try again's writing sends what is typed, as ever: its words only go into the box", () => {
    const c = chat("typed");
    c.dict.state = "writing";
    c.dict.retrying = true;
    c.enter(cx, false);
    expect(texts()).toEqual(["typed"]);
    expect(c.dictSend).toBeNull();
  });

  test("a second Enter while writing doesn't send the typed words alone", async () => {
    const c = chat("typed");
    c.enter(cx, false);
    c.enterAt = 0;
    c.enter(cx, false);
    expect(sent).toEqual([]);
    await finish();
    expect(texts()).toEqual(["typed and merge it."]);
  });
});

const drawn = (c: any, st: string | null = "idle") => { built.length = 0; c.composer(theme, st, cx); return byId("chat-composer")!; };
const context = (e: any) => e.calls.find(([n]: any) => n === "key_context")![1][0] as string;
const key = (e: any, k: string, modifiers = {}) => { let used = false; handler(e, "on_key_down")!({ key: k, modifiers }, { ...cx, stop_propagation: () => { used = true; } }); return used; };
const rowText = () => built.filter((e) => e.calls.some(([n]: any) => n === "child")).flatMap((e) => e.kids.filter((k: any) => typeof k === "string")).join(" ");

describe("the composer while recording", () => {
  test("Esc cancels and does nothing else: not the quote, not the agent", () => {
    const c = chat();
    c.quote = { text: "q" };
    const box = drawn(c, "working");
    expect(context(box).split(" ")).toContain("chat_rec");
    expect(context(box)).not.toContain("chat_stop");
    expect(key(box, "escape")).toBe(true);
    expect(c.dict.cancelled).toBe(1);
    expect(c.quote).toEqual({ text: "q" });
  });

  test("Esc cancels while writing too; Shift+Enter stays the box's own", () => {
    const c = chat("typed");
    const box = drawn(c);
    expect(key(box, "enter", { shift: true })).toBe(false);
    expect(c.dict.state).toBe("recording");
    c.toggleDictation(cx);
    expect(key(drawn(c), "escape")).toBe(true);
    expect(c.dict.state).toBe("idle");
    expect(c.box.value()).toBe("typed");
  });

  test("the keys it is bound to reach the same two things", async () => {
    const c = chat();
    const box = drawn(c);
    const action = (name: string) => box.calls.find(([n, a]: any) => n === "on_action" && a[0] === name)![1][1];
    action("chat_rec_send")({}, cx);
    expect(c.dict.state).toBe("writing");
    await finish();
    expect(texts()).toEqual(["and merge it."]);
    const d = chat();
    drawn(d).calls.find(([n, a]: any) => n === "on_action" && a[0] === "chat_rec_cancel")![1][1]({}, cx);
    expect(d.dict.cancelled).toBe(1);
  });

  test("with a mention list open the recording's keys are not bound", () => {
    const c = chat("/co");
    c.suggestions = () => [{ name: "compact" }];
    c.slashList = () => null;
    expect(context(drawn(c))).not.toContain("chat_rec");
    key(byId("chat-composer")!, "escape");
    expect(c.dict.cancelled).toBe(0);
  });

  test("idle, Esc and Enter are as before", () => {
    const c = chat("typed");
    c.dict.state = "idle";
    const box = drawn(c);
    expect(context(box)).not.toContain("chat_rec");
    key(box, "enter");
    expect(texts()).toEqual(["typed"]);
  });

  test("the row says the keys, and gives the words up when it is narrow", () => {
    const c = chat();
    drawn(c);
    expect(rowText()).toContain("Enter sends · Esc cancels");
    c.recW = 380;
    drawn(c);
    expect(rowText()).not.toContain("Enter sends");
    expect(rowText()).toContain("Recording");
    c.recW = 700;
    c.toggleDictation(cx);
    drawn(c);
    expect(rowText()).toContain("Writing…");
    expect(rowText()).toContain("Enter sends · Esc cancels");
    c.dict.retrying = true;
    drawn(c);
    expect(rowText()).toContain("Esc cancels");
    expect(rowText()).not.toContain("Enter sends");
  });
});
