// Made-up numbers in the shape of `herdr-task stats --insights` (mods/tasks/bin/herdr_task/insights.py), for the
// Insights panel's test and its pictures (docs/overview/make-pictures/insights.ts). No real project or task.
export const HOUR = 3600000;
export const AT = new Date(2026, 11, 18, 17, 0).getTime();
const M = 60000;

const figures = (over: Record<string, number | null>) => ({
  ended: 0, accepted: 0, never_ready: 0, lead: 75 * M, lead_n: 0, day_p90: Math.round(20.2 * M), day_n: 100, night_n: 0,
  rounds: 0, usage_n: 0, fresh: 0, input: 0, output: 0, cache_write: 0, cache_read: 0, bins: [0, 0, 0, 0, 0] as any,
  waits: { day: { n: 0, median: null }, evening: { n: 0, median: null }, night: { n: 0, median: null } } as any, day_buckets: null as any, ...over,
});

// fixtures.json of the design: Atlas's review rounds before and now, its tokens a task, and the period's waits.
const ATLAS_BINS = { now: [0, 58, 51, 42, 13], before: [60, 36, 31, 17, 0] };
const ATLAS_TASK = { input: 178000, output: 32000, cache_write: 80000, cache_read: 12000000 };
const WAITS = { day: { n: 490, median: 8 * M }, evening: { n: 60, median: 47 * M }, night: { n: 91, median: 513 * M } };
const DAY_BUCKETS = { edge: 21 * M, counts: [282, 159, 49] };

const TITLES = ["Restore a missing preview", "Merge duplicate task events", "Split the integration suite", "Retry failed uploads",
  "Sync workspace names", "Retry an interrupted build", "Refresh search labels", "Index large workspaces"];

// Made-up tasks behind the drill-downs: per project its closed-before-Ready ones first, Atlas's rounds as above.
function tasks() {
  const out: any[] = [];
  PROJECTS.forEach(([name, ended, , , missed], p) => {
    const rounds = name === "Atlas" ? ATLAS_BINS.now.flatMap((n, i) => Array(n).fill(i === 4 ? 5 : i)).reverse() : Array(ended).fill(1);
    for (let i = 0; i < ended; i++) {
      out.push({ ref: `${name.slice(0, 2).toUpperCase()}-${3000 + i}`, folder: `/w/${name.toLowerCase()}`, machine: p === 1 ? "Mac mini" : null,
        project: name, title: TITLES[(i + p) % TITLES.length], model: "claude-sonnet-5-5", rounds: rounds[i], missed: i >= ended - missed });
    }
  });
  return out;
}

const PROJECTS: [string, number, number, number, number, number][] = [
  // slug, ended, accepted, fresh tokens, closed before Ready, ready overnight
  ["Skepr", 314, 307, 51182000, 7, 40],
  ["Atlas", 164, 158, 47560000, 6, 30],
  ["Studio", 112, 109, 16240000, 3, 13],
  ["Relay", 70, 67, 6230000, 3, 8],
];

// changed: by slug, the figures of this period to change (the totals follow).
export function sample(changed: Record<string, Record<string, number>> = {}) {
  const projects = PROJECTS.map(([name, ended, accepted, fresh, never_ready, night_n]) => {
    const slug = name.toLowerCase();
    const atlas = name === "Atlas";
    const each = atlas ? Object.fromEntries(Object.entries(ATLAS_TASK).map(([k, v]) => [k, v * ended])) : {};
    const bins = atlas ? ATLAS_BINS.now : [0, ended, 0, 0, 0];
    const was = atlas ? ATLAS_BINS.before : [0, ended, 0, 0, 0];
    const sum = (b: number[]) => b.reduce((a, n, i) => a + n * i, 0);
    return {
      name, slug,
      now: figures({ ended, accepted, fresh, never_ready, night_n, usage_n: ended, ...each, bins: bins as any, rounds: sum(bins),
        waits: { day: { n: ended - night_n - 5, median: 8 * M }, evening: { n: 5, median: 47 * M }, night: { n: night_n, median: 513 * M } } as any,
        day_buckets: DAY_BUCKETS as any, ...changed[slug] }),
      before: figures({ ended: atlas ? 144 : ended, accepted: atlas ? 139 : accepted, fresh, never_ready: Math.round(ended * 0.04),
        lead: 81 * M, usage_n: ended, bins: was as any, rounds: sum(was) }),
    };
  });
  const sum = (side: "now" | "before") => {
    const out = figures({});
    for (const key of ["ended", "accepted", "never_ready", "night_n", "usage_n", "fresh"] as const) out[key] = projects.reduce((a, p) => a + (p[side][key] as number), 0);
    if (side === "now") Object.assign(out, { waits: WAITS, day_buckets: DAY_BUCKETS });
    return out;
  };
  const total = { now: sum("now"), before: { ...sum("before"), lead: 81 * M } };
  return {
    days: 30, since: AT - 30 * 24 * HOUR, until: AT, at: AT, from: "2026-11-19", to: "2026-12-18", tz: "Europe/Lisbon",
    machines: [{ name: "here", here: true, answered: true }, { name: "Mac mini", here: false, answered: true }],
    tasks: tasks(), night: Array.from({ length: 91 }, (_, i) => ({ ref: `SH-${4000 + i}`, folder: "/w/skepr", machine: null, project: i < 30 ? "Atlas" : "Skepr" })),
    complete: true, note: null as string | null, total, projects, checks: { n: 144, median: 7 * M },
    findings: [
      { kind: "rounds", project: "Atlas", slug: "atlas", before: 1.0, after: 2.1, n_before: 144, n_after: 164, worse: true, size: 1.1 },
      { kind: "checks", project: "Skepr", slug: "skepr", before: 18 * M, after: 7 * M, n_before: 139, n_after: 144, worse: false, size: 0.6, run_kind: "full" },
    ] as any[],
  };
}
