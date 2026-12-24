// What the Insights tab's home screen says, from `herdr-task stats --insights` (mods/tasks/bin/herdr_task/insights.py).
// Pure: no herdr import, no clock of its own. herdr-task sums and takes the percentiles; this only divides, picks
// and words. Fresh tokens = input + output + cache writes; a project's ratio is its fresh tokens per ended task against
// all tasks' (docs/overview.md, Insights). No money anywhere.

export const HOT = 1.3, MIN_TASKS = 10, ROWS = 4;
const DASH = "—";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const ZERO = { ended: 0, accepted: 0, never_ready: 0, lead: null, lead_n: 0, day_p90: null, day_n: 0, night_n: 0, rounds: 0,
  usage_n: 0, fresh: 0, input: 0, output: 0, cache_write: 0, cache_read: 0 };

export function tokens(n) {
  if (n === null || n === undefined) return DASH;
  for (const [at, letter] of [[1e9, "B"], [1e6, "M"]]) if (n >= at * 0.9995) return `${(n / at).toFixed(1)}${letter}`;
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n));
}

// "1h 15m", "7m", "45s", "2d 3h". up: rounded up (9 in 10 are within what is shown).
export function dur(ms, up = false) {
  if (ms === null || ms === undefined) return DASH;
  const round = up ? Math.ceil : Math.round;
  if (ms < 60000) return `${round(ms / 1000)}s`;
  const min = round(ms / 60000);
  if (min < 60) return `${min}m`;
  if (min < 36 * 60) return min % 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min / 60}h`;
  const h = round(ms / 3600000);
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h / 24}d`;
}

const date = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
export const dates = (from, to) => `${date(from)} – ${date(to)}`;
const percent = (part, all) => (all > 0 ? `${Math.round((part / all) * 100)}%` : DASH);

