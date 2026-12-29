// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// The spaces list: nested worktrees and the projects as groups.
// Repository facts follow each space's first terminal.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Popover } from "gpui-base";
import {
  focused,
  machines,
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
  checking,
} from "herdr";
import { agents, inRender, panes, spaces, terminals } from "../live.js";
import { on } from "../addons.js";
import { startPolling } from "../machines.js";
import { leadMarks, leadKey, ownIcons } from "../lead-icons.js";
import { leadSeats } from "../project-lead.js";
import { dirs } from "../dirs.js";
import { projectDrop } from "../project-drag.js";
import { projectGroups, leadTabs, parseFolded, toggleFolded, indexSpaceRows, pinMarks, goneSummary, windowAliases, recordedSpaces } from "../project-groups.js";
import { headerModel, inboxOldest, inboxSlugs, leadIn, leadOpen, newsStale, windowSessions } from "../project-header.js";
import { LEADS } from "../core/roles.js";
import { LEAD_PLACES, leadTabOf, leadViewOf, onlyLeadView } from "../lead-tab.js";
import { STOPS, spaceStops, walkStops } from "../walk.js";
import { chatPane } from "../core/spaces.js";
import { leadPlacesOf } from "../lead-places.js";
import { leadSign } from "../lead-sign.js";
import { WaitsFeed, countByProject, countInSpaces } from "../waits.js";
import { Once } from "../once.js";
import { NO_UNDOS, TITLES, isHomeSpace, takenName, titlesOf } from "../project-menu.js";
import { checkName, closedEntries, leadEntry, leadOffered, offerItems } from "../project-pick.js";
import { MenuRunner, openLead, openLeadOffer, openNewMenu, openProjectMenu, readNext, request } from "./project-menu.js";
import { newSpace, openLeadPick, openPlan } from "./project-dialogs.js";
import { spaceFolder, checkoutKey, readCheckout } from "../git/checkouts.js";
import { DEFAULTS, readSettings } from "../settings.js";
import { STRIP, withStrip } from "../strip.js";
import { colourHex, lineColour, quietFill } from "../project-colour.js";
import { stripChips, scopeOf, picked, keyTarget, touchRecent, parseRecent, scopePlan, lineText, menuProjects, ringLetters, SIZES as SCOPE } from "../project-scope.js";
import { findNode } from "./find-node.js";
import { LEAD_SIGN, leadMarkOf, TEXT, Icon, IconButton, Chip, Ring, CountPill, Dot, MenuLabel } from "./ui.js";
import { Agents, SLIM } from "./agents.js";
import { openHidden, spaceArrow, spokenBy } from "../session-row.js";
import { railMark } from "../rail-mark.js";
import { stateMark } from "../state-mark.js";
import { every, go } from "../repeat.js";
import { groupWord, sessionWord, toneHex, waits as waitsOn } from "../core/session-state.js";

