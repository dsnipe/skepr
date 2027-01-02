// A task as the person sees it: its status (one of seven, as herdr-task shows them), why it needs them, its
// second line, its order in a group, and the words for times. The same rules as herdr-task's task_status(),
// for the Tasks panel (mods/tasks) and the web app alike: what Herdr knows live (a task's agents and their
// status) comes in as arguments, so nothing here reads Herdr.
// Shared core: the source is core/tasks.js; bin/sync-shared copies it into the mods in lib/COPIES.
import { fit, REASONS } from "./needs.js";

// A title on one line (SF-115, as herdr-task's title_line): the first line with words, without its markdown heading
// marks ("# "); "" for none. Tasks added before could hold a whole brief as their title.
export function titleLine(title) {
  for (const x of String(title ?? "").split(/[\r\n\u{2028}\u{2029}]+/u)) {
    const s = x.trim().replace(/^#{1,6}(?=\s|$)/, "").replace(/\s+/g, " ").trim();
    if (s) return s;
  }
  return "";
}

// A task's priority (SF-42, herdr-task --priority), most urgent first, as herdr-task's PRIORITIES; none has no word.
export const PRIORITIES = ["urgent", "high", "medium", "low"];
export const priorityOf = (v) => (PRIORITIES.includes(v) ? v : null);
// Its row's mark: urgent a filled red square, the others this many of 3 bars.
export const priorityBars = (p) => ({ high: 3, medium: 2, low: 1 })[p] ?? 0;

// Goals (SF-62): a task's optional theme of work (herdr-task --goal; with a planner, its group: itsaplan's
// initiative).
// One line, spaces collapsed, as herdr-task keeps it; "" for none. Its key: the name whatever its case.
export const goalName = (v) => String(v ?? "").replace(/[\x00-\x1f\x7f]/g, " ").split(/\s+/).filter(Boolean).join(" ");
// The card it came from is an outsider's (herdr-task outsiders.py): { who, read: "no", "changed" since, "yes" }, else null.
// From a task list (the whole record) or from what the service and `show` say of it (read is a word already).
export function outsiderOf(task) {
  const o = task?.outsider;
  if (!o) return null;
  return { who: String(o.who ?? "somebody"), read: typeof o.read === "string" ? o.read : !o.read ? "no" : o.read.rev === o.rev ? "yes" : "changed" };
}

export const goalKey = (v) => goalName(v).toLowerCase();
// Whether goals are shown: once any task not archived has one.
export const goalsShow = (tasks) => [...tasks].some((t) => !t.archived && goalName(t.goal));
// A goal's progress in words: never "0 of 0".
export const goalWords = (g) => (g.total ? `${g.done} of ${g.total}` : "No tasks yet");
// The row's tag: at most 18 characters.
export const goalTag = (name) => (name.length > 18 ? `${name.slice(0, 17).trimEnd()}…` : name);
// The Tasks scope with a goal narrowing a project: "<bucket>::goal::<goal key>".
export const goalScope = (bucket, key) => `${bucket}::goal::${key}`;
export function splitScope(picked) {
  const at = String(picked ?? "").indexOf("::goal::");
  return at < 0 ? { bucket: String(picked ?? ""), goal: "" } : { bucket: picked.slice(0, at), goal: picked.slice(at + 8) };
}

// An agent's own status, most urgent first.
export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const STATUS = { needs: "Needs you", working: "Working", merging: "Merging", ready: "Ready", queued: "Queued", scheduled: "Scheduled", todo: "To do", done: "Done" };
export const RANK_OF = Object.fromEntries(["needs", "ready", "merging", "working", "queued", "scheduled", "todo", "done"].map((id, i) => [id, i]));
// The list's order: its groups, and the filter row's chips.
// Scheduled (SHEP-38, herdr-task --at/--in): a task that starts by itself at a time, after Queued (it waits longer).
export const ORDER = ["needs", "ready", "merging", "working", "queued", "scheduled", "todo", "done", "automations"];
// How the list can be grouped (the ⋯ menu's Group by; Skepr's GROUP_WORDS). "folder" was Space's old key.
export const GROUP_BY = ["you", "space", "status"];
// A grouping's key: "folder" was Space's; Machine and Machine › Space are gone (SHEP-98): For you.
export const groupBy = (v) => (v === "folder" ? "space" : GROUP_BY.includes(v) ? v : "you");
// The window's grouping now (shared "tasks.group", from its ⋯), For you until chosen. Before SHEP-98
// it was "tasks.groupby", Status split by space by default: Status with Split by space off stays
// Status, Space stays Space, the rest is For you. shared: the window's shared(key).
export const groupNow = (shared) => {
  const v = shared("tasks.group");
  if (v) return groupBy(v);
  const old = shared("tasks.groupby");
  return old === "space" || old === "folder" ? "space" : old === "status" && shared("tasks.split") === false ? "status" : "you";
};

export const machineOf = (address) => (address?.includes("/") ? address.split("/")[0] : null);
// A machine as people read it (the Spaces sidebar's words): its name, or This computer.
export const machineName = (m) => m ?? "This computer";

// An automation set off by another folder's task events (herdr-task auto --from), as its row's second line says it:
// the events, then where they happen ("On merges in vm-b · skepr").
const FROM_EVENTS = { added: "new tasks", ready: "ready tasks", failed: "failures", "needs-you": "tasks that need you", merged: "merges", stalled: "stalls" };
export function fromLine(events, where) {
  const words = (events ?? []).map((e) => FROM_EVENTS[e] ?? e);
  return `On ${words.length && words.length < 3 ? words.join(" or ") : "task events"} in ${where}`;
}

// What an automation's row says of where it is: its machine and space, both whatever the grouping (the Automations
// group sits under no machine or space heading); its machine only when more than one machine has tasks.
export const autoWhere = (machine, space, multi) => [multi ? machine : null, space].filter(Boolean).join(" · ") || null;
// This space (SHEP-72, the filter row's toggle): a task, automation or Needs-you item is a space's when it is on the
// space's machine and either its list's folder is the space's folder, or it was started for that space (the space id
// herdr-task keeps on it: "sp3", or "vm/sp3" once read from another machine). space: { id, machine, folder };
// thing: { machine, folder, space }.
const bareId = (id) => (id == null ? null : String(id).slice(String(id).lastIndexOf("/") + 1));
// all: every open space, so two spaces of one folder aren't mixed up (SF-284): a thing of another open space is that
// space's, whatever its folder.
export function inSpace(space, thing, all = []) {
  if (!space || !thing || (thing.machine ?? null) !== (space.machine ?? null)) return false;
  if (thing.space != null) {
    if (bareId(thing.space) === bareId(space.id)) return true;
    if (spaceById(all, thing.machine, thing.space)) return false;
  }
  return Boolean(thing.folder) && thing.folder === space.folder;
}
const spaceById = (spaces, machine, id) => (id == null ? null
  : spaces.find((s) => (s.machine ?? null) === (machine ?? null) && bareId(s.id) === bareId(id)) ?? null);
// The space a task (or an automation, a Needs-you item) is named and coloured by: its own while open, so a space whose
// folder was renamed keeps its tasks; else the first in its folder; null: no space works there.
export function spaceOfTask(spaces, { machine = null, folder = null, space = null }) {
  return spaceById(spaces, machine, space)
    ?? spaces.find((s) => (s.machine ?? null) === (machine ?? null) && Boolean(folder) && s.folder === folder) ?? null;
}
// A list's task id: HAT-4.
export const refOf = (list, task) => `${list.prefix}-${task.id}`;
// The tasks a task still waits for, as ids "<machine>:<ref>" (this computer: ":HAT-3"): its --after in its own list, and
// another folder's or machine's as herdr-task last read it ("vm-b:WEB-2"; "gone" holds nothing up).
export const tasksById = (list) => new Map((list.tasks ?? []).map((x) => [x.id, x]));
// own: the list's tasksById, when the caller asks for many of its tasks (made once, not once a task: SF-40).
export function afterIds(list, task, machine, own = tasksById(list)) {
  const m = machine ?? "";
  return [
    ...(task.after ?? []).filter((i) => own.has(i) && own.get(i).state !== "done").map((i) => `${m}:${list.prefix}-${i}`),
    ...(task.after_ext ?? []).filter((x) => !["done", "gone"].includes(x.state)).map((x) => (x.ref.includes(":") ? x.ref : `${m}:${x.ref}`)),
  ];
}

// A task's pin key (shared "tasks.pinned"): "<machine, empty here>:<folder>#<id>".
export const taskKey = (list, task) => `${list.machine ?? ""}:${list.folder}#${task.id}`;

// herdr-task's auto_prefix: the initials of the folder name's words (herdr-app-ttt -> HAT, up to
// 5), or a single word's first 4 letters (skepr -> SHEP); at least 2 letters.
export function autoPrefix(folder) {
  const name = String(folder ?? "").split("/").filter(Boolean).pop() ?? "";
  const ws = name.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z]+/).filter(Boolean);
  let p = ws.length > 1 ? ws.map((w) => w[0]).join("").slice(0, 5) : (ws[0] ?? "").slice(0, 4);
  if (p.length < 2) p = ws.join("").length >= 2 ? ws.join("").slice(0, 2) : "TASK";
  return p.toUpperCase();
}

