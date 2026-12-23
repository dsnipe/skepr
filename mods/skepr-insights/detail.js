// What the drill-downs of Insights say (SF-111): a project's detail, its review rounds, the waits on the person and
// the tasks that never said Ready. Pure, like model.js: `herdr-task stats --insights` counts and takes the
// percentiles, this divides, picks and words. Each view's `show` is the source selection Show in Tasks opens.

import { tokens, dur, times, keyOf, HOT, MIN_TASKS } from "./model.js";

const DASH = "—";
const pct = (part, all) => (all > 0 ? `${Math.round((part / all) * 100)}%` : DASH);
const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const num = (n) => n.toLocaleString("en-US");
const ref = (t) => ({ machine: t.machine, folder: t.folder, ref: t.ref });
const show = (label, tasks) => ({ label, refs: tasks.map(ref) });

// "claude-sonnet-5-5" -> "Sonnet 5.5"; another name stays.
export function modelName(id) {
  if (!id) return null;
  const m = /(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
}

const example = (t) => ({
  key: `${t.machine ?? ""}:${t.folder}:${t.ref}`, title: t.title || t.ref,
  sub: [t.ref, t.project, modelName(t.model)].filter(Boolean).join(" · "),
  show: show(t.ref, [t]),
});

const project_ = (data, key) => data.projects.find((p) => keyOf(p) === key) ?? null;

// A project's detail. Its shares and ratio stay against every project (the comparison group).
export function project(data, key) {
  const p = project_(data, key);
  if (!p || p.now.ended === 0) return { empty: `No ended tasks in ${p?.name ?? key}` };
  const now = p.now, all = data.total.now;
  const baseline = data.complete && all.usage_n === all.ended && all.fresh > 0;
  const avg = baseline ? all.fresh / all.ended : null;
  const whole = now.usage_n === now.ended;
  const ratio = baseline && now.ended >= MIN_TASKS ? now.fresh / now.ended / avg : null;
  const each = (n) => (whole ? tokens(n / now.ended) : DASH);
  const volume = now.fresh + now.cache_read;
  const missing = now.ended - now.usage_n;
  return {
    name: p.name, slug: p.slug, sub: `${num(now.ended)} ended · ${num(now.accepted)} done`,
    perTask: each(now.fresh), avg: avg === null ? null : `vs ${tokens(avg)} avg.`,
    ratioText: ratio === null ? DASH : times(ratio), hot: ratio !== null && ratio >= HOT && data.projects.filter((x) => x.now.usage_n > 0).length > 1,
    shares: [
      { id: "tasks", label: "Task share", part: now.ended / all.ended, text: pct(now.ended, all.ended) },
      { id: "fresh", label: "Fresh tokens", part: baseline ? now.fresh / all.fresh : null, text: baseline ? pct(now.fresh, all.fresh) : DASH },
    ],
    breakdown: [
      { label: "Input", value: each(now.input) }, { label: "Output", value: each(now.output) },
      { label: "Cache writes", value: each(now.cache_write) },
      { label: "Fresh tokens", value: each(now.fresh), strong: true, rule: true },
      { label: "Cache reads", value: each(now.cache_read) },
      { label: "All tokens", value: each(volume), strong: true, rule: true },
    ],
    notes: [
      missing > 0 ? `Usage missing for ${count(missing, "task")}.`
        : ratio === null && now.ended < MIN_TASKS ? `${now.ended} ended, too few to compare.`
          : !baseline ? "No overall average or shares: usage is incomplete." : null,
      whole && volume > 0 ? `Cache reads make up ${((now.cache_read / volume) * 100).toFixed(1)}% of all tokens.` : null,
      "Task agents only. Reviewers excluded.",
    ].filter(Boolean),
    show: show(`${p.name} · ended tasks`, data.tasks.filter((t) => t.project === p.name)),
  };
}

const BINS = ["0", "1", "2", "3", "4+"];
const binOf = (rounds) => Math.min(rounds, 4);

// A project's review rounds. group: the picked bin (0..4), or null.
export function reviews(data, key, group = null) {
  const p = project_(data, key);
  if (!p || p.now.ended === 0) return { empty: `No ended tasks in ${p?.name ?? key}` };
  const now = p.now, before = p.before;
  const three = (f) => f.bins[3] + f.bins[4];
  const share = (f, i) => (f.ended ? f.bins[i] / f.ended : 0);
  const top = Math.max(0.01, ...BINS.flatMap((_, i) => [share(now, i), share(before, i)]));
  const bins = BINS.map((label, i) => ({
    i, label, prev: before.ended ? pct(before.bins[i], before.ended) : DASH, cur: pct(now.bins[i], now.ended),
    prevPart: share(before, i) / top, curPart: share(now, i) / top,
    say: `${label} rounds: ${pct(now.bins[i], now.ended)} now, ${before.ended ? pct(before.bins[i], before.ended) : "no tasks"} before`,
  }));
  const avg = (f) => (f.ended ? (f.rounds / f.ended).toFixed(1) : DASH);
  const mine = data.tasks.filter((t) => t.project === p.name);
  const picked = group === null ? mine : mine.filter((t) => binOf(t.rounds) === group);
  let text;
  if (group === null) text = `${num(three(now))} of ${num(now.ended)} needed 3+ rounds` + (before.ended ? `, compared with ${num(three(before))} of ${num(before.ended)} previously.` : ".");
  else {
    const words = group === 4 ? "4 or more rounds" : `exactly ${count(group, "round")}`;
    const a = share(before, group), b = share(now, group);
    const dir = !before.ended ? null : b > a ? "up from" : b < a ? "down from" : "as before,";
    text = `${num(now.bins[group])} of ${num(now.ended)} needed ${words}` + (dir ? `, ${dir} ${num(before.bins[group])} of ${num(before.ended)}.` : ".");
  }
  return {
    name: p.name, slug: p.slug,
    title: `${pct(three(now), now.ended)} needed 3+ review rounds`,
    sub: [before.ended ? `${pct(three(before), before.ended)} previously` : "no tasks before", `average ${avg(before)} → ${avg(now)} rounds`].join(" · "),
    ended: { prev: before.ended, cur: now.ended }, bins, group, text,
    listTitle: group === null ? "Task examples" : `${BINS[group]} rounds · ${count(picked.length, "task")}`,
    examples: (group === null ? picked.filter((t) => t.rounds > 0) : picked).slice(0, 3).map((t) => ({ ...example(t), value: count(t.rounds, "round") })),
    show: show(group === null ? `${p.name} · ended tasks` : `${p.name} · ${BINS[group]} review rounds`, picked),
  };
}

const PARTS = [["day", "Day", "08:00 – 20:00"], ["evening", "Evening", "20:00 – 23:00"], ["night", "Night", "23:00 – 08:00"]];

// The waits on the person (Ready to Accept), by the local time it said ready. project: a key ("": all).
export function waits(data, key = "") {
  const p = key ? project_(data, key) : null;
  const now = p ? p.now : key ? null : data.total.now;
  const accepted = now ? PARTS.reduce((a, [id]) => a + now.waits[id].n, 0) : 0;
  if (!accepted) return { empty: `No waits${p ? ` in ${p.name}` : ""}` };
  const night = data.night.filter((t) => !p || t.project === p.name);
  const n = now.waits.night.n;
  const buckets = now.day_buckets;
  const edge = buckets ? dur(buckets.edge) : null;
  const names = !buckets ? [] : buckets.counts.length === 2 ? ["Under 10m", "10m or more"] : ["Under 10m", `10m–${edge}`, `Over ${edge}`];
  const max = Math.max(1, ...(buckets?.counts ?? []));
  return {
    name: p ? p.name : "All projects",
    title: n === 0 ? "No tasks were ready overnight" : `${num(n)} ${n === 1 ? "task was" : "tasks were"} ready overnight`,
    sub: `Time from Ready to Accept · ${num(accepted)} accepted`,
    parts: PARTS.map(([id, label, hours]) => ({ id, label, hours, n: num(now.waits[id].n), median: dur(now.waits[id].median) })),
    day: now.day_p90 === null ? null : {
      text: `9 in 10 were accepted within ${dur(now.day_p90, true)}.`,
      bars: names.map((label, i) => ({ id: i, label, n: num(buckets.counts[i]), part: buckets.counts[i] / max })),
    },
    night: n,
    notes: ["Grouped by local time when each task reached Ready.", "Daytime excludes evenings and nights (20:00 – 08:00)."],
    show: show("Ready overnight", night),
  };
}

// The tasks that ended before they ever said Ready ("Closed before Ready"). project: a key ("": all).
export function missed(data, key = "") {
  const p = key ? project_(data, key) : null;
  if (key && !p) return { empty: `No ended tasks in ${key}` };
  const { now, before } = p ?? data.total;
  if (!now.ended) return { empty: `No ended tasks${p ? ` in ${p.name}` : ""}` };
  const mine = data.tasks.filter((t) => t.missed && (!p || t.project === p.name));
  const n = now.never_ready;
  const of = (name) => mine.filter((t) => t.project === name);
  return {
    name: p ? p.name : "All projects",
    title: n === 0 ? "No tasks missed Ready" : `${count(n, "task")} missed Ready`,
    sub: `${pct(n, now.ended)} of ${num(now.ended)} ended${before.ended ? ` · ${pct(before.never_ready, before.ended)} previously` : ""}`,
    rows: p || !n ? [] : data.projects.filter((x) => x.now.never_ready > 0).sort((a, b) => b.now.never_ready - a.now.never_ready).map((x) => ({
      key: keyOf(x), name: x.name, slug: x.slug, text: `${num(x.now.never_ready)} of ${num(n)}`, part: x.now.never_ready / n,
      show: show(`${x.name} · closed before Ready`, of(x.name)),
    })),
    examples: mine.slice(0, 3).map((t) => ({ ...example(t), value: "Closed before Ready" })),
    count: n,
    show: show(p ? `${p.name} · closed before Ready` : "Closed before Ready", mine),
  };
}
