// The Tasks panel's small menus (mods/tasks), as popups at the pointer in the look of Herdr's
// own menu. props().menu:
//   "group"   the header's ⋯: group the list For you, by space or by status (shared "tasks.group",
//             kept; props().current, the panel's grouping now: core/tasks.js groupNow), New task (N, which the panel
//             does itself: shared "tasks.menureq"), Plan (P): the Plan window (mods/plan), and Insights
//             (mods/skepr-insights, the panel beside Tasks) while that experiment is on
//   "plan-scope"  the Plan window's scope button, under it: the projects, the current space's first and marked
//             (props().items, props().current), written to shared "plan.scope" (that window's pick)
//   "filter"  the filter row's More: the statuses that don't get a chip of their own;
//             props().items = [{ key, label, count }], props().current. A pick goes to the
//             panel as shared "tasks.filterreq" = { key, at }.
//   "scope"   the header's scope button (SF-39): All projects, then each project (its colour, running/slots, how many
//             wait; props().items = [{ key, label, colour, hint }], props().current), written to shared "tasks.scope"; then
//             Group by space or machine… and Search (F), which the panel does itself (shared "tasks.menureq" = { key, at })
//   "row"     a task row's right-click: Pin or Unpin (props().on) the task props().key, in shared
//             "tasks.pinned" (mods/tasks keeps the same list). A task not started yet (props().status
//             todo, queued or scheduled) also starts later (SHEP-38): herdr-task edit --in / --at on
//             props().machine, folder and ref; a scheduled one Start now and Unschedule. What herdr-task
//             refuses shows as a toast.
// ↑/↓ move, Enter picks, Esc closes.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, exec, appHome } from "herdr";
import { menuRow, heading, toast, TEXT } from "./ui.js";
import { taskMenu } from "./core/menus.js";
import { detach, settle } from "./core/pending.js";
import { openPlan } from "./plan-open.js";
import { openInsights } from "./insights-open.js";
import { on as addonOn } from "./addons.js";
import { guardStart } from "./host-full-view.js";

// Skepr's GROUP_WORDS (core/tasks.js GROUP_BY).
const GROUPS = [{ key: "you", label: "For you" }, { key: "space", label: "Space" }, { key: "status", label: "Status" }];

// The menu's sections, each a title (or none), its items, which is checked and what a pick does.
function sections() {
  const p = props() ?? {};
  if (p.menu === "row") return rowSections(p);
  if (p.menu === "scope") return [
    { title: null, items: p.items ?? [], current: p.current ?? "", pick: (key) => setShared("tasks.scope", key) },
    { title: null, checks: false, current: null, items: [{ key: "group", label: "Group by space or machine…" }, { key: "search", label: "Search", hint: "F" }],
      pick: (key) => setShared("tasks.menureq", { key, at: Date.now() }) },
  ];
  if (p.menu === "plan-scope") return [{ title: null, items: p.items ?? [], current: p.current ?? "", pick: (key) => setShared("plan.scope", key) }];
  if (p.menu === "filter") return [{ title: null, items: p.items ?? [], current: p.current,
    pick: (key) => setShared("tasks.filterreq", { key, at: Date.now() }) }];
  const current = GROUPS.some((g) => g.key === p.current) ? p.current : "you";
  return [{ title: "Group by", items: GROUPS, current, pick: (key) => setShared("tasks.group", key) },
    { title: null, checks: false, current: null, items: [{ key: "new", label: "New task", hint: "N" }, { key: "plan", label: "Plan", hint: "P" }, ...(addonOn("insights") ? [{ key: "insights", label: "Insights" }] : [])],
      pick: (key) => (key === "new" ? setShared("tasks.menureq", { key, at: Date.now() }) : key === "plan" ? openPlan() : openInsights()) }];
}

// A row's menu (core/menus.js taskMenu, the web's too): its sections between the lines, a heading
// over Start later's times. Other time… is the web's (a typed time): here the Assistant does that.
function rowSections(p) {
  const out = [];
  let cur = null;
  for (const it of taskMenu({ pinned: p.on, status: p.status ?? null, browser: Boolean(p.watch) })) {
    if (it.typed || it.web) continue;
    if (it.sep || it.heading || !cur) out.push(cur = { title: it.heading ? (p.status === "scheduled" && p.sub ? `${it.heading} · ${p.sub}` : it.heading) : null,
      checks: false, current: null, items: [], pick: (key) => rowPick(p, key) });
    if (it.sep || it.heading) continue;
    cur.items.push({ key: `${it.id}:${cur.items.length}`, label: it.label, at: it.at, in: it.in, id: it.id,
      icon: it.icon === "play" ? "mods/tasks/play.svg" : `mods/workspace-chrome/${it.icon}.svg` });
  }
  return out.filter((s) => s.items.length);
}

