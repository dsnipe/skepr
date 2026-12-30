// The window chat's figure and mermaid blocks (mods/chat main.js, diagrams.js): what is drawn and what stays code, the
// bar's Source / Picture and Copy, a press on a diagram, search, folding, and how often the diagram program runs.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit, built, element } from "./fake-gpui";

const theme = new Proxy({ surface: "#222328" } as Record<string, string>, { get: (t, k: string) => t[k] ?? "#000000" });
const runs: { file: string; jobs: { src: string; dark: boolean; bg: string }[]; shown: string[] }[] = [];
const written = new Map<string, string>();
const opened: any[] = [];
let answers = (jobs: { src: string }[]) => jobs.map((j, i) => (j.src.includes("broken") ? { i, no: "Parse error" } : { i, file: `${"a".repeat(31)}${i}.svg`, w: 1200, h: 300 }));
const exec = async (cmd: string, args: string[]) => {
  const file = args.at(-1)!;
  if (cmd !== "sh" || !written.has(file)) return { code: 0, stdout: "", stderr: "" };
  const { jobs, shown } = JSON.parse(written.get(file)!);
  runs.push({ file, jobs, shown });
  return { code: 0, stdout: answers(jobs).map((a) => JSON.stringify(a)).join("\n") + "\n", stderr: "" };
};
// (one mock per process: another test file's own writes go through)
const real = { ...require("node:fs/promises") };
mock.module("fs/promises", () => ({ ...real, writeFile: async (p: any, s: any, ...rest: any[]) => (String(p).startsWith("/nonexistent-app/") ? void written.set(String(p), String(s)) : real.writeFile(p, s, ...rest)) }));
mock.module("herdr", () => fakeHerdr({
  settings: () => ({ zoom: 1, dark: true }), theme: () => theme, shared: () => undefined, setShared: () => {}, agents: () => [], panes: () => [],
  terminals: () => [], spaces: () => [], machines: () => [], knownAgents: () => [], props: () => ({}), window: () => ({ platform: "linux" }),
  home: () => "/nonexistent-home", appHome: () => "/nonexistent-app", exec, hc: exec, openOverlay: (o: any) => { opened.push(o); return `o${opened.length}`; },
  readTextFile: async () => null, writeTextFile: async () => {}, watchFolder: () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Chat } = await import("../mods/chat/main.js");
const { AskCards } = await import("../mods/chat/cards.js");
const { SecretCards } = await import("../mods/chat/secret-card.js");
const { screenStrips } = await import("../mods/chat/screens.js");
const { words } = await import("../core/asks.js");
const D: any = await import("../mods/chat/diagrams.js");

const copied: string[] = [];
let notified = 0;
const later: Promise<unknown>[] = [];
// lib/repeat.js's go gives cx.spawn nothing to wait for: a moment for it to end
const moment = () => new Promise((r) => setTimeout(r, 5));
const cx: any = { notify: () => { notified++; }, write_to_clipboard: (s: string) => copied.push(s), timer: { after: (ms: number, f: any) => { if (!ms) f(cx); } }, spawn: (f: any) => { later.push(f(cx) ?? moment()); }, stop_propagation: () => {} };
const chat = (width = 900) => {
  const c: any = Object.create(Chat.prototype);
  Object.assign(c, { width, height: 700, asSource: new Set(), unfolded: new Set(), opened: new Set(), outAll: new Set(), results: new Map(), views: {}, finding: false, pinned: true, copied: null });
  return c;
};
const rowsOf = (c: any, lang: string, code: string): any[] => c.codeRows("m", 0, { lang, code });
const drawAll = async (c: any, rows: any[]) => { c.needDiagrams(rows, cx); await Promise.all(later.splice(0)); };
const text = (e: any): string => (typeof e === "string" || typeof e === "number" ? String(e) : e.kids.map(text).join(""));
const draw = (c: any, row: any) => { built.length = 0; return c.rowBare(row, theme, "v0-"); };

beforeEach(() => { runs.length = 0; copied.length = 0; opened.length = 0; notified = 0; });

describe("lazy list layout", () => {
  const { v_virtual_list: vertical, h_virtual_list: horizontal } = fakeGpuiBase() as any;
  const { list, uniform_list: uniform } = fakeGpuiKit() as any;
  const key = (i: number) => String(i);
  const lists = [
    (draw: () => any) => vertical("v", 1, 24, key, () => [draw()]),
    (draw: () => any) => horizontal("h", 1, 24, key, () => [draw()]),
    (draw: () => any) => uniform("u", 1, key, () => [draw()]),
    (draw: () => any) => list("l", 1, key, draw),
  ];
  test("rejects handlers in every lazy renderer, allows styles and list-level handlers", () => {
    for (const draw of lists) {
      for (const method of ["on_click", "on_link_click", "on_selection_change", "on_size_change", "on_scroll_wheel", "on_item_click"]) {
        expect(() => draw(() => element()[method](() => {}))).toThrow(`${method} is forbidden inside a lazy list renderer`);
      }
      expect(() => draw(() => element().hover((s: any) => s.opacity(1))).on_item_click(() => {})).not.toThrow();
    }
    expect(() => element().on_click(() => {})).not.toThrow();
  });

  const link = "Read [the report](report.md) and [the site](https://example.com).";
  const cases = [
    { kind: "agent", text: link },
    { kind: "user", text: link },
    { kind: "pending", text: link },
    { kind: "agent", text: link + "\n" + "More words\n".repeat(40), clip: 100 },
    { kind: "brief", label: "Brief", text: link },
    { kind: "brief", who: "Worker", text: link },
    { kind: "ask", text: link },
    { kind: "tasknews", ask: true, ref: "SHOP-1", what: "asks", text: link, live: true },
    { kind: "tasknews", accept: true, ref: "SHOP-1", mark: "ready", what: "Ready" },
    { kind: "artifact", title: "Report", version: 1, peek: { text: link, paths: [] } },
  ];
  for (const [i, fixture] of cases.entries()) test(`chat row ${i}: ${fixture.kind} draws inside a virtual list`, () => {
    const c = chat(), row = { ...fixture, id: "row" };
    c.opened.add(row.id);
    const view = vertical("chat-rows", 1, 200, key, () => [c.row(row, theme, "v0-")]);
    expect(view.kids.length).toBe(1);
  });

  for (const req of [
    { tool_name: "Bash", tool_input: { command: "cat report.md" } },
    { tool_name: "ExitPlanMode", tool_input: { plan: link } },
    { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: link, options: [{ label: "Read", preview: "[not a link](literal)" }] }] } },
  ]) test(`${req.tool_name} card draws every strip inside a virtual list`, () => {
    const cards = new AskCards({}, {});
    const ask = { id: "ask", req, words: words(req) };
    const ss = cards.strips(ask, { source: { folder: "/repo" } });
    const c = chat();
    const view = vertical("chat-rows", ss.length, 100, key, (range: any) => ss.slice(range.start, range.end).map((s: any, i: number) =>
      c.row({ kind: "cardstrip", id: `ask-${i}`, s, first: i === 0, last: i === ss.length - 1, ask, owner: cards }, theme, "v0-")));
    expect(view.kids.length).toBe(ss.length);
  });

  test("secret and start-screen cards draw every strip inside a virtual list", () => {
    const secret = new SecretCards().strips({ address: "t1", name: "DEMO_KEY", why: "Read the report" });
    const screen = screenStrips({ id: "screen", cli: "claude", words: "Trust this folder?", choices: [{ label: "Trust" }] });
    const c = chat();
    for (const ss of [secret, screen]) {
      const view = vertical("chat-rows", ss.length, 100, key, (range: any) => ss.slice(range.start, range.end).map((s: any, i: number) =>
        c.row({ kind: "cardstrip", id: `card-${i}`, s, first: i === 0, last: i === ss.length - 1 }, theme, "v0-")));
      expect(view.kids.length).toBe(ss.length);
    }
  });

  test("the timeline puts file-link actions inside their message and card blocks", async () => {
    const c = chat();
    const cards = new AskCards({}, {});
    const req = { tool_name: "ExitPlanMode", tool_input: { plan: link } };
    const ask = { id: "plan", req, words: words(req) };
    Object.assign(c, {
      start: 1, addr: "t1", t: { cwd: "/repo" },
      conv: { items: [{ kind: "agent", id: "m", text: link }, { kind: "user", id: "u", text: "[Site](https://example.com)" }] },
      status: () => "idle", resolveArts: () => new Map(), newsLines: () => ({ extra: [], inline: new Map() }),
      loadAskEnds() {}, askEnds: [], workerTasks: () => new Map(), cards,
      timelineCards: () => [{ id: "card:plan", owner: cards, ask, strips: cards.strips(ask, { source: { folder: "/repo" } }) }],
      pills: () => [], mentioned: () => [], brief: () => null, replied: [], pending: [],
    });
    c.rows();
    while (c.unread.size) c.readLinks();
    const rows = c.rows();
    const i = rows.findIndex((r: any) => r.kind === "filelinks");
    expect(rows[i - 1].id).toBe("m");
    expect(rows[i].bar.of).toBe("m");
    expect(rows[i + 1].kind).toBe("band");
    // The words above the line still show the message's actions on hover, and aren't clipped.
    expect(rows[i - 1].under.of).toBe("m");
    built.length = 0;
    expect(c.row(rows[i - 1], theme, "v0-").kids.length).toBe(2);
    expect(rows.filter((r: any) => r.kind === "filelinks").length).toBe(1);
    const card = rows.filter((r: any) => r.kind === "cardstrip");
    expect(card.map((r: any) => r.s.key)).toEqual(["head", "title", "detail", "detail-files", "actions"]);
    expect(card[0].first).toBe(true);
    expect(card.at(-1).last).toBe(true);
    const view = vertical("chat-rows", rows.length, 100, key, (range: any) => rows.slice(range.start, range.end).map((r: any) => c.row(r, theme, "v0-")));
    expect(view.kids.length).toBe(rows.length);

    // A press on the card's control, as the list gives it: its one file is opened. (This exec answers nothing, so the
    // notice's window says it could not be opened.)
    const files = card.find((r: any) => r.s.key === "detail-files");
    c.cardW = new Map();
    c.press = { x: c.edges().left + 30, y: 0, at: Date.now() };
    c.leaveCard = () => {};
    (cards as any).focus = { focus() {} };
    later.length = 0;
    c.clickRow(files.id, rows, cx);
    await Promise.all(later.splice(0));
    expect(opened.map((o) => [o.mod, o.props.message])).toEqual([["file-links", "Could not open this file."]]);
  });
});