// An agent was started for the task under STARTING_MS ago and hasn't ended (as herdr-task's).
export const STARTING_MS = 90000;
export function starting(task, now = Date.now()) {
  const last = task.agents?.[task.agents.length - 1];
  if (last?.ended) return false;
  const at = Math.max(0, ...[task.started, last?.at, task.review?.at].filter((x) => typeof x === "number"));
  return now - at < STARTING_MS;
}

// A Ready task whose agent took up work again since it said ready (a message in its chat from anyone,
// herdr-task fix or resume) is Working again until its next ready, as herdr-task's busy_again(). Herdr counts an
// agent's finished turns (its terminal's turn): ready keeps, per agent, the turn it is on once the one it said
// ready in has ended (task.ready_turns); working on that turn or a later one is new work. Not while it merges as
// asked, nor a reviewer's turn; a ready said before turns were kept: any work once STARTING_MS have passed.
export const WORKING_AGAIN = "Working again";
export function busyAgain(task, live, now = Date.now()) {
  // #1082: its agent on a turn nobody asked for (a compaction, a toast; herdr-task keeps task.unasked_turn): still Ready.
  if (task.state !== "ready" || task.merge_requested || task.unasked_turn) return false;
  const seen = task.ready_turns;
  if (!seen && now - (task.ready_at ?? 0) < STARTING_MS) return false;
  return live.some((a) => a.status === "working" && a.role !== "reviewer" && (a.turn ?? 0) >= (seen?.[a.address] ?? 0));
}

