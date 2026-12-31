// Skepr settings' rows as data: each row's key in ~/.config/skepr/settings.json, its words and its choices, and every
// title, line and button word the window's Settings say (mods/skepr-settings), so the window, the service and the
// web app's Settings say the same. herdr-task reads the file (herdr_task/settings.py: settings_for); its defaults are
// DEFAULTS there and here.
// Shared core: the source is core/settings.js; bin/sync-shared copies it into the mods in lib/COPIES.
import { NAMES, levelName, current, rowFor, menuFor, permAcross, speedName, speedFor } from "./agents.js";
import { SERVE } from "./host.js";

// ---- the frame -------------------------------------------------------------------------------------------------
// The pages, in the window's order. space: true: a space's own settings have it too; "only": a page of a space's settings
// alone (Every space has its row on General); the others are one setting for every space (docs/settings.md says which and why).
export const SECTIONS = [
  { id: "general", title: "General", icon: "layout" },
  { id: "agents", title: "Agents", icon: "bot", space: true },
  { id: "tasks", title: "Tasks", icon: "list-checks", space: true },
  // Everywhere's heartbeat, schedule and events, and a space's own (core/autopilot.js); a space switches it on in its
  // Assistant's header. An experiment: no page until it is turned on (pagesOf)
  { id: "autopilot", title: "Autopilot", icon: "plane", space: true },
  { id: "notify", title: "Notifications", icon: "bell", space: "only" },
  { id: "dictation", title: "Dictation", icon: "mic" },
  { id: "machines", title: "Machines", icon: "network" },
  { id: "web", title: "Phone & web", icon: "globe" },
  { id: "secrets", title: "Secrets", icon: "key", space: true },
];
// The pages a level has: Every space's (space null), or one space's; autopilot: its experiment is on.
export const pagesOf = (space, autopilot) => SECTIONS.filter((s) => (s.id !== "autopilot" || autopilot) && (space ? Boolean(s.space) : s.space !== "only"));
// A page by its id or title, or by what it was called before (older openers, a link kept in a page): its id at that level, or null.
const MOVED = { window: "general", layout: "general", notify: "notify", automations: "tasks", instructions: "agents", web: "web" };
export function pageId(name, space = null) {
  const n = String(name ?? "").trim().toLowerCase();
  const id = SECTIONS.find((s) => s.id === n || s.title.toLowerCase() === n)?.id ?? MOVED[n] ?? null;
  return id === "notify" && !space ? "general" : id;
}
// Each page's rows by key, under their headings, in order. space: rows only one space's page has there. advanced: folded at
// the end. The window draws from this and the service sorts the web app's rows by it (service/settings-pages.ts), so both say
// the same. A key ending in "@" stands for each row that starts with it. Autopilot, Phone & web and Secrets are single lists.
export const PAGES = {
  general: { groups: [
    { title: "Notifications", keys: ["notify", "notify.machine@"] },
    { title: "Left panel and tabs", keys: ["projects.strip", "window.topics"] },
    { title: "Features", keys: ["addon.projects", "addon.artifacts", "addon.voice", "addon.calls", "addon.browser", "addon.autopilot", "addon.insights"] },
    { title: "Privacy", keys: ["addon.usage", "agents.feedback"] },
    { title: "Updates", keys: ["updates.version", "updates.update", "updates.notify"] },
  ] },
  agents: { groups: [
    { title: "Who does the work", keys: ["role.coordinator", "role.worker", "role.reviewer", "backup.agent"] },
    { title: "How they behave", keys: ["window.assistant", "agents.reactions", "agents.suggestions", "agents.comeback"], space: ["agents.feedback"] },
  ] },
  tasks: { groups: [
    { title: "Before a task is done", keys: ["tasks.review", "tasks.proof", "tasks.merge"] },
    { title: "While tasks run", keys: ["tasks.max_running", "tasks.worktrees", "automations.enabled", "tasks.steps"], space: ["tasks.base"] },
  ], advanced: ["tasks.merge_rebase", "tasks.branch", "tasks.archive_after", "tasks.flags"], folded: "merge check, branch names, archive, CLI flags" },
  notify: { groups: [{ title: "", keys: [], space: ["notify"] }] },
  machines: { groups: [{ title: "Every machine", keys: ["machine.hold", "machine.worker_memory", "addon.machines"] }],
    advanced: ["machine.start_memory", "machine.start_disk", "machine.start_load", "machine.overload", "machine.low_priority"],
    folded: "what counts as busy, worker priority" },
};
export const groupKeys = (g, space) => (space ? [...g.keys, ...(g.space ?? [])] : g.keys);
// Folded rows (a page's "advanced"): the heading, and its words on the right, which name the rows that aren't the default, so a
// changed one is noticed without opening it. changed: those rows' titles.
export const ADVANCED = "Advanced";
const lower = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
export const foldWords = (page, changed) => (changed.length ? `Changed: ${changed.map(lower).join(", ")}` : PAGES[page].folded);
// Over the pages: whose settings these are, picked from a list (Every space, then every space by machine).
export const TITLE = "Settings";
export const SPACE_TITLE = "Settings of";
export const EVERYWHERE = "Every space";
export const PICKER = { find: "Find a space…", none: "No space matches.", own: (n) => `${n} of its own` };
// Under the pages, in the window: Herdr's own settings (the web app can't open them).
export const HERDR_SETTINGS = "Herdr settings";
export const THIS_COMPUTER = "This computer";
export const LOCAL = "local";
export const machineLabel = (key) => (key === LOCAL || key == null ? THIS_COMPUTER : key);

