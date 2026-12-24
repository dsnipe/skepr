// What Compare (Projects, Models, Before & after) and Pipeline say (SF-141). Pure, like model.js and detail.js:
// `herdr-task stats --insights` counts and takes the medians, this divides, picks and words. Differences only,
// never what caused them; no money anywhere.

import { tokens, dur, times, dates, keyOf, MIN_TASKS, ZERO } from "./model.js";
import { modelName } from "./detail.js";

const DASH = "—", MINUS = "−";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const num = (n) => n.toLocaleString("en-US");
const pct = (part, all) => (all > 0 ? `${Math.round((part / all) * 100)}%` : DASH);
const counted = (part, all) => (all > 0 ? `${pct(part, all)} (${num(part)})` : DASH);
export const day = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const ref = (t) => ({ machine: t.machine, folder: t.folder, ref: t.ref });

// A signed difference: "Same" where the two read alike, a dash where one is missing. words: the size in words.
function gap(a, b, words) {
  if (a === null || b === null || a === undefined || b === undefined) return DASH;
  const size = words(Math.abs(a - b));
  return /^0(\.0)?(%| pts|m|s|)$/.test(size) ? "Same" : `${a > b ? "+" : MINUS}${size}`;
}
const gapTime = (a, b) => gap(a, b, (d) => (d < 30000 ? "0m" : dur(d)));
// shares: the difference of the two percentages as shown
const gapPoints = (a, b) => (a === null || b === null ? DASH : gap(Math.round(a * 100), Math.round(b * 100), (d) => `${d} pts`));
const gapRatio = (a, b) => (a === null || !b ? DASH : gap(a / b, 1, (d) => `${Math.round(d * 100)}%`));
const gapCount = (a, b) => gap(a, b, (d) => num(d));
const gapAverage = (a, b) => (a === null || b === null ? DASH : gap(Number(a.toFixed(1)), Number(b.toFixed(1)), (d) => d.toFixed(1)));

// ---- Projects ---------------------------------------------------------------------------------

const whole = (f) => f.usage_n === f.ended;
const per = (f) => (f.ended && whole(f) ? f.fresh / f.ended : null);

// sides: [left key, right key] as picked, either may be unset; picked: the header's project.
export function projects(data, sides = [], picked = "") {
  const listed = data.projects.filter((p) => p.now.ended > 0);
  const options = listed.map((p) => ({ key: keyOf(p), name: p.name, slug: p.slug, ended: p.now.ended }));
  if (listed.length < 2) return { empty: "Compare needs two projects", sub: listed.length ? `Only ${listed[0].name} ended tasks here.` : "No ended tasks here." };
  const find = (key) => listed.find((p) => keyOf(p) === key);
  // the default left side: the most fresh tokens a task, whether or not every task's usage was recorded
  const costly = (p) => (p.now.ended >= MIN_TASKS ? p.now.fresh / p.now.ended : -1);
  const left = find(sides[0]) ?? find(picked) ?? [...listed].sort((a, b) => costly(b) - costly(a))[0];
  const right = (sides[1] !== keyOf(left) && find(sides[1])) || [...listed].filter((p) => p !== left).sort((a, b) => b.now.ended - a.now.ended)[0];
  const a = left.now, b = right.now;
  const ready = (f) => (f.ended - f.never_ready) / f.ended;
  const rounds = (f) => f.rounds / f.ended;
  const row = (id, label, av, bv, g, strong = false) => ({ id, label, a: av, b: bv, gap: g, strong });
  const rows = [
    row("fresh", "Fresh / task", tokens(per(a)), tokens(per(b)), gapRatio(per(a), per(b)), true),
    row("done", "Done", num(a.accepted), num(b.accepted), gapCount(a.accepted, b.accepted)),
    row("ready", "Ready", counted(a.ended - a.never_ready, a.ended), counted(b.ended - b.never_ready, b.ended), gapPoints(ready(a), ready(b))),
    row("lead", "Lead time", dur(a.lead), dur(b.lead), gapTime(a.lead, b.lead)),
    row("work", "Agent work", dur(a.work), dur(b.work), gapTime(a.work, b.work)),
    row("rounds", "Avg. rounds", rounds(a).toFixed(1), rounds(b).toFixed(1), gapAverage(rounds(a), rounds(b))),
    row("wait", "Day wait · median", dur(a.waits?.day.median), dur(b.waits?.day.median), gapTime(a.waits?.day.median, b.waits?.day.median)),
  ];
  const short = [left, right].find((p) => !whole(p.now));
  const all = data.total.now;
  const shares = data.complete && all.usage_n === all.ended && all.fresh > 0;
  let note;
  if (short) {
    const n = short.now.ended - short.now.usage_n;
    note = { warn: true, title: `Missing usage for ${num(n)} ${short.name} ${n === 1 ? "task" : "tasks"}`, sub: "Usage comparisons are unavailable." };
  } else if (shares) note = { title: `${left.name} · ${pct(a.ended, all.ended)} of tasks, ${pct(a.fresh, all.fresh)} of fresh tokens`, sub: "Fresh tokens are averaged over ended tasks." };
  else note = { warn: !data.complete, title: data.complete ? "No overall shares" : "A machine didn't answer", sub: "Fresh tokens are averaged over ended tasks." };
  const side = (p) => ({ key: keyOf(p), name: p.name, slug: p.slug, sub: `${num(p.now.ended)} ended` });
  return { left: side(left), right: side(right), options, rows, note, foot: `Gap = ${left.name} minus ${right.name}. Task mix may differ.` };
}

