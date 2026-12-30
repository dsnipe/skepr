// Who a session is, the same everywhere (SF-184): first its role, bolder, then in grey what it is on. No bold word: no role.
// Where a role is known from: Assistant and Reviewer from the core label herdr.role, Worker from herdr.task (it has a task), Lead
// from the project's file, read by the left panel, which tells the other mods who the leads are (LEADS).
// A role the person gave ("Designer", SF-186) comes from a label of its own, OWN: a session with herdr.role gets no name by its
// topic (core/tab-names.js topicOf), so it can't be that one. It counts only where there is no role from above.
// herdr-task tells a session the same role (mods/tasks/bin/herdr_task/who.py): core/roles.cases.json holds both to one rule.
// Pure: no file, no clock; nothing here throws.
// Shared core: the source is core/roles.js; bin/sync-shared copies it into the mods in lib/COPIES. lib/who-name.js draws it.
import { cleanName, givenName, tabName, topicOf } from "./tab-names.js";

export const ROLE = Object.freeze({ assistant: "Assistant", lead: "Lead", worker: "Worker", reviewer: "Reviewer" });
const BOTH = " · ";

// Shared state: the leads' sessions by address (mods/projects-sidebar writes it). An Assistant that leads its project and has
// not started yet has no address: its tab's id stands for it.
export const LEADS = "projects-sidebar.leads";
export const leads = (list, k, tab = null) => Array.isArray(list) && list.includes(k?.address ?? tab);

const isAssistant = (k) => k?.labels?.["herdr.role"] === "coordinator" || k?.template === "assistant" || k?.template === "coordinator";

// The person's own role: its label, what it is for (one line, optional; the label carries it, so another machine's session has it
// too), and how long each may be.
export const OWN = "herdr.own-role", OWN_ABOUT = "herdr.own-role.about";
export const MAX_ROLE = 40, MAX_ABOUT = 200;

// One line, no control or invisible characters (a joiner inside an emoji stays), and no < >: it goes into a line an agent reads.
const line = (s, max) => {
  const plain = String(s ?? "").replace(/(?!\u{200d})\p{Cf}/gu, "").replace(/[<>\s\p{Cc}]+/gu, " ").replace(/^[\s\u{200d}]+/u, "");
  return [...plain].slice(0, max).join("").replace(/[\s\u{200d}]+$/u, "");
};
export const cleanRole = (s) => line(s, MAX_ROLE);
export const cleanAbout = (s) => line(s, MAX_ABOUT);

// A built-in role's word can't be given: "Lead", "assistant", "Assistant · Lead".
export const isBuiltIn = (name) => cleanRole(name).toLowerCase().split(BOTH.trim()).some((w) => Object.keys(ROLE).includes(w.trim()));

// The role the person gave a session, or null.
export function ownRole(k) {
  const name = cleanRole(k?.labels?.[OWN]);
  return name && !isBuiltIn(name) ? name : null;
}

// The role of a session, or null. k: its terminals() record; lead: it leads a project; waiting: an Assistant's chat with no
// session yet (k is null then).
export const roleOf = (k, how) => builtInRole(k, how) ?? ownRole(k);

// The same without the person's own: a session that has one of these can't be given a role.
export function builtInRole(k, { lead = false, waiting = false } = {}) {
  if (waiting || isAssistant(k)) return lead ? ROLE.assistant + BOTH + ROLE.lead : ROLE.assistant;
  const label = k?.labels?.["herdr.role"];
  if (label === "reviewer") return ROLE.reviewer;
  if (lead) return ROLE.lead;
  return !label && k?.labels?.["herdr.task"] ? ROLE.worker : null; // a helper has a task's label and no role
}

// A name that only says the role again ("Lead" of a Lead, either half of "Assistant · Lead").
const repeats = (role, name) => [role, ...role.split(BOTH)].some((r) => r.toLowerCase() === name.toLowerCase());

// { role, on }: the role or null, and what the session is on: the name given to it, else its topic (topics: false when the
// person turned those off), else a worker's or a reviewer's own name or task. With a role `on` can be null, and never says the
// role again; without one it is the name a tab shows. name: the tab's, only for the session the tab is named for (ownerOf).
export function whoIs(k, { lead = false, waiting = false, name = null, program = null, topics = true } = {}) {
  const role = roleOf(k, { lead, waiting }), topic = topics ? topicOf(k) : null;
  if (!role) return { role, on: tabName(name, program, topic) };
  const own = role === ROLE.worker || role === ROLE.reviewer ? [cleanName(k?.name), cleanName(k?.labels?.["herdr.task"])] : [];
  return { role, on: [givenName(name), topic, ...own].find((n) => n && !repeats(role, n)) ?? null };
}

// Which of a tab's sessions (records, in pane order) the tab is named for: its Assistant, else the first.
export const ownerOf = (sessions) => sessions.find(isAssistant) ?? sessions[0] ?? null;

// What a list of several sessions calls one (the search), so two Assistants are told apart: whose it is, from the wide to
// the narrow, the role last. { project, sep, name, label }: project and sep are drawn quieter and are cut first; name
// (the space and the role) never is; label is the whole of it. A lead is "Project A · Lead", wherever it sits; a session
// without a role goes by what it is on (its tab's name). A space named as its project isn't said twice. quiet: the space
// of a lead, for the quiet line under it (null: already said, or not a lead).
export function sessionName({ role = null, project = null, space = null, on = null } = {}) {
  const lead = Boolean(project) && (role === ROLE.lead || role === ROLE.assistant + BOTH + ROLE.lead);
  const same = Boolean(project && space) && project.trim().toLowerCase() === space.trim().toLowerCase();
  const name = lead ? ROLE.lead : [space, role ?? on ?? "Agent"].filter(Boolean).join(BOTH);
  const head = !project || (!lead && same) ? null : project;
  const sep = lead ? BOTH : " › ";
  return { project: head, sep: head ? sep : "", name, label: head ? head + sep + name : name, quiet: lead && !same ? space ?? null : null };
}

// What such a session is called whole (the search puts an exact one on top): its label, its name, what it is on. A bare
// role, or the program's name an unnamed tab shows, names many sessions, so it is not one.
export function wholeNames({ label, name }, on = null, program = null) {
  const bare = [ROLE.assistant, ROLE.lead, ROLE.worker, ROLE.reviewer, ROLE.assistant + BOTH + ROLE.lead, "Terminal", "Agent"];
  const own = String(program ?? "").toLowerCase();
  return [label, name, on].filter((n) => n && !bare.includes(n) && n.toLowerCase() !== own);
}
