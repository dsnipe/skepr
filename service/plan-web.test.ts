// The web app's Plan screen, the service's side (SF-56): `planner view` read here and from the link machine, only while
// a page has the screen open; plan-start and plan-add; what the event carries. herdr-task is a stand-in script
// (SKEPR_HERDR_TASK: Bun.spawn ignores a PATH changed in a test), and once the branch's own, on throwaway settings.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patience, testLimit } from "../test/limit";
import { planStage } from "./plan-stage.ts";

const DIR = mkdtempSync(join(tmpdir(), "shep-plan-"));
process.env.HERDR_APP_HOME = DIR;
const { act, herdrTask } = await import("./actions.ts");
const { PlanFeed } = await import("./plan.ts");
const { Live } = await import("./live.ts");
const { Compat } = await import("./compat.ts");

const file = (name: string) => join(DIR, name);
const script = (name: string, body: string) => { writeFileSync(file(name), `#!/bin/sh\n${body}\n`); chmodSync(file(name), 0o755); return file(name); };
const say = (name: string, value: unknown) => writeFileSync(file(name), JSON.stringify(value));
const fake = script("herdr-task", `
echo "$*" >> '${file("log")}'
case "$*" in
  "planner view --json") cat '${file("here.json")}' ;;
  "--on vm planner view --json") cat '${file("there.json")}' ;;
  *) cat '${file("act.json")}'; grep -q '"error"' '${file("act.json")}' && exit 1 ; exit 0 ;;
esac`);
const ran = () => (existsSync(file("log")) ? readFileSync(file("log"), "utf8").split("\n").filter(Boolean) : []);
const was = process.env.SKEPR_HERDR_TASK;
afterAll(() => {
  if (was === undefined) delete process.env.SKEPR_HERDR_TASK;
  else process.env.SKEPR_HERDR_TASK = was;
  rmSync(DIR, { recursive: true, force: true });
});
const view = (more = {}) => ({ configured: true, runs_here: true, machine: "", here: "", root: "https://p", projects: [], goals: [], issues: {}, ...more });
beforeEach(() => {
  process.env.SKEPR_HERDR_TASK = fake;
  rmSync(file("log"), { force: true });
  say("here.json", view());
  say("there.json", view({ here: "vm", machine: "vm" }));
  say("act.json", { ok: true });
});

const until = async (ok: () => boolean) => { for (let i = 0; i < 200 * patience && !ok(); i++) await Bun.sleep(10); expect(ok()).toBe(true); };
const page = () => { const got: any[] = []; return { got, send: (t: string) => got.push(JSON.parse(t)) }; };

