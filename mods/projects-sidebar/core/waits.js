// What waits on the person, in three sections, oldest first, and the one line the rest folds into (SF-36). The window's
// Tasks panel (mods/tasks) and the web app's Tasks list read the same words and order, so a wait is "Answer", "Accept" or
// "Stuck" in both, with the time it has waited and its kind in a word.
// Shared core: the source is core/waits.js; bin/sync-shared copies it into the mods in lib/COPIES.
import { fit } from "./needs.js";

// The sections, in the order they show: Answer (the person's word is what's missing), Accept (ready: their yes), Stuck
// (something went wrong that only they can sort out).
export const SECTIONS = [["answer", "Answer"], ["accept", "Accept"], ["stuck", "Stuck"]];

// A wait's kind in a word. terminal: a question whose card is gone, which waits only in the agent's terminal.
// board: a move on the planner board asks for a yes; review: out of review rounds, or asks for one more; stalled: working but nothing for a long while.
const ANSWER = new Set(["question", "permission", "plan", "trust", "reply", "review", "terminal", "board"]);
export const sectionOf = (kind) => (ANSWER.has(kind) ? "answer" : kind === "ready" ? "accept" : "stuck");
const WORDS = { attention: "checks", provider: "provider", failed: "failed", planner: "plan" };
export const wordOf = (kind) => WORDS[kind] ?? kind;

// herdr-task's task_status() "needs" kind (and its reason) as a wait's kind: asks is a question unless its words say a plan,
// a permission or the trust dialog (the same standard words as core/needs.js REASONS). card: a card holds it; none: it
// waits only in the terminal.
const PLAN = "Plan to approve", TRUST = "Asks to trust this folder", PERMISSION = /^(Asks permission|(Run|Edit|Write|Read|Fetch|Search|Use)\b)/;
export function kindOfNeeds(needs, why, card = true) {
  if (needs === "asks") return !card ? "terminal" : why === PLAN ? "plan" : why === TRUST ? "trust" : PERMISSION.test(String(why ?? "")) ? "permission" : "question";
  // herdr-task's own words kinds (SF-61): a reply, its question (herdr-task ask), a review round.
  if (needs === "reply" || needs === "question" || needs === "review" || needs === "board") return needs;
  return needs === "attention" || needs === "provider" || needs === "stopped" || needs === "planner" ? needs : "stalled";
}

