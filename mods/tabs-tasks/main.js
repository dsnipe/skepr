// Changed from the Herdr app's tabs mod (Apache-2.0, LICENSE-herdr): see NOTICE.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, run, openOverlay, theme, window, shared, setShared, layout, settings, nextCommand, readTextFile, appHome, home } from "herdr";
import { spacesWithChats as spaces, sweep } from "./parked.js";
import { agentIn, isCoordinator, isCoordinatorTab, tabAgent, closeTab, watchNewSpaces, newSpace, openCoordinator, renameTab, renameSpace } from "./coordinator.js";
import { startTick, tickOnChange } from "./tick.js";
import { startInbox, count as inboxCount, readyCount, showInbox, toAlert } from "./inbox.js";
import { serveRemote } from "./secrets.js";
import { watchService } from "./service.js";
import { startBridge } from "./bridge.js";
import { countBadge, H, TEXT, RADIUS } from "./ui.js";
import { stateMark } from "./state-mark.js";
import { groupWord, sessionWord, toneHex, waits } from "./core/session-state.js";
import { tabSays } from "./tab-words.js";
import { fit, moreWord, listOrder } from "./overflow.js";
import { LEADS, leads, whoIs } from "./core/roles.js";
import { whoName } from "./who-name.js";
import { openPlan } from "./plan-open.js";
import { openInsights } from "./insights-open.js";
import { on as addonOn } from "./addons.js";
import { stepSpace } from "./space-order.js";
import { watchViews } from "./usage.js";
import { inRender } from "./live.js";
import { dirsReady } from "./dirs.js";
import { every, within } from "./repeat.js";
import { PanelWidths } from "./widths.js";
import { LeftPanel } from "./left-panel.js";
import { InsightsPanel } from "./insights-panel.js";
import { watchVoice } from "./voice-start.js";
import { askedMove, moveSession, placesFor } from "./move.js";
import { guardStart } from "./host-full-view.js";
import { leadTabOf, showLead } from "./lead-tab.js";
import { LeadKeeper } from "./lead-keeper.js";
import { leadTab } from "./lead-draw.js";