// ---- under a row -----------------------------------------------------------------------------------------------
// In a space, only the rows set there say so: "Set for this space · Reset"; for every space, the spaces that set their own.
// On a machine's own rows (Machines › Limits) the same: "Set for this machine · Reset".
export const CHANGED_HERE = "Set for this space";
export const SET_FOR_MACHINE = "Set for this machine";
export const RESET = "Reset";
export const RESET_TIP = (from) => `Back to ${from}'s`;
// where an inherited value comes from: Everywhere, or the machine a value set before still comes from
export const fromWord = (level, key) => (level === "machine" ? machineLabel(key) : EVERYWHERE);
export const spacesOwn = (n) => (n === 1 ? "1 space sets its own" : `${n} spaces set their own`);
export const machinesOwn = (n) => (n === 1 ? "1 machine uses its own" : `${n} machines use their own`);

// ---- Agents ----------------------------------------------------------------------------------------------------
export const ROLES = [
  { id: "coordinator", title: "Assistant", about: "Plans the work and starts tasks.", file: "assistant.md",
    told: "What every Assistant is told first" },
  { id: "worker", title: "Workers", about: "Do one task each.", file: "worker.md", told: "What every worker is told first" },
  { id: "reviewer", title: "Reviewer", about: "Checks a task before it's ready.", file: "reviewer.md",
    told: "What every reviewer is told first" },
];
export const EDIT_INSTRUCTIONS = "Instructions";
// The instructions editor (mods/coordinator's instructions view, over Settings): its note under the text, by role,
// and what it says once a change is in the file.
export const INSTRUCTIONS = {
  title: "Instructions", done: "Done", saved: "Saved.", notSaved: (why) => `Not saved: ${why}`,
  notes: {
    coordinator: "Every Assistant uses this. Repo-specific rules go in the repo's AGENTS.md or CLAUDE.md. Changes apply when an Assistant restarts.",
    worker: "Every worker gets this first. Repo-specific rules go in the repo's AGENTS.md or CLAUDE.md. Changes apply to the next task that starts.",
    reviewer: "Every reviewer gets this first. Repo-specific rules go in the repo's AGENTS.md or CLAUDE.md. Changes apply to the next review.",
    heartbeat: "Autopilot's heartbeat, plain text: an Assistant on Autopilot gets it on every wake. Changes apply from the next wake.",
  },
};
export const USE_OTHER_CLI = "Use other CLI";
export const LOADING_AGENTS = "Loading agents…";
// An unset Reviewer's button: what runs, the other CLI.
export const otherCliWords = (cli) => `Other CLI (${NAMES[cli] ?? cli})`;
export const otherCli = (worker) => (worker === "codex" ? "claude" : "codex");
// Emoji reactions, one row over two saved values: the agents' (herdr-task's reactions.py, agents.reactions; SHEP-42 kept it
// as assistant.reactions, upgradeReactions moves it) and yours (the "reactions" add-on, lib/addons.json: the smiley button).
// Every space's row sets both; a space's own is the agents' alone. The two set differently before: on, and it says who reacts.
export const REACTIONS = { title: "Emoji reactions", about: "You and the agents can react to a message.",
  space: "The agents here react to some of your messages.", onlyYou: "Now only you can react. Switch it off and on for both.", onlyAgents: "Now only the agents react. Switch it off and on for both." };
