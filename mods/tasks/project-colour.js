// A project's colour (contract section 20; SB-51): one of eight hues, picked from the
// project's id by a hash, so the same project has the same colour on every machine and in every window, with no state.
// A colour picked by hand (projects.json `projects.<slug>.color`, one of the eight names; SF-32, PJ-45, SB-55) wins over the hash.
// Pure: no herdr import, no file, no clock; nothing here throws. The goldens: test/projects/fixtures/project-colour/.
import { readRoot } from "./lead-icons.js";

// Eight hues at one OKLCH lightness per theme: 0.74 / chroma 0.12 on the dark theme, 0.55 / 0.13 on the light one. Red, amber
// and green are left out: they mean waits, working and done. The colour is only ever a 2 px edge, a 9 px square or a 7 px dot,
// never text, so the bar is WCAG 1.4.11 (3 : 1): dark 7.3 to 8.2 : 1 on the chrome; light 4.0 to 4.8 : 1 on the chrome and
// 3.7 to 4.5 : 1 on a project's region (the report's contrast table).
export const COLOURS = Object.freeze(
  [
    ["olive", 115, "#a8b455", "#707900"],
    ["teal", 185, "#31c3b5", "#00897b"],
    ["cyan", 220, "#39bcdf", "#0081a5"],
    ["blue", 255, "#75aef5", "#3772bb"],
    ["indigo", 280, "#9ca2f5", "#6466bb"],
    ["violet", 308, "#c096e5", "#875aab"],
    ["pink", 345, "#e08bbc", "#a54f83"],
    ["copper", 50, "#e79363", "#ac571d"],
  ].map(([name, hue, dark, light]) => Object.freeze({ name, hue, dark, light })),
);

// The UTF-8 bytes of a string (lone surrogates as U+FFFD, as TextEncoder does). Herdr's script runtime may lack TextEncoder.
function utf8(text) {
  const bytes = [];
  for (const ch of text) {
    let c = ch.codePointAt(0);
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return bytes;
}

// FNV-1a, 32 bit, of the UTF-8 bytes of `text`: an unsigned integer.
export function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const byte of utf8(String(text))) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// The eight names, in index order: what projects.json's `color` may say (hp's schema.COLORS is the same list).
export const COLOUR_NAMES = Object.freeze(COLOURS.map((c) => c.name));
const BY_NAME = new Map(COLOURS.map((c, index) => [c.name, index]));
const EMPTY = Object.freeze({});

// The colours picked by hand in a projects.json text: { <slug>: <name> } for every project whose `color` is one of the eight names
// (exactly, lower case: anything else is no pick, as hp's E-ENUM says). An unusable file has none. The last text's answer is kept, so
// the view can ask on every draw.
let lastText = null;
let lastPicked = EMPTY;
export function pickedColours(jsonText) {
  if (typeof jsonText !== "string") return EMPTY;
  if (jsonText === lastText) return lastPicked;
  let picked = EMPTY;
  try {
    const root = readRoot(jsonText);
    if (root) {
      const found = {};
      for (const [slug, project] of Object.entries(root.projects))
        if (project !== null && typeof project === "object" && typeof project.color === "string" && BY_NAME.has(project.color)) found[slug] = project.color;
      picked = Object.freeze(found);
    }
  } catch {
    picked = EMPTY;
  }
  lastText = jsonText;
  lastPicked = picked;
  return picked;
}

// The name picked by hand for that project, or null (none, an unknown name, an unusable file).
export function pickedColour(jsonText, id) {
  const picked = pickedColours(jsonText);
  return typeof id === "string" && Object.hasOwn(picked, id) ? picked[id] : null;
}

// The colour of the project with this id (its slug in projects.json): { index, name, hue, dark, light, picked }, or null for an id that
// is not a non-empty string. Its pick in `jsonText` (the projects.json text; optional) wins; else index = FNV-1a (32 bit) of the id,
// modulo 8, and two projects can share a colour.
export function projectColour(id, jsonText) {
  if (typeof id !== "string" || id === "") return null;
  const name = pickedColour(jsonText, id);
  const index = name === null ? fnv1a(id) % COLOURS.length : BY_NAME.get(name);
  return { index, ...COLOURS[index], picked: name !== null };
}

// The colour to draw for that project in a theme (dark: true or false), "#rrggbb", or null as projectColour. Every place that draws a
// project's colour (the region's edge, the colour square, the chips) passes the projects.json text, so a pick shows everywhere.
export function colourHex(id, dark, jsonText) {
  const colour = projectColour(id, jsonText);
  return colour ? (dark ? colour.dark : colour.light) : null;
}

// The Calm look's line under a project's heading (SF-226): the project's colour, 45 % on dark and 40 % on light ("#rrggbbaa"), or
// null for anything that isn't "#rrggbb". That is 2.5 : 1 against the panel on dark and 1.7 : 1 on light, below the 3 : 1 above, on
// purpose: the line only repeats what the full-colour square and the indent already say, and it must stay quieter than what waits.
export function lineColour(hex, dark) {
  return typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex) ? hex + (dark ? "73" : "66") : null;
}

// A project's region (flat_projects): one shade above the sidebar, the theme's text colour at 3 % over the chrome
// (dark #17171a gives about #1d1d21, light #f6f6f7 about #eeeef1, the report's). "#rrggbbaa", or null when the text colour is
// not "#rrggbb" (then no fill is drawn: a region still has its edge).
export function regionFill(foreground) {
  return typeof foreground === "string" && /^#[0-9a-f]{6}$/i.test(foreground) ? foreground + "08" : null;
}
