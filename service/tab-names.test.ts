// Syncing given names between tabs and Claude Code sessions, with a fake world.
import { beforeEach, expect, test } from "bun:test";
import { TabNames, type State, type TabNamesIO } from "./tab-names.ts";

const EMPTY = "─────────────\n❯ \n─────────────\n  ? for shortcuts";
let tabs: { id: string; name: string; terminals: string[] }[], terminals: Map<string, any>, sessions: Record<number, any>;
let state: State | null, now: number, screen: string | null, code: number, projects: string, slots: any, seen: Record<string, number>;
let repaint: string;
let queued: (() => unknown) | null;
let sent: string[], renamed: [string, string][], reads: [string, number][];

const agent = (address: string, pid: number, o: any = {}) => ({ address, state: "live", turn: 4, labels: {}, foreground: { pid }, status: { state: "idle", app: "claude-code" }, ...o });
const session = (o: any = {}) => ({ sessionId: "s1", name: "fix-dns", nameSource: "auto", nameSince: 0, startedAt: 1, ...o });

const io: TabNamesIO = {
  spaces: () => [{ id: "sp1", tabs }],
  terminal: (a) => terminals.get(a),
  terminals: () => terminals.values(),
  slots: () => slots,
  session: (pid) => sessions[pid] ?? null,
  projects: () => projects,
  switching: () => false,
  seen: () => seen,
  screen: async () => screen,
  repaint: async () => repaint,
  send: async (_a, text, free) => {
    await queued?.();
    if (!(await free())) return { code: 1, held: true };
    sent.push(text);
    return { code };
  },
  renameTab: async (id, name) => { renamed.push([id, name]); },
  markRead: async (a, turn) => { reads.push([a, turn]); },
  load: () => (state ? structuredClone(state) : null),
  save: (s) => { state = structuredClone(s); },
  now: () => now,
};
let names: TabNames;
const tick = async (ms = 3000) => { now += ms; await names.tick(); };

beforeEach(() => {
  tabs = [{ id: "tb1", name: "API", terminals: ["t1"] }];
  terminals = new Map([["t1", agent("t1", 11)]]);
  sessions = { 11: session() };
  state = null; now = 1_000_000; screen = EMPTY; code = 0; projects = ""; slots = {}; seen = {};
  sent = []; renamed = []; reads = []; queued = null; repaint = "";
  names = new TabNames(io);
});

test("first run: only remembered", async () => {
  await tick();
  await tick();
  expect([sent, renamed]).toEqual([[], []]);
  expect(state!.tabs.tb1!.last).toMatchObject({ tab: "API", session: null, sid: "s1" });
});

test("first run: a session recognised only later is remembered too", async () => {
  sessions = {};
  await tick();
  sessions = { 11: session() };
  await tick();
  expect(sent).toEqual([]);
});

test("tab to session", async () => {
  await tick();
  tabs[0]!.name = "Web";
  await tick();
  await tick();
  sessions[11] = session({ name: "Web", nameSource: "user", nameSince: now });
  await tick();
  expect(sent).toEqual(["/rename Web"]);
  expect(renamed).toEqual([]);
});

test("session to tab", async () => {
  await tick();
  sessions[11] = session({ name: "DNS", nameSource: "user", nameSince: now });
  await tick();
  await tick();
  expect(renamed).toEqual([["tb1", "DNS"]]);
  expect(sent).toEqual([]);
});

test("an automatic topic is not a name", async () => {
  await tick();
  sessions[11] = session({ name: "other-topic" });
  await tick();
  expect([sent, renamed]).toEqual([[], []]);
});

test("a new tab named before its session: the session gets it", async () => {
  await tick();
  tabs.push({ id: "tb2", name: "Deploy", terminals: ["t2"] });
  terminals.set("t2", agent("t2", 22));
  sessions[22] = session({ sessionId: "s2", startedAt: now + 1 });
  await tick();
  expect(sent).toEqual(["/rename Deploy"]);
});

test("a new session in a named tab gets the name; a cleared name doesn't come back", async () => {
  sessions[11] = session({ name: "API", nameSource: "user" });
  await tick();
  sessions[11] = session({ sessionId: "s2" });
  await tick();
  expect(sent).toEqual(["/rename API"]);
  sessions[11] = session({ sessionId: "s2", name: "API", nameSource: "user" });
  await tick();
  tabs[0]!.name = "tb1";
  await tick();
  sessions[11] = session({ sessionId: "s3", name: "API", nameSource: "user" });
  await tick();
  expect(sent.length).toBe(1);
  expect(renamed).toEqual([]);
});

test("busy: working, a question, a draft or no prompt wait; then it goes once", async () => {
  await tick();
  tabs[0]!.name = "Web";
  for (const st of ["working", "blocked", "error"]) { terminals.get("t1").status.state = st; await tick(); }
  terminals.get("t1").status.state = "done";
  for (const s of [EMPTY.replace("❯ ", "❯ half a line"), "Do you trust this folder?\n❯ 1. Yes", null]) { screen = s; await tick(); }
  expect(sent).toEqual([]);
  screen = EMPTY;
  await tick();
  await tick();
  expect(sent).toEqual(["/rename Web"]);
});

