// What the web app shows, built with the shared core from the same data the window reads: every machine's
// spaces (Herdr's "herdr-app" documents), their Assistants and unread marks, and every task list (herdr-task's
// files, through READ_PANEL) with each task's status from its live agents. Kept fresh from herdr-core's events,
// the local task folder's changes, and a slow poll for other machines.
import { watch, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Hub } from "./hub.ts";
import type { Live } from "./live.ts";
import { HOME, settingsFile, where } from "./paths.ts";
import { GONE } from "../lib/task-new.js";
import { READ_PANEL, keptArgs, panelLists, onMachine } from "../core/tasklists.js";
import * as T from "../core/tasks.js";
import { isHelper, subagentsOf } from "../core/chat-view.js";
// The core is plain JavaScript; its defaults read as narrow types to TypeScript.
const { place, refOf, taskKey, autoPrefix, reportOf, secondLine, leftOf, queueReason, machineOf } = T as any;
import * as S from "../core/spaces.js";
const { spacesFromDoc, sidebarOf, assistantOf, isUnread, inOrder, byMachineOrder, machineOrderOf } = S as any;
import { offList } from "./window.ts";
import * as N from "../core/notify.js";
const { spaceLevel } = N as any;
import * as AP from "../core/autopilot.js";
const { everywhereOf, pilotFor, levelOf, STARTER, currentBeat } = AP as any;

const SHARED = join(HOME, ".config", "herdr-app", "shared.json");
/** A read out this long no longer holds back the next one (a machine that stopped answering). */
const PATIENCE = 15_000;
/** `run` (which never rejects), one at a time: calls while one is out share a single run after it, so a bunch of
 *  events reads once more, and what each caller awaits started after its call. */
export function oneAtATime(run: () => Promise<void>, patience = PATIENCE) {
  let now: Promise<void> | null = null, next: Promise<void> | null = null, at = 0;
  const start = () => {
    at = Date.now();
    const p: Promise<void> = run().finally(() => { if (now === p) now = null; });
    return (now = p);
  };
  return (): Promise<void> => {
    if (!now || Date.now() - at > patience) { next = null; return start(); }
    if (next) return next;
    // still the queued one once the read before it ends? Not when that one hung and was passed by
    const queued: Promise<void> = now.then(() => {
      if (next !== queued) return;
      next = null;
      return start();
    });
    return (next = queued);
  };
}
const stampOf = (path: string) => { try { const s = statSync(path); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return "-"; } };
/** Autopilot is asked again this long after the last answer even with nothing changed (a newer herdr-task). */
const PILOT_AGAIN = 5 * 60_000;
const SHELL = /^(ba|z|fi|da|k|tc|c)?sh$|^nu$|^pwsh$/;
/** A shell's argv that runs a command (-c, -ic, -lic, --command), not a plain shell (herdr-task's runs_command()). */
export function runsCommand(argv: unknown): boolean {
  if (!Array.isArray(argv)) return true; // unknown: as before, its status decides
  for (const a of argv.slice(1).map(String)) {
    if (a === "--command" || a.startsWith("--command=")) return true;
    if (!a.startsWith("-") || a.startsWith("--")) break;
    if (a.slice(1).includes("c")) return true;
  }
  return false;
}

/** Runs a command on a machine through herdr-core (null: here). Output comes back base64. */
export async function exec(hub: Hub, argv: string[], on: string | null = null, timeout = 60) {
  const r = await hub.call<{ code: number; stdout: string; stderr: string }>("machine.exec", { argv, ...(on ? { on } : {}), timeout }, (timeout + 5) * 1000);
  const text = (b: string) => Buffer.from(b ?? "", "base64").toString("utf8");
  return { code: r.code, stdout: text(r.stdout), stderr: text(r.stderr) };
}

export const sh = (hub: Hub, script: string, args: string[], on: string | null) => exec(hub, ["sh", "-c", script, ...args], on);

type List = any;

