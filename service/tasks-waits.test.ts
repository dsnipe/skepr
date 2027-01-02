// A wait answered in its row (SF-37): the window's Tasks panel (mods/tasks) drawn with stand-ins for gpui and herdr, its
// rows clicked as gpui sends a click, and what it writes and sends checked. No window runs here.
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { existsSync } from "fs";
import { built, byId, dispatch, element, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

const written: Record<string, string> = {};
const files: Record<string, string> = {};
const execs: { cmd: string; args: string[] }[] = [];
let namedColours = false; // a theme whose colours are their own names, to tell them apart
let showText = "Which form should I change?";
let sendCode = 0;
let showOut: any = null; // herdr-task show's whole answer, when a test sets it
let moreCode = 0;
const inputs: any[] = [];
let shown: Record<string, any> = {};
let terms: any[] = [];
let menuProps: any = undefined;
const opened: any[] = [];
const closed: string[] = [];
class Input {
  text = ""; on_: Record<string, (e: unknown, cx: unknown) => void> = {}; released = false;
  static new() { const i = new Input(); inputs.push(i); return i; }
  on(k: string, f: any) { this.on_[k] = f; }
  value() { return this.text; }
  set_value(v: string) { this.text = v; }
  focus() {} release() { this.released = true; }
}
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => [], machines: () => [], props: () => menuProps,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: (_t, k) => (namedColours ? String(k) : "#000") }),
  settings: () => ({}), shared: (k: string) => (k === "tasks.group" ? shown[k] ?? "you" : k === "addons.off" ? shown[k] ?? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: (id: string) => { closed.push(id); }, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => {},
  readTextFile: async (p: string) => files[p] ?? null,
  writeTextFile: async (p: string, text: string) => { written[p] = text; },
  exec: async (cmd: string, args: string[]) => {
    execs.push({ cmd, args });
    if (cmd.endsWith("herdr-task") && args.includes("review-more")) return { code: moreCode, stdout: moreCode ? "" : '{"ok":true}', stderr: moreCode ? "herdr-task: nothing to add" : "" };
    if (cmd.endsWith("herdr-task")) return { code: 0, stdout: JSON.stringify(showOut ?? { waits: [{ kind: "reply", text: showText }] }), stderr: "" };
    if (cmd === "hc" && args.includes("t5")) return { code: 0, stdout: `req\tt5.1.9\t${JSON.stringify(question)}\n`, stderr: "" };
    if (cmd === "sh") return { code: 0, stdout: sendCode ? '{"id":1,"error":{"message":"no"}}' : '{"id":1,"result":{}}', stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  },
};
mock.module("herdr", () => fakeHerdr(herdr));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));

let needs: any[] = [];
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: (x: any) => x.why ?? "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);
const { default: TasksMenu } = await import("../mods/tasks-menu/main.js");
const { workAmber } = await import("../mods/tasks/ui.js");

const spawned: ((cx: any) => Promise<unknown>)[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (ms: number, f: any) => { if (!ms) f(cx); } }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };

const question = { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Second endpoint or wait?", options: [{ label: "Second endpoint" }, { label: "Wait" }] }] } };
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
const askItem = (id: string, terminal: string) => ({ key: `ask:${id}`, kind: "ask", id, terminal, at: 1000 });

async function panel(list: any[] = []) {
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = list;
  t.ready = true;
  await draw(t);
  await flush();
  await draw(t);
  return t;
}
async function draw(t: any) { built.length = 0; t.render(cx); await flush(); }
// the last built with an id: the one in the tree (a row is built once for its group before the section draws it open)
const last = (id: string) => built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && a[0] === id));
const click = async (t: any, id: string) => {
  const e = last(id);
  expect(e, id).toBeTruthy();
  dispatch(e, "on_click", cx);
  await flush();
  await draw(t);
};
const texts = () => built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string"));
const key = (t: any, id: string, k: string) => { const e = last(id); const f = e.calls.filter(([n]: any) => n === "on_key_down").pop()[1][0]; f({ key: k, keystroke: k }, cx); };

beforeEach(() => {
  for (const k of Object.keys(written)) delete written[k];
  for (const k of Object.keys(files)) delete files[k];
  execs.length = 0; inputs.length = 0; sendCode = 0; needs = []; showOut = null; moreCode = 0; shown = {}; terms = []; opened.length = 0; closed.length = 0;
});

