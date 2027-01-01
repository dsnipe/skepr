// What needs the person, from every space and machine: the Tasks panel's "Needs you" (mods/tasks;
// there is no Inbox panel). Items are derived
// each time from what is there now and never stored, so they go once handled:
//   ask      a Claude agent asks (a permission, a plan, questions) through the chat's
//            PermissionRequest hook (mods/chat/ask-hook.sh): answered on its chat's card
//   blocked  any other agent waiting for the person (its live status), here or elsewhere
//   merge    a task in Ready (herdr-task's status ready): kept in "inbox.tasks" but not an
//            item, since it sits in Tasks' Ready, not Needs you (ready(): the green counts)
//   check    a task with something wrong (failing checks, a conflict, ...: its attention)
//   stopped  a task whose agent ended before it said ready ("Agent stopped")
//   waiting  a task whose agent went quiet without saying ready (herdr-task's derived status:
//            Needs you, needs "reply"): why (its own status line, its question or last words)
//   auto     an automation that failed to fire or to start its task
//   provider an assistant (coordinator) its model's provider kept cutting off: herdr-task tick
//            told it to carry on after 1, 2, 4 and 8 minutes, and the fifth try was cut off too,
//            or the error is one waiting can't fix (signed out, out of allowance)
//
// Each item says why in at most 40 characters (reasonOf: as Skepr, a standard reason or the
// agent's own question cut to fit, never its message pasted): the Tasks row, the red counts'
// alerts and toasts say the same. A task's reason is herdr-task's (its why); an ask's comes from
// the hook's request; a waiting agent's from its own status report (OSC 7501 kind).
//
// The engine (startInbox) runs in the tab bar, which is always loaded, in one view of it at a time. It shares what takes a
// program to find out: shared "inbox.asks" (waiting requests), "inbox.tasks", "inbox.autos".
// Live agents are read where the items are made (items()).
//
// The hook (mods/chat/ask-hook.sh) asks the chat every time, whoever reads it (the web app, a
// phone); the flag the engine touches (data/chat-asks/open/<terminal>) matters only where hc or jq
// is missing. Claude shows its own prompt in its terminal meanwhile; Codex waits on the hook, so
// a Codex agent's ask is released once its terminal comes on screen, and Codex asks there.
//
// Shared: the source is lib/inbox.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/inbox.js, never a mod's copy, then run bin/sync-shared.

import { LINE_MAX, REASONS, fit, reqReason, reportReason } from "./core/needs.js";
import { Once } from "./once.js";
import { SH, remoteMachines } from "./core/paths.js";
import { dirsReady } from "./dirs.js";
import { readAll } from "./list-all.js";
import { notifies, spaceOfTerminal } from "./notify.js";
import { TOASTS, NOTHING_TOAST, dropToast, toast, toastWho as whoOf } from "./ui.js";
import { exec, appHome, home, focused, shared, setShared, watchFolder, readTextFile, writeTextFile, playSound, settings, run } from "herdr";
import { terminals, agents, panes, spaces } from "./live.js";
import { chatPane } from "./core/spaces.js";
import { every, go, holder } from "./repeat.js";
import { openTaskDialog } from "./task-dialog.js";
import { showLeadHere } from "./lead-tab.js";

const CLI = () => `${appHome()}/mods/tasks/bin/herdr-task`;
export const ASKS = () => `${appHome()}/data/chat-asks`;
const pre = (machine, id) => (machine && id && !String(id).includes("/") ? `${machine}/${id}` : id ?? null);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const put = (key, value) => { if (!same(shared(key), value)) setShared(key, value); };

// Claude Code here, live: the agents whose asks the hook can bring.
const claudeHere = (k) => k.state === "live" && !String(k.address).includes("/")
  && (k.program?.key === "claude" || k.agent === "claude-code" || k.report?.app === "claude-code");

// The chat pane showing a terminal, if one is open.
export function chatOf(address) {
  const c = chatPane(terminals().find((k) => k.address === address));
  return c && panes().some((p) => p.pane === c && p.mod === "chat") ? c : null;
}