// A task's attention (failing checks, a conflict, a failed merge) needs the person only while nobody is on it
// (SHEP-8), as herdr-task's on_it(): one of its agents is at work (working, or asking: its question shows), it was
// just handed the problem (herdr-task fix, GitHub news: handed_at) and is starting, or its agent said what it's doing
// (herdr-task status) since the problem came up and that is still fresh (ON_IT_MS, or its own time left if longer):
// an agent waiting on CI in the background is idle to Herdr. Herdr's own words (progress.by) don't count.
export const ON_IT_MS = 30 * 60000;
export function onIt(task, live, now = Date.now()) {
  if (live.some((a) => (a.status === "working" || a.status === "blocked") && a.role !== "reviewer")) return true;
  if (now - (task.handed_at ?? 0) < STARTING_MS) return true;
  const p = task.progress ?? {}, said = p.set ?? 0;
  if (p.by || !live.length || !said || said < (task.attention_at ?? 0)) return false;
  return now - said < Math.max(ON_IT_MS, typeof p.left === "number" ? p.left : 0);
}

// Checks that sit queued on GitHub and don't start (SF-71): herdr-task's attention, which begins with these words
// (github.CHECKS_STUCK). Rows say the words alone; the rest is the detail, and the pull request's checks page the action.
export const CHECKS_STUCK = "Checks not starting";
export function checksStuck(task) {
  if (!String(task?.attention ?? "").startsWith(CHECKS_STUCK)) return null;
  const rest = task.attention.slice(CHECKS_STUCK.length).replace(/^ on GitHub: /, "");
  const url = task.pr?.url;
  // ready: it can still be accepted (GitHub decides whether it merges), so its row keeps Review
  return { detail: rest, url: url ? `${url}/checks` : null, ready: task.state === "ready" };
}

// A short grace before Needs you (SHEP-133), as herdr-task's GRACE_MS: a task often flips to Needs you for a few
// seconds and moves on by itself (its agent ends a turn a moment before it says ready, a background job's notice wakes
// it, a problem is found just before its agent is handed it). So a quiet agent (reply) and a problem Herdr found
// (attention) need the person only once they've lasted GRACE_MS: the agent's own status change (a.since: hc's
// status_ms) or the problem's attention_at says since when. What really asks (a question, a permission: blocked) needs
// the person at once.
export const GRACE_MS = 20000;
// A question its agent put to its Assistant (herdr-task ask --to assistant) is the Assistant's for this long before it
// waits on the person too (herdr-task's ask.ASK_WAIT_MS): Working, saying so, until then.
export const ASK_WAIT_MS = 10 * 60000;
export const ASKED = "Asked the Assistant";
// One of its agents (no reviewer) is working, and began to after `at` (ms; a.since: hc's status_ms). A question it asked
// before that waits on nobody while the turn goes on (SF-80), as herdr-task's back_at_work().
export const backAtWork = (at, live) => Boolean(at) && live.some((a) => a.status === "working" && a.role !== "reviewer" && typeof a.since === "number" && a.since > at);
export const quietSince = (live) => Math.max(0, ...live.map((a) => (typeof a.since === "number" ? a.since : 0)));

