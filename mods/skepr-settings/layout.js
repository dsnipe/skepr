// The switches of General and Agents, a row each (core/settings.js PAGES says where each stands):
// - Name tabs by topic: shared "tabbar.topics" (mods/tabs-tasks).
// - Assistant in new spaces: shared "coordinator.auto" (coordinator.js watchNewSpaces, mods/newspace).
// - Strip of projects: shared "projects.strip", over the left panel's own file (mods/projects-sidebar/strip.js).
// - An add-on's (lib/addons.json, lib/addons.js), wherever it stands: off is shared "addons.off" (the mods follow at once) and
//   Everywhere's "off" in ~/.config/skepr/settings.json (herdr-task, here and on other machines). One that others need, or that
//   needs one that's off, can't flip until they do: its line says which. An experiment (docs/experiments.md) has a row only
//   while it is on.
// - Usage log: its switch, and Delete… in the same row: the log here and on every linked machine
//   (core/usage.js DELETE, over herdr-core's link as every other cross-machine read), asked once more under the row.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, setShared, exec, machines, appHome, readTextFile } from "herdr";
import { toggleSwitch, button, TEXT, RADIUS } from "./ui.js";
import { DELETE } from "./core/usage.js";
import { on, blockers, flip, offered } from "./addons.js";
import { go } from "./repeat.js";
// The switches, their words and an add-on's line: core/settings.js, shared with the web app.
import { SWITCHES, STRIP, INSIGHTS, addonAbout } from "./core/settings.js";
export { SWITCHES };

// A switch kept in shared state: on unless set to false.
const flag = (key) => ({ on: shared(key) !== false, flip: (on) => setShared(key, !on) });

export function switchRow(view, t, id) {
  const s = SWITCHES.find((x) => x.id === id), st = flag(s.key);
  return view.row(t, s.title, s.about, toggleSwitch(`layout-${s.id}`, st.on, () => st.flip(st.on)));
}

// What the left panel's own file says of the strip, until the switch has been used (a missing or broken file: off).
let stripFile = null;
function readStrip(view, cx) {
  if (view._stripAsked) return;
  view._stripAsked = true;
  go(cx, async (cx) => {
    try {
      stripFile = JSON.parse((await readTextFile(`${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/sidebar.json`)) ?? "{}")?.project_scope === true;
    } catch { stripFile = false; }
    cx.notify();
  });
}
export function stripRow(view, t, cx) {
  readStrip(view, cx);
  const now = shared(STRIP.key), is = typeof now === "boolean" ? now : stripFile === true, can = on("projects");
  return view.row(t, STRIP.title, can ? STRIP.about : STRIP.off,
    toggleSwitch("projects-strip", is, (next) => setShared(STRIP.key, next), { disabled: !can }));
}

// `view`: the settings window, for its row and change; view.addons: lib/addons.json once read (null until then).
// An add-on's switch; null while it has none (not read yet, or an experiment that is off).
function addonSwitch(view, id) {
  const m = view.addons, a = offered(m).find((x) => x.id === id);
  if (!a) return null;
  const title = (x) => m.addons.find((y) => y.id === x)?.title ?? x;
  const now = on(a.id), stop = blockers(m, a.id, !now);
  return { a, on: now, about: addonAbout(a.about, now, stop.map(title), a.experiment ? a.id : null),
    control: toggleSwitch(`addon-${a.id}`, now, (next, _e, cx) => {
      const keep = flip(a.id, next);
      view.change((cfg) => keep(cfg.everywhere ??= {}), cx);
    }, { disabled: stop.length > 0 }) };
}
export function addonRow(view, t, id, words = {}) {
  const s = addonSwitch(view, id);
  return s && view.row(t, words.title ?? s.a.row ?? s.a.title, words.about ?? s.about, s.control, null, words.below ?? null);
}

// Delete: here, then each linked machine; its line then says how it went.
let deleted = null, deletingSince = 0;
// Under way: one a closed window began never ends, so past its programs' own limits it no longer counts.
const deleting = () => deleted === "…" && Math.abs(Date.now() - deletingSince) < 90000;
function deleteUsage(cx) {
  deleted = "…";
  deletingSince = Date.now();
  cx.spawn(async (cx) => {
    const run = (on) => exec("sh", ["-c", DELETE], on ? { on } : {}).then((r) => r?.code === 0).catch(() => false);
    await run(null);
    // the window's open view counts from now (lib/usage.js)
    setShared("usage.deletedAt", Date.now());
    const others = machines().map((m) => m.name).filter(Boolean);
    const missed = (await Promise.all(others.map(async (m) => ((await run(m)) ? null : m)))).filter(Boolean);
    deleted = missed.length ? INSIGHTS.missed(missed.join(", ")) : INSIGHTS.done;
    cx.notify();
  });
}

export function usageRow(view, t) {
  const s = addonSwitch(view, "usage");
  if (!s) return null;
  const small = (words) => div().text_size(TEXT.label).line_height("17px").text_color(t.muted).child(words);
  const ask = view.usageAsk && v_flex().gap(10).p(12).rounded(RADIUS.card).bg(t.hover)
    .child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).child(INSIGHTS.ask))
    .child(small(INSIGHTS.about))
    .child(h_flex().gap(8).justify_end()
      .child(button("insights-keep", INSIGHTS.keep, { kind: "plain", onClick: () => { view.usageAsk = false; } }))
      .child(button("insights-delete", INSIGHTS.verb, { kind: "primary", onClick: (_e, cx) => { view.usageAsk = false; deleteUsage(cx); } })));
  const about = deleted && deleted !== "…" ? deleted : s.about;
  return view.row(t, s.a.title, about, h_flex().gap(10).items_center()
    .child(button("insights-ask", INSIGHTS.button, { disabled: deleting(), onClick: () => { deleted = null; view.usageAsk = true; } }))
    .child(s.control), null, ask || null);
}