// On screen as a terminal: its pane is in the shown tab, with no chat showing it.
function onScreen(address) {
  const tab = focused()?.tab;
  return Boolean(tab) && panes().some((p) => p.terminal === address && p.tab === tab) && !chatOf(address) && !threadShown(address);
}

// A task worker's thread (mods/chat openThread(): shared "chat.threads" = { [pane]: { terminal,
// task, title } }) in the shown tab: its asks are answered on the thread's card there.
function threadShown(address) {
  const tab = focused()?.tab;
  return Boolean(tab) && Object.entries(shared("chat.threads") ?? {}).some(([pane, v]) => v?.terminal === address
    && panes().some((p) => p.pane === pane && p.mod === "chat" && p.tab === tab));
}

// ---- the engine (the tab bar runs it) --------------------------------------------------------

const alerted = new Set(), seenAt = new Map();
let fellBack = null; // the thread request toAgent() answered

// From the always-loaded tab bar's init, of every view of it: one of them does the work (repeat.js holder()).
export function startInbox(cx) {
  let watch = null;
  const pass = async (n) => {
    await flags().catch(() => {});
    await readAsks(n);
    asksOnce.done(n);
  };
  const asksNow = async () => {
    const n = asksOnce.take();
    if (n) await pass(n).catch(() => asksOnce.done(n));
  };
  // A new or answered ask is read at once; the timer below reads them anyway. The watch is this view's own.
  const arm = (cx) => {
    watch ??= go(cx, async (cx) => {
      const changed = await watchFolder(`${ASKS()}/req`).then(() => true, () => false);
      watch = null;
      if (!changed || !mine()) return;
      arm(cx);
      await asksNow();
    });
  };
  const mine = holder(cx, "inbox", (cx, after) => {
    // What a gone view had under way never ends.
    asksOnce.drop();
    tasksOnce.drop();
    go(cx, async (cx) => {
      await exec("sh", ["-c", 'mkdir -p "$1/open" "$1/req" "$1/ans"', "x", ASKS()]).catch(() => {});
      arm(cx);
      await asksNow();
    });
    // After another view: not the list it had under way, which never comes.
    go(cx, async () => { await readTasks(after ? Date.now() : 0).catch(() => {}); });
  });
  every(cx, 4000, (cx) => { if (!mine()) return; arm(cx); return asksNow(); }, { limit: ASKS_LIMIT });
  // Agents' alerts (herdr-task alert): labels, so no program to run; a look each second.
  every(cx, 1000, () => { if (mine()) { agentAlerts(); dropNothing(); } });
  every(cx, 20000, async () => { if (mine()) await readTasks().catch(() => {}); });
  // A thread asked for (shared "chat.threadreq") that no coordinator chat took within 1.5 s
  // (none open in that space, or it shows its terminal): go to the worker itself instead.
  every(cx, 500, () => {
    const q = shared("chat.threadreq");
    if (!mine() || !q?.terminal || q.at === fellBack || shared("chat.threadack") === q.at) return;
    const age = Date.now() - q.at;
    if (age < 1500 || age > 6000) return;
    fellBack = q.at;
    toAgent(q.terminal);
  });
}

// Touches the hook's flag for every Claude agent here that isn't on screen as a terminal.
async function flags() {
  const off = terminals().filter(claudeHere).map((k) => k.address).filter((a) => /^[\w.-]+$/.test(a) && !onScreen(a));
  if (off.length) await exec("sh", ["-c", 'cd "$1/open" && shift && touch -- "$@"', "x", ASKS(), ...off]);
}

