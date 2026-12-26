// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// The spaces list: nested worktrees and the projects as groups.
// Repository facts follow each space's first terminal.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Popover } from "gpui-base";
import {
  spaces,
  agents,
  terminals,
  focused,
  machines,
  panes,
  run,
  openOverlay,
  hc,
  theme,
  shared,
  setShared,
  window,
  layout,
  readTextFile,
  appHome,
  home,
  settings as appSettings,
} from "herdr";
import { on } from "../addons.js";
import { startPolling } from "../machines.js";
import { leadMarks, leadKey } from "../lead-icons.js";
import { leadSeats } from "../project-lead.js";
import { dirs } from "../dirs.js";
import { projectDrop } from "../project-drag.js";
import { projectGroups, soloProjects, leadTabs, parseFolded, toggleFolded, groupSummary, indexSpaceRows, pinMarks, goneSummary, windowAliases, recordedSpaces } from "../project-groups.js";
import { headerModel, inboxCount, inboxOldest, inboxSlugs, leadIn, newsStale, windowSessions } from "../project-header.js";
import { LEADS } from "../core/roles.js";
import { WaitsFeed, countByProject, countInSpaces } from "../waits.js";
import { Once } from "../once.js";
import { projectStatus } from "../project-menu.js";
import { closedEntries, leadEntry } from "../project-pick.js";
import { MenuRunner, openLead, openProjectMenu } from "./project-menu.js";
import { openLeadPick, openNewProject, openPlan } from "./project-dialogs.js";
import { spaceFolder, checkoutKey, readCheckout } from "../git/checkouts.js";
import { DEFAULTS, readSettings } from "../settings.js";
import { colourHex, lineColour, pickedColour, regionFill } from "../project-colour.js";
import { stripChips, scopeOf, picked, keyTarget, touchRecent, parseRecent, scopePlan, lineText, menuProjects, ringLetters, SIZES as SCOPE } from "../project-scope.js";
import { findNode } from "./find-node.js";
import { TEXT, Icon, IconButton, Badge, Rail, Chip, Ring, CountPill, Dot, MenuLabel } from "./ui.js";
import { Agents, SLIM } from "./agents.js";
import { openHidden, spaceArrow, spokenBy } from "../session-row.js";
import { calm } from "../look.js";
import { railMark } from "../rail-mark.js";
import { stateMark } from "../state-mark.js";
import { every, go } from "../repeat.js";
import { groupWord, sessionWord, toneHex, waits as waitsOn } from "../core/session-state.js";

const rowHeight = ({ tree }) => (tree ? 28 : 30);
// Calm look (SF-226): how far right the rows of a project start. The space on the left is where its line runs.
const STEP = 15;
// The Projects add-on's switch (SB-50). Off, the sidebar knows no project. Asked at each draw, so a flip shows at once.
const projectsOn = () => on("projects");
const REOPENED_HINT = "reopened, not saved yet"; // projects.json still has the old id: hp project repair writes the new one
// The window's theme is dark unless Herdr's settings say `dark: false` (as every mod's ui.js reads it): the project colours differ.
const darkTheme = () => {
  try {
    return appSettings()?.dark !== false;
  } catch {
    return true;
  }
};

// How soon a place whose git could not be asked is asked again, while it is in view.
const GIT_RETRY_MS = 15000;
// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const AVATAR_COLORS = {
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

// A space speaks up only when something in it needs you.
function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

function tone(t, status) {
  return t[status] ?? t.unknown;
}

// Tasks on one project's Waits on you (SF-160): the panel picks the project and opens its rows.
function openWaits(project) {
  const at = Date.now();
  setShared("tasks.view", "list");
  setShared("tasks.scope", `p:${project}`);
  setShared("tasks.scopereq", { at, waits: `p:${project}` });
  run("layout.select", { stack: "panel-body", child: "tasks" });
  run("layout.select", { stack: "tasks", child: "tasks-list" });
  run("layout.show", { id: "panel" });
}

// New space: the New space dialog (mods/newspace) asks where, then makes the space. The tab bar (tabs-tasks)
// opens it: it knows how tall to make it. `machine` null: this computer.
function newSpace(machine) {
  setShared("newspace.on", { machine: machine ?? null, at: Date.now() });
  run("tabs-tasks.newspace-on");
}

export class Spaces {
  // ── Lifecycle and refresh scheduling ──────────────────────────────────────