export const reactionsNow = (agents, person) => ({ on: agents || person, about: agents === person ? REACTIONS.about : person ? REACTIONS.onlyYou : REACTIONS.onlyAgents });
// Suggested next message (SHEP-186): an agent ends its reply with what you would likely say next, shown greyed out in the
// box: Ctrl+Enter sends it, Tab fills it in, typing replaces it. Off: no agent suggests, and none is shown.
export const SUGGESTIONS = { title: "Suggest my next message", about: "Greyed out in the box. Tab fills it in." };
// Your own sessions after a restart (herdr-task's comeback.py, SF-197): a Claude Code you opened in a tab yourself, running
// when the machine went down, is resumed on its conversation. Everywhere's only (agents.comeback, on unless false): Assistants,
// tasks' agents and the projects' leads come back whatever it says.
export const COMEBACK = { title: "Reopen my sessions after a restart", about: "Assistants, tasks and leads always come back.",
  everywhere: "Reopening your sessions is set for every space at once." };
// A settings file's layers (everywhere, machines, spaces) with SHEP-42's assistant.reactions moved to agents.reactions
// (a layer that has both keeps agents'), and Everywhere's star_prompt dropped (the one-time GitHub star card, SHEP-79,
// is gone: SHEP-225). Changes cfg in place and returns it.
export function upgradeReactions(cfg) {
  if (cfg?.everywhere && typeof cfg.everywhere === "object") delete cfg.everywhere.star_prompt;
  const layers = [cfg?.everywhere, ...Object.values(cfg?.machines ?? {}), ...Object.values(cfg?.spaces ?? {})];
  for (const l of layers) {
    const old = l && typeof l === "object" ? l.assistant : null;
    if (!old || typeof old !== "object" || !("reactions" in old)) continue;
    if (typeof old.reactions === "boolean" && typeof l.agents?.reactions !== "boolean") l.agents = { ...(l.agents ?? {}), reactions: old.reactions };
    delete old.reactions;
    if (!Object.keys(old).length) delete l.assistant;
  }
  return cfg;
}
// Feedback offers (herdr-task's feedback.py, SHEP-78): an agent that hits a problem in Skepr itself offers once to
// file it as a GitHub issue on Skepr's own repo, filed only on your yes. Kept as agents.feedback (on unless turned off).
export const FEEDBACK = {
  title: "Report problems with Skepr",
  about: "An agent offers to file an issue. Only with your yes.",
};
// other: the CLI that takes over; worker: the one the workers run
export const BACKUP = { title: "Backup agent", about: (other, worker) => `${short(other)} takes a task over when ${short(worker)} can't go on.` };
const short = (cli) => (cli === "claude" ? "Claude" : NAMES[cli] ?? cli);
// The machines where the other CLI can't take over (herdr-task's check, ~/.local/state/skepr/cli-check.json's machines: this
// computer is ""), in one line. m: the scope's machine ("local" or its name), null for Everywhere (every machine).
export function backupProblem(checks, m, cli) {
  const here = Object.entries(checks ?? {}).filter(([k]) => m === null || k === (m === LOCAL ? "" : m));
  return here.filter(([, c]) => c?.[cli] === "missing" || c?.[cli] === "signed-out")
    .map(([k, c]) => `Can't on ${k || "this computer"}: ${NAMES[cli] ?? cli} is ${c[cli] === "missing" ? "not installed" : "signed out"}.`).join(" ");
}

