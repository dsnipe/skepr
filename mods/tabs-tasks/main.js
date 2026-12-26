// Changed from the Herdr app's tabs mod (Apache-2.0, LICENSE-herdr): see NOTICE.
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, run, openOverlay, theme, window, shared, setShared, layout, settings, nextCommand, readTextFile, appHome, home } from "herdr";
import { spacesWithChats as spaces, sweep } from "./parked.js";
import { agentIn, isCoordinator, isCoordinatorTab, tabAgent, closeTab, watchNewSpaces, newSpace, openCoordinator, renameTab, renameSpace, tabTitle } from "./coordinator.js";
import { startTick, tickOnChange } from "./tick.js";
import { startInbox, count as inboxCount, countsByTab, readyCount, readyByTab, showInbox, toAlert } from "./inbox.js";
import { serveRemote } from "./secrets.js";
import { watchService } from "./service.js";
import { startBridge } from "./bridge.js";
import { countBadge, H, TEXT, RADIUS } from "./ui.js";
import { calm } from "./look.js";
import { stateMark } from "./state-mark.js";
import { groupWord, sessionWord, toneHex, waits } from "./core/session-state.js";
import { tabSays } from "./tab-words.js";
import { fit, moreWord, listOrder } from "./overflow.js";
import { LEADS, builtInRole, leads, ownRole, roleFirst, whoIs } from "./core/roles.js";
import { whoName } from "./who-name.js";
import { openPlan } from "./plan-open.js";
import { openInsights } from "./insights-open.js";
import { on as addonOn } from "./addons.js";
import { watchViews } from "./usage.js";
import { inRender } from "./live.js";
import { dirsReady } from "./dirs.js";
import { every, within } from "./repeat.js";
import { PanelWidths } from "./widths.js";
import { askedMove, moveSession, placesFor } from "./move.js";
import { guardStart } from "./host-full-view.js";

// Calm look: a tab's height (the bar is 42 in the layouts, the sheet starts right under it), and the bar's width under
// which Insights and Artifacts go into More.
const SHEET = 34, NARROW = 800;
// ... and what the bar centres beside the tabs is moved down by the room over them, to stand level with their names.
const LEVEL = 8;
// Calm look, the tabs that don't fit (overflow.js): the space between tabs; how much wider the open tab is than a closed
// one (its close mark and less padding); the room to spare before a hidden tab comes back; a tab not measured yet; a row
// of the button's list and the most rows it is high.
const GAP = 3, OPEN_EXTRA = 14, SLACK = 32, GUESS = 120, LIST_ROW = 32, LIST_ROWS = 16;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Who a tab's session is, as core/roles.js asks for it: its record, and what the tab says of it.
function sessionIn(tab, program) {
  const agent = tabAgent(tab.id);
  // an Assistant's chat with no session yet, whatever else runs in its tab
  const waiting = !isCoordinator(agent) && isCoordinatorTab(tab.id), k = waiting ? null : agent;
  return [k, { waiting, lead: leads(shared(LEADS), k, tab.id), name: tab.name, program, topics: shared("tabbar.topics") !== false }];
}

