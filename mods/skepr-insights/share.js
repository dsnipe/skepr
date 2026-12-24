// Export JSON and Share as artifact (SF-113): one set of aggregates, built from the numbers the tab shows.
// Pure. Only what is listed here goes out: project names, counts, token sums, the period and what is missing.
// Never a task's title, id, folder, a prompt, a log, or a machine's error.

import { tokens, dates, keyOf } from "./model.js";

export const VERSION = 7;

const row = (name, now) => ({
  name, ended: now.ended, done: now.accepted, closedBeforeReady: now.never_ready, usageRecorded: now.usage_n,
  // a sum over tasks without usage is not the project's usage
  freshTokens: now.usage_n === now.ended ? now.fresh : null,
});

// data: `stats --insights`; project: the picked key ("": all); at: when it was read; stale: a newer read failed.
export function exportData(data, { project = "", mode = "tokens", at = data.at, stale = false } = {}) {
  const one = project ? data.projects.find((p) => keyOf(p) === project) : null;
  const projects = (one ? [one] : data.projects.filter((p) => p.now.ended > 0)).map((p) => row(p.name, p.now));
  const all = row("", one ? one.now : data.total.now);
  delete all.name;
  const machines = data.machines.map((m) => ({ name: m.here ? "This machine" : m.name, answered: m.answered }));
  const gaps = machines.filter((m) => !m.answered).map((m) => `${m.name} didn't answer: its tasks are missing`);
  for (const p of projects) {
    if (p.usageRecorded < p.ended) gaps.push(`${p.name}: usage missing for ${p.ended - p.usageRecorded} of ${p.ended} ended tasks`);
  }
  if (stale) gaps.push("The last refresh failed: these numbers are older");
  return {
    version: VERSION,
    period: [data.from, data.to],
    days: data.days,
    timeZone: data.tz,
    asOf: new Date(at).toISOString(),
    mode,
    scope: one ? one.name : "all",
    ...all,
    reviewersIncluded: false,
    coverage: { complete: data.complete, machines },
    gaps,
    projects,
  };
}

export const fileName = (out) => `insights-${out.period[1]}-${out.days}d`;

export const title = (out) => `Insights · ${dates(...out.period)}${out.scope === "all" ? "" : ` · ${out.scope}`}`;

// Markdown in a name stays words.
const plain = (s) => String(s).replace(/([\\`*_\[\]<>|])/g, "\\$1");
const amount = (n) => (n === null ? "—" : tokens(n));
const count = (n) => n.toLocaleString("en-US");

// The artifact: a recipe made from the export alone.
export function recipe(out) {
  const blocks = [
    { type: "text", md: `${dates(...out.period)} (${out.timeZone}), ${out.scope === "all" ? "all projects" : plain(out.scope)}. **${count(out.done)} done** of ${count(out.ended)} ended; fresh tokens: ${amount(out.freshTokens)}.` },
    { type: "table", columns: ["Project", ...["Ended", "Done", "Closed before Ready", "With usage", "Fresh tokens"].map((label) => ({ label, align: "right" }))],
      rows: out.projects.map((p) => [plain(p.name), count(p.ended), count(p.done), count(p.closedBeforeReady), count(p.usageRecorded), amount(p.freshTokens)]) },
  ];
  if (out.gaps.length) blocks.push({ type: "callout", tone: "warn", title: "Gaps", md: out.gaps.map((g) => `- ${plain(g)}`).join("\n") });
  blocks.push({ type: "text", md: `Fresh tokens are input, output and cache writes of task agents; reviewers are excluded. Snapshot as of ${out.asOf.slice(0, 16).replace("T", " ")} UTC.` });
  return { recipe: 1, blocks };
}
