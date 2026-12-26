// Names the person gave, kept in step between a tab and its Claude Code session (core/tab-names.js): a tab's name
// reaches the session as /rename, and /rename in the session names the tab. This types into live sessions, so when in
// doubt it doesn't: nothing on the first run, only into an empty prompt of an agent that finished or waits, and never
// an Assistant's, a task's, a reviewer's, a helper's or a project lead's tab. Only this machine's tabs.
// State (tab-names.json in the service's data), by tab id: what was last seen, and the name that was acted on.
import { cleanName, decide, givenName } from "../core/tab-names.js";
import { draftOf } from "../core/send.js";
import { parkedIn } from "../core/spaces.js";
import { undimmed } from "./undim.ts";
import { parseLead, readRoot } from "../lib/lead-icons.js";

type Seen = { tab: string | null; tabAt: number; session: string | null; since: number; sid: string };
/** name, at: the tab's name and when it was first seen; base: its name when the tab was first seen; last: what was
 *  seen of its session the last time it was acted on (none: no session yet) */
type Entry = { name: string | null; base: string | null; at: number; last?: Seen };
export type State = { since: number; tabs: Record<string, Entry> };
type Tab = { id: string; name: string; terminals: string[]; chats?: string[] };

export interface TabNamesIO {
  /** this machine's spaces, or null while they aren't known */
  spaces(): { id: string; tabs: Tab[] }[] | null;
  terminal(addr: string): any;
  terminals(): Iterable<any>;
  /** shared "coordinator.slots": Assistants' tabs with no agent yet, or with it parked behind a chat */
  slots(): Record<string, { tab?: string }>;
  /** ~/.claude/sessions/<pid>.json, parsed, or null */
  session(pid: number): any;
  /** the Projects add-on's projects.json, "" without one */
  projects(): string;
  switching(addr: string): boolean;
  /** shared "chat.seen": the turn the window's chat last saw, by terminal */
  seen(): Record<string, number>;
  screen(addr: string): Promise<string | null>;
  /** its screen repainted with its colours (hc attach --observe), "" when it can't be read */
  repaint(addr: string): Promise<string>;
  /** types text and Enter; free is asked again just before the paste, behind any send already on its way there
   *  (false: nothing goes, held) */
  send(addr: string, text: string, free: () => Promise<boolean>): Promise<{ code: number; held?: boolean }>;
  renameTab(id: string, name: string): Promise<unknown>;
  markRead(addr: string, turn: number): Promise<unknown>;
  load(): State | null;
  save(state: State): void;
  now(): number;
}

// herdr.typing: its chat box holds unsent words (mods/chat, as herdr-task reads it); herdr.switching: the window is
// typing a model switch there. An old label holds nothing.
const HOLDS: [string, number][] = [["herdr.typing", 5 * 60_000], ["herdr.switching", 2 * 60_000]];
const EVERY = 3000, AGAIN = 60_000, READ_WITHIN = 5 * 60_000;

/** A project's lead tabs, as "<space id>\n<tab name>". Throws on a damaged file: then nothing is touched. */
function leadTabs(text: string) {
  const out = new Set<string>();
  if (!text.trim()) return out;
  const root: any = readRoot(text);
  if (!root) throw new Error("projects.json can't be read");
  for (const p of Object.values<any>(root.projects)) {
    const lead: any = parseLead(p?.lead, root.machine, "here");
    if (lead?.tab) out.add(`${lead.space.split("/").pop()}\n${lead.tab}`);
  }
  return out;
}

export class TabNames {
  private running = false;
  /** tab id -> not before (a send or a rename failed) */
  private wait = new Map<string, number>();
  /** agents that were read before their /rename: marked read again once its turn ends */
  private unread = new Map<string, { turn: number; until: number }>();

  constructor(private io: TabNamesIO) {}

  start() { setInterval(() => void this.tick().catch((e) => console.error(`tab names: ${e?.message ?? e}`)), EVERY); }

  async tick() {
    if (this.running) return;
    this.running = true;
    try { await this.pass(); } finally { this.running = false; }
  }