describe("a figure block in the window's chat", () => {
  const code = "┌─{accent:Lead}─┐\n│ {odd:x} 日 │";
  test("is drawn with its marks gone, never wrapped, in a part that scrolls sideways", () => {
    const c = chat(), [head, row] = rowsOf(c, "figure", code);
    expect([row.kind, head.swap]).toEqual(["figure", "Source"]);
    const el = draw(c, row);
    expect(text(el)).toContain("┌─Lead─┐");
    expect(text(el)).toContain("{odd:x}");
    expect(built.some((e) => e.calls.some(([n]: any) => n === "overflow_x_scrollbar"))).toBe(true);
    expect(c.guess(row)).toBe(24 + 2 * 15);
  });

  test("the switch in its bar shows the source and back; the rest of the bar copies the source", () => {
    const c = chat(), right = c.edges().right;
    let rows = rowsOf(c, "figure", code);
    c.press = { x: right - 4 - 74 - 10, y: 0 };
    c.clickRow("m:h0", rows, cx);
    rows = rowsOf(c, "figure", code);
    expect([rows[1].kind, rows[0].swap]).toEqual(["code", "Picture"]);
    expect(copied).toEqual([]);
    c.clickRow("m:h0", rows, cx);
    expect(rowsOf(c, "figure", code)[1].kind).toBe("figure");
    for (const x of [right - 20, c.edges().left + 20]) { c.press = { x, y: 0 }; c.clickRow("m:h0", rows, cx); }
    expect(copied).toEqual([code, code]);
  });

  test("another first line, and a figure too big, stay code with no switch", () => {
    const c = chat();
    for (const [lang, src] of [["figure wide", code], ["text", code], ["figure", "x\n".repeat(300) + "x"]]) {
      const [head, row] = rowsOf(c, lang, src);
      expect([row.kind, head.swap]).toEqual(["code", null]);
    }
  });

  test("Find looks in the words as they read", () => {
    const c = chat(), rows = rowsOf(c, "figure", "{warn:disk} {strong:full}");
    c.finding = true;
    c.findBox = { value: () => "disk full" };
    expect(c.findMatches(rows)).toEqual([{ index: 1, id: "m:c0", n: 1 }]);
    c.findBox = { value: () => "warn" };
    expect(c.findMatches(rows)).toEqual([]);
  });
});