// What the card a reply, question or review row opens says (SF-61), the window's and the web's: ref its task, kind the
// row's, w herdr-task show's waits[0] ({ text?, source?, suggest?, rounds?, findings? }; null while it isn't read),
// said the row's words (show's why). Never only "It waits for your reply." while something is known: the worker's words,
// then the row's.
export const GENERIC = "It waits for your reply.";
// A review card's rule, said on the card: a yes needs a round (SF-75), and "accept as it is" has nothing to accept.
export const ROUND_RULE = "ready needs a reviewed final commit: only One more round lets it finish.";
// A round only for a short whole-string yes (SF-75): every word is one of a small set of agreeing or round words, and at
// least one agrees or names a round ("yes", "ok, go ahead", "yes please", "add one more round", "another"). One word
// outside it ("no", "ready", "what", "more detail") and the words go to the worker as typed, so no round is spent on a
// question and none of the person's words are dropped. The suggested chip is the person's own tap: its words count when
// the part before a parenthesis, colon or dash is such a yes and names a round ("Yes, add one more round (no new Majors
// expected)"; not "OK (no more rounds)" or "Yes: ready as it is"). Python's answers.py round_answer is the same rule.
const FILL = new Set(["yes", "yep", "yeah", "yup", "ok", "okay", "sure", "please", "do", "it", "go", "ahead", "add", "give", "one", "1", "a", "more", "another", "review", "round", "thanks", "thank", "you"]);
const AGREE = new Set(["yes", "yep", "yeah", "yup", "ok", "okay", "sure", "please", "do", "go"]);
const tokens = (s) => String(s ?? "").toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const namesRound = (t) => t.includes("round") || t.includes("another") || (t.some((w) => w === "one" || w === "1") && t.includes("more")) || (t.some((w) => w === "add" || w === "give") && t.some((w) => w === "one" || w === "1" || w === "a"));
// a question is never a yes: "another round?" goes to the worker as words
const isYes = (t) => t.length > 0 && t.every((w) => FILL.has(w)) && (t.some((w) => AGREE.has(w)) || namesRound(t));
export const roundAnswer = (text, suggest = null) => {
  const s = String(text ?? "");
  if (!/\?\s*$/.test(s) && isYes(tokens(s))) return "round";
  const head = tokens(s.split(/[(:—–.]| - /)[0]);
  return suggest != null && s === suggest && isYes(head) && namesRound(head) ? "round" : "words";
};
// Whether a card's words are a round's: only a wait that asks for one (want review-more), never a plain question.
export const asksRound = (w) => w?.want === "review-more";
export const WITHOUT_ROUND = " (The person added no review round: ready still refuses a final commit nobody reviewed. Don't say ready; ask again with herdr-task ask --want review-more if you need one.)";
export const withRule = (text) => String(text).trimEnd() + WITHOUT_ROUND;
export function cardSays(ref, kind, w, said) {
  const review = kind === "review";
  const found = review && w?.findings ? fit(w.findings, FINDINGS_MAX) : "";
  return {
    rule: review && asksRound(w) ? ROUND_RULE : "",
    head: review ? `${ref} used all its review rounds${w?.rounds ? ` (${w.rounds.of})` : ""}.` : "",
    findings: found ? `Last round: ${found}` : "",
    text: w?.text || said || (review ? "" : GENERIC),
    from: w?.source ? `Sent ${w.source}` : "",
    suggest: w?.suggest ?? "",
    chip: w?.suggest ? `Send "${fit(w.suggest, CHIP_MAX)}"` : "",   // the tap sends all of suggest
    // the person sends only words they can read: a chip a narrow column would cut has them all above it
    whole: (w?.suggest?.length ?? 0) > CHIP_WHOLE ? `Suggested answer: ${w.suggest}` : "",
  };
}
const FINDINGS_MAX = 200;   // one or two lines on a card
const CHIP_MAX = 60;
const CHIP_WHOLE = 30;      // what a chip in the side column shows uncut
// What a board row's card offers, by what the move asked (task.planner.ask.kind): the yes (null: a send-back's words go
// in its box instead) and the no, which puts the card back.
const BOARD = { start: ["Start", "Keep"], accept: ["Accept", "Keep in review"], cancel: ["Cancel task", "Keep"], reopen: ["Reopen", "Keep done"],
  stop: ["Stop and move to To do", "Keep working"], sendback: [null, "Keep in review"],
  moved: ["Put it back", "Leave it there"], opened: ["Open the issue too", "Leave it closed"], public: ["Go on writing", "Never write there"] };
// buttons: the question's own answers ([{ id, label }], the first is the main one; "closed", SF-327), which take the place
// of the yes and the no; else null. An id goes back as it is (herdr-task plan --answer).
export function boardSays(ask) {
  const [yes, no] = BOARD[ask?.kind] ?? [];
  return { text: ask?.text ?? "", yes: yes ?? null, no: no ?? "Keep", note: ask?.kind === "sendback", buttons: ask?.choices?.length ? ask.choices : null };
}

// The waits whose card has words and a reply box (SF-61), not a hook's card: kindOfNeeds()'s.
export const WORDS_KINDS = ["reply", "question", "review"];

// How long something has waited, as the rows say it: "<1 m", "35 m", "2 h 10 m", "1 d 3 h" (never seconds).
export function waited(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1 m";
  if (m < 60) return `${m} m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} m` : `${h} h`;
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${Math.floor(h / 24)} d`;
}

// A row's end: its kind and how long it has waited ("question · 35 m"); no time known: the kind alone.
export const waitText = (kind, since, now = Date.now()) => [wordOf(kind), since ? waited(now - since) : null].filter(Boolean).join(" · ");

// The heading's count and its oldest wait: "5 wait · oldest 2 h 10 m" ("1 waits"). sinces: when each began (ms; 0 or none: unknown).
export function headLine(sinces, now = Date.now()) {
  if (!sinces.length) return "";
  const known = sinces.filter((x) => x > 0);
  return `${sinces.length} ${sinces.length === 1 ? "waits" : "wait"}${known.length ? ` · oldest ${waited(now - Math.min(...known))}` : ""}`;
}

// Items [{ kind, since, key?, unblocks?, ... }] in their sections; in each, what holds other tasks up first (SF-39), else
// oldest first (an unknown time last, ties by key); empty sections left out.
export function inSections(items) {
  const key = (x) => String(x.key ?? "");
  const old = (x) => (x.since > 0 ? x.since : Infinity);
  return SECTIONS.map(([id, label]) => ({ id, label, items: items.filter((x) => sectionOf(x.kind) === id)
    .sort((a, b) => (b.unblocks > 0) - (a.unblocks > 0) || (old(a) === old(b) ? (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) : old(a) - old(b))) })).filter((s) => s.items.length);
}

// The folded line under them: "Working 6 · Queued 7 · Done today 12". parts: [[word, count]], empty ones left out.
export const foldLine = (parts) => parts.filter(([, n]) => n > 0).map(([word, n]) => `${word} ${n}`).join(" · ");