// A provider retry's line (herdr-task's retry_line): "Provider overloaded · Retry in 2m".
export function retryLine(r, now = Date.now()) {
  return r.due > now ? `${r.reason} · Retry in ${Math.max(1, Math.ceil((r.due - now) / 60000))}m` : `${r.reason} · Retrying`;
}

// Ready only when the person must act (SHEP-175), as herdr-task's ready_wait(): a task said ready is Ready (and its
// news and alerts) only once the person's Accept is what's left. Not while its pull request's checks still run or
// GitHub works out whether it can merge (task.pr.wait, kept by herdr-task's tick), nor while it merges by itself:
// then it is Working, with what it waits for in a few words. Null when it's the person's.
export function readyWait(task, live = []) {
  if (task.merge_requested && live.length) return "Merging";
  if (task.merge_queued && task.pr) return "In GitHub's merge queue";
  // #743: waits calmly for a review GitHub requires.
  if (task.auto_merge && task.pr && !task.merged) return task.pr.needs_approval ? "Merges once it's approved" : "Merges once its checks pass";
  return task.pr?.wait || null;
}

// Where a task said ready really is, for the Tasks summary (lib/panel-summary.js), from its place(): "merging"
// (readyWait()'s own rules: accepted or merging by itself: its checks, an approval, the merge queue), "waits" (it needs
// the person), "working" (back at work, or sent back to fix), "checks" (GitHub still checks its pull request) or "ready"
// (only the person's Accept is left). Null: not said ready.
export const GITHUB_WAITS = ["Checks running", "Waiting for GitHub"]; // herdr-task's github.py pr_wait()
export function readyIn({ task, live = [], section, why }) {
  if (task.state !== "ready") return null;
  // as place(): what needs the person, then back at work, come before any wait
  if (section === "needs") return "waits";
  if (why === WORKING_AGAIN) return "working";
  if ((task.merge_requested && live.length) || (task.merge_queued && task.pr) || (task.auto_merge && task.pr && !task.merged)) return "merging";
  if (GITHUB_WAITS.includes(task.pr?.wait)) return "checks";
  return section === "working" ? "working" : "ready";
}

