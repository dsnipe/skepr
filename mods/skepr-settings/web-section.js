// Phone & web: Skepr in a browser on phone, tablet and desktop, private to the tailnet. Its switch (the Web add-on) with what
// it does now, its link with Copy and a QR code to open it on a phone, as the service last wrote them
// (~/.local/state/skepr/service/web.json: the service shares /skepr with tailscale serve and draws the QR picture under data/).
// Served from (core/host.js): the machine that serves it, picked from this computer and every linked one (its line says
// its system, and Offline when it is), then confirmed under the list; the service moves it (skepr web serve-from)
// and says how it goes in web.json. The web app's twin: its Settings › Phone & web and screens/ServeFrom.tsx.
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { home, appHome, readTextFile } from "herdr";
import { button, menuRow, red, segmented, TEXT, RADIUS, H } from "./ui.js";
import { on } from "./addons.js";
import { addonRow } from "./layout.js";
import { localService, localToken } from "./local.js";
import { dirsReady } from "./dirs.js";
// The page's words and its state line: core/settings.js and core/host.js, shared with the web app.
import { WEB, SECTIONS, REMOTE, webState } from "./core/settings.js";
import { SERVE } from "./core/host.js";

let web = null, readAt = 0, loaded = false;
// counts the answers that changed what the page shows, and the count it was last drawn with
let answers = 0, drawn = 0;
// image() takes a path inside the app's folder: the service writes the QR picture's whole path
const inApp = (p) => (p.startsWith(`${appHome()}/`) ? p.slice(appHome().length + 1) : p);
// the list open, the line picked (waiting for Move it), and what the service said to it
let open = false, picked = null, said = "";
// the link was copied a moment ago: its button says so
let qrOpen = false;
let copiedAt = 0; // (a closed window's timer never clears anything: the time says it)

// What the service says now, read again at most every 5 s while the page shows (every second while it moves).
function current(view) {
  if (Date.now() - readAt > (web?.serve?.moving ? 1000 : 5000)) {
    readAt = Date.now();
    dirsReady().then((d) => readTextFile(`${d.service}/web.json`)).then((s) => JSON.parse(s ?? "null")).catch(() => null)
      .then((now) => { if (!loaded || JSON.stringify(now) !== JSON.stringify(web)) answers++; web = now; loaded = true; });
  }
  return web;
}

// Asked every second while the page shows (main.js): reads again when it is time, and says whether the page has
// something new to draw. Nothing else redraws the window for an answer that came after its last draw.
export function webDue() {
  current();
  return answers !== drawn;
}

// Asks this machine's service to move it (the same as the web app's Settings › Phone & web).
const move = (label) => ask({ type: "setting", key: "web.serve", value: label }, "It could not be moved.");

async function ask(action, failed) {
  const token = await localToken();
  if (!token) return "Skepr's service isn't running here.";
  // its port, and that Skepr's own service answers there (not another app), before the token goes out
  const svc = await localService().catch(() => null);
  if (!svc) return "Skepr's service isn't answering here.";
  try {
    const r = await fetch(`${svc.base}/api/action`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(action) });
    const j = await r.json().catch(() => null);
    return j?.ok === false ? j.error ?? failed : "";
  } catch {
    return "Skepr's service isn't answering here.";
  }
}

function servePicker(view, t, sv) {
  const now = sv.rows.find((r) => r.serves) ?? sv.rows[0];
  const busy = Boolean(sv.moving);
  const control = h_flex().id("web-serve").h(H.sm).pl(8).pr(6).gap(6).items_center().rounded(RADIUS.control).border_1().border_color(t.input)
    .when(busy, (el) => el.opacity(0.5))
    .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { open = !open; picked = null; said = ""; cx.notify(); }))
    .child(div().max_w(220).truncate().text_size(TEXT.label).text_color(t.foreground).child(now.label))
    .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim));
  const list = v_flex().p(4).rounded(RADIUS.card).border_1().border_color(t.border).bg(t.background)
    .children(sv.rows.map((r, i) => menuRow(`web-serve-${i}`, r.label, { check: r.serves, disabled: busy || r.state !== "connected",
      onClick: r.serves ? () => { open = false; } : () => { picked = r; said = ""; } })));
  const ask = picked && v_flex().gap(10).p(12).rounded(RADIUS.card).bg(t.hover)
    .child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).child(SERVE.confirm(picked.name, picked.here)))
    .child(div().text_size(TEXT.label).line_height("17px").text_color(t.muted).child(SERVE.detail(picked.name, picked.here)))
    .when(Boolean(said), (el) => el.child(div().text_size(TEXT.label).text_color(red()).child(said)))
    .child(h_flex().gap(8).justify_end()
      .child(button("web-serve-cancel", "Cancel", { kind: "plain", onClick: () => { picked = null; said = ""; } }))
      .child(button("web-serve-go", SERVE.verb, { kind: "primary", onClick: (_e, cx) => {
        const label = picked.label;
        cx.spawn(async (cx) => {
          said = await move(label);
          if (!said) { picked = null; open = false; readAt = 0; }
          cx.notify();
        });
      } })));
  const below = (open || sv.error) && v_flex().gap(8)
    .when(Boolean(sv.error), (el) => el.child(div().text_size(TEXT.label).text_color(red()).child(SERVE.failed(sv.error))))
    .when(open, (el) => el.child(list))
    .when(Boolean(ask), (el) => el.child(ask));
  return view.row(t, SERVE.title, SERVE.about, control, null, below || null);
}