const rowHeight = ({ tree }) => (tree ? 28 : 30);
// How far right the rows of a project start. The space on the left is where its line runs.
const STEP = 15;
// How tall the bar is at the left of the space on screen while its project's lead is open.
const HERE = 16;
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
    // The spaces whose arrow opened them (see `listed`).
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
    this.file = { leads: {}, text: "", sure: false }; // leads: canonical lead space id -> { tab, icon, project, bound }; text: "" = nothing usable, no groups
    this.newsSince = {}; // project slug -> when the oldest digest waiting in its tab lead's inbox was written (contract section 9)
    // What waits on the person (SF-160): the number on a project's row, chip and avatar.
    this.feed = new WaitsFeed();
    this.feed.start(cx, (cx) => cx.notify(), projectsOn);
    this.waitsCache = null;
    this.now = {}; // what one draw works out once (rowsNow, windowNow, dataNow, heads, leadShown)
    this.before = new Map(); // space id -> the tab the person was on there, before the lead's (noteTab)
    this.headLeads = new Map(); // lead space id -> its header's model, for the headers of the current draw that stand for a lead
    this.aliases = {}; // open canonical id -> the recorded one it was reopened as, for the current draw (space-identity.js)
    this.projectFolded = [];
    try {
      this.projectFolded = parseFolded(localStorage.getItem("projects.folded"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.declined = []; // the projects whose offer of a lead got "Not now" (SB-82), kept like the folds
    try {
      this.declined = parseFolded(localStorage.getItem("projects.no-lead-offer"));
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
    // The deleted project the "+" may bring back (SF-251), asked of hp when projects.json changes and after a change of the menu's.
    this.undos = NO_UNDOS;
    this.undosOnce = new Once(30000);
    this.readLeads(cx);
    every(cx, 5000, (cx) => this.readLeads(cx));
    this.hovered = null; // the project whose header the pointer is on: it shows the menu's "…"
    this.naming = null; // the project whose name is being written in its heading (startNaming)
    this.focusRow = null; // the project whose heading has the keyboard after that
    this.rowFocus = cx.focus_handle?.() ?? null;
    new MenuRunner(
      (cx) => {
        this.readLeads(cx);
        this.readUndos(cx);
      },
      (name, cx) => (this.otherCommand?.(name, cx) ? null : this.scopeKey(name, cx)),
      { text: () => this.projectsText, core: () => this.coreName ?? null, name: (slug, given, cx) => this.startNaming(slug, given, cx),
        later: (slug, cx) => { this.decline([...this.declined.filter((x) => x !== slug), slug]); cx.notify(); },
        made: (slug) => this.declined.includes(slug) && this.decline(this.declined.filter((x) => x !== slug)) }, // a deleted one had this id
    ).start(cx);
    // A git call, on another machine a process there: only when its answer could have changed (see `due`).
    every(cx, 250, (cx) => this.checkNew(cx));
  }

  decline(slugs) {
    this.declined = slugs;
    try {
      localStorage.setItem("projects.no-lead-offer", JSON.stringify(slugs));
    } catch {
      /* It still holds for this session. */
    }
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
    return withStrip(read);
  }

  // A read that is asked for while one runs is made after it: the running one may have read before the change.
  readUndos(cx) {
    if (checking() || !projectsOn()) return;
    const n = this.undosOnce.take();
    if (!n) return void (this.undosAgain = true);
    return go(cx, async (cx) => {
      const now = await readNext();
      this.undosOnce.done(n);
      if (!this.undosOnce.fresh(n)) return;
      this.undosFailed = now === null; // asked again on the next tick
      if (now !== null && JSON.stringify(now) !== JSON.stringify(this.undos)) {
        this.undos = now;
        cx.notify();
      }
      if (this.undosAgain) {
        this.undosAgain = false;
        this.readUndos(cx);
      }
    });
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    this.updateColors(sp);
    this.noteTab(sp);
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const ps = panes();
    this.publishLeads();
    this.publishTitles();
    this.publishLeadPlaces(sp, now);
    const due = this.due(now, sp, ps);
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
    this.publishStops(now); // after the look above: it reads the rows, which counts a ready space as shown
  }

  // Tells the tab bar where next and previous go (walk.js): made from the list as it is drawn. Looked at once a second and said
  // when it changed; a hidden panel isn't drawn, so this goes by the clock.
  publishStops(now) {
    if (this.stopsAt && now - this.stopsAt < 1000) return;
    this.stopsAt = now;
    this.now = {}; // the last draw's rows are not the window's any more
    this.scopeCache = null;
    const stops = this.stops();
    const text = JSON.stringify(stops);
    if (text === this.stopsText) return;
    this.stopsText = text;
    setShared(STOPS, stops);
  }

  // Both walks over the list as drawn: a picked project alone, a folded one as its lead, no machine that is away.
  stops() {
    const data = this.dataNow();
    const layouts = machines();
    const away = (m) => Boolean(m) && (layouts.some((k) => k.name === m && k.layout !== "ready")
      || this.machines.some((k) => k.name === m && k.state && k.state !== "connected"));
    const scope = this.scopeOn() ? this.scope() : null;
    const heads = this.heads();
    const groups = this.outline().filter((o) => !scope || o.project === scope).map((o) => {
      const head = o.project ? heads.find((h) => h.g.project === o.project && h.home && o.spaces.includes(h.home)) : null;
      const lead = head && !away(head.home.machine) ? this.leadStop(head, data) : null;
      return {
        project: o.project,
        // the narrow rail lists every space, whatever is folded in the wide panel
        folded: Boolean(o.project) && !this.collapsed() && (scope ? this.moment.flipped : this.projectFolded).includes(o.project),
        lead,
        spaces: o.spaces.filter((w) => !away(w.machine)).map((w) =>
          spaceStops(w, data, { leadTab: lead?.space === w.id ? lead.tab : null, before: this.before.get(w.id), isView: leadViewOf })),
      };
    });
    return walkStops(groups, this.pinned?.() ?? []);
  }

  // The stop of a project's lead, in its own tab; null while it has none in the window.
  leadStop(head, data) {
    const w = head.home;
    if (!head.lead.lead || head.lead.lost) return null;
    const { session, tabs } = leadIn(w, { tab: head.g.lead.tab, project: head.g.project, bound: Boolean(this.leadMark(w)?.bound) }, data);
    const tab = session?.tab ?? tabs[0];
    const chat = session && chatPane(data.terminals.find((k) => k.address === session.address));
    const pane = session?.pane ?? data.panes.find((p) => p.tab === tab && p.pane === chat)?.pane;
    return tab ? { space: w.id, tab, ...(pane ? { pane } : {}), ...(session ? { address: session.address } : {}) } : null;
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
      let sure = false; // read, or known to be absent: what it says of the leads may be told (publishLeadPlaces)
      const newsSince = {};
      try {
        if (!this.coreName) {
          const r = await hc(["server", "status", "--json"]);
          if (r.code === 0) this.coreName = JSON.parse(r.stdout).core?.name ?? null;
        }
        const dir = appHome().replace(/\/[^/]+\/?$/, ""); // ~/.config
        text = await readTextFile(`${dir}/herdr-projects/projects.json`);
        sure = Boolean(this.coreName);
        icons = leadMarks(text, this.coreName ?? "");
        const seats = leadSeats(text, this.coreName ?? "", await this.readKept());
        for (const [id, seat] of Object.entries(seats)) if (icons[id]) Object.assign(icons[id], seat);
        for (const id of Object.keys(ownIcons(text, this.coreName ?? "").spaces)) if (icons[id]) icons[id].own = true;
      } catch {
        /* Unreadable: no icons, no groups. */
        text = "";
      }
      for (const slug of inboxSlugs(text, this.coreName ?? "")) {
        try {
          const path = `${home()}/.local/share/herdr-projects/state/news/lead-inbox/${slug}.json`;
          const text = await readTextFile(path);
          const oldest = inboxOldest(text);
          if (oldest) newsSince[slug] = oldest;
        } catch {
          /* Unreadable: no news. */
        }
      }
      const settings = await this.readSettingsFile();
      this.leadsOnce.done(n);
      if (!this.leadsOnce.fresh(n)) return;
      if (this.undosFailed) this.readUndos(cx);
      if (typeof text !== "string") text = "";
      const written = text !== this.file.text;
      if (written || JSON.stringify([icons, newsSince, settings]) !== JSON.stringify([this.file.leads, this.newsSince, this.settings]) || sure !== this.file.sure) {
        this.newsSince = newsSince;
        this.settings = settings;
        this.file = { leads: icons, text, sure };
        if (written) this.readUndos(cx);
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

  // Whether the project chose its icon itself; without one its lead is drawn as the lead's sign.
  ownIcon(project) {
    if (this.ownCache?.file !== this.projectsText) this.ownCache = { file: this.projectsText, projects: ownIcons(this.projectsText, this.coreName ?? "").projects };
    return this.ownCache.projects[project] === true;
  }

  // The icon on a space's own row (LEAD_SIGN: the lead's sign, the project chose none). A bare-space lead marks that row. A tab lead marks the row of its tab instead (leadTabIcon);
  // the space row carries it only when that tab has no row of its own (closed space, tab without an AI session, plain
  // view), and no one when nobody leads (no tab of that name, or the lead's session is closed). A header that stands
  // for a tab lead carries the icon alone.
  leadIcon(w) {
    const m = this.leadMark(w);
    if (!m) return undefined;
    const icon = m.own ? m.icon : LEAD_SIGN;
    if (m.tab === null) return icon;
    if (this.headLeads.has(w.id)) return undefined;
    if (m.bound ? !leadIn(w, m, this.windowData()).tabs.length : !leadTabs(w.tabs, m.tab).length) return undefined;
    const own = this.under && this.listed(w) && this.tabRowShown?.(w, m.tab);
    return own ? undefined : icon;
  }

  // The icon for one session's row, when it is its space's lead (its tab is the lead tab, before the lead has its session) and no
  // header stands for it.
  leadTabIcon(w, tab, address) {
    if (this.headLeads.has(w.id)) return undefined;
    const m = this.leadMark(w), icon = m?.own ? m.icon : LEAD_SIGN;
    if (m?.tab && m.bound) return leadIn(w, m, this.windowData()).session?.address === address ? icon : undefined;
    return m?.tab && leadTabs([tab], m.tab).length ? icon : undefined;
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

  // The sessions that lead a project, by address (an Assistant with none yet: its tab's id; core/roles.js). data: the
  // lists the draw already holds.
  leadSessions(data) {
    const found = new Set();
    if (Object.keys(this.leads ?? {}).length) {
      this.aliases = this.readAliases(this.windowNow());
      for (const w of data.spaces) {
        const mark = this.leadMark(w);
        if (!mark) continue;
        const { session, tabs } = leadIn(w, mark, data);
        const id = session?.address ?? (mark.tab === null ? tabs[0] : null);
        if (id) found.add(id);
      }
    }
    this.leadsNow = [...found];
    this.placesAt = 0; // the window's lists changed: who leads where is worked out again (publishLeadPlaces)
    return found;
  }

  // Tells the tab bar and the pane headers, which don't read the projects' file. From checkNew, never a draw: setShared draws again.
  publishLeads() {
    const text = JSON.stringify(this.leadsNow ?? null);
    if (!this.leadsNow || text === this.leadsText) return;
    this.leadsText = text;
    setShared(LEADS, this.leadsNow);
  }

  // Tells the New space dialog which projects there are, for its Project field (SF-250); null while the projects are off.
  publishTitles() {
    if (projectsOn() && !this.file.sure) return; // not read yet: nothing to say
    const titles = projectsOn() ? Object.values(titlesOf(this.projectsText)) : null;
    const text = JSON.stringify(titles);
    if (text === this.titlesSaid) return;
    this.titlesSaid = text;
    setShared(TITLES, titles);
  }

  // Tells the tab bar who leads which space, for the lead's pinned tab (lead-places.js). Said only once the projects' file and this
  // computer's spaces have been read: before that every project would look as if it had no lead, and its tabs would close.
  // Worked out after a draw, when something has changed, and at least every 5 s: a hidden panel isn't drawn.
  publishLeadPlaces(sp, now) {
    if (this.placesAt && now - this.placesAt < 5000) return;
    this.placesAt = now;
    if (!this.coreName) return; // whose tabs are ours isn't known yet
    let places = { machine: this.coreName, leads: {}, spaces: {} };
    if (projectsOn()) {
      if (!this.file.sure) return;
      const window = this.openWindow();
      if (this.projectsText) {
        if (!window.seen.complete || !terminals().length) return;
        this.aliases = this.readAliases(window);
        places = leadPlacesOf({ text: this.projectsText, machine: this.coreName, window: window.seen, data: this.windowData(),
          spaces: sp.map((w) => [leadKey(w.id, this.coreName), w]).filter(([id]) => id),
          boundTo: (w, project) => { const m = this.leadMark(w); return Boolean(m?.bound) && m.project === project; },
          worktrees: this.worktreesOf(sp) });
        if (!places) return;
      }
    }
    const text = JSON.stringify(places);
    if (text === this.placesText) return;
    this.placesText = text;
    setShared(LEAD_PLACES, places);
  }

  // Each worktree space with its repo's main space, as far as Git has been asked.
  worktreesOf(sp) {
    const ps = panes();
    const found = sp.map((w) => ({ w, g: this.git[checkoutKey(w, ps)] }));
    return found.flatMap(({ w, g }) => {
      const main = g?.linked && found.find((m) => m.g && !m.g.linked && m.g.repo === g.repo && m.w.machine === w.machine);
      return main ? [[w.id, main.w.id]] : [];
    });
  }

  // A project's name, written in its heading (SF-247): after "Make it a project" (made) and from the project menu's Rename. Enter
  // saves and Esc doesn't; the field closes when the keyboard leaves it. The narrow strip has no heading to write in.
  startNaming(slug, { title, made = false } = {}, cx) {
    const now = title ?? titlesOf(this.projectsText)[slug];
    if (typeof now !== "string" || this.collapsed()) return;
    const input = InputState.new({ placeholder: "Project name", value: now });
    const naming = { slug, title: now, made, input, error: "", at: Date.now(), pane: focused()?.pane ?? null };
    this.naming = naming;
    input.on("submit", (_e, cx) => this.commitName(cx));
    // the menu that asked for it is still closing and may take the keyboard: a blur right at the start is that, not the person
    input.on("blur", (_e, cx) => {
      if (this.naming !== naming || Date.now() - naming.at < 600) return;
      this.naming = null;
      cx.notify();
    });
    const focus = () => {
      if (this.naming !== naming) return;
      input.focus();
      input.set_selected_range({ start: 0, end: now.length });
    };
    focus();
    cx.timer?.after?.(120, focus);
    cx.timer?.after?.(300, focus);
    cx.notify();
  }

  commitName(cx) {
    const n = this.naming;
    if (!n) return;
    const { name, problem } = checkName(n.input.value(), n.title);
    if (problem === "That is the name already") return this.endNaming(cx);
    n.error = problem ?? takenName(name, n.slug, this.projectsText) ?? "";
    if (n.error) return cx.notify();
    request({ action: "rename", project: n.title, args: { title: name, ...(n.made ? { naming: true } : {}) } });
    this.endNaming(cx);
  }

  // The field closes and the keyboard is on the project's heading; Esc there gives it back to where it was.
  endNaming(cx) {
    const n = this.naming;
    this.naming = null;
    this.focusRow = n ? { slug: n.slug, pane: n.pane } : null;
    this.rowFocus?.focus();
    cx.notify();
  }

  // The heading while its name is written: its dot and the field, and under them what is wrong with the name.
  namingRow(g, colour, t) {
    const n = this.naming;
    const red = t.blocked ?? t.ansi1;
    return v_flex()
      .id(`project-naming-${g.project}`)
      .flex_none()
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        this.endNaming(cx);
      })
      .child(h_flex()
        .h(28)
        .px(8)
        .gap(7)
        .items_center()
        .child(div().id(`project-dot-${g.project}`).flex_none().size(8).rounded(2).bg(colour))
        .child(Input.new(n.input).h(24).flex_1().min_w(0).px(6).rounded(6).border_1().border_color(n.error ? red : t.input).text_size(TEXT.body)))
      .when(Boolean(n.error), (el) => el.child(div().id(`project-name-error-${g.project}`).pl(23).pb(2).text_size(TEXT.caption).text_color(red).child(n.error)));
  }

  menu(w) {
    // Skepr's menu, not Herdr's own ("menu"): it has Space settings…. A popup is as tall as its items; height is only the most.
    // On the narrow rail a number says nothing of what it is, so there a project's space heads its menu with both names.
    const project = this.collapsed() ? this.heads().find((h) => h.spaces.some((x) => x.id === w.id))?.g.title : null;
    openOverlay({
      mod: "menu-tasks",
      kind: "popup",
      width: 210,
      height: (project ? 300 : 260) + 120,
      props: { tab: "space", target: { id: w.id }, ...this.projectEntries(w), ...(project ? { heading: { space: w.name, project } } : {}) },
    });
  }

  // What a space's menu offers of the projects (SF-247, SF-248): a space of one, Take out and Move to; a space of none, Make it a project
  // and, where there is a project, Add to. to: the projects it could go to, their names and colours. Nothing with the add-on off.
  projectEntries(w) {
    if (!projectsOn()) return {};
    // a worktree's row hangs under its repo, whose block a heading may hold: the project doesn't record it
    if (this.rowsNow().find((r) => r.w.id === w.id)?.tree) return {};
    const head = this.heads().find((h) => h.spaces.some((x) => x.id === w.id));
    const make = !head && this.mayBecomeProject(w);
    if (!head && !make) return {};
    const dark = darkTheme();
    const to = Object.entries(titlesOf(this.projectsText))
      .filter(([slug]) => slug !== head?.g.project)
      .map(([slug, title]) => ({ title, colour: colourHex(slug, dark, this.projectsText) }));
    return head ? { member: head.g.title, to } : { project: true, ...(to.length ? { to } : {}) };
  }

  // "Make it a project" is offered for a space of no project: not one under a heading, not a worktree's row under its repo, not a
  // home space, and with the add-on on.
  mayBecomeProject(w) {
    if (!projectsOn()) return false;
    if (this.heads().some((h) => h.spaces.some((x) => x.id === w.id))) return false;
    if (this.rowsNow().find((r) => r.w.id === w.id)?.tree) return false;
    return !isHomeSpace(this.projectsText, this.coreName ?? "", leadKey(w.id, this.coreName));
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

  // One draw's rows, open spaces and lists, each asked for once.
  rowsNow() {
    return (this.now.rows ??= this.ordered());
  }

  windowNow() {
    this.rowsNow(); // it says which new spaces are drawn
    return (this.now.window ??= this.openWindow());
  }

  dataNow() {
    return (this.now.data ??= this.windowData());
  }

  // The machines that aren't this computer; with none, no machine has a header.
  remotes(rows) {
    return [...new Set([...rows.map((r) => r.w.machine).filter(Boolean), ...this.machines.map((m) => m.name)])].sort();
  }

  // The projects with a heading, on every machine: [{ g, spaces: those under it, home: the lead's space, lead: headerModel(), shown }].
  // shown: false while its machine is folded. Worked out before any row is drawn: the lead of one has no row of its own.
  heads() {
    if (this.now.heads) return this.now.heads;
    const out = (this.now.heads = []);
    if (!this.projectsText) return out;
    const machines = new Map();
    for (const r of this.rowsNow()) machines.set(r.w.machine ?? null, [...(machines.get(r.w.machine ?? null) ?? []), r]);
    const folds = this.settings.machine_tags !== true && this.remotes(this.rowsNow()).length > 0;
    for (const [m, list] of machines) {
      const structure = this.structureFor(list, this.windowNow());
      if (!structure) continue;
      const byId = new Map(structure.blocks.map((b) => [b.id, b]));
      for (const g of structure.groups) {
        const home = byId.get(g.lead?.space)?.rows[0]?.w;
        const lead = headerModel({ group: g, space: home, data: this.dataNow(), bound: Boolean(home && this.leadMark(home)?.bound) });
        const spaces = [g.lead?.space, ...g.members].flatMap((id) => byId.get(id)?.rows ?? []).map((r) => r.w);
        out.push({ g, spaces, home, lead, shown: !(folds && this.folded.has(m)) });
      }
    }
    return out;
  }

  // The spaces in the order of this list, for the Agents tab (agents-view.js): each machine's projects and its spaces of no project,
  // this computer first; a machine or project folded here counts the same.
  outline() {
    const machines = new Map();
    for (const r of this.rowsNow()) machines.set(r.w.machine ?? null, [...(machines.get(r.w.machine ?? null) ?? []), r]);
    const dark = darkTheme();
    const loose = (m, spaces) => ({ project: null, title: null, colour: null, machine: m, spaces });
    return [null, ...[...machines.keys()].filter(Boolean).sort()].flatMap((m) => {
      const list = machines.get(m) ?? [];
      const structure = this.projectsText ? this.structureFor(list, this.windowNow()) : null;
      if (!structure) return list.map((r) => loose(m, [r.w]));
      const rowsOf = new Map(structure.blocks.map((b) => [b.id, b.rows.map((r) => r.w)]));
      const groups = new Map(structure.groups.map((g) => [g.project, g]));
      return structure.layout.map((item) => {
        if (item.group === undefined) return loose(m, rowsOf.get(item.id));
        const g = groups.get(item.group);
        const spaces = [g.lead?.space, ...g.members].flatMap((id) => rowsOf.get(id) ?? []);
        return { project: g.project, title: g.title, colour: colourHex(g.project, dark, this.projectsText), machine: m, spaces };
      });
    });
  }

  // The leads a heading stands for, which have no row among their space's sessions: [{ address, space }]. An Assistant that leads keeps
  // its row.
  leadsAside() {
    return (this.now.aside ??= this.heads().filter((h) => h.g.lead?.tab && h.lead.session).map((h) => ({ address: h.lead.session, space: h.home.id })));
  }

  // The project whose lead is open on screen, when its heading is drawn: { space, address }, or null. That heading is the one row lit.
  leadShown() {
    if (this.now.shown === undefined) this.now.shown = this.leadOpenIn(this.heads().filter((h) => h.shown));
    return this.now.shown;
  }

  leadOpenIn(heads) {
    for (const h of heads) {
      const w = h.spaces.find((x) => x.active);
      if (!w) continue;
      const home = h.g.lead?.tab && h.home === w ? leadIn(w, { tab: h.g.lead.tab, project: h.g.project, bound: Boolean(this.leadMark(w)?.bound) }, this.dataNow()) : null;
      if (leadOpen(w, { project: h.g.project, home }, this.dataNow(), leadViewOf)) return { space: w.id, address: h.lead.session };
    }
    return null;
  }

  // The tab a space shows.
  shownTab(w) {
    return w.tabs?.find((tab) => tab.active)?.id ?? (w.active ? focused()?.tab : null) ?? null;
  }

  // Remembers the tab the person is on in the open space, unless it is the lead's.
  noteTab(sp) {
    const w = sp.find((s) => s.active);
    const tab = w && this.shownTab(w);
    if (tab && leadTabOf(w)?.id !== tab) this.before.set(w.id, tab);
  }

  // Where a press on a space leads while the space shows the lead's tab: the tab the person was on before it, else (after a
  // restart) the Assistant's, else the first of its own. Null: the space shows a tab of its own, or has no other.
  tabBefore(w) {
    const lead = leadTabOf(w);
    if (!lead || this.shownTab(w) !== lead.id) return null;
    const data = this.windowData();
    const sessions = windowSessions(w, data);
    // Beside the lead in that tab another session has the focus: the person is there already.
    if (w.active && sessions.some((s) => s.focused && s.status !== null && s.address !== lead.lead?.address)) return null;
    const own = w.tabs.filter((tab) => tab.id !== lead.id && !onlyLeadView(tab.id, data.panes)).map((tab) => tab.id);
    const assistant = [...Object.values(data.slots ?? {}).map((s) => s.tab), ...sessions.filter((s) => s.assistant).map((s) => s.tab)];
    return [this.before.get(w.id), ...assistant, ...own].find((id) => own.includes(id)) ?? null;
  }

  // A press on a space, on its row or its number in the rail.
  openSpace(id) {
    const w = spaces().find((s) => s.id === id);
    const back = w ? this.tabBefore(w) : null;
    run("space.select", { id });
    if (back) run("tab.select", { id: back });
  }

  // Every open space's id in the order the list draws them: each machine's projects, then its spaces of no project, this computer
  // first. What a fold hides counts too.
  drawnOrder() {
    let items = this.outline();
    // Under a project scope the picked project is drawn first on its machine (scopePlan).
    const scope = this.scopeOn() ? this.scope() : null;
    if (scope) {
      const machines = [...new Set(items.map((o) => o.machine))];
      const rank = (o) => machines.indexOf(o.machine) * 2 + (o.project === scope ? 0 : 1);
      items = [...items].sort((a, b) => rank(a) - rank(b));
    }
    return items.flatMap((o) => o.spaces.map((w) => w.id));
  }

  positionsNow() {
    return new Map(this.drawnOrder().map((id, k) => [id, k + 1]));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.rowsNow();
    this.noteTab(spaces());
    this.headLeads = new Map();
    this.blockAbove = null; // what stands above the next block (blockGap)
    this.namingDrawn = false;
    this.headed = new Set(); // the spaces under a project's heading in this draw (lineTitle, withDragging)
    this.projectAbove = false; // a project stands above with no "No project" label after it yet (noProject)
    this.firstLoose = {}; // machine -> Herdr's index of its first space of no project, where it has projects (withDragging)
    this.window = this.windowNow();
    this.aliases = this.readAliases(this.window);
    // The rail's numbers count as the list is drawn.
    this.positions = collapsed ? this.positionsNow() : null;
    // `under`, set by the lists view, adds rows beneath a space: its agents.
    const draw = (r) => {
      if (collapsed) return [this.compact(r, t)];
      if (this.listed(r.w)) return [this.row(r, t), ...(this.under?.(r) ?? [])];
      this.passed?.(r.w);
      return [this.row(r, t)];
    };
    const remote = this.remotes(rows);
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

  // The space above a block of the list, by what stands above it. kind: "open" or "shut" (a project's heading),
  // "other" (a space of no project).
  blockGap(kind) {
    const above = this.blockAbove;
    this.blockAbove = kind === "open" ? "open" : "other";
    if (above === "open") return 8;
    if (kind === "other") return 0;
    if (above === null) return 6;
    return kind === "open" ? 8 : 6;
  }

  // The strip left of a row that stands right of a project's line. It is a part of the row, so the caller gives it what a
  // press on the row does; the two stand side by side (stepped), so a press runs once.
  strip(id) {
    return div().id(id).flex_none().w(STEP).self_stretch();
  }

  stepped(strip, row) {
    return h_flex().flex_none().child(strip).child(row.flex_1().min_w(0));
  }

  // An open or folded project: its gap, heading and rows, and the line in its colour from the square in the heading
  // down to its last row.
  projectBlock(g, rows, folded, gap, dark) {
    const colour = !folded && rows.length > 1 ? lineColour(colourHex(g.project, dark, this.projectsText), dark) : null;
    return v_flex()
      .id(`project-body-${g.project}`)
      .relative()
      .flex_none()
      .pt(gap)
      .children(rows)
      .when(Boolean(colour), (el) => el.child(div().id(`project-line-${g.project}`).absolute().left(11).top(gap + 25).bottom(6).w(2).rounded(1).bg(colour)));
  }

  // The quiet words above the spaces of no project, where a project stands above them: words only, no press, menu or count.
  noProject(machine, t) {
    this.projectAbove = false;
    this.blockAbove = "other";
    return v_flex()
      .id(`no-project-${machine ?? "local"}`)
      .flex_none()
      .pt(10)
      .child(h_flex().h(24).px(8).items_center().text_size(TEXT.caption).text_color(t.dim).child("No project"));
  }

  // A space of no project.
  looseBlock(w, rows, gap) {
    return gap ? [v_flex().id(`loose-gap-${w.id}`).flex_none().pt(gap).children(rows)] : rows;
  }

  // The rows with each project's spaces gathered under its heading, the lead first (SF-226): they stand right of a line in the
  // project's colour (projectBlock), in a project of one space too (SB-65).
  // The structure comes from projects.json alone (project-groups.js); with anything unusable the rows are drawn without it.
  // The narrow rail has no headings: a line in the project's colour beside its numbers (railRows).
  projectRows(list, draw, t, collapsed) {
    // Under its own header a machine starts anew; with machine_tags no header stands between two machines.
    if (!this.tagged) {
      this.blockAbove = null;
      this.projectAbove = false;
    }
    const flat = () => list.flatMap(draw);
    if (!this.projectsText) return flat();
    if (collapsed) return this.railRows(list, t);
    const structure = this.structureFor(list);
    if (!structure) return flat();
    const { blocks, groups, layout } = structure;
    const dark = darkTheme();
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const byProject = new Map(groups.map((g) => [g.project, g]));
    const data = groups.length ? this.dataNow() : null; // asked only for a heading
    // A project's drag is off under a scope (its rows are not in the file's order there): no drop line.
    const drop = this.scopeOn() && this.scope() ? null : this.projectDropFor(blocks, groups, layout, list[0]?.w.machine ?? null);
    const out = [];
    // Under a project scope (SB-52) the items come in the scope's order, the others folded; without one, as they are. A machine with
    // no project of its own folds its spaces into the dashed line too.
    const scope = this.scopeOn() ? this.scope() : null;
    const plan = scopePlan(layout, scope, this.moment);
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
        // Under a scope the dashed line says it.
        if (this.projectAbove && !scope) out.push(this.noProject(list[0]?.w.machine ?? null, t));
        if (groups.length) this.firstLoose[list[0]?.w.machine ?? ""] ??= block[0].i;
        chunk.push(...this.looseBlock(block[0].w, block.flatMap(draw), this.blockGap("other")));
      } else {
        const g = byProject.get(item.group);
        this.projectAbove = true;
        const inside = [g.lead?.space, ...g.members].filter(Boolean);
        const folded = entry.folded ?? this.projectFolded.includes(g.project);
        if (folded && scope) inside.forEach(hidden);
        const blocksInside = inside.map((id) => byId.get(id));
        const gone = goneSummary(g);
        // Under a scope the chevron opens or closes the project for the moment; the person's own folds stay as they are.
        const flip = scope ? (cx) => this.flipForNow(g.project, cx) : null;
        for (const b of blocksInside) for (const r of b.rows) this.headed.add(r.w.id);
        const rows = [this.projectHeader(g, blocksInside, folded, t, data, gone, flip)];
        if (!folded) {
          for (const id of inside) rows.push(...byId.get(id).rows.flatMap((r) => draw({ ...r, step: true })));
          for (const row of gone.rows) rows.push(this.goneRow(g, row, blocksInside[0], t));
        }
        chunk.push(this.projectBlock(g, rows, folded, this.blockGap(folded ? "shut" : "open"), dark));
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
      this.structures.set(key, projectGroups(this.projectsText, this.coreName ?? "", ids, window.seen));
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
    const heads = this.heads();
    const leads = new Set(heads.map((h) => h.lead.session).filter(Boolean));
    this.pinCache = pinMarks(heads.map((h) => h.g), pins.map((p) => ({ address: p.address, space: leadKey(p.space, this.coreName), lead: leads.has(p.address) })));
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
      .text_color(t.muted)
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
  goneRow(g, row, first, t) {
    // What a press does; the strip left of the row does the same.
    const wire = (el) => el
      .on_click(() => openPlan("repair", { project: g.title }))
      .on_mouse_down("left", () => {
        // A press here is a fresh press, as on the header's buttons: a drag left over from a release outside the window ends.
        this.dragProject = null;
        this.pressed = null;
        this.over = null;
      })
      .on_mouse_move((_e, cx) => this.dragOverProject(first?.id, first?.rows[0]?.w, g.project, cx))
      .on_mouse_up("left", (_e, cx) => this.releaseOverProject(cx));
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
    return this.stepped(wire(this.strip(`strip-gone-${g.project}-${row.id}`).cursor_pointer()), line);
  }

  // The project's heading (SF-191): its dot and name, what waits in it beside the name, and a quiet "Lead" button at the right that
  // opens the lead and holds the lead's own state (project-header.js). A click anywhere else folds; the arrow is drawn when folded or
  // under the pointer. The number leaves out the lead's question (its button says it) and, open, the questions the rows below already
  // say. Open, a word of its own says what a worker or reviewer with no row says in a listed space, when the number doesn't hold it.
  projectHeader(g, inside, folded, t, data, gone, flip = null) {
    // one field, on the first heading of a project that is on two machines
    if (this.naming?.slug === g.project && !this.namingDrawn) {
      this.namingDrawn = true;
      return this.namingRow(g, colourHex(g.project, darkTheme(), this.projectsText), t);
    }
    const w = inside.find((b) => b.id === g.lead?.space)?.rows[0]?.w;
    const lead = headerModel({ group: g, space: w, data, stale: newsStale(this.newsSince[g.project], Date.now()), bound: Boolean(w && this.leadMark(w)?.bound) });
    if (lead.icon) this.headLeads.set(w.id, lead);
    // The heading is the only row the lead has here (an Assistant that leads has one while the project is open): the next-agent keys
    // stop at it. (Not when it is pinned, nor in the plain view, where the agents are listed below.)
    if (this.under && lead.session && (folded || g.lead.tab) && !this.pinnedLead?.(lead.session)) this.leadRowShown?.(lead.session);
    const leadSay = this.fits(lead.session ? sessionWord(lead.state, (data?.terminals ?? []).find((k) => k.address === lead.session), { asks: shared("inbox.asks") }) : null);
    const fold = flip ?? ((cx) => {
      this.projectFolded = toggleFolded(this.projectFolded, g.project);
      this.stopsAt = 0;
      try {
        localStorage.setItem("projects.folded", JSON.stringify(this.projectFolded));
      } catch {
        /* The fold still works for this session. */
      }
      cx.notify();
    });
    // Who leads now, for the picker: it can't tell from projects.json.
    const now = w && this.leadMark(w)?.bound ? { now: { bound: true, session: lead.session } } : {};
    const menu = () => openProjectMenu({ ...(this.collapsed() ? { rail: true } : {}), project: g.project, title: g.title, open: lead.open, machine: this.coreName ?? null, lead: leadEntry({ project: g.project, spaces: spaces(), projectsText: this.projectsText, machine: this.coreName, ...now.now }), ...now, stale: this.needsRepair(g) });
    const chevron = Icon(`chevron-${folded ? "right" : "down"}`, 11);
    // Does an Assistant that leads have its row below (lists.js)? It says the word then, and the button keeps the dot of what waits or is ready.
    const rowed = Boolean(this.under) && !folded && Boolean(lead.session) && !this.pinnedLead?.(lead.session) && this.listed(w) && Boolean(this.leadListed?.(w));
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
    // The lead is open: this row is the lit one, folded too, where it also says in which space the person is.
    // An Assistant that leads has its row for that; folded, only this one.
    const shown = this.leadShown();
    const here = shown
      ? inside.flatMap((b) => b.rows).find((r) => r.w.id === shown.space)?.w
      : folded && w?.active && lead.focused && !this.pinnedLead?.(lead.session) ? w : undefined;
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
      .when(Boolean(here), (el) => el.bg(t.selected))
      .when(!here, (el) => el.hover((s) => s.bg(t.hover)))
      .tooltip(g.title)
      .when(this.focusRow?.slug === g.project && Boolean(this.rowFocus), (el) => el.track_focus(this.rowFocus).on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.focusRow?.pane) run("pane.focus", { pane: this.focusRow.pane });
        this.focusRow = null;
        cx.notify();
      })), { g, inside, flip, menu, click: fold })
      .child(div().id(`project-dot-${g.project}`).flex_none().size(8).rounded(2).bg(colour))
      .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(g.title))
      .when(Boolean(tag), (el) => el.child(this.tagElement(`project-tag-${g.project}-${inside[0].rows[0].w.machine}`, tag, t)))
      .when(folded || this.hovered === g.project, (el) => el.child(this.foldButton(g, folded, chevron, fold, t)))
      // cut first: the project's name keeps its room
      .when(Boolean(here) && folded, (el) => el.child(div().id(`project-open-${g.project}`).flex_shrink(1000).min_w(0).truncate().text_size(TEXT.body).text_color(t.muted).tooltip(`You are in ${here.name}`).child(here.name)))
      .when(Boolean(gone.lead), (el) => el.child(div().flex_none().text_color(t.muted).child(gone.lead)))
      .when(Boolean(gone.text), (el) => el.child(div().min_w(0).truncate().text_color(t.muted).tooltip(gone.text).child(gone.text)))
      .when(Boolean(shownSay), (el) => el.child(folded
        ? stateMark(`project-state-${g.project}`, shownSay, { short: shownShort }).when(shownShort, (m) => m.tooltip(`In its spaces: ${shownSay.word}`))
        : this.openHidden(stateMark(`project-state-${g.project}`, shownSay, { short: shownShort }), shownSay, outside)))
      // narrow with the lead's word too: the number alone, so that the project's name keeps its room
      .when(counted, (el) => el.child(this.waitsBadge(g, number, (this.width ?? Infinity) < SLIM && Boolean(leadSay))))
      .child(div().flex_1().min_w(0))
      .when(this.hovered === g.project, (el) => el.child(this.menuButton(g, menu, t)))
      .when(Boolean(lead.icon), (el) => el.child(this.leadButton(g, lead, (rowed || here) && leadSay?.tone === "quiet" ? null : leadSay, { short: rowed, others: counted || Boolean(shownSay), lit: Boolean(here) }, t)))
      .when(lead.lost === true, (el) => el.child(this.noLeadButton(g, t)))
      // quiet: narrow, it gives way to what the project has to say
      .when(!((this.width ?? Infinity) < SLIM && (counted || Boolean(shownSay) || Boolean(gone.text))) && this.offersLead(g, inside), (el) => el.child(this.offerButton(g, t)));
  }

  // Two or more spaces, no lead and no "Not now" yet (SB-82), on this computer's heading: only its spaces can lead here.
  offersLead(g, inside) {
    if (g.lead || (inside[0]?.rows[0]?.w.machine ?? null) || this.declined.includes(g.project)) return false;
    return leadOffered({ project: g.project, spaces: spaces(), projectsText: this.projectsText, machine: this.coreName, gone: g.dead?.length ?? 0 });
  }

  offerButton(g, t) {
    return h_flex()
      .id(`project-offer-${g.project}`)
      .flex_none()
      .h(20)
      .px(4)
      .items_center()
      .rounded(6)
      .whitespace_nowrap()
      .text_size(TEXT.caption)
      .text_color(t.dim)
      .cursor_pointer()
      .accessibility_label("Add a lead")
      .tooltip("One voice for the whole project:\nit hears the news and tells the others.")
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.endPress(); // a press on a button is a fresh press
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        this.releaseOverProject(cx); // a drag released over the button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        const items = offerItems({ project: g.project, spaces: spaces(), projectsText: this.projectsText, machine: this.coreName });
        openLeadOffer({ project: g.project, title: g.title, machine: this.coreName ?? null, items });
      })
      .child("Add a lead");
  }

  // What a heading does: its click, the menu, the project's drag and the hover.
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
      .on_mouse_move((_e, cx) => this.dragOverProject(inside[0]?.id, inside[0]?.rows[0]?.w, g.project, cx))
      .on_mouse_up("left", (_e, cx) => this.releaseOverProject(cx))
      .on_hover((over, cx) => {
        if (over) this.hovered = g.project;
        else if (this.hovered === g.project) this.hovered = null;
        cx.notify();
      });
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
        this.endPress(); // a press on a button is a fresh press
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        this.releaseOverProject(cx); // a drag released over the button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openLeadPick({ project: g.project, title: g.title, machine: this.coreName ?? null, now: { bound: true, session: null } });
      })
      .child("No lead");
  }

  // The "Lead" button of a heading: opens the lead, in the space on screen when that is one of the project's (its pinned tab). Inside it, left of the word, what the lead says for itself (a question, an
  // error, ready, working), and a warning mark when the lead has had none of its news for over a day. Narrow: no sign, and with something waiting by the name only the dot.
  // short: the dot alone at any width, the row of the Assistant that leads says the word below. lit: the whole heading is, and the button
  // has no ground of its own.
  leadButton(g, lead, say, { short = false, others = false, lit = false }, t) {
    const open = lit || lead.focused;
    const narrow = (this.width ?? Infinity) < SLIM;
    const dot = Boolean(say) && say.tone !== "quiet" && (short || (narrow && others));
    const stale = lead.stale === true ? "The lead hasn't had the project's news for over a day.\nWrite anything to it and it gets them." : null;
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
      .text_color(open || waitsOn(say) ? t.foreground : t.muted)
      .when(!lit, (el) => el.bg(quietFill(t.foreground) ?? t.raised))
      .cursor_pointer()
      .accessibility_label("Open the lead")
      .tooltip(["Open the lead", dot ? `Lead: ${say.word}` : null, stale].filter(Boolean).join("\n"))
      .when(!open, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.endPress(); // a press on a button is a fresh press
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        this.releaseOverProject(cx); // a drag released over the button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openLead(g.project, lead.open);
      })
      .when(Boolean(say), (el) => el.child(stateMark(`project-lead-state-${g.project}`, say, { lit: open, short: dot })))
      .when(lead.stale === true, (el) => el.child(div().id(`project-stale-${g.project}`).flex_none().child(Icon("warning", 12))))
      .when(!narrow, (el) => el.child(leadSign(14)))
      .child("Lead");
  }

  // The rows that wait on the person, and how many in each project; once a draw.
  waits() {
    if (this.waitsCache) return this.waitsCache;
    const rows = this.feed.now ?? [];
    const asks = rows.filter((r) => !r.ready), ready = rows.filter((r) => r.ready);
    return (this.waitsCache = { asks, ready, by: countByProject(asks, this.projectsText), readyBy: countByProject(ready, this.projectsText) });
  }

  // A number: { n, tone, ready }. Red: what asks or is stuck; with none of that the tasks to accept are counted in green (ready: how
  // many those are, for the tooltip).
  number(asks, ready) {
    return asks || !ready ? { n: asks, tone: "red", ready } : { n: ready, tone: "green", ready };
  }

  // without: sessions whose own question is said elsewhere (the heading's button and rows).
  waitsOf(project, without = null) {
    const w = this.waits();
    const by = without?.size ? countByProject(w.asks.filter((r) => !without.has(r.terminal)), this.projectsText) : w.by;
    return this.number(by.get(project) ?? 0, w.readyBy.get(project) ?? 0);
  }

  // A number's colours: its tone is dark or light enough for digits that differ by theme.
  pillColour(tone) {
    const dark = darkTheme();
    return { bg: toneHex(tone, dark), ink: dark ? "#111215" : "#ffffff" };
  }

  // The number itself: a click opens Tasks on that project's Waits on you. It neither opens the lead nor starts a drag.
  waitsBadge(g, { n, tone, ready }, short = false) {
    const says = tone === "green" ? `${n} ready` : `${n} ${n === 1 ? "waits" : "wait"} on you${ready ? `, ${ready} ready` : ""}`;
    return div()
      .id(`project-waits-${g.project}`)
      .flex_none()
      .cursor_pointer()
      .tooltip(`${says}\nOpen in Tasks`)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.endPress();
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        this.releaseOverProject(cx); // a drag released over the count still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openWaits(g.project);
      })
      .child(stateMark(`project-waits-word-${g.project}`, { kind: "waiting", word: short ? String(n) : `${n} ${tone === "green" ? "ready" : "waiting"}`, tone }));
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
        this.endPress(); // a press on a button is a fresh press: a drag left over from a release outside the window ends here
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        this.releaseOverProject(cx); // a drag released over this button still ends
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        menu();
      })
      .child("…");
  }

  // A heading's arrow: it folds, as a click on the heading does.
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
        this.endPress(); // a press on a button is a fresh press: a drag left over from a release outside the window ends here
      })
      .on_mouse_up("left", (_e, cx) => {
        cx.stop_propagation();
        this.releaseOverProject(cx); // a drag released over this button still ends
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

  // Only another space with more than one session has an arrow.
  hasArrow(w) {
    return !w.active && (this.summary?.(w)?.total ?? 0) > 1;
  }

  // Do the sessions of this space have rows under it? In the lists view the open space always lists its own, any other is one line
  // that says what waits in it, until its arrow opens it.
  listed(w) {
    if (!this.under) return true;
    return Boolean(w.active) || (this.opened.has(w.id) && this.hasArrow(w));
  }

  // step: a row of a project, set in from the left (stepped).
  row({ w, i, tree, step }, t) {
    // One row is lit: under the lists view, the focused agent beneath takes it; with the lead open, the project's heading.
    const led = this.leadShown()?.space === w.id;
    const lit = w.active && !led && !this.quiet?.(w);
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
    // In the lists view a worktree stands a step to the right of its main space.
    const placed = !(tree && this.under)
      ? dragged
      : h_flex().child(div().w(14).flex_none()).child(dragged.flex_1().min_w(0));
    if (!step) return placed;
    const strip = this.strip(`strip-space-${w.id}`)
      .on_mouse_down("right", () => this.menu(w))
      // The space on screen while the lead is open: a short grey bar at the panel's edge, apart from the project's coloured line.
      .when(led, (el) => el.relative().child(div().id(`space-here-${w.id}`).absolute().left(0).top((rowHeight({ tree }) - HERE) / 2).w(2).h(HERE).rounded(1).bg(t.muted)));
    return this.stepped(this.withDragging(strip, w, i), placed);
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

  // Where the space `source` would land with the pointer on row w (Herdr's index i): an index of Herdr's, or null for no drop.
  // A drag only orders: a project's spaces stay above, the spaces of no project below. One of the latter let go on a
  // project goes to the top of its own; one of a project let go below them stays where it is.
  dropAt(source, w, i) {
    const inProject = this.headed.has(source.id);
    if (inProject === (w === null || this.headed.has(w.id))) return w === null ? null : i;
    if (inProject) return null;
    const top = this.firstLoose[source.machine ?? ""];
    return top === undefined || top === this.pressed ? null : top;
  }

  // A project's heading or closed row takes both drags: a project's (overProject) and a space's, which lands there as on any
  // other row of a project (dropAt).
  dragOverProject(key, w, own, cx) {
    if (this.dragProject) return this.overProject(key, w, own, cx);
    this.overSpace(w, null, cx);
  }

  releaseOverProject(cx) {
    if (this.dragProject) return this.finishProjectDrag(cx);
    if (this.pressed === null) return;
    this.dropSpace(null);
    cx.notify();
  }

  // The pointer is over something during a space's drag: a space's row (Herdr's index i) or, with i null, a project's heading
  // or closed row, `w` being one of its spaces.
  overSpace(w, i, cx) {
    // Under a project scope the rows are not in Herdr's order: a space is not dragged then (SB-52); a click still selects it.
    if (this.pressed === null || (this.scopeOn() && this.scope())) return;
    const source = spaces()[this.pressed];
    const same = source && w && (source.machine ?? null) === (w.machine ?? null);
    const over = same ? this.dropAt(source, i === null ? null : w, i) : null;
    this.redirected = over !== null && over !== i;
    if (this.over !== over) {
      this.over = over;
      cx.notify();
    }
  }

  // The space's drag ends where the pointer is; true when it was a press on row i itself, not a drag.
  dropSpace(i) {
    const from = this.pressed;
    const over = this.over;
    this.pressed = null;
    this.over = null;
    if (from !== null && over !== null && from !== over && (over === i || this.redirected))
      run("space.move", { id: spaces()[from].id, index: over + 1 });
    else return i !== null && from === i;
    return false;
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
        this.overSpace(w, i, cx);
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.dragProject) return this.finishProjectDrag(cx);
        if (this.dropSpace(i)) this.openSpace(w.id);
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
      .text_color(t.muted)
      .child(div().min_w(0).truncate().child(tag.name))
      .when(Boolean(tag.state), (el) => el.child(div().flex_none().child(`· ${tag.state}`)));
  }

  // In the lists view: the space's name, its arrow, its machine; on one line also who speaks there and, at the right, what it says.
  lineTitle(w, tree, t) {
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
      .when(Boolean(star), (el) => el.child(div().flex_none().child(leadMarkOf(star, t.muted))))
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

  // The word for workers and reviewers that have no row (session-row.js). from: the entries the word is of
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

  // In the plain view (no lists view): the space's avatar and name.
  rowTitle(w, tree, t) {
    if (this.under) return this.lineTitle(w, tree, t);
    const tag = this.machineTag(w.machine, tree);
    const away = this.tagged && w.machine ? this.machineAway(w.machine) : null; // a worktree row of an asleep machine is dim too
    return h_flex()
      .gap(9)
      .items_center()
      .when(Boolean(tree), (el) => el.pl(22).child(Icon("branch", 13).text_color(t.dim)))
      .when(!tree, (el) => el.child(this.avatar(w, t)))
      .child(
        div().min_w(0).max_w(tag ? 104 : 150).truncate().tooltip(this.isReopened(w) ? `${w.name}\n${REOPENED_HINT}` : w.name).text_color(away ? t.dim : t.foreground).child(w.name),
      )
      // machine_tags (SB-57): the machine's name after a space of another machine, 11 px; away: "vm-2 · asleep".
      .when(Boolean(tag), (el) => el.child(this.tagElement(`machine-tag-${w.id}`, tag, t)))
      .child(div().flex_1().min_w(0)); // pushes what follows to the right
  }

  // In a narrow sidebar "working" gives its room to the name; what waits or is ready always shows.
  fits(say) {
    return say?.tone === "quiet" && (this.width ?? Infinity) < SLIM ? null : say;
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
      .child(leadMarkOf(this.leadIcon(w), "#ffffff") ?? [...w.name][0]?.toUpperCase() ?? "?");
  }

  compact({ w, i }, t) {
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.openSpace(w.id))
      .on_mouse_down("right", () => this.menu(w))
      .child(
        div()
          .text_color(w.active ? t.foreground : t.muted)
          .child(String(this.positions?.get(w.id) ?? i + 1)),
      )
      // The rail has room for the dot alone (red: something waits; which, the wide sidebar says).
      .when(Boolean(sessionWord(w.status)), (el) => el.child(stateMark(`space-state-${w.id}`, sessionWord(w.status), { short: true })));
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
    return inRender(() => this.draw());
  }

  draw() {
    const t = theme();
    const collapsed = this.collapsed();
    this.now = {};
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
    // "working" is dropped below SLIM (fits).
    const wasSlim = (was ?? Infinity) < SLIM;
    if (wasCollapsed !== this.width < 160 || wasSlim !== this.width < SLIM || (this.scopeOn() && Math.round(was ?? 0) !== Math.round(this.width))) cx.notify();
  }

  newSpaceButton() {
    return IconButton({
      id: "space-new",
      icon: "plus",
      label: projectsOn() ? "New space or project" : "New space",
      iconSize: 14,
      muted: true,
      // One "+" for both (SB-73): a menu of New space and New project (and a deleted project's Undo).
      onClick: () => (projectsOn() ? openNewMenu({ machine: this.coreName ?? null, deleted: this.undos.deleted }) : newSpace(null)),
    });
  }

  newButtons() {
    return h_flex().flex_none().items_center().child(this.newSpaceButton());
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
      .child(this.newButtons());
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
  // The setting `project_scope`, or Settings › General's switch (strip.js), alone turns it on. Off, the add-on switched off or no usable projects.json: nothing of it is drawn and no key does anything.
  scopeOn() {
    return projectsOn() && (shared(STRIP) ?? this.settings.project_scope) === true && Boolean(this.projectsText);
  }

  // The picked project, or null for All: the saved one while it still has a chip.
  scope() {
    return scopeOf(this.scopeSaved, this.scopeProjects());
  }

  // Every project with a chip, in the sidebar's order (each machine's, this computer first): [{ project, title, blocked, spaces }],
  // spaces: its open spaces' rows. blocked: what waits on the person in it, as Tasks lists it (SF-160). Kept for one draw.
  scopeProjects() {
    if (this.scopeCache) return this.scopeCache;
    const out = new Map();
    const window = this.windowNow();
    const machines = new Map();
    for (const r of this.rowsNow()) machines.set(r.w.machine ?? null, [...(machines.get(r.w.machine ?? null) ?? []), r]);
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
        if (item.group === undefined) continue;
        const g = byProject.get(item.group);
        add(g.project, g.title, [g.lead?.space, ...g.members].filter(Boolean));
      }
    }
    this.scopeCache = [...out.values()];
    this.dots(this.scopeCache);
    return this.scopeCache;
  }

  // Each project's dot (SF-191): red for a question or an error (a session's error too,
  // which the lists' numbers don't hold), green for tasks to accept. A marked project stays among the waiting ones in the strip.
  dots(projects) {
    const data = this.dataNow();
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

  // The colour of a project's dot on its circle or chip, or null.
  chipDot(projects, slug) {
    const p = projects.find((x) => x.project === slug);
    return p?.dot ? toneHex(p.dot, darkTheme()) : null;
  }

  // A pick: a chip, a ring, the "+N" menu, a rail avatar or Ctrl+Alt+0..9. Picking the picked project again goes back to All.
  pickScope(project, cx) {
    const next = picked(this.scope(), project);
    this.scopeSaved = next;
    this.moment = { flipped: [], line: false };
    this.stopsAt = 0;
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
    this.stopsAt = 0;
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
            return Chip({ id: `scope-chip-${c.project}`, label: c.name, colour: colour(c.project), picked: c.picked, tip: c.title + keyOf(c.project), dot: this.chipDot(projects, c.project), onClick: (cx) => this.pickScope(c.project, cx) });
          if (c.kind === "ring")
            return Ring({ id: `scope-ring-${c.project}`, letter: c.letter, colour: colour(c.project), picked: c.picked, tip: c.title + keyOf(c.project), dot: this.chipDot(projects, c.project), onClick: (cx) => this.pickScope(c.project, cx) });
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
        .when(Boolean(p.dot), (el) => el.child(Dot(`scope-menu-${p.project}-dot`, toneHex(p.dot, darkTheme())))),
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

  // The dashed line under a scope (section 2.2): the spaces of no project, folded into one
  // line with their names and the count of what waits in them; a click opens them for the moment, another folds them again.
  scopeLine(blocks, open, t, machine = null) {
    const rows = blocks.flatMap((b) => b?.rows ?? []);
    const inLine = rows.map((r) => r.w);
    const all = spaces();
    const waits = this.number(countInSpaces(this.waits().asks, inLine, all), countInSpaces(this.waits().ready, inLine, all));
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
      .when(waits.n > 0, (el) => el.child(CountPill(waits.n, this.pillColour(waits.tone))));
  }

  // The rail's top (section 2.6): "All" and one 30 px avatar per project (a letter, a 3 px underline in its colour, its dot, a pill
  // on the picked one), then a line. Its click picks, as a chip does.
  railAvatars(t) {
    const projects = this.scopeProjects();
    if (!projects.length) return [];
    const scope = this.scope();
    const dark = darkTheme();
    const letters = ringLetters(projects);
    const avatar = (id, letter, colour, on, tip, slug, dot = null) =>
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
        .when(Boolean(dot), (el) => el.child(Dot(`${id}-dot`, toneHex(dot, darkTheme())).absolute().right(10).top(1)));
    return [
      avatar("scope-avatar-all", "All", null, scope === null, "All projects\nCtrl+Alt+0", null),
      ...projects.map((p, i) => avatar(`scope-avatar-${p.project}`, letters[p.project], colourHex(p.project, dark, this.projectsText), p.project === scope, p.title + (i < 9 ? `\nCtrl+Alt+${i + 1}` : ""), p.project, p.dot)),
      div().id("scope-rail-line").h(1).mt(4).mb(4).mx(8).flex_none().bg(t.border),
    ];
  }

  // The rail's space numbers: a soft line in the project's colour beside each run of neighbouring numbers of one project
  // (SF-226; sections 20 and 2.6); under a project scope only the picked project's numbers are listed.
  railRows(list, t) {
    const structure = this.structureFor(list);
    if (!structure) return list.map((r) => this.compact(r, t));
    const dark = darkTheme();
    const projectOf = new Map();
    for (const g of structure.groups) for (const id of [g.lead?.space, ...g.members].filter(Boolean)) projectOf.set(id, g.project);
    const scope = this.scopeOn() ? this.scope() : null;
    const byId = new Map(structure.blocks.map((b) => [b.id, b]));
    const byProject = new Map(structure.groups.map((g) => [g.project, g]));
    const ids = structure.layout.flatMap((item) => {
      if (item.id !== undefined) return [item.id];
      const g = byProject.get(item.group);
      return [g.lead?.space, ...g.members].filter(Boolean);
    });
    const numbers = ids.flatMap((id) => {
      const project = projectOf.get(id) ?? null;
      if (scope && project !== scope) return [];
      return byId.get(id).rows.map((r) => ({ project, id: r.w.id, row: this.compact(r, t) }));
    });
    const runs = [];
    for (const n of numbers) {
      const last = runs.at(-1);
      if (last && last.project === n.project) last.rows.push(n.row);
      else runs.push({ project: n.project, id: n.id, rows: [n.row] });
    }
    if (!this.tagged) this.projectAbove = false;
    return runs.flatMap(({ project, id, rows }) => {
      // A short line where the label stands in the wide panel.
      const before = !project && this.projectAbove && !scope ? [this.railLine(list[0]?.w.machine ?? null, t)] : [];
      this.projectAbove = Boolean(project);
      const colour = project ? lineColour(colourHex(project, dark, this.projectsText), dark) : null;
      if (!colour) return [...before, ...rows];
      return [v_flex().id(`project-run-${id}`).relative().flex_none().children(rows)
        .child(div().id(`project-line-${id}`).absolute().left(4).top(4).bottom(4).w(2).rounded(1).bg(colour))];
    });
  }

  railLine(machine, t) {
    return div().id(`no-project-rail-${machine ?? "local"}`).h(1).mt(4).mb(4).mx(8).flex_none().bg(t.border);
  }
}
