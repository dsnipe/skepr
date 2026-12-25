// Who a session is, the same everywhere (SF-184): first its role, bolder, then in grey what it is on. No bold word: no role.
// Where a role is known from: Assistant and Reviewer from the core label herdr.role, Worker from herdr.task (it has a task), Lead
// from the project's file, read by the left panel, which tells the other mods who the leads are (LEADS).
// The person's own role comes into roleOf() too, from a label of its own: a session with herdr.role gets no name by its topic
// (core/tab-names.js topicOf), so it can't be that one.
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

// The role of a session, or null. k: its terminals() record; lead: it leads a project; waiting: an Assistant's chat with no
// session yet (k is null then).
export function roleOf(k, { lead = false, waiting = false } = {}) {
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