export class Model {
  private lists = new Map<string | null, List[]>();   // machine (null: here) -> its task lists
  private docs = new Map<string | null, any>();       // machine -> its herdr-app document
  private machines: string[] = [];                    // connected other machines
  private known: { name: string; state: string }[] = []; // every other machine, with its state (the sidebar's headers)
  private shared: any = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  /** Told when a machine's task lists changed (service/plan.ts reads the plan again). */
  onLists: (() => void) | null = null;
  private problems = new Map<string | null, string[]>();   // machine -> its damaged or lost lists, in words
  private files = new Map<string | null, Map<string, { stamp: string; data: any }>>();   // machine -> its files as read, sent again only once changed
  private seenFiles = new Map<string | null, string>();   // machine -> the stamps of what its lists were made from
  private listReads = new Map<string | null, () => Promise<void>>();
  private listSeq = 0;
  private listPut = new Map<string | null, number>();

  /** Told each build: what the screen's snapshot is made from (compat.ts). */
  onBuild: ((b: { spaces: any[]; sections: any[]; rows: any[]; machines: string[]; known: { name: string; state: string }[]; automations: any[]; listWarnings: string[]; gone?: string[] }) => void) | null = null;

  /** The service's shared document (the person's pins, sidebar and Notify, in step with the window: lib/bridge.js). */
  doc: () => Record<string, any> = () => ({});

  constructor(private hub: Hub, private live: Live) {}

  /** A shared value: the document's, else the window's own (a window not on 3.1 yet). */
  value(key: string) { const d = this.doc(); return key in d ? d[key] : this.shared[key]; }

  start() {
    this.hub.on((e) => {
      if (e.type === "reset") void this.refresh();
      else if (e.type === "doc" && (e as any).data?.name === "herdr-app") void this.readDocs();
      else if ("terminal" in e && e.terminal) this.soon();
    });
    const tasks = where().tasks;
    if (existsSync(tasks)) watch(tasks, () => this.soon(() => Promise.all([this.readAutopilot(), this.readLists(null)]).then(() => {})));
    if (existsSync(SHARED)) watch(SHARED, () => this.soon(() => this.readShared()));
    setInterval(() => void this.refresh(), 10_000);
    void this.refresh();
  }

  /** Builds again shortly (many events come at once); `first` reads something before. */
  private soon(first?: () => Promise<void> | void) {
    if (first) void Promise.resolve(first()).then(() => this.soon());
    this.timer ??= setTimeout(() => { this.timer = null; this.build(); }, 150);
  }

  private spaces: any[] = [];
  /** Each space folder's git, as the window's sidebar reads it: { name (the repo), linked (a worktree), repo }, null:
   *  not a repo. Read once, then again each minute. */
  private git = new Map<string, { info: { name: string; linked: boolean; repo: string; branch?: string | null } | null; at: number }>();
  private async readGit(spaces: any[]) {
    const due = spaces.filter((s) => s.folder && Date.now() - (this.git.get(`${s.machine ?? ""}|${s.folder}`)?.at ?? 0) > 60_000);
    await Promise.all(due.slice(0, 12).map(async (s) => {
      const key = `${s.machine ?? ""}|${s.folder}`;
      this.git.set(key, { info: this.git.get(key)?.info ?? null, at: Date.now() });
      // as the window's sidebar reads it: its repo and its branch (reads only: nothing under .git is written)
      const r = await exec(this.hub, ["sh", "-c", 'cd "$1" 2>/dev/null && git rev-parse --show-toplevel --path-format=absolute --git-common-dir 2>/dev/null && { git symbolic-ref --short -q HEAD 2>/dev/null || echo; }', "git", s.folder], s.machine ?? null, 20).catch(() => null);
      const [top, repo, head] = (r?.stdout ?? "").split("\n").map((l) => l.trim());
      const name = repo ? (repo.endsWith("/.git") ? repo.slice(0, -5) : repo.replace(/\.git$/, "")).split("/").pop()! : "";
      this.git.set(key, { info: top && repo ? { name, linked: repo !== `${top}/.git`, repo, branch: head || null } : null, at: Date.now() });
    }));
    if (due.length) this.soon();
  }
  gitOf(s: any) { return this.git.get(`${s.machine ?? ""}|${s.folder}`)?.info ?? null; }
  /** This computer's spaces and tabs from its document as last read, or null until it was. */
  localSpaces() { const d = this.docs.get(null); return d ? spacesFromDoc(d) : null; }
  /** A space as last built (its id, name, machine, folder), or undefined. */
  spaceById(id: string) { return this.spaces.find((s) => s.id === id); }