  init(_props, cx) {
    this.settings = DEFAULTS; // sidebar.json over the defaults, read with projects.json (readLeads)
    this.settingsProblems = "";
    // Repository caches are keyed by [machine, folder], so equal paths on
    // different machines cannot share Git state. null means not a repo.
    this.git = Object.create(null);
    this.checked = {}; // Checkout key -> last Git read time.
    this.unsure = new Set(); // Transient failures, eligible for retry.
    this.pending = new Set(); // Deduplicated queue for the single Git reader.
    // Each can't stick (once.js): a git step has two calls of 30 s, projects.json's read a few.
    this.gitOnce = new Once(75000);
    this.leadsOnce = new Once(45000);

    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // Space ID -> checkout key at the previous refresh.
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    // A project's header being dragged (SB-40..43): { project, machine, over: canonical id of the row under the pointer, moved, models: { machine: the rows for the drop } }.
    this.dragProject = null;
    this.suppressClick = false; // the release that ended a drag is not a click on the header
    this.machines = [];
    // Spaces closed like folders (lists view): their sessions hide, a count and a dot stay.
    this.closed = new Set();
    try {
      this.closed = new Set(JSON.parse(localStorage.getItem("spaces.closed") ?? "[]"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    // Calm look: the spaces whose arrow opened them (see `listed`). A list of its own: the folders' stays for the switch off.
    this.opened = new Set();
    try {
      this.opened = new Set(JSON.parse(localStorage.getItem("spaces.opened") ?? "[]"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.tagged = false; // machine_tags is in force for the last drawing (SB-57)
    this.folded = new Set();
    try {
      this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.refreshMachines(cx);
    every(cx, 15000, (cx) => this.refreshMachines(cx));
    // Each machine's health and plan limits (machines.js), read every 45 s / 2 min: the chats' plan meters show these
    // numbers, and in this layout no other sidebar reads them (SF-119).
    startPolling(cx);
    // What projects.json said when last read; the views ask `leads` and `projectsText`, which are empty while the add-on is off.
    this.file = { leads: {}, text: "" }; // leads: canonical lead space id -> { tab, icon, project, bound }; text: "" = nothing usable, no groups
    this.news = {}; // project slug -> { count, oldest } of the digests that wait in its tab lead's inbox (contract section 9)
    // What waits on the person (SF-160): the number on a project's row, chip and avatar.
    this.feed = new WaitsFeed();
    this.feed.start(cx, (cx) => cx.notify(), projectsOn);
    this.waitsCache = null;
    this.headLeads = new Map(); // lead space id -> its header's model, for the headers of the current draw that stand for a lead
    this.aliases = {}; // open canonical id -> the recorded one it was reopened as, for the current draw (space-identity.js)
    this.projectFolded = [];
    try {
      this.projectFolded = parseFolded(localStorage.getItem("projects.folded"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    // The project scope (project_scope, SB-52): the picked project's slug, kept per window like the lists' tab; what the person opened or
    // closed for the moment under it (reset at every change of scope); the projects used most recently, for the strip's rings.
    this.scopeSaved = null;
    this.recent = [];
    try {
      this.scopeSaved = localStorage.getItem("lists.scope") || null;
      this.recent = parseRecent(localStorage.getItem("lists.scope.recent"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.moment = { flipped: [], line: false };
    this.moreOpen = false; // the "+N" menu
    this.moreFocus = cx.focus_handle?.() ?? null;
    this.moreFilter = null;
    this.readLeads(cx);
    every(cx, 5000, (cx) => this.readLeads(cx));
    this.hovered = null; // the project whose header the pointer is on: it shows the menu's "…"
    new MenuRunner(
      (cx) => this.readLeads(cx),
      (name, cx) => this.scopeKey(name, cx),
    ).start(cx);
    // A git call, on another machine a process there: only when its answer could have changed (see `due`).
    every(cx, 250, (cx) => this.checkNew(cx));
  }

  // The person's settings, ~/.config/herdr-projects/sidebar.json: a missing or broken file is the defaults, told in the
  // console once (`hp doctor` tells the person). Never throws.
  // Which session each lead is (.leads.json); null: no such file, or it could not be read.
  async readKept() {
    try {
      return await readTextFile(`${dirs().tasks}/.leads.json`);
    } catch {
      return null;
    }
  }

  async readSettingsFile() {
    let read;
    try {
      read = readSettings(await readTextFile(`${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/sidebar.json`));
    } catch {
      read = { settings: DEFAULTS, problems: ["it could not be read"] };
    }
    const told = read.problems.join("; ");
    if (told && told !== this.settingsProblems) console.warn(`projects-sidebar: sidebar.json: ${told}`);
    this.settingsProblems = told;
    return read.settings;
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    this.updateColors(sp);
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const ps = panes();
    this.publishParents(sp, ps);
    this.publishLeads();
    const due = this.due(now, sp, ps);
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose repository could have changed: new ones (a new space, a cd), one that
  // got a branch, where a command or an agent's turn just ended, those on a machine that
  // is back, and the ones whose git could not be asked.
  due(now, spaceList, paneList) {
    const places = Object.create(null);
    for (const space of spaceList) places[space.id] = checkoutKey(space, paneList);
    const used = new Set(Object.values(places).filter((key) => JSON.parse(key)[1]));
    const due = new Set([...used].filter((key) => !(key in this.git)));

    this.addNewRepos(due, now, spaceList, paneList, places);
    this.addRevisited(due, places, used);
    this.addFinishedWork(due, spaceList, paneList, places, used);
    this.addReconnected(due, used);
    this.addRetries(due, now, used);
    return due;
  }

  // Branch names arrive live from Herdr: one for a place read as "not a repository"
  // means it has become one.
  addNewRepos(due, now, spaceList, paneList, places) {
    for (const space of spaceList) {
      const key = places[space.id];
      const folder = spaceFolder(space, paneList);
      const tabIDs = new Set((space.tabs ?? []).map((tab) => tab.id));
      const branch = paneList.find((pane) => tabIDs.has(pane.tab) && pane.cwd === folder)?.branch;
      const stale = branch && !this.unsure.has(key) && this.git[key] === null;
      if (stale && now - (this.checked[key] ?? 0) > 1000) due.add(key);
    }
  }

  // A space that is new at a folder, or back at one, gets a fresh read: what is kept for
  // it may be from another repository that had this path.
  addRevisited(due, places, used) {
    for (const [id, key] of Object.entries(places)) {
      if (this.at[id] !== key && used.has(key)) due.add(key);
    }
    this.at = places;
  }

  // A completed command may have changed the repository, and its sibling worktrees with it.
  addFinishedWork(due, spaceList, paneList, places, used) {
    const spaceByTab = {};
    for (const space of spaceList) {
      for (const tab of space.tabs ?? []) spaceByTab[tab.id] = space;
    }
    const busy = {};
    for (const pane of paneList) {
      if (!pane.terminal || !spaceByTab[pane.tab]) continue;
      busy[pane.pane] = pane.status === "working" || !(pane.program?.shell || pane.program?.agent);
      if (this.busy[pane.pane] && !busy[pane.pane]) {
        const key = places[spaceByTab[pane.tab].id];
        this.sameRepo(key, used).forEach((k) => due.add(k));
      }
    }
    this.busy = busy;
  }

  addReconnected(due, used) {
    for (const machine of machines()) {
      const ready = machine.layout === "ready";
      if (ready && this.ready[machine.name] === false) {
        for (const key of used) if (JSON.parse(key)[0] === machine.name) due.add(key);
      }
      this.ready[machine.name] = ready;
    }
  }

  addRetries(due, now, used) {
    if (!window().active) return;
    for (const key of used) {
      const shown = this.tagged || !this.folded.has(JSON.parse(key)[0]);
      if (this.unsure.has(key) && shown && now - (this.checked[key] ?? 0) > GIT_RETRY_MS) due.add(key);
    }
  }

  // `key` and the other places in its repo.
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    return go(cx, async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0)
          this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
      } catch {
        // Keep the last machine list if core is temporarily unavailable.
      }
      cx.notify();
    });
  }

  // The project lead icons: ~/.config/herdr-projects/projects.json, read at most once per
  // 5 s (see lead-icons.js). Any failure leaves {} and the sidebar draws as before. With it, the lead inboxes of the projects
  // whose lead is a tab (project-header.js): a missing or unreadable one is no news. Which session each of those leads is
  // (project-lead.js), from the task store's own file. And the settings (sidebar.json).
  readLeads(cx) {
    const n = this.leadsOnce.take();
    if (!n) return;
    return go(cx, async (cx) => {
      let icons = {};
      let text = "";
      const news = {};
      try {
        if (!this.coreName) {
          const r = await hc(["server", "status", "--json"]);
          if (r.code === 0) this.coreName = JSON.parse(r.stdout).core?.name ?? null;
        }
        const dir = appHome().replace(/\/[^/]+\/?$/, ""); // ~/.config
        text = await readTextFile(`${dir}/herdr-projects/projects.json`);
        icons = leadMarks(text, this.coreName ?? "");
        const seats = leadSeats(text, this.coreName ?? "", await this.readKept());
        for (const [id, seat] of Object.entries(seats)) if (icons[id]) Object.assign(icons[id], seat);
      } catch {
        /* Unreadable: no icons, no groups. */
        text = "";
      }
      for (const slug of inboxSlugs(text, this.coreName ?? "")) {
        try {
          const path = `${home()}/.local/share/herdr-projects/state/news/lead-inbox/${slug}.json`;
          const text = await readTextFile(path);
          const count = inboxCount(text);
          if (count) news[slug] = { count, oldest: inboxOldest(text) };
        } catch {
          /* Unreadable: no news. */
        }
      }
      const settings = await this.readSettingsFile();
      this.leadsOnce.done(n);
      if (!this.leadsOnce.fresh(n)) return;
      if (typeof text !== "string") text = "";
      if (JSON.stringify([icons, news, settings]) !== JSON.stringify([this.file.leads, this.news, this.settings]) || text !== this.file.text) {
        this.news = news;
        this.settings = settings;
        this.file = { leads: icons, text };
        cx.notify();
      }
    });
  }

  // Where the project leads are marked, and the text of projects.json the groups are built from (read only).
  get leads() {
    return projectsOn() ? this.file.leads : {};
  }

  get projectsText() {
    return projectsOn() ? this.file.text : "";
  }

  // The lead mark of a space: a local id is qualified with this machine's core name. A space that was closed and opened again
  // has the mark of the id the file still records.
  leadMark(w) {
    const key = leadKey(w.id, this.coreName);
    return this.leads?.[key] ?? this.leads?.[this.aliases[key]];
  }

  // The open spaces and the machines as the identity rule needs them (contract section 18), and their text to tell a change by.
  // From what the window already holds: no call leaves it. This machine's list counts only once its layout has been read.
  openWindow() {
    const recorded = this.recordedIds();
    // A new space is drawn a moment after it is made (see `ordered`). Until then it does not stand in for a closed one, or its
    // project would lose both; a space the file names under its own id is open all the same.
    const open = spaces().filter((w) => this.shown.has(w.id) || recorded.has(leadKey(w.id, this.coreName)));
    const layouts = machines();
    const own = layouts.find((m) => m.name === null)?.layout;
    const seen = {
      rows: open.map((w) => [leadKey(w.id, this.coreName), w.name, w.folder]).filter(([id]) => id),
      complete: own !== "loading" && own !== "unavailable" && open.some((w) => !w.machine),
      machines: Object.fromEntries(layouts.filter((m) => m.name).map((m) => [m.name, m.layout === "ready"])),
    };
    return { seen, text: JSON.stringify([this.coreName ?? "", seen]) };
  }

  // The ids projects.json records, read again only when the file changes.
  recordedIds() {
    if (this.recordedCache?.file !== this.projectsText || this.recordedCache.core !== this.coreName)
      this.recordedCache = { file: this.projectsText, core: this.coreName, ids: recordedSpaces(this.projectsText, this.coreName ?? "") };
    return this.recordedCache.ids;
  }

  // { open id: recorded id }, worked out again only when the file or the open spaces change.
  readAliases(window) {
    if (!this.projectsText) return {};
    if (this.aliasCache?.file !== this.projectsText || this.aliasCache.window !== window.text)
      this.aliasCache = { file: this.projectsText, window: window.text, aliases: windowAliases(this.projectsText, this.coreName ?? "", window.seen) };
    return this.aliasCache.aliases;
  }

  // Reopened and not written: a space the file records under its own id is saved, even when an old id stands for it too.
  isReopened(w) {
    const key = leadKey(w.id, this.coreName);
    return Boolean(this.aliases[key]) && !this.recordedIds().has(key);
  }

  // The icon on a space's own row. A bare-space lead marks that row. A tab lead marks the row of its tab instead (leadTabIcon);
  // the space row carries it only when that tab has no row of its own (closed space, tab without an AI session, plain
  // view), and no one when nobody leads (no tab of that name, or the lead's session is closed). A header that stands
  // for a tab lead carries the icon alone.
  leadIcon(w) {
    const m = this.leadMark(w);
    if (!m) return undefined;
    if (m.tab === null) return m.icon;
    if (this.headLeads.has(w.id)) return undefined;
    if (m.bound ? !leadIn(w, m, this.windowData()).tabs.length : !leadTabs(w.tabs, m.tab).length) return undefined;
    const own = this.under && this.listed(w) && this.tabRowShown?.(w, m.tab);
    return own ? undefined : m.icon;
  }

  // The icon for one session's row, when it is its space's lead (its tab is the lead tab, before the lead has its session) and no
  // header stands for it.
  leadTabIcon(w, tab, address) {
    if (this.headLeads.has(w.id)) return undefined;
    const m = this.leadMark(w);
    if (m?.tab && m.bound) return leadIn(w, m, this.windowData()).session?.address === address ? m.icon : undefined;
    return m?.tab && leadTabs([tab], m.tab).length ? m.icon : undefined;
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    const n = this.gitOnce.take();
    if (!n) return;
    return go(cx, async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) {
          await this.check(key);
          if (!this.gitOnce.keep(n)) return; // given up on: a later reader has the queue
        }
      }
      this.gitOnce.done(n);
      cx.notify();
    });
  }

  // ── Read-only Git metadata ──────────────────────────────

  // One place's git. A failure to ask (the machine is away) keeps what it showed.
  async check(key) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const info = await readCheckout(cwd, on);
      this.git[key] = info;
    } catch {
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  // ── Space navigation and worktree/machine grouping ────────────────────────

  // Tells the agents block, a separate copy, which main space each space belongs
  // to: the repository's open main checkout, else the repository's folder name.
  publishParents(sp, ps) {
    const known = sp.map((w) => ({ w, g: this.git[checkoutKey(w, ps)] })).filter((r) => r.g);
    const parents = {};
    for (const { w, g } of known) {
      const main = known.find((r) => r.g.repo === g.repo && !r.g.linked);
      const folder = JSON.parse(g.repo)[1]
        .replace(/\/\.git\/?$/, "")
        .split("/")
        .pop();
      parents[w.id] = { key: g.repo, label: main?.w.name || folder };
    }
    const text = JSON.stringify(parents);
    if (text === this.parentsText) return;
    this.parentsText = text;
    setShared("projects-sidebar.space-parents", parents);
  }

  // Calm look: the sessions that lead a project, by address (an Assistant with none yet: its tab's id; core/roles.js). data: the
  // lists the draw already holds.
  leadSessions(data) {
    const found = new Set();
    if (Object.keys(this.leads ?? {}).length) {
      this.aliases = this.readAliases(this.openWindow());
      for (const w of data.spaces) {
        const mark = this.leadMark(w);
        if (!mark) continue;
        const { session, tabs } = leadIn(w, mark, data);
        const id = session?.address ?? (mark.tab === null ? tabs[0] : null);
        if (id) found.add(id);
      }
    }
    this.leadsNow = [...found];
    return found;
  }

  // Tells the tab bar and the pane headers, which don't read the projects' file. From checkNew, never a draw: setShared draws again.
  publishLeads() {
    const text = JSON.stringify(this.leadsNow ?? null);
    if (!this.leadsNow || text === this.leadsText) return;
    this.leadsText = text;
    setShared(LEADS, this.leadsNow);
  }

  menu(w) {
    // Skepr's menu, not Herdr's own ("menu"): it has Space settings…. A popup is as tall as its items; height is only the most.
    openOverlay({
      mod: "menu-tasks",
      kind: "popup",
      width: 210,
      height: 260,
      props: { tab: "space", target: { id: w.id } },
    });
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces();
    const ps = panes();
    const ready = (w) =>
      this.shown.has(w.id) ||
      checkoutKey(w, ps) in this.git ||
      Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp
      .map((w, i) => ({ w, i, g: this.git[checkoutKey(w, ps)] ?? null }))
      .filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      const first = r.g && !r.g.linked && !placed.has(r.g.repo);
      const kids = first ? list.filter((k) => nested(k) && k.g.repo === r.g.repo) : [];
      out.push({ ...r, tree: null, kids: kids.length });
      if (!first) continue;
      placed.add(r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    return out;
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    this.headLeads = new Map();
    this.blockAbove = null; // Calm look: what stands above the next block (blockGap)
    this.headed = new Set(); // Calm look: the spaces under a project's heading in this draw (calmTitle)
    this.window = this.openWindow();
    this.aliases = this.readAliases(this.window);
    // `under`, set by the lists view, adds rows beneath a space: its agents.
    const draw = (r) => {
      if (collapsed) return [this.compact(r, t)];
      if (this.listed(r.w)) return [this.row(r, t), ...(this.under?.(r) ?? [])];
      if (this.calmLines()) this.passed?.(r.w);
      return [this.row(r, t)];
    };
    const remote = [
      ...new Set([
        ...rows.map((r) => r.w.machine).filter(Boolean),
        ...this.machines.map((m) => m.name),
      ]),
    ].sort();
    this.tagged = false;
    if (!remote.length) {
      return this.machineLoading(null) && !rows.length
        ? [this.loadingRow(null, t, collapsed)]
        : this.projectRows(rows, draw, t, collapsed);
    }
    this.tagged = this.settings.machine_tags === true;
    if (this.tagged) return this.taggedRows(rows, remote, draw, t, collapsed);
    return [null, ...remote].flatMap((m) => {
      const head = this.machineHeader(m, t, collapsed);
      if (this.folded.has(m)) return [head];
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      if (mine.length) return [head, ...this.projectRows(mine, draw, t, collapsed)];
      const placeholder = this.machineLoading(m)
        ? this.loadingRow(m, t, collapsed)
        : this.newSpaceRow(m, t, collapsed);
      return [head, placeholder];
    });
  }

  // With machine_tags (SB-57), two or more machines: no header per machine; this computer's rows first, then each machine's in name
  // order (each machine's own projects, as before), a space of another machine tagged by rowTitle. The person's folded machines do
  // not apply (kept in the store). A machine with no open space is one dim line at the end, so it does not vanish; on the rail
  // only this computer's own placeholder is drawn.
  taggedRows(rows, remote, draw, t, collapsed) {
    const notes = [];
    const out = [null, ...remote].flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      if (mine.length) return this.projectRows(mine, draw, t, collapsed);
      if (m === null) this.blockAbove = "other"; // the placeholder stands above what follows
      if (m === null) return [this.machineLoading(null) ? this.loadingRow(null, t, collapsed) : this.newSpaceRow(null, t, collapsed, "New space")];
      if (!collapsed) notes.push(this.machineNote(m, t));
      return [];
    });
    return [...out, ...notes];
  }

  // The state of a machine that is not this computer, in words ("asleep", "connecting"), or null while it is connected.
  machineAway(m) {
    const machine = this.machines.find((k) => k.name === m);
    if (!m || machine?.state === "connected") return null;
    return String(machine?.state ?? "asleep").replace(/_/g, " "); // as the old header: not in the list (yet) is not connected
  }

  // The dim line of a machine with no open space: away, loading, or "New space on <machine>" to make one there.
  machineNote(m, t) {
    const away = this.machineAway(m);
    if (away || this.machineLoading(m))
      return h_flex().id(`machine-note-${m}`).h(28).flex_none().px(8).items_center().text_size(TEXT.small).text_color(t.dim).truncate().child(`${m} · ${away ?? "Loading…"}`);
    return this.newSpaceRow(m, t, false, `New space on ${m}`);
  }

  // Calm look (SF-226): the space above a block of the list, by what stands above it. kind: "open" or "shut" (a project's heading),
  // "other" (a space of no project, a project of one space).
  blockGap(kind) {
    const above = this.blockAbove;
    this.blockAbove = kind === "open" ? "open" : "other";
    if (above === "open") return 8;
    if (kind === "other") return 0;
    if (above === null) return 6;
    return kind === "open" ? 8 : 6;
  }

  // Calm look: the strip left of a row that stands right of a project's line. It is a part of the row, so the caller gives it what a
  // press on the row does; the two stand side by side (stepped), so a press runs once.
  strip(id) {
    return div().id(id).flex_none().w(STEP).self_stretch();
  }

  stepped(strip, row) {
    return h_flex().flex_none().child(strip).child(row.flex_1().min_w(0));
  }

  // Calm look: an open or folded project, its gap, heading and rows, and the line in its colour from the square in the heading
  // down to its last row.
  calmProject(g, rows, folded, gap, dark) {
    const colour = !folded && rows.length > 1 ? lineColour(colourHex(g.project, dark, this.projectsText), dark) : null;
    return v_flex()
      .id(`project-body-${g.project}`)
      .relative()
      .flex_none()
      .pt(gap)
      .children(rows)
      .when(Boolean(colour), (el) => el.child(div().id(`project-line-${g.project}`).absolute().left(11).top(gap + 25).bottom(6).w(2).rounded(1).bg(colour)));
  }

  // Calm look: a space of no project, or (solo) the one space of a project, with the project's square where the line would run.
  calmLoose(w, rows, solo, gap, dark) {
    if (!solo) return gap ? [v_flex().id(`loose-gap-${w.id}`).flex_none().pt(gap).children(rows)] : rows;
    const square = div()
      .id(`solo-square-${w.id}`)
      .absolute()
      .left(8)
      .top(gap + (rowHeight({}) - 8) / 2)
      .size(8)
      .rounded(2)
      .bg(colourHex(solo.project, dark, this.projectsText))
      .tooltip(`Project ${solo.title}`);
    return [v_flex().id(`project-solo-${solo.project}`).relative().flex_none().pt(gap).children(rows).child(square)];
  }

  // Stage 2: the rows with each project's spaces gathered under a header, the lead first, the members indented.
  // The structure comes from projects.json alone (project-groups.js); with anything unusable, or in the narrow rail,
  // the rows are drawn exactly as before. With the setting `flat_projects` (SB-51) a group is a region instead: one shade
  // above the sidebar, a 2 px edge in the project's colour (project-colour.js), the header its 24 px label, the spaces flush;
  // the space of a project that is not a group carries the colour as a small square (soloRows, read by rowTitle).
  // With the Calm look (SF-226) `flat_projects` changes nothing here: every project's spaces stand right of a line in its colour
  // (calmProject), and a project of one space has its square on the left (calmLoose).
  projectRows(list, draw, t, collapsed) {
    this.soloRows = {};
    const calm = Boolean(this.calm);
    // Under its own header a machine starts anew; with machine_tags no header stands between two machines.
    if (!this.tagged) this.blockAbove = null;
    const flat = () => list.flatMap(draw);
    if (collapsed && this.scopeOn()) return this.railRows(list, t);
    if (collapsed || !this.projectsText) return flat();
    const structure = this.structureFor(list);
    const regions = !calm && this.settings.flat_projects === true; // the Calm look draws no shaded box and no edge (SF-191)
    // Under a project scope a machine with no project of its own still folds its spaces into the dashed line (SB-52).
    const scoped = Boolean(structure) && this.scopeOn() && this.scope() !== null;
    // The Calm look draws any list with a structure: a loose space below an open project takes its gap.
    if (!structure || !(calm || scoped || structure.groups.length || (regions && Object.keys(structure.solo).length))) return flat();
    const { blocks, groups, layout } = structure;
    const dark = (regions || calm) && darkTheme();
    if (regions) this.soloRows = Object.fromEntries(Object.entries(structure.solo).map(([id, p]) => [id, { ...p, colour: colourHex(p.project, dark, this.projectsText) }]));
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const byProject = new Map(groups.map((g) => [g.project, g]));
    const data = groups.length ? this.windowData() : null; // asked only for a heading
    // A project's drag is off under a scope (its rows are not in the file's order there): no drop line.
    const drop = this.scopeOn() && this.scope() ? null : this.projectDropFor(blocks, groups, layout, list[0]?.w.machine ?? null);
    const out = [];
    // Under a project scope (SB-52) the items come in the scope's order, the others folded; without one, as they are.
    const scope = this.scopeOn() ? this.scope() : null;
    const plan = scopePlan(layout, structure.solo, scope, this.moment);
    const hidden = (id) => {
      for (const r of byId.get(id)?.rows ?? []) this.hiddenWaiting?.(r.w);
    };
    plan.forEach((entry) => {
      if (entry.line) {
        out.push(this.scopeLine(entry.line.map((id) => byId.get(id)), entry.open, t, list[0]?.w.machine ?? null));
        if (!entry.open) entry.line.forEach(hidden);
        this.blockAbove = "other"; // the dashed line has its own margin
        return;
      }
      const { item } = entry;
      const k = layout.indexOf(item);
      const chunk = [];
      if (item.id !== undefined) {
        const block = byId.get(item.id).rows;
        const solo = calm ? structure.solo[item.id] : undefined;
        const rows = block.flatMap((r) => draw(solo ? { ...r, step: true } : r));
        chunk.push(...(calm ? this.calmLoose(block[0].w, rows, solo, this.blockGap("other"), dark) : rows));
      } else {
        const g = byProject.get(item.group);
        const inside = [g.lead?.space, ...g.members].filter(Boolean);
        const folded = entry.folded ?? this.projectFolded.includes(g.project);
        if (folded && scope) inside.forEach(hidden);
        const blocksInside = inside.map((id) => byId.get(id));
        const gone = goneSummary(g);
        const edge = regions ? colourHex(g.project, dark, this.projectsText) : null;
        const indented = (el) => (regions ? el : h_flex().child(div().w(14).flex_none()).child(el.flex_1().min_w(0)));
        // Under a scope the chevron opens or closes the project for the moment; the person's own folds stay as they are.
        const flip = scope ? (cx) => this.flipForNow(g.project, cx) : null;
        for (const b of blocksInside) for (const r of b.rows) this.headed.add(r.w.id);
        const rows = [this.projectHeader(g, blocksInside, folded, t, data, gone, edge, flip)];
        if (!folded) {
          for (const id of inside) {
            for (const el of byId.get(id).rows.flatMap((r) => draw(calm ? { ...r, step: true } : r))) rows.push(calm ? el : indented(el));
          }
          for (const row of gone.rows) {
            const el = this.goneRow(g, row, blocksInside[0], t, calm);
            rows.push(calm ? el : indented(el));
          }
        }
        if (calm) chunk.push(this.calmProject(g, rows, folded, this.blockGap(folded ? "shut" : "open"), dark));
        else chunk.push(...(regions ? [this.region(g, rows, folded, edge, t)] : rows));
      }
      // The drop line of a project drag: above or below the whole item the pointer is over.
      if (drop?.item === k) out.push(this.dropWrap(chunk, drop.side, k, t));
      else out.push(...chunk);
    });
    return out;
  }

  // The rows' blocks and the project structure of one list of rows (one machine's), or null when a row has no canonical id.
  // The structure is kept while the file's text, the ids and the open spaces stay the same.
  structureFor(list, window = this.window ?? this.openWindow()) {
    const blocks = indexSpaceRows(list, (r) => leadKey(r.w.id, this.coreName));
    if (blocks.some((b) => !b.id)) return null;
    const key = JSON.stringify(blocks.map((b) => b.id));
    if (this.structuresText !== this.projectsText || this.structuresWindow !== window.text || !this.structures) {
      this.structures = new Map();
      this.structuresText = this.projectsText;
      this.structuresWindow = window.text;
    }
    if (!this.structures.has(key)) {
      if (this.structures.size > 16) this.structures.clear();
      const ids = blocks.map((b) => b.id);
      this.structures.set(key, { ...projectGroups(this.projectsText, this.coreName ?? "", ids, window.seen), solo: soloProjects(this.projectsText, this.coreName ?? "", ids, window.seen) });
    }
    return { blocks, ...this.structures.get(key) };
  }

  windowData() {
    return { agents: agents(), terminals: terminals(), panes: panes(), slots: shared("coordinator.slots"), tab: focused()?.tab, seen: shared("chat.seen") };
  }

  // Pinned sessions and their projects (sidebar contract section 13): { tags: { address: tag | null }, above: { space id: count } }.
  // The lists view says which sessions are pinned (`pinnedSessions`, set on every render of the combined view); with none, in the
  // narrow rail or without a usable projects.json it is empty. The session a project's header stands for is not counted (SB-26).
  pinInfo() {
    const empty = { tags: {}, above: {} };
    const pins = this.pinnedSessions;
    if (!pins?.length || !this.projectsText) return empty;
    if (this.pinCache) return this.pinCache;
    const machines = new Map();
    for (const r of this.ordered()) machines.set(r.w.machine ?? null, [...(machines.get(r.w.machine ?? null) ?? []), r]);
    const data = this.windowData();
    const groups = [];
    const leads = new Set();
    const window = this.openWindow(); // asked while the rows are being made, so not the last draw's
    for (const list of machines.values()) {
      const structure = this.structureFor(list, window);
      if (!structure) continue;
      const byId = new Map(structure.blocks.map((b) => [b.id, b]));
      for (const g of structure.groups) {
        groups.push(g);
        const space = byId.get(g.lead?.space)?.rows[0]?.w;
        const session = headerModel({ group: g, space, data, news: 0, showLeadTab: this.settings.show_lead_tab_in_space, bound: Boolean(space && this.leadMark(space)?.bound) }).session;
        if (session) leads.add(session);
      }
    }
    this.pinCache = pinMarks(groups, pins.map((p) => ({ address: p.address, space: leadKey(p.space, this.coreName), lead: leads.has(p.address) })));
    return this.pinCache;
  }

  // On a project's space row: a pin and, from two, how many of its sessions are pinned above.
  pinMark(w, t) {
    const n = this.pinInfo().above[leadKey(w.id, this.coreName)] ?? 0;
    if (n < 1) return null;
    return h_flex()
      .id(`pin-mark-${w.id}`)
      .flex_none()
      .gap(2)
      .items_center()
      .text_size(TEXT.caption)
      .text_color(this.calm ? t.muted : t.dim)
      .tooltip(`${n} pinned above`)
      .child(Icon("pin", 11))
      .when(n > 1, (el) => el.child(String(n)));
  }

  // Repair… is offered while a recorded space is not open under its recorded id: this machine's by the file and the window
  // (closedEntries, link ends too), and whatever the group itself shows, which includes a connected machine's.
  needsRepair(g) {
    return closedEntries(this.projectsText, g.project, spaces(), this.coreName).length > 0 || goneSummary(g).rows.length > 0 || Boolean(g.reopened);
  }

  // A recorded space of a project that is not open (closed, or two open ones could be it): a dim row under the project's spaces.
  // A click opens the Repair… card, as the menu's entry does; nothing is written by the sidebar. During a project drag it
  // stands for its group, like the header: a row of the group's first space.
  goneRow(g, row, first, t, step = false) {
    // What a press does; the strip left of the row (step) does the same.
    const wire = (el) => el
      .on_click(() => openPlan("repair", { project: g.title }))
      .on_mouse_down("left", () => {
        // A press here is a fresh press, as on the header's buttons: a drag left over from a release outside the window ends.
        this.dragProject = null;
        this.pressed = null;
        this.over = null;
      })
      .on_mouse_move((_e, cx) => this.overProject(first?.id, first?.rows[0]?.w, g.project, cx))
      .on_mouse_up("left", (_e, cx) => this.finishProjectDrag(cx));
    const line = wire(h_flex()
      .id(`gone-${g.project}-${row.id}`)
      .h(26)
      .flex_none()
      .px(8)
      .rounded(8)
      .items_center()
      .text_size(TEXT.small)
      .text_color(t.dim)
      .opacity(0.7)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(`${row.label}\nRepair…`))
      .child(div().flex_1().min_w(0).truncate().child(row.label));
    return step ? this.stepped(wire(this.strip(`strip-gone-${g.project}-${row.id}`).cursor_pointer()), line) : line;
  }

  // The project's header: its title, folded or open like a space folder. Folded, it shows how many spaces are inside and
  // keeps the highlight of a session that waits for you. With a lead in the window it is also the lead's row
  // (project-header.js): the star, the state of the lead's session, the news that waits for it; a click opens the lead and
  // only the chevron folds.
  // `edge`: the project's colour in the flat look (SB-51): the header is the region's 24 px label, with a square in that colour.
  projectHeader(g, inside, folded, t, data, gone, edge = null, flip = null) {
    const w = inside.find((b) => b.id === g.lead?.space)?.rows[0]?.w;
    const unread = this.news[g.project];
    const lead = headerModel({ group: g, space: w, data, news: unread?.count, stale: newsStale(unread?.oldest, Date.now()), showLeadTab: this.settings.show_lead_tab_in_space, bound: Boolean(w && this.leadMark(w)?.bound) });
    // Calm look: the lead has a row of its own among the sessions, never dimmed.
    if (this.calmLines()) Object.assign(lead, { hide: [], dim: [] });
    if (lead.icon) this.headLeads.set(w.id, lead);
    // Is this header the only row the lead has here? Then it is the one lit, and the one the next-agent keys stop at.
    // (Not when it is pinned, nor in the plain view, where the agents are listed below.)
    const only = Boolean(this.under && lead.session) && !this.pinnedLead?.(lead.session) && (folded || lead.hide.length > 0);
    if (only) this.leadRowShown?.(lead.session);
    const sum = groupSummary(
      inside.map((b) => b.id),
      (id) => inside.find((b) => b.id === id)?.rows[0]?.w.status,
      (id) => inside.find((b) => b.id === id)?.rows.reduce((n, r) => n + (this.summary?.(r.w)?.blocked ?? 0), 0),
    );
    const need = t.blocked ?? t.ansi1;
    // Calm look: the lead's own question is said in its button, so the project's number beside its name leaves it out.
    const quiet = Boolean(this.calm);
    const leadWord = quiet && lead.session ? sessionWord(lead.state, (data?.terminals ?? []).find((k) => k.address === lead.session), { asks: shared("inbox.asks") }) : null;
    const leadSay = this.fits(leadWord);
    const number = this.waitsOf(g.project);
    const waits = number.n;
    const waiting = (folded && (sum.blocked > 0 || (waits > 0 && number.tone === "red"))) || lead.state === "blocked";
    const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + Math.round(a * 255).toString(16).padStart(2, "0") : c);
    const fold = flip ?? ((cx) => {
      this.projectFolded = toggleFolded(this.projectFolded, g.project);
      try {
        localStorage.setItem("projects.folded", JSON.stringify(this.projectFolded));
      } catch {
        /* The fold still works for this session. */
      }
      cx.notify();
    });
    const lit = only && lead.focused;
    // Who leads now, for the picker: it can't tell from projects.json.
    const now = w && this.leadMark(w)?.bound ? { now: { bound: true, session: lead.session } } : {};
    const menu = () => openProjectMenu({ project: g.project, title: g.title, status: projectStatus(this.projectsText, g.project), open: lead.open, machine: this.coreName ?? null, lead: leadEntry({ project: g.project, spaces: spaces(), projectsText: this.projectsText, machine: this.coreName, ...now.now }), ...now, stale: this.needsRepair(g), colour: pickedColour(this.projectsText, g.project) });
    const chevron = Icon(`chevron-${folded ? "right" : "down"}`, 11);
    // Does the lead's own row stand below (lists.js)? It says the word then, and the button keeps the dot of what waits or is ready.
    const rowed = this.calmLines() && !folded && Boolean(lead.session) && !this.pinnedLead?.(lead.session) && this.listed(w) && Boolean(this.leadListed?.(w));
    if (quiet) return this.calmHeader({ g, inside, folded, t, lead, leadSay, rowed, gone, fold, flip, menu, chevron });
    return this.headerEvents(h_flex()
      .id(`project-${g.project}`)
      .h(edge ? 24 : 26)
      .flex_none()
      .px(8)
      .gap(7)
      .items_center()
      .rounded(8)
      .text_size(TEXT.caption)
      .text_color(waiting ? need : lit ? t.foreground : t.dim)
      .cursor_pointer()
      .when(lit, (el) => el.bg(t.selected))
      .when(waiting, (el) => el.bg(tint(need, 0.07)).border_l(2).border_color(tint(need, 0.6)))
      .when(!waiting && !lit, (el) => el.hover((s) => s.bg(t.hover)))
      .tooltip(lead.open ? `${g.title}\nOpen the lead` : g.title), { g, inside, flip, menu, click: (cx) => (lead.open ? openLead(lead.open) : fold(cx)) })
      .child(lead.open ? this.foldButton(g, folded, chevron, fold, t) : chevron)
      .when(Boolean(edge), (el) => el.child(this.colourSquare(`project-square-${g.project}`, edge)))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(g.title))
      // A project on two machines is a group on each (the header of the machine told them apart): the label of the other machine's has its tag.
      .when(Boolean(this.machineTag(inside[0]?.rows[0]?.w.machine ?? null)), (el) => el.child(this.tagElement(`project-tag-${g.project}-${inside[0].rows[0].w.machine}`, this.machineTag(inside[0].rows[0].w.machine), t)))
      .when(Boolean(lead.icon), (el) => el.child(div().flex_none()
        .when(lead.news > 0, (s) => s.id(`project-star-${g.project}`).tooltip(`${lead.news} news waiting for the lead`)).child(lead.icon)))
      .when(Boolean(lead.state), (el) => el.child(Agents.prototype.statusCell(t, { status: lead.state }, true)))
      .when(Boolean(gone.lead), (el) => el.child(div().flex_none().text_color(t.dim).child(gone.lead)))
      .when(lead.lost === true, (el) => el.child(this.noLeadButton(g, t)))
      .when(lead.stale === true, (el) => el.child(div().id(`project-stale-${g.project}`).flex_none().text_color(t.ansi3)
        .tooltip(`${lead.news} news waiting for the lead for over 24 h. Write anything to the lead.`).child(Icon("warning", 12))))
      .when(Boolean(gone.text), (el) => el.child(div().min_w(0).truncate().text_color(t.dim).tooltip(gone.text).child(gone.text)))
      .when(folded && !gone.text, (el) => el.child(div().flex_none().child(String(sum.count))))
      // What waits on the person here, as Tasks lists it (SF-160): the same number as on the project's chip.
      .when(waits > 0, (el) => el.child(this.waitsBadge(g, number, t)))
      .when(this.hovered === g.project, (el) => el.child(this.menuButton(g, menu, t)));
  }

  // What a heading does, in both looks: its click, the menu, the project's drag and the hover.
  headerEvents(el, { g, inside, flip, menu, click }) {
    return el
      .when(this.dragProject?.moved && this.dragProject.project === g.project && this.dragProject.machine === (inside[0]?.rows[0]?.w.machine ?? null), (e) => e.opacity(0.5))
      .on_click((_e, cx) => {
        if (this.suppressClick || this.dragProject?.moved) {
          this.suppressClick = false;
          return;
        }
        click(cx);
      })
      .on_mouse_down("right", menu)
      .on_mouse_down("left", () => {
        this.suppressClick = false;
        this.pressed = null;
        this.over = null;
        if (flip) return; // under a project scope a label is not dragged (SB-52)
        this.dragProject = { project: g.project, machine: inside[0]?.rows[0]?.w.machine ?? null, over: null, moved: false, models: {} };
      })
      .on_mouse_move((_e, cx) => this.overProject(inside[0]?.id, inside[0]?.rows[0]?.w, g.project, cx))
      .on_mouse_up("left", (_e, cx) => this.finishProjectDrag(cx))
      .on_hover((over, cx) => {
        if (over) this.hovered = g.project;
        else if (this.hovered === g.project) this.hovered = null;
        cx.notify();
      });
  }

  // The Calm look's heading (SF-191): the project's dot and name, what waits in it beside the name, and a quiet "Lead" button at the
  // right that opens the lead and holds the lead's own state. A click anywhere else folds; the arrow is drawn when folded or under the
  // pointer. The number leaves out the lead's question (its button says it) and, open, the questions the rows below already say.
  // Open, a word of its own says what a worker or reviewer with no row says in a listed space, when the number doesn't hold it.
  calmHeader({ g, inside, folded, t, lead, leadSay, rowed, gone, fold, flip, menu, chevron }) {
    // unsaid: no row and no line says it, the space lists its sessions and this one has no row there.
    const rows = inside.flatMap((b) => b.rows).flatMap((r) => (this.summary?.(r.w)?.says ?? []).map((x) => (x.hidden && this.listed(r.w) ? { ...x, unsaid: true } : x))).filter((x) => x.address !== lead.session);
    const said = new Set(folded ? [] : rows.filter((x) => waitsOn(x.say) && !x.unsaid).map((x) => x.address));
    if (waitsOn(leadSay)) said.add(lead.session);
    const number = this.waitsOf(g.project, said);
    // What a task says for its worker is in the number (x.task).
    const says = rows.filter((x) => !(number.n && x.task)).map((x) => x.say);
    // The number holds the questions already (a green one what is ready), but no session's error (Herdr's lists have none).
    const counts = this.waits();
    const outside = folded ? [] : rows.filter((x) => x.unsaid && x.say && x.say.tone !== "quiet" && !(number.n && (x.task || [...counts.asks, ...counts.ready].some((r) => r.terminal === x.address))));
    const insideSay = folded ? groupWord(says.filter((say) => !number.n || say?.kind === "error" || (number.tone === "green" && waitsOn(say)))) : groupWord(outside.map((x) => x.say));
    const shownSay = insideSay && insideSay.tone !== "quiet" ? insideSay : null;
    const counted = number.n > 0;
    // The dot alone, the tooltip has the word: narrow, beside a number or the lead's word; at any width beside both.
    const leadSpeaks = Boolean(leadSay) && leadSay.tone !== "quiet";
    const shownShort = (counted && leadSpeaks) || ((this.width ?? Infinity) < SLIM && (counted || Boolean(leadSay)));
    const tag = this.machineTag(inside[0]?.rows[0]?.w.machine ?? null);
    const colour = colourHex(g.project, darkTheme(), this.projectsText);
    return this.headerEvents(h_flex()
      .id(`project-${g.project}`)
      .h(28)
      .flex_none()
      .px(8)
      .gap(7)
      .items_center()
      .rounded(8)
      .text_size(TEXT.caption)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(g.title), { g, inside, flip, menu, click: fold })
      .child(div().id(`project-dot-${g.project}`).flex_none().size(8).rounded(2).bg(colour))
      .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(g.title))
      .when(Boolean(tag), (el) => el.child(this.tagElement(`project-tag-${g.project}-${inside[0].rows[0].w.machine}`, tag, t)))
      .when(folded || this.hovered === g.project, (el) => el.child(this.foldButton(g, folded, chevron, fold, t)))
      .when(Boolean(gone.lead), (el) => el.child(div().flex_none().text_color(t.muted).child(gone.lead)))
      .when(Boolean(gone.text), (el) => el.child(div().min_w(0).truncate().text_color(t.muted).tooltip(gone.text).child(gone.text)))
      .when(Boolean(shownSay), (el) => el.child(folded
        ? stateMark(`project-state-${g.project}`, shownSay, { short: shownShort }).when(shownShort, (m) => m.tooltip(`In its spaces: ${shownSay.word}`))
        : this.openHidden(stateMark(`project-state-${g.project}`, shownSay, { short: shownShort }), shownSay, outside)))
      // narrow with the lead's word too: the number alone, so that the project's name keeps its room
      .when(counted, (el) => el.child(this.waitsBadge(g, number, t, (this.width ?? Infinity) < SLIM && Boolean(leadSay))))
      .child(div().flex_1().min_w(0))
      .when(this.hovered === g.project, (el) => el.child(this.menuButton(g, menu, t)))
      .when(Boolean(lead.icon), (el) => el.child(this.leadButton(g, lead, rowed && leadSay?.tone === "quiet" ? null : leadSay, { short: rowed, others: counted || Boolean(shownSay) }, t)))
      .when(lead.lost === true, (el) => el.child(this.noLeadButton(g, t)));
  }

  // The lead's session is closed, so nobody leads until the person picks (PJ-46): said where the lead's button or star is, and a click
  // opens the picker.
  noLeadButton(g, t) {
    return h_flex()
      .id(`project-lead-${g.project}`)
      .flex_none()
      .h(20)
      .px(7)
      .items_center()
      .rounded(6)
      .whitespace_nowrap()
      .text_size(TEXT.caption)
      .text_color(t.muted)
      .border_1()
      .border_color(t.border)
      .cursor_pointer()
      .accessibility_label("No lead. Choose one")
      .tooltip("No lead: its session is closed.\nClick to choose one")
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.dragProject = null; // a press on a button is a fresh press
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        if (this.dragProject) this.finishProjectDrag(cx); // a drag released over the button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openLeadPick({ project: g.project, title: g.title, machine: this.coreName ?? null, now: { bound: true, session: null } });
      })
      .child("No lead");
  }

  // The "Lead" button of a Calm heading: opens the lead. Inside it, left of the word, what the lead says for itself (a question, an
  // error, ready, working) and how much news waits for it. Narrow: no star, and with something waiting by the name only the dot.
  // short: the dot alone at any width, the lead's row below says the word.
  leadButton(g, lead, say, { short = false, others = false }, t) {
    const narrow = (this.width ?? Infinity) < SLIM;
    const dot = Boolean(say) && say.tone !== "quiet" && (short || (narrow && others));
    const news = lead.news > 0 ? `${lead.news} news waiting for the lead` : null;
    const stale = lead.stale === true ? `${news} for over 24 h. Write anything to the lead.` : news;
    return h_flex()
      .id(`project-lead-${g.project}`)
      .flex_none()
      .h(20)
      .px(7)
      .gap(6)
      .items_center()
      .rounded(6)
      .whitespace_nowrap()
      .text_size(TEXT.caption)
      .text_color(lead.focused || waitsOn(say) ? t.foreground : t.muted)
      .bg(lead.focused ? t.selected : (regionFill(t.foreground) ?? t.raised))
      .cursor_pointer()
      .accessibility_label("Open the lead")
      .tooltip(["Open the lead", dot ? `Lead: ${say.word}` : null, stale].filter(Boolean).join("\n"))
      .when(!lead.focused, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.dragProject = null; // a press on a button is a fresh press
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        if (this.dragProject) this.finishProjectDrag(cx); // a drag released over the button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (lead.open) openLead(lead.open);
      })
      .when(Boolean(say), (el) => el.child(stateMark(`project-lead-state-${g.project}`, say, { lit: lead.focused, short: dot })))
      .when(Boolean(news), (el) => el.child(div().id(`project-news-${g.project}`).flex_none().child(`${lead.news} new`)))
      .when(lead.stale === true, (el) => el.child(div().id(`project-stale-${g.project}`).flex_none().child(Icon("warning", 12))))
      .when(!narrow, (el) => el.child(Icon("star", 12)))
      .child("Lead");
  }