// ---- Models -----------------------------------------------------------------------------------

// Two ids that read alike are told apart by the id itself.
function labels(ids) {
  const short = ids.map((x) => modelName(x.id));
  return new Map(ids.map((x, i) => [x.id, short.indexOf(short[i]) === short.lastIndexOf(short[i]) ? short[i] : x.id]));
}

// The models of the header's project, or of all of them.
function scopeOf(data, project) {
  const name = project ? data.projects.find((p) => keyOf(p) === project)?.name ?? project : "";
  return { name, found: data.models?.[name] ?? null };
}

// pick: { a, b, shared }. The pair as picked, else the two with the most tasks.
function pairOf(found, pick) {
  const has = (id) => found.ids.some((x) => x.id === id);
  const a = has(pick.a) ? pick.a : found.ids.find((x) => x.id !== pick.b)?.id;
  const b = has(pick.b) && pick.b !== a ? pick.b : found.ids.find((x) => x.id !== a)?.id;
  const pair = found.pairs.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
  if (!pair) return null;
  const flip = pair.a !== a;
  const turn = (list) => (list && flip ? [list[1], list[0]] : list);
  return { a, b, shared: turn(pair.shared), all: turn(pair.all), projects: pair.shared_projects,
    excluded: pair.excluded.map((x) => (flip ? { name: x.name, a: x.b, b: x.a } : x)) };
}