export default class Tabs extends View {
  init(_props, cx) {
    // Agents parked behind a chat whose tab or space closed end, as their pane would have (the
    // Agents list did this; the layout has none now).
    // Another machine's agent waiting for a secret is looked at again too: at a start, which machine keeps them (keptOn())
    // is only known after the draw that asked.
    every(cx, 5000, () => { sweep(); serveRemote(); });
    this.pressed = null;
    // Calm look: measured widths by tab id, the "+6" button's, the room for tabs, and what was drawn last (overflow.js).
    this.tabWidths = new Map();
    this.moreWidth = 0;
    this.room = 0;
    this.kept = null;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // A width per side panel (widths.js), the old my-tabs widths brought in once.
    this.widths = new PanelWidths();
    this.widths.importOld();
    every(cx, 700, () => { const l = layout(); this.widths.sync(find(l, "panel"), find(l, "panel-body")); });
    // Skepr's service, which does the background work while it runs (lib/service.js).
    watchService(cx);
    // The person's pins, sidebar sections, icons and Notify, in step with the web app (lib/bridge.js).
    startBridge(cx);
    // Tasks' queue and merge watcher (mods/tasks owns it): left to the service while it runs.
    startTick(cx);
    // What needs the person, for Tasks' "Needs you" and the red counts (inbox.js).
    startInbox(cx);
    // Usage insights (lib/usage.js, the insights add-on): the space and tab shown, and the time on each.
    watchViews(cx);
    // The add-ons switched off (lib/addons.js): Everywhere's "off" in ~/.config/skepr/settings.json, as
    // the settings window last saved it (or pushed it here), into shared state the mods read.
    dirsReady().then((d) => readTextFile(d.settings)).then((s) => {
      const list = JSON.parse(s ?? "{}")?.everywhere?.off;
      const want = Array.isArray(list) ? list : [];
      if (JSON.stringify(want) !== JSON.stringify(shared("addons.off") ?? [])) setShared("addons.off", want);
    }).catch(() => {});
    // Ctrl+Shift+W comes here so a coordinator with live workers asks first, like its x.
    // At most 5 s per wait (one pending nextCommand), so a reload's old build ends at its next
    // cx use instead of staying in memory.
    cx.spawn(async (cx) => {
      let cmd = null;
      for (;;) {
        cmd ??= nextCommand();
        const c = await within(cx, 5000, cmd);
        if (c === undefined) continue;
        cmd = null;
        const tab = spaces().find(s => s.active)?.tabs.find(t => t.active);
        if (c === "close" && tab) closeTab(tab.id);
        // F2 / Shift+F2 (keys.json): our Rename dialogs for the shown tab and space.
        if (c === "rename-tab" && tab) renameTab(tab);
        if (c === "rename-space") { const sp = spaces().find(s => s.active); if (sp) renameSpace(sp.id); }
        // Ctrl+Shift+N: the New space dialog, on the shown space's machine.
        if (c === "newspace") newSpace(spaces().find(s => s.active));
        // This computer's + in the Spaces sidebar: the dialog here, whatever space is shown.
        if (c === "newspace-local") newSpace(null);
        // Ctrl+Shift+P (keys.json) and the palette's Plan: the Plan window, shown here since this bar always is.
        if (c === "plan") openPlan();
        // The palette's Insights.
        if (c === "insights") openInsights();
        // A machine's New space in the Spaces sidebar: the dialog there (shared "newspace.on" =
        // { machine, at }, null machine: this computer). A script's way: data/newspace-on.json
        // ({ machine }).
        if (c === "newspace-on") {
          let on = shared("newspace.on");
          if (!on || Date.now() - on.at >= 10000) {
            try { on = { ...JSON.parse(await readTextFile(`${appHome()}/data/newspace-on.json`) ?? "null"), at: Date.now() }; } catch { on = null; }
          }
          newSpace(on?.machine ? { machine: on.machine } : null);
        }
        // A space's coordinator tab, opened (a script's way to the + menu's Coordinator): the space
        // in data/coordinator-openreq.json ({ space }), else the shown one.
        if (c === "coordinator") {
          let id = null;
          try { id = JSON.parse(await readTextFile(`${appHome()}/data/coordinator-openreq.json`) ?? "null")?.space ?? null; } catch {}
          const s = spaces().find(s => (id ? s.id === id : s.active));
          if (s) openCoordinator(s, true);
        }
        // A menu's Move to tab… (move.js), done here since this bar always is.
        if (c === "move") { const ask = askedMove(); if (ask) cx.spawn((cx) => moveSession(ask, cx)); }
        // A toast's "needs you": the Tasks panel, on its Active tab.
        if (c === "inbox") showInbox();
        // An agent's alert (herdr-task alert), clicked: "alert-<terminal>" ("~" for "/"), to that agent (inbox.js).
        if (c.startsWith("alert-")) toAlert({ terminal: c.slice(6).replace(/~/g, "/") });
      }
    });
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        // The Inbox panel is gone: a space that had it open shows Tasks, where its items are.
        const stored = this.panels[space.id] === "inbox" ? "tasks" : this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  // One copy of Herdr's live lists for the whole render (live.js): past ~50 ms Herdr stops it.
  render(cx) {
    return inRender(() => this.draw(cx));
  }

  draw(cx) {
    // Another machine's agent using a secret: answered from here (secrets.js, bin/herdr-secret serve).
    serveRemote();
    tickOnChange(cx);
    watchNewSpaces(spaces());
    const t = theme();
    const space = spaces().find(p => p.active);
    // A coordinator's tab is pinned first.
    const shown = [...(space?.tabs ?? [])].sort((a, b) => isCoordinatorTab(b.id) - isCoordinatorTab(a.id));
    // Another tab opened (a key, a click): the pointer was not heard on it yet.
    const open = shown.find(c => c.active)?.id;
    if (this.open && open !== this.open) this.over = null;
    this.open = open;
    // The tab menu's height: Rename, Close, and the rows the tab gets (menu-tasks): Role… (a coordinator tab has
    // Edit instructions there), a session's Copy link, an agent's Switch agent and Restart.
    // Calm look adds the line that names the tab's program (menu-tasks, 28).
    const menuHeight = (id) => 19 + 32 * (2 + (isCoordinatorTab(id) || tabAgent(id) ? 1 : 0) + (tabAgent(id) ? 1 : 0) + (placesFor(tabAgent(id)).length ? 1 : 0) + (agentIn(id) && !agentIn(id).address.includes("/") ? 2 : 0))
      + (calm() && panes().some((p) => p.tab === id && p.program?.name) ? 28 : 0);
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(H.sm).flex_none().flex().items_center().justify_center().rounded(RADIUS.control).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    // What needs the person, per tab (the Inbox's items), and Tasks' Ready: a red and a green
    // count on the tab. Skepr settings' "Red counts" off (shared "counts.red" false): none
    // here, nor on Tasks.
    const counts = shared("counts.red") !== false, greens = shared("counts.green") !== false;
    // Calm look (look.js): a word instead of the counts, the spinner and the dots (tab-words.js).
    const quiet = calm();
    const needs = counts && !quiet ? countsByTab() : new Map(), readies = greens && !quiet ? readyByTab() : new Map();
    // Its "Tab bar" off (shared "tabbar.tabs" false): the bar keeps +, the panels and the window's
    // buttons (and its background work), without the tabs.
    const tabsShown = shared("tabbar.tabs") !== false;
    const says = quiet && tabsShown ? tabSays({ counts, greens }) : new Map();
    // Calm look: every word of a tab (its button list counts them), and the tab's one word
    const saysOf = (c) => says.get(c.id) ?? [sessionWord(c.status)];
    const looks = new Map();
    const look = (c) => {
      if (looks.has(c.id)) return looks.get(c.id);
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const mark = program?.icon ? (program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)) : null;
      const say = quiet ? groupWord(saysOf(c)) : null;
      const zoom = (name) => (c.zoomed ? `${name} Z` : name);
      const [k, how] = sessionIn(c, program?.name);
      // Calm look: the open tab is a sheet that runs into the one below (work-body's colour), the others are quiet words;
      // the Assistant's tab has Skepr's mark.
      const lead = quiet && isCoordinatorTab(c.id);
      const who = quiet ? whoIs(k, how) : null;
      // Without the Calm look a role the person gave stands before the name (SF-186), and gets the room for it.
      const wide = !quiet && ownRole(k) && !builtInRole(k, how);
      if (who?.on) who.on = zoom(who.on); else if (who) who.role = zoom(who.role);
      const it = { program, mark, say, zoom, lead, who, k, how, wide };
      looks.set(c.id, it);
      return it;
    };
    // Calm look: what a tab holds before its close mark, the same drawn in the bar and measured out of sight.
    const calmBody = (el, c, { lead, say, who }, pre, strong, lit, shrink) => el
      .when(lead, el => el.child(svg("mods/workspace-chrome-skepr/skepr.svg").size(16).flex_none().text_color(lit ? t.foreground : t.muted)))
      // Calm look: no program icon, nothing comes over a name (SF-208); the pane's header and the tab's menu say it.
      .child(div().max_w(who.role ? 230 : 170).min_w(14).when(shrink, el => el.flex_shrink(1)).child(whoName(`${pre}tab-who-${c.id}`, who, { strong, lit })))
      .when(Boolean(say), el => el.child(stateMark(`${pre}tab-state-${c.id}`, say, { ring: true })));
    // alone: no other tab is drawn beside it, so a long name is cut to the room there is
    const item = (c, i, alone = false) => {
      const { mark, say, zoom, lead, program, k, how, wide } = look(c);
      return h_flex().id(`tab-${c.id}`).h(quiet ? SHEET : H.sm).gap(quiet ? 8 : 6).items_center().text_size(TEXT.body)
        .when(!alone, el => el.flex_none()).when(alone, el => el.flex_shrink(1).min_w(0))
        .when(!quiet, el => el.px(8).rounded(RADIUS.control).border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).hover(s => s.bg(t.hover)))
        .when(quiet, el => el.pl(14).pr(c.active ? 8 : 14).rounded_t(10))
        .when(quiet && c.active, el => el.bg(t.background).on_hover((over, cx) => { this.over = over ? c.id : null; cx.notify(); }))
        .when(quiet && !c.active, el => el.hover(s => s.bg(t.hover)))
        .text_color(c.active || waits(say) ? t.foreground : t.muted)
        .cursor_pointer()
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) renameTab(c); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu-tasks", kind: "popup", width: 236, height: menuHeight(c.id), props: { tab: "tab", target: { id: c.id, space: space.id }, right: this.right } }); })
        .when(Boolean(mark) && !quiet, el => el.child(mark))
        .when(!quiet, el => el.child(div().max_w(wide ? 230 : 170).truncate().child(zoom(roleFirst(tabTitle(c, program?.name), k, how)))))
        .when(quiet, el => calmBody(el, c, look(c), "", c.active || waits(say), c.active, alone))
        .when(!quiet && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(needs.get(c.id) > 0 || readies.get(c.id) > 0, el => el.child(countBadge(needs.get(c.id), readies.get(c.id), c.active ? t.raised : t.chrome)))
        .when(!quiet && !(needs.get(c.id) > 0 || readies.get(c.id) > 0) && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        // Calm look: the mark shows under the pointer, its room is always there, so no tab moves
        .when(c.active, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(t.dim)
          // a hidden mark takes no click: it lies where the tab was narrower before it opened
          .when(quiet && this.over !== c.id, el => el.opacity(0))
          .when(!quiet || this.over === c.id, el => el.cursor_pointer().on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); closeTab(c.id); }))
          .child(svg("mods/pane/close.svg").size(12))));
    };
    // Calm look: the tabs that don't fit go into "+6" (overflow.js), by their measured widths.
    const zoomBy = settings()?.zoom || 1;
    const calmTabs = quiet && tabsShown;
    this.tabWidths ??= new Map();
    let drawn = tabsShown ? shown.map((c, i) => [c, i]) : [], hidden = [];
    if (calmTabs) {
      const open = new Set(spaces().flatMap(s => s.tabs ?? []).map(c => c.id));
      for (const id of [...this.tabWidths.keys()]) if (!open.has(id)) this.tabWidths.delete(id);
      // none of this space's measured yet (the first frame): all of them, cut at the edge
      if (shown.some(c => this.tabWidths.has(c.id)) && this.moreWidth) {
        if (this.kept?.space !== space?.id) this.kept = null;
        const got = fit({
          widths: shown.map(c => this.tabWidths.get(c.id) ?? GUESS * zoomBy),
          open: shown.findIndex(c => c.active), avail: this.room, more: this.moreWidth,
          gap: GAP * zoomBy, extra: OPEN_EXTRA * zoomBy, slack: SLACK * zoomBy, before: this.kept?.count ?? null,
        });
        this.kept = got.count === null ? null : { space: space?.id, count: got.count };
        drawn = got.shown.map(i => [shown[i], i]);
        hidden = got.hidden.map(i => shown[i]);
      }
    }
    // The button: "+6", and what waits among them.
    const moreBody = (el, count, say, pre) => el.child(div().flex_none().text_color(t.muted).child(`+${count}`))
      .when(Boolean(say), el => el.child(div().flex_none().text_color(t.muted).child("·")).child(stateMark(`${pre}tabs-more-state`, say)))
      .child(svg("mods/workspace-chrome-skepr/chevron-down.svg").size(12).flex_none().text_color(t.muted));
    const moreShape = (el) => el.h(SHEET).px(10).gap(6).flex_none().items_center().whitespace_nowrap().text_size(TEXT.body);
    const openList = () => {
      const rows = listOrder(hidden.map(c => {
        const { who, say } = look(c);
        return { id: c.id, role: who.role, on: who.on, say };
      }));
      const rule = rows.some(r => waits(r.say) || r.say?.tone === "green") && rows.some(r => r.say?.tone !== "red" && r.say?.tone !== "green");
      openOverlay({ mod: "menu-tasks", kind: "popup", width: 320, height: 10 + LIST_ROW * Math.min(rows.length, LIST_ROWS) + (rule ? 9 : 0), props: { tab: "overflow", rows, right: this.right } });
    };
    const overflow = () => moreBody(moreShape(h_flex().id("tabs-more")).rounded(RADIUS.control).cursor_pointer().hover(s => s.bg(t.hover))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); openList(); }), hidden.length, moreWord(hidden.flatMap(saysOf)), "");
    // Every tab and the widest the button gets, drawn once out of sight: each says its width.
    const ruler = () => div().id("tabs-ruler").absolute().top(0).left(0).h(0).overflow_hidden().opacity(0)
      .child(h_flex().items_start().flex_none()
        .children(shown.map(c => calmBody(h_flex().id(`tabw-${c.id}`).flex_none().px(14).gap(8).items_center().text_size(TEXT.body)
          .on_size_change((size, cx) => { if (this.tabWidths.get(c.id) !== size.width) { this.tabWidths.set(c.id, size.width); cx.notify(); } }),
          c, look(c), "w-", false, false, false)))
        .child(moreBody(moreShape(h_flex().id("tabs-more-w"))
          .on_size_change((size, cx) => { if (this.moreWidth !== size.width) { this.moreWidth = size.width; cx.notify(); } }),
          shown.length, { kind: "waiting", word: `${shown.length} question`, tone: "red" }, "w-")));
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    // Tasks and Artifacts are offered (Artifacts unless its add-on is off), beside whichever of
    // Files and Changes are on.
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "tasks", "skepr-insights", ...(addonOn("artifacts") ? ["artifacts"] : [])];
    this.syncPanel(space, panel, body, enabled);
    this.widths.sync(panel, body);
    // The side panels' buttons, one style for all: icon first; the label when the bar has room
    // (the open one keeps its label); a count after the icon (Tasks': what needs the person, red,
    // and what's Ready, green: [need, ready]).
    const roomy = (this.width ?? 0) >= 1100;
    const shownPanel = panel && !panel.hidden ? body?.active : null;
    const showPanel = (id, on, open) => {
      if (on) run("layout.hide", { id: "panel" });
      else if (open) open();
      else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
    };
    const badgeFills = () => (quiet ? { red: toneHex("red", settings()?.dark !== false), green: toneHex("green", settings()?.dark !== false) } : null);
    // Calm look: words, no icons; the open panel's word is the bright one.
    const word = (id, label, on, action) => h_flex().id(id).h(H.sm).px(8).gap(6).flex_none().items_center().rounded(RADIUS.control).mt(LEVEL)
      .text_size(TEXT.body).text_color(on ? t.foreground : t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const panelButton = (id, label, icon, [need, ready] = [0, 0], open = null) => {
      const badge = need + ready;
      const on = shownPanel === id;
      if (quiet) return word(`panel-${id}`, label, on, () => showPanel(id, on, open))
        .when(badge > 0, el => el.child(countBadge(need, ready, t.chrome, badgeFills())));
      return h_flex().id(`panel-${id}`).h(H.sm).pl(5).pr(roomy || on || badge ? 8 : 5).gap(5).flex_none().items_center().rounded(RADIUS.control)
        .text_size(TEXT.label).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .cursor_pointer().hover(s => s.bg(on ? t.selected : t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
        .on_click(() => showPanel(id, on, open)).child(svg(icon).size(14).flex_none())
        .when(roomy || on, el => el.child(label))
        .when(badge > 0, el => el.child(countBadge(need, ready, on ? t.selected : t.chrome)));
    };
    // Calm look: Files and Changes are under More (menu-tasks draws its list); in a narrow window Insights and Artifacts too.
    const narrow = quiet && this.width > 0 && this.width < NARROW;
    const more = !quiet ? [] : [
      ["files", "Files", "mods/files/file.svg", enabled.includes("files")],
      ["changes", "Changes", "mods/changes/changes.svg", enabled.includes("changes")],
      ["skepr-insights", "Insights", "mods/skepr-insights/insights.svg", narrow],
      ["artifacts", "Artifacts", "mods/artifacts/artifacts.svg", narrow && enabled.includes("artifacts")],
    ].filter(([, , , offered]) => offered).map(([id, label, icon]) => ({ id, label, icon, on: shownPanel === id }));
    const moreButton = () => word("panel-more", "More", more.some(m => m.on), () => openOverlay({ mod: "menu-tasks", kind: "popup", width: 190, height: 10 + 32 * more.length, props: { tab: "more", rows: more } }))
      .child(svg("mods/workspace-chrome-skepr/chevron-down.svg").size(12).flex_none());
    // Calm look: the open tab starts past the sheet's round corner
    return h_flex().id("tabs-bar").size_full().min_w(0).px(10).pl(quiet ? Math.max(14, lightsPadding) : lightsPadding).gap(3).items_center().bg(t.chrome)
      // Calm look (look.js): no line under the bar, the sheet below has its own edge
      .when(!calm(), (el) => el.border_b(1).border_color(t.border))
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .on_mouse_up("left", () => { this.pressed = null; })
      // The bar runs to the window's right edge: menus opened from it place their submenus by it.
      .on_mouse_move((e) => { this.right = e.position.x - e.local_position.x + e.bounds.width; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .when(calmTabs, el => el.relative().child(ruler()))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().when(quiet, el => el.items_end()).gap(GAP)
        .when(!calmTabs, el => el.overflow_x_scrollbar())
        .when(calmTabs, el => el.overflow_hidden().on_size_change((size, cx) => { if (this.room !== size.width) { this.room = size.width; cx.notify(); } }))
        .when(!calmTabs, el => el.children(drawn.map(([c, i]) => item(c, i))))
        // Calm look: the tabs in a box of their own, which gives way, so the button is never cut off
        .when(calmTabs, el => el.child(h_flex().id("tab-row").flex_shrink(1).min_w(0).h_full().items_end().gap(GAP).overflow_hidden()
          .children(drawn.map(([c, i]) => item(c, i, hidden.length > 0 && drawn.length === 1)))))
        .when(hidden.length > 0, el => el.child(overflow())))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu-tasks", kind: "popup", width: 250, height: 543, props: { right: this.right } })).when(quiet, el => el.mt(LEVEL)))
      .when(!quiet && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(!quiet && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .child(panelButton("tasks", "Tasks", "mods/tasks/tasks.svg", [counts ? inboxCount() : 0, greens ? readyCount() : 0]))
      .when(!narrow, el => el.child(panelButton("skepr-insights", "Insights", "mods/skepr-insights/insights.svg", [0, 0], openInsights)))
      .when(!narrow && enabled.includes("artifacts"), el => el.child(panelButton("artifacts", "Artifacts", "mods/artifacts/artifacts.svg")))
      .when(more.length > 0, el => el.child(moreButton()))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs-tasks/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs-tasks/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs-tasks/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}

guardStart(Tabs);
