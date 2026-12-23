// The project scope (project_scope, SB-52; contract section 21):
// a strip of chips above the spaces picks one project, the others fold to their label, and nothing that waits ever leaves the
// screen. What the strip shows (named chips, rings, "+N"), how a scope folds the rows, the keys' projects and the recent list.
// Pure: no herdr import, no file, no clock; nothing here throws. The view: views/lists.js (the strip), views/spaces.js (the rows,
// the rail). Tests: test/projects/sidebar/project-scope.test.js.

// The report's sizes (section 2.3, measured in its mock-ups): the strip 26 px with 8 px sides and 4 px gaps; a chip 20 px high,
// radius 10, 8 px padding, 11 px text, a 7 px dot; "All" 32 px, a ring 20 px, "+N ▾" 40 px; a named chip "Project A" 79 px
// (28 px of padding, dot and gap, then about 5.67 px a character); a red count 14 px on a chip and 12 px on a ring.
export const SIZES = Object.freeze({
  strip: 26,
  chip: 20,
  sides: 8,
  gap: 4,
  all: 32,
  ring: 20,
  more: 40,
  named: 28,
  perChar: 5.67,
  count: 14,
  ringCount: 12,
  maxName: 10,
  recent: 20,
});

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v) => (typeof v === "string" ? v : "");

// A chip's name: the project's title cut at 10 characters with "…".
export function chipName(title) {
  const chars = [...text(title)];
  return chars.length > SIZES.maxName ? chars.slice(0, SIZES.maxName).join("") + "…" : chars.join("");
}

// The width of a chip, as the strip lays it out.
export function namedWidth(title, count = 0) {
  return SIZES.named + Math.round([...chipName(title)].length * SIZES.perChar) + (count > 0 ? SIZES.gap + SIZES.count : 0);
}
export function ringWidth(count = 0) {
  return SIZES.ring + (count > 0 ? 2 + SIZES.ringCount : 0);
}

// The letter on each project's ring: the first letter or digit of its title that tells it apart (section 2.3). Candidates are the
// starts of its words, then its other letters; the first that is not another project's first candidate wins; with none, the first.
// { slug: letter } for projects [{ project, title }]. Upper case; "?" for a title without letters.
export function ringLetters(projects) {
  const list = Array.isArray(projects) ? projects.filter(isObject) : [];
  const candidates = (title) => {
    const words = text(title).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const starts = words.map((w) => [...w][0]);
    const rest = words.flatMap((w) => [...w].slice(1));
    return [...starts, ...rest].map((c) => c.toUpperCase());
  };
  const all = list.map((p) => ({ project: p.project, cands: candidates(p.title) }));
  const out = {};
  for (const p of all) {
    const others = new Set(all.filter((q) => q !== p && q.cands.length).map((q) => q.cands[0]));
    out[p.project] = p.cands.find((c) => !others.has(c)) ?? p.cands[0] ?? "?";
  }
  return out;
}

// The scope in force: the saved project when it has a chip now, else null ("All"). The saved value itself is kept (a project
// that is gone for a moment, while projects.json is read again, comes back picked).
export function scopeOf(saved, projects) {
  if (typeof saved !== "string" || saved === "") return null;
  return (Array.isArray(projects) ? projects : []).some((p) => p?.project === saved) ? saved : null;
}

// The scope after a pick: picking the picked project again goes back to All (the person's answer, 2026-12-11); null is All.
export function picked(current, project) {
  return project === null || project === undefined || project === current ? null : project;
}

// Ctrl+Alt+0..Ctrl+Alt+9: 0 is All (null); n is the n-th project in the sidebar's order (not the strip's, which moves waiting projects
// first); a number past the last project is undefined (the key does nothing).
export function keyTarget(n, projects) {
  if (n === 0) return null;
  const list = Array.isArray(projects) ? projects : [];
  return Number.isInteger(n) && n >= 1 && n <= 9 && n <= list.length ? list[n - 1].project : undefined;
}

// The recent list after a use of a project (its space shown, or picked): that project first, at most 20, no repeats.
export function touchRecent(recent, project) {
  const list = Array.isArray(recent) ? recent.filter((p) => typeof p === "string" && p !== project) : [];
  return typeof project === "string" && project ? [project, ...list].slice(0, SIZES.recent) : list.slice(0, SIZES.recent);
}

// The saved recent list (localStorage text) as an array; anything broken is [].
export function parseRecent(saved) {
  try {
    const list = JSON.parse(saved ?? "[]");
    return Array.isArray(list) ? list.filter((p) => typeof p === "string").slice(0, SIZES.recent) : [];
  } catch {
    return [];
  }
}