// A running task asked to stop for its CLI's usage limit: "Paused for the usage limit until 14:20", until a while
// after the reset, while it is told to go on. As herdr-task's pause.paused_line().
const PAUSE_GRACE_MS = 10 * 60000;
export function pausedLine(task, now = Date.now()) {
  const p = task.state === "running" ? task.limit_pause : null;
  if (!p || p.asks || now >= (p.until ?? 0) + PAUSE_GRACE_MS) return null;
  const d = new Date(p.until), two = (n) => String(n).padStart(2, "0");
  return `Paused for the usage limit until ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// A task's status (its section), why it needs the person, and its live agents. live: its agents now
// ([{ address, status, ... }], only while it runs or is ready); loaded: false while its machine's agents
// aren't known yet; each { address, status, turn, role, since (hc's status_ms: GRACE_MS) }. The same rules as herdr-task's task_status(): its record,
// then its agents' own status.
// helpers: its worker's own helper agents (SHEP-54: a reviewer it started as its hc child), never among live: one at
// work or asking keeps the task Working (its worker waits on it; the worker answers what it asks), else they count not.
export function place(list, task, { live = [], helpers = [], loaded = true, now = Date.now() } = {}) {
  // A problem Herdr just found: the task reads as it would without it until GRACE_MS have passed (settles: when then).
  if (task.attention && ["running", "ready"].includes(task.state) && now - (task.attention_at ?? 0) < GRACE_MS) {
    const p = place(list, { ...task, attention: null }, { live, helpers, loaded, now });
    return { ...p, task, settles: (task.attention_at ?? 0) + GRACE_MS };
  }
  const st = task.state;
  if (!(st === "running" || st === "ready")) live = [];
  const status = live.reduce((s, a) => ((RANK[a.status] ?? 0) > (RANK[s] ?? 0) ? a.status : s), null);
  const busy = live.length && helpers.some((a) => a.status === "working" || a.status === "blocked");
  const states = [...live.map((a) => a.status), ...(busy ? ["working"] : [])];
  let section = ["todo", "queued", "scheduled", "done"].includes(st) ? st : null, needs = null, why = null, settles = 0;
  const need = (kind, text) => { section = "needs"; needs = kind; why = text; };
  // what the planner board asks of a task (herdr-task's planner/board.py): the person's yes or no
  const asked = task.planner?.ask && !task.planner.ask.answer ? task.planner.ask : null;
  if (section) {
    if (asked) { need("board", asked.text); return { list, task, live, status, section, needs, why }; }
    // the planner link's note on a task not started (as herdr-task's task_status)
    if (task.plan_note && (st === "todo" || st === "queued")) need("planner", task.plan_note.text);
    return { list, task, live, status, section, needs, why };
  }
  // Cut off by its model's provider (herdr-task tick): Working while Herdr waits to tell it to
  // carry on ("Provider overloaded · Retry in 2m"); Needs you once the tries are used up.
  const retry = st === "running" && task.retry && live.some((a) => a.address === task.retry.address) && !states.includes("blocked") ? task.retry : null;
  // Something Herdr found that only the person can sort out: failing checks, a conflict; while its agent is on it
  // (onIt()), Working with its agent's own line.
  const fixing = task.attention && onIt(task, live, now);
  if (task.attention && !fixing) need("attention", checksStuck(task) ? CHECKS_STUCK : task.attention);
  else if (retry?.over) need("provider", retry.reason);
  else if (retry) { section = "working"; why = retryLine(retry, now); }
  // Why it waits: herdr-task's words (its agent's own status line, its question or last words),
  // kept on the task by its scheduler (task.waits), else the standard reason.
  else if (states.includes("blocked")) need("asks", task.waits ?? REASONS.question);
  // Claude Code's folder-trust dialog (#755): its agent reports no status while it shows; herdr-task's scheduler read
  // it off the screen (task.trust_ask: that agent's address).
  else if (task.trust_ask && live.some((a) => a.address === task.trust_ask && !a.status)) need("asks", task.waits ?? REASONS.trust);
  else if (asked) need("board", asked.text);
  // The planner link's note (as herdr-task's task_status): the issue moved by hand, or its words changed after the start.
  else if (task.plan_note && st === "running") need("planner", task.plan_note.text);
  // #995: its question or permission waits on the chat's card while its agent reads working (Codex, until its hook
  // returns): herdr-task's scheduler saw the card's request (task.held_ask: that agent's address).
  else if (task.held_ask && live.some((a) => a.address === task.held_ask)) need("asks", task.waits ?? REASONS.question);
  // A question to the Assistant is Working for ASK_WAIT_MS, but never a request for one more round (SF-75: only the person
  // can say yes to it). Out of review rounds (herdr-task's review_out: ready refused): quiet, it waits on its Assistant's review-more, at
  // once, never Working on a problem it had been on (#1040: a conflict it fixed by merging the base).
  else if (task.ask && live.length && task.ask.to === "assistant" && task.ask.want !== "review-more" && now - (task.ask.at ?? 0) < ASK_WAIT_MS) { section = "working"; why = ASKED; settles = task.ask.at + ASK_WAIT_MS; }
  else if (task.ask && live.length && (st !== "running" || task.ask.want === "review-more" || task.review_out || !backAtWork(task.ask.at, live))) need(task.ask.want === "review-more" || task.review_out ? "review" : "question", task.waits ?? fit(task.ask.text));
  else if (st === "running" && task.review_out && live.length && !live.some((a) => a.status === "working" && a.role !== "reviewer")) need("review", task.waits ?? "Out of review rounds");
  // Back at work after it said ready: no Accept until it says ready again.
  else if (busyAgain(task, live, now)) { section = "working"; why = WORKING_AGAIN; }
  else if (fixing) { section = "working"; why = st === "ready" ? WORKING_AGAIN : null; }
  // Its worker merging it asked something no one answered (SF-90, herdr-task's merge_question(): its scheduler keeps
  // needs_kind "reply" and the question's words on the task): the person's, never "Merging".
  else if (st === "ready" && task.merge_requested && task.needs_kind === "reply" && live.length && !busy && !live.some((a) => a.status === "working")) need("reply", task.waits ?? REASONS.reply);
  else if (st === "ready") {
    // Nothing for the person yet (SHEP-175, readyWait()): Working, with what it waits for.
    const wait = readyWait(task, live);
    section = wait ? "working" : "ready";
    if (wait) why = wait;
    // Said ready but not at rest yet (SHEP-148, herdr-task's not_at_rest()): still at work in the turn it said ready
    // in, or its own work still running (a background job, a Monitor, a helper: task.own_work, kept by its scheduler).
    // Working until it is, and only then Ready.
    if (section === "ready" && live.length && (busy || task.own_work || (!task.unasked_turn && live.some((a) => a.status === "working" && a.role !== "reviewer")))) section = "working";
  }
  // Its agents' terminals aren't known yet (the machine is loading): no verdict yet.
  else if (states.some((x) => x !== "idle" && x !== "done") || (!live.length && !loaded)) section = "working";
  // Just started (herdr-task's starting()): its terminal still runs the shell that starts the
  // agent, or the agent is idle before its first message lands.
  else if (starting(task, now)) section = "working";
  // Quiet, but on its own background work (SHEP-53, herdr-task's own_work()): a background shell or
  // Monitor still running, or its fresh status line says it waits on CI or a review. Kept on the task
  // by its scheduler (task.own_work); Working, with its own status line.
  else if (live.length && task.own_work && st === "running") section = "working";
  // Asked to stop for the usage limit (SF-54): quiet until the window resets is not a reply owed (herdr-task's pause.py).
  else if (live.length && pausedLine(task, now)) { section = "working"; why = pausedLine(task, now); settles = task.limit_pause.until + PAUSE_GRACE_MS; }
  // Just gone quiet: still Working for GRACE_MS (settles: when it would need the person).
  else if (live.length && quietSince(live) && now - quietSince(live) < GRACE_MS) { section = "working"; settles = quietSince(live) + GRACE_MS; }
  // Quiet without saying ready (herdr-task ready): alive, it ended its turn (on what: task.waits);
  // its process gone, the agent stopped.
  else if (live.length) need("reply", task.waits ?? REASONS.reply);
  else need("stopped", REASONS.stopped);
  return { list, task, live, status, section, needs, why, ...(settles ? { settles } : {}) };
}

// Needs-you items about a task (check, stopped, waiting) that the task's own status has moved past. The
// inbox is read from herdr-task every 20 s, the lists as they change: when a task reads otherwise now (Done,
// Working, Queued, ...), its item is stale and its row shows the task's real status. truth: Map of
// "<machine>:<folder>:<ref>" (the key an item has) -> its place() result, every task, archived ones too.
// An item with no list read for its task (another machine not loaded) is kept.
const TASK_ITEMS = new Set(["check", "stopped", "waiting"]);
export function holdingItems(items, truth) {
  return items.filter((x) => {
    if (!TASK_ITEMS.has(x.kind) || !x.ref || !x.folder) return true;
    const p = truth.get(`${x.machine ?? ""}:${x.folder}:${x.ref}`);
    return !p || p.section === "needs";
  });
}

// The queued tasks of its list that get a slot before this one (herdr-task's "position", else as they joined): not
// those held by another task.
// The queued tasks not held by another are found once per byId (the caller's per-list map, made again when the list may
// have changed: SF-127), not once per queued task asking.
const FREE_QUEUED = new WeakMap();
const orderKey = (t) => [t.position ?? Infinity, t.queued_at ?? 0, t.id];
const orderBefore = (a, b) => { const x = orderKey(a), y = orderKey(b); const i = x.findIndex((v, k) => v !== y[k]); return i >= 0 && x[i] < y[i]; };
function queuedAhead(list, task, byId) {
  let free = FREE_QUEUED.get(byId);
  if (!free) {
    // sorted once, so each asking is a binary search (not a pass over every queued task)
    free = list.tasks.filter((t) => t.state === "queued" && !t.archived && !afterIds(list, t, list.machine, byId).length)
      .sort((a, b) => (orderBefore(a, b) ? -1 : orderBefore(b, a) ? 1 : 0));
    FREE_QUEUED.set(byId, free);
  }
  let lo = 0, hi = free.length; // how many come before this one
  while (lo < hi) { const m = (lo + hi) >> 1; if (orderBefore(free[m], task)) lo = m + 1; else hi = m; }
  return lo;
}

// Why a queued task waits: the tasks it comes after that aren't done, else the folder is full.
// running: how many of the list's tasks run with a live agent now.
export function queueReason(list, task, running, byId = tasksById(list)) {
  const wait = (task.after ?? []).filter((i) => byId.has(i) && byId.get(i).state !== "done");
  // Another folder's or machine's task (herdr-task --after WEB-2, vm-b:HAT-12): its state as
  // herdr-task last read it ("gone": removed, it holds nothing up).
  const ext = (task.after_ext ?? []).filter((x) => !["done", "gone"].includes(x.state)).map((x) => x.ref);
  if (wait.length || ext.length) return `after ${[...wait.map((i) => refOf(list, { id: i })), ...ext].join(", ")}`;
  // Its list is full: how many queued for a slot start before it (SF-59). Else its machine too busy (herdr-task tick's
  // "held": "vm-a's memory is 92% full", HERD-40).
  if (running >= (list.config?.max_running ?? 10)) {
    const ahead = queuedAhead(list, task, byId);
    return ahead ? `full · ${ahead} ahead` : "full · next";
  }
  return task.held ? `Waits: ${task.held}` : "Starts soon";
}

// Minutes left show from the agent's very first estimate on: a rough guess beats none (DECISIONS.md,
// SHEP-13). Herdr never shows more than the agent said.
export const estimated = (p) => typeof p?.left === "number";

// What a task's agent last said (herdr-task status), as shown: { text, done, left (minutes), paused };
// none once it's ready or waits for a go or other tasks. Its minutes count down while it works and
// stop while it waits on the person (herdr-task notes when: progress.paused_at). own: the progress an
// agent reports itself (OSC 7501: { pct, msg }), which gives the % done, and its message is the line
// until it says one through herdr-task status.
export function reportOf(task, section, own = null, now = Date.now()) {
  const p = task.progress;
  if (task.state !== "running" || !["working", "needs"].includes(section)) return null;
  const text = p?.text || own?.msg || null;
  if (!text && !own) return null;
  const done = own ? own.pct : p?.done ?? null;
  let left = null;
  if (estimated(p)) {
    const rem = Math.max(0, p.left - ((p.paused_at ?? now) - (p.at ?? now)));
    left = rem < 60000 ? 0 : Math.ceil(rem / 60000);
  }
  return { text, done, left, paused: section === "needs" };
}

// Sort within a section: the newest activity first; to do in the order they were added.
export function order(section) {
  // Scheduled: the next to start first.
  if (section === "scheduled") return (a, b) => (a.task.scheduled_for ?? 0) - (b.task.scheduled_for ?? 0);
  if (section === "todo") return (a, b) => a.task.id - b.task.id;
  if (section === "done") return (a, b) => (b.task.done_at ?? 0) - (a.task.done_at ?? 0);
  return (a, b) => (b.task.ready_at ?? b.task.started ?? 0) - (a.task.ready_at ?? a.task.started ?? 0);
}

// Whether every word typed is in one of these, any case (Skepr's matches(): its lists' filters).
// The words typed are read once, not once a row (a list calls this for every row in one render).
let asked, words = [];
export function matches(q, ...fields) {
  if (q !== asked) [asked, words] = [q, String(q).toLowerCase().split(/\s+/).filter(Boolean)];
  const all = fields.filter((f) => f != null && f !== "").join(" ").toLowerCase();
  return words.every((w) => all.includes(w));
}

// "9:00" today, "Tue 9:00" this week, else "Nov 12 9:00".
export function day(ms, now = Date.now()) {
  const d = new Date(ms), today = new Date(now);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === today.toDateString()) return hm;
  // Within the week: its day; further: its date ("Nov 12").
  if (Math.abs(ms - now) < 6 * 86400000) return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${hm}`;
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getDate()} ${hm}`;
}

export function ago(ms, suffix = true, now = Date.now()) {
  const m = Math.floor((now - ms) / 60000);
  const s = m < 1 ? "<1m" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
  return suffix ? (m < 1 ? "just now" : `${s} ago`) : s;
}

// Every second line starts with a capital ("After HERD-14"), an agent's own words too; a word
// already in mixed case ("iOS") is left as it is.
export const capital = (s) => (/^[a-z](?![A-Z])/.test(String(s)) ? s[0].toUpperCase() + s.slice(1) : s);

// Time left, as Skepr writes it short under a working row's glyph: "6m", "<1m", "2h".
export const short = (n) => (n < 1 ? "<1m" : n < 60 ? `${n}m` : `${Math.round(n / 60)}h`);

// A working agent that has made no tool call for a while (SF-52): herdr-task keeps `quiet: { since, slept }` while its
// session log says so (since: its last tool call or result, slept: ms the machine slept after it, which don't count).
// -> whole minutes quiet (3 or more), else null. Only a working task's.
export const QUIET_MIN = 3;
export function quietMins(task, now = Date.now()) {
  const q = task?.quiet;
  if (!q || task.state !== "running" || task.limit_pause || typeof q.since !== "number") return null;
  const m = Math.floor((now - q.since - (q.slept ?? 0)) / 60000);
  return m >= QUIET_MIN ? m : null;
}
export const quietWords = (task, now = Date.now()) => { const m = quietMins(task, now); return m == null ? null : `Quiet ${m} m`; };

// How long, as the turn summary says it: "45 s", "4 m 10 s", "2 h 5 m".
export function spanWords(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} m ${s % 60} s` : `${m} m`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${Math.floor(m / 60)} h`;
}

// The summary of the agent's last turn (herdr-task's activity.py: turn { ms, tools, errors }), read from its log:
// "4 m 10 s, 12 tools, 1 error". null while there is none.
export function turnWords(turn) {
  if (!turn || typeof turn.ms !== "number") return null;
  const n = (k, one, many) => (k === 1 ? `1 ${one}` : `${k} ${many}`);
  const tools = turn.tools ?? 0, errors = turn.errors ?? 0;
  return [spanWords(turn.ms), n(tools, "tool", "tools"), errors ? n(errors, "error", "errors") : "no errors"].join(", ");
}

// A row's second line, as Skepr's: Needs you and Merging, why; Working, why or what its agent says it's
// doing (w: reportOf); Queued, what it waits for (queued: queueReason's words); Ready, since when.
export function secondLine(p, w, queued = null, now = Date.now()) {
  const { section } = p;
  return section === "needs" || section === "merging" ? p.why : section === "working" ? p.why ?? w?.text ?? null
    : section === "queued" ? queued
    : section === "scheduled" ? startsLine(p.task.scheduled_for, now)
    : section === "ready" ? p.task.plan_note?.text ?? (p.task.ready_at ? `Ready ${ago(p.task.ready_at, true, now)}` : "Ready to accept")
    : section === "done" ? acceptLine(p.task) : null;
}

// A Done task whose space's "When a task is accepted" command failed (herdr-task's after_accept.py): said on its row.
// The task stays Done; its Assistant is told too.
export function acceptLine(task) {
  const aa = task.after_accept;
  if (aa?.state !== "failed") return null;
  const last = String(aa.tail ?? "").trim().split("\n").pop();
  return `Cleanup failed${"code" in aa && aa.code == null ? ": still running after 10 min" : aa.code != null ? ` (exit ${aa.code})` : ""}${last ? `: ${last.slice(0, 200)}` : ""}`;
}

// The minutes left under a working row's dot ("6m"), once its agent gave them; a scheduled one's time until it starts
// ("6h", "2d"), under its clock.
export const leftOf = (p, w, now = Date.now()) => (p.section === "scheduled" ? untilShort(p.task.scheduled_for, now)
  : p.section === "working" && !p.why && w?.left != null ? short(w.left) : null);

// ---- Scheduled (SHEP-38) ----------------------------------------------------------------------------------------
// herdr-task's when.py words: "Today 18:00", "Tomorrow 9:00", "Fri 9:00" this week, else "Nov 20 9:00".
export function startsAt(ms, now = Date.now()) {
  const d = new Date(ms), n = new Date(now);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
  if (days === 0) return `Today ${hm}`;
  if (days === 1) return `Tomorrow ${hm}`;
  if (days > 1 && days < 7) return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${hm}`;
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getDate()} ${hm}`;
}
// Until it starts, as few letters as fit under a dot: "45m", "6h", "2d"; "now" once due (the next tick starts it).
export function untilShort(ms, now = Date.now()) {
  if (typeof ms !== "number") return null;
  const m = Math.ceil((ms - now) / 60000);
  return m <= 0 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}
// A scheduled row's second line: "Starts Today 18:00"; "Starts now" once due.
export const startsLine = (ms, now = Date.now()) => (typeof ms !== "number" ? "Scheduled" : ms <= now ? "Starts now" : `Starts ${startsAt(ms, now)}`);
// A space's colour in the sidebar (shared "space.colors", mods/spaces-chat) as hex, a palette name or a hex; else null.
// Tasks' scope menu shows it for a space in no project (SF-41).
const SPACE_MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
export const spaceColour = (c) => (typeof c === "string" && c.startsWith("#") ? c : SPACE_MARK[c] ?? null);
