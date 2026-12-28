// Insights (SF-110): the panel beside Tasks. "What to check": up to two changes worth a look, three numbers, the
// projects (Activity or Tokens) and the note under them. A project, a finding or a number opens a drill-down (SF-111,
// screens.js): its own route per space, "← …" back to where it was opened from, scroll and keyboard with it; Show in
// Tasks picks the tasks behind it in the Tasks panel. The numbers are `herdr-task stats --insights`, this machine's
// and the linked ones'; model.js, detail.js and help.js word them. The "…" menu (SF-113) has Metrics, Coverage,
// Export JSON and Share as artifact (share.js: aggregates only). Compare (SF-141: compare.js, compare-screens.js)
// has Projects, Models and Before & after; Pipeline shows where check run times were recorded. Read only: what leads
// to a screen not built yet is drawn faint and does nothing. No money.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { exec, readTextFile, writeTextFile, home as homeDir, appHome, theme, settings, shared, setShared, run, layout, spaces, window } from "herdr";
import { TEXT, RADIUS, toast, plainError } from "./ui.js";
import { colourHex } from "./project-colour.js";
import { home, sources, dates, keyOf } from "./model.js";
import * as detail from "./detail.js";
import { projectScreen, reviewsScreen, waitsScreen, missedScreen, metricsScreen, coverageScreen, statsScreen } from "./screens.js";
import * as help from "./help.js";
import * as share from "./share.js";
import * as compare from "./compare.js";
import { every, go } from "./repeat.js";
import { modes, choices, stepper, empty as nothing, projectsView, modelsView, modelScreen, changeView, pipelineScreen } from "./compare-screens.js";
import { errorText } from "./host-full.js";
import { on as addonOn } from "./addons.js";
import { guardStart } from "./host-full-view.js";

const PERIODS = [7, 30, 90];
const STALE = 60000; // numbers older than this are read again while the panel shows
const PAGE = 30;     // merged tasks a page in Before & after's list
const FAINT = 0.45;  // a screen not built yet
const FOCUS = 240;    // focus handles for what can be pressed, made at init
// Enter and Space press what holds the keyboard; a plain element does not do it itself.
const PRESS = new Set(["enter", "space"]);
// What a drill-down is called on the back button of one opened from it.
const NAMES = { project: "Project", reviews: "Reviews", waits: "Waits", missed: "Missed Ready", stats: "All stats", metrics: "Metrics", coverage: "Coverage", model: "Model", pipeline: "Pipeline" };
const isMac = () => window()?.platform !== "windows" && window()?.platform !== "linux";

const find = (node, id) => {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
};

export default class Insights extends View {
  init(_props, cx) {
    this.data = {};    // by period: { data, at }
    this.loading = {}; // by period
    this.tried = {};   // by period: when it was last read, good or not
    this.errors = {};  // by period
    this.changes = {};  // Before & after, by "days|date|project": { answer, error, at, loading }
    this.bySpace = new Map();
    // A scroll handle a space, made here: the window refuses to make one while drawing. More spaces than
    // these, opened after this, share one.
    this.handles = Array.from({ length: 3 * (spaces().length + 16) }, () => ScrollHandle.new());
    this.spare = ScrollHandle.new();
    this.spareDetail = ScrollHandle.new();
    this.spareCompare = ScrollHandle.new();
    this.focusPool = Array.from({ length: FOCUS }, () => cx.focus_handle());
    this.focusOf = new Map(); // by element id
    this.spareFocus = cx.focus_handle();
    this.opened = 0;   // shared "insights.open" last taken
    this.width = 360;
    this.publishing = false;
    this.projectsText = "";
    every(cx, 5000, (cx) => this.tick(cx));
  }

  // What this space's Insights shows, kept while another tab is up.
  state() {
    const id = spaces().find((s) => s.active)?.id ?? "";
    let s = this.bySpace.get(id);
    if (!s) this.bySpace.set(id, (s = { days: 30, project: "", mode: "tokens", expanded: false, menu: false, route: null,
      // Compare: which of the three, what each has picked, and the picker that is open (list)
      tab: "check", compare: "projects", sides: [], pick: { shared: true }, change: null, list: null, page: 0,
      scroll: this.handles.pop() ?? this.spare, detail: this.handles.pop() ?? this.spareDetail,
      compared: this.handles.pop() ?? this.spareCompare }));
    return s;
  }

  // Opened from Tasks, the Plan or the palette with a project picked there (lib/insights-open.js).
  take(state) {
    const open = shared("insights.open");
    if (!open?.at || open.at === this.opened) return;
    this.opened = open.at;
    if (open.project) { this.pickProject(state, open.project); state.route = null; state.tab = "check"; }
  }

  // Another project in the header: what Compare had picked belonged to the one before.
  pickProject(state, key) {
    state.project = key;
    state.expanded = false;
    state.sides = [];
    state.change = null;
    state.list = null;
  }

  // ---- the route ------------------------------------------------------------------------------

  focusFor(id) {
    let h = this.focusOf.get(id);
    if (!h) this.focusOf.set(id, (h = this.focusPool.pop() ?? this.spareFocus));
    return h;
  }