// The waiting requests (<terminal>.<time>.<hook pid>.json): one whose hook is gone is dropped; each
// one read is marked seen/<id>, so a Codex hook knows a card shows it (else Codex asks in its terminal).
const ASKS_LIMIT = 20000; // a pass still out after this no longer stops the next
const asksOnce = new Once(ASKS_LIMIT - 1000);
async function readAsks(n) {
  const r = await exec("sh", ["-c", 'cd "$1/req" 2>/dev/null || exit 0; for f in *.json; do [ -f "$f" ] || continue; p=${f%.json}; p=${p##*.}; if kill -0 "$p" 2>/dev/null; then echo "$f"; mkdir -p ../seen 2>/dev/null; : > "../seen/${f%.json}" 2>/dev/null; else rm -f "$f"; fi; done; true', "x", ASKS()]);
  const ids = r.stdout.split("\n").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
  const asks = ids.map((id) => ({ id, terminal: id.split(".")[0] }));
  // Codex's (it waits on the hook) that came on screen as a terminal goes back to it; Claude's
  // terminal shows its prompt anyway, and releasing it would close its card on the web too.
  // Not one that is only the person's to decide ("skepr_person", codex-review.py): back in Codex, its reviewer would decide.
  const shown = asks.filter((a) => onScreen(a.terminal)), kept = new Set();
  if (shown.length) {
    const r = await exec("sh", ["-c", 'cd "$1/req" && shift && for i; do if grep -q \'"skepr_person":\' "$i.json" 2>/dev/null; then echo "keep $i"; elif grep -q \'"turn_id"\' "$i.json" 2>/dev/null; then echo "$i"; fi; done; true', "x", ASKS(), ...shown.map((a) => a.id)]).catch(() => null);
    for (const id of (r?.stdout ?? "").split("\n").filter(Boolean)) {
      if (id.startsWith("keep ")) kept.add(id.slice(5));
      else await release(id);
    }
  }
  if (!asksOnce.fresh(n)) return; // a later pass has answered: no alert from this one either
  const left = asks.filter((a) => kept.has(a.id) || !onScreen(a.terminal));
  // A few seconds in, an ask Herdr shows no agent waiting for gets its own alert.
  const now = Date.now();
  for (const a of left) {
    if (!seenAt.has(a.id)) seenAt.set(a.id, now);
    else if (now - seenAt.get(a.id) >= 3000 && !alerted.has(a.id)) { alerted.add(a.id); alert(a).catch(() => {}); }
  }
  for (const id of seenAt.keys()) if (!left.some((a) => a.id === id)) { seenAt.delete(id); alerted.delete(id); }
  put("inbox.asks", left);
}

// No decision: Claude asks in its terminal.
const release = (id) => writeTextFile(`${ASKS()}/ans/${id}.json`, "", null).catch(() => {});

// A new ask nobody's chat shows: the sound and toast an agent needing you gets, unless Herdr
// already gave them (the agent shows as blocked). An open chat alerts by itself. It says why, as
// the Tasks row does.
async function alert(a) {
  if (chatOf(a.terminal) || threadShown(a.terminal) || terminals().find((k) => k.address === a.terminal)?.status === "blocked") return;
  // An Assistant whose space's Notify is Off stays quiet.
  if (!notifies(terminals().find((k) => k.address === a.terminal), "need")) return;
  let req = null;
  try { req = JSON.parse(await readTextFile(`${ASKS()}/req/${a.id}.json`) ?? ""); } catch {}
  if (settings()?.sounds?.enabled !== false) playSound("blocked");
  const k = terminals().find((x) => x.address === a.terminal);
  toast({ title: `${whoOf(k)} · Needs you`, body: req ? reqReason(req) : REASONS.question, level: "alert",
    action: { name: "tabs-tasks.inbox", args: {} } });
}

// ---- agents' alerts --------------------------------------------------------------------------

// `herdr-task alert "<title>" --body "<why>"` (as Skepr's `skepr alert`): the agent's own
// terminal gets the core label herdr.alert = { id, at, title, body, task?, about? }, which every
// Herdr client sees at once. Each new one: the blocked sound and a toast, a click on it goes to
// the agent (a task's chat in the Tasks panel). A task's agent, or an alert about a task
// (--task), always reaches the person; an Assistant's follows its space's Notify (notify.js).
// After a restart, only those from the last 15 seconds still show.
const ALERT = "herdr.alert";
const shownAlert = new Map(); // terminal -> the id of its alert last seen
let alertsFrom = 0;
const clip = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);