  /** The connected other machines. */
  machineNames() { return this.machines; }

  /** Builds again soon (something the snapshot shows changed outside: an ask). */
  rebuild() { this.soon(); }

  /** A space just made (New space): its machine's spaces read again until it is among them (up to `ms`; another
   *  machine's document can land a moment after the window answers), the snapshot built with it. Whether it showed. */
  async waitSpace(id: string, ms = 4000) {
    const end = Date.now() + ms;
    for (;;) {
      await this.readDocs();
      this.build();
      if (this.spaces.some((s) => s.id === id) || Date.now() >= end) return this.spaces.some((s) => s.id === id);
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  private async refresh() {
    try {
      const r = await this.hub.call<{ machines: any[] }>("machine.list", {});
      this.machines = r.machines.filter((m) => m.state === "connected").map((m) => m.name);
      // every machine the window's sidebar lists, connected or not (a temporary one aside): an offline one reads "Offline"
      this.known = r.machines.filter((m) => !m.temporary).map((m) => ({ name: m.name, state: String(m.state ?? "") }));
    } catch {}
    this.readShared();
    // Autopilot after the documents (a space just made is in what it goes by), not after another machine's lists
    await Promise.all([this.readDocs().then(() => this.readAutopilot()), this.readLists(null), ...this.machines.map((m) => this.readLists(m))]);
    this.build();
  }

  private autopilot: Record<string, any> = {};
  /** Each other machine's Autopilot file (its ~/.local/share/skepr/tasks/.autopilot.json, read with its lists): its spaces' switches
   *  and wakes, kept and woken there. */
  private pilots = new Map<string, any>();
  /** Skepr settings as this machine has them (each space's own Autopilot, another machine's by "vm/sp1"). */
  private settings: any = {};
  /** Autopilot as Everywhere has it on this machine (herdr-task's view: its schedule, events, heartbeat's words and
   *  what wakes it in words) */
  pilotEverywhere: any = { ...everywhereOf(null), words: STARTER };
  private pilotSeen = "";
  private pilotReadAt = 0;
  private pilotForced = false;
  private pilotRead = oneAtATime(() => this.readAutopilotNow());
  /** What `autopilot list --here` answers from: its state file, Skepr settings, the heartbeat file from before them,
   *  and this computer's spaces. */
  private pilotInputs() {
    const beats = process.env.HERDR_AUTOPILOT_HOME || join(HOME, ".config", "herdr-core", "autopilot");
    return JSON.stringify([stampOf(join(where().tasks, ".autopilot.json")), stampOf(settingsFile()), stampOf(join(beats, "everywhere.md")),
      spacesFromDoc(this.docs.get(null), null).map((s: any) => [s.id, s.name, s.folder])]);
  }
  /** Everywhere's Autopilot and each space's on this machine, as herdr-task tells it (what applies there, its own or
   *  Everywhere's, its switch, next and last wake, progress, the heartbeat's words). Asked only once something it answers from
   *  changed (`force`: now). One read at a time. */
  readAutopilot(force = false) {
    this.pilotForced ||= force;
    return this.pilotRead();
  }
  private async readAutopilotNow() {
      // its experiment off: herdr-task isn't asked, and what was read goes
      if (!this.pilotOn()) { this.autopilot = {}; this.pilotSeen = ""; this.pilotReadAt = 0; return; }
      try { this.settings = JSON.parse(readFileSync(settingsFile(), "utf8")) ?? {}; } catch {}
      const seen = this.pilotInputs();
      if (!this.pilotForced && seen === this.pilotSeen && Date.now() - this.pilotReadAt < PILOT_AGAIN) return;
      this.pilotForced = false;
      try {
        // this machine's own (--here: other machines' are read with their lists); a herdr-task from before --here lists only its own
        const listed = async (args: string[]) => {
          const p = Bun.spawn(["herdr-task", "autopilot", "list", ...args, "--json"], { stdout: "pipe", stderr: "ignore", stdin: "ignore", env: process.env as Record<string, string> });
          const text = await new Response(p.stdout).text();
          return (await p.exited) === 0 ? text : null;
        };
        const answer = (await listed(["--here"])) ?? (await listed([]));
        const out = JSON.parse(answer ?? "{}");
        const e = out.everywhere ?? {};
        // a herdr-task from before Settings kept the heartbeat gives only its file
        const file = (f: string | null) => { try { return f && existsSync(f) ? currentBeat(readFileSync(f, "utf8")) : STARTER; } catch { return STARTER; } };
        this.pilotEverywhere = { ...everywhereOf({ everywhere: e }), trigger: e.trigger ?? undefined, words: e.heartbeat_text ?? file(e.heartbeat ?? null) };
        const list = Array.isArray(out.spaces) ? out.spaces : [];
        this.autopilot = Object.fromEntries(list.map((a: any) => [a.space, a]));
        // a failed answer is asked again at the next event
        this.pilotSeen = answer === null ? "" : seen;
        this.pilotReadAt = answer === null ? 0 : Date.now();
      } catch { this.pilotSeen = ""; }
  }

  /** Autopilot is an experiment (docs/experiments.md): no space has one, and nothing is read, until it is turned on. */
  private pilotOn() { return !offList().includes("autopilot"); }

  /** A space's Autopilot as herdr-task has it, when it has a record of it. */
  pilotKnown(id: string) { return this.autopilot[id] ?? null; }

  /** What applies in a space on this machine: its switch (off until herdr-task has a record of it), its schedule,
   *  events and heartbeat's words (its own or Everywhere's). */
  pilotOf(id: string) {
    const cut = id.indexOf("/");
    if (cut > 0) {
      // another machine's: its own record there, what applies by this machine's settings (pushed to it as its own);
      // with no heartbeat in Settings it works from its machine's file, made with the starter when switched on
      const file = this.pilots.get(id.slice(0, cut)) ?? {};
      const a = pilotFor({ ...file, spaces: { [id]: file.spaces?.[id.slice(cut + 1)] ?? {} } }, id, this.settings);
      const words = currentBeat(levelOf(this.settings, id).heartbeat ?? levelOf(this.settings).heartbeat ?? STARTER);
      return { ...a, words };
    }
    const a = this.autopilot[id] ?? pilotFor({ everywhere: this.pilotEverywhere }, id);
    return { ...a, words: a.heartbeat_text ?? this.pilotEverywhere.words };
  }

  /** A space's Autopilot read again now (its switch flipped, or woken): this machine's, or its machine's lists. */
  async readPilot(id: string) {
    const cut = id.indexOf("/");
    await (cut > 0 ? this.readLists(id.slice(0, cut)) : this.readAutopilot(true));
    this.soon();
  }

  private readShared() {
    try { this.shared = JSON.parse(readFileSync(SHARED, "utf8")); } catch {}
  }

  private async readDocs() {
    await Promise.all([null, ...this.machines].map(async (m) => {
      try {
        const d = await this.hub.call<{ value: any }>("doc.get", { name: "herdr-app", ...(m ? { on: m } : {}) });
        this.docs.set(m, d.value);
      } catch {}
    }));
    this.soon();
    // a space made or renamed here: its Autopilot without waiting for the next tick
    if (this.pilotReadAt && this.pilotInputs() !== this.pilotSeen) void this.readAutopilot().then(() => this.soon());
  }

  private readLists(m: string | null) {
    let read = this.listReads.get(m);
    if (!read) this.listReads.set(m, (read = oneAtATime(() => this.readListsNow(m))));
    return read();
  }

  /** A machine's lists, only its changed files sent (core/tasklists.js READ_PANEL, as the window reads). */
  private async readListsNow(m: string | null) {
    try {
      const n = ++this.listSeq;
      const before = this.files.get(m);
      void this.readGone(m);
      const r = await sh(this.hub, READ_PANEL, keptArgs(before), m);
      // a read that hung and came after a later one says nothing
      if (r.code !== 0 || n < (this.listPut.get(m) ?? 0)) return;
      this.listPut.set(m, n);
      const read = panelLists(r.stdout, before ?? new Map(), { sized: false });
      this.files.set(m, read.files);
      const seen = JSON.stringify([...read.files].map(([name, f]) => [name, f.stamp || f.data])) + (read.warn ?? "");
      if (this.seenFiles.get(m) === seen) return;
      if (m) this.pilots.set(m, read.files.get(".autopilot.json")?.data ?? {});
      this.problems.set(m, read.warn ? read.warn.split("\n") : []);
      // the hidden folders' lists last, as the lists were always ordered
      const hidden = (d: any) => Number(d.slug.startsWith("."));
      this.lists.set(m, [...read.lists].sort((a: any, b: any) => hidden(a) - hidden(b))
        .map((d: any) => ({ ...d, machine: m, prefix: d.prefix || autoPrefix(d.folder), tasks: Array.isArray(d.tasks) ? d.tasks : [] })));
      this.seenFiles.set(m, seen);
      this.onLists?.();
    } catch {}
  }

  /** Which of a machine's space folders are no more (renamed since): New task doesn't offer them (SF-284). */
  private async readGone(m: string | null) {
    try {
      const own = (Array.isArray(this.doc().spaces) ? this.doc().spaces : []).filter((x: any) => (x.machine ?? null) === m);
      const folders = [...spacesFromDoc(this.docs.get(m), m), ...own].map((s: any) => s.folder).filter(Boolean);
      const r = folders.length ? await sh(this.hub, GONE, ["sh", ...folders], m) : { code: 0, stdout: "" };
      if (r.code !== 0) return;
      const read = r.stdout.split("\n").filter(Boolean).map((f: string) => `${m ?? ""}:${f}`);
      if (read.join("\n") === (this.gone.get(m) ?? []).join("\n")) return;
      this.gone.set(m, read);
      this.soon();
    } catch {}
  }
  private gone = new Map<string | null, string[]>();

  /** A machine's lists read again now (the Plan screen's Start or Add to plan: the row shows what became of it). */
  async reread(m: string | null) {
    await this.readLists(m);
    this.soon();
  }

  /** The finished tasks linked to the plan or with a goal, every one: the snapshot keeps a week's, while the plan's
   *  blockers and a goal's progress need all. */
  planDone() {
    return [...this.lists.values()].flat().flatMap((l: any) => l.tasks.filter((t: any) => t.state === "done" && (t.planner?.key || t.goal))
      .map((t: any) => ({ machine: l.machine ?? null, folder: l.folder as string, ref: refOf(l, t) as string,
        ...(t.planner?.key ? { issue: t.planner.key as string } : {}),
        ...(t.archived ? { archived: true } : {}),
        ...(t.goal ? { goal: t.goal as string, ...(t.space ? { space: l.machine ? `${l.machine}/${t.space}` : t.space as string } : {}), linked: Boolean(t.planner?.issue), title: t.title as string } : {}) })));
  }

  /** The machines (null: this one) with a To do: the Plan asks their herdr-task what a Start would wait for. */
  planTodo() {
    return [...this.lists.values()].flat().filter((l: any) => l.tasks.some((t: any) => t.state === "todo" && !t.archived))
      .map((l: any) => (l.machine ?? null) as string | null).filter((m, i, all) => all.indexOf(m) === i);
  }

  /** A task's agents now: live terminals labelled with its key, on the folder's machine, not shells. */
  private agentsOf(list: List, task: any) {
    const key = `${list.slug}#${task.id}`;
    const out: { address: string; status: string | null; role: string; turn: number; since: number }[] = [];
    for (const k of this.hub.terminals.values()) {
      if (k.state !== "live" || k.labels?.["herdr.task"] !== key || machineOf(k.address) !== (list.machine ?? null)) continue;
      const st = typeof k.status === "object" ? k.status?.state ?? null : null;
      // a plain shell in front: its agent is gone, whatever status hc kept (#1022: one that died mid-turn keeps
      // "working" for good); a shell that runs a command (fish -ic "claude ...", #780) still holds its agent
      const fg = (k as any).foreground;
      if (SHELL.test(String(fg?.name ?? "").split("/").pop() ?? "") && (!st || !runsCommand(fg?.argv))) continue;
      // its worker's own helper (SHEP-54: its reviewer, an hc child): never one of its agents (helpersOf)
      if (isHelper(k)) continue;
      // turn: its finished turns, for a Ready task back at work (core busyAgain()); since: when its status last
      // changed (hc's status_ms), for the grace before a quiet agent needs the person (core GRACE_MS, SHEP-133)
      out.push({ address: k.address, status: st, role: k.labels?.["herdr.role"] ?? "worker", turn: Number((k as any).turn) || 0, since: Number((k as any).status_ms) || 0 });
    }
    return out;
  }

  /** Its worker's own helper agents now (SHEP-54): core place() counts one at work as the task at work. */
  private helpersOf(list: List, task: any, live: { address: string }[]) {
    const key = `${list.slug}#${task.id}`, mine = new Set(live.map((a) => a.address.split("/").pop()));
    // on the folder's machine, a child of one of its agents
    return [...this.hub.terminals.values()].filter((k: any) => k.state === "live" && k.labels?.["herdr.task"] === key && isHelper(k)
      && machineOf(k.address) === (list.machine ?? null) && mine.has(String(k.parent).split("/").pop()))
      .map((k: any) => ({ address: k.address, status: typeof k.status === "object" ? k.status?.state ?? null : null }));
  }

  private build() {
    const terminals = [...this.hub.terminals.values()];
    const pinList = this.value("tasks.pinned");
    const pins = new Set<string>(Array.isArray(pinList) ? pinList : []);
    const lists = [null, ...this.machines].flatMap((m) => this.lists.get(m) ?? []);

    let settles = Infinity;
    const rows = lists.flatMap((list) => ((byNumber) => ((runningNow) => list.tasks.map((task: any) => {
      const live = this.agentsOf(list, task);
      const p = place(list, task, { live, helpers: this.helpersOf(list, task, live) });
      if (p.settles) settles = Math.min(settles, p.settles);
      const own = live.map((a) => (this.hub.terminals.get(a.address) as any)?.report).find((r) => typeof r?.progress === "number" && r.progress >= 0);
      const w = reportOf(task, p.section, own ? { pct: own.progress, msg: own.msg || null } : null);
      const running = p.section === "queued" ? runningNow() : 0;
      const mine = live.filter((a) => a.role !== "reviewer" && a.role !== "helper");
      const worker = mine.find((a) => a.status === "blocked")?.address ?? mine[0]?.address ?? null;
      const last = task.agents?.[task.agents.length - 1];
      return {
        key: taskKey(list, task), ref: refOf(list, task), title: task.title, section: p.section, needs: p.needs,
        priority: T.priorityOf(task.priority), goal: (T as any).goalName(task.goal) || null,
        planIssue: task.planner?.issue ? { key: task.planner.key, url: task.planner.url, ...(task.planner.colleague ? { colleague: true } : {}) } : null,
        planNote: !!task.plan_note,
        outsider: T.outsiderOf(task), // who wrote its card and whether the person read it, never the text
        // a question it asked (herdr-task ask) and nobody answered yet: the Assistant's chat keeps its line red with its button (SF-72)
        ask: task.ask ? { to: task.ask.to ?? null, want: task.ask.want ?? null, at: task.ask.at ?? null } : null,
        planAsk: task.planner?.ask && !task.planner.ask.answer ? { kind: task.planner.ask.kind, text: task.planner.ask.text, at: task.planner.ask.at, ...(task.planner.ask.choices?.length ? { choices: task.planner.ask.choices } : {}) } : null,
        // where a ready one really is (core readyIn), for the Tasks summary
        readyIn: T.readyIn(p),
        // the Plan screen (core/plan-view.js): the list's own state (a not-started task can show as Needs you), an add
        // on its way, and the last words its opened row says, as the window's
        taskState: task.state, planPending: !!(task.planner?.pending && !task.planner.issue),
        lastWords: task.state === "done" ? null : (p.section === "needs" ? task.waits : task.progress?.text ?? task.summary) ?? null,
        sub: secondLine(p, w, p.section === "queued" ? queueReason(list, task, running, byNumber) : null), left: leftOf(p, w), pct: w?.done ?? null,
        // what its agent last said (core reportOf), as the window's task header shows it: working, and frozen while it
        // needs the person
        // a working agent with no tool call for a while (SF-52: whole minutes, core quietMins) and its last turn's summary
        quiet: p.section === "working" ? T.quietMins(task) : null, turn: task.turn ?? null,
        said: w?.text ? { text: w.text, done: w.done ?? null, left: w.left ?? null, paused: !!w.paused } : null,
        machine: list.machine, folder: list.folder, slug: list.slug, id: task.id, list: list.name,
        // the space whose Assistant started it (herdr-task keeps it): the window counts and lists it there
        space: task.space ? (list.machine ? `${list.machine}/${task.space}` : task.space) : null,
        worker, archived: !!task.archived, pinned: pins.has(taskKey(list, task)),
        scheduled_for: task.state === "scheduled" ? task.scheduled_for ?? null : null,
        // the Tasks panel's summary and scope (SF-39, lib/panel-summary.js)
        holds: task.state === "running" && live.length > 0, held: task.held ?? null, slots: list.slots ?? null, answered_at: task.answered_at ?? null,
        after: ["todo", "queued", "scheduled"].includes(task.state) ? T.afterIds(list, task, list.machine, byNumber) : [],
        started: task.started ?? null, ready_at: task.ready_at ?? null, done_at: task.done_at ?? null, needs_since: task.needs_since ?? null,
        // the project view (SF-40): its place in the queue (herdr-task's), and what its running time is measured from
        position: task.position ?? null, queued_at: task.queued_at ?? null, reopened_at: task.reopened_at ?? null, first_ready_at: task.first_ready_at ?? task.ready_at ?? null,
        summary: task.summary ?? null, details: task.details ?? null, pr: task.pr ?? task.pr_seen ?? null, prompt: String(task.prompt ?? "").slice(0, 500), why: p.why ?? null,
        // SF-71: checks queued on GitHub that don't start: the row's detail and its checks page
        stuck: p.needs === "attention" ? T.checksStuck(task) : null,
        worktree: task.worktree ?? list.folder, base: task.base ?? null, start: task.start ?? null, branch: task.branch ?? null,
        lastLog: !worker && last?.log ? { path: last.log, kind: last.agent ?? "claude" } : null,
        // its worker's own helper agents (SHEP-54), for the task's detail
        subagents: worker ? subagentsOf(terminals as any[], worker) : [],
        // what finds its artifacts (core/task-artifacts.js): its proof, its agents' terminals while they ran, their logs
        proof: task.proof?.id ?? null,
        agents: (Array.isArray(task.agents) ? task.agents : []).map((a: any) => ({ address: a.address ?? null, at: a.at ?? 0, ended: a.ended ?? null })),
        logs: (Array.isArray(task.agents) ? task.agents : []).map((a: any) => a.log).filter((x: unknown) => typeof x === "string"),
      };
    }))((() => { let n: number | null = null; return () => n ??= list.tasks.filter((x: any) => x.state === "running" && this.agentsOf(list, x).length).length; })()))(T.tasksById(list)));
    this.live.put("tasks", rows);
    // a task in its grace before Needs you (core GRACE_MS): built again the moment it ends, not up to 10 s later
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = settles < Infinity ? setTimeout(() => { this.settleTimer = null; this.soon(); }, Math.max(0, settles - Date.now()) + 50) : null;

    const bar = sidebarOf(this.value("spaces-chat"));
    const seen = this.shared["chat.seen"] ?? {};
    // the window's spaces (its herdr-app documents), and the service's own (a web-only install: no window)
    const own = (Array.isArray(this.doc().spaces) ? this.doc().spaces : []).map((x: any) => ({ id: x.machine ? `${x.machine}/${x.id}` : x.id, machine: x.machine ?? null, name: x.name, folder: x.folder, tabs: [], own: true }));
    const fromDocs = [null, ...this.machines].flatMap((m) => spacesFromDoc(this.docs.get(m), m));
    // each machine's spaces in the order the person dragged them into (core/spaces.js inOrder), Herdr's for the rest
    // and the machines in the order the person dragged them into (SHEP-153)
    const piloted = this.pilotOn();
    const spaces = byMachineOrder(inOrder([...fromDocs, ...own.filter((x: any) => !fromDocs.some((y: any) => y.id === x.id))], this.value("spaces-chat")?.order), machineOrderOf(this.value("spaces-chat"))).map((s: any, at: number, all: any[]) => {
      const k = assistantOf(s, terminals as any[]);
      // a task belongs to its own space, else to the space in its folder (core/tasks.js inSpace, as the window's counts)
      const here = rows.filter((r) => !r.archived && (T as any).inSpace(s, r, all));
      return {
        ...s, at, icon: bar.icons[s.id] ?? null, pinned: bar.pinned.includes(s.id),
        // when something in its tabs last changed state (Herdr's tab changed_at: its terminals' status times), for
        // Jump's newest-first spaces
        changedAt: Math.max(0, ...(s.tabs ?? []).flatMap((t: any) => t.terminals ?? []).map((a: string) => Number((this.hub.terminals.get(a) as any)?.status_ms) || 0)),
        section: bar.sections.find((x: any) => (x.spaces ?? []).includes(s.id))?.id ?? null,
        assistant: k?.address ?? null, turn: (k as any)?.turn ?? 0, assistantStatus: (k as any)?.status?.state ?? null,
        autopilot: piloted && this.pilotOf(s.id).on ? { next: this.pilotOf(s.id).next_run ?? null } : null,
        git: this.gitOf(s),
        pilot: piloted ? this.pilotOf(s.id) : null,
        unread: isUnread(k, seen) && spaceLevel(this.value("notify") ?? {}, s.id) !== "Off",
        red: here.filter((r) => r.section === "needs").length + ((k as any)?.status?.state === "blocked" ? 1 : 0),
        green: here.filter((r) => r.section === "ready").length,
      };
    });
    this.spaces = spaces;
    void this.readGit(spaces);
    this.live.put("spaces", { spaces, sections: bar.sections });
    // each list's automations (herdr-task auto), with the folder and machine they belong to, for 3.0's Automations group
    const automations = lists.flatMap((l: any) => (Array.isArray(l.automations) ? l.automations : []).map((a: any) => ({ ...a, folder: l.folder, machine: l.machine ?? null, list: l.name })));
    const listWarnings = [null, ...this.machines].flatMap((m) => (this.problems.get(m) ?? []).map((w) => (m ? onMachine(w, m, m) : w)));
    this.onBuild?.({ spaces, sections: bar.sections, rows, machines: this.machines, known: this.known, automations, listWarnings, gone: [...this.gone.values()].flat() });
  }
}