describe("the Plan's view", () => {
  test("is read only while a page has the screen open: at once, on a change of the lists, and on its beat", async () => {
    const feed = new PlanFeed(herdrTask, () => [], 40);
    feed.changed();
    await Bun.sleep(300);
    expect(ran()).toEqual([]);
    const p = page();
    feed.watch(p, true);
    await until(() => p.got.length === 1);
    expect(p.got[0]).toMatchObject({ type: "plan", via: null, error: null, view: { root: "https://p" } });
    // the beat reads it again; only a change is sent
    await until(() => ran().length >= 3);
    expect(p.got.length).toBe(1);
    say("here.json", view({ outbox: 2 }));
    await until(() => p.got.length === 2);
    feed.watch(p, false);
    await until(() => !(feed as any).reading && !(feed as any).waiting); // a read already on its way ends
    const after = ran().length;
    feed.changed();
    await Bun.sleep(300);
    expect(ran().length).toBe(after);
  });

  test("a change of the task lists reads it again, without waiting for the beat", async () => {
    const feed = new PlanFeed(herdrTask, () => [], 60_000);
    const p = page();
    feed.watch(p, true);
    await until(() => p.got.length === 1);
    say("here.json", view({ outbox: 1 }));
    feed.changed();
    await until(() => p.got.length === 2);
    feed.watch(p, false);
  });

  test("a link on another machine: asked here first, then there, and kept as via", async () => {
    say("here.json", view({ runs_here: false, machine: "vm" }));
    const feed = new PlanFeed(herdrTask, () => [{ machine: null, folder: "/r", ref: "SF-9", issue: "MKT-9" }]);
    const p = page();
    feed.watch(p, true);
    await until(() => p.got.length === 1);
    expect(ran()).toEqual(["planner view --json", "--on vm planner view --json"]);
    expect(p.got[0]).toMatchObject({ via: "vm", view: { here: "vm" }, done: [{ ref: "SF-9", issue: "MKT-9" }] });
    feed.watch(p, false);
  });

  test("what a Start would wait for comes with it, from each machine with a To do", async () => {
    say("act.json", [{ folder: "/r/shop", tasks: [{ id: 1, start_waits: "after SF-48" }, { id: 2, start_waits: null }, { id: 3 }] }]);
    const feed = new PlanFeed(herdrTask, () => [], 60_000, () => [null, "vm"]);
    const p = page();
    feed.watch(p, true);
    await until(() => p.got.length === 2);
    expect(p.got[0].waits).toEqual({});
    expect(p.got[1].waits).toEqual({ ":/r/shop#1": "after SF-48", ":/r/shop#2": null, "vm:/r/shop#1": "after SF-48", "vm:/r/shop#2": null });
    expect(ran()).toContain("list --all --json");
    expect(ran()).toContain("--on vm list --all --json");
    feed.watch(p, false);
  });

  test("a herdr-task that can't answer: its words, with the last view kept", async () => {
    const feed = new PlanFeed(herdrTask, () => []);
    const p = page();
    feed.watch(p, true);
    await until(() => p.got.length === 1);
    say("here.json", { error: "planner view: unknown command" });
    feed.changed();
    await until(() => p.got.length === 2);
    expect(p.got[1]).toMatchObject({ error: "planner view: unknown command", view: { root: "https://p" } });
    feed.watch(p, false);
  });

  test("the event carries no secret: the branch's own planner view over settings that hold one", async () => {
    const bin = join(import.meta.dir, "..", "mods", "tasks", "bin", "herdr-task");
    writeFileSync(file("settings.json"), JSON.stringify({ planner: { machine: "", itsaplan: { url: "https://plan.example.com", api_key: "SECRET-1", password: "SECRET-2" },
      projects: [{ service: "itsaplan", project: "MKT", folder: DIR, machine: "" }] } }));
    process.env.SKEPR_HERDR_TASK = script("real", `export HERDR_TASK_SETTINGS='${file("settings.json")}' HERDR_TASK_STORE='${file("store")}' SKEPR_NO_MIGRATE=1\nexec '${bin}' "$@"`);
    const feed = new PlanFeed(herdrTask, () => []);
    const p = page();
    feed.watch(p, true);
    for (let i = 0; i < 500 * patience && !p.got.length; i++) await Bun.sleep(10);
    feed.watch(p, false);
    expect(p.got[0]).toMatchObject({ error: null, view: { configured: true, root: "https://plan.example.com" } });
    const fields: string[] = [];
    JSON.stringify(p.got[0], (k, v) => (fields.push(k), v));
    expect(fields.filter((k) => /key|passw|secret|token|auth/i.test(k))).toEqual([]);
    expect(JSON.stringify(p.got[0])).not.toContain("SECRET");
  }, testLimit(20_000));

  test("a page's watch message says whether it has the screen open; leaving drops it", () => {
    const seen: boolean[] = [];
    const live: any = new Live({ on: () => {} } as any, { on: () => {} } as any, () => null, "v");
    live.plan = { watch: (_: unknown, on: boolean) => seen.push(on) };
    const ws: any = { data: {}, send: () => {} };
    live.message(ws, JSON.stringify({ type: "watch", chats: [], plan: true }));
    live.message(ws, JSON.stringify({ type: "watch", chats: [] }));
    live.leave(ws);
    expect(seen).toEqual([true, false, false]);
  });
});