  private async pass() {
    await this.readAgain();
    const spaces = this.io.spaces();
    // not known yet (or lost for a moment): nothing is decided, and nothing forgotten
    if (!spaces?.some((s) => s.tabs.length)) return;
    const leads = leadTabs(this.io.projects());
    const loaded = this.io.load(), first = !loaded;
    const state: State = loaded ?? { since: this.io.now(), tabs: {} };
    let written = loaded ? JSON.stringify(loaded) : "";
    const save = () => { const next = JSON.stringify(state); if (next !== written) { this.io.save(state); written = next; } };

    const assistants = new Set<string>(Object.values(this.io.slots()).map((s) => s?.tab ?? ""));
    const isAssistant = (k: any) => k?.labels?.["herdr.role"] === "coordinator" || k?.template === "assistant" || k?.template === "coordinator";
    for (const k of this.io.terminals()) if (isAssistant(k)) for (const l of ["herdr.tab", "herdr.coordinator.tab"]) if (k.labels?.[l]) assistants.add(k.labels[l]);

    const here = new Set<string>();
    for (const space of spaces) {
      for (const tab of space.tabs) {
        if (tab.id.includes("/")) continue;
        here.add(tab.id);
        const name = givenName(tab.name), now = this.io.now();
        const e: Entry = state.tabs[tab.id] ??= { name, base: name, at: now };
        if (e.name !== name) { e.name = name; e.at = now; }

        // its layout's terminals, and an agent restarted in Chat view (only its label says where it is)
        const all = [...new Set([...tab.terminals.map((a) => this.io.terminal(a)), ...parkedIn(tab, this.io.terminals())])].filter((k) => k?.state === "live");
        const agents = all.filter((k) => k.status?.app);
        const k = agents[0];
        if (agents.length !== 1 || k.status.app !== "claude-code" || k.labels?.["herdr.role"] || k.labels?.["herdr.task"] || k.labels?.["herdr.lead"]) continue;
        if (assistants.has(tab.id) || all.some(isAssistant)) continue;
        if ([tab.name, e.last?.tab, e.base].some((n) => n && leads.has(`${space.id}\n${n.trim().normalize("NFC")}`))) continue;
        try {
          await this.sync(state, first, space.id, tab.id, e, k, leads, save);
        } catch (err: any) {
          this.wait.set(tab.id, this.io.now() + AGAIN);
          console.error(`tab names: ${err?.message ?? err}`);
        }
      }
    }
    for (const id of Object.keys(state.tabs)) if (!here.has(id)) delete state.tabs[id];
    save();
  }

  private async sync(state: State, first: boolean, space: string, id: string, e: Entry, k: any, leads: Set<string>, save: () => void) {
    const addr: string = k.address, pid = k.foreground?.pid;
    const ses = pid ? this.io.session(pid) : null;
    if (!ses?.sessionId) return;
    const seen: Seen = { tab: e.name, tabAt: e.at, session: ses.nameSource === "user" ? givenName(ses.name) : null,
      since: Number(ses.nameSince) || 0, sid: String(ses.sessionId) };
    if (first) { e.last = seen; return; }
    // a session that ran before the first run is only remembered, unless the tab was renamed since
    const was = e.last ?? (!(Number(ses.startedAt) >= state.since) ? { ...seen, tab: e.base } : null);
    const d = decide(was, seen);
    if (!d) { e.last = seen; return; }
    if ((this.wait.get(id) ?? 0) > this.io.now()) return;
    if (d.to === "tab") {
      // never a second tab by a lead's name: its project finds it by that name
      if (!leads.has(`${space}\n${d.name}`)) await this.io.renameTab(id, d.name);
      e.last = seen;
      return save();
    }
    // Into the session only while it can take it: finished or waiting, no model switch, its prompt there and empty (a
    // question, a start screen or a half-typed line is none of those). Else the next look decides again; a session
    // seen for the first time is remembered as not yet named, so a /rename made meanwhile still counts.
    const free = () => {
      const t = this.io.terminal(addr);
      return t?.state === "live" && ["idle", "done"].includes(t.status?.state) && t.foreground?.pid === pid && !this.io.switching(addr)
        && !HOLDS.some(([label, ms]) => this.io.now() - Number(t.labels?.[label] || 0) < ms);
    };
    // nothing typed in its prompt; greyed-out text there is only looked for when the plain screen shows some
    const emptyPrompt = async () => {
      const plain = await this.io.screen(addr), words = plain === null ? null : draftOf(plain, "claude");
      return words === "" || (!!words && draftOf(undimmed(await this.io.repaint(addr)), "claude") === "");
    };
    const later = () => { e.last ??= { tab: null, tabAt: 0, session: null, since: 0, sid: seen.sid }; };
    if (!free()) return later();
    let turn = 0, read = false;
    const r = await this.io.send(addr, `/rename ${cleanName(d.name)}`, async () => {
      if (!free()) return false;
      if (!(await emptyPrompt()) || !free()) return false;
      const t = this.io.terminal(addr);
      turn = Number(t.turn) || 0;
      read = t.status.state === "idle" || Math.max(Number(t.labels?.["herdr.chat.read"]) || -1, this.io.seen()[addr] ?? -1) >= turn;
      return true;
    });
    if (r.code !== 0) { later(); if (!r.held) this.wait.set(id, this.io.now() + AGAIN); return; }
    // what was seen, not what is expected: until the session or the tab show the new name, nothing reads as changed
    e.last = seen;
    save();
    if (read) this.unread.set(addr, { turn, until: this.io.now() + READ_WITHIN });
  }

  /** /rename counts as a turn: an agent that was read before it stays read (only that one turn, nothing after). */
  private async readAgain() {
    for (const [addr, was] of this.unread) {
      const t = this.io.terminal(addr), turn = Number(t?.turn) || 0;
      if (!t || this.io.now() > was.until) { this.unread.delete(addr); continue; }
      if (turn <= was.turn || !["idle", "done"].includes(t.status?.state)) continue;
      this.unread.delete(addr);
      if (turn === was.turn + 1) await this.io.markRead(addr, turn);
    }
  }
}
