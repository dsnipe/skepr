// Report problems with Skepr (herdr-task's feedback.py, SHEP-78): when Skepr itself misbehaves, an agent offers once to
// file it as a GitHub issue, filed only on the person's yes. Every space's switch is on General, a space's own on its Agents.

import { toggleSwitch } from "./ui.js";
import { skeprFor } from "./coordinator.js";
// The row's words: core/settings.js, shared with the web app.
import { FEEDBACK } from "./core/settings.js";

export function feedbackRow(view, t) {
  const on = skeprFor(view.cfg, view.scope).agents.feedback !== false;
  return view.row(t, FEEDBACK.title, FEEDBACK.about,
    toggleSwitch("feedback", on, (next, _e, cx) => view.set("agents", "feedback", next, cx)), view.scoped("agents", "feedback"));
}