describe("Tasks: a wait answered in its row", () => {
  test("a question opens under its row, a number key picks, Submit answers it 'in Tasks' and the row leaves", async () => {
    files["/app/data/chat-asks/req/t1.1.9.json"] = JSON.stringify(question);
    needs = [askItem("t1.1.9", "t1")];
    const t = await panel();
    expect(texts()).not.toContain("Second endpoint");
    await click(t, "need-ask:t1.1.9");
    expect(texts()).toContain("Second endpoint or wait?");
    expect(texts()).toContain("Second endpoint");
    key(t, "task-ask-keys", "1");
    await draw(t);
    await click(t, "tk-q-submit-t1.1.9");
    const ans = JSON.parse(written["/app/data/chat-asks/ans/t1.1.9.json"]);
    expect(ans.hookSpecificOutput.decision.updatedInput.answers).toEqual({ "Second endpoint or wait?": "Second endpoint" });
    expect(written["/app/data/chat-asks/end/t1.1.9"]).toBe("Answered in Tasks\n");
    expect(byId("need-ask:t1.1.9")).toBeUndefined();
  });

  test("a one-line command has Allow on its row and shows whole; Allow answers it", async () => {
    files["/app/data/chat-asks/req/t2.1.9.json"] = JSON.stringify(bash("bin/migrate --staging --only the-very-long-name-of-a-table"));
    needs = [askItem("t2.1.9", "t2")];
    const t = await panel();
    expect(texts()).toContain("Run: bin/migrate --staging --only the-very-long-name-of-a-table");
    await click(t, "allow-ask:t2.1.9");
    expect(JSON.parse(written["/app/data/chat-asks/ans/t2.1.9.json"]).hookSpecificOutput.decision.behavior).toBe("allow");
    expect(written["/app/data/chat-asks/end/t2.1.9"]).toBe("Allowed in Tasks\n");
    expect(byId("need-ask:t2.1.9")).toBeUndefined();
  });

  test("a command of two lines has no Allow on its row: the card shows it all, Deny and Allow there", async () => {
    files["/app/data/chat-asks/req/t3.1.9.json"] = JSON.stringify(bash("echo safe\nrm -rf /tmp/x"));
    needs = [askItem("t3.1.9", "t3")];
    const t = await panel();
    expect(byId("allow-ask:t3.1.9")).toBeUndefined();
    await click(t, "need-ask:t3.1.9");
    expect(texts()).toContain("rm -rf /tmp/x");
    await click(t, "tk-ask-deny-t3.1.9");
    expect(JSON.parse(written["/app/data/chat-asks/ans/t3.1.9.json"]).hookSpecificOutput.decision.behavior).toBe("deny");
  });

  test("Esc closes an open card and answers nothing", async () => {
    files["/app/data/chat-asks/req/t1.1.9.json"] = JSON.stringify(question);
    needs = [askItem("t1.1.9", "t1")];
    const t = await panel();
    await click(t, "need-ask:t1.1.9");
    key(t, "task-ask-keys", "escape");
    await draw(t);
    expect(texts()).not.toContain("Second endpoint or wait?");
    expect(Object.keys(written)).toEqual([]);
  });

  test("Enter opens the first Answer row; after an answer the selection moves to the next", async () => {
    files["/app/data/chat-asks/req/t1.1.9.json"] = JSON.stringify(question);
    files["/app/data/chat-asks/req/t2.2.9.json"] = JSON.stringify(bash("ls"));
    needs = [askItem("t1.1.9", "t1"), { ...askItem("t2.2.9", "t2"), at: 2000 }];
    const t = await panel();
    key(t, "tasks", "enter");
    await draw(t);
    expect(t.openKey).toBe("ask:t1.1.9");
    key(t, "task-ask-keys", "2");
    await draw(t);
    await click(t, "tk-q-submit-t1.1.9");
    expect(t.openKey).toBeNull();
    expect(t.selKey).toBe("ask:t2.2.9");
    key(t, "tasks", "enter");
    await draw(t);
    expect(t.openKey).toBe("ask:t2.2.9");
  });

  test("a question whose card closed opens the terminal from its button, with no card to open", async () => {
    needs = [{ key: "blocked:t4", kind: "blocked", terminal: "t4", at: 1000 }];
    const t = await panel();
    expect(byId("terminal-blocked:t4")).toBeTruthy();
    expect(texts().join(" ")).toContain("· Answer in the terminal");
  });

  test("another machine's ask is read when its row opens, and answered there", async () => {
    needs = [{ key: "blocked:m1/t5", kind: "blocked", terminal: "m1/t5", at: 1000 }];
    const t = await panel();
    await click(t, "need-blocked:m1/t5");
    expect(texts()).toContain("Second endpoint or wait?");
    key(t, "task-ask-keys", "2");
    await draw(t);
    await click(t, "tk-q-submit-t5.1.9");
    const sent = execs.find((e) => e.cmd === "hc" && e.args.includes("t5.1.9") && e.args.at(-1)!.includes("answers"));
    expect(sent?.args.slice(0, 3)).toEqual(["exec", "--on", "m1"]);
    expect(sent?.args.at(-2)).toBe("Answered in Tasks");
  });

  test("a task where the worker and its reviewer both wait shows both, and answering one keeps the other", async () => {
    files["/app/data/chat-asks/req/w1.1.9.json"] = JSON.stringify(question);
    files["/app/data/chat-asks/req/rev.2.9.json"] = JSON.stringify(bash("git diff main"));
    needs = [{ ...askItem("w1.1.9", "w1"), machine: null, folder: "/f", ref: "SF-7" }, { ...askItem("rev.2.9", "rev"), at: 2000 }];
    const t = await panel(list());
    expect(byId("need-ask:w1.1.9")).toBeTruthy();
    expect(byId("need-ask:rev.2.9")).toBeTruthy();
    await click(t, "allow-ask:rev.2.9");
    expect(byId("need-ask:rev.2.9")).toBeUndefined();
    expect(byId("need-ask:w1.1.9")).toBeTruthy();
  });

  const list = () => ([{ machine: null, folder: "/f", slug: "f", prefix: "SF", name: "f", automations: [], tasks: [{ id: 7, title: "Fix the form", state: "running", needs_since: 5000 }] }]);
  const waiting = { key: "waiting:SF-7", kind: "waiting", needs: "reply", why: "Waits for your reply", machine: null, folder: "/f", ref: "SF-7", live: ["w1"], at: 1000 };

  test("a quiet agent: its last message, a box, and Send goes to the worker", async () => {
    needs = [waiting];
    const t = await panel(list());
    await click(t, "need-waiting:SF-7");
    expect(texts()).toContain("Which form should I change?");
    expect(execs.find((e) => e.args.includes("show"))?.args).toContain("SF-7");
    inputs.at(-1).text = "The signup form";
    await draw(t);
    await click(t, "tk-send-waiting:SF-7");
    // as the person: terminal.send with no caller through hc connect, never a plain hc send (another machine would wrap it)
    expect(JSON.parse(execs.find((e) => e.cmd === "sh")!.args.at(-1)!)).toMatchObject({ method: "terminal.send", params: { terminal: "w1", text: "The signup form" } });
    expect(execs.find((e) => e.cmd === "hc" && e.args[0] === "send")).toBeUndefined();
    expect(byId("need-waiting:SF-7")).toBeUndefined();
  });

  test("an f typed in an open row's box stays there; with no row open it goes to the filter", async () => {
    needs = [waiting];
    const t = await panel(list());
    let focused = 0;
    t.query.focus = () => { focused++; };
    await click(t, "need-waiting:SF-7");
    key(t, "tasks", "f");
    expect(focused).toBe(0);
    key(t, "tasks", "escape");
    await draw(t);
    key(t, "tasks", "f");
    expect(focused).toBe(1);
  });

  test("a new wait of the same agent shows at once, not after the answered one's half minute", async () => {
    needs = [waiting];
    const t = await panel(list());
    await click(t, "need-waiting:SF-7");
    inputs.at(-1).text = "one";
    await draw(t);
    await click(t, "tk-send-waiting:SF-7");
    expect(byId("need-waiting:SF-7")).toBeUndefined();
    needs = [{ ...waiting, at: 2000 }];
    await draw(t);
    expect(byId("need-waiting:SF-7")).toBeTruthy();
  });

  test("a send that fails keeps the row and says so", async () => {
    sendCode = 1;
    needs = [waiting];
    const t = await panel(list());
    await click(t, "need-waiting:SF-7");
    inputs.at(-1).text = "hi";
    await draw(t);
    await click(t, "tk-send-waiting:SF-7");
    expect(byId("need-waiting:SF-7")).toBeTruthy();
    expect(texts()).toContain("It didn't go through: open its chat.");
  });

  const review = { ...waiting, needs: "review", why: "Out of review rounds" };
  const sent = () => execs.filter((e) => e.cmd === "sh").map((e) => JSON.parse(e.args.at(-1)!).params.text);
  const openReview = async (out: any, item: any = review) => {
    needs = [item];
    showOut = out;
    const t = await panel(list());
    // a row another test left open comes back open (kept in localStorage, when some test file's page has one)
    if (t.openKey !== item.key) await click(t, `need-${item.key}`);
    return t;
  };

  test("out of review rounds is its own card: rounds used, the last findings, the worker's words and two buttons", async () => {
    await openReview({ waits: [{ kind: "review", rounds: { used: 3, of: 3 }, findings: "1 Major: the cache is never cleared", text: "One more round?" }] });
    expect(texts()).toContain("SF-7 used all its review rounds (3).");
    expect(texts()).toContain("Last round: 1 Major: the cache is never cleared");
    expect(texts()).toContain("One more round?");
    expect(byId("tk-round-waiting:SF-7")).toBeTruthy();
    expect(texts()).toContain("One more round");
    expect(texts()).not.toContain("It waits for your reply.");
  });

  test("the suggested chip 'Yes, one more' on a review card adds the round and sends no words (SF-75)", async () => {
    const t = await openReview({ waits: [{ kind: "review", want: "review-more", rounds: { used: 2, of: 2 }, text: "One more round?", source: "to the Assistant", suggest: "Yes, one more" }] });
    expect(texts()).toContain("ready needs a reviewed final commit: only One more round lets it finish.");
    const before = sent().length;
    await click(t, "tk-suggest-waiting:SF-7");
    expect(execs.some((e) => e.args.includes("review-more") && e.args.includes("SF-7"))).toBe(true);
    expect(sent().length).toBe(before);
  });

  test("a typed 'ready as it is' on a review card goes to the worker with the rule and adds no round (SF-75)", async () => {
    execs.length = 0;
    const t = await openReview({ waits: [{ kind: "review", want: "review-more", rounds: { used: 2, of: 2 }, text: "One more round?" }] });
    inputs.at(-1).text = "no, ready as it is";
    await draw(t);
    await click(t, "tk-send-waiting:SF-7");
    expect(execs.some((e) => e.args.includes("review-more"))).toBe(false);
    expect(sent().at(-1)).toContain("no, ready as it is");
    expect(sent().at(-1)).toContain("ready still refuses a final commit nobody reviewed");
  });

  test("a plain question while out of rounds (no want): a typed yes is sent as words, with no rule and no round (SF-75)", async () => {
    execs.length = 0;
    const t = await openReview({ waits: [{ kind: "review", rounds: { used: 2, of: 2 }, text: "Rebase onto main first?" }] });
    expect(texts()).not.toContain("ready needs a reviewed final commit: only One more round lets it finish.");
    inputs.at(-1).text = "yes";
    await draw(t);
    await click(t, "tk-send-waiting:SF-7");
    expect(execs.some((e) => e.args.includes("review-more"))).toBe(false);
    expect(sent().at(-1)).toBe("yes");
  });

  test("One more round runs review-more on the task's folder and the row leaves", async () => {
    const t = await openReview({ waits: [{ kind: "review", rounds: { used: 3, of: 3 } }] });
    await click(t, "tk-round-waiting:SF-7");
    const run = execs.find((e) => e.args.includes("review-more"))!;
    expect(run.args).toContain("SF-7");
    expect(run.args[run.args.indexOf("--folder") + 1]).toBe("/f");
    expect(byId("need-waiting:SF-7")).toBeUndefined();
  });

  test("a refused review-more keeps the row and says why", async () => {
    const t = await openReview({ waits: [{ kind: "review" }] });
    moreCode = 1;
    await click(t, "tk-round-waiting:SF-7");
    expect(byId("need-waiting:SF-7")).toBeTruthy();
    expect(texts().join(" ")).toContain("nothing to add");
  });

  test("a suggested answer's chip sends exactly its words", async () => {
    const t = await openReview({ waits: [{ kind: "question", text: "Keep the old endpoint?", suggest: "Yes, keep it", source: "to the Assistant" }] },
      { ...waiting, needs: "question", why: "Keep the old endpoint?" });
    expect(texts()).toContain("Keep the old endpoint?");
    expect(texts()).toContain("Sent to the Assistant");
    expect(texts()).toContain('Send "Yes, keep it"');
    expect(byId("tk-round-waiting:SF-7")).toBeUndefined();
    await click(t, "tk-suggest-waiting:SF-7");
    expect(sent()).toEqual(["Yes, keep it"]);
  });

  test("the words fall back to the row's words, and to the generic line only when nothing is known", async () => {
    await openReview({ waits: [], why: "Needs one more review round to be ready" }, waiting);
    expect(texts()).toContain("Needs one more review round to be ready");
    needs = []; showOut = { waits: [] };
    await openReview({ waits: [] }, { ...waiting, why: "", at: 3000 });
    expect(texts()).toContain("It waits for your reply.");
  });
});