export function models(data, pick = {}, project = "") {
  const { name, found } = scopeOf(data, project);
  const pair = found && pairOf(found, pick);
  const unknown = found?.unknown ?? 0;
  const left = unknown ? `${num(unknown)} ended ${unknown === 1 ? "task" : "tasks"} with no recorded model ${unknown === 1 ? "is" : "are"} left out.` : null;
  if (!pair) {
    return { empty: "Compare needs two models", sub: [name ? `${name} has fewer than two recorded models.` : "Fewer than two models have ended tasks here.", left].filter(Boolean).join(" ") };
  }
  const label = labels(found.ids);
  const options = found.ids.map((x) => ({ key: x.id, name: label.get(x.id), ended: x.ended }));
  const names = [label.get(pair.a), label.get(pair.b)];
  const shared = pick.shared !== false;
  const figs = shared ? pair.shared : pair.all;
  const included = shared ? pair.projects : data.projects.map((p) => p.name).filter((n) => pair.all.some((f) => f.projects.some((p) => p.name === n)));
  const swatch = (n) => data.projects.find((p) => p.name === n) ?? { name: n };
  const out = pair.excluded.reduce((s, x) => [s[0] + x.a, s[1] + x.b], [0, 0]);
  const which = pair.excluded.length === 1 ? pair.excluded[0].name : `${pair.excluded.length} projects`;
  const head = {
    a: { key: pair.a, name: names[0], sub: figs ? `${num(figs[0].ended)} ended` : "" },
    b: { key: pair.b, name: names[1], sub: figs ? `${num(figs[1].ended)} ended` : "" },
    options, shared, included: included.map(swatch),
    count: shared ? `${pair.projects.length} in common` : `All ${included.length} projects`,
    excluded: pair.excluded.length ? `${which} ${shared ? "excluded" : "included"} · ${num(out[0])} ${names[0]} tasks, ${num(out[1])} ${names[1]}` : null,
    left,
  };
  if (!figs) {
    return { ...head, rows: [], none: { title: "No project in common", text: `${names[0]} and ${names[1]} have not ended tasks in the same project in this period.`, action: "Compare across all projects" } };
  }
  const [a, b] = figs;
  const ready = (f) => (f.ended ? f.ready / f.ended : null);
  const back = (f) => (f.ended ? f.sent_back / f.ended : null);
  const rounds = (f) => (f.ended ? f.rounds / f.ended : null);
  const avg = (f) => rounds(f)?.toFixed(1) ?? DASH;
  const row = (id, title, av, bv, g, more = {}) => ({ id, label: title, a: av, b: bv, gap: g, ...more });
  // under 10 returns on either side: shown, not ranked
  const few = Math.min(a.sent_back, b.sent_back) < MIN_TASKS;
  const rows = [
    row("fresh", "Fresh / task", tokens(a.fresh), tokens(b.fresh), gapRatio(a.fresh, b.fresh), { strong: true }),
    row("ready", "Reached Ready", counted(a.ready, a.ended), counted(b.ready, b.ended), gapPoints(ready(a), ready(b))),
    row("back", "Sent back", counted(a.sent_back, a.ended), counted(b.sent_back, b.ended), gapPoints(back(a), back(b)), { faint: few }),
    row("lead", "Lead time", dur(a.lead), dur(b.lead), gapTime(a.lead, b.lead)),
    row("work", "Agent work", dur(a.work), dur(b.work), gapTime(a.work, b.work)),
    row("rounds", "Review rounds", avg(a), avg(b), gapAverage(rounds(a), rounds(b))),
    row("wait", "Waits on you", dur(a.wait), dur(b.wait), gapTime(a.wait, b.wait)),
  ];
  const notes = ["Task medians · not price-weighted. Task mix may differ."];
  const small = [a.ended, b.ended].findIndex((n) => n < MIN_TASKS);
  let title = null;
  if (small >= 0) notes.push(`${names[small]} has ${num([a.ended, b.ended][small])} ended, too few to compare.`);
  else if (a.fresh && b.fresh) {
    const more = a.fresh >= b.fresh ? 0 : 1;
    const ratio = Math.max(a.fresh, b.fresh) / Math.min(a.fresh, b.fresh);
    title = ratio < 1.05 ? "Both used about the same fresh tokens per task." : `${names[more]} used ${times(ratio)} the fresh tokens per task.`;
  }
  if (few) {
    const i = a.sent_back <= b.sent_back ? 0 : 1, n = [a.sent_back, b.sent_back][i];
    notes.push(`Only ${num(n)} ${names[i]} ${n === 1 ? "task was" : "tasks were"} sent back. Too few to rank.`);
  }
  const unused = [a, b].map((f, i) => [f.ended - f.usage_n, names[i]]).filter(([n]) => n > 0);
  if (unused.length) notes.push(`Usage missing for ${unused.map(([n, m]) => `${num(n)} ${m}`).join(" and ")} tasks: medians use the rest.`);
  if (left) notes.push(left);
  notes.push(`Gap = ${names[0]} minus ${names[1]}. Fresh excludes cache reads.`);
  return { ...head, rows, title, notes };
}

