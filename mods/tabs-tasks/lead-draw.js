// The project's lead in the tab bar (SF-223): a small pinned tab, the lead's sign in the project's colour, no word and no close mark.
// Its state is in the sign's own shape, so it is told without colour: a thin ring round it while the lead works, a red "?" when it
// asks, a red "!" for an error, a small green dot when something is ready.
import { div, svg } from "gpui-kit";
import { keys, readTextFile, run, settings, shared, theme, window } from "herdr";
import { terminals } from "./live.js";
import { ASKS, REASONS, items, reasonOf, reqReason } from "./inbox.js";
import { sessionWord, toneHex } from "./core/session-state.js";
import { leadSign } from "./lead-sign.js";

// The key that opens it, as the person reads it; "" when it has none.
function keyWord() {
  const k = keys().find((b) => b.action === "tabs-tasks.lead");
  return k?.keys === "alt-0" ? (window()?.platform === "macos" ? "⌥0" : "Alt+0") : "";
}

// A question's own words, from the request its card holds: read once, by the request's id.
const asked = new Map();
let askedAt = 0; // a read a closed view began never ends: made again after a minute
function question(id, cx) {
  if (asked.has(id) && (asked.get(id) !== null || Math.abs(Date.now() - askedAt) <= 60000)) return asked.get(id);
  asked.clear(); // one lead is on screen at a time
  asked.set(id, null);
  askedAt = Date.now();
  cx.spawn(async (cx) => {
    const req = JSON.parse(await readTextFile(`${ASKS()}/req/${id}.json`).catch(() => null) ?? "null");
    if (req && asked.has(id)) { asked.set(id, reqReason(req)); cx.notify(); }
  });
  return null;
}

// What the lead says: { say (sessionWord), why } (why: the question's own words, when they are known).
export function leadSays(address, cx) {
  const k = terminals().find((x) => x.address === address);
  const say = k ? sessionWord(null, k, { seen: shared("chat.seen"), asks: shared("inbox.asks") }) : null;
  const item = say?.tone === "red" ? items().find((x) => x.terminal === address) : null;
  const why = item ? (item.kind === "ask" ? question(item.id, cx) : null) ?? reasonOf(item) : null;
  return { say, why: why === REASONS.question ? null : why };
}

// lead: leadTabOf(); tab: its TabInfo. menu(id): its right-click menu; press(): the pointer let go over it.
export function leadTab({ id, lead }, tab, { height, menu, press }, cx) {
  const t = theme(), dark = settings()?.dark !== false, open = Boolean(tab?.active);
  const { say, why } = leadSays(lead?.address, cx);
  const colour = (dark ? lead?.dark : lead?.light) ?? t.muted, under = open ? t.background : t.chrome;
  const works = say?.tone === "quiet";
  const badge = (sign) => div().id("lead-badge").absolute().right(-1).bottom(-1).size(11).rounded_full().bg(toneHex("red", dark)).border_1().border_color(under)
    .flex().items_center().justify_center().text_size(8).font_bold().text_color(dark ? "#1a1a1c" : "#ffffff").child(sign);
  const title = lead ? `Lead · ${lead.title}` : "Lead";
  return div().id("tab-lead").h(height).w(40).flex_none().flex().items_center().justify_center().rounded_t(10).cursor_pointer()
    // it stands at the sheet's edge, as the tabs do
    .self_end()
    .when(open, (el) => el.bg(t.background)).when(!open, (el) => el.hover((s) => s.bg(t.hover)))
    .accessibility_label([title, say?.word].filter(Boolean).join(", "))
    .tooltip([title, say ? [say.word, why].filter(Boolean).join(": ") : null, keyWord()].filter(Boolean).join("\n"))
    .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); press(); })
    .on_mouse_up("left", () => press())
    .on_click((_e, cx) => { cx.stop_propagation(); run("tab.select", { id }); })
    .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); menu(id); })
    .child(div().relative().size(22).flex_none().flex().items_center().justify_center()
      .when(works, (el) => el.child(svg("mods/workspace-chrome-skepr/lead-ring.svg").absolute().top(0).left(0).size(22).text_color(t.muted).spin(900)))
      .child(leadSign(works ? 14 : 16).text_color(colour))
      .when(say?.tone === "red", (el) => el.child(badge(say.kind === "error" ? "!" : "?")))
      .when(say?.tone === "green", (el) => el.child(div().id("lead-ready").absolute().right(1).bottom(1).size(7).rounded_full().bg(toneHex("green", dark)).border_1().border_color(under))));
}