// SF-39: the minimal panel. A list with two projects: A's two slots taken (one task queues), B runs one of three.
// what the planner board asks of a task (SF-66): the card in its row, with or without an agent
describe("Tasks: a board row", () => {
  const asked = (kind: string, state: string, more = {}) => [{ machine: null, folder: "/f", slug: "f", prefix: "SF", name: "f", automations: [], tasks: [{ id: 7, title: "Fix the form", state,
    needs_since: 5000, planner: { issue: 1, key: "M-7", ask: { kind, key: "M-7", at: 4000, text: "Asked: M-7 was moved on the board.", ...more } } }] }];
  const openBoard = async (kind: string, state: string, more = {}) => {
    needs = [];
    const t = await panel(asked(kind, state, more));
    if (!byId("tk-board-no-t::/f#7") && !byId("tk-board-go-t::/f#7")) await click(t, "task-:/f#7");
    return t;
  };
  const planRuns = () => execs.filter((e) => e.args.includes("plan")).map((e) => e.args);

  test("an accept: the question, Accept runs plan --confirm and Keep runs plan --keep", async () => {
    const t = await openBoard("accept", "done");
    expect(texts()).toContain("Asked: M-7 was moved on the board.");
    expect(texts()).toContain("Accept");
    expect(texts()).toContain("Keep in review");
    const id = built.map((e: any) => e.calls.find(([n]: any) => n === "id")?.[1][0]).find((x: any) => String(x).startsWith("tk-board-yes-"));
    await click(t, id);
    expect(planRuns()[0]).toEqual(expect.arrayContaining(["plan", "SF-7", "--confirm", "--folder", "/f"]));
  });

  // SF-327: an issue closed on GitHub has three answers, each goes back by its id; Enter gives the first
  const choices = [{ id: "go", label: "Keep working" }, { id: "open", label: "Open the issue again" }, { id: "cancel", label: "Cancel task" }];
  test("a closed issue: its own answers instead of a yes and a no", async () => {
    const t = await openBoard("closed", "running", { choices });
    for (const c of choices) expect(texts()).toContain(c.label);
    expect(texts()).not.toContain("Keep");
    expect([byId("tk-board-yes-t::/f#7"), byId("tk-board-no-t::/f#7")]).toEqual([undefined, undefined]);
    await click(t, "tk-board-open-t::/f#7");
    expect(planRuns()[0]).toEqual(expect.arrayContaining(["plan", "SF-7", "--answer=open", "--asked=4000"]));
    expect([t.boardMain({ kind: "closed", choices }), t.boardMain({ kind: "moved" }), t.boardMain({ kind: "sendback" })]).toEqual(["--answer=go", "--confirm", null]);
  });
  test("a repository made public: Go on writing, or Never write there", async () => {
    const t = await openBoard("public", "running");
    expect(texts()).toContain("Go on writing");
    await click(t, "tk-board-no-t::/f#7");
    expect(planRuns().at(-1)).toEqual(expect.arrayContaining(["plan", "SF-7", "--keep"]));
  });
});

