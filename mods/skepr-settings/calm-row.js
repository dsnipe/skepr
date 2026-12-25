// Calm look is a switch of Herdr's own page (Settings › Look), an option of the shown layout (lib/look.js). A layout without
// it (one the person changed, which an update couldn't put it in) shows a row at the top of Window: why it is missing and
// what to run to get it. The words are `skepr calm-look`'s (bin/skepr calm_words), the same as doctor's; it is asked once
// each time Settings opens, and only when the switch is missing.
import { div } from "gpui-kit";
import { appHome, exec, settings, shared } from "herdr";
import { hasCalm } from "./look.js";
import { TEXT, RADIUS } from "./ui.js";

export const CALM_TITLE = "Calm look isn't in your layout";
const OTHER = { say: "The switch for Calm look is part of Skepr's own layouts, and Herdr shows another one now.",
  how: "in Herdr, Ctrl+Shift+L picks skepr or skepr-projects", command: null };
const FAILED = { say: "Your layout has no switch for Calm look, and Skepr couldn't say why.", how: "to see it, run", command: "skepr doctor" };

// { say, how, command } for the shown layout, or null: it has the switch, or this Herdr has none for any layout.
export async function calmMissing() {
  if (hasCalm() !== false) return null;
  const r = await exec(`${appHome()}/bin/skepr`, ["calm-look", "status", "--json"]).catch(() => null);
  let all = null;
  try { all = r?.code === 0 ? JSON.parse(r.stdout) : null; } catch { /* said below */ }
  if (!all) return FAILED;
  const one = all[shared("layout")];
  return !one ? OTHER : one.say ? one : FAILED;
}

// `view`: the settings window; view.calm: what calmMissing said (null until then).
export function calmRow(view, t) {
  const w = view.calm;
  if (!w || hasCalm() !== false) return null;   // put in while Settings is open: gone at once
  const how = `${w.how[0].toUpperCase()}${w.how.slice(1)}${w.command ? ":" : "."}`;
  const words = div().id("calm-why").text_size(TEXT.label).line_height("17px").text_color(t.muted).child(`${w.say} ${how}`);
  return view.row(t, CALM_TITLE, words, null, null, w.command
    ? div().id("calm-command").px(10).py(6).rounded(RADIUS.control).bg(t.hover).font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(TEXT.label).text_color(t.foreground).child(w.command)
    : null);
}
