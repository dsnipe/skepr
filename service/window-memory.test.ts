// The memory of Herdr's window (SF-282): 256 MiB for all mods, never given back before a restart, so nothing may pile up
// while a view waits, and what every mod holds of the task lists stays small. And the advice to restart after an update.
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { hostTasks } from "./host-tasks";

const home = mkdtempSync(join(tmpdir(), "window-memory-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const cli = join(home, "mods/tasks/bin/herdr-task");
mkdirSync(join(home, "mods/tasks/bin"), { recursive: true });
let kept: Record<string, any> = {}, mark: string | null = null, sent: string[] = [];
const exec = async (cmd: string, args: string[] = []) => {
  const p = Bun.spawn([cmd, ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  sent.push(stdout);
  return { code, stdout, stderr };
};
mock.module("herdr", () => fakeHerdr({
  exec, appHome: () => home, home: () => home, shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; }, layout: () => ({}),
  readTextFile: async (path: string) => { if (path !== home + "/data/skepr/restart.json") throw new Error("another file: " + path); return mark; },
}));
const { within, first } = await import("../lib/repeat.js");
const { readAll, LIST_DROP } = await import("../lib/list-all.js");
const { ADVICE, readAdvice, closeAdvice } = await import("../lib/restart-advice.js");
let host: ReturnType<typeof hostTasks> | null = null;
afterEach(() => { host?.end(); host = null; });
beforeEach(() => { kept = {}; mark = null; sent = []; });

// a promise that counts the then()s left on it, and can be answered from outside
const pending = () => {
  let answer: any, refuse: any;
  const p: any = new Promise((a, b) => { answer = a; refuse = b; });
  const then = p.then.bind(p);
  p.thens = 0;
  p.then = (...a: any[]) => { p.thens++; return then(...a); };
  return Object.assign(p, { answer, refuse });
};

describe("a wait that comes again and again on one long promise", () => {
  test("leaves one then() on it, however many turns, and the answer still arrives", async () => {
    host = hostTasks();
    const command = pending(), told = pending();
    const got: unknown[] = [];
    let turns = 0;
    host.open({ init(_p: any, cx: any) {
      cx.spawn(async (cx: any) => { for (;;) { const c = await first(cx, 5000, [command, told]); turns++; if (c !== undefined) { got.push(c); return; } } });
      cx.spawn(async (cx: any) => { while ((await within(cx, 5000, command, "late")) === "late") {} got.push("within"); });
    } });
    await host.advance(600_000);
    expect(turns).toBeGreaterThan(100);
    expect([command.thens, told.thens]).toEqual([1, 1]);
    command.answer("send");
    await Bun.sleep(1);
    expect(got.sort()).toEqual(["send", "within"]);
    expect(host!.held()).toBe(0);
  });

  test("a promise that answered is listened to anew when it is asked about again", async () => {
    host = hostTasks();
    let view: any;
    host.open({ init(_p: any, cx: any) { view = cx; } });
    const p = pending(), got: string[] = [];
    within(view, 5000, p, "late").then((v: string) => got.push(v));
    p.answer("yes");
    await Bun.sleep(1);
    within(view, 5000, p, "late").then((v: string) => got.push(v + " again"));
    await Bun.sleep(1);
    expect(got).toEqual(["yes", "yes again"]);
    expect(host!.held()).toBe(0);
  });

  test("a refusal reaches every wait, a settled promise answers again, a plain value answers at once", async () => {
    host = hostTasks();
    const p = pending(), got: string[] = [];
    let view: any;
    host.open({ init(_p: any, cx: any) { view = cx; } });
    for (const n of [1, 2]) within(view, 5000, p, "late").catch((e: Error) => got.push(e.message + n));
    p.refuse(new Error("no"));
    await Bun.sleep(1);
    within(view, 5000, p, "late").catch((e: Error) => got.push(e.message + 3));
    within(view, 5000, "plain", "late").then((v: string) => got.push(v));
    await Bun.sleep(1);
    expect(got).toEqual(["no1", "no2", "no3", "plain"]);
    expect(host!.held()).toBe(0);
  });

  test("no mod races a command or a folder change itself", () => {
    const mods = join(import.meta.dir, "../mods");
    const bad: string[] = [];
    for (const m of readdirSync(mods)) for (const f of readdirSync(join(mods, m)).filter((f) => f.endsWith(".js"))) {
      const text = readFileSync(join(mods, m, f), "utf8");
      for (const [i, line] of text.split("\n").entries()) if (/^(?!\s*\/\/).*Promise\.(race|any)\(\[[^\]]*\b(cmd|command|nextCommand|told|watch\w*|settle)\b/.test(line)) bad.push(`${m}/${f}:${i + 1}`);
    }
    expect(bad).toEqual([]);
  });
});

// A function made inside another that names itself is a ring with all it holds, one each time the outer one runs. These run
// once a press, once a recipe or once a view, so theirs stay few.
const ONCE = ["end-session.js busy", "inbox.js arm", "main.js has", "recipe-view.js walk", "recipe.js walk"];
test("nothing drawn again and again makes a function that names itself", () => {
  const root = join(import.meta.dir, ".."), found = new Set<string>();
  const files = ["core", ...readdirSync(join(root, "mods")).map((m) => "mods/" + m)].flatMap((d) => (readdirSync(join(root, d), { recursive: true }) as string[])
    .filter((f) => f.endsWith(".js") && !f.endsWith(".test.js") && !/(^|\/)bin\//.test(f)).map((f) => join(root, d, f)));
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    for (const [i, line] of lines.entries()) {
      const m = /^( +)const ([\w$]+) = (?:async )?(?:\([^()]*\)|\w+) =>/.exec(line);
      if (!m) continue;
      let body = line.slice(m[0].length);
      if (/[{([,>]$/.test(line)) for (let j = i + 1; j < lines.length && (!lines[j]!.trim() || lines[j]!.search(/\S/) > m[1]!.length); j++) body += "\n" + lines[j];
      const name = m[2]!.replace(/\$/g, "\\$");
      if (new RegExp("(?<![.\\w$])" + name + "\\(|[(,] ?" + name + "\\)").test(body) && !new RegExp("(?:const|let) " + name + "\\b|\\b" + name + "\\)? =>").test(body)) found.add(f.split("/").pop() + " " + m[2]);
    }
  }
  expect([...found].filter((x) => !ONCE.includes(x))).toEqual([]);
});

describe("the list of all tasks", () => {
  const task = { id: 1, ref: "S-1", title: "Café", state: "ready", summary: "kept", ...Object.fromEntries(LIST_DROP.map((k: string) => [k, "long ".repeat(200)])) };
  const put = (title: string) => {
    writeFileSync(join(home, "list.json"), JSON.stringify([{ folder: "/w", name: "shop", tasks: [{ ...task, title }] }], null, 2));
    writeFileSync(cli, `#!/bin/sh\ncat "${home}/list.json"\n`);
    chmodSync(cli, 0o755);
  };

  test("comes without what no mod reads, and isn't sent again while it is the same", async () => {
    put("Café");
    const one = await readAll(null, { after: Date.now() });
    expect(one).toEqual([{ folder: "/w", name: "shop", tasks: [{ id: 1, ref: "S-1", title: "Café", state: "ready", summary: "kept" }] }]);
    await Bun.sleep(5);
    expect(await readAll(null, { after: Date.now() })).toBe(one); // the very same list: nothing to draw anew
    expect(sent[1]!.split("\n")[1]).toBe("=");
    put("Tea");
    await Bun.sleep(5);
    expect((await readAll(null, { after: Date.now() }))[0].tasks[0].title).toBe("Tea");
  });

  test("a cache file an older Skepr wrote, or output that is no list, does no harm", async () => {
    put("New");
    mkdirSync(join(home, "data/list-all"), { recursive: true });
    const now = Date.now();
    writeFileSync(join(home, "data/list-all/m-vm.json"), `${now} ${now}\n` + JSON.stringify([{ folder: "/w", name: "shop", tasks: [task] }]));
    expect((await readAll("vm"))[0].tasks[0].title).toBe("Café");
    writeFileSync(join(home, "list.json"), "[not a list");
    expect(await readAll("other", { after: Date.now() })).toBeNull();
  });
});

describe("Skepr updated while the window is open", () => {
  test("the card is asked for once, stays closed when closed, and goes with a restart", async () => {
    await readAdvice(1000);
    expect(kept[ADVICE]).toBeUndefined();             // no install has left a mark
    mark = '{"at": 900}';
    await readAdvice(1000);
    expect(kept[ADVICE]).toBeUndefined();             // the window started after it
    mark = '{"at": 2000}';
    await readAdvice(1000);
    expect(kept[ADVICE]).toEqual({ at: 2000 });
    closeAdvice();
    await readAdvice(1000);
    expect(kept[ADVICE]).toEqual({ at: 2000, closed: true });
    mark = '{"at": 3000}';                            // the next update says it again
    await readAdvice(1000);
    expect(kept[ADVICE]).toEqual({ at: 3000 });
    await readAdvice(4000);                           // restarted
    expect(kept[ADVICE]).toBeNull();
    mark = "half a fi";
    await readAdvice(1000);
    expect(kept[ADVICE]).toBeNull();
  });
});