describe("Tasks: the minimal panel", () => {
  const kept: Record<string, string> = {};
  let before: any;
  beforeAll(() => {
    before = (globalThis as any).localStorage;
    (globalThis as any).localStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  });
  afterAll(() => { (globalThis as any).localStorage = before; });
  beforeEach(() => { for (const k of Object.keys(kept)) delete kept[k]; });

  const projects = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp1"] }, b: { title: "Project B", members: ["sp2"] } } });
  const task = (id: number, title: string, state: string, over: any = {}) => ({ id, title, state, space: "sp1", agents: [], ...over });
  const lists = () => [
    { machine: null, folder: "/a", slug: "a", prefix: "A", name: "a", slots: 2, automations: [], tasks: [
      task(1, "Index the logs", "running"), task(2, "Clean the tests", "running"), task(3, "Add a login page", "queued"),
      task(4, "Retry uploads", "queued", { after: [9] }), task(9, "Rework the settings", "ready", { ready_at: 5000 }),
      task(5, "Speed up the search", "ready", { ready_at: 1000 }),
    ] },
    { machine: null, folder: "/b", slug: "b", prefix: "B", name: "b", slots: 3, automations: [], tasks: [task(1, "Add CSV export", "running", { space: "sp2" })] },
  ];
  const working = () => ["a#1", "a#2", "b#1"].map((k, i) => ({ address: `w${i}`, state: "live", status: "working", labels: { "herdr.task": k } }));
  async function open(list = lists(), { waits = true } = {}) {
    terms = working();
    const t: any = new Tasks();
    t.init({}, cx);
    if (!waits) t.waitsClosed.add(""); // Waits on you is open unless closed (SF-88)
    spawned.length = 0;
    t.lists = list; t.ready = true; t.projectsText = projects; t.width = 480;
    await draw(t); await flush(); await draw(t);
    return t;
  }

  // The header's Plan button (SF-57)
  const linked = (key: string) => ({ planner: { issue: 1, key } });
  const planLists = (more: any[]) => [{ ...lists()[0], tasks: more }, lists()[1]];
  const button = () => last("task-plan");
  const says = () => button().kids.flatMap((k: any) => (typeof k === "string" ? [k] : k.kids ?? []));
  const waitingPlan = [
    task(20, "Login fails", "todo", linked("M-1")), task(21, "Keyboard map", "todo", linked("M-2")),
    task(22, "Weekly bump", "scheduled", linked("M-3")), task(23, "Held", "todo", { after: [20], ...linked("M-4") }),
    task(24, "Running", "running", linked("M-5")), task(25, "Queued", "queued", linked("M-6")),
    task(26, "Finished", "done", linked("M-7")), task(27, "Not in the plan", "todo"),
  ];

  test("the Plan button counts the To do tasks, linked to the plan or not: none at 0", async () => {
    await open(planLists(waitingPlan));
    expect(says()).toEqual(["Plan", "4"]);
    // after the scope button, then ⋯, then the two view buttons (SF-87)
    const head = built.findLast((e: any) => e.kids.includes(button())) as any;
    expect(head.kids.indexOf(button())).toBeGreaterThan(head.kids.indexOf(last("task-scope")));
    expect(head.kids.indexOf(last("task-more"))).toBe(head.kids.indexOf(button()) + 1);
    expect(head.kids.indexOf(last("task-views"))).toBe(head.kids.indexOf(button()) + 2);
    await open(planLists([task(24, "Running", "running", linked("M-5"))]));
    expect(says()).toEqual(["Plan"]);
    await open();
    expect(says()).toEqual(["Plan"]);
  });

  test("the Plan button's count follows the scope", async () => {
    const t = await open(planLists(waitingPlan));
    // a scope while searching keeps the main header (a project's view has none of it)
    shown["tasks.scope"] = "p:b";
    t.searchOpen = true; inputs.at(-1).text = "a";
    await draw(t);
    expect(says()).toEqual(["Plan"]);
    shown["tasks.scope"] = "p:a";
    await draw(t);
    expect(says()).toEqual(["Plan", "4"]);
    inputs.at(-1).text = "";
    await draw(t);
    expect(says()).toEqual(["Plan", "4"]); // a project's list keeps the header (SF-87)
  });

  test("the Plan button is lit while the Plan window is open; a click opens or closes it", async () => {
    namedColours = true;
    const t = await open();
    const call = (name: string) => button().calls.filter(([n]: any) => n === name).map(([, a]: any) => a[0]);
    expect(call("bg")).toEqual([]);
    expect(call("accessibility_label")).toEqual(["Plan · P"]);
    await click(t, "task-plan");
    expect(opened.at(-1)).toEqual({ mod: "plan", kind: "dialog", width: 640, height: 0.8, props: { dialog: true } });
    expect(closed).toEqual([]);
    shown["plan.shown"] = "o7"; // what mods/plan writes once it is up
    await draw(t);
    expect(call("bg")).toEqual(["selected"]);
    expect(call("text_color")).toEqual(["foreground"]);
    const before = opened.length;
    await click(t, "task-plan");
    expect(closed).toEqual(["o7"]);
    expect(opened.length).toBe(before);
    expect(shown["plan.shown"]).toBeNull();
    expect(call("bg")).toEqual([]);
    namedColours = false;
  });

  // To Herdr a click on the button is a click beside the dialog. Whenever it closes the dialog (before the press, between
  // the press and the click, or not at all), that click must not open the Plan again.
  for (const [when, run] of [
    ["before the press", (b: any, shut: () => void) => { shut(); dispatch(b, "on_mouse_down"); dispatch(b, "on_click"); }],
    ["between the press and a slow click", (b: any, shut: () => void) => { dispatch(b, "on_mouse_down"); shut(); shown["plan.closed"] = { at: Date.now() - 5000 }; dispatch(b, "on_click"); }],
    ["with no press reaching the button", (b: any, shut: () => void) => { shut(); dispatch(b, "on_click"); }],
    ["not at all", (b: any) => { dispatch(b, "on_mouse_down"); dispatch(b, "on_click"); }],
  ] as const) {
    test(`a click on the Plan button closes the dialog and doesn't reopen it: Herdr closes it ${when}`, async () => {
      const t = await open();
      shown["plan.shown"] = "o7";
      await draw(t);
      const before = opened.length;
      // what mods/plan's close() writes
      run(button(), () => { shown["plan.shown"] = null; shown["plan.closed"] = { at: Date.now() }; });
      expect(opened.length).toBe(before);
      expect(shown["plan.shown"]).toBeNull();
      // and the next click, later, opens it
      shown["plan.closed"] = { at: Date.now() - 1000 };
      await draw(t);
      dispatch(button(), "on_mouse_down");
      dispatch(button(), "on_click");
      expect(opened.length).toBe(before + 1);
    });
  }

  test("a narrow header drops the Plan word first, then the number, and keeps the scope button", async () => {
    const t = await open(planLists(waitingPlan));
    for (const [width, words] of [[480, ["Plan", "4"]], [360, ["4"]], [300, []]] as const) {
      t.width = width;
      await draw(t);
      expect(says(), String(width)).toEqual([...words]);
      expect(byId("task-scope")).toBeTruthy();
    }
  });

  test("no search field and no status chips until asked for; F opens the field and Esc hides it when empty", async () => {
    const t = await open();
    expect(byId("task-search")).toBeUndefined();
    expect(byId("task-filter")).toBeUndefined();
    key(t, "tasks", "f");
    await draw(t);
    expect(byId("task-search")).toBeTruthy();
    expect(byId("task-filter")).toBeTruthy();
    t.clearSearch(cx);
    await draw(t);
    expect(byId("task-search")).toBeUndefined();
  });

  test("the jump opens the field with its words, out of any scope", async () => {
    const t = await open();
    shown["tasks.scope"] = "p:b";
    shown["tasks.searchreq"] = { q: "login", at: Date.now() };
    await draw(t); await draw(t);
    expect(byId("task-search")).toBeTruthy();
    expect(shown["tasks.scope"]).toBe("");
    expect(texts()).toContain("Add a login page");
  });

  // SF-87: Tasks v5. The overview (a row per project at work, then the Next line) and the list (the strip of rings, then
  // Working, Next and Done today), Waits on you pinned under the header in both.
  const tree = (t: any) => { built.length = 0; return t.render(cx); };
  const words = (e: any) => { const out: string[] = []; const walk = (x: any) => (typeof x === "string" ? out.push(x) : x?.kids?.forEach(walk)); walk(e); return out; };
  const find = (e: any, id: string): any => { if (!e?.calls) return null; if (e.calls.some(([n, a]: any) => n === "id" && a[0] === id)) return e; for (const k of e.kids) { const f = find(k, id); if (f) return f; } return null; };
  const srcs = (e: any) => { const out: string[] = []; const walk = (x: any) => { if (!x?.calls) return; out.push(...x.calls.filter(([n]: any) => n === "src").map(([, a]: any) => a[0])); x.kids.forEach(walk); }; walk(e); return out; };
  const call = (e: any, name: string) => e?.calls.filter(([n]: any) => n === name).map(([, a]: any) => a[0]);
  const ids = (e: any, re: RegExp) => { const out: string[] = []; const walk = (x: any) => { if (!x?.calls) return; for (const [n, a] of x.calls) if (n === "id" && re.test(String(a[0]))) out.push(a[0]); x.kids.forEach(walk); }; walk(e); return out; };
  const list = () => { shown["tasks.view"] = "list"; };

  test("the overview: a row per project at work with its ring, its words and its slots, then the Next line; no task rows", async () => {
    const t = await open(lists(), { waits: false });
    const root = tree(t);
    expect(find(root, "task-strip")).toBeNull();
    const a = find(root, "line-p:a"), b = find(root, "line-p:b");
    expect(words(a)).toEqual(["Project A", "2 to review", "·", "1 waiting for a slot", "2 / 2", "slots"]);
    expect(words(b)).toEqual(["Project B", "1 working", "1 / 3", "slots"]);
    expect(call(a, "h")).toEqual([59]);
    // the ring: the track, and the arc of slots taken; amber while anything works
    expect(srcs(a).filter((s) => s.includes("/ring/"))).toEqual(["mods/tasks/ring/track.svg", "mods/tasks/ring/100.svg"]);
    expect(srcs(b).filter((s) => s.includes("/ring/"))).toEqual(["mods/tasks/ring/track.svg", "mods/tasks/ring/35.svg"]);
    const arc = (e: any, n: string) => { let f: any = null; const walk = (x: any) => { if (x?.calls?.some(([k, v]: any) => k === "src" && v[0] === n)) f = x; x?.kids?.forEach(walk); }; walk(e); return call(f, "text_color")[0]; };
    expect(arc(a, "mods/tasks/ring/100.svg")).toBe(workAmber());
    expect(arc(b, "mods/tasks/ring/35.svg")).toBe(workAmber());
    expect(words(find(root, "task-next-line"))).toEqual(["Next 1", "· 1 blocked"]);
    expect(words(find(root, "task-list"))).not.toContain("Add a login page");
  });

  test("Projects off: a row and a ring per space at work", async () => {
    shown["addons.off"] = ["projects"];
    const t = await open(lists(), { waits: false });
    const ids = (root: any) => { const out: string[] = []; const walk = (x: any) => { if (!x?.calls) return; const id = call(x, "id")?.[0]; if (typeof id === "string" && /^(line|ring)-/.test(id)) out.push(id); x?.kids?.forEach(walk); }; walk(root); return out; };
    expect(ids(tree(t))).toEqual(["line-s:a", "line-s:b"]);
    expect(words(find(tree(t), "line-s:b"))).toContain("1 / 3");
    shown["tasks.view"] = "list";
    expect(ids(tree(t))).toEqual(["ring-s:a", "ring-s:b"]);
    delete shown["addons.off"];
  });

  test("the task list ends with the Archived link, and it opens the archived tasks", async () => {
    const list = lists();
    list[0].tasks.push(task(30, "Old spike", "done", { archived: 4000 }));
    const t = await open(list, { waits: false });
    shown["tasks.view"] = "list";
    await draw(t);
    expect(byId("task-archived")).toBeTruthy();
    // the very last row of the list, after every group
    const area = built.findLast((e: any) => e.calls && call(e, "id")?.[0] === "task-list") as any;
    expect(words(area.kids.at(-1).kids.at(-1)).slice(0, 1)).toEqual(["Archived"]); // the list's body wraps its groups
    await click(t, "task-archived");
    expect(t.archivedOpen).toBe(true);
    expect(texts()).toContain("Old spike");
  });

  test("a project's row counts what waits as the pinned row does: a task whose own state needs the person is stuck", async () => {
    const list = lists();
    list[1].tasks.push(task(2, "Sync the feeds", "running", { space: "sp2", needs_since: 3000 }));
    const t = await open(list, { waits: false });
    const root = tree(t);
    expect(words(find(root, "task-waits")).slice(0, 3)).toEqual(["Waits on you", "1", "2"]);   // to answer, ready
    expect(words(find(root, "line-p:b"))).toEqual(["Project B", "1 stuck", "1 / 3", "slots"]);
  });

  test("Waits on you is pinned under the header, 46 tall at 2, 0 and 2 again, in both views; opened, its rows lead the scroll area", async () => {
    const t = await open(lists(), { waits: false });
    const bar = (root: any) => find(root, "task-waits");
    for (const view of ["overview", "list"]) {
      shown["tasks.view"] = view;
      let root = tree(t);
      // a child of the panel, right after the header, never inside the scroll area
      expect(root.kids.map((k: any) => call(k, "id")?.[0]).slice(0, 2)).toEqual(["task-head", "task-waits-band"]);
      expect(find(find(root, "task-list"), "task-waits")).toBeNull();
      expect(call(bar(root), "h")).toEqual([46]);
      expect(words(bar(root)).slice(0, 2)).toEqual(["Waits on you", "2"]);
      // none: the same row and height, a muted check, 0, nothing to open
      const calm = lists();
      for (const x of calm[0].tasks as any[]) if (x.state === "ready") x.state = "done";
      t.lists = calm;
      root = tree(t);
      expect(call(bar(root), "h")).toEqual([46]);
      expect(words(bar(root)).slice(0, 2)).toEqual(["Waits on you", "0"]);
      expect(srcs(bar(root))).toEqual(["mods/tasks/v5/check.svg"]);
      expect(call(bar(root), "on_click")).toEqual([]);
      t.lists = lists();
      root = tree(t);
      expect(call(bar(root), "h")).toEqual([46]);
      expect(words(bar(root)).slice(0, 2)).toEqual(["Waits on you", "2"]);
    }
    // opened: the rows right under the Waits row in both views, the strip or the projects below them (SF-88)
    await click(t, "task-waits");
    for (const view of ["overview", "list"]) {
      shown["tasks.view"] = view;
      const root = tree(t);
      const ids = root.kids.map((k: any) => call(k, "id")?.[0]);
      expect(ids.slice(0, 3)).toEqual(["task-head", "task-waits-band", "task-requests-box"]);
      expect(ids[3]).toStartWith(view === "list" ? "task-strip-in" : "task-ask-keys");
      expect(find(find(root, "task-list"), "task-requests")).toBeNull(); // not in the scroll area
      expect(words(root).filter((x) => x === "Rework the settings")).toEqual(["Rework the settings"]);
    }
    // remembered for this scope only
    expect(t.waitsClosed.has("")).toBe(false);
    shown["tasks.scope"] = "p:a";
    expect(find(tree(t), "task-requests")).toBeTruthy(); // a new scope starts open
  });

  test("Waits on you is open by default, a close is remembered for its scope and across reloads, and nothing waiting opens nothing", async () => {
    const kept: Record<string, string> = {};
    const real = (globalThis as any).localStorage;
    (globalThis as any).localStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: () => {} };
    try {
      let t = await open(lists(), { waits: true });
      expect(find(tree(t), "task-requests")).toBeTruthy();
      await click(t, "task-waits");
      expect(find(tree(t), "task-requests")).toBeNull();
      expect(JSON.parse(kept.waitsclosed)).toEqual([""]);
      t = await open(lists()); // a reload
      expect(find(tree(t), "task-requests")).toBeNull();
      shown["tasks.scope"] = "p:a"; // another scope is still open
      expect(find(tree(t), "task-requests")).toBeTruthy();
      shown["tasks.scope"] = "";
      tree(t);
      await click(t, "task-waits");
      expect(JSON.parse(kept.waitsclosed)).toEqual([]);
      // nothing waiting: no empty disclosure
      const calm = lists();
      for (const x of calm[0].tasks as any[]) if (x.state === "ready") x.state = "done";
      t = await open(calm);
      expect(find(tree(t), "task-requests")).toBeNull();
      expect(find(tree(t), "task-requests-box")).toBeNull();
    } finally { (globalThis as any).localStorage = real; }
  });

  test("Next opens the list with the keyboard on its button; layers or Esc goes back to the overview", async () => {
    const t = await open(lists(), { waits: false });
    const focused: string[] = [];
    t.viewFocus = { overview: { focus: () => focused.push("overview") }, list: { focus: () => focused.push("list") } };
    await click(t, "task-next-line");
    expect(shown["tasks.view"]).toBe("list");
    expect(focused).toEqual(["list"]);
    let root = tree(t);
    expect(find(root, "task-strip")).toBeTruthy();
    expect(find(root, "task-projects")).toBeNull(); // never both views
    expect(call(find(root, "task-view-list"), "aria_selected")).toEqual([true]);
    expect(call(find(root, "task-view-overview"), "aria_selected")).toEqual([false]);
    expect(call(find(root, "task-view-list"), "accessibility_label")).toEqual(["Task list"]);
    key(t, "tasks", "escape");
    expect(shown["tasks.view"]).toBe("overview");
    expect(focused).toEqual(["list", "overview"]);
    await click(t, "task-view-list");
    expect(shown["tasks.view"]).toBe("list");
    await click(t, "task-view-overview");
    expect(shown["tasks.view"]).toBe("overview");
    root = tree(t);
    expect(find(root, "task-projects")).toBeTruthy();
  });

  test("a project's row opens its list, its ring picked and holding the keyboard; picked again, every project, still the list", async () => {
    namedColours = true;
    const t = await open(lists(), { waits: false });
    const focused: number[] = [];
    t.ringFocus = t.ringFocus.map((_: any, i: number) => ({ focus: () => focused.push(i) }));
    await click(t, "line-p:b");
    expect(shown["tasks.scope"]).toBe("p:b");
    expect(shown["tasks.view"]).toBe("list");
    expect(focused).toEqual([1]);
    let root = tree(t);
    expect(call(find(root, "ring-p:b"), "bg")).toEqual(["selected"]);
    expect(call(find(root, "ring-p:a"), "bg")).toEqual([]);
    expect(words(find(root, "task-scope"))).toContain("Project B");
    expect(words(find(root, "task-list"))).toContain("Add CSV export");
    expect(words(find(root, "task-list"))).not.toContain("Index the logs");
    // every ring stays, in its place, with its own numbers
    expect(ids(find(root, "task-strip"), /^ring-/)).toEqual(["ring-p:a", "ring-p:b"]);
    await click(t, "ring-p:b");
    expect(shown["tasks.scope"]).toBe("");
    expect(shown["tasks.view"]).toBe("list");
    root = tree(t);
    expect(words(find(root, "task-list"))).toContain("Index the logs");
    expect(ids(find(root, "task-strip"), /^ring-/)).toEqual(["ring-p:a", "ring-p:b"]);
    await click(t, "ring-p:a");
    expect(shown["tasks.scope"]).toBe("p:a");
    expect(focused).toEqual([1, 1, 0]);
    namedColours = false;
  });

  test("a project picked in the header's menu (or the Plan, or a new task) shows the list; All projects keeps it", async () => {
    const t = await open(lists(), { waits: false });
    shown["tasks.scope"] = "p:b";
    await draw(t);
    expect(shown["tasks.view"]).toBe("list");
    shown["tasks.scope"] = "";
    await draw(t);
    expect(shown["tasks.view"]).toBe("list");
    expect(find(tree(t), "task-strip")).toBeTruthy();
  });

  test("the picked project's work all done: every project again, still the list", async () => {
    const t = await open(lists(), { waits: false });
    await click(t, "line-p:b");
    expect(shown["tasks.scope"]).toBe("p:b");
    const l = lists();
    (l[1].tasks[0] as any).state = "done";
    t.lists = l;
    await draw(t);
    expect(shown["tasks.scope"]).toBe("");
    expect(shown["tasks.view"]).toBe("list");
    // a project with no work picked from the menu stays picked (its list says nothing runs)
    shown["tasks.scope"] = "p:b";
    await draw(t); await draw(t);
    expect(shown["tasks.scope"]).toBe("p:b");
  });

  test("searching, the matching waits are under the search field, which they never push down", async () => {
    const t = await open();
    t.searchOpen = true;
    const root = tree(t);
    expect(root.kids.map((k: any) => call(k, "id")?.[0])).not.toContain("task-requests-box");
    expect(find(find(root, "task-list"), "task-requests-box")).toBeTruthy();
  });

  test("opening Waits on you shows its rows from the first", async () => {
    const t = await open(lists(), { waits: false });
    const went: number[] = [];
    t.reqScroll = { scroll_to_item: (i: number) => went.push(i) };
    await click(t, "task-waits");
    expect(went).toEqual([0]);
    await click(t, "task-waits");
    expect(went).toEqual([0]);
  });

  test("a wait shows once: in the opened Waits rows, never under Working or Next as well", async () => {
    list();
    const t = await open();
    const root = tree(t), area = find(root, "task-list");
    for (const title of ["Rework the settings", "Speed up the search"]) expect(words(root).filter((x) => x === title)).toEqual([title]);
    expect(words(area)).toContain("Working");
    expect(words(area)).toContain("Index the logs");
  });

  test("the strip: short labels when narrow, full names when wide; the full name, its slots and its queue as its accessible name, no tooltip (SHEP-25)", async () => {
    list();
    const t = await open(lists(), { waits: false });
    t.width = 340;
    let root = tree(t);
    expect(words(find(root, "task-strip"))).toEqual(["A", "B"]);
    expect(call(find(root, "ring-p:a"), "accessibility_label")).toEqual(["Project A, 2 of 2 slots taken, full, 1 waiting for a slot"]);
    expect(call(find(root, "ring-p:a"), "tooltip")).toEqual([]);
    expect(call(find(root, "ring-p:b"), "accessibility_label")).toEqual(["Project B, 1 of 3 slots taken"]);
    t.width = 480;
    root = tree(t);
    expect(words(find(root, "task-strip"))).toEqual(["Project A", "Project B"]);
    expect(call(find(root, "task-strip"), "overflow_x_scroll")).toEqual([]);
  });

  test("slots not known: a dashed ring and how many run; many projects: the strip scrolls inside itself", async () => {
    const l = lists();
    (l[1] as any).slots = null;
    const t = await open(l, { waits: false });
    let root = tree(t);
    expect(words(find(root, "line-p:b")).slice(-2)).toEqual(["1", "running"]);
    expect(srcs(find(root, "line-p:b"))).toContain("mods/tasks/ring/unknown.svg");
    const many: any = { version: 1, projects: {} };
    const ls = Array.from({ length: 9 }, (_, i) => {
      many.projects["p" + i] = { title: "Project number " + i, members: ["s" + i] };
      return { machine: null, folder: "/p" + i, slug: "p" + i, prefix: "P" + i, name: "p" + i, slots: 2, automations: [], tasks: [task(1, "Work " + i, "queued", { space: "s" + i })] };
    });
    list();
    t.lists = ls; t.projectsText = JSON.stringify(many);
    root = tree(t);
    expect(ids(find(root, "task-strip"), /^ring-/).length).toBe(9);
    expect(call(find(root, "task-strip"), "overflow_x_scroll")).toEqual([undefined]);
  });

  test("a project with no slot taken has its row: in checks, merging, queued; only To do, none", async () => {
    const only = (...tasks: any[]) => [{ machine: null, folder: "/a", slug: "a", prefix: "A", name: "a", slots: 2, automations: [], tasks }];
    // ids 3 and on: no agent runs them (working() has a#1 and a#2)
    for (const [tasks, said] of [
      [[task(3, "Fix the form", "ready", { ready_at: 1, pr: { wait: "Checks running" } })], ["1 in checks"]],
      [[task(3, "Fix the form", "ready", { ready_at: 1, auto_merge: true, pr: {} })], ["1 merging"]],
      [[task(3, "Fix the form", "queued"), task(4, "Retry uploads", "queued", { after: [3] })], ["Next 1", "·", "1 blocked"]],
    ] as const) {
      const t = await open(only(...tasks), { waits: false });
      const row = find(tree(t), "line-p:a");
      expect(row, said.join()).toBeTruthy();
      expect(words(row)).toEqual(["Project A", ...said, "0 / 2", "slots"]);
    }
    const t = await open(only(task(1, "Fix the form", "todo")), { waits: false });
    const root = tree(t);
    expect(find(root, "line-p:a")).toBeNull();
    expect(words(find(root, "task-list"))).toContain("Nothing running or queued. Later work is in Plan.");
  });

  test("nothing waits: the pinned row says 0 with a muted check, and when the person last answered where known", async () => {
    const calm = () => lists().map((l) => ({ ...l, tasks: l.tasks.map((x: any) => ({ ...x, state: "done", done_at: 1 })) }));
    namedColours = true;
    let t = await open(calm(), { waits: false });
    const bar = () => find(tree(t), "task-waits");
    expect(words(bar())).toEqual(["Waits on you", "0"]);
    expect(call(bar().kids[0], "text_color")).toEqual(["dim"]);
    namedColours = false;
    const answered = calm();
    (answered[0].tasks[0] as any).answered_at = Date.now() - 12 * 60000;
    t = await open(answered, { waits: false });
    expect(words(bar())).toEqual(["Waits on you", "0", "· last answer 12 m ago"]);
    // narrow: the age goes first, never the label or the count
    t.width = 250;
    expect(words(bar())).toEqual(["Waits on you", "0"]);
  });

  test("the list: Working, Next in order with the blocked ones, Done today folded and remembered", async () => {
    list();
    const l = lists();
    l[0].tasks.push(task(20, "Old work", "done", { done_at: Date.now() / 1000 }), task(21, "Older work", "done", { done_at: Date.now() / 1000 - 3 * 86400 }));
    const t = await open(l, { waits: false });
    let area = find(tree(t), "task-list");
    const said = words(area);
    expect(said.filter((x) => ["Working", "Next", "1 in order · 1 blocked", "Done today 1"].includes(x))).toEqual(["Working", "Next", "1 in order · 1 blocked", "Done today 1"]);
    expect(said).toContain("· Project B"); // every project shown: rows say theirs
    expect(said).not.toContain("Old work");
    await click(t, "task-project-done-line");
    expect(words(find(tree(t), "task-list"))).toContain("Old work");
    expect(words(find(tree(await open(l, { waits: false })), "task-list"))).toContain("Old work");
    expect(words(find(tree(t), "task-list"))).not.toContain("Older work");
  });

  test("Esc steps back: the search first, then the list to the overview", async () => {
    list();
    const t = await open(lists(), { waits: false });
    key(t, "tasks", "f");
    await draw(t);
    t.searching = false; // the keyboard back on the list
    t.query.set_value("login");
    await draw(t);
    key(t, "tasks", "escape");
    expect(t.query.value()).toBe("");
    expect(shown["tasks.view"]).toBe("list");
    key(t, "tasks", "escape");
    expect(t.searchOpen).toBe(false);
    expect(shown["tasks.view"]).toBe("list");
    key(t, "tasks", "escape");
    expect(shown["tasks.view"]).toBe("overview");
  });

  test("a wait that holds a task goes first in its group and says how many", async () => {
    await open();
    const rows = texts().filter((x: any) => x === "Rework the settings" || x === "Speed up the search");
    expect(rows).toEqual(["Rework the settings", "Speed up the search"]);
    expect(texts()).toContain("unblocks 1");
  });

  test("a row with a priority has its mark before the id: urgent a red square, else 1 to 3 of 3 bars; none, nothing (SF-42)", async () => {
    list();
    const l = lists();
    const priorities: Record<number, string> = { 9: "urgent", 5: "medium" };
    for (const x of l[0].tasks as any[]) x.priority = priorities[x.id];
    const t = await open(l);
    const at = (e: any, name: string) => e.calls.find(([n]: any) => n === name)?.[1][0];
    // the second line of a task's row: the mark, then the id
    const before = (ref: string) => {
      const line = built.findLast((e: any) => e.kids.some((k: any) => k?.kids?.includes(ref)));
      expect(line, ref).toBeTruthy();
      return line.kids[line.kids.findIndex((k: any) => k?.kids?.includes(ref)) - 1];
    };
    expect(before("A-9").kids).toEqual(["!"]);
    const bars = before("A-5").kids;
    expect(bars.map((b: any) => at(b, "h"))).toEqual([4, 7, 10]);
    namedColours = true;
    await draw(t);
    expect(before("A-5").kids.map((b: any) => at(b, "bg"))).toEqual(["muted", "muted", "border"]);
    namedColours = false;
  });

  test("a scope is its project's view only, and the menu's counts stay whole", async () => {
    shown["tasks.scope"] = "p:b";
    await open();
    expect(texts()).toContain("Project B");
    expect(texts()).not.toContain("Speed up the search");
    expect(texts()).not.toContain("2/2");
    expect(byId("task-project-waits")).toBeUndefined();
    shown["tasks.scope"] = "";
    await click(await open(), "task-scope");
    const menu = opened.at(-1);
    expect(menu.props.items.map((x: any) => [x.label, x.hint])).toEqual([["All projects", "2 wait"], ["Project A", "2/2 · 2 wait"], ["Project B", "1/3"]]);
  });

  test("the scope menu writes the pick, and asks the panel for Group by and Search", async () => {
    menuProps = { menu: "scope", current: "", items: [{ key: "", label: "All projects", hint: "" }, { key: "p:a", label: "Project A", colour: "#75aef5", hint: "2/2" }] };
    const menu: any = new TasksMenu();
    menu.init({}, cx);
    for (const [id, check] of [["tm-p:a", () => expect(shown["tasks.scope"]).toBe("p:a")], ["tm-group", () => expect(shown["tasks.menureq"].key).toBe("group")]] as const) {
      built.length = 0; menu.render(cx);
      dispatch(last(id), "on_click", cx);
      check();
    }
    menuProps = undefined;
    const t = await open();
    shown["tasks.menureq"] = { key: "search", at: Date.now() + 1 };
    await draw(t); await draw(t);
    expect(byId("task-search")).toBeTruthy();
    shown["tasks.menureq"] = { key: "group", at: Date.now() + 2 };
    await draw(t);
    expect(opened.at(-1).props.menu).toBe("group");
  });

  const heads = () => built.flatMap((x: any) => x.calls.filter(([n, a]: any) => n === "id" && /^head-(bucket|space)-/.test(String(a[0]))).map(([, a]: any) => a[0]));
  test("searching, what matches keeps its project's heading even alone: rows say nothing else of where they are", async () => {
    const t = await open();
    key(t, "tasks", "f");
    await draw(t);
    t.query.set_value("login");
    await draw(t);
    expect(heads()).toEqual(["head-bucket-p:a"]);
  });

  test("the row left open is open again, and opening another closes it", async () => {
    files["/app/data/chat-asks/req/t1.1.9.json"] = JSON.stringify(question);
    files["/app/data/chat-asks/req/t2.2.9.json"] = JSON.stringify(bash("ls\nrm x"));
    needs = [askItem("t1.1.9", "t1"), { ...askItem("t2.2.9", "t2"), at: 2000 }];
    const t = await panel();
    await click(t, "need-ask:t1.1.9");
    const again = await panel();
    await draw(again);
    expect(again.openKey).toBe("ask:t1.1.9");
    expect(texts()).toContain("Second endpoint or wait?");
    await click(again, "need-ask:t2.2.9");
    expect(again.openKey).toBe("ask:t2.2.9");
    expect(texts()).not.toContain("Second endpoint or wait?");
    await click(again, "need-ask:t2.2.9");
    expect((await panel()).openKey).toBeNull();
  });

  test("a failed automation stays in Waits on you when the scope is its space (no projects)", async () => {
    needs = [{ key: "auto::7", kind: "auto", id: 7, machine: null, folder: "/a", title: "Nightly sweep", at: 1000, error: { kind: "fire", at: 1000 } }];
    const t = await open();
    t.projectsText = "";
    shown["tasks.scope"] = "s:a";
    await draw(t);
    expect(texts()).toContain("Nightly sweep");
    shown["tasks.scope"] = "s:b";
    await draw(t);
    expect(texts()).not.toContain("Nightly sweep");
  });
});

