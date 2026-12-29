import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, utimesSync, symlinkSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PANEL_WARN, READ_LISTS, READ_PANEL, SLIM_CUT, OWN_FILES, listArgs, listProblems, panelArgs, panelLists, taskLists, onMachine } from "./tasklists.js";

// #1175: the panels read every list through one exec, which Herdr cuts at 8 MiB (and the window's runtime gave up on
// a 6 MiB string): a busy list of archived tasks with their whole prompts left the Tasks panel empty, saying nothing.
function home() {
  const h = mkdtempSync(join(tmpdir(), "shep-lists-"));
  const dir = join(h, ".herdr", "tasks");
  mkdirSync(dir, { recursive: true });
  return { h, dir };
}
const read = (h, files, path = process.env.PATH) =>
  Bun.spawnSync(["sh", "-c", READ_PANEL, ...panelArgs(files)], { env: { HOME: h, PATH: path } }).stdout.toString();

const prompt = "Сделай это хорошо. ".repeat(400);   // Cyrillic, escaped six bytes a letter by an ASCII writer
const busy = {
  folder: "/x/busy", prefix: "BUSY",
  tasks: Array.from({ length: 300 }, (_, i) => ({
    id: i + 1, title: `Task ${i + 1}`, state: i < 280 ? "done" : "running", prompt, details: "d".repeat(5000),
    reviews: [{ round: 1, text: "r".repeat(2000) }], agents_md: "note", summary: i === 0 ? "s".repeat(3000) : "short",
    agents: [{ address: "t1", at: 1 }], ready_turns: 2, ...(i < 280 ? { archived: 1000 + i } : {}),
  })),
};

test("what the panels never show stays out, compact, every list whole", () => {
  const { h, dir } = home();
  writeFileSync(join(dir, "busy.json"), JSON.stringify(busy, null, 2));
  writeFileSync(join(dir, "small.json"), JSON.stringify({ folder: "/x/small", tasks: [{ id: 1, title: "Здравствуй" }] }));
  writeFileSync(join(dir, ".autopilot.json"), JSON.stringify({ version: 2, spaces: {} }));
  writeFileSync(join(dir, ".news.json"), "[]");
  writeFileSync(join(dir, "broken.json"), "{ not json");
  const full = Bun.spawnSync(["sh", "-c", READ_LISTS], { env: { HOME: h, PATH: process.env.PATH } }).stdout.toString();
  const out = read(h);
  expect(out.length).toBeLessThan(full.length / 20);
  const { lists, files, warn } = panelLists(out);
  expect(lists.map((l) => l.slug).sort()).toEqual(["busy", "small"]);
  const b = lists.find((l) => l.slug === "busy");
  expect(b.tasks.length).toBe(300);                                        // archived tasks still listed (Archived view)
  expect(b.prefix).toBe("BUSY");
  for (const k of ["prompt", "details", "reviews", "agents_md"]) expect(b.tasks[5][k]).toBeUndefined();
  expect(b.tasks[5]).toMatchObject({ id: 6, title: "Task 6", state: "done", archived: 1005, agents: [{ address: "t1", at: 1 }], ready_turns: 2 });
  expect(b.tasks[0].summary.length).toBe(SLIM_CUT + 1);                    // other long text cut, marked
  expect(lists.find((l) => l.slug === "small").tasks[0].title).toBe("Здравствуй");
  expect(out).toContain("Здравствуй");                                     // not \u-escaped
  expect(files.get(".autopilot.json").data).toEqual({ version: 2, spaces: {} });
  expect(warn).toContain("broken.json");                                   // SF-136: a broken list is said
});

test("only the lists that changed come again", () => {
  const { h, dir } = home();
  writeFileSync(join(dir, "a.json"), JSON.stringify({ folder: "/a", tasks: [{ id: 1, title: "one" }] }));
  writeFileSync(join(dir, "b.json"), JSON.stringify({ folder: "/b", tasks: [{ id: 1, title: "two" }] }));
  const first = panelLists(read(h));
  const again = read(h, first.files);
  expect(again).not.toContain("one");
  expect(again).not.toContain("two");
  const second = panelLists(again, first.files);
  expect(second.lists.map((l) => [l.slug, l.tasks[0].title])).toEqual([["a", "one"], ["b", "two"]]);
  writeFileSync(join(dir, "b.json"), JSON.stringify({ folder: "/b", tasks: [{ id: 1, title: "changed" }] }));
  utimesSync(join(dir, "b.json"), new Date(), new Date(Date.now() + 5000));
  const third = read(h, second.files);
  expect(third).toContain("changed");
  expect(third).not.toContain("one");
  expect(panelLists(third, second.files).lists.map((l) => l.tasks[0].title)).toEqual(["one", "changed"]);
});