// The model menu's words (mods/chat-models, settings mode) and its button's: "Opus 5.5 · 1M · High".
// the model list's headings come from core/agents.js modelSections (Pinned, Recent, Models)
export const MODEL_MENU = { reasoning: "Reasoning", fast: "Fast", ultrafast: "Ultrafast", permissions: "Permissions" };
const modelOf = (menus, sel) => menus?.[sel?.agent]?.models?.find((m) => m.id === sel.model) ?? null;
export function modelLabel(menus, sel) {
  const m = modelOf(menus, sel);
  const level = sel?.effort ?? m?.defaultEffort ?? null;
  return [m?.name ?? sel?.model, levelName(level), speedName(sel?.fast)].filter(Boolean).join(" · ") || "Choose a model";
}
// What the agents offer, from each CLI's own settings (agents.js parseDefaults) and which are installed:
// { menus, permDefault, defaults } (defaults: the first installed CLI's own, what an unset role runs).
export function choicesFrom(dflts, installed = { claude: true, codex: true }) {
  const menus = Object.fromEntries(["claude", "codex"].filter((k) => installed[k]).map((k) => [k, menuFor(k, dflts[k])]));
  const permDefault = { claude: dflts.claude?.mode ?? "manual", codex: "auto" };
  const first = menus.claude ? "claude" : Object.keys(menus)[0] ?? "claude";
  const c = current(first, [], {}, dflts[first]);
  const model = rowFor(first, c) ?? menus[first]?.models?.[0]?.id ?? null;
  return { menus, permDefault, defaults: { agent: first, model, effort: c.effort ?? null, fast: false, perm: permDefault[first] } };
}
// What a role's model button starts from: its own choice, else for the Reviewer the other CLI, else the defaults.
export function roleSel(role, own, choices, worker) {
  if (own) return { sel: { ...own }, unset: false };
  const o = otherCli(worker);
  if (role === "reviewer" && choices?.menus?.[o])
    return { sel: { agent: o, model: choices.menus[o].models[0]?.id ?? null, effort: null, fast: false, perm: choices.permDefault?.[o] ?? null }, unset: true };
  return { sel: choices?.defaults ? { ...choices.defaults } : null, unset: true };
}
// What an Assistant's chat starts on before its first message, as its model button says it (the window's chat
// loadChoice, the web's): the choice kept or set (`st`: { agent, model, effort, fast, perm }) when its agent is on
// offer there, else the defaults (the first installed CLI's own).
export function freshSel(st, choices) {
  return st?.agent && choices?.menus?.[st.agent] ? { perm: choices.permDefault?.[st.agent] ?? null, effort: null, fast: false, ...st } : { ...(choices?.defaults ?? {}) };
}
// A model picked in the menu: the effort and speed stay where it has them; another agent brings its own permission
// modes, the nearest to the one chosen (agents.js permAcross).
export function chooseModel(menus, permDefault, sel, agent, id) {
  const m = menus?.[agent]?.models?.find((x) => x.id === id);
  if (!m) return sel;
  const next = { ...sel, agent, model: id };
  if (next.effort && !m.efforts.includes(next.effort)) next.effort = null;
  next.fast = speedFor(m, next.fast);
  if (agent !== sel.agent) {
    next.perm = permAcross(sel.perm, agent, permDefault);
    next.fast = false;
  }
  return next;
}