  // The rows that wait on the person, and how many in each project; once a draw.
  waits() {
    if (this.waitsCache) return this.waitsCache;
    const rows = this.feed.now ?? [];
    const asks = this.calm ? rows.filter((r) => !r.ready) : rows, ready = this.calm ? rows.filter((r) => r.ready) : [];
    return (this.waitsCache = { asks, ready, by: countByProject(asks, this.projectsText), readyBy: countByProject(ready, this.projectsText) });
  }

  // A number: { n, tone, ready }. Red, all that waits. In the Calm look red is only what asks or is stuck; with none of that
  // the tasks to accept are counted in green (ready: how many those are, for the tooltip).
  number(asks, ready) {
    return asks || !ready ? { n: asks, tone: "red", ready } : { n: ready, tone: "green", ready };
  }

  // without: sessions whose own question is said elsewhere (the Calm heading's button and rows).
  waitsOf(project, without = null) {
    const w = this.waits();
    const by = without?.size ? countByProject(w.asks.filter((r) => !without.has(r.terminal)), this.projectsText) : w.by;
    return this.number(by.get(project) ?? 0, w.readyBy.get(project) ?? 0);
  }

  // A number's colours: the Calm look's tones are dark or light enough for digits that differ by theme.
  pillColour(tone, t) {
    if (!this.calm) return t.blocked ?? t.ansi1;
    const dark = darkTheme();
    return { bg: toneHex(tone, dark), ink: dark ? "#111215" : "#ffffff" };
  }