// Remote access: the web app's twin (screens/RemoteAccess.tsx). Cloudflare's four values are given with the command;
// once they're kept, the confirm's button is the person's word that Access is on.
let wanted = null, refused = "";
function remoteRow(view, t, r) {
  const pick = (mode, _e, cx) => {
    wanted = mode === r.mode || (mode === "cloudflare" && !r.host) ? null : mode;
    refused = mode === "cloudflare" && !r.host ? REMOTE.command : "";
    cx.notify();
  };
  const stops = wanted ? REMOTE.stops(r.mode, wanted, r.host) : "";
  const text = (words, color) => div().text_size(TEXT.label).line_height("17px").text_color(color).child(words);
  const below = (wanted || refused) && v_flex().gap(10).p(12).rounded(RADIUS.card).bg(t.hover)
    .when(Boolean(wanted), (el) => el.child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).child(REMOTE.ask(wanted))))
    .when(Boolean(stops), (el) => el.child(text(stops, t.muted)))
    .when(wanted === "cloudflare", (el) => el.child(text(REMOTE.warning, red())))
    .when(Boolean(refused), (el) => el.child(text(refused, wanted ? red() : t.muted)))
    .when(Boolean(wanted), (el) => el.child(h_flex().gap(8).justify_end()
      .child(button("web-remote-cancel", "Cancel", { kind: "plain", onClick: (_e, cx) => { wanted = null; refused = ""; cx.notify(); } }))
      .child(button("web-remote-go", wanted === "cloudflare" ? `${REMOTE.confirm}: ${REMOTE.verb}` : REMOTE.verb, { kind: "primary", onClick: (_e, cx) => {
        const mode = wanted;
        cx.spawn(async (cx) => {
          refused = await ask({ type: "remote-access", mode, ...(mode === "cloudflare" ? { host: r.host, team: r.team, aud: r.aud, email: r.email, confirm: REMOTE.confirm } : {}) }, "It could not be changed.");
          if (!refused) { wanted = null; readAt = 0; }
          cx.notify();
        });
      } }))));
  return view.row(t, REMOTE.title, REMOTE.about, segmented("web-remote", REMOTE.modes, r.mode, pick), null, below || null);
}

export function webSection(view, t) {
  const w = current(view);
  drawn = answers;
  const off = !on("web");
  const state = webState(off, loaded, w);
  const shown = !off && w?.link && !w?.why;
  // the add-on's switch, its line the web app's state now
  return v_flex()
    .child(view.title(t, SECTIONS.find((s) => s.id === "web").title))
    .child(addonRow(view, t, "web", { title: WEB.title, about: state }) ?? view.row(t, WEB.title, state, null))
    .when(Boolean(shown), (el) => el
      .child(view.row(t, WEB.link, w.link, h_flex().gap(6)
        .child(button("web-copy", Date.now() - copiedAt < 1500 ? WEB.copied : WEB.copy, { onClick: (_e, cx) => {
          cx.write_to_clipboard(w.link);
          copiedAt = Date.now();
          cx.timer.after(1500, (cx) => cx.notify());
          cx.notify();
        } }))
        .when(Boolean(w.qr), (x) => x.child(button("web-qr", WEB.qr, { onClick: () => { qrOpen = !qrOpen; } }))),
      null, qrOpen && w.qr ? v_flex().gap(8)
        .child(div().text_size(TEXT.label).text_color(t.muted).child(WEB.phone))
        .child(h_flex().child(image(inApp(w.qr)).size(168).rounded(8))) : null)))
    .when(Boolean(!off && w?.serve?.rows?.length), (el) => el.child(servePicker(view, t, w.serve)))
    .when(Boolean(!off && w?.remote && !w?.serve?.host), (el) => el.child(remoteRow(view, t, w.remote)));
}