// SF-40: the project view. Project A: two of two slots taken, a queue with a chain, a scheduled task and done work.
describe("Tasks: the project view", () => {
  const kept: Record<string, string> = {};
  let before: any;
  beforeAll(() => {
    before = (globalThis as any).localStorage;
    (globalThis as any).localStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  });
  afterAll(() => { (globalThis as any).localStorage = before; });
  beforeEach(() => { for (const k of Object.keys(kept)) delete kept[k]; for (const k of Object.keys(shown)) delete shown[k]; shown["tasks.scope"] = "p:a"; needs = []; });

  const projects = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp1"] } } });
  const task = (id: number, title: string, state: string, over: any = {}) => ({ id, title, state, space: "sp1", agents: [], ...over });
  const ago = (m: number) => Date.now() - m * 60000;
  const done = (id: number) => task(id, `Old work ${id}`, "done", { started: ago(3000), first_ready_at: ago(3000 - 25), done_at: ago(2000) });
  const list = () => [{ machine: null, folder: "/a", slug: "a", prefix: "A", name: "a", slots: 2, automations: [], tasks: [
    task(1, "Rework the settings", "ready", { ready_at: ago(37) }),
    task(2, "Index the logs", "running", { started: ago(12) }),
    task(3, "Split the store", "running", { started: ago(82) }),
    task(5, "Retry uploads", "queued", { position: 2, queued_at: 2 }),
    task(4, "Add a login page", "queued", { position: 1, queued_at: 1 }),
    task(6, "Cache the layout", "queued", { position: 3, queued_at: 3, after: [1] }),
    task(7, "Weekly bump", "scheduled", { scheduled_for: Date.now() + 3 * 86400000 }),
    task(8, "Shipped today", "done", { started: ago(30), first_ready_at: ago(20), done_at: Date.now() }),
    done(10), done(11), done(12), done(13),
  ] }];
  async function open(l: any[] = list(), live = ["a#2", "a#3"]) {
    terms = live.map((k, i) => ({ address: `w${i}`, state: "live", status: "working", labels: { "herdr.task": k } }));
    const t: any = new Tasks();
    t.init({}, cx);
    spawned.length = 0;
    t.lists = l; t.ready = true; t.projectsText = projects;
    await draw(t); await flush(); await draw(t);
    return t;
  }
  const order = (...words: string[]) => texts().filter((x: any) => words.includes(x));

  const words = (e: any) => { const out: string[] = []; const walk = (x: any) => (typeof x === "string" ? out.push(x) : x?.kids?.forEach(walk)); walk(e); return out; };
  const tree = (t: any) => { built.length = 0; return t.render(cx); };
  const find = (e: any, id: string): any => { if (!e?.calls) return null; if (e.calls.some(([n, a]: any) => n === "id" && a[0] === id)) return e; for (const k of e.kids) { const f = find(k, id); if (f) return f; } return null; };

  test("a project's list: its ring's slots, the waits row, running with times, the queue in order, done today folded", async () => {
    const t = await open();
    const root = tree(t);
    expect(find(root, "ring-p:a").calls.find(([n]: any) => n === "accessibility_label")[1][0]).toBe("Project A, 2 of 2 slots taken, full, 2 waiting for a slot");
    expect(words(find(root, "task-waits"))).toEqual(["Waits on you", "1", "· oldest 37 m"]);
    const area = words(find(root, "task-list"));
    expect(area).not.toContain("Rework the settings");
    expect(area.filter((x) => ["Working", "Next", "3 in order · 1 blocked"].includes(x))).toEqual(["Working", "Next", "3 in order · 1 blocked"]);
    expect(area.filter((x) => ["Index the logs", "Split the store"].includes(x))).toEqual(["Index the logs", "Split the store"]);
    expect(area).toContain("12 m");
    expect(area).toContain("1 h 22 m · usually 25 m");
    expect(area.filter((x) => ["Add a login page", "Retry uploads", "Cache the layout", "Weekly bump"].includes(x))).toEqual(["Add a login page", "Retry uploads", "Cache the layout", "Weekly bump"]);
    expect(area).toContain("· after 1");
    expect(area).toContain("· after A-1, which waits on you");
    expect(area).toContain("Blocked");
    expect(area).toContain("Done today 1");
    expect(area).not.toContain("Shipped today");
    expect(area).not.toContain("· Project A"); // one project: rows don't say it
  });

  test("each state draws its mark: the kit's working, blocked and dot; a % done keeps the pie (SF-102)", async () => {
    const l = list();
    l[0].tasks[2] = task(3, "Split the store", "running", { started: ago(82), progress: { text: "splitting", done: 40, at: Date.now() } });
    l[0].tasks.push(task(9, "Pick a colour", "running", { needs_since: ago(5), attention: "which colour?" }));
    shown["tasks.view"] = "list";
    const t = await open(l);
    const srcs = (e: any) => { const out: string[] = []; const walk = (x: any) => { if (!x?.calls) return; out.push(...x.calls.filter(([n]: any) => n === "src").map(([, a]: any) => a[0])); x.kids.forEach(walk); }; walk(e); return out; };
    const root = tree(t);
    expect(srcs(find(root, "run-:/a#2"))).toContain("mods/tasks/v5/working.svg");
    expect(srcs(find(root, "run-:/a#3"))).toContain("mods/tasks/pie/40.svg");
    expect(srcs(find(root, "run-:/a#3"))).not.toContain("mods/tasks/v5/working.svg");
    expect(srcs(find(root, "next-:/a#6"))).toContain("mods/tasks/v5/blocked.svg");
    expect(srcs(root)).toContain("mods/tasks/v5/dot.svg");
    expect(srcs(find(root, "task-:/a#1"))).toEqual(["mods/tasks/v5/dot.svg"]);   // ready: a green dot; the check is a done task's
    await click(t, "task-project-done-line");
    expect(srcs(find(tree(t), "task-:/a#8"))).toContain("mods/tasks/v5/check.svg");
    for (const src of srcs(root).filter((s) => s.startsWith("mods/tasks/"))) expect(existsSync(new URL(`../${src}`, import.meta.url))).toBe(true);
  });

  test("the waits row and Done today open, and stay so", async () => {
    const t = await open();
    await click(t, "task-project-done-line");
    for (const x of ["Accept 1", "Rework the settings", "Shipped today"]) expect(texts()).toContain(x);
    await open();
    for (const x of ["Accept 1", "Rework the settings", "Shipped today"]) expect(texts()).toContain(x);
    await click(await open(), "task-waits");
    expect((await open(), texts())).not.toContain("Accept 1");
  });

  test("a question is answered in the row of the opened waits", async () => {
    files["/app/data/chat-asks/req/w0.1.9.json"] = JSON.stringify(question);
    needs = [askItem("w0.1.9", "w0")];
    const t = await open();
    await click(t, "need-ask:w0.1.9");
    expect(texts()).toContain("Second endpoint or wait?");
    key(t, "tasks", "escape");
    await draw(t);
    expect(t.openKey).toBeNull();
    expect(shown["tasks.scope"]).toBe("p:a");
  });

  test("a task that said ready and still waits for its merge is under Working, not lost", async () => {
    const l = list();
    l[0].tasks.push(task(9, "Merge the header", "ready", { started: ago(20), ready_at: ago(5), first_ready_at: ago(5), merge_requested: true }));
    const t = await open(l, ["a#2", "a#3", "a#9"]);
    const root = tree(t);
    expect(words(find(root, "task-list"))).toContain("Merge the header");
    expect(words(find(root, "project-working"))).toContain("3"); // Working 3
    expect(words(find(root, "task-waits")).slice(0, 2)).toEqual(["Waits on you", "1"]);
  });

  test("Esc and the layers button go back to the overview of every project", async () => {
    let t = await open();
    key(t, "tasks", "escape");
    expect(shown["tasks.scope"]).toBe("");
    expect(shown["tasks.view"] ?? "overview").toBe("overview");
    shown["tasks.scope"] = "p:a"; shown["tasks.view"] = "list";
    t = await open();
    await click(t, "task-view-overview");
    expect(shown["tasks.scope"]).toBe("");
    expect(shown["tasks.view"]).toBe("overview");
  });
});

