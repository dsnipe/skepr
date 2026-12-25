// A task's status mark: Skepr's task dots (src/ui.tsx Dot, src/styles.css .dot.*), every one
// in a 14px box so nothing moves when a status changes.
// Shared: the source is lib/dot.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/dot.js, never a mod's copy, then run bin/sync-shared.
//   working  the ring in amber, a pie inside filling with the % done (5% steps,
//            min 5%; half full while it reports none)
//   needs    a 10px red dot (halo: a faint ring around it, as Skepr's chat header)
//   ready    green, a white tick        done     the same in grey
//   merging  the green ring with a quarter gap, turning
//   queued   the grey ring with a clock's two hands      todo  the grey ring      off  dashed
//   scheduled  a small grey calendar (SHEP-38: starts by itself at a time)
// Calm look (SF-208): red and green wait for the person, amber works, grey rests. Working is a calmer amber (ui.js
// calmAmber), its pie or with no % done the kit's working mark; queued is three grey dots, no ring, so it is never taken
// for a pie that has barely begun; merging is Skepr's work, so its turning ring is amber too; blocked (queued behind another task) is the kit's blocked mark.
import { div, svg } from "gpui-kit";
import { theme } from "herdr";
import { terminals } from "./live.js";
import { red, green, amber, calmAmber } from "./ui.js";
import { calm } from "./look.js";

// Skepr's own red, green and amber, light and dark: one source for the app, in ui.js. The
// greys are the theme's.
const needColor = red;
const readyColor = green;

// The pie: the ring with a solid wedge inside, from twelve o'clock clockwise, radius 3.5 of 14
// (Skepr's inset 3.5px), one picture per 5% in mods/tasks/pie/. Pictures, not paint_path: its
// arcs drew only the wedge's outline at this size, which read as a clock's hands.
const pie = (pct) => `mods/tasks/pie/${Math.min(100, Math.max(5, Math.round(pct / 5) * 5))}.svg`;

const box = () => div().relative().size(14).flex_none();
const ring = (color, file = "circle") => svg(`mods/tasks/${file}.svg`).size(14).flex_none().text_color(color);

// s: needs, working, merging, ready, queued, blocked (Calm look only), scheduled, todo, done, off. pct: the % done (working).
export function taskDot(s, { pct = null, halo = false } = {}) {
  const t = theme(), quiet = calm();
  switch (s) {
    case "working": return svg(quiet && !Number.isFinite(pct) ? "mods/tasks/v5/working.svg" : pie(Number.isFinite(pct) ? pct : 50))
      .size(14).flex_none().text_color(quiet ? calmAmber() : amber());
    case "blocked": return svg("mods/tasks/v5/blocked.svg").size(14).flex_none().text_color(t.dim);
    case "needs": return box().items_center().justify_center().flex()
      .child(div().size(10).flex_none().rounded(5).bg(needColor()))
      .when(halo, (el) => el.child(div().absolute().top(-1).left(-1).size(16).rounded(8).border(1.5).border_color(needColor() + "4d")));
    case "ready":
    case "done": return box().rounded(7).bg(s === "ready" ? readyColor() : t.dim)
      .child(svg("mods/tasks/tick.svg").size(14).flex_none().text_color("#ffffff"));
    case "merging": return ring(quiet ? calmAmber() : readyColor(), "merging").spin(1400);
    case "queued": return ring(t.dim, quiet ? "waiting" : "queued");
    case "scheduled": return ring(t.dim, "scheduled");
    case "off": return ring(t.dim, "off");
  }
  return ring(t.dim);
}

// The % done an agent reports itself (OSC 7501 progress: its terminal's `report`), the first of
// these terminals that does, else null; with its message.
export function ownProgress(addresses) {
  for (const a of addresses) {
    const r = terminals().find((k) => k.address === a)?.report;
    if (typeof r?.progress === "number" && r.progress >= 0) return { pct: r.progress, msg: r.msg || null };
  }
  return null;
}

// Minutes left show once the agent gave them (core/tasks.js, shared with the web app).
export { estimated } from "./core/tasks.js";
