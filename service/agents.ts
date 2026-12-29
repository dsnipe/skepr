// The model menu and restart from the web (2.1's restart sheet): what an agent runs on now and what its CLIs offer
// (core/agents.js, as the window's model menu); another model, level or Fast in place (core/live-switch.js, SHEP-181:
// the CLI's own commands, the same conversation); and a restart for what can't change in place (another CLI or
// permission mode): herdr-task switch for a task's agent, the Assistant's restart.sh for an Assistant, parked behind
// its chat.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Hub } from "./hub.ts";
import { where, writable } from "./paths.ts";
import { sh } from "./model.ts";
import { layoutScript } from "./layout-scripts.ts";
import * as AG from "../core/agents.js";
import { chatLabel } from "../core/spaces.js";
import { kindOf } from "../core/chat-reader.js";
import * as LS from "../core/live-switch.js";
import * as SC from "../core/settings.js";
import { HERE, candidates, restartHere } from "../core/codex-here.js";

const { DEFAULTS, parseDefaults, current, menuFor, rowFor, argvFor, freshSessionArgv, sessionOf, NAMES, line, PICKS_FILE, parsePicks, pickKey, withPin, withRecent, speedOf, speedWordOf } = AG as any;
/** agents with a model switch waiting for their turn to end, or being typed: held messages wait behind it */
export const switching = new Set<string>();

/** a chat's speed as kept: false, true (Fast) or "ultrafast" */
const fastOf = (f: unknown) => (f === "ultrafast" ? "ultrafast" : !!f);
/** the speeds a CLI's models offer: normal, then fast and ultrafast where one has them (SHEP-258) */
const speedsOf = (models: any[]) => ["normal", ...(models.some((x) => x.fast) ? ["fast"] : []), ...(models.some((x) => x.ultrafast) ? ["ultrafast"] : [])];

async function run(cmd: string[]) {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
}

export class Agents {
  constructor(private hub: Hub) {}

  /** picks made while their agent was busy, made once it's free; why the last one failed; the next tick */
  private waiting = new Map<string, { pick: any; reader: any }>();
  private busy = new Map<string, any>();
  private failed = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  /** "Restart to open it here" on its way or just failed, by agent (core/codex-here.js) */
  private here = new Map<string, { step?: string; error?: string; quit?: boolean }>();

  hereState(addr: string) {
    return this.here.get(addr) ?? null;
  }

  private hereIo(addr: string) {
    const machine = addr.includes("/") ? addr.split("/")[0] : null;
    // a service started from an agent's terminal would sign what it types into the shell with that agent's name
    const env = { ...process.env };
    delete env.HC_TERMINAL_ID;
    return {
      hc: async (args: string[]) => {
        const p = Bun.spawn([process.env.SKEPR_HC || "hc", ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env });
        const [stdout, stderr] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
        return { code: await p.exited, stdout, stderr };
      },
      sh: (script: string, args: string[]) => sh(this.hub, script, ["codex", ...args], machine),
      sleep: (ms: number) => Bun.sleep(ms),
      step: (words: string) => { this.here.set(addr, { step: words }); this.onOffer?.(); },
    };
  }

  /** the recent conversations of its Codex's server, for the person to pick theirs */
  async hereList(addr: string) {
    return (await candidates(this.hereIo(addr), addr)).rows;
  }

  /** Restarts it on its own on conversation `id` (null: a new one). Takes a minute or so, so it runs on; the chat
   *  says each step, and why it didn't work for two minutes. */
  hereRestart(addr: string, id: string | null) {
    if (this.here.get(addr)?.step) return;
    this.here.set(addr, { step: HERE.quitting });
    this.onOffer?.();
    void restartHere(this.hereIo(addr), addr, id).then(
      () => { this.here.delete(addr); },
      (e: Error & { quit?: boolean }) => {
        const failed = { error: e.message, quit: e.quit };
        this.here.set(addr, failed);
        setTimeout(() => { if (this.here.get(addr) === failed) { this.here.delete(addr); this.onOffer?.(); } }, 120_000);
      },
    ).finally(() => this.onOffer?.());
  }

  /** what the chat's model button adds while a pick is on its way, or just failed */
  pendingWords(addr: string): string {
    const next = this.busy.get(addr) ?? this.waiting.get(addr)?.pick;
    if (next) {
      const words = line({ model: next.model, effort: next.effort, fast: speedOf(next.speed) });
      return ` → ${words}${this.busy.has(addr) ? "" : " after this turn"}`;
    }
    return this.failed.get(addr) ?? "";
  }