function rowPick(p, key) {
  const it = rowSections(p).flatMap((s) => s.items).find((x) => x.key === key);
  if (!it) return;
  if (it.id === "browser") return void setShared("tasks.menureq", { key: "browser", at: Date.now(), watch: p.watch, ref: p.ref, folder: p.folder });
  if (it.id === "pin" || it.id === "unpin") {
    const v = shared("tasks.pinned");
    const rest = (Array.isArray(v) ? v : []).filter((k) => k !== p.key);
    setShared("tasks.pinned", p.on ? rest : [...rest, p.key]);
    return;
  }
  const args = it.id === "start-now" ? ["start", p.ref, "--now"] : it.id === "unschedule" ? ["edit", p.ref, "--at", ""]
    : ["edit", p.ref, ...(it.in ? ["--in", it.in] : ["--at", it.at])];
  // herdr-task, here or (--on) on the folder's machine; the list shows the change on its next read.
  const cli = (a) => exec(`${appHome()}/mods/tasks/bin/herdr-task`, a);
  cli(detach([...(p.machine ? ["--on", p.machine] : []), ...args, "--json", "--folder", p.folder]))
    .then((r) => settle(cli, r))
    .then((r) => {
      let out = null;
      try { out = JSON.parse(r.stdout || "null"); } catch {}
      if (r.code !== 0 || !out || out.error) toast({ level: "error", title: `Couldn't schedule ${p.ref}`, body: out?.error || r.stderr?.trim() || "herdr-task refused it." });
    })
    .catch((e) => toast({ level: "error", title: `Couldn't schedule ${p.ref}`, body: String(e?.message ?? e) }));
}

// Every item in order, with its section: ↑/↓ run through all of them.
const flat = () => sections().flatMap((s) => s.items.map((x) => ({ ...x, s })));

export default class TasksMenu extends View {
  init(_props, cx) {
    const s0 = sections()[0];
    this.at = Math.max(0, flat().findIndex((x) => x.s.title === s0.title && x.key === s0.current));
    this.keyed = false; // the ↑/↓ highlight shows only once a key moved it: opening lights no row
    // The filter row draws More as open while this names an open More menu.
    if (props()?.menu === "filter") setShared("tasks.menuopen", props()?.overlay ?? true);
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  async close() {
    if (shared("tasks.menuopen") === props()?.overlay) setShared("tasks.menuopen", null);
  }

  choose(i) {
    const x = flat()[i];
    if (x) x.s.pick(x.key);
    closeOverlay(props()?.overlay);
  }

  render(cx) {
    const t = theme();
    const n = flat().length;
    let i = 0;
    const menu = v_flex().id("tasks-menu").track_focus(this.handle).w_full().min_h(0).p(4).bg(t.popover).text_size(TEXT.body)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % n;
        else if (e.key === "up") this.at = (this.at + n - 1) % n;
        else if (e.key === "enter") this.choose(this.at);
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        this.keyed = true;
        cx.notify();
      })
      .children(sections().map((s, si) => v_flex().flex_none().when(si > 0, (el) => el.mt(4).when(props()?.menu === "scope", (x) => x.border_t(1).border_color(t.border)))
        .when(Boolean(s.title), (el) => el.child(div().px(8).child(heading(s.title))))
        .children(s.items.map((x) => this.item(x, s, i++, t)))));
    // projects with goals can be taller than the popup
    return props()?.menu === "scope" ? menu.h_full().overflow_y_scrollbar() : menu;
  }

  // A 32 row (ui.js menuRow): its icon, the label, its count as the hint, a check on the current
  // pick (none in an action menu: checks false).
  item(x, s, i, t) {
    return menuRow(`tm-${x.key}`, x.label, { icon: x.icon ?? null, swatch: x.colour ?? null, hint: x.hint || (x.count > 0 ? String(x.count) : null),
      check: s.checks === false ? null : x.key === s.current,
      onClick: () => this.choose(i) })
      .when(Boolean(x.indent), (el) => el.pl(24))
      .when(this.keyed && i === this.at, (el) => el.bg(t.hover));
  }
}

guardStart(TasksMenu);