test("without python3 there, every file whole as before", () => {
  const { h, dir } = home();
  writeFileSync(join(dir, "a.json"), JSON.stringify({ folder: "/a", tasks: [{ id: 1, title: "one", prompt: "p" }] }));
  const bin = mkdtempSync(join(tmpdir(), "shep-bin-"));
  for (const t of ["sh", "cat", "cut"]) symlinkSync(Bun.which(t), join(bin, t));
  const { lists } = panelLists(read(h, null, bin));
  expect(lists.map((l) => [l.slug, l.tasks[0].prompt])).toEqual([["a", "p"]]);
});

test("a read near what Herdr passes back says so", () => {
  expect(panelLists("x".repeat(PANEL_WARN + 1)).warn).toContain("very big");
  expect(panelLists("").warn).toBe(null);
});

// SF-136: a damaged, unreadable or lost list is said, naming its file; the others still show.
const readers = {
  "the panels": (h) => { const r = panelLists(read(h)); return { slugs: r.lists.map((l) => l.slug), said: r.warn ?? "" }; },
  "the panels, no python3": (h) => {
    const bin = join(h, "bin"); mkdirSync(bin, { recursive: true });
    for (const x of ["sh", "cat"]) try { symlinkSync(`/bin/${x}`, join(bin, x)); } catch {}
    const r = panelLists(read(h, undefined, bin)); return { slugs: r.lists.map((l) => l.slug), said: r.warn ?? "" };
  },
  "the web app": (h) => {
    const out = Bun.spawnSync(["sh", "-c", READ_LISTS], { env: { HOME: h, PATH: process.env.PATH } }).stdout.toString();
    return { slugs: taskLists(out).map((l) => l.slug), said: listProblems(out).join("\n") };
  },
};
for (const [who, readAll] of Object.entries(readers)) {
  test(`${who}: damaged, empty, unreadable and lost lists are said, the others show`, () => {
    const { h, dir } = home();
    const good = JSON.stringify({ folder: "/g", tasks: [] });
    writeFileSync(join(dir, "good.json"), good);
    writeFileSync(join(dir, "empty.json"), "");
    writeFileSync(join(dir, "cut.json"), good.slice(0, 9));
    writeFileSync(join(dir, "locked.json"), good);
    chmodSync(join(dir, "locked.json"), 0);
    writeFileSync(join(dir, "zz.json"), good);                        // after the locked one: still read whole
    mkdirSync(join(dir, ".copies", "gone.json"), { recursive: true });
    mkdirSync(join(dir, ".copies", "good.json"), { recursive: true });
    mkdirSync(join(dir, ".copies", "old.json.forgotten-x"), { recursive: true });
    for (const n of OWN_FILES) writeFileSync(join(dir, n), "");       // herdr-task's own files are no lists
    const { slugs, said } = readAll(h);
    chmodSync(join(dir, "locked.json"), 0o600);
    expect(slugs.sort()).toEqual(["good", "zz"]);
    for (const n of ["empty", "cut", "locked", "gone"]) expect(said).toContain(`${n}.json`);
    expect(said).toContain("restore-list gone");
    for (const n of ["good.json", "zz.json", "old.json", ".news.json"]) expect(said).not.toContain(n);
  });
}

test("another machine's: every line says which, and how to restore it there", () => {
  const said = onMachine("The task list a.json is damaged. herdr-task restore-list a\nThe task list b.json is lost. herdr-task restore-list b", "vm", "My VM");
  expect(said.split("\n")).toEqual(["My VM: The task list a.json is damaged. herdr-task --on vm restore-list a", "My VM: The task list b.json is lost. herdr-task --on vm restore-list b"]);
});

test("a list that comes right is no longer said", () => {
  const { h, dir } = home();
  writeFileSync(join(dir, "a.json"), "");
  const first = panelLists(read(h));
  expect(first.warn).toContain("a.json");
  writeFileSync(join(dir, "a.json"), JSON.stringify({ folder: "/a", tasks: [] }));
  const second = panelLists(read(h, first.files), first.files);
  expect(second.warn).toBe(null);
  expect(second.lists.map((l) => l.slug)).toEqual(["a"]);
});