// SF-59: Tasks shows now and next. To do (committed to nothing) is Plan's: out of the list, the project view and the
// chips, found by search under "Later · in Plan", kept where the person pinned it.
describe("Tasks: now and next, no To do", () => {
  const projects = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp1"] } } });
  const task = (id: number, title: string, state: string, over: any = {}) => ({ id, title, state, space: "sp1", agents: [], ...over });
  const all = () => [{ machine: null, folder: "/a", slug: "a", prefix: "A", name: "a", slots: 1, config: { max_running: 1 }, automations: [], tasks: [
    task(1, "Index the logs", "running"), task(2, "Retry uploads", "queued", { after: [1], position: 1 }),
    task(3, "Add a login page", "queued", { position: 2 }), task(4, "Weekly bump", "scheduled", { scheduled_for: Date.now() + 864e5 }),
    task(5, "Later idea", "todo"), task(6, "Pinned idea", "todo"), task(7, "Held idea", "todo", { after: [1] }),
    task(8, "Old work", "done", { done_at: Date.now() }), task(9, "Second in line", "queued", { position: 3 }),
  ] }];
  const todos = ["Later idea", "Held idea"];
  async function open(list: any[] = all()) {
    terms = [{ address: "w0", state: "live", status: "working", labels: { "herdr.task": "a#1" } }];
    const t: any = new Tasks();
    t.init({}, cx);
    spawned.length = 0;
    t.lists = list; t.ready = true; t.projectsText = projects; t.width = 480;
    await draw(t); await flush(); await draw(t);
    return t;
  }
  beforeEach(() => { shown["tasks.pinned"] = [":/a#6"]; });
  const search = async (t: any, q: string) => { t.searchOpen = true; inputs.at(-1).text = q; await draw(t); };
  const has = (title: string) => texts().includes(title);
  const heads = () => built.flatMap((x: any) => x.calls.filter(([n, a]: any) => n === "id" && /^head-/.test(String(a[0]))).map(([, a]: any) => a[0]));

  test("the list: no To do but the pinned one, and the overview's Next line doesn't count it", async () => {
    await open();
    expect(texts().filter((x: any) => /To do/.test(x))).toEqual([]);
    shown["tasks.view"] = "list";
    await open();
    expect(todos.filter(has)).toEqual([]);
    expect(has("Pinned idea")).toBe(true);
    expect(has("Retry uploads")).toBe(true);
  });

  for (const by of ["status", "space"]) test(`by ${by}: no To do but the pinned one`, async () => {
    shown["tasks.group"] = by; shown["tasks.view"] = "list";
    await open();
    expect(todos.filter(has)).toEqual([]);
    expect(has("Pinned idea")).toBe(true);
    expect(has("Weekly bump")).toBe(true);
    expect(heads()).not.toContain("head-todo");
  });

  test("no To do chip, and a To do filter picked before falls back to all", async () => {
    const t = await open();
    t.filter = "todo"; t.searchOpen = true;
    await draw(t);
    expect(byId("chip-todo")).toBeUndefined();
    expect(todos.filter(has)).toEqual([]);
  });

  test("search finds To do under a last heading, Later · in Plan; a click opens the task", async () => {
    const t = await open();
    await search(t, "idea");
    expect(todos.filter(has)).toEqual(todos);
    expect(heads().filter((h: string) => !h.endsWith("-label")).at(-1)).toBe("head-later");
    expect(has("Later · in Plan")).toBe(true);
    expect(byId("task-:/a#5")).toBeTruthy();
    await click(t, "task-:/a#5");
    expect(shown["tasks.thread"]).toMatchObject({ task: "A-5", title: "Later idea", note: "This task hasn't started." });
    await search(t, "no such words");
    expect(has("Later · in Plan")).toBe(false);
    expect(has("No tasks match “no such words”.")).toBe(true);
  });

  test("the project view: queued and scheduled in Next, no To do; empty, it points at Plan", async () => {
    shown["tasks.scope"] = "p:a";
    await open();
    expect(byId("project-next")).toBeTruthy();
    expect(["Retry uploads", "Weekly bump", "Second in line"].filter(has).length).toBe(3);
    expect(todos.filter(has)).toEqual([]);
    expect(has("Pinned idea")).toBe(true); // pins lead the list (SF-87)
    await open([{ ...all()[0], tasks: [task(5, "Later idea", "todo")] }]);
    expect(has("Nothing running or queued. Later work is in Plan.")).toBe(true);
    expect(has("Later idea")).toBe(false);
  });

  for (const by of ["you", "status", "space"]) test(`only To do left, grouped ${by}: says where later work is`, async () => {
    shown["tasks.group"] = by; shown["tasks.pinned"] = [];
    await open([{ ...all()[0], tasks: [task(5, "Later idea", "todo")] }]);
    expect(has("Nothing running or queued. Later work is in Plan.")).toBe(true);
    // never beside something that is there
    await open();
    expect(has("Nothing running or queued. Later work is in Plan.")).toBe(false);
  });

  test("in the main list a held queued row has the blocked mark and says after what; a slot wait says how many are ahead", async () => {
    shown["tasks.group"] = "status"; shown["tasks.view"] = "list";
    await open();
    const marks = (key: string) => {
      const seen: any[] = [], walk = (e: any) => { if (!e?.calls) return; seen.push(...e.calls.filter(([n]: any) => n === "src").map(([, a]: any) => a[0])); e.kids.forEach(walk); };
      walk(last(key));
      return seen;
    };
    expect(marks("task-:/a#2")).toContain("mods/tasks/v5/blocked.svg");
    expect(marks("task-:/a#3")).not.toContain("mods/tasks/v5/blocked.svg");
    expect(has("After A-1")).toBe(true);
    expect(has("Full · next")).toBe(true);
    expect(has("Full · 1 ahead")).toBe(true);
  });

  test("the Plan button counts the To do tasks in scope, linked or not; none at 0", async () => {
    const says = () => byId("task-plan").kids.flatMap((k: any) => (typeof k === "string" ? [k] : k.kids ?? []));
    await open();
    expect(says()).toEqual(["Plan", "3"]);
    await open([{ ...all()[0], tasks: [task(4, "Weekly bump", "scheduled", { planner: { issue: 1, key: "M-1" } })] }]);
    expect(says()).toEqual(["Plan"]);
  });
});

