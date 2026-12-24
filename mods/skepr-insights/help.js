// What Insights' Metrics, Coverage and All stats screens say (SF-113). Pure, like model.js and detail.js: it
// words what `herdr-task stats --insights` counted.

import { dates, keyOf, HOT, MIN_TASKS, ago, ZERO } from "./model.js";
import { lineOf } from "./compare.js";

const num = (n) => n.toLocaleString("en-US");
const tasks = (n) => `${num(n)} ${n === 1 ? "task" : "tasks"}`;
// The picked project, one with no tasks included (never every project in its place); null: none picked.
export const picked = (data, key) => (key ? data.projects.find((p) => keyOf(p) === key) ?? { name: key, slug: key, now: ZERO, before: ZERO } : null);
const hereName = (m, mac) => (m.here ? (mac ? "This Mac" : "This machine") : m.name);

export function metrics(data, key = "") {
  const p = picked(data, key);
  const now = p ? p.now : data.total.now;
  const item = (id, title, text) => ({ id, title, text });
  return {
    title: "How metrics are counted",
    sub: `${dates(data.from, data.to)} · ${p ? p.name : "All projects"}`,
    items: [
      item("ended", `Ended · ${num(now.ended)}`, "Finished tasks, those closed before Ready too. Tasks still open are left out. Deleted tasks are gone from the lists, so they can't be counted."),
      item("done", `Done · ${num(now.accepted)}`, `Tasks you accepted. ${num(now.never_ready)} of the ended ones closed before reaching Ready.`),
      item("fresh", "Fresh tokens", "Input, output and cache writes. Cache reads are listed apart, in a project's details."),
      item("usage", "Whose usage counts", "Task agents only, with Claude Code's subagents. Reviewers and Codex subagents are not counted."),
      item("per", "Per task", "A project's fresh tokens divided by its ended tasks. The average does the same over every project. A missing value is a dash."),
      item("models", "Models", "A task belongs to the model that wrote most of its main agent's output; subagents don't decide it, though their tokens count. Its fresh tokens, times and waits are medians over the tasks, not averages; review rounds are an average. Under 10 is not ranked."),
      item("change", "Before & after", "Two equal runs of days inside the period, the picked day counted as after. It shows what differs, not what caused it."),
      item("hot", `${HOT}× and ${MIN_TASKS} tasks`, `A project is marked at ${HOT}× the average or more, with ${MIN_TASKS} or more ended tasks. A smaller one counts in the totals but is not ranked.`),
      item("changes", "Changes worth a look", `Against the ${data.days} days before, with ${MIN_TASKS} or more on each side. Times must move by a tenth and 2 minutes, review rounds by a tenth, missed Ready by 5 points.`),
      item("times", "Times and periods", `Whole local days (${data.tz}). Daytime is 08:00 to 20:00, evening to 23:00, night to 08:00, by when a task said Ready. "9 in 10" is one rule on every screen.`),
    ],
  };
}

// Always every project: the shares and ratios are against all of them. age: how old the read is (ms).
export function coverage(data, { age = 0, mac = true } = {}) {
  const all = data.total.now;
  const rows = data.projects.filter((p) => p.now.ended > 0).map((p) => ({
    key: keyOf(p), name: p.name, slug: p.slug, text: `${num(p.now.usage_n)} of ${num(p.now.ended)}`, short: p.now.usage_n < p.now.ended,
  }));
  const lost = data.projects.filter((p) => p.now.usage_n < p.now.ended);
  const silent = data.machines.filter((m) => !m.answered);
  const notes = [];
  if (silent.length) {
    notes.push({ title: `${silent.map((m) => m.name).join(", ")} didn't answer`,
      text: "Its tasks are missing from every number here. Shares and comparisons wait for it." });
  }
  if (lost.length) {
    const n = all.ended - all.usage_n;
    const have = n === 1 ? "has" : "have";
    notes.push({ title: lost.length === 1 ? `${num(n)} ${lost[0].name} ${n === 1 ? "task" : "tasks"} ${have} no usage data` : `${tasks(n)} in ${lost.length} projects ${have} no usage data`,
      text: "Totals of the other projects are available. Usage shares and comparisons need usage for every task of every project." });
  }
  if (!notes.length) notes.push({ title: all.ended ? "Every ended task has usage data" : "No ended tasks in this period", text: "Deleted tasks are not visible, so they can't be counted." });
  return {
    title: "Data coverage",
    sub: `${num(all.ended)} ended · ${num(all.usage_n)} with recorded usage`,
    rows, notes,
    machines: data.machines.map((m) => ({ name: hereName(m, mac), text: m.answered ? `Updated ${ago(age)}` : "Didn't answer", short: !m.answered })),
  };
}

// The project the Reviews topic opens: the picked one; else the one with a rounds finding; else the most
// rounds a task on average (ended tasks only).
export function reviewsProject(data, key = "") {
  if (key) return key;
  const found = data.findings.find((f) => f.kind === "rounds");
  if (found) return found.slug ?? found.project;
  const ran = data.projects.filter((p) => p.now.ended > 0);
  const avg = (p) => p.now.rounds / p.now.ended;
  const best = ran.reduce((a, p) => (a && avg(a) >= avg(p) ? a : p), null);
  return best ? keyOf(best) : "";
}

// Every topic, whether or not it has a finding. to: the screen it opens ("home": the first screen); null: not
// built yet (drawn faint).
export function topics(data, key = "") {
  const p = picked(data, key);
  const now = p ? p.now : data.total.now;
  const reviews = reviewsProject(data, key);
  const listed = data.projects.filter((x) => x.now.ended > 0).length;
  const topic = (id, title, sub, value, to, project = key) => ({ id, title, sub, value, to, project });
  const out = [
    topic("projects", "Projects", "Activity and fresh tokens", `${listed} ${listed === 1 ? "project" : "projects"}`, "home"),
    topic("models", "Models", "Shared projects, outcomes and tokens", "Compare", "models"),
    topic("tasks", "Tasks", "Closed before Ready", `${num(now.never_ready)} missed`, "missed"),
    topic("reviews", "Reviews", "Rounds and examples by project", picked(data, reviews)?.name ?? "—", reviews ? "reviews" : null, reviews),
    topic("waits", "Waits on you", "By time of day", `${num(now.night_n)} at night`, "waits"),
  ];
  // only when run times were recorded
  if (lineOf(data, key)) out.push(topic("pipeline", "Pipeline", "Merge checks", "Run times", "pipeline"));
  return { title: "All stats", sub: `${dates(data.from, data.to)} · ${tasks(now.ended)} ended`, topics: out };
}
