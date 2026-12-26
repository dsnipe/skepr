// Which session leads a project whose lead is one of its own (docs/projects/09-spec.md PJ-46): herdr-task marks its terminal and keeps, in
// .leads.json of the task store, the choice of projects.json the mark was made for. A choice with an entry of the same words is bound: the
// marked session leads, in whatever tab of the space it is. One without has the old rule, the tab's name. The twin of lib/hp/leads.py, read only.
// Pure: no herdr import, no file, no clock; nothing here throws.
import { parseLead, readRoot } from "./lead-icons.js";

export const MARK = "herdr.lead"; // the label on the lead's terminal, its value the project's slug
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// { <canonical lead space id>: { project, bound } } for the projects whose lead is a session of its own; the last project of a space wins, as in
// leadMarks. keptText: the text of .leads.json; missing or unreadable, nothing is bound.
export function leadSeats(jsonText, machine, keptText) {
  try {
    const root = readRoot(jsonText);
    if (!root) return {};
    let kept = null;
    try {
      kept = typeof keptText === "string" ? JSON.parse(keptText) : null;
    } catch {
      /* unreadable: the old rule */
    }
    const seats = {};
    for (const [project, p] of Object.entries(root.projects)) {
      const lead = isObject(p) ? parseLead(p.lead, root.machine, machine) : null;
      if (!lead) continue;
      const entry = isObject(kept) && Object.hasOwn(kept, project) ? kept[project] : null;
      if (lead.tab) seats[lead.space] = { project, bound: isObject(entry) && entry.lead === `${lead.space.split("/").pop()}#${lead.tab}` };
      else delete seats[lead.space];
    }
    return seats;
  } catch {
    return {};
  }
}