export function ago(ms) {
  const min = Math.floor(ms / 60000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`;
}

// Below the line a ratio must not read as at it.
export const times = (r) => (r < HOT && r.toFixed(1) === HOT.toFixed(1) ? `<${HOT}×` : `${r.toFixed(1)}×`);

export const keyOf = (p) => p.slug ?? p.name;

// One finding (insights.py changes) as the row draws it.
export function finding(f) {
  const n = (x) => x.toLocaleString("en-US");
  const base = { worse: f.worse, project: f.project, key: f.slug ?? f.project, kind: f.kind };
  if (f.kind === "rounds")
    return { ...base, icon: "review", title: `${f.project} review rounds`, sub: `${n(f.n_after)} ended · average per task`, before: f.before.toFixed(1), after: f.after.toFixed(1) };
  if (f.kind === "never_ready")
    return { ...base, icon: "box", title: `${f.project} tasks missing Ready`, sub: `${n(f.n_before)} vs ${n(f.n_after)} ended`,
      before: `${Math.round(f.before * 100)}%`, after: `${Math.round(f.after * 100)}%` };
  if (f.kind === "day_wait")
    return { ...base, icon: "box", title: `${f.project} daytime wait`, sub: `9 in 10 · ${n(f.n_before)} vs ${n(f.n_after)} waits`, before: dur(f.before, true), after: dur(f.after, true) };
  return { ...base, icon: "checks", title: `${f.project} merge checks`, sub: `${n(f.n_before)} vs ${n(f.n_after)} ${f.run_kind} runs`, before: dur(f.before), after: dur(f.after) };
}

// The note under the table in Tokens: {title, sub, link, to}. to: what the link does here (none: not built yet).
function tokensNote({ all, rows, data, baseline, avg, narrow }) {
  const average = avg === null ? "No overall average or shares" : `Avg. ${tokens(avg)} per task`;
  if (all.usage_n === 0) return { title: "No token usage recorded", sub: "Activity still shows your tasks", link: "Activity", to: "activity" };
  const unanswered = data.machines.filter((m) => !m.answered);
  if (unanswered.length) return { title: `${unanswered[0].name} didn't answer${unanswered.length > 1 ? ` +${unanswered.length - 1}` : ""}`, sub: "No overall average or shares", link: "Coverage" };
  const partial = data.projects.filter((p) => p.now.usage_n < p.now.ended);
  if (partial.length) {
    const p = partial.find((x) => rows.some((r) => r.key === keyOf(x))) ?? partial[0];
    const missing = p.now.ended - p.now.usage_n;
    return { title: `${p.name} · Usage missing for ${missing} task${missing === 1 ? "" : "s"}${partial.length > 1 ? ` +${partial.length - 1}` : ""}`, sub: "No overall average or shares", link: "Coverage" };
  }
  if (!baseline) return { title: "No fresh tokens in this period", sub: average, link: "Metrics" };
  const hot = rows.filter((r) => r.hot);
  const small = rows.filter((r) => r.ended < MIN_TASKS);
  const shares = (r) => `${r.name} · ${percent(r.ended, all.ended)} of tasks, ${percent(r.freshN, all.fresh)} of fresh tokens`;
  if (small.length && rows.length > 1) {
    const s = small[0];
    return { title: hot.length ? shares(hot[0]) : `No project at or above ${HOT}× average`,
      sub: `${s.name} · ${s.ended} ended, too few to compare${small.length > 1 ? ` +${small.length - 1}` : ""}`, link: "Metrics" };
  }
  if (hot.length > 1) {
    const listed = narrow ? hot.slice(0, 1) : hot;
    const more = hot.length - listed.length;
    return { title: `At least ${HOT}× · ${listed.map((r) => `${r.name} ${r.ratioText}`).join(" · ")}${more ? ` +${more}` : ""}`,
      sub: `Avg. fresh tokens per task ${tokens(avg)}`, link: "Compare" };
  }
  if (hot.length === 1) return { title: shares(hot[0]), sub: average, link: "Token breakdown", project: hot[0].key };
  if (rows.length === 1) return { title: shares(rows[0]), sub: average, link: "Token breakdown", project: rows[0].key };
  return { title: `No project at or above ${HOT}× average`, sub: `Avg. fresh tokens per task ${tokens(avg)}`, link: "Metrics" };
}

// The home screen for one period. project: the picked project's key ("": all); mode: "tokens" | "activity";
// narrow: the panel under 580.
export function home(data, { project = "", mode = "tokens", expanded = false, narrow = true } = {}) {
  const picked = project ? data.projects.find((p) => keyOf(p) === project) ?? { name: project, now: ZERO, before: ZERO } : null;
  const { now, before } = picked ?? data.total;
  const all = data.total.now;
  const scope = { name: picked ? picked.name : "All projects", key: project };
  if (now.ended === 0) return { empty: { title: picked ? `No ended tasks in ${picked.name}` : "No ended tasks", sub: `No results for ${dates(data.from, data.to)}.` }, scope };
  // The comparison group is every project, whatever is picked. Shares and ratios need all of it.
  const baseline = data.complete && all.usage_n === all.ended && all.fresh > 0;
  const avg = baseline ? all.fresh / all.ended : null;
  const listed = data.projects.filter((p) => p.now.ended > 0 && (!project || keyOf(p) === project));
  const measured = data.projects.filter((p) => p.now.usage_n > 0).length;
  const rows = listed.map((p) => {
    const whole = p.now.usage_n === p.now.ended;
    const ratio = baseline && p.now.ended >= MIN_TASKS ? p.now.fresh / p.now.ended / avg : null;
    const part = mode === "tokens" ? (baseline ? p.now.fresh / all.fresh : null) : p.now.ended / all.ended;
    return { key: keyOf(p), name: p.name, slug: p.slug, ended: p.now.ended, done: p.now.accepted, freshN: p.now.fresh,
      fresh: whole ? tokens(p.now.fresh) : DASH, per: whole ? tokens(p.now.fresh / p.now.ended) : DASH,
      part, share: part === null ? DASH : percent(part, 1), ratioText: ratio === null ? DASH : times(ratio),
      hot: ratio !== null && ratio >= HOT && measured > 1 };
  });
  const shown = expanded ? rows : rows.slice(0, ROWS);
  const found = data.findings.filter((f) => !project || (f.slug ?? f.project) === project).slice(0, 2).map(finding);
  return {
    scope,
    findings: found,
    calm: found.length ? null : `No clear change from the ${data.days} days before`,
    kpis: [
      { label: "Done", value: now.accepted.toLocaleString("en-US"), sub: `of ${now.ended.toLocaleString("en-US")} ended` },
      { label: "Median lead", value: dur(now.lead), sub: before.lead === null ? "created to done" : `was ${dur(before.lead)}` },
      { label: "Daytime wait", value: now.day_p90 === null ? DASH : `≤ ${dur(now.day_p90, true)}`,
        sub: now.day_n === 0 ? "no daytime waits" : now.day_n === 1 ? "1 task" : "9 in 10 tasks" },
    ],
    header: mode === "tokens" ? (avg === null ? "vs avg." : `vs ${tokens(avg)} avg.`) : null,
    rows: shown,
    hidden: rows.length - shown.length,
    total: rows.length,
    note: mode === "tokens" ? tokensNote({ all, rows, data, baseline, avg, narrow })
      : { title: `${now.accepted.toLocaleString("en-US")} done out of ${now.ended.toLocaleString("en-US")} ended`,
          sub: `${now.never_ready.toLocaleString("en-US")} closed before Ready`, link: "View tasks" },
    more: [
      { id: "night", title: "Waits on you at night", value: `${now.night_n.toLocaleString("en-US")} overnight` },
      { id: "missed", title: narrow ? "Missed Ready" : "Which tasks missed Ready?",
        value: `${now.never_ready.toLocaleString("en-US")} · ${percent(now.never_ready, now.ended)}${before.ended ? `, was ${percent(before.never_ready, before.ended)}` : ""}` },
    ],
  };
}

// The footer's words: which machines the numbers are from, and how fresh.
export function sources(data, { age, narrow, mac = true }) {
  const here = mac ? "This Mac" : "This machine";
  const names = data.machines.filter((m) => m.answered).map((m) => (m.here ? here : m.name));
  const missing = data.machines.filter((m) => !m.answered).map((m) => m.name);
  const words = [names.join(" + ")];
  if (missing.length) words.push(`${missing.join(", ")} didn't answer`);
  if (!narrow) words.push(`Updated ${ago(age)}`);
  return { text: words.join(" · "), whole: !missing.length };
}