  /** words for the model button about a switch that went wrong, for half a minute */
  private say(addr: string, words: string) {
    this.failed.set(addr, words);
    this.onOffer?.();
    setTimeout(() => { this.failed.delete(addr); this.onOffer?.(); }, 30_000);
  }

  private mark(addr: string) {
    if (this.waiting.has(addr) || this.busy.has(addr)) switching.add(addr);
    else switching.delete(addr);
    this.onOffer?.();
  }

  /** A waiting pick goes once its agent isn't working or asking anything. */
  private tick() {
    for (const [addr, w] of [...this.waiting]) {
      const t: any = this.hub.terminals.get(addr);
      const state = t?.status?.state;
      if (t?.state === "live" && (state === "working" || state === "blocked" || this.busy.has(addr))) continue;
      this.waiting.delete(addr);
      if (t?.state !== "live") { this.mark(addr); continue; }
      void this.inPlace(addr, w.reader, w.pick).catch((e: Error) => this.say(addr, ` · Didn't switch: ${e.message}`));
    }
    if (!this.waiting.size && this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /** The person's pinned and recent models (core/agents.js PICKS_FILE), as the window's model menu keeps them here */
  private picksPath = where()["model-picks"];
  picks() {
    try { return parsePicks(readFileSync(this.picksPath, "utf8")); } catch { return parsePicks(""); }
  }
  private savePicks(p: unknown) {
    mkdirSync(dirname(writable(this.picksPath)), { recursive: true });
    writeFileSync(this.picksPath, JSON.stringify(p, null, 2));
  }
  /** the star on a model's row: pinned to the top of its agent's list, or not any more */
  pin(agent: string, model: string) {
    const p = withPin(this.picks(), pickKey(agent, model));
    this.savePicks(p);
    return p;
  }

  private async defaults(kind: string, machine: string | null) {
    const r = await sh(this.hub, DEFAULTS, ["defaults", kind], machine).catch(() => null);
    return parseDefaults(kind, r?.stdout ?? "");
  }

  /** A CLI's own settings on a machine as last read (the chat's model button reads them on every change, as the
   *  window's chat keeps them: this.dflt), read again in the background at most once a minute. */
  private known = new Map<string, { at: number; value: any }>();
  cached(kind: string, machine: string | null) {
    const k = `${machine ?? ""}|${kind}`, was = this.known.get(k);
    if (!was || Date.now() - was.at > 60_000) {
      this.known.set(k, { at: Date.now(), value: was?.value ?? null });
      void this.defaults(kind, machine).then((value) => this.known.set(k, { at: Date.now(), value }), () => undefined);
    }
    return was?.value ?? null;
  }

  /** which of the CLIs are installed on a machine (null: it couldn't be asked, so both are offered) */
  private have(machine: string | null): Promise<Set<string> | null> {
    return sh(this.hub, 'for c in "$@"; do command -v "$c" >/dev/null 2>&1 && echo "$c"; done', ["agents", "claude", "codex"], machine)
      .then((r: any) => new Set(String(r?.stdout ?? "").split("\n").filter(Boolean)), () => null);
  }

  /** What the CLIs on a machine offer a new Assistant (core/settings.js choicesFrom: menus, permission defaults and
   *  the first installed CLI's own defaults), as the window's chat reads it before its first message (loadChoice). */
  private async readOffer(machine: string | null) {
    const [claude, codex, have] = await Promise.all([this.defaults("claude", machine), this.defaults("codex", machine), this.have(machine)]);
    const value = (SC as any).choicesFrom({ claude, codex }, { claude: !have || have.has("claude"), codex: !have || have.has("codex") });
    const k = machine ?? "", was = this.offers.get(k)?.value;
    this.offers.set(k, { at: Date.now(), value });
    if (JSON.stringify(was ?? null) !== JSON.stringify(value)) this.onOffer?.();
    return value;
  }
  private offers = new Map<string, { at: number; value: any }>();
  /** told when a machine's offer was read and differs from what was known (the fresh chats' buttons say it again) */
  onOffer: (() => void) | null = null;
  /** a machine's offer as last read, read again in the background at most once a minute; null until first read */
  private offer(machine: string | null) {
    const k = machine ?? "", was = this.offers.get(k);
    if (!was || Date.now() - was.at > 60_000) {
      this.offers.set(k, { at: Date.now(), value: was?.value ?? null });
      void this.readOffer(machine).catch(() => undefined);
    }
    return was?.value ?? null;
  }

  /** An Assistant that hasn't started (SHEP-263): what its first message starts it on, as the window's chat says it
   *  on its model button before then. pick: the choice kept for its space, else Skepr settings' Assistant
   *  ({ agent, model, effort, fast, perm }), else null: the CLI's own. sel is that with what the machine offers;
   *  words the button's ("GPT-6.2 Sol · High · Ultrafast"). Until the machine's CLIs were read, the pick as it is. */
  fresh(machine: string | null, pick: any) {
    const offer = this.offer(machine) ?? (SC as any).choicesFrom({}, { claude: true, codex: true });
    const sel = (SC as any).freshSel(pick, offer);
    const m = offer.menus?.[sel.agent]?.models?.find((x: any) => x.id === sel.model) ?? null;
    return { sel, words: (SC as any).modelLabel(offer.menus, sel) as string, label: (m?.name ?? sel.model ?? null) as string | null, effort: (sel.effort ?? m?.defaultEffort ?? null) as string | null };
  }

  /** The model menu for an Assistant that hasn't started: the same menu, its choice what it will start on. */
  async freshMenu(machine: string | null, pick: any) {
    const offer = await this.readOffer(machine);
    const sel = (SC as any).freshSel(pick, offer);
    return { current: { agent: sel.agent, model: sel.model ?? null, effort: sel.effort ?? null, fast: fastOf(sel.fast), perm: sel.perm ?? null }, menus: offer.menus,
      permDefault: offer.permDefault, picks: this.picks(), offline: machine && !(await this.reachable(machine)) ? machine : null, fresh: true };
  }

  /** The window's model menu (mods/chat openPicker → mods/chat-models) for the agent at addr: what it runs on, each
   *  installed CLI's models, levels, Fast and permission modes, the person's pinned and recent ones; offline: the
   *  machine it runs on when that machine can't be reached now (a restart there waits for it) */
  async menu(addr: string, reader: any) {
    const t: any = this.hub.terminals.get(addr);
    if (!t) throw new Error("That agent isn't here any more.");
    const machine = addr.includes("/") ? addr.split("/")[0] : null;
    const kind = kindOf(t) ?? reader?.kind ?? "claude";
    const [claude, codex, have] = await Promise.all([this.defaults("claude", machine), this.defaults("codex", machine), this.have(machine)]);
    const dflts: any = { claude, codex };
    let meta = reader?.conv?.meta ?? {};
    // a resumed conversation's log names the model it ran on before: until this process writes, its arguments say
    if (t.created_ms && meta.at && meta.at < t.created_ms) meta = { used: meta.used, window: meta.window };
    const c = current(kind, t.foreground?.argv ?? t.argv ?? [], meta, dflts[kind]);
    const row = rowFor(kind, c);
    const menus = Object.fromEntries(["claude", "codex"].filter((k) => k === kind || !have || have.has(k)).map((k) => [k, menuFor(k, dflts[k], k === kind ? row : null)]));
    const next = this.waiting.get(addr)?.pick;
    const now = next ? { agent: next.kind, model: next.model ?? row, effort: next.effort ?? null, fast: fastOf(speedOf(next.speed)), perm: next.perm ?? c.perm ?? null }
      : { agent: kind, model: row, effort: c.effort ?? null, fast: fastOf(c.fast), perm: c.perm ?? null };
    return { current: now, menus,
      permDefault: { claude: claude?.mode ?? "manual", codex: "auto" }, picks: this.picks(), offline: machine && !(await this.reachable(machine)) ? machine : null };
  }

  /** whether another machine answers now (hc machine ls: connected) */
  private async reachable(machine: string) {
    const r = await run([process.env.SKEPR_HC || "hc", "machine", "ls", "--json"]).catch(() => null);
    try { return (JSON.parse(r?.out ?? "{}").machines ?? []).some((m: any) => m.name === machine.split("/")[0] && m.state === "connected"); } catch { return true; }
  }

  /** Each CLI's own settings here (Settings › Agents' model menu: core/settings.js choicesFrom). */
  async ownDefaults() {
    const [claude, codex] = await Promise.all([this.defaults("claude", null), this.defaults("codex", null)]);
    return { claude, codex };
  }

  /** What an unset role runs, in the window's words ("Opus 5.5 · 1M · High"): each CLI's own defaults here. */
  async defaultLines(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const k of ["claude", "codex"]) {
      const d: any = await this.defaults(k, null).catch(() => null);
      if (d) out[k] = line({ agent: k, model: d.model, effort: d.effort ?? d.per?.[String(d.model ?? "").replace(/\[1m\]$/, "")] ?? null, fast: d.fast }).split(" · ").slice(1).join(" · ");
    }
    return out;
  }

  /** What each CLI offers on a machine (null: here), as the restart sheet lists them. */
  async choices(machine: string | null) {
    const [claude, codex] = await Promise.all([this.defaults("claude", machine), this.defaults("codex", machine)]);
    const dflt: any = { claude, codex };
    return ["claude", "codex"].map((k) => {
      const m = menuFor(k, dflt[k], null);
      // its permission modes, and the one a new agent gets unless picked (the CLI's own: Claude Code's settings mode)
      return { kind: k, name: NAMES[k], models: m.models.map((x: any) => ({ id: x.id, label: x.name, efforts: x.efforts, ...(x.defaultEffort ? { defaultEffort: x.defaultEffort } : {}) })),
        speeds: speedsOf(m.models), perms: m.perms ?? [], permDefault: k === "claude" ? dflt.claude?.mode ?? "manual" : "auto" };
    });
  }

  /** What the restart sheet shows for the agent at addr (log: its reader, for the session and what the log says). */
  async info(addr: string, reader: any) {
    const t: any = this.hub.terminals.get(addr);
    if (!t) throw new Error("That agent isn't here any more.");
    const machine = addr.includes("/") ? addr.split("/")[0] : null;
    const kind = kindOf(t) ?? "claude";
    const [claude, codex] = await Promise.all([this.defaults("claude", machine), this.defaults("codex", machine)]);
    const dflt: any = { claude, codex };
    const c = current(kind, t.foreground?.argv ?? t.argv ?? [], reader?.conv?.meta ?? {}, dflt[kind]);
    const clis = ["claude", "codex"].map((k) => {
      const m = menuFor(k, dflt[k], k === kind ? c.model : null);
      return { kind: k, name: NAMES[k], models: m.models.map((x: any) => ({ id: x.id, label: x.name, efforts: x.efforts, ...(x.defaultEffort ? { defaultEffort: x.defaultEffort } : {}) })),
        speeds: speedsOf(m.models) };
    });
    const on = { kind, model: rowFor(kind, c) ?? undefined, effort: c.effort ?? undefined, speed: speedWordOf(c.fast) };
    return { role: t.labels?.["herdr.task"] ? "task" : "coordinator", on, onKnown: true, onWords: line(c), want: on, clis, working: t.status?.state === "working" };
  }

  /** The model menu's pick: in place when only the model, level or Fast changes (the same agent, its conversation
   *  on), once the agent is free; else a restart. Resolves with { live }, { queued } (it goes after this turn) or
   *  { terminal } (the restarted agent's address). */
  async change(addr: string, reader: any, pick: { kind: string; model?: string; effort?: string; speed?: string; perm?: string }) {
    const t: any = this.hub.terminals.get(addr);
    if (!t || t.state !== "live") throw new Error("That agent isn't running.");
    const { from, to } = await this.fromTo(addr, reader, pick);
    this.failed.delete(addr);
    if (!LS.liveOK(from, to)) {
      this.waiting.delete(addr);
      this.mark(addr);
      return { terminal: await this.restart(addr, reader, pick) };
    }
    const state = t.status?.state;
    if (state === "working" || state === "blocked" || this.busy.has(addr)) {
      // the newest pick is the one made; back to what runs: nothing left to do
      if (!Object.keys(LS.liveChanges(from, to)).length && !this.busy.has(addr)) this.waiting.delete(addr);
      else this.waiting.set(addr, { pick, reader });
      this.mark(addr);
      this.timer ??= setInterval(() => this.tick(), 1000);
      return { queued: true };
    }
    await this.inPlace(addr, reader, pick);
    return { live: true };
  }

  /** what runs at addr now and what the pick asks for, in core/live-switch.js's words */
  private async fromTo(addr: string, reader: any, pick: { kind: string; model?: string; effort?: string; speed?: string; perm?: string }) {
    const t: any = this.hub.terminals.get(addr);
    const machine = addr.includes("/") ? addr.split("/")[0] : null;
    const kind = kindOf(t) ?? reader?.kind ?? "claude";
    const dflt = await this.defaults(kind, machine);
    let meta = reader?.conv?.meta ?? {};
    if (t?.created_ms && meta.at && meta.at < t.created_ms) meta = { used: meta.used, window: meta.window };
    const c = current(kind, t?.foreground?.argv ?? t?.argv ?? [], meta, dflt);
    const from = { agent: kind, model: rowFor(kind, c) ?? "", effort: c.effort ?? "", fast: fastOf(c.fast), perm: c.perm ?? "" };
    const to = { agent: pick.kind, model: pick.model ?? "", effort: pick.effort ?? "", fast: speedOf(pick.speed), perm: pick.perm ?? "" };
    return { t, machine, kind, dflt, from, to };
  }

  /** The switch itself, typed into the running agent, then kept for a later resume. */
  private async inPlace(addr: string, reader: any, pick: { kind: string; model?: string; effort?: string; speed?: string; perm?: string }) {
    this.busy.set(addr, pick);
    this.mark(addr);
    try {
      await this.typeSwitch(addr, reader, pick);
    } finally {
      this.busy.delete(addr);
      this.mark(addr);
    }
  }

  private async typeSwitch(addr: string, reader: any, pick: { kind: string; model?: string; effort?: string; speed?: string; perm?: string }) {
    const { machine, kind, dflt, from, to } = await this.fromTo(addr, reader, pick);
    const hc = (args: string[]) => run([process.env.SKEPR_HC || "hc", ...args]);
    // a send returns once a turn starts or ~5 s pass, and a command starts none: its answer on screen is what counts,
    // so each is waited for only as long as a refusal takes (it comes at once), not for the rest
    const io = {
      send: async (text: string) => {
        const p = this.hub.send(addr, text);
        const r = await Promise.race([p, Bun.sleep(800).then(() => null)]);
        if (r && r.code !== 0) throw new Error("It couldn't be reached to switch.");
      },
      keys: async (...keys: string[]) => { await hc(["keys", addr, ...keys]); },
      screen: async () => (await hc(["read", addr, "--lines", "2000"])).out,
      readFile: async (rel: string) => {
        const r = await sh(this.hub, 'cat "$HOME/$1"', ["read", rel], machine);
        if (r.code !== 0) throw new Error("no file");
        return r.stdout;
      },
      writeFile: async (rel: string, text: string) => {
        await sh(this.hub, 'printf %s "$2" > "$HOME/$1"', ["write", rel, text], machine);
      },
      sleep: (ms: number) => Bun.sleep(ms),
    };
    const names = Object.fromEntries(menuFor(kind, dflt, from.model || null).models.map((m: any) => [m.id, m.name]));
    await LS.switchLive(io, kind, from, to, { names });
    this.known.delete(`${machine ?? ""}|${kind}`);
    this.used(pick);
    // kept, never failing the switch that happened: a later resume would only start on the old choice
    await this.keep(addr, reader, pick, kind).catch((e: Error) => this.say(addr, ` · Switched, but a resume may start on the old one: ${e.message}`));
  }

  /** What a later resume, fork or crash recovery starts on: kept on the terminal, and on a task's record of this very
   *  agent (a reviewer's chat never changes the worker's). */
  private async keep(addr: string, reader: any, pick: { kind: string; model?: string; effort?: string; speed?: string }, kind: string) {
    const hc = process.env.SKEPR_HC || "hc";
    let t: any = this.hub.terminals.get(addr);
    const got = await run([hc, "get", addr, "--json"]);
    try { t = { ...t, ...JSON.parse(got.out) }; } catch {}
    const session = sessionOf(kind, reader?.path ?? null);
    const kept = LS.pickLabel(session, { model: pick.model, effort: pick.effort, fast: speedOf(pick.speed) });
    if (session) await run([hc, "label", addr, `${LS.PICK_LABEL}=${kept}`]);
    const task = t.labels?.["herdr.task"];
    if (!task) return;
    const machine = addr.includes("/") ? addr.split("/")[0] : null;
    const r = await run([process.env.SKEPR_HERDR_TASK || "herdr-task", ...(machine ? ["--on", machine] : []), "switch", task,
      "--folder", t.foreground?.cwd ?? t.cwd, "--record", "--terminal", addr.split("/").pop()!, "--pick", kept, "--json"]);
    if (r.code !== 0) throw new Error((r.err || r.out).trim() || "herdr-task switch --record failed");
  }

  /** Restarts it on the picked CLI, model, effort and speed; resolves with the new agent's address. */
  async restart(addr: string, reader: any, pick: { kind: string; model?: string; effort?: string; speed?: string; perm?: string }) {
    const t: any = this.hub.terminals.get(addr);
    if (!t || t.state !== "live") throw new Error("That agent isn't running.");
    const kind = kindOf(t) ?? "claude";
    const old = { agent: kind, argv: t.foreground?.argv ?? t.argv ?? [], session: sessionOf(kind, reader?.path ?? null) };
    const built = argvFor({ agent: pick.kind, model: pick.model, effort: pick.effort, fast: speedOf(pick.speed), perm: pick.perm ?? current(kind, old.argv, {}, {}).perm }, old);
    const pane = t.labels?.["herdr.chat"] ?? "";
    const task = t.labels?.["herdr.task"];
    if (task) {
      const r = await run(["herdr-task", "switch", task, "--folder", t.foreground?.cwd ?? t.cwd, "--argv", JSON.stringify(built.base), "--json"]);
      let out: any = {};
      try { out = JSON.parse(r.out || "{}"); } catch {}
      if (r.code !== 0 || !out.terminal) throw new Error((r.err || r.out).trim() || "herdr-task switch failed");
      if (pane) await run([process.env.SKEPR_HC || "hc", "label", out.terminal, `herdr.chat=${chatLabel(pane)}`, `herdr.chat.origin=${t.labels?.["herdr.chat.origin"] || addr}`]);
      await run(["herdr-app", "do", "terminal.park", "--terminal", out.terminal]);
      this.used(pick);
      return out.terminal as string;
    }
    const script = layoutScript("restart.sh");
    if (!script) throw new Error("This install can't restart an Assistant: update Skepr on that machine.");
    const p = Bun.spawn(["bash", script, addr, JSON.stringify(built.argv)], { stdout: "pipe", stderr: "pipe", stdin: "ignore",
      env: { ...process.env, HERDR_RESTART_CHAT: pane, ...(built.resume ? { HERDR_RESTART_RESUME: "1" } : {}) } });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    const next = out.trim().split("\n").pop();
    if ((await p.exited) !== 0 || !next) throw new Error(err.trim() || "The agent didn't restart.");
    this.used(pick);
    return next;
  }

  /** The banner's "Start a new session here" (core/chat-twin.js): the agent ends and a new one starts in its place on a
   *  conversation of its own, with its flags. Only while another live tab still writes its conversation. */
  async newSession(addr: string, reader: any) {
    let t: any = this.hub.terminals.get(addr);
    if (!t || t.state !== "live" || !reader) throw new Error("That agent isn't running.");
    // asked for now: the live list may lack the program it runs (chats.ts withForeground), and with it the flags
    const got = await run([process.env.SKEPR_HC || "hc", "get", addr, "--json"]);
    try { t = { ...t, ...JSON.parse(got.out) }; } catch {}
    if (got.code !== 0 || !t.foreground?.pid || !t.foreground?.argv?.length) throw new Error("Couldn't check this tab's agent. Try again.");
    if (t.labels?.["herdr.task"]) throw new Error("A task's agent keeps its own session.");
    // looked at again now, before anything ends; a look that failed refuses too
    if (!(await reader.probeTwin([...this.hub.terminals.values()], t.foreground.pid))) throw new Error("Couldn't check this tab's conversation. Try again.");
    if (!reader.twin) throw new Error("This tab has a conversation of its own now.");
    const script = layoutScript("restart.sh");
    if (!script) throw new Error("This install can't restart agents: update Skepr on that machine.");
    const argv = freshSessionArgv("claude", t.foreground.argv);
    const p = Bun.spawn(["bash", script, addr, JSON.stringify(argv)], { stdout: "pipe", stderr: "pipe", stdin: "ignore",
      env: { ...process.env, HERDR_RESTART_CHAT: t.labels?.["herdr.chat"] ?? "", HERDR_RESTART_FRESH: "1" } });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    const next = out.trim().split("\n").pop();
    if ((await p.exited) !== 0 || !next) throw new Error(err.trim() || "The new session didn't start.");
    return next;
  }

  /** restarted on a model: first among the recent ones */
  private used(pick: { kind: string; model?: string }) {
    if (pick.model) try { this.savePicks(withRecent(this.picks(), pickKey(pick.kind, pick.model))); } catch {}
  }
}