function agentAlerts() {
  alertsFrom ||= Date.now() - 15000;
  for (const k of terminals()) {
    const raw = k.labels?.[ALERT];
    if (!raw) continue;
    let a = null;
    try { a = JSON.parse(raw); } catch {}
    if (!a?.id || shownAlert.get(k.address) === a.id) continue;
    shownAlert.set(k.address, a.id);
    if (!(Number(a.at) >= alertsFrom) || !(a.about || notifies(k, "need"))) continue;
    if (settings()?.sounds?.enabled !== false) playSound("blocked");
    toast({ title: clip(`${whoOf(k, a.task)} · ${String(a.title ?? "")}`, 60), body: clip(String(a.body ?? ""), 300), level: "alert",
      action: { name: `tabs-tasks.alert-${k.address.replace(/\//g, "~")}` } });
  }
}

// A click on an alert's toast (the tab bar's "alert-<terminal>" command; a mod command carries
// no args): a task's agent opens on its chat in the task's dialog, anything else goes to the agent.
export function toAlert(args) {
  const terminal = args?.terminal;
  if (!terminal) return;
  const k = terminals().find((x) => x.address === terminal);
  if (k?.labels?.["herdr.task"]) return void openTaskDialog({ terminal, title: agentInfo(terminal)?.title ?? null });
  toAgent(terminal);
}

// ---- reasons ------------------------------------------------------------------------------

// The reasons and their line (core/needs.js, shared with the web app), here as before.
export { LINE_MAX, REASONS, fit, reqReason, reportReason } from "./core/needs.js";

// Why an item needs the person, in at most LINE_MAX characters. req: an ask's request, when read.
export function reasonOf(item, req = null) {
  if (item.why) return item.why;
  if (item.kind === "ask") return req ? reqReason(req) : REASONS.question;
  if (item.kind === "blocked") {
    // A task worker: herdr-task's reason (its tool call, question, plan, or its report's kind).
    const t = (shared("inbox.tasks") ?? []).find((x) => x.kind === "asks" && x.live?.includes(item.terminal));
    if (t?.why) return t.why;
    const report = terminals().find((k) => k.address === item.terminal)?.report;
    const kind = report?.kind;
    return kind === "auth" ? REASONS.signedOut : kind === "permission" ? reportReason(report?.msg) ?? REASONS.permission : REASONS.question;
  }
  if (item.kind === "check") return fit(item.attention);
  // "Agent stopped" only when its process really ended; one alive and waiting (its own words
  // came as item.why above) waits for the person.
  if (item.kind === "stopped") return REASONS.stopped;
  if (item.kind === "waiting") return REASONS.reply;
  return null;
}

// Tasks and automations, here and on each machine that has tasks. The machines are asked at the same time and each
// one's rows show as it answers, so a slow one holds up none of this read's others. One read at a time: a slow
// machine mustn't stack them every 20 s (so the next read waits for it). The read ends only when every one has, or
// after READ_LIMIT: one that never ends (once.js) mustn't hold up every later read.
const READ_LIMIT = 2 * 60000; // a machine's exec calls take up to 60 s each
const tasksOnce = new Once(READ_LIMIT);
let reading = null;
function readTasks(after = 0) {
  const n = tasksOnce.take();
  if (n) reading = readTasksNow(n, after).finally(() => tasksOnce.done(n));
  return reading;
}
// A read of the lists that starts now, for the next-wait key before it says nothing waits: one under way may have
// started before what is looked for. Asked again while it runs, or just after, it is the same one: presses in a row
// start no program each.
// One still out after LOOK_YOUNG (a slow machine's) began too long ago to answer for what waits now.
const LOOK_KEPT = 2000, LOOK_YOUNG = 3000;
let look = null, lookAt = 0, lookEnded = 0;
export function lookAgain() {
  const now = Date.now();
  if (look && (lookEnded ? now - lookEnded < LOOK_KEPT : now - lookAt < LOOK_YOUNG)) return look;
  lookAt = now;
  lookEnded = 0;
  tasksOnce.drop();
  const mine = (look = readTasks(now));
  const ended = () => { if (look === mine) lookEnded = Date.now(); };
  mine.then(ended, ended);
  return mine;
}
const answered = new Map(); // machine -> the number of the read that gave its answer

