// The Skepr service: one per machine, always on (user systemd / launchd). It does Skepr's background work
// and serves the web app with its live updates, on 127.0.0.1 only; the tailnet reaches it through
// tailscale serve --set-path /skepr (never funnel).
//
//   bun service/main.ts            run it (systemd and launchd run exactly this)
//   SKEPR_PORT=7788            the port on 127.0.0.1
//   SKEPR_WEB=on|off           serve the web app and share it on the tailnet (default on)
// Serve from (service/host.ts): one machine serves the web app and holds the shared data; on the others the service
// reads and writes it there, keeps their settings in step (service/sync.ts) and doesn't share /skepr.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, statSync, rmSync, watchFile } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { randomBytes } from "node:crypto";
import { DATA, SOCK, TOKEN, PORT, HOME, appHome, ensureData, settingsFile, where, MOUNT } from "./paths.ts";
import { holdLock } from "./lock.ts";
import { accessGate, gate, localCaller, wayIn, type Gate, type Pass } from "./auth.ts";
import { AccessTokens, cloudflareLink, cloudflareValues, readRemote, remoteText, writeRemote, REMOTE_FILE } from "./access.ts";
import { Outside, type Came } from "./outside.ts";
import { cloudflaredPeer, refusedWhy, trustedPeer } from "./peer.ts";
import { whoami, share, served, unshare, restoreShare, httpsPort, webLink, webOrigin, deviceOf, forwardedFrom, HTTPS_PORT_FILE, type Me } from "./tailscale.ts";
import { qrFile } from "./qr.ts";
import * as T from "../core/toasts.js";
import { Hub } from "./hub.ts";
import { Store } from "./store.ts";
import { Host } from "./host.ts";
import { Sync } from "./sync.ts";
import { Live } from "./live.ts";
import { Model } from "./model.ts";
import { checkEvery, runPilot } from "./autopilot.ts";
import { checkFlags } from "./flags.ts";
import { switchRows, setWindow, offList, offPlugins, usageOn } from "./window.ts";
import { record, deleteAll, note as noteUsage, followSwitch } from "./usage.ts";
import { Chats } from "./chats.ts";
import { act, asPerson, findMachines, hc as hcRun, herdrTask, renameTab } from "./actions.ts";
import { TabNames } from "./tab-names.ts";
import { repaint } from "./undim.ts";
import { sendTyped, SETTLE } from "../core/send.js";
import { switching } from "./agents.ts";
import { PlanFeed } from "./plan.ts";
import * as GOALS from "../core/tasks.js";
import { AgentWatch } from "./watch.ts";
import { Compat, activity, newsKey, placeKey } from "./compat.ts";
import { keep, served as fileResponse, smaller } from "./media.ts";
import { Asks } from "./asks.ts";
import { Jobs } from "./jobs.ts";
import { terminalBridge } from "./terminal.ts";
import { worktree } from "./worktree.ts";
import * as W from "../core/worktree.js";
import * as SPm from "../core/spaces.js";
import { browserRelay } from "./browser.ts";
import { voiceCall, callToResume, callsOn, endCalls, handOff, pageWhere, type ChatView } from "./voice.ts";
import { hearing, type HearIO, type Hearing } from "./voice-hear.ts";
import { voiceTool, type VoiceIO, type Where } from "./voice-tools.ts";
import { Artifacts } from "./artifacts.ts";
import { TaskLogs } from "./task-logs.ts";
import { Settings, onWritten, PUSH, pushBody } from "./settings.ts";
import { Secrets, SecretsHome } from "./secrets.ts";
import { Agents } from "./agents.ts";
import { Machines } from "./machines.ts";
import { Push, alertsOf, alertsDue, agentAlerts, type Alerted } from "./push.ts";
import { waiting } from "../web/shared/alerts.ts";
import { GlanceFeed, glanceOf, openUrlOk } from "./glance.ts";
import { Releases, releaseCli } from "./release.ts";
import { Shows, showInWindow } from "./show.ts";
import { dictate, liveToken, cachedKey, refused } from "./dictate.ts";
import { readUsage } from "../core/voice.js";
import { sh, exec } from "./model.ts";
import { folders, newSpace, newSpaceInfo } from "./spaces.ts";
import { kindOf } from "../core/chat-reader.js";
import * as SL from "../core/slash.js";
import * as SCORE from "../core/settings.js";
import { CHOICE_KEY, choiceOf } from "../core/agents.js";
const SC = SCORE as any;
const { SCAN, scanned, commandList, MENU } = SL as any;
import * as HCORE from "../core/host.js";
const { serveChoice } = HCORE as any;
import * as NF from "../core/notify.js";
const { withEverywhere, withSpace } = NF as any;

import * as MN from "../core/mentions.js";
const { REACH_FILE, reachable } = MN as any;

// A machine's reach map, as its spaces: kept a minute (its scheduler redraws it every 5)
const reaches = new Map<string, { at: number; got: Promise<{ from: string | null; spaces: any[]; checked: number | null }> }>();
// The spaces the service already knows (the sidebar's list, each with its place's name): a reach map that reads a
// machine's document as empty still lists them (core/mentions.js reachable, SHEP-185).
function knownSpaces() {
  return compat.allSpaces().map((s) => {
    const p = compat.last?.places.find((x) => x.id === s.id);
    return { id: s.id.split("/").pop()!, name: p?.name ?? "", folder: s.folder, machine: s.machine ?? null, ...(p?.emoji ? { emoji: p.emoji } : {}), assistant: !!p?.assistantTab?.live };
  });
}
function reachOf(machine: string | null) {
  const k = machine ?? "", was = reaches.get(k);
  if (was && Date.now() - was.at < 60_000) return was.got;
  const got = exec(hub, ["sh", "-c", REACH_FILE], machine, 20).then((r) => {
    const d = JSON.parse(r.stdout || "null");
    return { from: d?.graph?.core?.name ?? machine, spaces: reachable(d?.graph, knownSpaces()), checked: d?.at ?? null };
  }).catch(() => null).then((r) => r?.checked ? r : {
    // no map there yet (its scheduler hasn't run): its own spaces, which it always reaches
    from: machine, checked: null,
    spaces: compat.allSpaces().filter((s) => (s.machine ?? null) === machine).map((s) => {
      const id = s.id.split("/").pop()!, p = compat.last?.places.find((x) => x.id === s.id);
      return { id, name: p?.name ?? id, route: "", machine: machine ?? me?.host ?? "", target: id, ...(p?.emoji ? { emoji: p.emoji } : {}), assistant: !!p?.assistantTab?.live };
    }),
  });
  reaches.set(k, { at: Date.now(), got });
  return got;
}

// A machine's sessions for the chat's lists: kept half a minute, so typing asks once
const sessionLists = new Map<string, { at: number; got: Promise<any[]> }>();
function sessionsOf(machine: string | null, read: () => Promise<{ code: number; stdout: string }>) {
  const k = machine ?? "", was = sessionLists.get(k);
  if (was && Date.now() - was.at < 30_000) return was.got;
  const got = read().then((r) => { const d = JSON.parse(r.stdout || "[]"); return Array.isArray(d) ? d : []; }).catch(() => []);
  sessionLists.set(k, { at: Date.now(), got });
  return got;
}

const ROOT = join(import.meta.dir, "..");
const WEB = process.env.SKEPR_WEB_DIR || join(ROOT, "web", "dist");
export const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version as string;

ensureData();
const release = await holdLock(SOCK);
if (!release) {
  console.log("Skepr's service is already running.");
  process.exit(0);
}

if (!existsSync(TOKEN)) writeFileSync(TOKEN, randomBytes(24).toString("hex") + "\n", { mode: 0o600 });
const token = readFileSync(TOKEN, "utf8").trim();
// This start's id (GitHub #635): written with the port into service.json once the port is ours, and answered by health
// to this machine's callers only, so the window (lib/local.js), the CLI and a call know it is Skepr's own service
// on that port, never another app holding it, before they send the token or the shared state.
const SERVICE_ID = randomBytes(16).toString("hex");
const SERVICE_FILE = join(DATA, "service.json");