  // The number itself: a click opens Tasks on that project's Waits on you. It neither opens the lead nor starts a drag.
  waitsBadge(g, { n, tone, ready }, t, short = false) {
    const says = tone === "green" ? `${n} ready` : `${n} ${n === 1 ? "waits" : "wait"} on you${ready ? `, ${ready} ready` : ""}`;
    return div()
      .id(`project-waits-${g.project}`)
      .flex_none()
      .cursor_pointer()
      .tooltip(`${says}\nOpen in Tasks`)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.dragProject = null;
      })
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openWaits(g.project);
      })
      .child(this.calm ? stateMark(`project-waits-word-${g.project}`, { kind: "waiting", word: short ? String(n) : `${n} ${tone === "green" ? "ready" : "waiting"}`, tone }) : CountPill(n, this.pillColour(tone, t)));
  }

  // The pointer is over a row (or another project's header) during a project drag: only a row of the dragged project's own machine counts
  // (Herdr moves spaces within a machine), and any move off the header itself makes it a drag, not a click.
  overProject(key, w, own, cx) {
    const drag = this.dragProject;
    if (!drag) return;
    const over = key && (w?.machine ?? null) === drag.machine ? key : null;
    const moved = drag.moved || own !== drag.project;
    if (drag.over === over && drag.moved === moved) return;
    drag.over = over;
    drag.moved = moved;
    cx.notify();
  }

  // The project drag ends: the plan drawn as the drop line is run as Herdr's own space.move steps, one after the other. Nothing else is written.
  async finishProjectDrag(cx) {
    const drag = this.dragProject;
    this.dragProject = null;
    if (!drag) return;
    this.suppressClick = drag.moved;
    cx.notify();
    try {
      const model = drag.models[drag.machine];
      const drop = drag.moved && drag.over && model ? projectDrop({ ...model, project: drag.project, over: drag.over }) : null;
      if (!drop?.steps.length) return;
      const raw = new Map(spaces().map((w) => [leadKey(w.id, this.coreName), w.id]));
      for (const step of drop.steps) {
        const id = raw.get(step.id);
        if (!id) return; // the window changed under the drag: stop, the order stays as far as it got
        await run("space.move", { id, index: step.index });
      }
    } catch (error) {
      console.warn("projects-sidebar: moving the project failed: " + (error?.message ?? error));
    }
  }

  // While a header is dragged: the plan for the row under the pointer, from the rows of this machine (kept for the drop).
  // A project on two machines is a group on each, so the model is kept per machine and the drop uses the dragged header's own.
  projectDropFor(blocks, groups, layout, machine) {
    const drag = this.dragProject;
    if (!drag || !groups.some((g) => g.project === drag.project)) return null;
    drag.models[machine] = {
      order: spaces().map((w) => leadKey(w.id, this.coreName)),
      layout,
      groups,
      blocks: Object.fromEntries(blocks.map((b) => [b.id, b.rows.map((r) => leadKey(r.w.id, this.coreName))])),
    };
    return drag.moved && drag.over && machine === drag.machine ? projectDrop({ ...drag.models[machine], project: drag.project, over: drag.over }) : null;
  }

  dropWrap(chunk, side, k, t) {
    const line = div()
      .id("project-drop-line")
      .absolute()
      .left(0)
      .right(0)
      .h(2)
      .bg(t.accent)
      .when(side === "after", (el) => el.bottom(0))
      .when(side === "before", (el) => el.top(0));
    return v_flex().id(`project-drop-${k}`).relative().flex_none().children(chunk).child(line);
  }

  // The "…" of a header the pointer is on: the menu a right click opens, without the header's own click.
  menuButton(g, menu, t) {
    return div()
      .id(`project-more-${g.project}`)
      .flex_none()
      .px(5)
      .rounded(4)
      .cursor_pointer()
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .tooltip("Project menu")
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.dragProject = null; // a press on a button is a fresh press: a drag left over from a release outside the window ends here
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        if (this.dragProject) this.finishProjectDrag(cx); // a drag released over this button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        menu();
      })
      .child("…");
  }

  // The chevron of a header whose click opens the lead: it alone folds (as a space's folder icon does).
  foldButton(g, folded, chevron, fold, t) {
    return div()
      .id(`project-fold-${g.project}`)
      .flex_none()
      .p(3)
      .rounded(4)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(folded ? "Open" : "Close")
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.dragProject = null; // a press on a button is a fresh press: a drag left over from a release outside the window ends here
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        if (this.dragProject) this.finishProjectDrag(cx); // a drag released over this button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        fold(cx);
      })
      .child(chevron);
  }

  machineLoading(m) {
    const layout = machines().find((k) => k.name === m)?.layout;
    return (
      layout === "loading" ||
      (!layout && this.machines.some((k) => k.name === m && k.state === "connected")) ||
      spaces().some((s) => (s.machine ?? null) === m && !this.shown.has(s.id))
    );
  }

  loadingRow(m, t, collapsed) {
    return div()
      .id(`machine-loading-${m ?? "local"}`)
      .h(28)
      .flex_none()
      .px(8)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .child(collapsed ? "…" : "Loading…");
  }

  newSpaceRow(m, t, collapsed, label = "New space there") {
    return h_flex()
      .id(`machine-new-${m ?? "local"}`)
      .h(28)
      .flex_none()
      .px(8)
      .gap(7)
      .items_center()
      .rounded(7)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => newSpace(m))
      .child(Icon("plus", 12))
      .when(!collapsed, (el) => el.child(label));
  }

  machineHeader(m, t, collapsed) {
    const machine = this.machines.find((k) => k.name === m);
    const connected = !m || machine?.state === "connected";
    const head = h_flex()
      .id(`machine-${m ?? "local"}`)
      .h(26)
      .flex_none()
      .px(collapsed ? 2 : 8)
      .gap(7)
      .items_center()
      .text_size(TEXT.caption)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (!this.folded.delete(m)) this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(Icon(m ? "server" : "monitor", 13));
    if (collapsed) return head;
    return head
      .child(
        div()
          .flex_1()
          .truncate()
          .child(m ?? "This computer"),
      )
      .when(!connected, (el) =>
        el.child(
          div()
            .flex_none()
            .child((machine?.state ?? "asleep").replace(/_/g, " ")),
        ),
      )
      .when(connected, (el) => el.child(this.machineAddButton(m, t)))
      // Calm look: green is only for what is ready; a machine that is away says so in words.
      .when(!this.calm, (el) => el.child(
        div()
          .size(6)
          .rounded(3)
          .flex_none()
          .bg(connected ? t.ansi2 : t.dim),
      ))
      .child(Icon(`chevron-${this.folded.has(m) ? "right" : "down"}`, 11));
  }

  machineAddButton(m, t) {
    return div()
      .id(`machine-add-${m ?? "local"}`)
      .flex_none()
      .px(4)
      .rounded(4)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        newSpace(m);
      })
      .child("+");
  }

  // ── Expanded/compact rows and sidebar rendering ──────────────────────────

  // Calm look with the sessions under their spaces (the lists view): the open space always lists its own, any other is one
  // line that says what waits in it, until its arrow opens it.
  calmLines() {
    return Boolean(this.calm && this.under);
  }

  // Only another space with more than one session has an arrow.
  hasArrow(w) {
    return !w.active && (this.summary?.(w)?.total ?? 0) > 1;
  }

  // Do the sessions of this space have rows under it?
  listed(w) {
    if (!this.calmLines()) return !this.closed.has(w.id);
    return Boolean(w.active) || (this.opened.has(w.id) && this.hasArrow(w));
  }

  // step: a row of a project in the Calm look, set in from the left (stepped).
  row({ w, i, tree, step }, t) {
    // One row is lit: under the lists view, the focused agent beneath takes it.
    const lit = w.active && !this.quiet?.(w);
    const row = v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(lit, (el) => el.bg(t.selected))
      .when(!lit, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .on_mouse_down("right", () => this.menu(w))
      .when(this.isReopened(w), (el) => el.tooltip(`${w.name}\n${REOPENED_HINT}`))
      .child(this.rowTitle(w, tree, t));
    if (this.pressed !== null && this.over === i && this.pressed !== i)
      row.child(this.dropLine(i, t));
    const dragged = this.withDragging(row, w, i);
    // Nested under the lists view, a worktree hangs from its main space's line. The Calm look has no lines: a step to the right.
    const placed = !(tree && this.under)
      ? dragged
      : h_flex().child(this.calm ? div().w(14).flex_none() : Rail(tree.startsWith("└") ? "└" : "├", 14)).child(dragged.flex_1().min_w(0));
    if (!step) return placed;
    return this.stepped(this.withDragging(this.strip(`strip-space-${w.id}`).on_mouse_down("right", () => this.menu(w)), w, i), placed);
  }

  // Where the dragged space would land.
  dropLine(i, t) {
    return div()
      .absolute()
      .left(0)
      .right(0)
      .h(2)
      .bg(t.accent)
      .when(this.pressed < i, (line) => line.bottom(0))
      .when(this.pressed > i, (line) => line.top(0));
  }

  // Press to select or start a drag; spaces only move within their machine.
  withDragging(row, w, i) {
    return row
      .on_mouse_down("left", () => {
        this.dragProject = null;
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        if (this.dragProject) return this.overProject(leadKey(w.id, this.coreName), w, null, cx);
        // Under a project scope the rows are not in Herdr's order: a space is not dragged then (SB-52); a click still selects it.
        if (this.scopeOn() && this.scope()) return;
        const source = spaces()[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.dragProject) return this.finishProjectDrag(cx);
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === i && from !== i)
          run("space.move", { id: spaces()[from].id, index: i + 1 });
        else if (from === i) run("space.select", { id: w.id });
        cx.notify();
      });
  }

  // The tag of a space of another machine (or of a project's label or dashed line, which the header no longer tells apart) under
  // machine_tags with two or more machines: { name, state }, else null. A worktree row (tree) hangs from its main space and has none.
  machineTag(machine, tree = null) {
    if (!this.tagged || !machine || tree) return null;
    return { name: machine, state: this.machineAway(machine) };
  }

  // The tag as an element: the machine's name (cut first), then the reason when it is away: "vm-2 · asleep"; 11 px, dim.
  tagElement(id, tag, t) {
    return h_flex()
      .id(id)
      .flex_none()
      .min_w(0)
      .max_w(96)
      .gap(3)
      .text_size(TEXT.caption)
      .text_color(this.calm ? t.muted : t.dim)
      .child(div().min_w(0).truncate().child(tag.name))
      .when(Boolean(tag.state), (el) => el.child(div().flex_none().child(`· ${tag.state}`)));
  }

  // Calm look: the space's name, its arrow, its machine; on one line also who speaks there and, at the right, what it says.
  calmTitle(w, tree, t) {
    const tag = this.machineTag(w.machine, tree);
    const away = this.tagged && w.machine ? this.machineAway(w.machine) : null; // its name is grey whatever its sessions said last
    const listed = this.listed(w);
    const word = groupWord((this.summary?.(w)?.says ?? []).map((x) => x.say));
    // Open, its rows say their own; what a worker or reviewer with no row says is here, unless the project's heading has it.
    const hidden = listed && !this.headed?.has(w.id) ? (this.summary?.(w)?.says ?? []).filter((x) => x.hidden && x.say && x.say.tone !== "quiet") : [];
    const say = listed ? groupWord(hidden.map((x) => x.say)) : this.fits(word);
    const speaker = listed ? null : this.speaker?.(w, word);
    // Little room: the word first, then who says it.
    const who = say && (this.width ?? Infinity) < SLIM ? null : speaker?.name;
    const strong = !away && (w.active || (word && word.tone !== "quiet"));
    // The project's icon only where no word says "Lead".
    const star = (listed ? this.leadListed?.(w) : who && speaker.lead) ? undefined : this.leadIcon(w);
    return h_flex()
      .gap(7)
      .items_center()
      .when(Boolean(tree), (el) => el.child(Icon("branch", 13).text_color(t.muted)))
      .child(div().id(`space-name-${w.id}`).min_w(0).truncate().tooltip(this.isReopened(w) ? `${w.name}\n${REOPENED_HINT}` : w.name).text_color(strong ? t.foreground : t.muted).child(w.name))
      .when(this.hasArrow(w), (el) => el.child(this.spaceArrow(w, listed, t)))
      .when(Boolean(tag), (el) => el.child(this.tagElement(`machine-tag-${w.id}`, tag, t).flex_shrink(30)))
      // a worktree has no tag (its main space has it): the reason alone
      .when(Boolean(tree && away), (el) => el.child(div().id(`space-away-${w.id}`).flex_none().text_size(TEXT.caption).text_color(t.muted).child(away)))
      .when(Boolean(star), (el) => el.child(div().flex_none().child(star)))
      .when(!tree, (el) => {
        const mark = this.pinMark(w, t);
        return mark ? el.child(mark) : el;
      })
      // with little room this is cut first, then the machine, the space's name last
      .when(Boolean(who), (el) => el.child(div().id(`space-who-${w.id}`).flex_shrink(1000).min_w(0).truncate().text_color(t.muted).child(who)))
      .child(div().flex_1().min_w(0)) // pushes what follows to the right
      .when(Boolean(say), (el) => el.child(listed
        ? this.openHidden(stateMark(`space-state-${w.id}`, say), say, hidden)
        : stateMark(`space-state-${w.id}`, say).when(Boolean(speaker?.since), (m) => m.tooltip(`${say.word} for ${speaker.since}`))));
  }

  // Calm look: the word for workers and reviewers that have no row (session-row.js). from: the entries the word is of
  // (summary's says).
  openHidden(mark, say, from) {
    const first = spokenBy(say, from);
    return openHidden(mark, say, from, () => this.endPress()).tooltip(`${first.who}: ${first.say.word}\nClick to open`);
  }

  // A press on a button of a row is its own: no drag starts, and one left over from a release outside the window ends here.
  endPress() {
    this.dragProject = null;
    this.pressed = null;
    this.over = null;
  }

  // The arrow of another space (session-row.js): it opens and closes the sessions there, remembered across restarts.
  spaceArrow(w, open, t) {
    return spaceArrow(w.id, open, {
      chevron: Icon(`chevron-${open ? "down" : "right"}`, 11),
      pressed: () => this.endPress(),
      toggle: (cx) => {
        if (open) this.opened.delete(w.id);
        else this.opened.add(w.id);
        try {
          localStorage.setItem("spaces.opened", JSON.stringify([...this.opened]));
        } catch {
          /* It still opens for this session. */
        }
        cx.notify();
      },
    }).tooltip(open ? "Close" : "Open");
  }

  rowTitle(w, tree, t) {
    if (this.calmLines()) return this.calmTitle(w, tree, t);
    const tag = this.machineTag(w.machine, tree);
    const away = this.tagged && w.machine ? this.machineAway(w.machine) : null; // a worktree row of an asleep machine is dim too
    return h_flex()
      .gap(9)
      .items_center()
      .when(Boolean(tree), (el) => el.when(!this.under, (e) => e.pl(22)).child(Icon("branch", 13).text_color(t.dim)))
      .when(!tree, (el) => el.child(this.under ? this.folder(w, t) : this.avatar(w, t)))
      .child(
        div().min_w(0).max_w(tag ? 104 : 150).truncate().tooltip(this.isReopened(w) ? `${w.name}\n${REOPENED_HINT}` : w.name).text_color(away ? t.dim : t.foreground).child(w.name),
      )
      // machine_tags (SB-57): the machine's name after a space of another machine, dim, 11 px; away: "vm-2 · asleep".
      .when(Boolean(tag), (el) => el.child(this.tagElement(`machine-tag-${w.id}`, tag, t)))
      .when(Boolean(this.under && this.leadIcon(w)), (el) => el.child(div().flex_none().child(this.leadIcon(w))))
      .when(Boolean(this.under && !tree), (el) => {
        const mark = this.pinMark(w, t);
        return mark ? el.child(mark) : el;
      })
      .child(div().flex_1().min_w(0)) // pushes what follows to the right
      .when(this.under && this.closed.has(w.id), (el) => el.child(this.closedMark(w, t)))
      .when(Boolean(this.soloOf(w)), (el) => el.child(this.colourSquare(`solo-square-${w.id}`, this.soloOf(w).colour, `Project ${this.soloOf(w).title}`)));
  }

  // The project of one space this row is the space of, in the flat look (SB-51): { project, title, colour }, else undefined.
  soloOf(w) {
    return this.soloRows?.[leadKey(w.id, this.coreName)];
  }

  // A 9 px square in a project's colour: on a region's label, and at the right of the space row of a project of one space.
  colourSquare(id, colour, tip) {
    return div()
      .id(id)
      .flex_none()
      .size(9)
      .rounded(3)
      .bg(colour)
      .when(Boolean(tip), (el) => el.tooltip(tip));
  }

  // A project in the flat look (SB-51): its label and, open, its rows in one region, one shade above the sidebar, with a 2 px
  // edge in the project's colour. Folded, only the label.
  region(g, rows, folded, edge, t) {
    const fill = regionFill(t.foreground);
    return v_flex()
      .id(`project-region-${g.project}`)
      .flex_none()
      .mt(3)
      .mb(3)
      .rounded(9)
      .when(!folded, (el) => el.pb(3))
      .when(Boolean(fill), (el) => el.bg(fill))
      .border_l(2)
      .border_color(edge)
      .children(rows);
  }

  // The space as a folder in its colour; a click opens or closes it, the row still selects the space.
  folder(w, t) {
    const color = (shared("space.colors") ?? {})[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (AVATAR_COLORS[color] ?? t[color]);
    const shut = this.closed.has(w.id);
    return h_flex()
      .id(`folder-${w.id}`)
      .size(20)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(5)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(shut ? "Open" : "Close")
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.dragProject = null; // a press on a button is a fresh press: a drag left over from a release outside the window ends here
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        if (this.dragProject) this.finishProjectDrag(cx); // a drag released over this button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!this.closed.delete(w.id)) this.closed.add(w.id);
        localStorage.setItem("spaces.closed", JSON.stringify([...this.closed]));
        cx.notify();
      })
      .child(Icon(shut ? "folder" : "folder-open", 17).text_color(fill));
  }

  // Calm look: in a narrow sidebar "working" gives its room to the name; what waits or is ready always shows.
  fits(say) {
    return say?.tone === "quiet" && (this.width ?? Infinity) < SLIM ? null : say;
  }

  // On a closed space: how many sessions are inside, and a dot when one needs you (red) or has finished (green).
  closedMark(w, t) {
    const sum = this.summary?.(w);
    if (!sum || !sum.total) return div();
    const color = sum.blocked ? (t.blocked ?? t.ansi1) : sum.done ? (t.done ?? t.ansi2) : sum.working ? (t.working ?? t.ansi3) : t.dim;
    return h_flex()
      .flex_none()
      .gap(4)
      .items_center()
      .child(div().flex_none().size(7).rounded_full().bg(color))
      .child(div().text_size(TEXT.caption).text_color(sum.blocked ? color : t.dim).child(String(sum.total)));
  }

  avatar(w, t) {
    const color = (shared("space.colors") ?? {})[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (AVATAR_COLORS[color] ?? t[color]);
    return h_flex()
      .size(18)
      .flex_none()
      .rounded(5)
      .bg(fill)
      .items_center()
      .justify_center()
      .text_size(TEXT.avatar)
      .font_bold()
      .text_color("#ffffff")
      .child(this.leadIcon(w) ?? [...w.name][0]?.toUpperCase() ?? "?");
  }

  // `colour`: the project's colour on the number's left edge, in the rail with the project scope (SB-52).
  compact({ w, i }, t, colour = null) {
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(Boolean(colour), (el) => el.border_l(3).border_color(colour))
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(
        div()
          .text_color(w.active ? t.foreground : t.muted)
          .child(String(i + 1)),
      )
      .when(!this.calm, (el) => el.child(div().text_color(tone(t, w.status)).child(glyph(w.status))))
      // Calm look: the rail has room for the dot alone (red: something waits; which, the wide sidebar says).
      .when(Boolean(this.calm && sessionWord(w.status)), (el) => el.child(stateMark(`space-state-${w.id}`, sessionWord(w.status), { short: true })));
  }

  // Share avatar colors with Herdr's own space menus. Do this during data
  // synchronization, never render: setShared itself schedules a redraw.
  updateColors(sp) {
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const ids = new Set(sp.map((p) => p.id));
    const kept = Object.fromEntries(
      Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)),
    );
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = (c) => Object.values(kept).filter((v) => v === c).length;
      kept[p.id] = palette.reduce((best, c) => (uses(c) < uses(best) ? c : best));
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
  }

  collapsed() {
    return (this.width ?? findNode(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
  }

  render() {
    const t = theme();
    const collapsed = this.collapsed();
    this.calm = calm(); // Calm look (look.js), asked once a draw
    this.waitsCache = null;
    this.scopeCache = null;
    return v_flex()
      .id("better-sidebar-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(TEXT.body)
      .on_size_change((size, cx) => this.resized(size, cx))
      .child(this.header(t, collapsed))
      .child(this.body(t, collapsed));
  }

  resized(size, cx) {
    const was = this.width;
    const wasCollapsed = (this.width ?? Infinity) < 160;
    this.width = size.width;
    // The strip's chips go by what fits (SB-52): a new width can change them.
    // The Calm look drops "working" below SLIM (fits).
    const wasSlim = (was ?? Infinity) < SLIM;
    if (wasCollapsed !== this.width < 160 || (this.calm && wasSlim !== this.width < SLIM) || (this.scopeOn() && Math.round(was ?? 0) !== Math.round(this.width))) cx.notify();
  }

  newSpaceButton() {
    return IconButton({
      id: "space-new",
      icon: "plus",
      label: "New space",
      iconSize: 14,
      muted: true,
      onClick: () => newSpace(null),
    });
  }

  // The first project (Q-47): an icon left of the "+" opens the same New project dialog as the project menu. The narrow rail has room for
  // the "+" only.
  newProjectButton() {
    return IconButton({
      id: "project-new",
      icon: "project-plus",
      label: "New project…",
      iconSize: 14,
      muted: true,
      onClick: () => openNewProject(this.coreName ?? null),
    });
  }

  newButtons(collapsed) {
    return h_flex()
      .flex_none()
      .gap(2)
      .items_center()
      .when(!collapsed && projectsOn(), (el) => el.child(this.newProjectButton()))
      .child(this.newSpaceButton());
  }

  header(t, collapsed) {
    const mark = collapsed ? railMark(this.width ?? findNode(layout(), "sidebar")?.size?.px) : null; // a normal Mac window (rail-mark.js)
    return h_flex()
      .h(31)
      .pl(16)
      .pr(10)
      .items_center()
      .justify_between()
      .text_size(TEXT.label)
      .text_color(t.dim)
      .when(!collapsed, (el) => el.child("Spaces"))
      .when(Boolean(mark), (el) => el.child(mark))
      .child(this.newButtons(collapsed));
  }

  body(t, collapsed) {
    return v_flex()
      .id("spaces-list")
      .flex_1()
      .min_h(0)
      .px(8)
      .pb(14)
      .overflow_y_scrollbar()
      .mode("always")
      .on_mouse_up("left", (_e, cx) => {
        this.pressed = null;
        if (this.dragProject) {
          // Released over nothing that takes a drop: the drag is cancelled, and it was not a click either.
          this.suppressClick = this.dragProject.moved;
          this.dragProject = null;
        }
        cx.notify();
      })
      .children(this.above?.() ?? [])
      .children(collapsed && this.scopeOn() ? this.railAvatars(t) : [])
      .children(this.grouped(t, collapsed));
  }

  // ── The project scope (project_scope, SB-52; contract section 21) ─────────────────────────────────────────────────────────
  // On only with flat_projects too: the scope is variant A of "V1 with a thin project filter",
  // built on V1's regions. Off, the add-on switched off or no usable projects.json: nothing of it is drawn and no key does anything.
  scopeOn() {
    return projectsOn() && this.settings.flat_projects === true && this.settings.project_scope === true && Boolean(this.projectsText);
  }

  // The picked project, or null for All: the saved one while it still has a chip.
  scope() {
    return scopeOf(this.scopeSaved, this.scopeProjects());
  }

  // Every project with a chip, in the sidebar's order (each machine's, this computer first): [{ project, title, blocked, spaces }],
  // spaces: its open spaces' rows. blocked: what waits on the person in it, as Tasks lists it (SF-160). A project of
  // two or more spaces and one of one space alike (section 2.5). Kept for one draw.
  scopeProjects() {
    if (this.scopeCache) return this.scopeCache;
    const out = new Map();
    const window = this.openWindow();
    const machines = new Map();
    for (const r of this.ordered()) machines.set(r.w.machine ?? null, [...(machines.get(r.w.machine ?? null) ?? []), r]);
    const order = [null, ...[...machines.keys()].filter(Boolean).sort()];
    for (const m of order) {
      const list = machines.get(m);
      if (!list) continue;
      const structure = this.structureFor(list, window);
      if (!structure) continue;
      const byId = new Map(structure.blocks.map((b) => [b.id, b]));
      const byProject = new Map(structure.groups.map((g) => [g.project, g]));
      const add = (project, title, ids) => {
        const p = out.get(project) ?? { project, title, blocked: 0, tone: "red", spaces: [] };
        for (const id of ids) for (const r of byId.get(id)?.rows ?? []) p.spaces.push(r.w);
        const number = this.waitsOf(project); // the whole project's, on every machine: set, not added
        p.blocked = number.n;
        p.tone = number.tone;
        out.set(project, p);
      };
      for (const item of structure.layout) {
        if (item.group !== undefined) {
          const g = byProject.get(item.group);
          add(g.project, g.title, [g.lead?.space, ...g.members].filter(Boolean));
        } else if (structure.solo[item.id]) add(structure.solo[item.id].project, structure.solo[item.id].title, [item.id]);
      }
    }
    this.scopeCache = [...out.values()];
    if (this.calm) this.dots(this.scopeCache);
    return this.scopeCache;
  }

  // The Calm look's dot for each project (SF-191), in place of the number: red for a question or an error (a session's error too,
  // which the lists' numbers don't hold), green for tasks to accept. A marked project stays among the waiting ones in the strip.
  dots(projects) {
    const data = this.windowData();
    const records = new Map(data.terminals.map((k) => [k.address, k]));
    const more = { asks: shared("inbox.asks"), seen: data.seen };
    // one walk over every tab of the window, then by the tab's space
    const spaceOf = new Map(spaces().flatMap((w) => (w.tabs ?? []).map((tab) => [tab.id, w.id])));
    const all = { tabs: spaces().flatMap((w) => w.tabs ?? []) };
    const red = new Set(windowSessions(all, data).filter((s) => waitsOn(sessionWord(s.status, records.get(s.address), more))).map((s) => spaceOf.get(s.tab)));
    for (const p of projects) {
      const asks = p.tone === "red" && p.blocked > 0;
      p.dot = asks || p.spaces.some((w) => red.has(w.id)) ? "red" : p.blocked > 0 ? "green" : null;
      if (p.dot) p.blocked = Math.max(1, p.blocked);
    }
  }

  // A project's mark on its circle or chip: { dot } in the Calm look, else { count, need }.
  chipMark(projects, slug, count, t) {
    const p = projects.find((x) => x.project === slug);
    if (!this.calm) return { count, need: this.pillColour(p?.tone, t) };
    return { dot: p?.dot ? toneHex(p.dot, darkTheme()) : null };
  }

  // A pick: a chip, a ring, the "+N" menu, a rail avatar or Ctrl+Alt+0..9. Picking the picked project again goes back to All.
  pickScope(project, cx) {
    const next = picked(this.scope(), project);
    this.scopeSaved = next;
    this.moment = { flipped: [], line: false };
    this.moreOpen = false;
    if (next) this.recent = touchRecent(this.recent, next);
    try {
      localStorage.setItem("lists.scope", next ?? "");
      if (next) localStorage.setItem("lists.scope.recent", JSON.stringify(this.recent));
    } catch {
      /* The scope still holds for this session. */
    }
    cx?.notify();
  }

  // Ctrl+Alt+0..Ctrl+Alt+9 (keys.json, "projects-sidebar.scope-<n>"): 0 is All, n the n-th project in the sidebar's order.
  scopeKey(name, cx) {
    const n = String(name ?? "").match(/^scope-([0-9])$/)?.[1];
    if (n === undefined || !this.scopeOn()) return;
    const target = keyTarget(Number(n), this.scopeProjects());
    if (target !== undefined) this.pickScope(target, cx);
  }

  // The chevron of a project's label under a scope: open or close it for the moment.
  flipForNow(project, cx) {
    const flipped = this.moment.flipped.includes(project) ? this.moment.flipped.filter((p) => p !== project) : [...this.moment.flipped, project];
    this.moment = { ...this.moment, flipped };
    cx.notify();
  }

  // The project whose space is shown is the one used last (the person's answer, 2026-12-11): the rings follow it. Saved only on a change.
  noteUse(projects) {
    const used = projects.find((p) => p.spaces.some((w) => w.active))?.project;
    if (!used || this.recent[0] === used) return;
    this.recent = touchRecent(this.recent, used);
    try {
      localStorage.setItem("lists.scope.recent", JSON.stringify(this.recent));
    } catch {
      /* Kept for this session. */
    }
  }

  // The strip under the tabs (section 2.3): 26 px, chips 20 px, never wrapping, never scrolling sideways. null when off or with
  // no project to pick.
  scopeStrip(t) {
    if (!this.scopeOn()) return null;
    const projects = this.scopeProjects();
    if (!projects.length) return null;
    this.noteUse(projects);
    const dark = darkTheme();
    const colour = (slug) => colourHex(slug, dark, this.projectsText);
    const width = Number.isFinite(this.width) ? this.width : (findNode(layout(), "sidebar")?.size?.px ?? 391);
    const chips = stripChips({ projects, scope: this.scope(), width, recent: this.recent });
    const keyOf = (slug) => {
      const n = projects.findIndex((p) => p.project === slug) + 1;
      return n >= 1 && n <= 9 ? `\nCtrl+Alt+${n}` : "";
    };
    return h_flex()
      .id("scope-strip")
      .h(SCOPE.strip)
      .flex_none()
      .px(SCOPE.sides)
      .gap(SCOPE.gap)
      .items_center()
      .overflow_hidden()
      .children(
        chips.map((c) => {
          if (c.kind === "all")
            return Chip({ id: "scope-chip-all", label: "All", picked: c.picked, tip: "All projects\nCtrl+Alt+0", onClick: (cx) => this.pickScope(null, cx) });
          if (c.kind === "named")
            return Chip({ id: `scope-chip-${c.project}`, label: c.name, colour: colour(c.project), picked: c.picked, tip: c.title + keyOf(c.project), ...this.chipMark(projects, c.project, c.count, t), onClick: (cx) => this.pickScope(c.project, cx) });
          if (c.kind === "ring")
            return Ring({ id: `scope-ring-${c.project}`, letter: c.letter, colour: colour(c.project), picked: c.picked, tip: c.title + keyOf(c.project), ...this.chipMark(projects, c.project, c.count, t), onClick: (cx) => this.pickScope(c.project, cx) });
          return this.moreMenu(c, projects, colour, t);
        }),
      );
  }

  // "+N ▾": a menu of every project with a filter field (section 2.3).
  moreMenu(chip, projects, colour, t) {
    const scope = this.scope();
    const filter = this.moreFilter?.value?.() ?? "";
    const rows = menuProjects(projects, filter).map((p) =>
      h_flex()
        .id(`scope-menu-${p.project}`)
        .h(28)
        .flex_none()
        .px(8)
        .gap(8)
        .items_center()
        .rounded(7)
        .cursor_pointer()
        .text_size(TEXT.small)
        .hover((s) => s.bg(t.hover))
        .when(p.project === scope, (el) => el.bg(t.selected))
        .on_click((_e, cx) => this.pickScope(p.project, cx))
        .child(div().flex_none().size(7).rounded_full().bg(colour(p.project)))
        .child(div().flex_1().min_w(0).truncate().child(p.title))
        .when(Boolean(p.dot), (el) => el.child(Dot(`scope-menu-${p.project}-dot`, toneHex(p.dot, darkTheme()))))
        .when(!p.dot && p.blocked > 0, (el) => el.child(CountPill(p.blocked, this.pillColour(p.tone, t)))),
    );
    const trigger = h_flex()
      .id("scope-more")
      .h(SCOPE.chip)
      .flex_none()
      .px(8)
      .gap(3)
      .items_center()
      .rounded(10)
      .cursor_pointer()
      .text_size(TEXT.caption)
      .font_medium()
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`${chip.count} more projects`)
      .child(`+${chip.count}`)
      .child(Icon("chevron-down", 10));
    const body = v_flex()
      .id("scope-more-body")
      .w(240)
      .max_h(360)
      .p(5)
      .gap(1)
      .rounded(7)
      .border_1()
      .border_color(t.border)
      .bg(t.popover)
      .text_color(t.foreground)
      .when(Boolean(this.moreFocus), (el) => el.track_focus(this.moreFocus))
      .on_key_down((event, cx) => {
        if (event.key !== "escape") return;
        cx.stop_propagation();
        this.moreOpen = false;
        cx.notify();
      })
      .child(MenuLabel("Projects"))
      .when(Boolean(this.moreFilter), (el) => el.child(Input.new(this.moreFilter).h(28).flex_none().mx(3).mb(3).px(8).rounded(7).border_1().border_color(t.input).text_size(TEXT.small)))
      .child(v_flex().id("scope-more-list").min_h(0).overflow_y_scrollbar().children(rows));
    return Popover.new("scope-more-menu")
      .open(this.moreOpen)
      .anchor("top_left")
      .when(Boolean(this.moreFocus), (el) => el.track_focus(this.moreFocus))
      .on_open_change((open, cx) => {
        this.moreOpen = open;
        if (open) {
          this.moreFilter = InputState.new({ placeholder: "Filter projects" });
          this.moreFilter.on("change", (_e, cx) => cx.notify());
          // Enter picks the project when the filter leaves only one.
          this.moreFilter.on("submit", (_e, cx) => {
            const left = menuProjects(this.scopeProjects(), this.moreFilter?.value?.() ?? "");
            if (left.length === 1) this.pickScope(left[0].project, cx);
          });
          // Asked for again after a moment, as the dialogs do: the opening click may still hold the keyboard.
          const focus = () => {
            if (this.moreOpen) this.moreFilter?.focus?.();
          };
          focus();
          cx.timer?.after?.(120, focus);
          cx.timer?.after?.(300, focus);
        }
        cx.notify();
      })
      .trigger(trigger)
      .when(this.moreOpen, (el) => el.content(body));
  }

  // The dashed line under a scope (section 2.2): the spaces of no project and of the one-space projects not picked, folded into one
  // line with their names and the red count of what waits in them; a click opens them for the moment, another folds them again.
  scopeLine(blocks, open, t, machine = null) {
    const rows = blocks.flatMap((b) => b?.rows ?? []);
    const inLine = rows.map((r) => r.w);
    const waits = this.number(countInSpaces(this.waits().asks, inLine), countInSpaces(this.waits().ready, inLine));
    const title = this.scopeProjects().find((p) => p.project === this.scope())?.title ?? "";
    const words = lineText(title, blocks.map((b) => b?.rows[0]?.w.name).filter(Boolean));
    return h_flex()
      .id(machine ? `scope-line-${machine}` : "scope-line")
      .h(24)
      .mt(4)
      .mb(4)
      .flex_none()
      .px(8)
      .gap(6)
      .items_center()
      .rounded(7)
      .border_1()
      .border_dashed()
      .border_color(t.input)
      .text_size(TEXT.caption)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(open ? "Fold them again" : "Show them for now")
      .on_click((_e, cx) => {
        this.moment = { ...this.moment, line: !open }; // one moment for every machine's line
        cx.notify();
      })
      .child(Icon(`chevron-${open ? "down" : "right"}`, 11).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().child(words))
      .when(Boolean(this.machineTag(machine)), (el) => el.child(this.tagElement(`scope-line-tag-${machine}`, this.machineTag(machine), t)))
      .when(waits.n > 0, (el) => el.child(CountPill(waits.n, this.pillColour(waits.tone, t))));
  }

  // The rail's top (section 2.6): "All" and one 30 px avatar per project (a letter, a 3 px underline in its colour, its red count, a
  // pill on the picked one), then a line. Its click picks, as a chip does.
  railAvatars(t) {
    const projects = this.scopeProjects();
    if (!projects.length) return [];
    const scope = this.scope();
    const dark = darkTheme();
    const letters = ringLetters(projects);
    const avatar = (id, letter, colour, count, on, tip, slug, tone, dot = null) =>
      h_flex()
        .id(id)
        .h(34)
        .flex_none()
        .justify_center()
        .items_center()
        .relative()
        .cursor_pointer()
        .tooltip(tip)
        .on_click((_e, cx) => this.pickScope(slug, cx))
        // the pill: the picked one's mark at the rail's left
        .when(on, (el) => el.child(div().absolute().left(0).top(9).w(3).h(16).rounded(2).bg(t.foreground)))
        .child(
          h_flex()
            .size(30)
            .flex_none()
            .rounded(9)
            .justify_center()
            .items_center()
            .bg(on ? t.selected : t.raised)
            .when(Boolean(colour), (el) => el.border_b(3).border_color(colour))
            .hover((s) => s.bg(t.hover))
            .text_size(TEXT.small)
            .font_semibold()
            .text_color(on ? t.foreground : t.muted)
            .child(letter),
        )
        .when(Boolean(dot), (el) => el.child(Dot(`${id}-dot`, toneHex(dot, darkTheme())).absolute().right(10).top(1)))
        .when(!dot && count > 0, (el) => el.child(div().absolute().right(10).top(0).child(CountPill(count, this.pillColour(tone, t)))));
    return [
      avatar("scope-avatar-all", "All", null, 0, scope === null, "All projects\nCtrl+Alt+0", null),
      ...projects.map((p, i) => avatar(`scope-avatar-${p.project}`, letters[p.project], colourHex(p.project, dark, this.projectsText), p.blocked, p.project === scope, p.title + (i < 9 ? `\nCtrl+Alt+${i + 1}` : ""), p.project, p.tone, p.dot)),
      div().id("scope-rail-line").h(1).mt(4).mb(4).mx(8).flex_none().bg(t.border),
    ];
  }

  // The rail's space numbers with the project scope (section 2.6): a project's spaces carry its colour on their left edge (Calm
  // look: a soft line beside each run of neighbouring numbers of one project, SF-226); scoped, only the picked project's numbers
  // are listed.
  railRows(list, t) {
    const structure = this.structureFor(list);
    if (!structure) return list.map((r) => this.compact(r, t));
    const dark = darkTheme();
    const projectOf = new Map();
    for (const g of structure.groups) for (const id of [g.lead?.space, ...g.members].filter(Boolean)) projectOf.set(id, g.project);
    for (const [id, p] of Object.entries(structure.solo)) projectOf.set(id, p.project);
    const scope = this.scope();
    const calm = Boolean(this.calm);
    const numbers = structure.blocks.flatMap((b) => {
      const project = projectOf.get(b.id) ?? null;
      if (scope && project !== scope) return [];
      return b.rows.map((r) => ({ project, id: r.w.id, row: this.compact(r, t, !calm && project ? colourHex(project, dark, this.projectsText) : null) }));
    });
    if (!calm) return numbers.map((n) => n.row);
    const runs = [];
    for (const n of numbers) {
      const last = runs.at(-1);
      if (last && last.project === n.project) last.rows.push(n.row);
      else runs.push({ project: n.project, id: n.id, rows: [n.row] });
    }
    return runs.flatMap(({ project, id, rows }) => {
      const colour = project ? lineColour(colourHex(project, dark, this.projectsText), dark) : null;
      if (!colour) return rows;
      return [v_flex().id(`project-run-${id}`).relative().flex_none().children(rows)
        .child(div().id(`project-line-${id}`).absolute().left(4).top(4).bottom(4).w(2).rounded(1).bg(colour))];
    });
  }
}