const answers = new Map(); // machine (null: here) -> { tasks, autos }, its last answer

async function readTasksNow(n, after) {
  const r = await exec("sh", ["-c", SH + 'ls "$SHEP_TASKS/.remote" 2>/dev/null; true']).catch(() => null);
  const where = [null, ...remoteMachines((r?.stdout ?? "").split("\n"))];
  const publish = () => {
    put("inbox.tasks", where.flatMap((m) => answers.get(m)?.tasks ?? []));
    put("inbox.autos", where.flatMap((m) => answers.get(m)?.autos ?? []));
  };
  await Promise.allSettled([readRetries(n), ...where.map(async (machine) => {
    const got = await readMachine(machine, after);
    if (n < (answered.get(machine) ?? 0)) return; // a later read has answered
    answered.set(machine, n);
    answers.set(machine, got);
    publish();
  })]);
}

async function readMachine(machine, after) {
  const tasks = [], autos = [];
  const on = machine ? ["--on", machine] : [];
  const list = await readAll(machine, { after }); // shared with the chats and Plan (list-all.js)
  for (const g of list ?? []) for (const x of g.tasks ?? []) {
    // Ready: herdr-task's own status, the same as Tasks' Ready group and Skepr's green
    // counts (not Merging, nor one whose agent asks: that agent is a "blocked" item).
    // "asks": its agent waits (a live blocked terminal, an item of its own): kept for its reason.
    // "provider": cut off by its model's provider, the tries used up (herdr-task tick).
    // A problem its agent is on (herdr-task's on_it(): Working, not Needs you) is no item.
    const kind = x.attention ? (x.needs === "attention" ? "check" : null) : x.state === "ready" ? (x.status === "ready" ? "merge" : null)
      : x.needs === "stopped" || x.status === "stopped" ? "stopped" : ["reply", "question", "review", "provider"].includes(x.needs) ? "waiting"
      : x.needs === "asks" ? "asks" : null;
    if (!kind) continue;
    const last = x.agents?.[x.agents.length - 1];
    tasks.push({ kind, machine, folder: g.folder, name: g.name, ref: x.ref ?? `#${x.id}`, title: x.title, attention: x.attention ?? null, why: x.why ?? null, needs: x.needs ?? null,
      pr: x.pr ?? null, space: pre(machine, x.space), tab: pre(machine, x.tab), live: (x.live ?? []).map((a) => pre(machine, a.address)),
      merging: Boolean(x.merge_requested && x.live?.length), at: x.needs_since ?? x.ready_at ?? last?.ended ?? last?.at ?? x.started ?? x.created ?? 0 });
  }
  const auto = await json(CLI(), [...on, "auto", "list", "--all", "--json"]);
  for (const a of Array.isArray(auto) ? auto : []) if (a?.last_error)
    autos.push({ machine, id: a.id, ref: a.ref ?? null, title: a.title, folder: a.folder, space: pre(machine, a.space), error: a.last_error, last_task: a.last_task ?? null });
  return { tasks, autos };
}

// Assistants (coordinators) here that their provider kept cutting off (herdr-task tick's
// .retries.json): an item each, and once a toast. Task workers' show on their tasks.
const told = new Set();
async function readRetries(n) {
  let rows = {};
  try { rows = JSON.parse(await readTextFile(`${(await dirsReady()).tasks}/.retries.json`) ?? "{}") ?? {}; } catch {}
  const over = Object.values(rows).filter((r) => r?.role === "coordinator" && r.over && r.reason && !r.stale
    && terminals().some((k) => k.address === r.address && k.state === "live"))
    .map((r) => ({ terminal: r.address, why: r.reason, cut: r.cut, at: r.at ?? 0 }));
  for (const r of over) if (!told.has(`${r.terminal}:${r.cut}`)) {
    told.add(`${r.terminal}:${r.cut}`);
    if (settings()?.sounds?.enabled !== false) playSound("blocked");
    toast({ title: `${whoOf(terminals().find((k) => k.address === r.terminal))} · ${r.why}`, body: "Write to it to carry on, or restart it.", level: "alert",
      action: { name: "tabs-tasks.inbox", args: {} } });
  }
  if (tasksOnce.fresh(n)) put("inbox.provider", over);
}

