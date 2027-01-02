// A task's Brief tab (SF-292), in the window's task view (mods/chat/panel.js) and the web app's: the brief as written
// and, under it, a few quiet lines. Both read the one task with `herdr-task show --json` when asked for (the lists leave
// briefs out on purpose) and hand its answer here. The "Settings" block a worker's brief ends with is not the brief.

import { outsiderOf } from "./tasks.js";

export const NO_BRIEF = "No brief: only a title";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n) => String(n).padStart(2, "0");
// "29 Dec, 14:05"; with the year once it isn't this one. By hand: the window's runtime has no Intl.
export function dateWords(at, now = Date.now()) {
  if (!(at > 0)) return "";
  const d = new Date(at);
  const year = d.getFullYear() === new Date(now).getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// A task not started yet: it has no chat, so it opens on its brief.
export const notStarted = (t) => Boolean(t) && ["todo", "queued", "scheduled"].includes(t.state) && !t.started && !t.agents?.length;

const WHO = { person: "you", assistant: "the Assistant", task: "another task's agent" };

const runsOn = (v) => (v?.agent ? [v.agent, v.model, v.effort ? `${v.effort} effort` : null].filter(Boolean).join(", ") : "");

const COUNTED = [["blocker", "blocker"], ["major", "major"], ["minor", "minor"]];
function foundWords(found) {
  if (!found) return "";
  const all = COUNTED.filter(([k]) => found[k] > 0).map(([k, word]) => `${found[k]} ${word}${found[k] > 1 ? "s" : ""}`);
  return all.length ? all.join(", ") : "nothing found";
}

const REVIEWED = ["report", "pass", "changes"];   // herdr-task's recorded rounds
const ROUND_TEXT = 300;
const short = (s) => { const one = String(s ?? "").replace(/\s+/g, " ").trim(); return one.length > ROUND_TEXT ? `${one.slice(0, ROUND_TEXT)}…` : one; };

// Who asked: herdr-task's "added_by" (not kept for older tasks), else what made it by itself.
function asked(t, now) {
  const who = t.automation ? "an automation" : t.planner?.delegated ? "the plan" : WHO[t.added_by] ?? null;
  const when = dateWords(t.created_at ?? t.created, now);
  if (!who && !when) return null;
  return who ? `Asked for by ${who}${when ? `, ${when}` : ""}` : `Added ${when}`;
}

// t: `herdr-task show --json`'s answer. -> { brief ("" when none was written), changed (words, or null),
// facts: [{ key, text, url?, artifact? }] } in the order the tab shows them; a line with nothing to say is left out.
export function briefView(t, now = Date.now()) {
  const brief = String(t?.prompt ?? "").trim();
  const facts = [];
  const add = (key, text, more) => { if (text) facts.push({ key, text, ...more }); };
  const setting = (label) => t.settings?.find((x) => x.label === label);
  const from = outsiderOf(t);
  if (from) add("outsider", `From an outsider, ${from.who}: ${t.outsider.key}. ${from.read === "yes" ? "Its agent gets that text as a quotation that allows nothing"
    : from.read === "changed" ? "It changed since you read it: press Read on it in the Plan" : "You haven't read it: press Read on it in the Plan"}`, t.outsider.url ? { url: t.outsider.url } : null);
  add("asked", asked(t, now));
  add("goal", t.goal ? `Goal: ${t.goal}` : null);
  const agent = runsOn(setting("Agent")?.value);
  add("agent", agent ? `Agent: ${agent}` : null);
  const review = setting("Review");
  const reviewer = runsOn(setting("Reviewer")?.value);
  add("reviewer", review && !review.value ? "No review" : reviewer ? `Reviewer: ${reviewer}` : null);
  add("after", t.after_refs?.length ? `Comes after ${t.after_refs.join(", ")}` : null);
  const rounds = (t.reviews ?? []).filter((r) => REVIEWED.includes(r.result));
  const of = t.review_rounds;
  if (of && (of.used || rounds.length)) add("rounds", `Review rounds: ${of.used} of ${of.of} used`);
  rounds.forEach((r, i) => {
    const words = [foundWords(r.found), short(r.text)].filter(Boolean).join(". ");
    add(`round-${i + 1}`, `Round ${r.round ?? i + 1}: ${words || "no findings given"}`);
  });
  const pr = t.pr ?? t.pr_seen;
  if (pr?.number) add("pr", `Pull request #${pr.number}`, pr.url ? { url: pr.url } : null);
  if (t.proof?.id) add("proof", `Proof: ${t.proof.title || t.proof.id}`, { artifact: t.proof.id });
  const changed = t.brief_changed_at ? `Changed after the work started, ${dateWords(t.brief_changed_at, now)}` : null;
  return { brief, changed, facts };
}