const hub = new Hub();
const host = new Host(hub, VERSION);
await Promise.race([host.start(), Bun.sleep(10_000)]);
const store = new Store(hub, host);
new Sync(hub, host).start();
let me: Me | null = await whoami();
const g: Gate = { owner: me?.login ?? null, dns: me?.dns ?? null, port: PORT, token };
// the 403 reason last logged for a Mac that can't see who connected (peer.ts refusedWhy), said once
let saidPeer = "";
// the tailnet HTTPS port the web app is shared on (tailscale.ts httpsPort: 443 unless this machine set another),
// looked at again with the rest of the tailnet; ownLink: this machine's own link on it
let hp = httpsPort();
g.httpsPort = hp;
// the link this machine serves the web app at: the one way remote access is set to (service/access.ts)
const ownLink = () => {
  const r = readRemote();
  if (r.mode === "cloudflare") return cloudflareLink(r.host!);
  return r.mode === "tailscale" && me ? webLink(me.dns, hp) : null;
};
const live = new Live(hub, store, () => me, VERSION, ownLink);
const compat = new Compat();
const model = new Model(hub, live);
live.chats = new Chats(hub);
// the Plan screen's data (service/plan.ts): read while a page has it open, again when a task list changes
live.plan = new PlanFeed(herdrTask, () => model.planDone(), undefined, () => model.planTodo());
model.onLists = () => live.plan?.changed();
live.compat = compat;
compat.reader = (a) => live.chats?.reader(a) ?? null;
// the chat scrolled to its top: the page before (as the window's loadEarlier)
(compat as any).earlier = (a: string) => live.chats?.earlier(a);
const push = new Push(() => { const l = ownLink(); return l ? new URL(l).origin : "https://herdr.dev"; });
// only the machine that serves the web app sends push alerts (its pages subscribed there): never two of one alert
const pushSend = push.send.bind(push);
push.send = ((a: any) => (host.serving() ? pushSend(a) : Promise.resolve())) as typeof push.send;
live.onVisible = (v) => { push.visible = v; };
// the glance feed for the phone's and watch's own app (SHEP-246): while its native stream is open (and 2 minutes after),
// that device gets no web push, never two notifications of one alert
const glance = new GlanceFeed();
push.quiet = (node) => glance.quiet(node);
live.onPushDevice = (endpoint, device) => push.nodeOf(endpoint, device);
// an agent's herdr-artifact open (service/show.ts): the serving machine's screen the person is on opens the artifact,
// else its window (an agent on another machine; one here opened it in this window itself)
const shows = new Shows();
hub.on((e) => {
  if (e.type !== "reset" && e.type !== "labels" && e.type !== "created") return;
  for (const a of shows.take(hub.terminals.values())) if (host.serving() && !live.show(a.artifact) && a.machine) void showInWindow(a).catch(() => {});
});
// what was already waiting or ready when the service started: no alert for it
let alerted: Alerted | null = null;
// the agents' own alerts ride on the snapshot (the web app's toasts: web/plugins/alerts/toasts.tsx), then push
const chatOfAddress = (a: string) => { for (const [k, v] of ((compat as any).chats ?? new Map()) as Map<string, string>) if (v === a) return k; return null; };
const alertNewAnd = (snap: any) => { try { snap.alerts = agentAlerts(hub.terminals.values(), snap, chatOfAddress, HOME); alertNew(snap); } catch {} return snap; };
// the spaces whose Autopilot wake was under way at the last snapshot: a message just after it is its update
let woke = new Set<string>();
// what waits on you now, as the last alerts said it: the app icon's count and the tags of the alerts that may stay (the
// service worker asks after a notification's button did something: GET /api/waiting)
let waitingNow = { count: 0, tags: [] as string[] };
// an Assistant's last words, for its New message alert
const lastSaid = (key: string) => {
  const a = compat.addrOf(key), items: any[] = (a ? live.chats?.reader(a)?.conv?.items : null) ?? [];
  return items.findLast((x) => x.kind === "agent" && x.text)?.text as string | undefined;
};
function alertNew(snap: any) {
  // their words, as the window's toasts: service/push.ts alertsOf
  const now = alertsOf(snap, woke, lastSaid);
  // the phone's and watch's glance, with these same words (service/glance.ts)
  try { glance.set(glanceOf(snap, now)); } catch (err) { console.error(`glance: ${(err as Error).message}`); }
  woke = new Set((snap.places ?? []).filter((p: any) => p.pilot?.on && (p.pilot.inflight || p.pilot.pending)).map((p: any) => p.id));
  waitingNow = { count: waiting(snap).count, tags: [...new Set([...now.values()].filter((x) => x.waits).map((x) => x.tag))] };
  const { due, next } = alertsDue(alerted, now, snap);
  for (const k of due) void push.send({ ...now.get(k)!, badge: waitingNow.count, open: waitingNow.tags });
  alerted = next;
}
compat.agents = new Agents(hub);
(compat.agents as Agents).onOffer = () => live.refresh();
// usage insights (service/usage.ts) record while the add-on is on
followSwitch(usageOn);
const machines = new Machines(hub, () => model.machineNames());
machines.onChange = () => model.rebuild();
compat.machineStats = (m) => machines.of(m);
machines.windowStats = () => model.value("machines.stats");
// SHEP-128: the ElevenLabs plan under this machine's Plan usage, with the voice key (kept in memory only); none while the
// Dictation and Voice calls are both off or there is no key
machines.voiceUsage = async () => {
  if (offList().includes("voice") && offList().includes("calls")) return null;
  const r: any = await readUsage(() => cachedKey(hub).get());
  if (r?.state === "unknown") refused(r.why);
  return r;
};
machines.start();
const secrets = new Secrets(hub);
compat.secrets = secrets;
(compat as any).terminalsOf = (a: string) => hub.terminals.get(a);
(compat as any).terminalsAll = () => [...hub.terminals.values()];
(compat as any).coreName = () => host.me?.name || null;
let secretNames: { name: string; at: number; space: string | null }[] = [];
let vaultList: Awaited<ReturnType<Secrets["entries"]>> = [];
const refreshSecrets = async () => { [secretNames, vaultList] = await Promise.all([secrets.names(), secrets.entries()]); model.rebuild(); };
void refreshSecrets();
setInterval(() => void refreshSecrets(), 30_000);
// which machine keeps the secrets; there, other machines' requests answered with or without a window
const home = new SecretsHome(hub);
home.on(() => { void refreshSecrets(); });
void home.start();
// Settings › Secrets › Kept on: a move this service started (skepr secrets move-to), until it ends
let secretsMoving: { to: string; at: number; error?: string } | null = null;
async function moveSecrets(machine: string | null) {
  const target = machine ?? home.me?.name ?? "here";
  secretsMoving = { to: target, at: Date.now() };
  model.rebuild();
  const cli = [join(HOME, ".local", "bin", "skepr"), join(ROOT, "bin", "skepr")].find(existsSync) ?? "skepr";
  try {
    const p = Bun.spawn([cli, "secrets", "move-to", machine ?? "here", "--json"], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    let r: any = null;
    try { r = JSON.parse(out.trim().split("\n").pop() ?? ""); } catch {}
    if ((await p.exited) !== 0 || r?.ok === false) throw new Error(r?.error || err.trim().split("\n").pop()?.replace(/^(skepr|shepherdr): /, "") || "The move didn't finish.");
    secretsMoving = null;
  } catch (err) {
    secretsMoving = { to: target, at: Date.now(), error: (err as Error).message };
    setTimeout(() => { if (secretsMoving?.error) { secretsMoving = null; model.rebuild(); } }, 120_000);
  }
  await home.poll();
  await refreshSecrets();
}
// Secrets follow Serve from unless the person picked a machine (core/secrets.js followTo): kept elsewhere (where they
// were before, or Serve from moved), the machine serving the web app moves them to itself the same safe way as Kept on
// (skepr secrets move-to: a backup, a verified copy, rollback), once the machine that keeps them is on; a failed
// try waits ten minutes and says why in Settings › Secrets.
let followTried = 0;
setInterval(() => {
  if (!home.shouldFollow() || (secretsMoving && !secretsMoving.error) || Date.now() - followTried < 10 * 60_000) return;
  followTried = Date.now();
  console.error("secrets: following Serve from: moving them here");
  void moveSecrets(null).catch(() => {});
}, 30_000);
const settings = new Settings();
// A new release is out (service/release.ts): asked at most once a day, its card drawn here and by the window
const releases = new Releases(releaseCli(ROOT), VERSION);
// a space's Assistant started from the web runs the agent Settings › Agents chooses for it, as the window's (#1051)
// unless the person chose in its chat before its first message (the window's model button or the web's model menu:
// core/agents.js CHOICE_KEY, SHEP-263)
compat.assistantPick = (space) => choiceOf(model.value(CHOICE_KEY), space) ?? settings.role(space, "coordinator");
// Settings › Agents' model menu and buttons (core/settings.js choicesFrom), from each CLI's own settings here, read
// again every ten minutes; a CLI herdr-task's check finds missing here isn't offered
const readDefaults = async () => {
  try {
    let check: any = {};
    try { check = JSON.parse(readFileSync(where()["cli-check"], "utf8"))?.machines?.[""] ?? {}; } catch {}
    settings.choices = SC.choicesFrom(await compat.agents!.ownDefaults(), { claude: check.claude !== "missing", codex: check.codex !== "missing" });
    model.rebuild();
  } catch {}
};
// Settings › Phone & web: what the service last said of the web app (tailnet() below), its QR code as a picture
let webNow: { on: boolean; link: string | null; why: string | null; qr: string | null; serve?: any; remote?: any } | null = null;
// Settings › Secrets, as the window's: each kept secret with where it is, and each agent's waiting ask with its name and
// its narrowest scope (its space, else its machine), which Give it fills in
function secretsPage(spaces: any[]) {
  const spaceName = (id: string) => spaces.find((s) => s.id === id)?.name ?? id;
  const vault = vaultList.map((e) => ({ ...e, where: SC.secretWhere(e.scope, e.machine, e.space ? spaceName(e.space) : "") }));
  const asks = secrets.asks().map((a: any) => {
    const t: any = hub.terminals.get(a.address);
    const machine = String(a.address).includes("/") ? String(a.address).split("/")[0] : null;
    const l = t?.labels ?? {};
    const sp = l["herdr.space"] || l["herdr.task.space"] || l["herdr.coordinator.space"];
    const space = sp ? (machine && !String(sp).includes("/") ? `${machine}/${sp}` : sp) : null;
    // who asks, as the window's Settings says it (lib/ui.js toastWho): never the address
    const ref = l["herdr.task"] ? (/^([a-z][a-z0-9]*-\d+)/.exec(t?.name ?? "")?.[1] ?? "").toUpperCase() : "";
    const who = t?.name || (ref ? T.taskWho(ref, machine) : l["herdr.role"] === "coordinator" ? T.assistantWho(space ? spaces.find((s) => s.id === space)?.name : null) : t?.program?.name ?? "Agent");
    return { address: a.address, name: a.name, why: a.why ?? "", who, scope: space ?? `m:${machine ?? ""}` };
  });
  const kept = { ...home.view(), moving: secretsMoving && !secretsMoving.error ? secretsMoving.to : null, error: secretsMoving?.error ?? null };
  return { vault, asks, kept };
}
// Base branch's empty box: the branch a space's folder has checked out, on its machine
settings.fetchBranch = async (s) => {
  const sp = model.spaceById(s.id);
  const r = await exec(hub, ["git", "-C", sp?.folder || "~", "symbolic-ref", "--short", "HEAD"], sp?.machine ?? null).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
};
setTimeout(() => void readDefaults(), 3000);
setInterval(() => void readDefaults(), 10 * 60_000);
// a change made on the web goes to the other machines' herdr-task as the window's does (one push at a time)
let pushing: Promise<unknown> = Promise.resolve();
onWritten((file) => { pushing = pushing.then(() => Promise.all(model.machineNames().map((m) => exec(hub, ["sh", "-c", PUSH, "sh", pushBody(file, m)], m).catch(() => null)))); });
// start() calls the listeners at once, while what is declared further down isn't there yet (SF-118): only the model
// here; the web app's own listener is added beside tailnet()
// Later, pressed in the window (bin/skepr writes the file), reaches the other machines as a web change does
let updatesWere: string | null = null;
const updatesKept = () => { try { return JSON.stringify(JSON.parse(readFileSync(settingsFile(), "utf8"))?.everywhere?.updates ?? null); } catch { return updatesWere; } };
settings.on(() => {
  const now = updatesKept();
  if (updatesWere !== null && now !== updatesWere && host.serving()) {
    try { const file = JSON.parse(readFileSync(settingsFile(), "utf8")); for (const m of model.machineNames()) void exec(hub, ["sh", "-c", PUSH, "sh", pushBody(file, m)], m).catch(() => null); } catch {}
  }
  updatesWere = now;
  model.rebuild();
});
settings.start();
releases.start(() => model.rebuild());
const artifacts = new Artifacts();
compat.artifacts = artifacts;
// other machines' artifacts, read there through herdr-core
artifacts.hub = hub;
artifacts.machines = () => model.machineNames();
artifacts.on(() => model.rebuild());
// a task's chat logs, for its older artifacts that name no task (its Artifacts tab)
const taskLogs = new TaskLogs();
taskLogs.onChange = () => model.rebuild();
compat.taskLogs = taskLogs;
artifacts.start();
const asks = new Asks();
compat.asks = asks;
asks.on(() => { model.rebuild(); live.chats?.refreshAll(); });
asks.start();
// another machine's agents a page shows (the web served from a machine other than theirs): their asks too
asks.remote(hub, () => live.watched());
// start screens and lost sessions of the agents whose chats pages have open, and of an open Assistant chat's workers
// (service/watch.ts, as the window's chat watches them)
const watch = new AgentWatch(hub, hcRun, {
  watched: () => {
    const out: { addr: string; ref?: string | null }[] = [];
    for (const a of live.chats?.addresses() ?? []) {
      out.push({ addr: a });
      out.push(...(compat as any).workersOf(a).map((w: any) => ({ addr: w.addr, ref: w.ref })));
    }
    return out;
  },
  windowCards: () => model.value("chat.screens") ?? {},
  windowLost: () => model.value("chat.lost") ?? {},
  changed: () => live.chats?.refreshAll(),
});
(compat as any).watch = watch;
watch.start();
const jobs = new Jobs(hub, host);
jobs.watched = () => live.watched();
jobs.start();
// tab names and session names in step (service/tab-names.ts)
const TAB_NAMES = join(DATA, "tab-names.json");
const readText = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
const readJson = (path: string) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const tabIO = { hc: asPerson(hub), sleep: (ms: number) => Bun.sleep(ms) };
new TabNames({
  spaces: () => (hub.up ? model.localSpaces() : null),
  terminal: (a) => hub.terminals.get(a),
  terminals: () => hub.terminals.values(),
  slots: () => model.value("coordinator.slots") ?? {},
  session: (pid) => readJson(join(process.env.CLAUDE_CONFIG_DIR || join(HOME, ".claude"), "sessions", `${pid}.json`)),
  projects: () => readText(join(dirname(appHome()), "herdr-projects", "projects.json")),
  switching: (a) => switching.has(a),
  seen: () => model.value("chat.seen") ?? {},
  screen: async (a) => { const r = await hcRun(["read", a, "--lines", "0"]).catch(() => null); return r && r.code === 0 ? r.stdout : null; },
  repaint: (a) => repaint(a),
  // as the person's words go in (no <hc from> tag); never lifting a line from the prompt, never answering a dialog
  send: (a, text, free) => (sendTyped as any)(tabIO, a, "claude", text, SETTLE, false, false, free),
  renameTab: (id, name) => renameTab(hub, id, name),
  markRead: (a, turn) => hcRun(["label", a, `herdr.chat.read=${turn}`]),
  load: () => readJson(TAB_NAMES),
  save: (state) => { writeFileSync(`${TAB_NAMES}.new`, JSON.stringify(state)); renameSync(`${TAB_NAMES}.new`, TAB_NAMES); },
  now: () => Date.now(),
}).start();
model.doc = () => store.doc.value;
compat.shared = { value: (k) => model.value(k), set: (k, v) => store.set(k, v) };
store.on(() => model.rebuild());
void store.load().catch(() => {});
// The Projects add-on's file, for Tasks' project lines and scope menu (SF-39), as the window reads it; "" with the add-on off.
const projectsText = () => {
  if (offList().includes("projects")) return "";
  try { return readFileSync(join(dirname(appHome()), "herdr-projects", "projects.json"), "utf8"); } catch { return ""; }
};
// The planner's goals in the Tasks panel (SF-62): read once a task has a goal
// With them go the finished tasks of each goal, which the snapshot keeps only a week of: a goal's numbers count them all.
const keptGoals = (rows: { goal?: string | null; archived?: boolean }[]) => {
  const on = (GOALS as any).goalsShow(rows);
  live.plan?.keepGoals(on, () => model.rebuild());
  return on ? { view: live.plan?.kept?.view ?? null, via: live.plan?.kept?.via ?? null, done: model.planDone().filter((d: any) => d.goal) } : null;
};
const snapshotOf = (b: Parameters<NonNullable<typeof model.onBuild>>[0]) => live.setSnapshot(alertNewAnd(compat.snapshot({
  host: me?.host ?? "this machine", user: me?.name ?? "You", spaces: b.spaces, sections: b.sections, rows: b.rows, artifacts: artifacts.list, automations: b.automations, projects: projectsText(), listWarnings: b.listWarnings, gone: b.gone,
  planGoals: keptGoals(b.rows),
  settings: [...settings.sections(webNow ?? ownLink(), b.spaces.map((s: any) => ({ id: s.id, name: s.name, machine: s.machine ?? null })), b.machines, me?.host ?? "this machine",
    // Settings › Autopilot (Everywhere's and each space's own), while its add-on is on
    offList().includes("autopilot") ? null : { everywhere: model.pilotEverywhere, trigger: (id) => model.pilotKnown(id)?.trigger }),
    // Secrets, as the window's page (Everywhere's and each space's own): every kept secret and where, and the agents
    // waiting on one
    ...[{ id: "all" }, ...b.spaces].map((s: any) => ({ name: "Secrets", level: s.id, rows: [], ...secretsPage(b.spaces),
      secrets: secretNames.filter((x) => (s.id === "all" ? !x.space : x.space === s.id)) })),
    ((s) => ({ ...s, rows: [...s.rows, ...releases.rows()] }))(switchRows((k) => model.value(k)))], off: offList(), offPlugins: offPlugins(),
  release: releases.info(b.known.length > 0),
  // every machine the window's sidebar lists: one not connected reads "Offline" (or "Connecting…") under its header
  // in the order the person dragged them into (SHEP-153): this computer first until then
  machines: (SPm.byMachineOrder as any)([{ name: me?.host ?? "this machine", here: true, state: "connected" }, ...b.known.map((m) => ({ name: m.name, here: false, state: m.state }))],
    (SPm.machineOrderOf as any)(model.value("spaces-chat")), (m: { name: string; here: boolean }) => (m.here ? null : m.name)),
})));
// a task that moved on (accepted, done) changes its news lines in its Assistant's chat, whose conversation may not move:
// open chats are told again (compat.chat reads the rows the snapshot just took)
let newsWas: string | null = null;
model.onBuild = (b) => {
  snapshotOf(b);
  const now = newsKey(b.rows);
  if (newsWas !== null && now !== newsWas) live.chats?.refreshAll();
  newsWas = now;
};
model.start();

// The Web add-on (Skepr settings > Phone & web, Everywhere's "off" in ~/.config/skepr/settings.json): off, the web
// app stops and /skepr is no longer shared; the service keeps its background work.
const APP_DATA = join(process.env.HERDR_APP_HOME || join(HOME, ".config", "herdr-app"), "data", "skepr");
/** where files from a page's message box are kept (the window keeps pasted ones there too) */
const ATTACH = join(process.env.HERDR_APP_HOME || join(HOME, ".config", "herdr-app"), "data", "chat-attach");
function webOn() {
  if (process.env.SKEPR_WEB === "off") return false;
  try { return !(JSON.parse(readFileSync(settingsFile(), "utf8"))?.everywhere?.off ?? []).includes("web"); } catch { return true; }
}

// Tailscale can come up after the service: look again now and then, and keep /skepr shared while web is on. What
// the window's Skepr settings > Phone & web shows goes into ~/.local/state/skepr/service/web.json (the link, its QR code).
let wasOn: boolean | null = null, wasServing = true;
// Serve from: a move this service started (skepr web serve-from), until it ends; what went wrong, for a while
let moving: { to: string; at: number; error?: string } | null = null;
// one look at a time: a share started before remote access changed never lands after the unshare
let looking: Promise<void> = Promise.resolve();
const tailnet = () => (looking = looking.then(look, look));
async function look() {
  me = await whoami();
  g.owner = me?.login ?? null;
  g.dns = me?.dns ?? null;
  g.httpsPort = hp = httpsPort();
  const on = webOn(), serving = host.serving();
  const own = ownLink();
  host.link = own;
  // another machine serves it: its link (the window's Settings › Phone & web shows it and its QR code); this one isn't shared
  const link = serving ? own : host.hostLink();
  const remote = readRemote(), tailscale = remote.mode === "tailscale";
  let why: string | null = !serving ? null : remote.mode === "off" ? remote.problem ?? SC.REMOTE.offWhy : tailscale && !me ? "Tailscale isn't running here" : null;
  // what tailscale serve said when sharing failed (doctor counts it as broken, not a note)
  let shareWhy: string | null = null;
  if (me && on && serving && tailscale) {
    const s = await served(me.dns);
    if (s.funnel) { why = "Funnel is on for this machine: the web app stays off until it's off"; g.owner = null; }
    else why = shareWhy = await share(me.dns, PORT, hp);
  } else if (me && (!on || !serving || !tailscale) && (wasOn !== false || (wasServing && !serving))) {
    await unshare(me.dns, PORT);
    // moved away: what the move here set aside is shared again (skepr web serve-from --take-link)
    if (!serving) await restoreShare(join(DATA, "replaced-share.json"));
  }
  if (!serving && !link) why = host.reachable() ? "The machine serving the web app hasn't said its link yet." : "The machine serving the web app can't be reached now.";
  wasOn = on && serving && tailscale;
  wasServing = serving;
  let qr: string | null = null;
  try { if (link && on && !why) qr = qrFile(existsSync(join(APP_DATA, "..")) ? APP_DATA : DATA, link); } catch {}
  const serve = serveNow();
  writeFileSync(join(DATA, "web.json"), JSON.stringify({ on, link, qr, why, share_error: shareWhy, https_port: hp, remote, serve, at: Date.now() }) + "\n");
  let picture: string | null = null;
  try { if (qr) picture = `data:image/svg+xml;base64,${Buffer.from(readFileSync(qr)).toString("base64")}`; } catch {}
  const was = JSON.stringify(webNow);
  webNow = { on, link, why, qr: picture, serve, remote };
  if (JSON.stringify(webNow) !== was) model.rebuild();
  if (why) console.error(why);
}

/** Settings › Phone & web's Served from: every machine with its words, which one serves, and a move under way. */
function serveNow() {
  const rows = host.choices().map((m) => ({ name: m.name, here: !!m.here, state: m.state, os: m.os, serves: m.serves, label: serveChoice(m) }));
  const by = rows.find((r) => r.serves);
  return { rows, host: by ? (by.here ? null : by.name) : null, reachable: host.reachable(), moving: moving && !moving.error ? moving.to : null, error: moving?.error ?? null };
}

/** Moves the web app to a machine (null: this one): the installer does it (bin/skepr web serve-from). */
async function serveFrom(machine: string | null) {
  if (moving && !moving.error) throw new Error(`Already moving it to ${moving.to}.`);
  const target = machine ?? host.me?.name ?? "here";
  moving = { to: target, at: Date.now() };
  void tailnet();
  const cli = [join(HOME, ".local", "bin", "skepr"), join(ROOT, "bin", "skepr")].find(existsSync) ?? "skepr";
  try {
    const p = Bun.spawn([cli, "web", "serve-from", machine ?? "here", "--json"], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    if ((await p.exited) !== 0) throw new Error(err.trim().split("\n").pop()?.replace(/^(skepr|shepherdr): /, "") || "The move didn't finish.");
    moving = null;
    void out;
  } catch (err) {
    moving = { to: target, at: Date.now(), error: (err as Error).message };
    setTimeout(() => { if (moving?.error) { moving = null; void tailnet(); } }, 60_000);
  }
  await host.poll();
  await tailnet();
}
host.on(() => { void tailnet(); model.rebuild(); });
// a change of settings may turn the web app on or off
settings.on(() => { void tailnet(); });
// skepr web https-port changed the port: move the share and the links within seconds, not at the next minute
watchFile(HTTPS_PORT_FILE, { interval: 2000 }, () => { if (httpsPort() !== hp) void tailnet(); });
await tailnet();
setInterval(tailnet, 60_000);

// ---- remote access through Cloudflare ------------------------------------------------------------------------------
const tokens = new AccessTokens();
/** what another device holds open: closed at once when the way it came in closes (or its sign-in ends) */
const outside = new Outside(remoteText);
const cfSockets = new Set<any>();
watchFile(REMOTE_FILE, { interval: 1000 }, () => { outside.sweep(); void tailnet(); });
// Cloudflare cuts a quiet WebSocket (about 100 s)
setInterval(() => { if (!webOn()) return outside.close("cloudflare"); for (const ws of cfSockets) ws.ping(); }, 30_000);

/** One gate decision, said once: who (from a token whose signature held), what kind of path, and why. No bodies. */
function sayAccess(pass: Pass, path: string) {
  const kind = path === "/api/ws" ? "ws" : path === "/api/terminal" ? "terminal" : path.startsWith("/api/") ? path.split("/")[2] === "voice" || path === "/api/browser" ? path.split("/")[2] : "api" : "page";
  console.log(`access: ${pass.who ?? "-"} ${kind} ${pass.ok ? "ok" : pass.why}`);
}

/** Settings › Phone & web's Remote access (core/settings.js REMOTE): kept in remote-access.json, then acted on. */
function setRemote(body: any, via: string): Response {
  const mode = body?.mode;
  const no = (error: string) => json({ ok: false, error });
  if (!["tailscale", "cloudflare", "off"].includes(mode)) return no("Pick Tailscale, Cloudflare or Off.");
  // signed in through Cloudflare, only off: who gets in is never changed from there
  if (via === "cloudflare" && mode !== "off") return no(SC.REMOTE.notFromHere);
  const had = readRemote();
  let next: any = { mode, host: had.host, team: had.team, aud: had.aud, email: had.email };
  if (mode === "cloudflare") {
    const values = cloudflareValues(body);
    if ("error" in values) return no(values.error);
    if (String(body.confirm ?? "").trim() !== SC.REMOTE.confirm) return no(SC.REMOTE.needsConfirm);
    next = { mode, ...values };
  }
  writeRemote(next);
  // the answer goes out before the way it came in is taken down
  setTimeout(() => { outside.sweep(); void tailnet(); }, 500);
  return json({ ok: true });
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

function file(path: string): Response {
  const rel = normalize(path).replace(/^(\.\.[/\\])+/, "").replace(/^\/+/, "");
  let p = join(WEB, rel);
  if (!p.startsWith(WEB) || !existsSync(p) || rel === "") p = join(WEB, "index.html");
  if (!existsSync(p)) return new Response("The web app isn't built: run bun run build.", { status: 503 });
  const immutable = rel.startsWith("assets/");
  return new Response(Bun.file(p), { headers: {
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  } });
}

// what a voice call reads of a chat
function chatView(addr: string): ChatView {
  const items = () => (compat.reader?.(addr)?.conv?.items ?? []) as any[];
  return {
    lastReply: () => { const x = [...items()].reverse().find((i) => i.kind === "agent" && i.text); return x ? { id: x.id, text: x.text, at: typeof x.at === "number" ? x.at : undefined } : null; },
    status: () => (hub.terminals.get(addr) as any)?.status?.state ?? null,
    asking: () => asks.of(addr)[0]?.words?.title ?? null,
  };
}

/** Keeps a chat read (service/chats.ts) while something needs it: a voice call, or a tool reading another chat. The
 *  first read has come once ready resolves; stop() lets it go (dropped a minute after, as a page's). */
function follow(addr: string) {
  let first: () => void = () => {};
  const ready = new Promise<void>((r) => { first = r; });
  const page = () => first();
  live.chats?.watch(addr, page);
  return { ready, stop: () => live.chats?.unwatch(addr, page) };
}

const CALLS_OFF = "voice calls are off";

/** What a voice call hears (voice-hear.ts): any chat by its key, kept read while it follows it. */
const hearIO: HearIO = {
  snap: () => compat.last,
  view: (key) => { const addr = compat.addrOf(key); return addr && !addr.startsWith("log:") ? chatView(addr) : null; },
  follow: (key) => { const addr = compat.addrOf(key); return addr ? follow(addr) : { stop: () => {} }; },
};

/** The window's calls' hearing (POST /api/voice/hear, mods/chat/voice.ts), by the call's id: let go once a call stops
 *  asking for half a minute. */
const windowCalls = new Map<string, { hear: Hearing; at: number }>();
setInterval(() => { for (const [id, c] of windowCalls) if (Date.now() - c.at > 30_000) { c.hear.stop(); windowCalls.delete(id); } }, 10_000);
const windowCall = (id: unknown) => {
  if (typeof id !== "string" || !/^[\w.-]{1,120}$/.test(id)) return null;
  let c = windowCalls.get(id);
  if (!c) windowCalls.set(id, (c = { hear: hearing(hearIO), at: Date.now() }));
  c.at = Date.now();
  return c.hear;
};

/** What a voice call's tools reach (service/voice-tools.ts): what the web app shows and does. */
const voiceIO: VoiceIO = {
  snap: () => compat.last,
  async chat(key) {
    const addr = compat.addrOf(key);
    if (!addr) return null;
    const f = follow(addr);
    try {
      await Promise.race([f.ready, Bun.sleep(8000)]);
      const r = compat.reader?.(addr);
      if (!r) return null;
      const t: any = hub.terminals.get(addr);
      const items = () => ((r.conv?.items ?? []) as any[])
        .filter((i) => (i.kind === "user" || i.kind === "agent" || i.kind === "ask") && typeof i.text === "string" && i.text.trim())
        .map((i) => ({ who: (i.kind === "user" ? (i.from ? "news" : "you") : "agent") as "you" | "agent" | "news", text: String(i.text), at: typeof i.at === "number" ? i.at : undefined }));
      const out = { status: t?.status?.state ?? null, doing: r.conv?.doing ?? t?.status?.message ?? null, items: items(),
        earlier: async () => { const more = await r.earlier().catch(() => false); if (more) out.items = items(); return !!more; } };
      return out;
    } finally { f.stop(); }
  },
  async send(key, text) { noteUsage("send", { from: "voice" }); await act(hub, { type: "send", chat: key, text, human: true }, compat); },
  async action(body) {
    noteUsage("act", { from: "voice", type: body?.type });
    const r = await doAction(body);
    const text = await r.text();
    if (!r.ok) throw new Error(text.trim() || "That didn't go through.");
    try { return JSON.parse(text); } catch { return { ok: true }; }
  },
  addrOf: (key) => compat.addrOf(key),
  taskWhere: (id) => { const t = compat.taskOf(id); return t ? { ref: t.ref, folder: t.folder, machine: t.machine } : null; },
  // SHEP-110: the web app's other reads (voice-data.ts SOURCES), each as the panel that shows it reads it
  async read(source, a) {
    const action = async (body: Record<string, unknown>) => {
      const r = await doAction(body), text = await r.text();
      if (!r.ok) throw new Error(text.trim() || "It couldn't be read.");
      const out = JSON.parse(text);
      if (out?.ok === false && out.error) throw new Error(String(out.error));
      return out;
    };
    // a task's folder (its worktree), else a space's: what its Files, Changes and Pull request tabs read
    const tree = () => {
      const t = a.task ? compat.taskOf(a.task) : null;
      if (t) return t.where;
      const sp = a.place ? compat.spaceOf(a.place) : null;
      if (sp) return { folder: sp.folder, machine: sp.machine };
      throw new Error("Which task or space?");
    };
    const path = String(a.path ?? "").replace(/^\/+/, "");
    if (/(^|\/)(\.env[^/]*|\.netrc|\.npmrc|\.pypirc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx)|credentials[^/]*|secrets?[^/]*)$/i.test(path)) throw new Error("That file may hold secrets: I don't read it out.");
    if (/(^|\/)usage(\.1)?\.jsonl$/i.test(path)) throw new Error("The usage log isn't read on a call: it never leaves your machines.");
    switch (source) {
      case "brief": return action({ type: "brief", task: a.task });
      case "evidence": return action({ type: "evidence", task: a.task });
      case "waits": return action({ type: "waits", task: a.task });
      case "changes": return worktree(hub, tree(), "diff");
      case "patch": return worktree(hub, tree(), "patch", path);
      case "pr": return worktree(hub, tree(), "pr");
      case "files": return worktree(hub, tree(), "dir", path || undefined);
      case "file": if (!path) throw new Error("Which file? Put its path after file/."); return worktree(hub, tree(), "file", path);
      case "artifact": return artifacts.recipe(String(a.artifact), Number(a.v) || 1, a.machine ?? null);
      case "activity": {
        const addr = a.chat ? compat.addrOf(a.chat) : null;
        if (!addr) throw new Error("That chat isn't running.");
        const f = follow(addr);
        try {
          await Promise.race([f.ready, Bun.sleep(8000)]);
          const r: any = compat.reader?.(addr);
          const turns = ((r?.conv?.items ?? []) as any[]).filter((i) => i.kind === "tools" && i.steps?.some((s: any) => s.kind !== "thought")).slice(-3);
          return Promise.all(turns.map((x) => activity(r, x.id)));
        } finally { f.stop(); }
      }
      case "model": return action({ type: "restart-info", chat: a.chat });
      case "models": return action({ type: "role-info" });
      case "template": return action({ type: "template", role: a.role });
      case "agents": return action({ type: "tab-agents", place: a.place });
      case "worktree": return action({ type: "worktree", place: a.place, op: "info" });
      case "hosts": return action({ type: "machine-hosts" });
      case "folders": {
        const machine = a.machine ?? null;
        const home = (await exec(hub, ["sh", "-c", 'printf %s "$HOME"'], machine).catch(() => ({ stdout: "" }))).stdout;
        return folders(hub, machine, path || "~", home);
      }
      case "me": return { machine: me?.host ?? null, link: ownLink(), version: VERSION, off: offPlugins() };
    }
    throw new Error(`No such data: ${source}.`);
  },
};


/** One of the web app's actions (an Action, POST /api/action), as the page sends it: a voice call's acts go here too. */
async function doAction(body: any): Promise<Response> {
  if (body?.type === "secret" && typeof body.name === "string" && typeof body.level === "string") {
    // a value goes straight to the vault (herdr-secret set, from stdin); the agent hears its name only
    try {
      const card = body.card && typeof body.card.chat === "string" ? { address: compat.addrOf(body.card.chat) ?? "" } : undefined;
      if (card && !card.address) throw new Error("That agent isn't here any more.");
      await secrets.keep(body.level, body.name, typeof body.value === "string" ? body.value : null, card);
      await refreshSecrets();
      return json({ ok: true });
    } catch (err) { return new Response((err as Error).message, { status: 400 }); }
  }
  if (body?.type === "setting" && body.key === "notify") {
    // a space's Notify (from its menu or Settings), or Everywhere's, in 3.0's shared "notify"
    const v = typeof body.value === "string" ? body.value : null, n = model.value("notify") ?? {};
    const next = !body.place || body.place === "all" ? withEverywhere(n, v) : withSpace(n, String(body.place), v);
    await store.set("notify", next);
    return json({ ok: true });
  }
  if (body?.type === "setting" && typeof body.key === "string" && body.key.startsWith("notify.machine@")) {
    // Reset of what a machine set before machine scope went (the window's Notify rows under Everywhere's)
    await store.set("notify", (NF as any).withMachine(model.value("notify") ?? {}, body.key.slice("notify.machine@".length), null));
    return json({ ok: true });
  }
  if (body?.type === "autopilot-run" && typeof body.place === "string") {
    try { await runPilot(body.place); await model.readPilot(body.place); return json({ ok: true }); }
    catch (err) { return json({ ok: false, error: (err as Error).message }); }
  }
  if (body?.type === "setting" && body.key === "web.serve") {
    // Settings › Phone & web's Served from, confirmed: the machine by its line in the picker
    const row = serveNow().rows.find((r) => r.label === body.value);
    if (!row) return json({ ok: false, error: "That machine isn't linked." });
    if (row.serves) return json({ ok: true });
    if (moving && !moving.error) return json({ ok: false, error: `Already moving it to ${moving.to}.` });
    void serveFrom(row.here ? null : row.name).catch(() => {});
    return json({ ok: true });
  }
  // Usage log (service/usage.ts): the web app's events, and Settings > General's Delete (every machine's log)
  if (body?.type === "usage") return json({ ok: true, on: record(Array.isArray(body.events) ? body.events : []) });
  if (body?.type === "setting" && body.key === "insights.delete") {
    const missed = await deleteAll(model.machineNames(), async (args) => (await hcRun(args)).code === 0);
    // the window's open view counts from now (lib/usage.js; the bridge brings it there)
    await store.set("usage.deletedAt", Date.now());
    return json(missed.length ? { ok: false, error: SC.INSIGHTS.missed(missed.join(", ")) } : { ok: true });
  }
  if (body?.type === "setting" && body.key === "agents.reactions" && (!body.place || body.place === "all")) {
    // Emoji reactions, one switch for every space over two values: yours (the add-on) and the agents'
    try {
      const v = typeof body.value === "string" ? body.value : null;
      await setWindow("addon.reactions", v, (k, x) => store.set(k, x));
      settings.set("agents.reactions", v);
      return json({ ok: true });
    } catch (err) { return json({ ok: false, error: (err as Error).message }); }
  }
  if (body?.type === "release" || (body?.type === "setting" && body.key === "updates.update")) {
    // the card's buttons, and Settings' Update: each one `skepr release` (one update at a time is its business)
    const what = body.type === "setting" ? "update" : body.what;
    if (what === "later") {
      if (typeof body.version !== "string" || !/^\d+\.\d+\.\d+$/.test(body.version)) return json({ ok: false, error: "No such version." });
      try { settings.set("updates.later", body.version); } catch (err) { return json({ ok: false, error: (err as Error).message }); }
    } else if (what === "update" || what === "close") {
      const error = await releases.run([what]);
      if (error) return json({ ok: false, error });
    } else return json({ ok: false, error: "No such button." });
    model.rebuild();
    return json({ ok: true });
  }
  if (body?.type === "setting" && typeof body.key === "string" && /^(window|addon|projects)\./.test(body.key)) {
    try { await setWindow(body.key, typeof body.value === "string" ? body.value : null, (k, v) => store.set(k, v)); return json({ ok: true }); }
    catch (err) { return json({ ok: false, error: (err as Error).message }); }
  }
  if (body?.type === "setting" && typeof body.key === "string") {
    try {
      // a space's own: its name, machine and repo folder go with it (herdr-task finds a space's settings by folder)
      const level = typeof body.place === "string" ? body.place : "all";
      const sp = level !== "all" && !level.startsWith("m:") ? model.spaceById(level) : null;
      const folder = sp ? (await exec(hub, ["git", "-C", sp.folder || "~", "rev-parse", "--show-toplevel"], sp.machine ?? null).catch(() => null))?.stdout.trim() || sp.folder : null;
      let value = typeof body.value === "string" ? body.value : null;
      // Autopilot's schedule: herdr-task knows its words first (Custom…), as the window's
      if (body.key === "autopilot.every" && value !== null) value = await checkEvery(value);
      // Home Assistant's Make home space (and turning it on), as the window's: herdr-task's home round makes one
      const home = /^machine\.(makehome|home)@([\w.-]+)$/.exec(body.key);
      if (home && (home[1] === "makehome" || value === "on")) await store.set("home.makereq", { machine: home[2] === "local" ? null : home[2], at: Date.now() });
      if (home?.[1] === "makehome") return json({ ok: true });
      // Extra flags (#1222): herdr-task checks them and says how it keeps them (a list); "none": none, empty: the level above's
      const fl = /^tasks\.(claude|codex)_flags$/.exec(body.key);
      if (fl && value !== null) value = /^\s*none\s*$/i.test(value) ? "[]" : value.trim() ? JSON.stringify(await checkFlags(fl[1], value)) : null;
      // Base branch: checked before it's saved, here or on origin as git last fetched it (the window's words)
      if (body.key === "tasks.base" && value?.trim()) {
        const want = value.trim();
        const there = SC.branchShape(want) && sp && (await Promise.all([`refs/heads/${want}`, `refs/remotes/origin/${want}`].map((ref) =>
          exec(hub, ["git", "-C", folder || sp.folder || "~", "show-ref", "--verify", "--quiet", ref], sp.machine ?? null).catch(() => null)))).some((r) => r?.code === 0);
        if (!there) return json({ ok: false, error: SC.BASE.missing(want) });
      }
      settings.set(body.key, value, level, sp ? { id: sp.id, name: sp.name, machine: sp.machine ?? null, folder } : null);
      if (body.key.startsWith("autopilot.")) { await model.readAutopilot(true); model.rebuild(); }
      return json({ ok: true });
    } catch (err) { return json({ ok: false, error: (err as Error).message }); }
  }
  if (body?.type === "template" && typeof body.role === "string") {
    try { return json({ ok: true, text: settings.template(body.role, typeof body.text === "string" ? body.text : undefined) }); }
    catch (err) { return json({ ok: false, error: (err as Error).message }); }
  }
  if (body?.type === "limits-check") { await machines.checkNow(); return json({ ok: true }); }
  if (body?.type === "secrets-move") {
    // Settings › Secrets › Kept on: the vault moves (skepr secrets move-to); the page sees it as it goes
    const m = HCORE.pickedMachine(body.machine, home.me?.name);
    if (m !== null && !home.machines.has(m)) return json({ ok: false, error: "That machine isn't linked." });
    if (secretsMoving && !secretsMoving.error) return json({ ok: false, error: `Already moving them to ${secretsMoving.to}.` });
    void moveSecrets(m).catch(() => {});
    return json({ ok: true });
  }
  if (body?.type === "serve-from") {
    // Settings › Phone & web's Served from: the move runs on (the page sees it in Settings › Phone & web as it goes)
    const m = HCORE.pickedMachine(body.machine, host.me?.name);
    if (m !== null && !host.machines.has(m)) return json({ ok: false, error: "That machine isn't linked." });
    if (moving && !moving.error) return json({ ok: false, error: `Already moving it to ${moving.to}.` });
    void serveFrom(m).catch(() => {});
    return json({ ok: true });
  }
  if (body?.type === "role-info") {
    // Settings › Agents' model menu (the window's, settings mode): every installed CLI's models, levels, Fast and
    // permission modes, and the person's pinned and recent models
    try { if (!settings.choices) await readDefaults(); return json({ ok: true, menus: settings.choices?.menus ?? {}, permDefault: settings.choices?.permDefault ?? {}, picks: (compat.agents as any).picks(), clis: await compat.agents!.choices(null) }); }
    catch (err) { return json({ ok: false, error: (err as Error).message }); }
  }
  try {
    const r = await act(hub, body, compat);
    // a switch flipped: shown at once, on another machine's space too (its file read again there)
    if (body?.type === "mode" && typeof body.place === "string") await model.readPilot(body.place);
    // the Plan screen's Start, Add, Confirm or issues brought in: the rows show what became of it without waiting for the next look
    if (["plan-start", "plan-add", "plan-read-confirm", "plan-bring"].includes(body?.type) && (body.machine === null || typeof body.machine === "string")) await model.reread(body.machine);
    return json(r);
  } catch (err) { return new Response((err as Error).message, { status: 400 }); }
}

/** The tailnet device a request came from (tailscale serve's forwarded address, as its node's id), or null: this
 *  machine's own callers (the window, the CLI) aren't a device of the tailnet. */
async function deviceFrom(req: Request, via: "tailnet" | "local" | "cloudflare") {
  const ip = via === "tailnet" ? forwardedFrom(req) : null;
  return ip ? await deviceOf(ip) : null;
}

const server = Bun.serve<{ who: string }>({
  hostname: "127.0.0.1",
  port: PORT,
  // a send with many pictures (copied to another machine, Claude Code reading each) can take longer than Bun's 10 s
  // default: cut off, the page took it as failed while it still went in (SHEP-93)
  idleTimeout: 180,
  async fetch(req, srv) {
    const url = new URL(req.url);
    const path = url.pathname.startsWith(`${MOUNT}/`) ? url.pathname.slice(MOUNT.length) : url.pathname;
    const socket = path === "/api/ws" || path === "/api/terminal" || path === "/api/browser" || path === "/api/voice";
    const viaTailnet = req.headers.has("tailscale-user-login");
    // the glance feed (SHEP-246) is read by the phone's own app: checked as a write (its origin, x-skepr: 1)
    const native = path === "/api/glance" && url.searchParams.get("native") === "1";
    const remote = readRemote(), way = wayIn(req, remote);
    if (typeof way !== "string") {
      sayAccess({ ok: false, status: way.status, why: way.why }, path);
      return new Response(way.why, { status: way.status });
    }
    const came: Came = { way, setting: way === "here" ? null : remoteText() };
    // what came through Cloudflare passes its own gate before anything, health too
    let cloud: (Pass & { ok: true }) | null = null;
    if (way === "cloudflare") {
      if (!webOn()) {
        sayAccess({ ok: false, status: 404, why: "the web app is off" }, path);
        return new Response("Skepr's web app is off.", { status: 404 });
      }
      const pass = await accessGate(req, remote as Required<typeof remote>, { socket, asWrite: path === "/api/glance", tokens, peer: () => cloudflaredPeer(srv.requestIP(req)?.port, PORT) });
      sayAccess(pass, path);
      if (!pass.ok) return new Response(pass.why, { status: pass.status });
      cloud = pass;
      if (!host.serving()) {
        const there = host.hostLink();
        return there ? Response.redirect(there, 302) : new Response("Skepr's web app is served from another machine now.", { status: 404 });
      }
    }
    // the window asks this (lib/service.js): while jobs is true it leaves its background work to the service
    if (path === "/api/health") return json({ ok: true, app: "skepr", ...(localCaller(req, PORT) ? { id: SERVICE_ID, calls: callsOn() } : {}), version: VERSION, core: hub.up, jobs: jobs.on && hub.up, serving: host.serving(), host: host.hubName() ?? null, reachable: host.reachable(),
      // the other machines this service ticks (Serve from: the host the ones with no service of their own)
      ticks: jobs.on ? host.tickOn() : [],
      // the last finished tick here, and whether it is overdue (SF-135)
      tick: jobs.on ? jobs.lastTick() : null });
    // the Web add-on switched off: nothing for the tailnet (this machine's own callers still get the API)
    if (req.headers.has("tailscale-user-login") && !webOn()) return new Response("Skepr's web app is off (Skepr settings › Phone & web).", { status: 404 });
    // another machine serves it now (Serve from): a page that still comes here goes there
    if (req.headers.has("tailscale-user-login") && !host.serving()) {
      const there = host.hostLink();
      return there ? Response.redirect(there, 302) : new Response("Skepr's web app is served from another machine now.", { status: 404 });
    }
    const pass = cloud ?? gate(req, g, socket, viaTailnet && trustedPeer(srv.requestIP(req)?.port, PORT), path === "/api/glance");
    if (!pass.ok) {
      const why = refusedWhy(pass.why);
      if (why !== pass.why && why !== saidPeer) console.error(`web: ${(saidPeer = why)}`);
      return new Response(why, { status: pass.status });
    }
    if (path === "/api/browser") {
      // a task's browser (2.1's Browser panel): this machine's tasks
      const t = compat.taskOf(url.searchParams.get("task") ?? "");
      if (!t || t.machine) return new Response("no such browser here", { status: 404 });
      return srv.upgrade(req, { data: { who: pass.who, came, ends: pass.via === "cloudflare" ? pass.exp : null, browser: t.key } as any }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    if (path === "/api/terminal") {
      // a live terminal (2.1's terminal plugin): only a running one a chat names
      const term = compat.addrOf(url.searchParams.get("chat") ?? "");
      if (!term || term.startsWith("log:") || hub.terminals.get(term)?.state !== "live") return new Response("no such terminal", { status: 404 });
      return srv.upgrade(req, { data: { who: pass.who, came, ends: pass.via === "cloudflare" ? pass.exp : null, term } as any }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    if (path === "/api/voice") {
      // a voice call with Skepr (Voice calls, SHEP-105): from anywhere; chat, the chat whose call button
      // started it (its "here" while the screen shows no chat), if it is running
      if (offList().includes("calls")) return new Response("no calls here", { status: 404 });
      const asked = (url.searchParams.get("chat") ?? "").slice(0, 300), addr = asked ? compat.addrOf(asked) : null;
      const key = addr && !addr.startsWith("log:") ? asked : null;
      // SHEP-102: a page whose socket dropped (a locked phone) comes back to its call with the call's id
      const resume = (url.searchParams.get("resume") ?? "").slice(0, 64);
      // the device it is on: Skepr Wake takes a call over from its own device's page only (SHEP-251)
      const from = await deviceFrom(req, pass.via);
      return srv.upgrade(req, { data: { who: pass.who, came, ends: pass.via === "cloudflare" ? pass.exp : null, from, voice: { key, resume } } as any }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    if (socket) {
      // the device a page is on (a wake word reaches only its own device's pages, SHEP-240)
      const from = await deviceFrom(req, pass.via);
      return srv.upgrade(req, { data: { who: pass.who, came, ends: pass.via === "cloudflare" ? pass.exp : null, from } as any }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    if (path === "/api/me") return json({ login: pass.who, via: pass.via, machine: me?.host ?? null, link: ownLink(), version: VERSION, off: offPlugins() });
    if (path === "/api/state" && req.method === "GET") return json(store.doc.version ? store.doc : await store.load());
    if (path === "/api/state" && req.method === "POST") {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.key !== "string" || !/^[a-z][\w.-]{0,63}$/.test(body.key)) return json({ error: "bad key" }, 400);
      return json(await store.set(body.key, body.value ?? null));
    }
    // a file a chat shows (an image sent in it), on this machine: only one that chat's messages name, or one uploaded
    // here (/api/upload: in the message box, or on its way to an agent on another machine)
    if (path === "/api/file") {
      const key = url.searchParams.get("chat") ?? "", want = url.searchParams.get("path") ?? "";
      const upload = want.startsWith(ATTACH + "/") && !want.slice(ATTACH.length + 1).includes("/") && !!statSync(want, { throwIfNoEntry: false })?.isFile();
      const at = upload ? want : compat.fileOf(key, want);
      const addr = compat.addrOf(key) ?? "", on = !upload && addr.includes("/") ? addr.split("/")[0] : null;
      // (another machine's agent may name one in its home: ~/…, read there)
      if (!at || !(at.startsWith("/") || (on && at.startsWith("~/"))) || at.includes("/../") || (!on && !existsSync(at))) return json({ error: "not found" }, 404);
      const named: Record<string, string> = url.searchParams.get("download") ? { "content-disposition": `attachment; filename="${at.split("/").pop()!.replace(/"/g, "")}"` } : {};
      const range = req.headers.get("range"), type = Bun.file(at).type || "application/octet-stream";
      if (on) {
        // a chat on another machine (one this machine serves the web app for): the file there, through herdr-core; kept
        // a little while, as a player asks for it part by part (service/media.ts)
        const k = `${on}\0${at}`;
        let bytes = keep(k);
        if (!bytes) {
          const argv = at.startsWith("~/") ? ["sh", "-c", 'cat -- "$HOME/$1"', "cat", at.slice(2)] : ["cat", "--", at];
          const r = await hub.call<{ code: number; stdout: string; truncated?: boolean }>("machine.exec", { on, argv, timeout: 30 }, 35_000).catch(() => null);
          if (!r || r.code !== 0 || r.truncated) return json({ error: "not found" }, 404);
          bytes = keep(k, new Uint8Array(Buffer.from(r.stdout, "base64")))!;
        }
        return fileResponse(new Blob([bytes as Uint8Array<ArrayBuffer>]), type, range, named);
      }
      // a big picture's thumbnail, a video's still (made here once: service/media.ts); the file itself when it has none
      const small = url.searchParams.get("thumb") ? await smaller(at, "thumb") : url.searchParams.get("poster") ? await smaller(at, "poster") : null;
      if (url.searchParams.get("poster") && !small) return json({ error: "no still" }, 404);
      if (small) return fileResponse(Bun.file(small), "image/jpeg", range);
      return fileResponse(Bun.file(at), type, range, named);
    }
    // a recipe artifact's files (the web's recipe view asks api/artifacts/<id>/recipe?v=, /file/<path>?v=; &on=<machine>
    // for another machine's, read there)
    const art = /^\/api\/artifacts\/([\w.-]+)\/(recipe|file\/(.+))$/.exec(path);
    if (art) {
      const v = Number(url.searchParams.get("v"));
      const on = url.searchParams.get("on") || null;
      if (art[2] === "recipe") { const r = await artifacts.recipe(art[1], v, on); return r ? json(r) : json({ error: "No recipe here." }, 404); }
      let rel = "";
      try { rel = decodeURIComponent(art[3]); } catch { return json({ error: "not found" }, 404); }
      return artifacts.file(art[1], v, rel, on, req.headers.get("range"));
    }
    if (path === "/api/upload" && req.method === "POST") {
      // a file from the message box (+, the camera, a paste or a drop): kept where the window keeps pasted ones,
      // data/chat-attach, until it goes with a message as its path (another machine's agent gets a copy there)
      const form = await req.formData().catch(() => null);
      const f = form?.get("file");
      if (!(f instanceof File) || f.size > 25 * 1024 * 1024) return json({ error: "A file of at most 25 MB." }, 400);
      const dir = ATTACH;
      mkdirSync(dir, { recursive: true });
      const name = `web-${Date.now().toString(36)}-${(f.name || "file").replace(/[^\w.-]+/g, "-").replace(/^[-.]+/, "").slice(-80) || "file"}`;
      await Bun.write(join(dir, name), f);
      return json({ path: join(dir, name), name: f.name });
    }
    if (path === "/api/dictate" && req.method === "POST") {
      if (offList().includes("voice")) return json({ error: "Dictation is off" }, 409);
      try { return json({ text: await dictate(hub, await req.blob()) }); } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    // live dictation: a single-use token as the page starts recording (the words are written while it records)
    if (path === "/api/dictate/live" && req.method === "POST") {
      if (offList().includes("voice")) return json({ error: "Dictation is off" }, 409);
      try { return json({ token: await liveToken(hub) }); } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    if (path === "/api/commands") {
      // the "/" list above the box (core/slash.js): its CLI's commands, and for Claude Code the person's own
      const a = compat.addrOf(url.searchParams.get("chat") ?? ""), t: any = a ? hub.terminals.get(a) : null;
      if (!a || !t) return json({ commands: [] });
      const kind = kindOf(t) ?? "claude", machine = a.includes("/") ? a.split("/")[0] : null;
      const mine = kind === "claude" ? scanned((await sh(hub, SCAN, ["scan", t.foreground?.cwd ?? t.cwd ?? ""], machine).catch(() => ({ stdout: "" }))).stdout) : [];
      return json({ commands: commandList(kind, mine), menus: [...(MENU[kind] ?? [])] });
    }
    if (path === "/api/reach") {
      // the "#" list above the box (core/mentions.js): the spaces the machine running this chat's agent can reach, from
      // its herdr-task reach map (what tell-assistant follows); a chat with no agent yet: its space's machine
      const key = url.searchParams.get("chat") ?? "", a = compat.addrOf(key);
      const sp = !a ? compat.allSpaces().find((s) => placeKey(s.id) === key) : null;
      const machine = a ? (a.includes("/") ? a.split("/")[0] : null) : sp?.machine ?? null;
      return json(await reachOf(machine));
    }
    if (path === "/api/sessions" || path === "/api/session-link") {
      // the sessions the "#" and "@" lists offer (core/mentions.js), asked when a list opens, from the machine that runs this
      // chat's agent; and a tab menu's Copy link: the link that names that chat's session
      const key = url.searchParams.get("chat") ?? "", a = compat.addrOf(key), cut = a?.lastIndexOf("/") ?? -1;
      const machine = a ? (cut < 0 ? null : a.slice(0, cut)) : compat.allSpaces().find((s) => placeKey(s.id) === key)?.machine ?? null;
      const own = a ? a.slice(cut + 1) : null;
      const ask = (args: string[]) => herdrTask([...(machine ? ["--on", machine] : []), ...args]);
      if (path === "/api/sessions") return json({ own, sessions: await sessionsOf(machine, () => ask((MN as any).SESSIONS)) });
      if (!own) return json({ error: "No session is open in this tab." }, 400);
      const r = await ask(["session-link", own]);
      return r.code === 0 && r.stdout.trim() ? json({ link: r.stdout.trim() }) : json({ error: r.stderr.trim().split("\n").pop() || "This session has no link." }, 400);
    }
    if (path === "/api/machines/find") return json(await findMachines(req.method === "POST"));
    if (path === "/api/folders") {
      const m = url.searchParams.get("machine"), machine = !m || m === me?.host ? null : m;
      const home = (await exec(hub, ["sh", "-c", 'printf %s "$HOME"'], machine).catch(() => ({ stdout: "" }))).stdout;
      try { return json(await folders(hub, machine, url.searchParams.get("path") ?? "~", home)); } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    if (path === "/api/newspace") {
      // New space on a machine: its home, recent folders and where the field starts (the shown space's folder)
      const m = url.searchParams.get("machine"), machine = !m || m === me?.host ? null : m;
      const sp = compat.spaceOf(url.searchParams.get("place") ?? "");
      try { return json(await newSpaceInfo(hub, machine, sp && (sp.machine ?? null) === machine ? sp.folder : null)); } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    if (path === "/api/spaces" && req.method === "POST") {
      const b = await req.json().catch(() => null);
      try {
        const machine = !b?.machine || b.machine === me?.host ? null : String(b.machine);
        const icon = typeof b?.icon === "string" && b.icon ? b.icon.slice(0, 16) : null;
        const place = await newSpace(hub, { machine, path: String(b?.path ?? ""), makeRepo: !!b?.makeRepo, icon, store: compat.shared!, pick: compat.assistantPick });
        // the page opens it once the sidebar has it: in the snapshot before the answer, not at the next 10 s read
        await model.waitSpace(place);
        return json({ place });
      } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    if (path === "/api/push/key") return json({ key: await push.key() });
    if (path === "/api/waiting") return json(waitingNow);
    if (path === "/api/push/subscribe" && req.method === "POST") {
      const body = await req.json().catch(() => null);
      try { push.subscribe(body?.sub, body?.device, typeof body?.from === "string" ? body.from : undefined, await deviceFrom(req, pass.via)); return json({ ok: true, ...push.state(body.sub.endpoint) }); } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    // Settings › Notifications: this device's alerts as the server keeps them, turned off, chosen, tested
    if (path.startsWith("/api/push/") && req.method === "POST") {
      const body = await req.json().catch(() => null);
      const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
      if (path === "/api/push/state") return json(push.state(endpoint));
      if (path === "/api/push/unsubscribe") { push.unsubscribe(endpoint); return json({ ok: true, ...push.state(endpoint) }); }
      if (path === "/api/push/choose") {
        try { return json({ ok: true, ...push.choose(endpoint, { topics: body?.topics, muted: body?.muted }, !!body?.all) }); } catch (err) { return json({ error: (err as Error).message }, 400); }
      }
      if (path === "/api/push/test") return json(await push.test(endpoint));
    }
    if (path === "/api/worktree" && url.searchParams.has("space")) {
      // the tab bar's Files and Changes (Herdr's own panels): the space's folder, its uncommitted changes against HEAD
      const sp = compat.spaceOf(url.searchParams.get("space") ?? "");
      if (!sp) return json({ error: "No folder" }, 404);
      try {
        const what = url.searchParams.get("what") ?? "";
        if (!["dir", "marks", "file", "diff", "patch"].includes(what)) throw new Error("Ask for dir, marks, file, diff or patch.");
        const out: any = await worktree(hub, { folder: sp.folder, machine: sp.machine }, what, url.searchParams.get("path") ?? undefined);
        // in Herdr's panels' own words, not a task's
        const HERDR: Record<string, string> = { [(W as any).VIEW_WORDS.notGit]: "Not a git repository", [(W as any).VIEW_WORDS.folderGone]: "No folder" };
        if (out?.error && HERDR[out.error]) out.error = HERDR[out.error];
        return json(out);
      } catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    if (path === "/api/worktree") {
      const t = compat.taskOf(url.searchParams.get("task") ?? "");
      if (!t) return json({ error: "No such task." }, 404);
      try { return json(await worktree(hub, t.where, url.searchParams.get("what") ?? "", url.searchParams.get("path") ?? undefined)); }
      catch (err) { return json({ error: (err as Error).message }, 400); }
    }
    if (path === "/api/activity") {
      const addr = compat.addrOf(url.searchParams.get("chat") ?? "");
      const r = addr ? live.chats?.reader(addr) : null;
      const id = url.searchParams.get("id") ?? "";
      // a background shell's or watcher's last lines (core/bg-jobs.js), asked again every few seconds while shown
      if (url.searchParams.get("what") === "job") {
        const out = id.startsWith("b:") && r ? await r.jobOutput(id.slice(2)).catch(() => null) : null;
        return json(out === null ? { error: "It isn't running any more." } : { output: out });
      }
      return json(await activity(r, id));
    }
    if (path === "/api/action" && req.method === "POST") {
      const body = await req.json().catch(() => null);
      return body?.type === "remote-access" ? setRemote(body, pass.via) : doAction(body);
    }
    if (path === "/api/glance" && req.method === "GET") {
      // the phone's and watch's small live feed (SHEP-246, docs/glance.md): the doc, or its stream (one frame per change)
      if (url.searchParams.get("stream") !== "1") return glance.doc ? json(glance.doc) : json({ error: "not ready yet" }, 503);
      // a stream stays open all day: no idle cut (Bun's 180 s here; the ping comes every 240 s)
      srv.timeout(req, 0);
      const from = native ? await deviceFrom(req, pass.via) : null;
      if (came.way === "here") return glance.stream(from, native, req.signal);
      // closed with the sockets when the way it came in closes
      const end = new AbortController(), held = { close: () => end.abort() };
      outside.add(held, came);
      req.signal.addEventListener("abort", () => end.abort());
      end.signal.addEventListener("abort", () => outside.delete(held));
      return glance.stream(from, native, end.signal, way === "cloudflare" ? 30_000 : 0);
    }
    if (path === "/api/open" && req.method === "POST") {
      // a tap on the phone app's alert (SHEP-246): the Skepr page already open on that device goes there in place, as
      // the wake does (SHEP-240), so the phone never makes Chrome build the page again. shown: false, held 15 s.
      const b = await req.json().catch(() => null);
      if (!openUrlOk(b?.url)) return json({ error: "Not a Skepr link: ./?place=… or ./#accept=…" }, 400);
      const from = await deviceFrom(req, pass.via);
      if (!from) return json({ error: "only from a device on the tailnet" }, 400);
      return json({ ok: true, shown: live.go(from, b.url) });
    }
    if (path === "/api/voice/wake" && req.method === "POST") {
      // a wake word heard on a phone (Skepr Wake, SHEP-240): its Skepr page already open starts a call, as
      // ?voice=1 would, without the phone opening a second page. shown: false, it waits 15 s for that page to show up.
      if (offList().includes("calls")) return json({ error: CALLS_OFF }, 409);
      const from = await deviceFrom(req, pass.via);
      if (!from) return json({ error: "only from a device on the tailnet" }, 400);
      return json({ ok: true, shown: live.voiceWake(from) });
    }
    if (path === "/api/voice/handoff" && req.method === "POST") {
      // SHEP-251: the phone locks during a call on its page (Skepr Wake): the page lets go, the call holds, and
      // Wake comes back to it by its id (/api/voice?resume=<id>), as a page after a dropped socket does
      if (offList().includes("calls")) return json({ error: CALLS_OFF }, 409);
      const from = await deviceFrom(req, pass.via);
      if (!from) return json({ error: "only from a device on the tailnet" }, 400);
      const id = handOff(from, String(pass.who ?? ""));
      return json(id ? { ok: true, id } : { ok: false });
    }
    if (path === "/api/voice/tool" && req.method === "POST") {
      // the window's voice call (mods/chat/voice.ts) asks its tools here, from this machine only
      if (pass.via !== "local") return json({ error: "not here" }, 403);
      if (offList().includes("calls")) return json({ error: CALLS_OFF }, 409);
      const b = await req.json().catch(() => null);
      const key = typeof b?.addr === "string" ? chatOfAddress(b.addr) : null;
      if (typeof b?.tool !== "string") return json({ error: "no such call" }, 400);
      const where: Where = { client: "window", call: key, machine: me?.host ?? null, ...pageWhere(b.where ?? {}) };
      const asked = Date.now();
      const a = await voiceTool(b.tool, b.params ?? {}, where, voiceIO);
      // a send: that window call follows the chat from now on (SHEP-105)
      if (a.sent) windowCall(b.call)?.sentTo(a.sent, asked);
      return json(a);
    }
    if (path === "/api/voice/hear" && req.method === "POST") {
      // the window's voice call asks what it should be told, about once a second: the updates it hears (voice-hear.ts)
      if (pass.via !== "local") return json({ error: "not here" }, 403);
      if (offList().includes("calls")) return json({ error: CALLS_OFF }, 409);
      const b = await req.json().catch(() => null);
      const hear = windowCall(b?.call);
      if (!hear) return json({ error: "no such call" }, 400);
      const key = typeof b.addr === "string" ? chatOfAddress(b.addr) : null;
      hear.onScreen({ client: "window", call: key, ...pageWhere(b.where ?? {}) });
      hear.tick();
      // held while the person or the voice talks (the window's call says when it's quiet)
      return json({ lines: b.quiet === true ? hear.take() : [] });
    }
    if (path === "/api/voice/hear" && req.method === "DELETE") {
      if (pass.via !== "local") return json({ error: "not here" }, 403);
      if (offList().includes("calls")) return json({ error: CALLS_OFF }, 409);
      const id = url.searchParams.get("call") ?? "";
      windowCalls.get(id)?.hear.stop();
      windowCalls.delete(id);
      return json({ ok: true });
    }
    if (path.startsWith("/api/")) return json({ error: "not found" }, 404);
    return file(path);
  },
  websocket: {
    open(ws) {
      const d: any = ws.data;
      outside.add(ws, d.came);
      if (d.ends) {
        cfSockets.add(ws);
        d.timer = setTimeout(() => ws.close(4001, "sign-in ended"), Math.min(d.ends * 1000 - Date.now(), 2 ** 31 - 1));
      }
      // switched while it was coming up
      if (!outside.check(ws)) return;
      const page = { send: (x: any) => { ws.send(x); }, close: () => ws.close(), buffered: () => ws.getBufferedAmount() };
      d.page = page;
      if (d.voice?.resume) {
        // back to a call that held for this page; gone (ended, or held too long): the page says so and stops
        d.bridge = callToResume(d.voice.resume, String(d.who ?? ""));
        if (!d.bridge?.attach(page, d.from ?? null)) { d.bridge = null; ws.send(JSON.stringify({ type: "ended", why: "the connection was lost" })); ws.close(); }
        return;
      }
      if (d.voice) noteUsage("feature", { from: "web", type: "voice-call" });
      if (d.voice) d.bridge = voiceCall(hub, { io: voiceIO, hear: hearIO, where: { client: "web", call: d.voice.key, machine: me?.host ?? null },
        who: String(d.who ?? ""), from: d.from ?? null }, page);
      else if (d.term) d.bridge = terminalBridge(hub, d.term, page);
      else if (d.browser) d.bridge = browserRelay(d.browser, page);
      else live.join(ws);
    },
    message(ws, msg) { const d: any = ws.data; if (!outside.check(ws)) return; if (d.voice) d.bridge?.message(msg); else if (d.bridge) d.bridge.message(String(msg)); else live.message(ws, String(msg)); },
    // a call's page that went without ending it holds the call for it to come back (SHEP-102)
    close(ws) { const d: any = ws.data; outside.delete(ws); cfSockets.delete(ws); clearTimeout(d.timer); if (d.voice) d.bridge?.detach(d.page); else if (d.bridge) d.bridge.end(); else live.leave(ws); },
    // SHEP-173: a muted call sends nothing for minutes (Bun's default closes a quiet socket after 120 s); pages ping too
    idleTimeout: 600,
  },
});

console.log(`Skepr ${VERSION} on http://127.0.0.1:${server.port} (data ${DATA})${me && webOn() ? `, ${ownLink()}` : ""}`);

// the port is ours now: say where and this start's id (only this user can read it)
writeFileSync(SERVICE_FILE, JSON.stringify({ port: server.port, id: SERVICE_ID, pid: process.pid, version: VERSION }) + "\n", { mode: 0o600 });

// SHEP-173: an update while a call is on (bin/skepr) leaves this file instead of restarting the service, which
// would cut the call: the service starts again on the new code by itself once no call is on (launchd's KeepAlive,
// systemd's Restart=always bring it back).
const RESTART_WHEN_FREE = join(DATA, "restart-when-free");
try { rmSync(RESTART_WHEN_FREE); } catch {}
setInterval(() => {
  // Voice calls switched off during a call (skepr experiments off calls): it ends
  if (callsOn() && offList().includes("calls")) endCalls();
}, 1000);
setInterval(() => {
  if (callsOn() || !existsSync(RESTART_WHEN_FREE)) return;
  console.log("Starting again on the update that waited for a call to end.");
  try { rmSync(RESTART_WHEN_FREE); } catch {}
  server.stop(true); try { rmSync(SERVICE_FILE); } catch {} release(); process.exit(0);
}, 5000);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { server.stop(true); try { rmSync(SERVICE_FILE); } catch {} release(); process.exit(0); });