// Output the same as last time isn't parsed again (one entry per command: a few per machine; list --all is list-all.js).
// Not a file mtime check: herdr-task derives states (an agent gone quiet) without a file changing.
const parsed = new Map();
async function json(cmd, args) {
  const r = await exec(cmd, args).catch(() => null);
  if (!r || r.code !== 0) return null;
  const key = [cmd, ...args].join("\0"), last = parsed.get(key);
  if (last?.out === r.stdout) return last.value;
  let value = null;
  try { value = JSON.parse(r.stdout); } catch {}
  parsed.set(key, { out: r.stdout, value });
  return value;
}

// ---- the items ----------------------------------------------------------------------------

// Every item now, most urgent first: asks and waiting agents, then problems. These are Tasks'
// "Needs you" and the red counts; a task ready to merge isn't one (it's in Ready: ready()).
export function items() {
  const asks = shared("inbox.asks") ?? [];
  const asking = new Set(asks.map((a) => a.terminal));
  const out = asks.map((a) => ({ key: `ask:${a.id}`, kind: "ask", id: a.id, terminal: a.terminal, at: Number(a.id.split(".")[1]) * 1000 || 0 }));
  const all = terminals();
  forgetUnblocked(all);
  for (const k of all)
    if (k.state === "live" && k.status === "blocked" && !asking.has(k.address))
      out.push({ key: `blocked:${k.address}`, kind: "blocked", terminal: k.address, at: blockedSince(k.address) });
  const tasks = shared("inbox.tasks") ?? [];
  for (const x of tasks) if (x.kind !== "merge" && x.kind !== "asks") out.push({ key: `${x.kind}:${x.machine ?? ""}:${x.folder}:${x.ref}`, ...x });
  for (const p of shared("inbox.provider") ?? []) if (!asking.has(p.terminal)) out.push({ key: `provider:${p.terminal}`, kind: "provider", ...p });
  for (const a of shared("inbox.autos") ?? []) out.push({ key: `auto:${a.machine ?? ""}:${a.id}`, kind: "auto", ...a, at: a.error?.at ?? 0 });
  return out;
}

export const count = () => items().length;

// What waits now, by name: the next-wait key's "nothing" toast keeps those of its moment (next-wait.js), and goes when
// there is one it didn't have.
export const waitKeys = () => [...items().map((x) => x.key),
  ...(shared("inbox.tasks") ?? []).filter((x) => x.kind === "merge" || x.kind === "asks").map((x) => `${x.kind}:${x.machine ?? ""}:${x.folder}:${x.ref}`)];

function dropNothing() {
  const n = (shared(TOASTS) ?? []).find((x) => x.key === NOTHING_TOAST);
  if (!n) return;
  // the panel's own (its list was empty) brings none: those of the first look here
  if (!n.waited) setShared(TOASTS, shared(TOASTS).map((x) => (x === n ? { ...x, waited: waitKeys() } : x)));
  else if (waitKeys().some((k) => !n.waited.includes(k))) dropToast(NOTHING_TOAST);
}

