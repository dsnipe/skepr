// Tasks > Extra CLI flags (#1222): a CLI's own launch flags for the task agents, one box per CLI, every space's or a space's
// own. herdr-task checks them as they are saved (`herdr-task flags`, flags.py: real flags only, none Skepr sets) and says how it
// keeps them, one word each; "none" is no extra flags, an empty box what every space has. The web app's twin: service/main.ts.

import { div } from "gpui-kit";
import { v_flex, InputState, Input } from "gpui-base";
import { appHome, exec } from "herdr";
import { TEXT } from "./ui.js";
import { errorText } from "./host-full.js";
import { FLAGS, flagWords } from "./core/settings.js";

const CLI = () => `${appHome()}/mods/tasks/bin/herdr-task`;
const wordsOf = (v) => (Array.isArray(v) ? (v.length ? flagWords(v) : FLAGS.none) : "");
const valueOf = (view, cli, scope = view.scope) => view.chain("tasks", `${cli}_flags`, scope).find((x) => x.value !== undefined && x.level !== "default")?.value;

// Made in the window's init (an input needs a live host call).
export function flagsInit(view) {
  return Object.fromEntries(FLAGS.rows.map(([cli]) => {
    const b = { box: InputState.new({ placeholder: "" }), shown: null, scope: null, err: "", focus: false, setting: false };
    b.box.on("change", (_e, cx) => { if (!b.setting) { b.err = ""; cx.notify(); } });
    b.box.on("focus", (_e, cx) => { b.focus = true; cx.notify(); });
    b.save = () => view.track(save(view, cli, b));
    const keep = (cx) => cx.spawn(async (cx) => { await b.save(); cx.notify(); });
    b.box.on("blur", (_e, cx) => { b.focus = false; keep(cx); });
    b.box.on("submit", (_e, cx) => keep(cx));
    return [cli, b];
  }));
}

// Into the scope it was typed for, which may not be the one shown once herdr-task has answered.
async function save(view, cli, b) {
  const want = b.box.value().trim(), scope = b.scope, field = `${cli}_flags`;
  if (b.shown === null || want === wordsOf(valueOf(view, cli, scope))) return;
  if (!want) return view.put("tasks", field, undefined, scope);
  if (want.toLowerCase() === FLAGS.none) return view.put("tasks", field, [], scope);
  const r = await exec(CLI(), ["flags", "--agent", cli, "--json", "--", want], { timeout: 8000 }).catch((e) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }));
  let out = null;
  try { out = JSON.parse(r.stdout); } catch {}
  const ok = r.code === 0 && Array.isArray(out?.flags);
  if (b.scope === scope) b.err = ok ? "" : errorText(out?.error ?? (r.stderr || "herdr-task failed").replace(/^herdr-task: /, "").trim());
  if (ok) await view.put("tasks", field, out.flags, scope);
}

// { claude: { words, row() }, codex: … }: each CLI's flags in words, and its row.
export function flagsRows(view, t) {
  return Object.fromEntries(FLAGS.rows.map(([cli, title]) => {
    const words = wordsOf(valueOf(view, cli));
    return [cli, { words, row: () => row(view, t, cli, title, words) }];
  }));
}

function row(view, t, cli, title, words) {
  const b = view.fl[cli], key = `${view.scope ?? ""}|${words}`;
  // the box shows what applies here; when that changes (a save, a Reset, another space), never while it is typed in
  if (b.shown !== key && !b.focus) {
    b.shown = key;
    b.scope = view.scope ?? null;
    b.err = "";
    b.setting = true;
    b.box.set_value(words);
    b.setting = false;
  }
  const box = div().relative().w(200)
    .child(Input.new(b.box).w_full().h(30).px(10).rounded(7).border_1().border_color(b.err ? t.blocked : b.focus ? t.accent : t.input)
      .bg(t.background).text_size(13).text_color(t.foreground))
    .when(!b.box.value(), (el) => el.child(div().absolute().top(6).left(11).right(11).truncate().text_size(13).text_color(t.dim).child(FLAGS.example[cli])));
  const control = v_flex().items_end().gap(5).child(box)
    .when(Boolean(b.err), (el) => el.child(div().w(200).text_size(TEXT.label).line_height("17px").text_color(t.blocked).child(b.err)));
  return view.row(t, title, FLAGS.about(title.replace(/ flags$/, "")), control, view.scoped("tasks", `${cli}_flags`));
}