  // Makes an element pressable: by the mouse, or by Enter and Space while it holds the keyboard.
  press(el, id, act) {
    return el.id(id).track_focus(this.focusFor(id)).tab_stop(true).role("button").cursor_pointer()
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx, false); cx.notify(); })
      .on_key_down((e, cx) => { if (PRESS.has(e.keystroke)) { cx.stop_propagation(); act(cx, true); cx.notify(); } });
  }

  // A drill-down, from the element `from`; `source` is what the back button says. One opened from another
  // drill-down goes back to it.
  go(cx, screen, { from, source, project = "" }) {
    const state = this.state();
    state.menu = false;
    state.list = null;
    if (state.route?.screen === screen && state.route.project === project) return;
    state.route = { screen, project, source, from, group: null, parent: state.route };
    state.detail.scroll_to_item(0);
    cx.timer.after(0, () => this.focusFor("insights-back").focus());
  }

  // One level back: the list is where it was (its own scroll), and the keyboard goes to what opened it.
  back(cx, keyboard) {
    const state = this.state(), from = state.route?.from;
    state.route = state.route?.parent ?? null;
    if (keyboard && from) cx.timer.after(0, () => this.focusFor(from).focus());
  }

  // Show in Tasks: the Tasks panel lists exactly these (its "tasks.pickreq"); nothing is done to them.
  openTasks(show) {
    setShared("tasks.pickreq", { label: show.label, refs: show.refs, at: Date.now() });
    run("layout.select", { stack: "panel-body", child: "tasks" });
    if (find(layout(), "tasks-list")) run("layout.select", { stack: "tasks", child: "tasks-list" }); // over an open chat
    run("layout.show", { id: "panel" });
  }

  visible() {
    if (!addonOn("insights")) return false; // an experiment (docs/experiments.md): off, nothing is read or drawn
    const root = layout(), panel = find(root, "panel");
    return Boolean(panel) && !panel.hidden && find(root, "panel-body")?.active === "skepr-insights";
  }

  tick(cx) {
    if (!this.visible()) return;
    const state = this.state(), days = state.days;
    if (state.tab === "compare" && state.compare === "change" && state.change && this.data[days]) {
      const asked = this.asked(state, this.data[days].data);
      if (Date.now() - (this.changes[asked.key]?.at ?? 0) >= STALE) this.loadChange(cx, asked);
    }
    if (Date.now() - (this.tried[days] ?? 0) < STALE) return;
    this.load(cx, days);
  }

  // What Before & after asks herdr-task for: the picked date, over the period, in the task's project or the header's.
  asked(state, data) {
    const of = state.change.project ?? (state.project ? data.projects.find((p) => keyOf(p) === state.project)?.name ?? state.project : "");
    return { days: state.days, date: state.change.date, of, key: `${state.days}|${state.change.date}|${of}` };
  }

  loadChange(cx, { days, date, of, key }) {
    const had = this.changes[key];
    if (had?.loading && Math.abs(Date.now() - had.loading) < 60000) return;
    this.changes[key] = { ...had, loading: Date.now() };
    return go(cx, async (cx) => {
      let answer = null, error = null;
      try {
        const r = await exec(`${appHome()}/mods/tasks/bin/herdr-task`,
          ["stats", "--insights", String(days), "--split", date, ...(of ? ["--of", of] : []), "--json"]);
        try { answer = JSON.parse(r.stdout || "null"); } catch {}
        if (r.code !== 0 || !answer?.rows) error = errorText(answer?.error || r.stderr?.trim() || "herdr-task stats gave no answer.");
      } catch (e) {
        error = errorText(e);
      }
      this.changes[key] = { answer: error ? had?.answer : answer, error, at: Date.now() };
      cx.notify();
    });
  }

  load(cx, days) {
    // since when; one that Herdr cut off, or that hangs, doesn't stop the next for good
    if (this.loading[days] && Math.abs(Date.now() - this.loading[days]) < 60000) return;
    this.loading[days] = Date.now();
    this.tried[days] = Date.now();
    return go(cx, async (cx) => {
      let data = null, error = null;
      // projects.json: a project's hand-picked colour (none without the file)
      try { this.projectsText = (await readTextFile(`${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/projects.json`)) ?? ""; } catch {}
      try {
        const r = await exec(`${appHome()}/mods/tasks/bin/herdr-task`, ["stats", "--insights", String(days), "--json"]);
        try { data = JSON.parse(r.stdout || "null"); } catch {}
        if (r.code !== 0 || !data?.projects) error = errorText(data?.error || r.stderr?.trim() || "herdr-task stats gave no answer.");
      } catch (e) {
        error = errorText(e);
      }
      this.loading[days] = 0;
      // a failed read keeps the older numbers, said as old
      if (error) this.errors[days] = error;
      else { delete this.errors[days]; this.data[days] = { data, at: Date.now() }; }
      cx.notify();
    });
  }

  colors() {
    const t = theme(), dark = settings()?.dark !== false;
    return { ...t, dark, warn: dark ? "#ffbf77" : "#9a560d", good: dark ? "#82d9ba" : "#18755a" };
  }

  swatch(project, c) {
    return div().size(8).flex_none().rounded(2).bg(colourHex(project.slug ?? project.name, c.dark, this.projectsText) ?? c.muted);
  }

  render(cx) {
    if (!addonOn("insights")) return div();
    const c = this.colors();
    const state = this.state();
    this.take(state);
    const got = this.data[state.days];
    if (!got && !this.errors[state.days]) this.load(cx, state.days);
    const w = this.width;
    const size = { compact: w < 340, narrow: w < 580, wide: w >= 800, pad: w < 340 ? 8 : w < 580 ? 12 : w < 800 ? 18 : 24 };
    const view = got && !state.route && state.tab === "check" ? home(got.data, { project: state.project, mode: state.mode, expanded: state.expanded, narrow: size.narrow }) : null;

    return v_flex().id("insights").relative().size_full().min_h(0).overflow_hidden().bg(c.background)
      // Esc closes an open menu; it never leaves the tab or the drill-down
      .on_key_down((e, cx) => {
        if (e.keystroke !== "escape" || !(state.menu || state.list)) return;
        cx.stop_propagation();
        if (state.menu === "more") this.focusMore(cx);
        if (state.menu) state.menu = false;
        else state.list = null;
        cx.notify();
      })
      // the panel is a part of the window's one sheet, no card of its own
      .text_color(c.foreground).text_size(13)
      .on_size_change((s, cx) => {
        const z = settings()?.zoom || 1, width = s.width / z;
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .child(this.header(state, got?.data, view, size, c))
      .child(state.route ? this.drill(state, got, size, c) : state.tab === "compare" ? this.comparing(cx, state, got, size, c) : this.body(state, got, view, size, c))
      .child(this.footer(got, size, c))
      .when(state.menu === "projects" && Boolean(got), (el) => el.child(this.menu(state, got.data, size, c)))
      .when(state.menu === "more" && Boolean(got), (el) => el.child(this.actions(state, got, size, c)));
  }

  periods(state, size, c) {
    return h_flex().id("insights-periods").flex_none().p(2).gap(2).rounded(8).bg(c.surface)
      .children(PERIODS.map((days) => h_flex().id(`insights-period-${days}`).h(26).px(size.narrow ? 6 : 9).items_center().rounded(RADIUS.control).cursor_pointer()
        .text_size(TEXT.label).when(state.days === days, (el) => el.bg(c.selected).font_medium())
        .text_color(state.days === days ? c.foreground : c.muted)
        .on_click((_e, cx) => { state.days = days; state.menu = false; cx.notify(); })
        .child(`${days}d`)));
  }

  // The header of a drill-down (v7.1): the title and the period, then "← where it was opened from".
  drillHeader(state, data, size, c) {
    const range = data ? dates(data.from, data.to) : "";
    const back = this.press(h_flex(), "insights-back", (cx, keyboard) => this.back(cx, keyboard)).flex_none().h(28).gap(6).px(4).items_center()
      .rounded(RADIUS.control).focus((s) => s.bg(c.selected)).text_color(c.accent).font_medium()
      .accessibility_label(`Back to ${state.route.source}`)
      .child(svg("mods/skepr-insights/back.svg").size(14).flex_none().text_color(c.accent))
      .child(div().child(state.route.source));
    return v_flex().id("insights-head").flex_none().border_b(1).border_color(c.border).px(size.pad).pb(6)
      .child(h_flex().pt(10).gap(8).items_center()
        .child(div().flex_none().text_size(18).font_semibold().child("Insights"))
        .child(div().flex_1())
        .when(!size.narrow, (el) => el.child(this.periods(state, size, c)))
        .child(this.more(c)))
      .child(h_flex().pt(4).gap(8).items_center()
        .child(back)
        .child(div().flex_1())
        .when(size.narrow, (el) => el.child(this.periods(state, size, c)))
        .when(!size.narrow, (el) => el.child(div().flex_none().text_size(TEXT.label).text_color(c.muted).child(range))));
  }

  // The "…" button; its menu (actions) shows once the numbers are read. Opened by keyboard, the first item holds it.
  more(c) {
    return this.press(div(), "insights-more", (cx, keyboard) => {
      const state = this.state();
      state.menu = state.menu === "more" ? false : "more";
      if (state.menu && keyboard) cx.timer.after(0, () => this.focusFor("insights-do-metrics").focus());
    })
      .size(26).flex_none().flex().items_center().justify_center().rounded(RADIUS.control)
      .hover((s) => s.bg(c.hover)).focus((s) => s.bg(c.selected))
      .accessibility_label("More").child(svg("mods/skepr-insights/more.svg").size(18).text_color(c.muted));
  }

  actions(state, got, size, c) {
    const source = state.route ? NAMES[state.route.screen] : state.tab === "compare" ? "Compare" : "What to check";
    const open = (screen) => (cx) => this.go(cx, screen, { from: "insights-more", source, project: screen === "metrics" ? state.project : "" });
    const items = [
      ["metrics", "Metrics", open("metrics")],
      ["coverage", "Coverage", open("coverage")],
      ["export", "Export JSON", (cx) => this.exportJson(cx, state, got)],
      ["share", "Share as artifact", (cx) => this.shareArtifact(cx, state, got)],
    ];
    return this.popup(v_flex().id("insights-actions").absolute().top(40).right(size.pad).w(190).p(4), c)
      .children(items.map(([key, name, act]) => this.press(h_flex(), `insights-do-${key}`, (cx, keyboard) => {
        state.menu = false;
        act(cx);
        // a screen takes the keyboard to its Back button; the others give it back to "…"
        if (keyboard && (key === "export" || key === "share")) this.focusMore(cx);
      })
        .h(30).w_full().flex_none().px(8).items_center().rounded(RADIUS.control).hover((s) => s.bg(c.hover)).focus((s) => s.bg(c.selected))
        .child(name)));
  }

  // A menu over the panel: a press on it is not also one on what lies under it.
  popup(el, c) {
    return el.rounded(8).bg(c.raised).border_1().border_color(c.border).on_mouse_down("left", (_e, cx) => cx.stop_propagation());
  }

  focusMore(cx) {
    cx.timer.after(0, () => this.focusFor("insights-more").focus());
  }

  exported(state, got) {
    return share.exportData(got.data, { project: state.project, mode: state.mode, at: got.at, stale: Boolean(this.errors[got.data.days]) });
  }

  // A new file in Downloads (else the home folder), never over an older one.
  exportJson(cx, state, got) {
    const out = this.exported(state, got);
    cx.spawn(async () => {
      const text = `${JSON.stringify(out, null, 2)}\n`;
      let failed = null;
      for (const folder of [`${homeDir()}/Downloads`, homeDir()]) {
        for (let n = 1; n <= 20; n++) {
          const path = `${folder}/${share.fileName(out)}${n > 1 ? `-${n}` : ""}.json`;
          try {
            await writeTextFile(path, text, null);
            toast({ title: "Insights exported", body: path.replace(homeDir(), "~"), level: "success" });
            return;
          } catch (e) { failed = e; }
        }
      }
      toast({ title: "Insights weren't exported", body: plainError(failed), level: "error" });
    });
  }

  // Only from the menu's own command: a recipe of the same aggregates, published with herdr-artifact.
  shareArtifact(cx, state, got) {
    if (this.publishing) return;
    this.publishing = true;
    const out = this.exported(state, got);
    const space = spaces().find((s) => s.active);
    const folder = space && !space.machine && space.folder ? space.folder : homeDir();
    cx.spawn(async (cx) => {
      let dir = "";
      try {
        const made = await exec("mktemp", ["-d"]);
        dir = made.stdout.trim();
        if (made.code !== 0 || !dir) throw new Error(made.stderr.trim() || "No temporary folder.");
        await writeTextFile(`${dir}/recipe.json`, JSON.stringify(share.recipe(out)), null);
        const r = await exec(`${appHome()}/mods/artifacts/bin/herdr-artifact`,
          ["publish", dir, "--title", share.title(out), "--folder", folder, "--json"], { timeout: 600000 });
        let said = null;
        try { said = JSON.parse(r.stdout.trim().split("\n").pop() || "null"); } catch {}
        if (r.code !== 0 || !said || said.error) throw new Error(said?.error || r.stderr?.trim() || "herdr-artifact gave no answer.");
        toast({ title: "Shared as artifact", body: `${share.title(out)}, in the Artifacts tab.`, level: "success" });
      } catch (e) {
        toast({ title: "Insights weren't shared", body: plainError(e), level: "error" });
      } finally {
        if (dir) await exec("rm", ["-rf", dir]).catch(() => {});
        this.publishing = false;
        cx.notify();
      }
    });
  }

  // The open drill-down, in the panel's one scroll.
  drill(state, got, size, c) {
    const out = v_flex().id("insights-drill").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(state.detail).px(size.pad).pb(12)
      .child(div().flex_none()); // what go() scrolls to: the top, however tall the screen is
    const r = state.route;
    if (!got) {
      const error = this.errors[state.days];
      return out.child(this.centered(c, error ? "Couldn't read your numbers" : "Reading your numbers…", error ?? "",
        error ? [["Retry", (cx) => { delete this.errors[state.days]; this.load(cx, state.days); }]] : []));
    }
    const data = got.data;
    if (r.screen === "metrics") return out.child(metricsScreen(this, help.metrics(data, r.project), size, c));
    if (r.screen === "coverage") return out.child(coverageScreen(this, help.coverage(data, { age: Date.now() - got.at, mac: isMac() }), size, c));
    if (r.screen === "stats") {
      return out.child(statsScreen(this, help.topics(data, r.project), size, c, (cx, screen, project, from) => {
        if (screen === "home") return this.openTab("check");
        if (screen === "models") return this.openTab("compare", "models");
        this.go(cx, screen, { from, source: NAMES.stats, project });
      }));
    }
    if (r.screen === "model") {
      const one = compare.model(data, state.pick, r.project, state.project);
      if (one.empty) return out.child(nothing(c, one.empty, dates(data.from, data.to)));
      return out.child(modelScreen(this, one, size, c, (cx, keyboard) => this.back(cx, keyboard)));
    }
    if (r.screen === "pipeline") {
      const line = compare.pipeline(data, r.project);
      if (line.empty) return out.child(nothing(c, line.empty, dates(data.from, data.to)));
      return out.child(pipelineScreen(this, line, size, c, () => this.openTab("compare", "change")));
    }
    const view = r.screen === "project" ? detail.project(data, r.project) : r.screen === "reviews" ? detail.reviews(data, r.project, r.group)
      : r.screen === "waits" ? detail.waits(data, r.project) : detail.missed(data, r.project);
    if (view.empty) return out.child(this.centered(c, view.empty, `No results for ${dates(data.from, data.to)}.`, [], "mods/skepr-insights/box.svg"));
    if (r.screen === "project") return out.child(projectScreen(this, view, size, c));
    if (r.screen === "reviews") return out.child(reviewsScreen(this, view, size, c, (group) => { r.group = group; }));
    if (r.screen === "waits") return out.child(waitsScreen(this, view, size, c));
    return out.child(missedScreen(this, view, size, c));
  }

  // One of the two tabs, from anywhere in them.
  openTab(tab, mode) {
    const state = this.state();
    state.route = null;
    state.menu = false;
    state.list = null;
    state.tab = tab;
    if (mode) state.compare = mode;
  }

  // Compare: Projects, Models or Before & after.
  comparing(cx, state, got, size, c) {
    const out = v_flex().id("insights-compare").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(state.compared).px(size.pad).pb(12)
      .child(modes(this, c, size, state.compare, (id) => { state.compare = id; state.list = null; },
        (cx) => this.go(cx, "metrics", { from: "insights-compare-metrics", source: "Compare", project: state.project })));
    if (!got) {
      const error = this.errors[state.days];
      return out.child(this.centered(c, error ? "Couldn't read your numbers" : "Reading your numbers…", error ?? "",
        error ? [["Retry", (cx) => { delete this.errors[state.days]; this.load(cx, state.days); }]] : []));
    }
    const data = got.data;
    const toggle = (name) => { state.list = state.list === name ? null : name; };
    if (state.compare === "projects") return out.child(this.comparedProjects(state, data, size, c, toggle));
    if (state.compare === "models") return out.child(this.comparedModels(state, data, size, c, toggle));
    return out.child(this.beforeAfter(cx, state, data, size, c, toggle));
  }

  comparedProjects(state, data, size, c, toggle) {
    const view = compare.projects(data, state.sides, state.project);
    if (view.empty) return nothing(c, view.empty, view.sub);
    const keys = [view.left.key, view.right.key];
    const at = { left: 0, right: 1 }[state.list];
    const menu = at === undefined ? null : choices(this, c, "insights-choices",
      view.options.map((x) => ({ key: x.key, name: x.name, side: `${x.ended} ended`, swatch: x })), keys[at], (x) => {
        const sides = [...keys];
        if (sides[1 - at] === x.key) sides[1 - at] = sides[at];
        sides[at] = x.key;
        state.sides = sides;
        state.list = null;
      });
    return projectsView(this, view, size, c, { menu, open: toggle,
      see: (side, from, cx) => this.go(cx, "project", { from, source: "Compare", project: side.key }) });
  }

  comparedModels(state, data, size, c, toggle) {
    const view = compare.models(data, state.pick, state.project);
    if (view.empty) return nothing(c, view.empty, view.sub);
    const keys = [view.a.key, view.b.key];
    const at = { left: 0, right: 1 }[state.list];
    const menu = at === undefined ? null : choices(this, c, "insights-choices",
      view.options.map((x) => ({ key: x.key, name: x.name, side: `${x.ended} ended` })), keys[at], (x) => {
        const sides = [...keys];
        if (sides[1 - at] === x.key) sides[1 - at] = sides[at];
        sides[at] = x.key;
        state.pick = { ...state.pick, a: sides[0], b: sides[1] };
        state.list = null;
      });
    return modelsView(this, { ...view, a: view.a, b: view.b }, size, c, { menu, open: toggle,
      flip: () => { state.pick = { ...state.pick, a: keys[0], b: keys[1], shared: !view.shared }; },
      see: (side, from, cx) => { state.pick = { ...state.pick, a: keys[0], b: keys[1] }; this.go(cx, "model", { from, source: "Compare", project: side.key }); } });
  }

  beforeAfter(cx, state, data, size, c, toggle) {
    const picked = state.change;
    let menu = null;
    if (state.list === "change") {
      // every merged task of the period, a page at a time; rows are named by their place, so a few handles do
      const tasks = compare.merged(data, state.project);
      const page = Math.min(state.page, Math.max(0, Math.ceil(tasks.length / PAGE) - 1));
      const older = tasks.length - (page + 1) * PAGE;
      const shown = tasks.slice(page * PAGE, (page + 1) * PAGE).map((t, i) => ({ key: `task-${i}`, name: `${t.ref} · ${t.title}`, side: compare.day(t.date),
        swatch: data.projects.find((p) => p.name === t.project) ?? { name: t.project }, task: t }));
      menu = choices(this, c, "insights-choices", [
        { key: "date", name: "A date, without a task", side: compare.day(compare.middle(data)) },
        ...(page > 0 ? [{ key: "newer", name: "‹ Newer tasks", turn: -1 }] : []),
        ...shown,
        ...(older > 0 ? [{ key: "older", name: "Older tasks ›", side: `${older} more`, turn: 1 }] : []),
      ], shown.find((x) => x.task.key === picked?.key)?.key, (x) => {
        if (x.turn) { state.page = page + x.turn; return; }
        state.change = x.task ? { key: x.task.key, date: compare.step(data, x.task.date, 0), ref: x.task.ref, title: x.task.title, project: x.task.project }
          : { key: "date", date: compare.middle(data) };
        state.list = null;
      });
    }
    const open = () => { state.page = 0; toggle("change"); };
    if (!picked) return changeView(this, null, size, c, { menu, open });
    const asked = this.asked(state, data);
    const got = this.changes[asked.key];
    if (!got) this.loadChange(cx, asked);
    const view = got?.answer ? compare.change(got.answer, picked) : null;
    const wait = view ? null : got?.error ? this.centered(c, "Couldn't compare", got.error, [["Retry", () => { delete this.changes[asked.key]; }]])
      : this.centered(c, "Reading your numbers…", "", []);
    const key = data.projects.find((p) => p.name === asked.of);
    const line = key ? keyOf(key) : asked.of;
    const links = [
      compare.lineOf(data, line) ? this.link("insights-to-pipeline", "Pipeline ›", c, (cx) => this.go(cx, "pipeline", { from: "insights-to-pipeline", source: "Compare", project: line })) : div(),
      div().flex_1(),
      this.link("insights-change-stats", "All stats ›", c, (cx) => this.go(cx, "stats", { from: "insights-change-stats", source: "Compare", project: state.project })),
    ];
    const arrows = stepper(this, c, compare.day(picked.date), (by) => {
      state.change = { key: "date", date: compare.step(data, picked.date, by), project: picked.project };
    });
    return changeView(this, view, size, c, { menu, open, stepper: arrows, state: wait, links });
  }

  link(id, text, c, act) {
    return this.press(div(), id, act).flex_none().px(2).py(4).rounded(RADIUS.control).text_size(TEXT.label).text_color(c.accent)
      .font_medium().focus((s) => s.bg(c.selected)).child(text);
  }

  header(state, data, view, size, c) {
    if (state.route) return this.drillHeader(state, data, size, c);
    const name = view?.scope.name ?? (state.project ? data?.projects.find((p) => keyOf(p) === state.project)?.name ?? state.project : "All projects");
    const range = data ? dates(data.from, data.to) : "";
    const picker = h_flex().id("insights-project").min_w(0).h(26).gap(4).px(6).items_center().rounded(RADIUS.control).cursor_pointer()
      .text_size(TEXT.label).text_color(c.muted).hover((s) => s.bg(c.hover))
      .accessibility_label(`Project: ${name}`)
      .on_click((_e, cx) => { state.menu = state.menu === "projects" ? false : "projects"; cx.notify(); })
      .child(div().min_w(0).truncate().child(name))
      .child(svg("mods/skepr-insights/down.svg").size(12).flex_none().text_color(c.muted));
    const more = this.more(c);
    const tab = (id, label, name) => this.press(div(), id, () => this.openTab(name)).flex_none().whitespace_nowrap().pt(8).pb(8)
      .text_size(size.narrow ? 13 : TEXT.body).aria_selected(state.tab === name).focus((s) => s.bg(c.selected))
      .when(state.tab === name, (el) => el.border_b(2).border_color(c.accent).font_semibold())
      .text_color(state.tab === name ? c.foreground : c.muted).child(label);
    return v_flex().id("insights-head").flex_none().border_b(1).border_color(c.border).px(size.pad)
      .child(h_flex().pt(10).gap(8).items_center()
        .child(div().flex_none().text_size(18).font_semibold().child("Insights"))
        .child(picker)
        .child(div().flex_1())
        .when(!size.narrow, (el) => el.child(this.periods(state, size, c)))
        .child(more))
      .child(h_flex().pt(4).gap(size.compact ? 10 : size.narrow ? 12 : 18).items_center()
        .child(tab("insights-tab-check", "What to check", "check"))
        .child(tab("insights-tab-compare", "Compare", "compare"))
        .child(div().flex_1())
        .when(size.narrow, (el) => el.child(this.periods(state, size, c)))
        .when(!size.narrow, (el) => el.child(div().flex_none().text_size(TEXT.label).text_color(c.muted).child(range))));
  }

  menu(state, data, size, c) {
    const items = [{ key: "", name: "All projects" }, ...data.projects.map((p) => ({ key: p.slug ?? p.name, name: p.name, project: p }))];
    return this.popup(v_flex().id("insights-menu").absolute().top(40).left(size.pad + 70).w(220).max_h(320).overflow_y_scrollbar().p(4), c)
      .children(items.map((x) => h_flex().id(`insights-pick-${x.key}`).h(30).w_full().flex_none().px(8).gap(8).items_center()
        .rounded(RADIUS.control).cursor_pointer().hover((s) => s.bg(c.hover))
        .when(state.project === x.key, (el) => el.bg(c.selected))
        .on_click((_e, cx) => { cx.stop_propagation(); this.pickProject(state, x.key); state.menu = false; cx.notify(); })
        .when(Boolean(x.project), (el) => el.child(this.swatch(x.project, c)))
        .child(div().flex_1().min_w(0).truncate().child(x.name))));
  }

  body(state, got, view, size, c) {
    const out = v_flex().id("insights-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(state.scroll).px(size.pad).pb(8);
    if (!view) {
      const error = this.errors[state.days];
      return out.child(this.centered(c, error ? "Couldn't read your numbers" : "Reading your numbers…", error ?? "",
        error ? [["Retry", (cx) => { delete this.errors[state.days]; this.load(cx, state.days); }]] : []));
    }
    if (view.empty) {
      const actions = [];
      if (state.days < 90) actions.push(["View 90 days", (cx) => { state.days = 90; cx.notify(); }]);
      if (state.project) actions.push(["All projects", (cx) => { state.project = ""; cx.notify(); }]);
      return out.child(this.centered(c, view.empty.title, view.empty.sub, actions, "mods/skepr-insights/box.svg"));
    }
    return out
      .child(this.findings(view, size, c))
      .child(this.strip(state, view, size, c))
      .child(this.table(state, view, size, c))
      .child(this.note(state, view.note, c))
      .child(this.questions(state, view, size, c));
  }

  centered(c, title, sub, actions, icon = null) {
    return v_flex().id("insights-empty").w_full().items_center().gap(10).pt(120).px(8)
      .when(Boolean(icon), (el) => el.child(svg(icon).size(22).text_color(c.muted)))
      .child(div().text_size(TEXT.title).font_semibold().text_center().child(title))
      .when(Boolean(sub), (el) => el.child(div().text_color(c.muted).text_center().child(sub)))
      .children(actions.map(([label, act], i) => h_flex().id(`insights-action-${i}`).h(32).px(14).items_center().rounded(RADIUS.control)
        .cursor_pointer().text_color(c.accent).font_medium().when(i === 0, (el) => el.bg(c.surface))
        .on_click((_e, cx) => { act(cx); cx.notify(); }).child(label)));
  }

  findings(view, size, c) {
    const out = v_flex().id("insights-findings").w_full();
    if (view.calm) return out.child(div().id("insights-calm").py(12).border_b(1).border_color(c.border).text_color(c.muted).child(view.calm));
    return out.children(view.findings.map((f, i) => {
      const tone = f.worse ? c.warn : c.good;
      const to = { rounds: "reviews", day_wait: "waits", never_ready: "missed", checks: "pipeline" }[f.kind] ?? null;
      const id = `insights-finding-${i}`;
      const row = to ? this.press(h_flex(), id, (cx) => this.go(cx, to, { from: id, source: "What to check", project: f.key })).focus((s) => s.bg(c.selected))
        : h_flex().id(id);
      return row.w_full().py(10).gap(10).items_center()
        .when(i < view.findings.length - 1, (el) => el.border_b(1).border_color(c.border))
        .accessibility_label(`${f.title}: ${f.before} before, ${f.after} now. ${f.sub}`)
        .when(!size.narrow, (el) => el.child(div().size(30).flex_none().rounded(RADIUS.control).flex().items_center().justify_center().bg(c.surface)
          .child(svg(`mods/skepr-insights/${f.icon}.svg`).size(16).text_color(tone))))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(TEXT.body).font_semibold().child(f.title))
          .child(div().truncate().text_size(TEXT.label).text_color(c.muted).child(f.sub)))
        .child(div().flex_none().text_color(c.muted).child(`${f.before} →`))
        .child(div().flex_none().text_size(TEXT.body).font_semibold().text_color(tone).child(f.after))
        .child(this.chevron(c, Boolean(to)));
    }));
  }

  chevron(c, live = false) {
    return svg("mods/skepr-insights/forward.svg").size(12).flex_none().text_color(c.dim).opacity(live ? 1 : FAINT);
  }

  // Done opens what didn't get there, the daytime wait its waits; the lead time has no screen yet.
  kpi(state, i, c) {
    const to = [["missed", "insights-kpi-0"], null, ["waits", "insights-kpi-2"]][i];
    if (!to) return v_flex().id(`insights-kpi-${i}`);
    return this.press(v_flex(), to[1], (cx) => this.go(cx, to[0], { from: to[1], source: "What to check", project: state.project })).focus((s) => s.bg(c.selected));
  }

  strip(state, view, size, c) {
    return h_flex().id("insights-kpis").w_full().flex_none().mt(10).py(10).rounded(8).bg(c.surface).items_start()
      .children(view.kpis.map((k, i) => this.kpi(state, i, c).flex_1().min_w(0).px(size.compact ? 8 : 10).gap(3)
        .when(i > 0, (el) => el.border_l(1).border_color(c.border))
        .child(div().truncate().text_size(TEXT.label).text_color(c.muted).child(k.label))
        .child(div().truncate().text_size(size.compact ? 19 : 22).font_semibold().child(k.value))
        .child(div().truncate().text_size(TEXT.label).text_color(c.muted).child(k.sub))));
  }

  // The columns after the name: [key, heading, width]. The same for the header and every row.
  columns(state, view, size) {
    const bar = size.narrow ? [] : [["bar", state.mode === "tokens" ? "Fresh token share" : "Task share", null], ["share", "", 40]];
    if (state.mode === "activity")
      return [...(size.narrow ? [["share", "Share", 40]] : bar), ["ended", "Ended", size.narrow ? 46 : 56], ["done", "Done", size.narrow ? 46 : 56]];
    return [...bar, ...(size.wide ? [["ended", "Ended", 56]] : []), ["fresh", size.narrow ? "Fresh" : "Fresh total", size.narrow ? 48 : 62],
      ["per", "Per task", size.narrow ? 52 : 62], ["ratio", view.header, size.narrow ? 74 : 84]];
  }

  table(state, view, size, c) {
    const columns = this.columns(state, view, size);
    const gap = size.narrow ? 4 : 8;
    // the bar takes what the fixed columns leave: its fill is in pixels
    const fixed = columns.reduce((a, [, , wide]) => a + (wide ?? 0), 0) + columns.length * gap + 124 + 14 + 2 * size.pad + 2;
    const track = Math.max(24, this.width - fixed);
    const cell = (key, width, child) => (key === "bar" ? div().flex_1().min_w(0).flex() : h_flex().w(width).flex_none().justify_end()).child(child);
    const name = () => (size.narrow ? h_flex().flex_1().min_w(0) : h_flex().w(116).flex_none()).gap(8).items_center();
    const segment = (mode, label) => h_flex().id(`insights-mode-${mode}`).h(28).px(14).items_center().rounded(RADIUS.control).cursor_pointer()
      .when(state.mode === mode, (el) => el.bg(c.selected).font_medium()).text_color(state.mode === mode ? c.foreground : c.muted)
      .on_click((_e, cx) => { state.mode = mode; cx.notify(); }).child(label);
    return v_flex().id("insights-projects").w_full().flex_none().pt(14)
      .child(h_flex().items_center().pb(8)
        .child(div().flex_1().text_size(TEXT.title).font_semibold().child("Projects"))
        .child(h_flex().flex_none().p(2).gap(2).rounded(8).bg(c.surface).child(segment("activity", "Activity")).child(segment("tokens", "Tokens"))))
      .child(h_flex().w_full().gap(gap).text_size(TEXT.label).text_color(c.muted).pb(4)
        .child(name().child("Project"))
        .children(columns.map(([key, label, width]) => key === "bar" ? div().flex_1().min_w(0).child(label) : cell(key, width, label)))
        .child(div().w(12).flex_none()))
      .children(view.rows.map((r, i) => this.press(h_flex(), `insights-row-${r.key}`, (cx) => this.go(cx, "project", { from: `insights-row-${r.key}`, source: "Projects", project: r.key }))
        .focus((s) => s.bg(c.selected)).w_full().h(size.compact ? 40 : 42).gap(gap).items_center()
        .when(i < view.rows.length - 1, (el) => el.border_b(1).border_color(c.border))
        .accessibility_label(state.mode === "tokens"
          ? `${r.name}: ${r.fresh} fresh tokens, ${r.per} per task, ${r.ratioText} of the average, ${r.ended} ended`
          : `${r.name}: ${r.ended} ended, ${r.done} done, ${r.share} of tasks`)
        .child(name().child(this.swatch(r, c)).child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().child(r.name)))
        .children(columns.map(([key, , width]) => {
          if (key === "bar") return cell(key, width, div().w(track).h(6).rounded(3).bg(c.surface)
            .child(div().w(Math.round(track * (r.part ?? 0))).h(6).rounded(3).bg(colourHex(r.slug ?? r.name, c.dark, this.projectsText) ?? c.muted)));
          if (key === "ratio") return cell(key, width, div().when(r.hot, (el) => el.text_color(c.warn).font_semibold()).when(!r.hot, (el) => el.text_color(c.muted)).child(r.ratioText));
          const strong = key === "per" || (key === "ended" && state.mode === "activity");
          return cell(key, width, div().when(strong, (el) => el.font_semibold()).when(key === "share", (el) => el.text_color(c.muted)).child(String(r[key])));
        }))
        .child(this.chevron(c, true))))
      .when(view.hidden > 0 || (state.expanded && view.total > 4), (el) => el.child(div().id("insights-rest").h(30).flex().items_center()
        .cursor_pointer().text_size(TEXT.label).text_color(c.accent)
        .on_click((_e, cx) => { state.expanded = !state.expanded; cx.notify(); })
        .child(view.hidden > 0 ? `+${view.hidden} hidden` : "Show fewer")));
  }

  note(state, note, c) {
    const open = note.link === "Token breakdown" ? ["project", note.project] : note.link === "View tasks" ? ["missed", state.project]
      : note.link === "Coverage" ? ["coverage", ""] : note.link === "Metrics" ? ["metrics", state.project] : null;
    const live = Boolean(note.to) || Boolean(open);
    return v_flex().id("insights-note").w_full().flex_none().mt(10).px(12).py(10).gap(3).rounded(8).bg(c.surface)
      .child(div().text_size(13).font_medium().child(note.title))
      .child(h_flex().w_full().gap(8).items_center().text_size(TEXT.label)
        .child(div().flex_1().min_w(0).text_color(c.muted).child(note.sub))
        .child((live ? this.press(div(), "insights-note-link", (cx) => {
          if (open) this.go(cx, open[0], { from: "insights-note-link", source: "Projects", project: open[1] });
          else state.mode = note.to;
        }).focus((s) => s.bg(c.selected)) : div().id("insights-note-link").opacity(FAINT))
          .flex_none().text_color(c.accent).child(`${note.link} ›`)));
  }

  questions(state, view, size, c) {
    return v_flex().id("insights-questions").w_full().flex_none().pt(14)
      .child(h_flex().pb(4).items_center()
        .child(div().flex_1().text_size(TEXT.title).font_semibold().child("More questions"))
        .child(this.press(div(), "insights-all-stats", (cx) => this.go(cx, "stats", { from: "insights-all-stats", source: "What to check", project: state.project }))
          .flex_none().px(2).rounded(RADIUS.control).focus((s) => s.bg(c.selected)).text_size(TEXT.label).text_color(c.accent).child("All stats ›")))
      .children(view.more.map((q, i) => this.press(h_flex(), `insights-more-${q.id}`, (cx) => this.go(cx, q.id === "night" ? "waits" : "missed", { from: `insights-more-${q.id}`, source: "What to check", project: state.project }))
        .focus((s) => s.bg(c.selected)).w_full().h(34).gap(8).items_center()
        .when(i < view.more.length - 1, (el) => el.border_b(1).border_color(c.border))
        .child(div().flex_1().min_w(0).truncate().child(q.title))
        .child(div().flex_none().text_size(TEXT.label).text_color(c.muted).child(q.value))
        .child(this.chevron(c, true))));
  }

  footer(got, size, c) {
    const mac = isMac();
    const said = got ? sources(got.data, { age: Date.now() - got.at, narrow: size.narrow, mac }) : null;
    const old = got && this.errors[got.data.days];
    return h_flex().id("insights-footer").w_full().flex_none().h(34).px(size.pad).gap(8).items_center().border_t(1).border_color(c.border)
      .text_size(TEXT.label).text_color(c.muted)
      .child(div().size(8).flex_none().rounded(4).bg(said && said.whole && !old ? c.good : said ? c.warn : c.dim))
      .child(div().flex_1().min_w(0).truncate().child(said ? (old ? `${said.text} · couldn't refresh` : said.text) : ""));
  }
}

guardStart(Insights);