describe("Start and Add to plan", () => {
  const go = (type: string, more = {}) => act({} as any, { type, ref: "SF-1", folder: "/r/shop", machine: null, ...more }, {} as any);

  const shown = { place: { service: "github", project: "shop", name: "mira/shop-site", visibility: "public", account: "mira-shop" }, labels: [], priority: "none", goal: "" };

  test("run herdr-task on the task's folder, here and on its machine", async () => {
    expect(await go("plan-start")).toEqual({ ok: true });
    expect(await go("plan-add", { machine: "vm", title: "Cart", text: "Totals", shown })).toEqual({ ok: true });
    expect(ran()).toEqual(["start SF-1 --folder /r/shop --json", `--on vm plan SF-1 --title=Cart --text=Totals --shown=${JSON.stringify(shown)} --folder /r/shop --json`]);
  });

  test("Add to plan is shown first, and sends nothing without what was shown (SF-324)", async () => {
    const card = { ref: "SF-1", title: "Cart", text: "", redacted: false, shown };
    say("act.json", card);
    expect(await go("plan-preview")).toEqual({ ok: true, preview: card });
    for (const missing of [{}, { title: "Cart", text: "" }, { text: "", shown }]) expect(((await go("plan-add", missing)) as any).ok).toBe(false);
    expect(ran()).toEqual(["plan SF-1 --preview --folder /r/shop --json"]);
    // it changed since: shown again, never said to be sent
    say("act.json", { ref: "SF-1", again: card });
    expect(await go("plan-add", { title: "Cart", text: "", shown })).toEqual({ ok: true, again: card });
  });

  test("with the real herdr-task, the brief leaves for neither itsaplan nor a public board", async () => {
    const stage = await planStage();
    try {
      process.env.SKEPR_HERDR_TASK = stage.tool;
      for (const where of ["private", "public"] as const) {
        const at = stage[where];
        const { preview } = (await go("plan-preview", at)) as any;
        expect([preview.title, preview.text, preview.shown.place.visibility]).toEqual([stage.title, "", where]);
        // other words than the ones read, with a secret in them: shown again
        const { again } = (await go("plan-add", { ...at, title: preview.title, text: "Ask a@b.co", shown: preview.shown })) as any;
        expect(again.text).toBe("Ask <email>");
        expect((await stage.left())[where]).toEqual([]);
        expect(await go("plan-add", { ...at, title: again.title, text: again.text, shown: again.shown })).toEqual({ ok: true });
        expect((await stage.left())[where]).toEqual([[stage.title, "Ask <email>"]]);
      }
      expect((await stage.left()).all).not.toContain("Acme");
    } finally {
      await stage.end();
    }
  }, testLimit(60_000));

  test("an outsider's card is read, then confirmed with the version on screen and the person's words (SF-325)", async () => {
    const card = { ref: "SF-1", who: "mira-k", known: true, key: "#4", rev: "r1", read: "no", title: [], text: [{ kind: "text", text: "Slow" }], hidden: 0, changes: null, todo: "" };
    say("act.json", card);
    expect(await go("plan-read")).toEqual({ ok: true, card });
    // it changed meanwhile: shown again, never said to be confirmed
    expect(await go("plan-read-confirm", { rev: "r0", todo: "--Look" })).toEqual({ ok: true, card });
    say("act.json", { ref: "SF-1", confirmed: true });
    expect(await go("plan-read-confirm", { rev: "r1", todo: "Look" })).toEqual({ ok: true });
    say("act.json", { error: "Only the person confirms it." });
    expect(await go("plan-read-confirm", { rev: "r1", todo: "Look" })).toEqual({ ok: false, error: "Only the person confirms it." });
    expect(ran().slice(0, 2)).toEqual(["plan SF-1 --read --folder /r/shop --json", "plan SF-1 --read --shown=r0 --todo=--Look --folder /r/shop --json"]);
  });

  test("a repository's issues are listed, and only the picked ones brought in (SF-326)", async () => {
    const issue = { key: "#12", words: "Dark mode", who: "lee", outsider: true, known: true, column: "Backlog", url: "https://g/i/12", created: 1 };
    const at = { project: "mira/shop-site", machine: null };
    say("act.json", { project: "mira/shop-site", issues: [issue], cut: [], added: [], failed: [] });
    expect(await go("plan-issues", { ...at })).toEqual({ ok: true, list: { project: "mira/shop-site", issues: [issue], cut: [], notes: [] } });
    say("act.json", { added: ["SF-9"], failed: [] });
    expect(await go("plan-bring", { ...at, machine: "vm", issues: ["#12", "9"] })).toEqual({ ok: true, added: ["SF-9"], failed: [] });
    expect(ran()).toEqual(["--detach planner import mira/shop-site --dry-run --json", "--on vm planner import mira/shop-site --issue=#12 --issue=9 --json"]);
    expect(await go("plan-bring", { ...at, issues: [] })).toEqual({ ok: false, error: "Pick an issue first." });
    for (const bad of [{ project: "--all" }, { machine: "a b" }]) await expect(go("plan-issues", { ...at, ...bad })).rejects.toThrow("bad project");
    await expect(go("plan-bring", { ...at, issues: ["--column"] })).rejects.toThrow("bad issues");
    say("act.json", { error: "GitHub doesn't answer." });
    expect(await go("plan-issues", { ...at })).toEqual({ ok: false, error: "GitHub doesn't answer." });
  });

  test("a refusal comes back as an error", async () => {
    say("act.json", { error: "SF-1 is held: after SF-2." });
    expect(await go("plan-start")).toEqual({ ok: false, error: "SF-1 is held: after SF-2." });
  });

  test("a task named badly runs nothing", async () => {
    await expect(go("plan-start", { folder: "rel" })).rejects.toThrow("bad task");
    await expect(go("plan-add", { ref: "--all" })).rejects.toThrow("bad task");
    expect(ran()).toEqual([]);
  });
});

test("the snapshot carries what the plan's rows need beyond the Tasks panel's", () => {
  const c = new Compat() as any;
  const row = (more: object) => ({ section: "todo", ref: "T-1", machine: null, folder: "/a", slug: "x", id: 1, title: "t", ...more });
  const [plain, noted] = c.snapshot({ host: "mini", user: "me", machines: [], sections: [], spaces: [], rows: [
    row({ taskState: "todo" }),
    row({ ref: "T-2", id: 2, section: "needs", taskState: "todo", planPending: true, lastWords: "Which one?", planIssue: { key: "MKT-2", url: "u", colleague: true }, outsider: { who: "mira-k", read: "no" } }),
  ] }).tasks;
  expect([plain.taskState, plain.planPending, plain.lastWords]).toEqual([undefined, undefined, undefined]);
  expect(noted).toMatchObject({ taskState: "todo", planPending: true, lastWords: "Which one?", planIssue: { key: "MKT-2", colleague: true }, outsider: { who: "mira-k", read: "no" } });
});

test("a space carries its folder: the Plan's current project goes by it (SF-64)", () => {
  const [here, far] = (new Compat() as any).snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [
    { id: "sp1", machine: null, folder: "/r/shop", name: "shop", tabs: [] },
    { id: "vm/sp2", machine: "vm", folder: "/r/docs", name: "docs", tabs: [] },
  ] }).places;
  expect([here.folder, far.folder]).toEqual(["/r/shop", "/r/docs"]);
});