describe("a mermaid block in the window's chat", () => {
  test("is code until its picture is here, then the picture, fitted to the column", async () => {
    const c = chat(500), src = "flowchart LR\n first --> one";
    let rows = rowsOf(c, "mermaid", src);
    expect([rows[1].kind, rows[0].swap]).toEqual(["code", null]);
    const before = c.key(rows[1]);
    await drawAll(c, rows);
    expect(notified).toBeGreaterThan(0);
    rows = rowsOf(c, "mermaid", src);
    expect([rows[1].kind, rows[0].swap]).toEqual(["diagram", "Source"]);
    expect(rows[1].pic).toMatchObject({ w: 438, h: 110, full: { w: 1200, h: 300 } });
    expect(c.guess(rows[1])).toBe(24 + 110);
    expect(c.key(rows[1])).not.toBe(before);
    draw(c, rows[1]);
    expect(built.find((e) => e.kind === "image")!.calls[0]).toEqual(["src", [rows[1].pic.rel]]);
    expect(runs[0].jobs).toEqual([{ src, dark: true, bg: "#222328" }]);
    // a press opens it large, whole
    c.clickRow("m:c0", rows, cx);
    expect(opened[0].props.images).toEqual([{ rel: rows[1].pic.rel, w: 1200, h: 300, name: "Diagram", path: `/nonexistent-app/${rows[1].pic.rel}` }]);
  });

  test("a broken one stays code, and is asked for once", async () => {
    const c = chat(), rows = rowsOf(c, "mermaid", "broken");
    await drawAll(c, rows);
    expect(rowsOf(c, "mermaid", "broken")[1].kind).toBe("code");
    await drawAll(c, rows);
    await drawAll(chat(), rows);
    expect(runs.length).toBe(1);
  });

  test("many blocks go in a few runs, the newest first, and frames after that ask for nothing", async () => {
    const c = chat(), rows = Array.from({ length: 45 }, (_, i) => rowsOf(c, "mermaid", `flowchart LR\n many --> n${i}`)[1]);
    c.needDiagrams(rows, cx);
    c.needDiagrams(rows, cx);
    await drawAll(chat(), rows);
    await Promise.all(later.splice(0));
    expect(runs.map((r) => r.jobs.length)).toEqual([20, 20, 5]);
    expect(runs[0].jobs[0].src).toEndWith("n44");
    for (let i = 0; i < 50; i++) c.needDiagrams(rows, cx);
    expect(runs.length).toBe(3);
    expect(later.length).toBe(0);
  });

  test("a changed theme keeps the old picture until the new one is drawn", async () => {
    const c = chat(), src = "flowchart LR\n theme --> change";
    await drawAll(c, rowsOf(c, "mermaid", src));
    const dark = D.pictureOf(src, D.lookOf("#222328"));
    theme.surface = "#f7f7f9";
    try {
      expect(D.pictureOf(src, D.lookOf("#f7f7f9"))).toBe(dark);
      await drawAll(c, rowsOf(c, "mermaid", src));
      expect(runs.at(-1)!.jobs).toEqual([{ src, dark: false, bg: "#f7f7f9" }]);
      // (the program clears out old pictures, but not those this window still shows)
      expect(runs.at(-1)!.shown).toContain(dark.rel.split("/").pop());
      expect(D.pictureOf(src, D.lookOf("#f7f7f9"))).not.toBe(dark);
    } finally { theme.surface = "#222328"; }
  });

  test("no program, or no answer in time: the block stays code after one more try", async () => {
    const was = answers, c = chat(), src = "flowchart LR\n no --> bun";
    for (const silent of [() => [], (jobs: unknown[]) => jobs.map((_, i) => ({ i, no: "took too long" }))] as any[]) {
      runs.length = 0;
      answers = silent;
      const rows = rowsOf(c, "mermaid", src + runs.length + String(silent).length);
      try { for (let i = 0; i < 4; i++) await drawAll(c, rows); } finally { answers = was; }
      expect(runs.length).toBe(2);
      expect(rowsOf(c, "mermaid", rows[1].code)[1].kind).toBe("code");
    }
  });

  test("a second try that works draws it", async () => {
    const was = answers, c = chat(), src = "flowchart LR\n slept --> woke";
    answers = () => [];
    try { await drawAll(c, rowsOf(c, "mermaid", src)); } finally { answers = was; }
    await drawAll(c, rowsOf(c, "mermaid", src));
    expect(rowsOf(c, "mermaid", src)[1].kind).toBe("diagram");
  });
});

test("a long reply folds by what its blocks take as drawn", async () => {
  const c = chat(), src = "flowchart LR\n" + " a --> b\n".repeat(60);
  const ps = [{ type: "md", text: "Here:" }, { type: "code", lang: "mermaid", code: src }], x = { id: "m", text: "x" };
  expect(c.foldOf(x, ps)).not.toBeNull();
  await drawAll(c, rowsOf(c, "mermaid", src));
  expect(c.foldOf(x, ps)).toBeNull();
  c.asSource.add("m:c1");
  expect(c.foldOf(x, ps)).not.toBeNull();
});
