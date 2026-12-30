// Settings › General › Updates (SF-305): the installed version, Update when a newer release is out, and the switch.
import { div } from "gpui-kit";
import { button, toggleSwitch, TEXT } from "./ui.js";
import { go } from "./repeat.js";
import { readRelease, releaseRun } from "./release-files.js";
import { newerOf, updateOf, OUT, UPDATE, SETTING, VERSION_TITLE } from "./core/release.js";

async function read(view) {
  const next = await readRelease();
  if (JSON.stringify(next) === JSON.stringify(view.rel)) return false;
  view.rel = next;
  return true;
}

export function releaseInit(view, cx) {
  view.rel = null;
  view.relError = null;
  go(cx, async (cx) => { if (await read(view)) cx.notify(); });
}

/** From the window's once-a-second look: reads again, and says true once what is shown changed (the next look). */
export function releaseDue(view) {
  const due = view.relChanged;
  view.relChanged = false;
  if (!view.reading) view.reading = read(view).then((changed) => { view.relChanged ||= changed; }, () => {}).finally(() => { view.reading = null; });
  return due;
}

export function releaseRows(view, t) {
  const r = view.rel;
  if (!r) return {};
  const newer = r.notify ? newerOf(r.release) : null, u = updateOf(r.update);
  const about = view.relError ?? (u?.state === "running" ? `Updating to ${u.version}…`
    : u?.state === "failed" && newer ? u.why : newer ? `${r.version}. ${OUT(newer.version)}.` : r.version);
  const update = newer && u?.state !== "running" && button("release-update", UPDATE, { onClick: (_e, cx) => {
    go(cx, async (cx) => { view.relError = await releaseRun("update"); await read(view); cx.notify(); });
  } });
  return {
    "updates.version": view.row(t, VERSION_TITLE, about, update || div().text_size(TEXT.label).text_color(t.muted).child(r.version)),
    "updates.notify": view.row(t, SETTING.title, SETTING.about, toggleSwitch("release-notify", r.notify, (next, _e, cx) => {
      view.rel = { ...r, notify: next };
      view.change((cfg) => {
        const layer = (cfg.everywhere ??= {});
        if (next) { delete layer.updates?.notify; if (layer.updates && !Object.keys(layer.updates).length) delete layer.updates; }
        else (layer.updates ??= {}).notify = false;
      }, cx);
    })),
  };
}
