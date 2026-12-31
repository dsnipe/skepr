// Settings > Dictation (docs/dictation.md): which one writes dictation down, and for this computer the languages
// spoken, what is downloaded, Download and Remove, and the person's own words. Kept in settings.json "everywhere"
// (core/dictation.js), so linked machines get it with the rest. Read and fetched through dictation-window.js.

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { TEXT, RADIUS, H, button, link, segmented } from "./ui.js";
import { go } from "./repeat.js";
import { on as addonOn } from "./addons.js";
import { status, remove, startDownload, progress, hasElevenKey, platform } from "./dictation-window.js";
import { ENGINES, dictationOf, withDictation, localHere, engineFor, languageRows, languageName, megabytes, cleanWord,
  downloadFailed, PRIVATE, NOT_HERE, UNAVAILABLE, KEPT_WITH, PICK_LANGUAGES, WORDS_MOST } from "./core/dictation.js";

export const POLL = 700;

export function dictationInit(view, cx) {
  const d = { box: InputState.new({ placeholder: "A word or a name" }), key: false, status: null, asked: null, all: false,
    busy: null, err: "", failed: "" };
  d.box.on("submit", (_e, cx) => addWord(view, cx));
  d.box.on("change", (_e, cx) => cx.notify());
  view.dic = d;
  go(cx, async (cx) => { d.key = await hasElevenKey(); cx.notify(); });
}

const settingsOf = (view) => dictationOf(view.cfg);
const change = (view, patch, cx) => view.change((cfg) => { cfg.everywhere = withDictation(cfg, patch).everywhere; cfg.version = 1; }, cx);

/** From the window's once-a-second look: asks what is there when the languages changed; true when to draw again. */
export function dictationDue(view) {
  const d = view.dic, s = settingsOf(view);
  if (!localHere(platform()) || d.busy) return false;
  const langs = s.langs.join(",");
  if (d.asked !== langs && !d.reading) {
    if (d.asked !== null) d.failed = "";
    d.asked = langs;
    d.reading = read(view, s.langs).finally(() => { d.reading = null; d.fresh = true; });
  }
  const fresh = d.fresh;
  d.fresh = false;
  return Boolean(fresh);
}

async function read(view, langs) {
  const d = view.dic;
  // none picked yet: one language tells whether anything can be downloaded at all
  try { d.status = await status(langs.length ? langs : ["en"]); d.err = ""; } catch (e) { d.status = null; d.err = String(e?.message ?? e); }
}

function download(view, cx) {
  const d = view.dic, langs = settingsOf(view).langs, folder = d.status?.folder;
  if (!langs.length || !folder || d.busy) return;
  d.busy = { pc: 0 };
  d.failed = "";
  change(view, { engine: "local" }, cx); // the yes is to this computer: a key added later changes nothing
  cx.spawn(async (cx) => {
    try {
      const since = Date.now();
      await startDownload(langs);
      for (;;) {
        await cx.sleep(POLL);
        const p = await progress(folder, since);
        if (p.state === "failed") throw new Error(downloadFailed(p.why.replace(/\.$/, "")));
        if (p.state === "done") break;
        d.busy.pc = p.pc;
        cx.notify();
      }
    } catch (e) { d.failed = String(e?.message ?? e); } // kept apart: read() below clears what reading said
    d.busy = null;
    await read(view, langs);
    cx.notify();
  });
}

function removeFiles(view, cx) {
  const d = view.dic;
  cx.spawn(async (cx) => {
    d.busy = { removing: true };
    d.failed = "";
    cx.notify();
    try { await remove(); } catch (e) { d.failed = String(e?.message ?? e); }
    d.busy = null;
    await read(view, settingsOf(view).langs);
    cx.notify();
  });
}

function addWord(view, cx) {
  const d = view.dic, word = cleanWord(d.box.value()), words = settingsOf(view).words;
  if (!word || words.length >= WORDS_MOST) return;
  d.box.set_value("");
  if (!words.some((w) => w.toLowerCase() === word.toLowerCase())) change(view, { words: [...words, word] }, cx);
}