// One model of the comparison, in the same projects.
export function model(data, pick, id, project = "") {
  const { name, found } = scopeOf(data, project);
  const pair = found && pairOf(found, pick);
  const i = pair ? [pair.a, pair.b].indexOf(id) : -1;
  const shared = pick.shared !== false;
  const f = i >= 0 ? (shared ? pair.shared : pair.all)?.[i] : null;
  if (!f) return { empty: "No ended tasks for this model" };
  const label = labels(found.ids).get(id);
  const out = pair.excluded.map((x) => [x.name, i === 0 ? x.a : x.b]).filter(([, n]) => n > 0);
  const inside = new Set(f.projects.map((p) => p.name));
  return {
    name: label, ended: `${num(f.ended)} ended`,
    sub: !shared ? "All projects"
      : out.length ? `Shared projects only · ${num(out.reduce((s, [, n]) => s + n, 0))} ${out.length === 1 ? out[0][0] : "other"} tasks excluded` : "Shared projects only",
    projects: f.projects.map((p) => ({ name: p.name, slug: p.slug, ended: num(p.ended), ready: counted(p.ready, p.ended) })),
    medians: [["Fresh tokens", tokens(f.fresh)], ["Waits on you", dur(f.wait)], ["Lead time", dur(f.lead)], ["Agent work", dur(f.work)]],
    note: "Fresh excludes cache reads and reviewer usage.",
    show: { label: `${label}${name ? ` in ${name}` : ""} · ended tasks`,
      refs: data.tasks.filter((t) => t.exact === id && inside.has(t.project)).map(ref) },
  };
}

// ---- Before & after ---------------------------------------------------------------------------

// The merged tasks of the period that a date can come from, newest first.
export function merged(data, project = "") {
  const name = project ? data.projects.find((p) => keyOf(p) === project)?.name ?? project : "";
  return data.tasks.filter((t) => t.accepted && !t.missed && (!name || t.project === name))
    .map((t) => ({ key: `${t.machine ?? ""}:${t.folder}:${t.ref}`, ref: t.ref, title: t.title || t.ref, project: t.project, date: t.done }));
}

// A date moved by whole days, kept inside the period (its first day has nothing before it).
export function step(data, date, by) {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + by);
  const out = at.toISOString().slice(0, 10);
  const first = new Date(`${data.from}T12:00:00Z`);
  first.setUTCDate(first.getUTCDate() + 1);
  const low = first.toISOString().slice(0, 10);
  return out < low ? low : out > data.to ? data.to : out;
}

// The day in the middle of the period: the most days on both sides.
export function middle(data) {
  const half = (Date.parse(`${data.to}T12:00:00Z`) - Date.parse(`${data.from}T12:00:00Z`)) / 2;
  return new Date(Date.parse(`${data.from}T12:00:00Z`) + Math.ceil(half / 86400000) * 86400000).toISOString().slice(0, 10);
}

const LABELS = { ended: "Ended", slot: "Slot wait", light: "Light checks", full: "Full checks", ready: "Reached Ready", lead: "Lead time",
  rounds: "Review rounds", fresh: "Fresh / task" };