describe("Tasks: checks that don't start on GitHub (SF-71)", () => {
  const WORDS = "Checks not starting on GitHub: lint, test queued for 25 min (runner namespace-profile-default).";
  const pr = { number: 386, url: "https://github.com/o/r/pull/386" };
  const stuckList = () => ([{ machine: null, folder: "/f", slug: "f", prefix: "SF", name: "f", automations: [],
    tasks: [{ id: 7, title: "Invoice export", state: "ready", ready_at: 1000, needs_since: 5000, attention: WORDS, attention_at: 1000, pr }] }]);
  const item = { key: "check:SF-7", kind: "check", machine: null, folder: "/f", ref: "SF-7", title: "Invoice export", attention: WORDS, why: WORDS, needs: "attention", pr, at: 5000, live: [] };
  const opensChecks = async (t: any, id: string) => {
    await click(t, id);
    expect(execs.at(-1)!.args.join(" ")).toContain("https://github.com/o/r/pull/386/checks");
  };

  test("its Stuck row says the short words, the queued checks under them, and Open checks opens the PR's checks", async () => {
    needs = [item];
    const t = await panel(stuckList());
    expect(texts()).toContain("Stuck 1");
    expect(texts().join(" ")).toContain("· Checks not starting");
    expect(texts()).toContain("lint, test queued for 25 min (runner namespace-profile-default).");
    expect(texts()).toContain("Open checks");
    expect(texts()).toContain("Review"); // it can still be accepted: GitHub decides
    await opensChecks(t, "checks-check:SF-7");
  });

  test("a stuck task that needs you for something else shows that, not the checks", async () => {
    terms = [{ address: "w0", state: "live", status: "blocked", labels: { "herdr.task": "f#7" } }];
    await panel(stuckList());
    expect(texts().join(" ")).not.toContain("Checks not starting");
    expect(texts()).not.toContain("Open checks");
  });

  test("the same before the inbox has it: the task's own row", async () => {
    const t = await panel(stuckList());
    expect(texts().join(" ")).toContain("· Checks not starting");
    expect(texts()).toContain("lint, test queued for 25 min (runner namespace-profile-default).");
    expect(texts()).toContain("Review");
    await opensChecks(t, "checks-:/f#7");
  });
});