// SF-172: a list's archived tasks are in <list>.json.archive, written by herdr-task's archive_file.py: its rev alone on the
// first line. Every reader finds them among the list's tasks, as when the list held them.
const archiveText = (rev, tasks) => `{"rev":"${rev}",\n${JSON.stringify({ version: 1, folder: "/a", tasks }).slice(1)}\n`;
function sorted(dir, rev = "aa11") {
  const old = { id: 1, title: "old", prompt: "long ago", state: "done", archived: 5 };
  const text = archiveText(rev, [old, { ...old, id: 3, title: "earlier\nmore", prompt: "" }]);
  writeFileSync(join(dir, "a.json.archive"), text);
  writeFileSync(join(dir, "a.json"), JSON.stringify({ folder: "/a", next: 5, archive: { rev, n: 2, size: text.length }, tasks: [{ id: 2, title: "live", state: "todo" }, { id: 4, title: "new", state: "todo" }] }));
}
const noPython = (h) => {
  const bin = join(h, "bin");
  mkdirSync(bin, { recursive: true });
  for (const x of ["sh", "cat"]) try { symlinkSync(`/bin/${x}`, join(bin, x)); } catch {}
  return bin;
};
const again = {
  "the panels": (h, kept) => { const out = read(h, kept.files); const r = panelLists(out, kept.files); kept.files = r.files; return { out, lists: r.lists, said: r.warn ?? "" }; },
  "the panels, no python3": (h, kept) => { const out = read(h, kept.files, noPython(h)); const r = panelLists(out, kept.files); kept.files = r.files; return { out, lists: r.lists, said: r.warn ?? "" }; },
  "the web app": (h, kept) => {
    kept.archives ??= new Map();
    const out = Bun.spawnSync(["sh", "-c", READ_LISTS, ...listArgs(kept.archives)], { env: { HOME: h, PATH: process.env.PATH } }).stdout.toString();
    return { out, lists: taskLists(out, kept.archives), said: listProblems(out).join("\n") };
  },
};
for (const [who, look] of Object.entries(again)) {
  test(`${who}: archived tasks are found in their own file, sent again only once it changed`, () => {
    const { h, dir } = home(), kept = {};
    sorted(dir);
    const first = look(h, kept);
    expect(first.said).toBe("");
    expect(first.lists.map((l) => l.slug)).toEqual(["a"]);                          // never a second list
    expect(first.lists[0].tasks.map((t) => [t.id, t.title, Boolean(t.archived)])).toEqual([[1, "old", true], [2, "live", false], [3, "earlier", true], [4, "new", false]]);
    // a live task changed: the archive stays where it is
    const d = JSON.parse(readFileSync(join(dir, "a.json"), "utf8"));
    d.tasks[0].title = "changed";
    writeFileSync(join(dir, "a.json"), JSON.stringify(d));
    utimesSync(join(dir, "a.json"), new Date(), new Date(Date.now() + 5000));
    const second = look(h, kept);
    expect(second.out).not.toContain("earlier");
    expect(second.lists[0].tasks.map((t) => t.title)).toEqual(["old", "changed", "earlier", "new"]);
    // the archive changed: sent again
    sorted(dir, "bb22");
    utimesSync(join(dir, "a.json.archive"), new Date(), new Date(Date.now() + 9000));
    utimesSync(join(dir, "a.json"), new Date(), new Date(Date.now() + 9000));
    const third = look(h, kept);
    expect(third.out).toContain("earlier");
    expect(third.lists[0].tasks.length).toBe(4);
    expect(look(h, kept).lists[0].tasks.length).toBe(4);
  });

  test(`${who}: a task in both files, stopped half way, shows once, as its list has it`, () => {
    const { h, dir } = home();
    sorted(dir);
    writeFileSync(join(dir, "a.json"), JSON.stringify({ folder: "/a", next: 5, tasks: [{ id: 3, title: "back", state: "todo" }] }));
    expect(look(h, {}).lists[0].tasks.map((t) => t.title)).toEqual(["old", "back"]);
  });

  test(`${who}: a lost or damaged archive is said, the live tasks show, and it is found again`, () => {
    const { h, dir } = home(), kept = {};
    sorted(dir);
    look(h, kept);
    const good = readFileSync(join(dir, "a.json.archive"));
    rmSync(join(dir, "a.json.archive"));
    for (const damage of ["lost", good.subarray(0, 60), ""]) {
      if (damage !== "lost") writeFileSync(join(dir, "a.json.archive"), damage);
      const r = look(h, kept);
      expect(r.said).toContain("restore-list a --archive");
      expect(r.said.split("\n").length).toBe(1);
      expect(r.lists[0].tasks.map((t) => t.id)).toEqual([2, 4]);
    }
    writeFileSync(join(dir, "a.json.archive"), good);
    utimesSync(join(dir, "a.json.archive"), new Date(), new Date(Date.now() + 9000));
    const r = look(h, kept);
    expect(r.said).toBe("");
    expect(r.lists[0].tasks.length).toBe(4);
  });
}

test("SF-284: a task added before it kept its space has it from its queue", () => {
  const list = { folder: "/w/shop", tasks: [{ id: 1, title: "Queued", state: "queued", queue: { space: "vm-demo/sp5" } },
    { id: 2, title: "Own", space: "sp3", queue: { space: "sp5" } }, { id: 3, title: "To do", state: "todo" }] };
  const [got] = taskLists(`shop.json\n${JSON.stringify(list)}\n@@herdr-task-list@@\n`);
  expect(got.tasks.map((x) => x.space)).toEqual(["sp5", "sp3", undefined]);
});