// ---- Tasks -----------------------------------------------------------------------------------------------------
// One line under each row's title (by its key, section.field).
export const ABOUT = {
  "tasks.review": "Another agent checks the work, and what it finds is fixed.",
  "tasks.review_rounds": "How many times the work may be checked.",
  "tasks.must_fix": "What the agent fixes before it says ready. It lists the rest.",
  "tasks.merge": "",
  "tasks.merge_rebase": "Light: when main moved but none of its new files are the task's, only fast checks run before the merge. Full: the whole check every time.",
  "tasks.proof": "Each task shows real proof of its work.",
  "tasks.max_running": "In one folder. The rest wait their turn.",
  "tasks.archive_after": "They move to Archived, with their chat and summary.",
  "tasks.worktrees": "Its own git worktree and branch.",
  "tasks.steps": "Before it starts, when it starts, finishes, is accepted.",
  "tasks.flags": "Added when a CLI runs a task.",
  "automations.enabled": "Tasks that start by a time or an event.",
};
export const REVIEW = "Review", STEPS = "Steps around a task";
// A row that opens rows beneath it says them in short. Review: "2 rounds · major and up"; the steps: "1 of 4 set"; the flags:
// whose are set. (rounds and must: the two rows' own words.)
export const reviewWords = (rounds, must) => (rounds === "Off" ? "Off" : `${rounds} · ${lower(must)}`);
export const stepsWords = (values) => { const n = values.filter((v) => String(v ?? "").trim()).length; return n ? `${n} of ${values.length} set` : "None set"; };
export const flagsWords = (claude, codex) => [has(claude) && NAMES.claude, has(codex) && NAMES.codex].filter(Boolean).join(", ") || "None";
const has = (w) => Boolean(String(w ?? "").trim()) && w !== FLAGS.none;
// Each a box under its words, saved in tasks.<field>: the shell command run in each new worktree before its agent
// (tasks.setup, #1197: herdr-task runs it, a failure holds the task), then what a task's agent is told to do first
// and last (tasks.start_notes / finish_notes), and the command Herdr runs in the repo once a task is done
// (tasks.accept_command, #1102: herdr-task's after_accept.py). mono: a command, in monospace.
export const NOTES = [
  { id: "setup", field: "setup", mono: true, title: "Before the agent starts",
    about: "A shell command run in each new worktree first. If it fails, the agent doesn't start and the task says why.",
    example: "bun install" },
  { id: "start", field: "start_notes", title: "When a task starts", about: "Steps its agent does before the work.",
    example: "Install packages, copy .env from the main folder" },
  { id: "finish", field: "finish_notes", title: "When a task finishes", about: "Steps its agent does before it says the task is ready.",
    example: "Stop the dev server you started, delete temp files" },
  { id: "accept", field: "accept_command", mono: true, title: "When a task is accepted",
    about: "A command Herdr runs in the repo once it's done, to clean up what it made. $HERDR_TASK_ID, $HERDR_TASK_BRANCH and $HERDR_TASK_WORKTREE say which task.",
    example: "dropdb --if-exists \"test_$HERDR_TASK_ID\"" },
];
export const SAVED = "Saved";
// Base branch, a space's only (tasks.base): checked before it's saved.
export const BASE = {
  title: "Base branch",
  about: "New tasks branch from it and merge into it. Empty: the branch the folder has checked out.",
  empty: (now) => (now ? `Its branch now: ${now}` : "Its current branch"),
  missing: (want) => `There's no branch “${want}” here or on origin.`,
  follows: "the folder's branch",
};
// A branch name git could have (before asking git whether it is there).
export const branchShape = (b) => !/^-|[\s~^:?*[\\]|\.\.|@\{/.test(b);
// Branch names (tasks.branch, #570): a folder's new task branches, Everywhere's or a space's own; herdr-task fills
// it in (settings.py BRANCH_PATTERN, branch_pattern_problem). A task's own --branch wins.
export const BRANCH = {
  title: "Branch names",
  about: "New tasks' branches. {n} is its number, {key} its id (SHEP-4), {slug} its title.",
  pattern: "task/{n}-{slug}",
};
// Extra flags (tasks.claude_flags, tasks.codex_flags, #1222): a CLI's own launch flags for a space's task agents, such
// as --advisor opus. herdr-task checks them (`herdr-task flags`, flags.py: real flags only, none Skepr sets) and
// keeps them one word each (--advisor=opus); a task's own (--flags, --set flags=) replace them.
export const FLAGS = {
  title: "Extra CLI flags",
  rows: [["claude", "Claude Code flags"], ["codex", "Codex flags"]],
  about: (cli) => `Extra flags for ${cli} when it runs a task, as you'd type them. A task can set its own. Empty: what every space has; "none": no extra flags.`,
  example: { claude: "--advisor opus", codex: "--search" },
  none: "none",
};
// Flags as one line, quoted only where a shell needs it: ["--advisor=opus", "--name=a b"] -> --advisor=opus '--name=a b'.
export function flagWords(list) {
  return (Array.isArray(list) ? list : []).map((w) => (/^[\w@%+=:,./-]+$/.test(String(w)) ? String(w) : `'${String(w).replace(/'/g, `'"'"'`)}'`)).join(" ");
}
// Why a Branch names pattern can't be used, or "" (herdr-task's branch_pattern_problem says the same).
export function branchPattern(pattern) {
  const p = String(pattern ?? "").trim();
  if (!p) return "";
  if (!p.includes("{n}") && !p.includes("{key}")) return "Put {n} or {key} in it, so each task's branch is its own.";
  if (/\{(?!(?:n|key|slug)\})[^}]*\}/.test(p)) return "Only {n}, {key} and {slug} can be filled in.";
  const sample = p.replaceAll("{n}", "4").replaceAll("{key}", "ABC-4").replaceAll("{slug}", "fix-login");
  if (/^[-/]|[/.]$|\.lock$|[\s~^:?*[\\]|\.\.|@\{|\/\/|\/\./.test(sample)) return "That isn't a name git allows for a branch.";
  return "";
}

// ---- Notify ----------------------------------------------------------------------------------------------------
export const NOTIFY_TITLE = "Messages from Assistants";
export const NOTIFY_ABOUT = "What reaches you. A task that needs you always alerts.";
export const notifyMachineAbout = (v) => `Its spaces use ${v}.`;

// ---- Secrets ---------------------------------------------------------------------------------------------------
export const SECRETS = {
  about: "Agents use it by name and never see it.",
  asked: "Asked for", add: "Add a secret", addButton: "Add…", cancel: "Cancel", kept: "Kept", name: "Name", value: "Value", for: "For",
  namePlaceholder: "GITHUB_TOKEN", valuePlaceholder: "Paste the value",
  hint: "The same name again replaces it there.",
  save: "Save", saving: "Saving…", loading: "Loading…",
  none: "None. An agent that needs one asks in its chat.",
  give: "Give it", replace: "Replace", remove: "Remove", keep: "Keep",
  machine: "Machine", space: "Space",
  badName: "Name it like an environment variable: letters, digits and _, such as GITHUB_TOKEN.",
  noValue: "Paste the value first.",
  asks: (who, name) => `${who} asks for ${name}`,
  keptNote: (name, where) => `Kept ${name} for ${where}.`,
  removedNote: (name, where) => `Removed ${name} from ${where}.`,
  pasteNew: (name) => `Paste the new value for ${name}.`,
  // Kept on: the machine whose vault every machine's agents and voice calls use (skepr secrets move-to)
  keptOn: "Kept on", keptHere: "This computer", thisOne: "this computer",
  keptAbout: "Every machine gets them from there. Pick an always-on machine.",
  // nobody picked one: they follow Serve from (core/secrets.js followTo)
  sameAsServe: (name) => name,
  sameAbout: "They follow the machine that serves the web app.",
  forNow: (name) => `${name}, for now`,
  following: (to) => `They follow the machine that serves the web app: they move to ${to} on their own, with a backup, once both machines are on.`,
  unreachable: (name) => `Can't reach ${name}, which keeps them: agents on other machines can't get secrets until it's back.`,
  notLinked: "A machine not linked from here keeps them.",
  moveConfirm: (name) => `Keep secrets on ${name}?`,
  moveDetail: (name, from) => `Every secret is copied to ${name}, checked, and then used from there by every machine. ${from} keeps a backup copy; moving them back brings back what was added since.`,
  moveVerb: "Move them",
  moving: (name) => `Moving them to ${name}…`,
  offline: "offline",
};
// A scope in words, for the list and the For picker: "Every space", a machine's name, "Only web".
export const secretWhere = (scope, machine, spaceName) =>
  scope === "space" ? `Only ${spaceName}` : scope === "machine" ? machine || THIS_COMPUTER : EVERYWHERE;

// ---- Machines --------------------------------------------------------------------------------------------------
export const MACHINES = {
  // the one switch over every "busy" limit below (everywhere.machine.hold; on unless false): off, no new task waits for a busy
  // machine. A plan that is used up still holds them (that is not the machine).
  hold: { title: "Hold new tasks when a machine is busy", about: "They start by themselves once it calms down." },
  limits: [
    { field: "start_memory", title: "Memory busy above", about: "New tasks wait while more memory is in use." },
    { field: "start_disk", title: "Disk busy above", about: "Its home or /tmp, whichever is fuller." },
    { field: "start_load", title: "Processor queue above, for 1 minute", about: "A short peak: how many programs want the processor, for each core." },
  ],
  overload: { title: "Processor queue above, for 5 minutes", about: "A long overload: tasks then start again one at a time." },
  low: { title: "Workers run at low priority", about: "Below the Assistant and your apps, and ended first when memory runs out." },
  cap: { title: "Memory for one worker", about: "Over it, a worker is slowed down, not ended." },
  own: { title: "Limits", about: "", same: "Same as every machine", some: (n) => `${n} of its own` },
  old: { title: "Set before for its spaces", about: (names) => `${names.join(", ")}. These still apply to its spaces unless a space sets its own.` },
  home: { title: "Home Assistant", make: "Make home space" },
};
// Processor queue above ("machine.start_load", × cores): its steps, close together where it's calm and quick to reach 6 and
// more; its words; the next step from any value, a kept one between two steps too; and a word back to the value the file
// keeps (null: off; NaN: not one). A page from before SF-199 still sends percents of all cores ("150%": 1.5).
export const LOAD_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 15];
export const loadWord = (v) => (v == null ? "Off" : `${Math.round(Number(v) * 100) / 100}× cores`);
export const loadStep = (v, by) => (by > 0 ? LOAD_STEPS.find((x) => x > v) ?? v : LOAD_STEPS.findLast((x) => x < v) ?? v);
export function loadValue(word) {
  const w = String(word).trim();
  if (!w || /^off$/i.test(w)) return null;
  const v = Number.parseFloat(w) / (w.endsWith("%") ? 100 : 1);
  return v >= LOAD_STEPS[0] && v <= LOAD_STEPS.at(-1) ? v : NaN;
}
// What the old machine scope could hold, as the person knows it.
export const OLD_NAMES = { coordinator: "Assistant", worker: "Workers", reviewer: "Reviewer", backup: "Backup agent",
  automations: "Scheduled tasks", merge: "Merge", merge_rebase: "Check again after a clean rebase", review_rounds: "Review", must_fix: "Must fix", proof: "Proof",
  max_running: "Tasks at once", archive_after: "Archive done tasks after", worktrees: "A copy of the code for each task",
  setup: "Before the agent starts", start_notes: "When a task starts", finish_notes: "When a task finishes", accept_command: "When a task is accepted", base: "Base branch", branch: "Branch names", agents: "Emoji reactions" };
// Home Assistant's line: on or off, and what herdr-task's home round last found there (~/.local/share/skepr/tasks/.home.json).
export function homeAbout(on, st) {
  return !on ? "Off: nobody watches this machine."
    : st?.assistant ? "Watches its disk, load and processes."
    : st?.space ? "Its home Assistant starts when you first write to it."
    : st?.error ? "Couldn't read it now. Trying again every minute."
    : "No home space there.";
}

// ---- General ---------------------------------------------------------------------------------------------------
// On/off switches kept in shared state (on unless false): Name tabs by topic here, Assistant in new spaces on Agents.
export const SWITCHES = [
  { id: "topics", title: "Name tabs by topic", about: "A tab you haven't named shows what its session is about.",
    key: "tabbar.topics" },
  { id: "assistant", title: "Assistant in new spaces", about: "Off: a new space opens with a terminal.",
    key: "coordinator.auto" },
];
// Strip of projects: a row of project chips above the spaces. Shared "projects.strip" (true or false); not set, the left
// panel's own file says it (project_scope in herdr-projects/sidebar.json, off by default: mods/projects-sidebar/strip.js).
export const STRIP = { title: "Strip of projects", about: "A row of projects above the spaces: pick one, the others fold.",
  key: "projects.strip", off: "Needs Projects: turn it on first." };
// Usage log's Delete…, in its row: every machine's log. It asks once more under the row.
export const INSIGHTS = {
  button: "Delete…",
  ask: "Delete the usage log?",
  about: "It is usage.jsonl in ~/.local/state/skepr/service, plain lines you can read. Delete removes it on this computer and on your other machines. While the log is on, it starts again from now.",
  verb: "Delete", keep: "Keep",
  done: "Deleted.",
  missed: (names) => `Deleted here. Not reached: ${names}. Try again when they're online.`,
};
// An add-on's line: its about, and what stops a flip (stop: the titles in the way). experiment: the id of one that is an
// experiment (docs/experiments.md): it has a row only while it is on, so its line says how it comes back.
export function addonAbout(about, now, stop, experiment = null) {
  if (experiment) about = `${about} An experiment: switched off, it leaves this list; skepr experiments on ${experiment} brings it back.`;
  if (!stop.length) return about;
  const one = stop.length === 1, names = stop.join(", ");
  return now ? `${about} ${names} need${one ? "s" : ""} it: turn ${one ? "that" : "them"} off first.`
    : `${about} Needs ${names}: turn ${one ? "it" : "them"} on first.`;
}

// ---- Phone & web -----------------------------------------------------------------------------------------------
export const WEB = { title: "Skepr on the web", link: "Link", copy: "Copy", copied: "Copied", qr: "QR code", phone: "Open it on your phone",
  // the web app switching itself off
  ask: "Turn the web app off?", askAbout: "This page stops working on every device. You can turn it on again only in the Herdr window.", verb: "Turn off", keep: "Keep it on" };
// Remote access (docs/web.md): how this machine's web app is reached from outside. One setting on the machine that
// serves it, kept in the service's remote-access.json (service/access.ts); the web app's and the window's rows read these.
export const REMOTE = {
  title: "Reach it through",
  about: "",
  modes: [["tailscale", "Tailscale"], ["cloudflare", "Cloudflare"], ["off", "Nothing"]],
  word: (mode) => REMOTE.modes.find(([m]) => m === mode)?.[1] ?? "Tailscale",
  offWhy: "Remote access is off: this web app is reachable from no other device.",
  confirm: "Access protects this hostname",
  needsConfirm: "Type exactly: Access protects this hostname",
  notFromHere: "Signed in through Cloudflare you can only turn remote access off. Change the rest on this machine or over Tailscale.",
  ask: (mode) => (mode === "off" ? "Turn remote access off?" : `Reach the web app through ${REMOTE.word(mode)}?`),
  // what stops being served, said before it applies
  stops: (from, to, host) => [
    from === "tailscale" && to !== "tailscale" ? "The Tailscale link stops being served: a page open on it loses the connection, and alerts turned on there open a dead link." : "",
    from === "cloudflare" && to !== "cloudflare" ? `${host} stops being accepted at once, and open pages on it are cut off. Also stop the tunnel on this machine (cloudflared service uninstall).` : "",
    to === "cloudflare" && from !== "cloudflare" ? "Skepr runs no tunnel and can't see Access: set up both first, the Access application before the hostname's DNS record." : "",
    to === "tailscale" && from !== "tailscale" ? "The web app is shared on your tailnet again." : "",
  ].filter(Boolean).join(" "),
  warning: "Without Cloudflare Access in front, anyone on the internet reaches this web app's sign-in check, which is then all that guards a shell on your machines.",
  fields: [["host", "Hostname", "shep.example.com"], ["team", "Team name", "yourteam"], ["aud", "AUD tag", "from the Access application"], ["email", "Your email", "the one the policy allows"]],
  confirmLabel: 'Type "Access protects this hostname" once Access is set up',
  verb: "Apply",
  served: (host) => `On, at ${host} behind Cloudflare Access. Skepr can't see Access from here: run skepr web check-access.`,
  command: "Set it up with: skepr web cloudflare on --host … --team … --aud … --email …",
};

// Phone & web's state line: off (the Web add-on, its switch in the same row), not read yet, no service, or what the service last said (web.json).
// Served from another machine (Serve from, core/host.js): says which; a move under way says that first.
export const webState = (off, loaded, w) => (off ? "Off." : !loaded ? "Reading…"
  : !w ? "Skepr's service isn't running here." : w.serve?.moving ? SERVE.moving(w.serve.moving)
  : w.serve?.host && !w.serve.reachable ? SERVE.unreachable(w.serve.host) : w.why ? w.why
  : w.serve?.host ? SERVE.elsewhere(w.serve.host) : w.remote?.mode === "cloudflare" ? REMOTE.served(w.remote.host) : "On, private to your tailnet.");

// ---- the rows' choices -----------------------------------------------------------------------------------------
export const MERGE = [["ask", "When I accept"], ["checks", "After checks"], ["auto", "Right away"]];
export const MERGE_REBASE = [["light", "Light"], ["full", "Full"]];
export const MUST_FIX = [["blocker", "Blockers"], ["major", "Major and up"], ["minor", "Everything"]];
export const ROUNDS = [[0, "Off"], [1, "1 round"], [2, "2 rounds"], [3, "3 rounds"]];
export const ARCHIVE = [[0, "Off"], [1, "1 day"], [3, "3 days"], [7, "1 week"], [30, "1 month"]];
export const ONOFF = [[true, "On"], [false, "Off"]];
export const OVERLOAD = [[0, "Off"], [15, "15× cores"], [25, "25× cores"], [35, "35× cores"]];

export const DEFAULTS = { tasks: { merge: "ask", merge_rebase: "light", review_rounds: 0, must_fix: "major", max_running: 10, overload: 25, worktrees: true, archive_after: 7, proof: true }, automations: { enabled: true },
  agents: { reactions: true, suggestions: true, feedback: true, comeback: true } };

// [section, field, label, choices | { min, max }]
export const TASK_ROWS = [
  ["tasks", "merge", "Merge", MERGE],
  ["tasks", "merge_rebase", "Check again after a clean rebase", MERGE_REBASE],
  ["tasks", "review_rounds", "Rounds", ROUNDS],
  ["tasks", "must_fix", "Must fix", MUST_FIX],
  ["tasks", "proof", "Proof", ONOFF],
  ["tasks", "max_running", "Tasks at once", { min: 1, max: 10 }],
  ["tasks", "archive_after", "Archive done tasks after", ARCHIVE],
  ["tasks", "worktrees", "A copy of the code for each task", ONOFF],
  ["automations", "enabled", "Scheduled tasks", ONOFF],
];

// A row's value now, Everywhere's (the file's "everywhere" layer, else the default).
export function valueOf(file, section, field) {
  const v = file?.everywhere?.[section]?.[field];
  return v ?? DEFAULTS[section]?.[field] ?? null;
}

// The file with one Everywhere value changed (null: back to the default).
export function withValue(file, section, field, value) {
  const f = JSON.parse(JSON.stringify(file ?? {}));
  f.everywhere ??= {};
  f.everywhere[section] ??= {};
  if (value === null) delete f.everywhere[section][field]; else f.everywhere[section][field] = value;
  return f;
}

// A choice's words for its value, and back.
export const wordFor = (choices, v) => (Array.isArray(choices) ? choices.find(([x]) => x === v)?.[1] ?? String(v) : String(v));
export const valueFor = (choices, word) => (Array.isArray(choices) ? choices.find(([, w]) => w === word)?.[0] : Number(word));
