// The plan popup of a chat's pill (SF-203): this mod as a frameless popup with props { view: "plan", key, machine, cli,
// width, height, machineAt }, over the message box (mods/chat openPlanPopup). "Claude limits": each limit with its bar,
// what is used and when it refills, what follows from that, how old the numbers are, and the way to the machine's
// details. The words are core/machines.js planMeter(), as the web app's. It has the keyboard while open, so Esc closes it
// and never reaches the chat's agent.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared, setShared, closeOverlay, openOverlay } from "herdr";
import { planMeter, PLAN_OPEN, PLAN_CLOSED } from "./core/machines.js";

const PAD = 14;

export function openedPlan(view, cx) {
  view.handle = cx.focus_handle();
  setShared(PLAN_OPEN, { overlay: view.p.overlay, key: view.p.key });
  view.handle.focus();
  cx.timer.after(0, () => view.handle.focus());
}

// However it closed (Esc, a press beside it, its pill, the chat resized): the chat gives its box the keyboard back, and
// the click that closed it mustn't open it again.
export function closedPlan(view) {
  if (shared(PLAN_OPEN)?.overlay === view.p.overlay) setShared(PLAN_OPEN, null);
  setShared(PLAN_CLOSED, { key: view.p.key, at: Date.now() });
}

// The machine popup the left panel's bars open (mods/spaces-chat/machine-popup.js).
function openDetails(p) {
  closeOverlay(p.overlay);
  openOverlay({ mod: "spaces-chat", kind: "popup", width: 320, height: 480, at: p.machineAt, props: { view: "machine", machine: p.machine ?? null } });
}

function bar(t, l, width) {
  const px = (pct) => Math.round((width * Math.min(100, Math.max(0, pct))) / 100);
  return div().relative().w(width).h(10).flex_none()
    .child(div().absolute().left(0).top(3).w(width).h(4).rounded(2).bg(t.border))
    .when(l.used !== null && l.used > 0, (el) => el.child(div().absolute().left(0).top(3).w(Math.max(3, px(l.used))).h(4).rounded(2).bg(l.strong ? t.foreground : t.muted)))
    .when(l.mark !== null, (el) => el.child(div().absolute().left(px(l.mark) - 1).top(0).w(2).h(10).bg(t.foreground)));
}

function limit(t, l, width) {
  return v_flex().w_full().flex_none().gap(3)
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().text_size(12.5).font_semibold().text_color(t.foreground).child(l.short))
      .child(div().flex_none().text_size(l.used === null ? 11.5 : 12.5).text_color(l.used === null ? t.muted : t.foreground).child(l.says)))
    .child(bar(t, l, width))
    .when(Boolean(l.sub), (el) => el.child(div().w_full().text_size(11.5).text_color(t.muted).child(l.sub)))
    .when(Boolean(l.updated), (el) => el.child(div().w_full().text_size(11.5).text_color(t.muted).child(l.updated)));
}

export function drawPlan(view) {
  const t = theme();
  const p = view.p;
  const all = shared("machines.stats");
  const m = planMeter(all && typeof all === "object" ? all[p.machine ?? ""] : null, p.cli);
  const width = p.width - 2 - 2 * PAD;
  const close = () => closeOverlay(p.overlay);
  return v_flex().id("plan-pop-area").w(p.width).h(p.height).justify_end()
    .track_focus(view.handle)
    .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); close(); } })
    .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); close(); })
    .child(v_flex().id("plan-pop").w_full().flex_none().rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(v_flex().w_full().px(PAD).py(12).gap(10)
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(m?.popup.title ?? "Plan limits"))
        .children((m?.popup.limits ?? []).map((l) => limit(t, l, width)))
        .when(!m || Boolean(m.popup.note), (el) => el.child(div().w_full().text_size(12).text_color(t.foreground).child(m ? m.popup.note : "No numbers to show now."))))
      .child(h_flex().w_full().h(34).flex_none().px(PAD).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(m?.popup.updated ?? ""))
        .child(div().id("plan-pop-machine").flex_none().text_size(11.5).font_medium().text_color(t.foreground).cursor_pointer()
          .hover((s) => s.opacity(0.8))
          .on_click((_e, cx) => { cx.stop_propagation(); openDetails(p); })
          .child("Machine details ›"))));
}