// The tab an item is in, for the words on tabs and spaces: its agent's (where its chat
// shows it, else its pane), or its task's. Task agents have no tab (herdr-task runs them with no
// pane, as hc children of the space's coordinator): theirs is their parent's, else their space's
// coordinator's (labels herdr.task.space, or a task's space).
export function tabOf(item, depth = 0) {
  const up = (address) => (address && depth < 3 ? tabOf({ terminal: address }, depth + 1) : null);
  if (!item.terminal) return item.tab ?? up(coordinatorOf(item.space)?.address);
  const pane = chatOf(item.terminal) ?? panes().find((p) => p.terminal === item.terminal)?.pane;
  const k = terminals().find((x) => x.address === item.terminal);
  const m = String(item.terminal).includes("/") ? item.terminal.split("/")[0] : null;
  const space = k?.labels?.["herdr.task.space"];
  return (pane && panes().find((p) => p.pane === pane)?.tab) || k?.labels?.["herdr.tab"]
    || up(k?.parent) || up(space && coordinatorOf(m ? `${m}/${space}` : space)?.address) || null;
}

// A space's live coordinator ("vm/sp3": on that machine), or null.
function coordinatorOf(space) {
  if (!space) return null;
  const s = String(space), m = s.includes("/") ? s.split("/")[0] : null, id = m ? s.slice(m.length + 1) : s;
  return terminals().find((k) => k.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator")
    && (k.address.includes("/") ? k.address.split("/")[0] : null) === m
    && [k.labels?.["herdr.space"], k.labels?.["herdr.coordinator.space"]].includes(id)) ?? null;
}

// The tasks in Tasks' Ready, for the green counts (beside the red ones).
export const ready = () => (shared("inbox.tasks") ?? []).filter((x) => x.kind === "merge");
export const readyCount = () => ready().length;

// When an agent started waiting: the first time this window saw it so (its tab's last change
// when that is later is no better, so the first sight it is).
const since = new Map();
function blockedSince(address) {
  if (!since.has(address)) since.set(address, Date.now());
  return since.get(address);
}

// Those no longer waiting start over. One pass over one list: a terminals() per waiting agent,
// per waiting agent, took the status bar past Herdr's render time (SHEP-15).
function forgetUnblocked(all) {
  const blocked = new Set(all.filter((k) => k.status === "blocked").map((k) => k.address));
  for (const a of since.keys()) if (!blocked.has(a)) since.delete(a);
}

// ---- going there --------------------------------------------------------------------------

// Shows what needs the person: the Tasks panel on its Active tab (shared "tasks.show").
export function showInbox() {
  setShared("tasks.show", { tab: "active", at: Date.now() });
  run("layout.select", { stack: "panel-body", child: "tasks" });
  run("layout.show", { id: "panel" });
}

// To an agent: its chat if one shows it, else its pane, else Herdr finds it. The lead of the project on screen: its tab here.
export function toAgent(address) {
  if (showLeadHere(address)) return;
  const chat = chatOf(address);
  if (chat) { selectTabOf(chat); run("pane.focus", { pane: chat }); return; }
  // A task worker's thread, open beside its coordinator's chat (mods/chat).
  const thread = Object.entries(shared("chat.threads") ?? {}).find(([p, v]) => v?.terminal === address && panes().some((x) => x.pane === p))?.[0];
  if (thread) { selectTabOf(thread); run("pane.focus", { pane: thread }); return; }
  const p = panes().find((x) => x.terminal === address);
  if (p) { selectTab(p.tab); run("pane.focus", { pane: p.pane }); return; }
  // No pane (a task worker runs without one): peek at its terminal over the tab.
  peekTerminal(address);
}

// A terminal with no pane (a task worker or reviewer, which has no tab by design): its raw
// screen in the task's dialog, on its Terminal tab (lib/task-dialog.js).
export function peekTerminal(terminal, task = null, title = null) {
  void openTaskDialog({ terminal, task, title: title ?? agentInfo(terminal)?.title ?? null }, "term");
}

function selectTab(tab) {
  const s = spaces().find((x) => x.tabs.some((t) => t.id === tab));
  if (s && !s.active) run("space.select", { id: s.id });
  run("tab.select", { id: tab });
}
const selectTabOf = (pane) => { const p = panes().find((x) => x.pane === pane); if (p) selectTab(p.tab); };

// The agents an item is about, for its name and status.
export const agentInfo = (address) => agents().find((a) => a.address === address) ?? null;
export const terminalInfo = (address) => terminals().find((k) => k.address === address) ?? null;