// pick: { date, ref?, title?, project? }; answer: `stats --insights --split` for it.
export function change(answer, pick) {
  const title = pick.ref ? `${pick.ref} · ${pick.title}` : day(answer.date);
  const where = answer.of ?? "All projects";
  const head = { title, sub: pick.ref ? `${where} · merged ${day(answer.date)}` : `${where} · from ${day(answer.date)}` };
  if (!answer.len) {
    return { ...head, rows: [], none: { title: "No days on one side", text: `The period has no whole day ${"before or from"} ${day(answer.date)}. Pick another date or a longer period.` } };
  }
  const show = {
    ended: [num, gapCount], slot: [dur, gapTime], light: [dur, gapTime], full: [dur, gapTime], lead: [dur, gapTime],
    ready: [(v) => (v === null ? DASH : pct(v, 1)), gapPoints], rounds: [(v) => (v === null ? DASH : v.toFixed(1)), gapAverage],
    fresh: [tokens, (a, b) => gapRatio(a, b)],
  };
  const rows = answer.rows.map((r) => {
    const [words, differs] = show[r.id];
    const value = (v) => (v === null ? DASH : words(v));
    return { id: r.id, label: LABELS[r.id], a: value(r.before), b: value(r.after), gap: differs(r.after, r.before), tone: r.tone };
  });
  rows.unshift({ id: "period", label: "Period", a: dates(answer.before.from, answer.before.to), b: dates(answer.after.from, answer.after.to), gap: "" });
  const notes = ["Change = after minus before. Times are medians. Task mix may differ.",
    `Colour needs ${MIN_TASKS}+ on each side and a change of 10% (times: 2 min too) or 5 points for shares. Fresh excludes cache reads.`];
  if (answer.unused) notes.unshift(`Usage missing for ${num(answer.unused)} ${answer.unused === 1 ? "task" : "tasks"}: Fresh / task needs every task's.`);
  if (answer.partial) notes.unshift("The last day is today, which is not over yet.");
  if (!answer.complete) notes.unshift("A machine didn't answer: its tasks are missing from both sides.");
  return { ...head, days: `${answer.len} ${answer.len === 1 ? "day" : "days"} each`, rows, notes };
}

// ---- Pipeline ---------------------------------------------------------------------------------

const KINDS = { light: "Light checks", full: "Full checks" };
const STAGES = { slot: ["Slot wait", "tasks"], light: ["Light checks", "runs"], full: ["Full checks", "runs"], base: ["Full checks on the base", "runs"] };

// The run times of a project (a key) or of all ("").
export function lineOf(data, key = "") {
  const name = key ? data.projects.find((p) => keyOf(p) === key)?.name ?? key : "";
  return data.pipeline?.[name] ?? null;
}

export function pipeline(data, key = "") {
  const line = lineOf(data, key);
  const name = key ? data.projects.find((p) => keyOf(p) === key)?.name ?? key : "All projects";
  if (!line) return { empty: `No check run times${key ? ` in ${name}` : ""}` };
  const top = Math.max(1, ...line.buckets.map((b) => b.median ?? 0));
  const verb = line.moved ? (line.moved === "better" ? "fell to" : "rose to") : "take";
  const short = (from, to) => (from === to ? day(from) : from.slice(0, 7) === to.slice(0, 7) ? `${day(from)}–${Number(to.slice(8, 10))}` : `${day(from)}–${day(to)}`);
  return {
    name, kind: line.kind,
    title: `${KINDS[line.kind]} ${verb} ${dur(line.median)}`,
    sub: ["Median per run", line.n_before ? `${dur(line.before)} in the ${data.days} days before` : `none ran in the ${data.days} days before`].join(" · "),
    bars: line.buckets.map((b) => ({ id: b.from, label: `${short(b.from, b.to)}${b.partial ? " *" : ""}`, value: dur(b.median), n: num(b.n), part: (b.median ?? 0) / top })),
    partial: line.buckets.some((b) => b.partial),
    stages: line.stages.map((s) => ({ id: s.id, label: STAGES[s.id][0], n: `${num(s.n)} ${s.n === 1 ? STAGES[s.id][1].slice(0, -1) : STAGES[s.id][1]}`, value: dur(s.median) })),
    period: dates(data.from, data.to),
  };
}