export function dictationSection(view, t) {
  const d = view.dic, s = settingsOf(view), mac = localHere(platform());
  const engine = engineFor({ engine: s.engine, hasKey: d.key, platform: platform() });
  const small = (words) => div().text_size(TEXT.label).line_height("17px").text_color(t.dim).child(words);
  const el = v_flex().child(view.title(t, "Dictation"));
  if (!addonOn("voice")) el.child(small("Dictation is switched off: turn it on in General."));
  el.child(view.row(t, "Written down by", !mac ? NOT_HERE : engine === "local"
    ? `${PRIVATE} In the window on this Mac only; the web app and a phone use ElevenLabs.`
    : "Needs your ElevenLabs key (Settings > Secrets). Your recordings go to ElevenLabs.",
    segmented("dic-engine", ENGINES, engine, (v, _e, cx) => change(view, { engine: v }, cx), { disabled: !mac })));
  if (engine !== "local") return el;

  const box = (on) => div().size(14).flex_none().rounded(4).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
    .flex().items_center().justify_center().text_size(10).text_color(t.accent_foreground).child(on ? "✓" : "");
  const rows = h_flex().flex_wrap().gap(2).children(languageRows(s.langs, d.all).map(([code, name]) => {
    const on = s.langs.includes(code);
    return h_flex().id(`dic-lang-${code}`).w(170).h(26).gap(7).items_center().rounded(6).px(4).cursor_pointer().hover((x) => x.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); change(view, { langs: on ? s.langs.filter((c) => c !== code) : [...s.langs, code] }, cx); cx.notify(); })
      .child(box(on)).child(div().min_w(0).truncate().text_size(TEXT.label).text_color(t.foreground).child(name));
  }));
  el.child(view.row(t, "Languages you speak", s.langs.length ? "" : `${PICK_LANGUAGES} None is guessed.`,
    link("dic-all", d.all ? "Fewer" : "All languages", () => { d.all = !d.all; }), null, rows));

  const st = d.status, have = st?.on_disk ?? 0, need = s.langs.length && st?.kind === "download" ? st.download : 0;
  const about = d.busy?.removing ? "Removing…" : d.busy ? `Downloading… ${d.busy.pc}%`
    : d.failed || d.err ? d.failed || d.err
    : st?.kind === "unavailable" ? UNAVAILABLE
    : !s.langs.length ? (have ? `Downloaded: ${megabytes(have)}.` : "Pick your languages to see the download's size.")
    : st?.kind === "ready" ? `Ready. Downloaded: ${megabytes(have)}.`
    : need ? `${have ? `Downloaded: ${megabytes(have)}. ` : ""}To download: ${megabytes(need)}.` : "Checking…";
  el.child(view.row(t, "Files", about, h_flex().gap(8).items_center()
    .when(Boolean(need) && !d.busy, (x) => x.child(button("dic-download", "Download", { kind: "primary", onClick: (_e, cx) => download(view, cx) })))
    .when(have > 0 && !d.busy, (x) => x.child(button("dic-remove", "Remove", { onClick: (_e, cx) => removeFiles(view, cx) }))),
    null, d.busy && !d.busy.removing ? div().w_full().h(4).rounded(2).bg(t.hover).child(div().h(4).rounded(2).bg(t.foreground).w(`${Math.max(2, d.busy.pc)}%`)) : null));

  const chips = h_flex().flex_wrap().gap(6).children(s.words.map((w, i) => h_flex().id(`dic-word-${i}`).h(26).pl(9).pr(5).gap(6).items_center().rounded(13).border_1().border_color(t.input)
    .child(div().text_size(TEXT.label).text_color(t.foreground).child(w))
    .child(div().id(`dic-word-x-${i}`).size(16).flex().items_center().justify_center().rounded(8).cursor_pointer().text_color(t.dim).hover((x) => x.bg(t.hover))
      .accessibility_label(`Remove ${w}`).on_click((_e, cx) => { cx.stop_propagation(); change(view, { words: s.words.filter((x) => x !== w) }, cx); cx.notify(); })
      .child("×"))));
  const input = h_flex().gap(8).items_center()
    .child(div().h(H.sm).w(220).px(9).flex().items_center().rounded(RADIUS.control).border_1().border_color(t.input).bg(t.background)
      .child(Input.new(d.box).w_full().text_size(TEXT.label).text_color(t.foreground)))
    .child(button("dic-add", "Add", { disabled: !cleanWord(d.box.value()) || s.words.length >= WORDS_MOST, onClick: (_e, cx) => addWord(view, cx) }));
  el.child(view.row(t, "Your words",
    `Names and terms you say. Your space, project and task names and a list of developer words are used too. ${KEPT_WITH}`,
    null, null, v_flex().gap(8).when(s.words.length > 0, (x) => x.child(chips)).child(input)));
  return el;
}