// A tab's height (the bar is 42 in the layouts, the sheet starts right under it), and the bar's width under
// which Insights and Artifacts go into More.
const SHEET = 34, NARROW = 800;
// ... and what the bar centres beside the tabs is moved down by the room over them, to stand level with their names.
const LEVEL = 8;
// The tabs that don't fit (overflow.js): the space between tabs; how much wider the open tab is than a closed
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
    // Measured widths by tab id, the "+6" button's, the room for tabs, and what was drawn last (overflow.js).
    this.tabWidths = new Map();
    this.moreWidth = 0;
    this.room = 0;
    this.kept = null;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // A width per side panel (widths.js), the old my-tabs widths brought in once.
    this.widths = new PanelWidths();
    this.widths.importOld();
    every(cx, 700, () => { const l = layout(); this.widths.sync(find(l, "panel"), find(l, "panel-body")); });
    // The left panel with projects or without, by the Projects add-on's switch (left-panel.js).
    this.leftPanel = new LeftPanel();
    this.insightsPanel = new InsightsPanel();
    every(cx, 400, () => { this.leftPanel.follow(); this.insightsPanel.follow(); });
    // The voice buttons' call (voice-start.js).
    watchVoice(cx);
    // Skepr's service, which does the background work while it runs (lib/service.js).
    watchService(cx);
    // The person's pins, sidebar sections, icons and Notify, in step with the web app (lib/bridge.js).
    startBridge(cx);
    // Tasks' queue and merge watcher (mods/tasks owns it): left to the service while it runs.
    startTick(cx);
    // What needs the person, for Tasks' "Needs you" and the red counts (inbox.js).
    startInbox(cx);
    // Usage insights (lib/usage.js, the experiment "usage"): the space and tab shown, and the time on each.
    watchViews(cx);
    // The add-ons switched off and the experiments turned on (lib/addons.js): Everywhere's "off" and "experiments" in ~/.config/skepr/settings.json, as
    // the settings window last saved it (or pushed it here), into shared state the mods read.
    dirsReady().then((d) => readTextFile(d.settings)).then((s) => {
      const kept = JSON.parse(s ?? "{}")?.everywhere;
      for (const field of ["off", "experiments"]) {
        const want = Array.isArray(kept?.[field]) ? kept[field] : [];
        if (JSON.stringify(want) !== JSON.stringify(shared(`addons.${field}`) ?? [])) setShared(`addons.${field}`, want);
      }
    }).catch(() => {}).then(() => { this.leftPanel.ready = this.insightsPanel.ready = true; });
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
        if (c === "close" && tab) closeTab(tab.id); // not the lead's (coordinator.js)
        // F2 / Shift+F2 (keys.json): our Rename dialogs for the shown tab and space.
        if (c === "rename-tab" && tab) renameTab(tab);
        if (c === "rename-space") { const sp = spaces().find(s => s.active); if (sp) renameSpace(sp.id); }
        // Alt+Down / Alt+Up: by the list as the Projects sidebar draws it, else (no Projects) by Herdr's order.
        if (c === "space-next" || c === "space-prev") {
          const step = c === "space-next" ? 1 : -1;
          const open = spaces();
          const to = addonOn("projects") ? stepSpace(shared("sidebar.order"), open.map(s => s.id), open.find(s => s.active)?.id, step) : null;
          if (to) run("space.select", { id: to });
          else run(step > 0 ? "space.next" : "space.prev");
        }
        // Alt+0: the project's lead, from any space of its project.
        if (c === "lead") showLead();
        // Ctrl+Shift+N: the New space dialog, on the shown space's machine.
        if (c === "newspace") newSpace(spaces().find(s => s.active));
        // This computer's + in the Spaces sidebar: the dialog here, whatever space is shown.
        if (c === "newspace-local") newSpace(null);
        // Ctrl+Shift+P (keys.json) and the palette's Plan: the Plan window, shown here since this bar always is.
        if (c === "plan") openPlan();
        // More's Insights (menu-tasks), in a narrow window.
        if (c === "insights" && addonOn("insights")) openInsights();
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
    // Its choice is a panel that isn't offered now (an experiment turned off): kept while the panel is closed, and shown
    // again once it is offered.
    const own = this.panels[space.id], away = Boolean(own) && own !== "inbox" && !enabled.includes(own);
    const back = this.away === space.id && !away && now === null;
    this.away = away ? space.id : null;
    if (back) this.space = null;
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
    if (this.panels[space.id] === now || (away && now === null)) return;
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
    (this.leadKeeper ??= new LeadKeeper()).look(cx);
    const space = spaces().find(p => p.active);
    // The project's lead is drawn before them all, small (lead-draw.js): last in Herdr's order, never in "+6", not dragged.
    const lead = leadTabOf(space);
    // A coordinator's tab is pinned first.
    const shown = (space?.tabs ?? []).filter(c => c.id !== lead?.id).sort((a, b) => isCoordinatorTab(b.id) - isCoordinatorTab(a.id));
    // Another tab opened (a key, a click): the pointer was not heard on it yet.
    const open = shown.find(c => c.active)?.id;
    if (this.open && open !== this.open) this.over = null;
    this.open = open;
    // The tab menu's height: Rename, Close, and the rows the tab gets (menu-tasks): Role… (a coordinator tab has
    // Edit instructions there), a session's Copy link, an agent's Switch agent and Restart.
    // Over them the line that names the tab's program (menu-tasks, 28).
    const menuHeight = (id) => 19 + 32 * (2 + (isCoordinatorTab(id) || tabAgent(id) ? 1 : 0) + (tabAgent(id) ? 1 : 0) + (placesFor(tabAgent(id)).length ? 1 : 0) + (agentIn(id) && !agentIn(id).address.includes("/") ? 2 : 0))
      + (panes().some((p) => p.tab === id && p.program?.name) ? 28 : 0);
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(H.sm).flex_none().flex().items_center().justify_center().rounded(RADIUS.control).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    // What needs the person, per tab, and what is ready: a word on the tab (tab-words.js), a red and a green count on Tasks.
    // Skepr settings' "Red counts" off (shared "counts.red" false): none here, nor on Tasks.
    const counts = shared("counts.red") !== false, greens = shared("counts.green") !== false;
    // Its "Tab bar" off (shared "tabbar.tabs" false): the bar keeps +, the panels and the window's
    // buttons (and its background work), without the tabs.
    const tabsShown = shared("tabbar.tabs") !== false;
    const says = tabsShown ? tabSays({ counts, greens }) : new Map();
    // Every word of a tab (its button list counts them), and the tab's one word
    const saysOf = (c) => says.get(c.id) ?? [sessionWord(c.status)];
    const looks = new Map();
    const look = (c) => {
      if (looks.has(c.id)) return looks.get(c.id);
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const say = groupWord(saysOf(c));
      const zoom = (name) => (c.zoomed ? `${name} Z` : name);
      const [k, how] = sessionIn(c, program?.name);
      // The open tab is a sheet that runs into the one below (work-body's colour), the others are quiet words;
      // the Assistant's tab has Skepr's mark.
      const lead = isCoordinatorTab(c.id);
      const who = whoIs(k, how);
      if (who.on) who.on = zoom(who.on); else who.role = zoom(who.role);
      const it = { say, lead, who };
      looks.set(c.id, it);
      return it;
    };
    // What a tab holds before its close mark, the same drawn in the bar and measured out of sight.
    const tabBody = (el, c, { lead, say, who }, pre, strong, lit, shrink) => el
      .when(lead, el => el.child(svg("mods/workspace-chrome-skepr/skepr.svg").size(16).flex_none().text_color(lit ? t.foreground : t.muted)))
      // No program icon, nothing comes over a name (SF-208); the pane's header and the tab's menu say it.
      .child(div().max_w(who.role ? 230 : 170).min_w(14).when(shrink, el => el.flex_shrink(1)).child(whoName(`${pre}tab-who-${c.id}`, who, { strong, lit })))
      .when(Boolean(say), el => el.child(stateMark(`${pre}tab-state-${c.id}`, say, { ring: true })));
    // alone: no other tab is drawn beside it, so a long name is cut to the room there is
    const item = (c, i, alone = false) => {
      const { say } = look(c);
      const el = h_flex().id(`tab-${c.id}`).h(SHEET).gap(8).items_center().text_size(TEXT.body)
        .when(!alone, el => el.flex_none()).when(alone, el => el.flex_shrink(1).min_w(0))
        .pl(14).pr(c.active ? 8 : 14).rounded_t(10)
        .when(c.active, el => el.bg(t.background).on_hover((over, cx) => { this.over = over ? c.id : null; cx.notify(); }))
        .when(!c.active, el => el.hover(s => s.bg(t.hover)))
        .text_color(c.active || waits(say) ? t.foreground : t.muted)
        .cursor_pointer()
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) renameTab(c); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu-tasks", kind: "popup", width: 236, height: menuHeight(c.id), props: { tab: "tab", target: { id: c.id, space: space.id }, right: this.right } }); });
      return tabBody(el, c, look(c), "", c.active || waits(say), c.active, alone)
        // the close mark shows under the pointer, its room is always there, so no tab moves
        .when(c.active, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(t.dim)
          // a hidden mark takes no click: it lies where the tab was narrower before it opened
          .when(this.over !== c.id, el => el.opacity(0))
          .when(this.over === c.id, el => el.cursor_pointer().on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); closeTab(c.id); }))
          .child(svg("mods/pane/close.svg").size(12))));
    };
    // The tabs that don't fit go into "+6" (overflow.js), by their measured widths.
    const zoomBy = settings()?.zoom || 1;
    this.tabWidths ??= new Map();
    let drawn = tabsShown ? shown.map((c, i) => [c, i]) : [], hidden = [];
    if (tabsShown) {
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
        .children(shown.map(c => tabBody(h_flex().id(`tabw-${c.id}`).flex_none().px(14).gap(8).items_center().text_size(TEXT.body)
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
    // Files and Changes are on; Insights once that experiment is on and its block is in the layout (insights-panel.js).
    const insights = addonOn("insights") && Boolean(find(body, "skepr-insights"));
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "tasks", ...(insights ? ["skepr-insights"] : []), ...(addonOn("artifacts") ? ["artifacts"] : [])];
    this.syncPanel(space, panel, body, enabled);
    this.widths.sync(panel, body);
    // The side panels' buttons: words, no icons; the open panel's word is the bright one. Tasks' has its counts after it: what
    // needs the person, red, and what's ready, green: [need, ready].
    const shownPanel = panel && !panel.hidden ? body?.active : null;
    const showPanel = (id, on, open) => {
      if (on) run("layout.hide", { id: "panel" });
      else if (open) open();
      else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
    };
    const badgeFills = () => ({ red: toneHex("red", settings()?.dark !== false), green: toneHex("green", settings()?.dark !== false) });
    const word = (id, label, on, action) => h_flex().id(id).h(H.sm).px(8).gap(6).flex_none().items_center().rounded(RADIUS.control).mt(LEVEL)
      .text_size(TEXT.body).text_color(on ? t.foreground : t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const panelButton = (id, label, [need, ready] = [0, 0], open = null) => {
      const on = shownPanel === id;
      return word(`panel-${id}`, label, on, () => showPanel(id, on, open))
        .when(need + ready > 0, el => el.child(countBadge(need, ready, badgeFills())));
    };
    // Files and Changes are under More (menu-tasks draws its list); in a narrow window Insights and Artifacts too.
    const narrow = this.width > 0 && this.width < NARROW;
    const more = [
      ["files", "Files", "mods/files/file.svg", enabled.includes("files")],
      ["changes", "Changes", "mods/changes/changes.svg", enabled.includes("changes")],
      ["skepr-insights", "Insights", "mods/skepr-insights/insights.svg", narrow && insights],
      ["artifacts", "Artifacts", "mods/artifacts/artifacts.svg", narrow && enabled.includes("artifacts")],
    ].filter(([, , , offered]) => offered).map(([id, label, icon]) => ({ id, label, icon, on: shownPanel === id }));
    const moreButton = () => word("panel-more", "More", more.some(m => m.on), () => openOverlay({ mod: "menu-tasks", kind: "popup", width: 190, height: 10 + 32 * more.length, props: { tab: "more", rows: more } }))
      .child(svg("mods/workspace-chrome-skepr/chevron-down.svg").size(12).flex_none());
    const leadMenu = (id) => openOverlay({ mod: "menu-tasks", kind: "popup", width: 236, height: menuHeight(id), props: { tab: "tab", target: { id, space: space.id }, right: this.right } });
    // The open tab starts past the sheet's round corner
    return h_flex().id("tabs-bar").size_full().min_w(0).px(10).pl(Math.max(14, lightsPadding)).gap(3).items_center().bg(t.chrome)
      // no line under the bar: the sheet below has its own edge
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .on_mouse_up("left", () => { this.pressed = null; })
      // The bar runs to the window's right edge: menus opened from it place their submenus by it.
      .on_mouse_move((e) => { this.right = e.position.x - e.local_position.x + e.bounds.width; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .when(tabsShown, el => el.relative().child(ruler()))
      .when(tabsShown && Boolean(lead), el => el.child(leadTab(lead, space.tabs.find(c => c.id === lead.id), {
        height: SHEET, menu: leadMenu,
        // a tab let go over it goes nowhere: nothing stands before the lead
        press: () => { this.pressed = null; },
      }, cx)))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_end().gap(GAP)
        .when(tabsShown, el => el.overflow_hidden().on_size_change((size, cx) => { if (this.room !== size.width) { this.room = size.width; cx.notify(); } }))
        // the tabs in a box of their own, which gives way, so the button is never cut off
        .when(tabsShown, el => el.child(h_flex().id("tab-row").flex_shrink(1).min_w(0).h_full().items_end().gap(GAP).overflow_hidden()
          .children(drawn.map(([c, i]) => item(c, i, hidden.length > 0 && drawn.length === 1)))))
        .when(hidden.length > 0, el => el.child(overflow())))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu-tasks", kind: "popup", width: 250, height: 543, props: { right: this.right } })).mt(LEVEL))
      .child(panelButton("tasks", "Tasks", [counts ? inboxCount() : 0, greens ? readyCount() : 0]))
      .when(!narrow && insights, el => el.child(panelButton("skepr-insights", "Insights", [0, 0], openInsights)))
      .when(!narrow && enabled.includes("artifacts"), el => el.child(panelButton("artifacts", "Artifacts")))
      .when(more.length > 0, el => el.child(moreButton()))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs-tasks/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs-tasks/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs-tasks/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}

guardStart(Tabs);