// The chips of the strip, from the left: { kind: "all", picked } first, then named chips { kind: "named", project, title, name,
// count, picked }, rings { kind: "ring", project, title, letter, count } and at the end { kind: "more", count, hidden: [slugs] }.
// projects: [{ project, title, blocked }] in the sidebar's order; scope: the picked slug or null; width: the strip's width in px;
// recent: slugs, the most recently used first. The rules go by what fits (section 2.3):
// 1. every project by name, when they all fit;
// 2. else every chip but "All" and the picked one as a ring, in the sidebar's order, when they fit;
// 3. else "All", the picked chip, as many rings as fit and "+N ▾": the rings are the projects that wait first, then the most
//    recently used, then the sidebar's order; a project that waits is never put under "+N" (the strip clips at its end then).
// The strip never wraps and never scrolls sideways.
export function stripChips({ projects, scope = null, width = 0, recent = [] } = {}) {
  const list = (Array.isArray(projects) ? projects : []).filter((p) => isObject(p) && typeof p.project === "string");
  const pick = scopeOf(scope, list);
  const count = (p) => (Number.isInteger(p.blocked) && p.blocked > 0 ? p.blocked : 0);
  const avail = Math.max(0, (Number(width) || 0) - 2 * SIZES.sides);
  const all = { kind: "all", picked: pick === null };
  const named = (p) => ({ kind: "named", project: p.project, title: text(p.title), name: chipName(p.title), count: count(p), picked: p.project === pick });
  const letters = ringLetters(list);
  const ring = (p) => ({ kind: "ring", project: p.project, title: text(p.title), letter: letters[p.project], count: count(p), picked: p.project === pick });
  const widthOf = (c) => (c.kind === "all" ? SIZES.all : c.kind === "named" ? namedWidth(c.title, c.count) : c.kind === "ring" ? ringWidth(c.count) : SIZES.more);
  const used = (chips) => chips.reduce((n, c) => n + widthOf(c), 0) + SIZES.gap * Math.max(0, chips.length - 1);
  if (!list.length) return [all];
  const byName = [all, ...list.map(named)];
  if (used(byName) <= avail) return byName;
  const rings = [all, ...list.map((p) => (p.project === pick ? named(p) : ring(p)))];
  if (used(rings) <= avail) return rings;
  // Too many: the picked chip after "All", then the rings by priority, then "+N ▾". In a strip too narrow for the picked chip's
  // name beside the waiting rings and "+N", the picked chip is a ring too (still drawn as picked).
  const rest = list.filter((p) => p.project !== pick);
  const waitingRings = rest.filter((p) => count(p) > 0).map(ring);
  const more = rest.length > waitingRings.length ? [{ kind: "more", count: 1 }] : [];
  const pickedOne = list.filter((p) => p.project === pick);
  const head = [all, ...(used([all, ...pickedOne.map(named), ...waitingRings, ...more]) <= avail ? pickedOne.map(named) : pickedOne.map(ring))];
  const rank = new Map(rest.map((p, i) => [p.project, i]));
  const seen = (p) => {
    const at = (Array.isArray(recent) ? recent : []).indexOf(p.project);
    return at < 0 ? Infinity : at;
  };
  const waiting = rest.filter((p) => count(p) > 0);
  const others = rest.filter((p) => count(p) === 0).sort((a, b) => seen(a) - seen(b) || rank.get(a.project) - rank.get(b.project));
  const shown = [...head, ...waiting.map(ring)];
  for (const p of others) {
    const more = { kind: "more", count: rest.length - (shown.length - head.length) - 1 };
    if (used([...shown, ring(p), ...(more.count > 0 ? [more] : [])]) > avail) break;
    shown.push(ring(p));
  }
  const inStrip = new Set(shown.map((c) => c.project));
  const hidden = list.filter((p) => !inStrip.has(p.project)).map((p) => p.project);
  return hidden.length ? [...shown, { kind: "more", count: hidden.length, hidden }] : shown;
}

// The "+N ▾" menu's list: every project whose title has the filter's text in it (case does not matter), in the sidebar's order.
export function menuProjects(projects, filter = "") {
  const want = text(filter).trim().toLowerCase();
  return (Array.isArray(projects) ? projects : []).filter((p) => isObject(p) && (!want || text(p.title).toLowerCase().includes(want)));
}

// How a scope lays out one machine's rows (section 2.2). layout: project-groups.js's items in order ({ id } a space block,
// { group } a project of two or more spaces); solo: { block id: { project } } of the one-space projects; scope: the picked slug or
// null; moment: what the person opened or closed for the moment under this scope: { flipped: [group slugs], line: true/false }.
// Returns entries in drawing order:
// - { item } as today (no scope: every item, the person's own folds apply);
// - { item, folded } under a scope: the picked project first and open, then every other group folded to its label in its usual
//   order (a flipped one the other way round, for the moment), never the person's own folds;
// - { line: [block ids], open } once, last: the spaces of no project and of the one-space projects not picked, folded into one
//   dashed line; open (a click on the line, for the moment), their blocks follow it as { item }.
export function scopePlan(layout, solo, scope, moment = {}) {
  const items = Array.isArray(layout) ? layout.filter(isObject) : [];
  if (typeof scope !== "string" || !scope) return items.map((item) => ({ item }));
  const soloMap = isObject(solo) ? solo : {};
  const flipped = new Set(Array.isArray(moment?.flipped) ? moment.flipped : []);
  const isPicked = (item) => item.group === scope || (item.id !== undefined && soloMap[item.id]?.project === scope);
  const top = items.filter(isPicked).map((item) => (item.group !== undefined ? { item, folded: flipped.has(item.group) } : { item }));
  const groups = items.filter((item) => item.group !== undefined && !isPicked(item)).map((item) => ({ item, folded: !flipped.has(item.group) }));
  const loose = items.filter((item) => item.group === undefined && !isPicked(item));
  const out = [...top, ...groups];
  if (loose.length) {
    const open = moment?.line === true;
    out.push({ line: loose.map((item) => item.id), open });
    if (open) out.push(...loose.map((item) => ({ item })));
  }
  return out;
}

// The dashed line's words: "Not in <title>: Home · c-app · notes".
export function lineText(title, names) {
  return `Not in ${text(title)}: ${(Array.isArray(names) ? names : []).join(" · ")}`;
}
