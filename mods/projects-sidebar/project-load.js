// Which project a task belongs to (SF-36), for the Tasks panel's project lines and scope menu (panel-summary.js).
// A project is what projects.json says (the Projects add-on: its lead space and members; the folders it recorded for them).
// Pure: no herdr import, no file, no clock; nothing here throws.
// Shared: the source is lib/project-load.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { parseLead, readRoot } from "./lead-icons.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const bare = (id) => (typeof id === "string" && id !== "" ? id.slice(id.lastIndexOf("/") + 1) : null);

// The projects of a projects.json text, in its order: [{ slug, title, spaces: Set of bare space ids, folders: Set }]. [] when
// the file is unusable. A project's spaces: its lead space (a tab lead's space too) and its members; its folders: what the
// file recorded for those spaces ("folders": space id -> folder), so a task of a folder whose space is closed still counts.
let lastText = null, last = [];
export function projectsOf(jsonText) {
  if (jsonText === lastText) return last;
  lastText = jsonText;
  last = [];
  try {
    const root = readRoot(jsonText);
    if (!root) return last;
    const folders = isObject(root.folders) ? root.folders : {};
    for (const [slug, p] of Object.entries(root.projects)) {
      if (!isObject(p)) continue;
      const ids = [...(Array.isArray(p.members) ? p.members : [])];
      const lead = parseLead(p.lead, root.machine, "-");
      if (lead) ids.push(lead.space);
      const spaces = new Set(ids.map(bare).filter(Boolean));
      const places = new Set();
      for (const id of ids) {
        const f = folders[id] ?? folders[bare(id)];
        if (typeof f === "string" && f !== "") places.add(f);
      }
      last.push({ slug, title: typeof p.title === "string" && p.title !== "" ? p.title : slug, spaces, folders: places });
    }
  } catch {
    last = [];
  }
  return last;
}

// The project a worker belongs to (its slug) or null: by the space that started its task, else by its list's folder.
export function projectOf(projects, { space, folder }) {
  const id = bare(space);
  return (id && projects.find((p) => p.spaces.has(id))?.slug) ?? (folder && projects.find((p) => p.folders.has(folder))?.slug) ?? null;
}