test("a /rename made while a new session is busy still counts", async () => {
  await tick();
  tabs.push({ id: "tb2", name: "Deploy", terminals: ["t2"] });
  terminals.set("t2", agent("t2", 22, { status: { state: "working", app: "claude-code" } }));
  sessions[22] = session({ sessionId: "s2", startedAt: now + 1 });
  await tick();
  sessions[22] = session({ sessionId: "s2", startedAt: now, name: "DNS", nameSource: "user", nameSince: now + 1000 });
  await tick();
  expect(renamed).toEqual([["tb2", "DNS"]]);
  expect(sent).toEqual([]);
});

test("a failed send is tried again after a minute", async () => {
  await tick();
  tabs[0]!.name = "Web";
  code = 1;
  await tick();
  await tick();
  expect(sent.length).toBe(1);
  code = 0;
  await tick(60_000);
  expect(sent).toEqual(["/rename Web", "/rename Web"]);
});

test("read stays read, and only for the rename's own turn", async () => {
  await tick();
  tabs[0]!.name = "Web";
  await tick();
  terminals.get("t1").turn = 5;
  terminals.get("t1").status.state = "done";
  await tick();
  expect(reads).toEqual([["t1", 5]]);
  // an unread one stays unread
  tabs[0]!.name = "Shop";
  await tick();
  terminals.get("t1").turn = 6;
  await tick();
  expect(reads.length).toBe(1);
});

test("left alone: an Assistant, a task, a reviewer, a lead's tab, two agents, another machine's", async () => {
  const cases: (() => void)[] = [
    () => { terminals.get("t1").labels = { "herdr.role": "coordinator" }; },
    () => { terminals.get("t1").labels = { "herdr.task": "x" }; },
    () => { terminals.get("t1").labels = { "herdr.role": "reviewer" }; },
    () => { slots = { a: { tab: "tb1" } }; },
    () => { projects = JSON.stringify({ version: 1, projects: { a: { lead: "tab:vm-demo/sp1#Web" } } }); },
    // SF-210: the lead's own session, whatever its tab is called
    () => { terminals.get("t1").labels = { "herdr.lead": "a" }; },
    () => { projects = "{ damaged"; },
    () => { tabs[0]!.terminals.push("t2"); terminals.set("t2", agent("t2", 22, { status: { state: "idle", app: "codex" } })); },
    () => { tabs[0]!.id = "vm-demo/tb1"; },
  ];
  for (const set of cases) {
    tabs = [{ id: "tb1", name: "API", terminals: ["t1"] }]; terminals = new Map([["t1", agent("t1", 11)]]);
    state = null; slots = {}; projects = ""; sent = [];
    await tick().catch(() => {});
    tabs[0]!.name = "Web";
    set();
    await tick().catch(() => {});
    await tick().catch(() => {});
    expect([sent, renamed]).toEqual([[], []]);
  }
});

test("a send already on its way there: looked at again when its turn comes", async () => {
  await tick();
  tabs[0]!.name = "Web";
  queued = () => { terminals.get("t1").status.state = "working"; };
  await tick();
  expect(sent).toEqual([]);
  queued = null;
  terminals.get("t1").status.state = "done";
  await tick();
  expect(sent).toEqual(["/rename Web"]);
});

test("an agent restarted in Chat view is found by its chat pane", async () => {
  tabs[0] = { id: "tb1", name: "API", terminals: ["t1"], chats: ["p7"] } as any;
  terminals = new Map([["t9", agent("t9", 99, { labels: { "herdr.chat": "p7" } })]]);
  sessions = { 99: session() };
  await tick();
  tabs[0]!.name = "Web";
  await tick();
  expect(sent).toEqual(["/rename Web"]);
});

test("a greyed-out suggestion is no draft; typed words are", async () => {
  await tick();
  tabs[0]!.name = "Web";
  screen = EMPTY.replace("❯ ", "❯ run the tests");
  const painted = (words: string) => ["\x1b[2J\x1b[1;1H\x1b[2m─────────────\x1b[0m", `❯ ${words}`, "\x1b[38;5;2;2m─────────────\x1b[22m"].join("\r\n");
  repaint = painted("run the tests");
  await tick();
  expect(sent).toEqual([]);
  repaint = painted("\x1b[2mrun the tests\x1b[22m");
  await tick();
  expect(sent).toEqual(["/rename Web"]);
});

test("unsent words in the chat box or a model switch in the window hold it", async () => {
  await tick();
  tabs[0]!.name = "Web";
  for (const label of ["herdr.typing", "herdr.switching"]) {
    terminals.get("t1").labels = { [label]: String(now) };
    await tick();
  }
  expect(sent).toEqual([]);
  terminals.get("t1").labels = { "herdr.typing": String(now - 600_000) };
  await tick();
  expect(sent).toEqual(["/rename Web"]);
});

test("nothing is forgotten while the spaces aren't known", async () => {
  await tick();
  const kept = tabs;
  tabs = [];
  await tick();
  tabs = kept;
  await tick();
  expect(sent).toEqual([]);
  expect(Object.keys(state!.tabs)).toEqual(["tb1"]);
});
