// Calm look (Settings › Look): the one place that says whether it is on. Off by default.
// A Herdr switch changes the window's layout only as an option of that layout (root "options" in layouts/*.json, its "set"
// patches nodes by id: frames, gaps, lines, hidden rows; never a block's content, the theme or the nodes themselves), so
// the switch lives there: Herdr draws it in Settings › Look, keeps its value in its settings.json under the layout's
// name, and draws again every mod that read it when it flips. What a mod draws itself it changes by calm().
// A layout without the option (the person's own, another one) and a Herdr before 0.1.19 (no layoutOptions): off.
// The web app has no layout: lib/bridge.js tells the service (CALM_KEY), whose snapshot says look.calm.
// Shared: the source is lib/look.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/look.js, never a mod's copy, then run bin/sync-shared.

// the whole module: a name an older Herdr lacks, imported by name, would keep the mod from loading
import * as herdr from "herdr";

export const CALM_OPTION = "calm_look";   // the option's key in layouts/skepr.json and layouts/skepr-projects.json
export const CALM_KEY = "look.calm";      // its value in the service's shared document (service/compat.ts lookOf)

// In a render it is live: Herdr draws the mod again when the switch flips. Cheap (no program, no file).
export const calm = () => herdr.layoutOptions?.()?.[CALM_OPTION] === true;
// Whether the shown layout has the switch at all; null on a Herdr that has none for any layout.
export const hasCalm = () => { const o = herdr.layoutOptions?.(); return o ? CALM_OPTION in o : null; };
