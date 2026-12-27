// The icon of each project's lead space, from the text of ~/.config/herdr-projects/projects.json.
// Pure: no imports, no file, no clock; it never throws and never writes.
// Contract: docs/projects/sidebar-contract.md in the herdr-projects repository (HP-12); this mod is part of that repository.

const MAX_UNITS = 1048576; // 1 MiB of UTF-16 code units, what .length counts
const DEFAULT_ICON = "⭐";

const isText = (v) => typeof v === "string" && v !== "";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// "<machine>/<space id>" for a lead; a lead with a "/" is already canonical.
export function canonical(lead, fileMachine, machine) {
  if (lead.includes("/")) return lead;
  const m = isText(fileMachine) ? fileMachine : machine;
  return isText(m) ? `${m}/${lead}` : null;
}

// A project's `lead` value: { space: <canonical space id>, tab: <name> | null } or null when it is unusable.
// A bare id is a space; "tab:<space>#<tab name>" is a tab of that space (name trimmed and NFC-normalised, HP-17).
export function parseLead(lead, fileMachine, machine) {
  if (!isText(lead)) return null;
  let ref = lead;
  let tab = null;
  if (ref.startsWith("tab:")) {
    const rest = ref.slice(4);
    const at = rest.indexOf("#");
    if (at < 0) return null;
    ref = rest.slice(0, at);
    tab = rest.slice(at + 1).trim().normalize("NFC");
    if (!tab || !ref) return null;
  }
  const space = canonical(ref, fileMachine, machine);
  return space ? { space, tab } : null;
}

// The canonical id of a sidebar row: a local space id is qualified with the local core name.
export function leadKey(spaceId, coreName) {
  if (typeof spaceId !== "string" || spaceId === "") return null;
  if (spaceId.includes("/")) return spaceId;
  return isText(coreName) ? `${coreName}/${spaceId}` : null;
}

// The parsed file, or null when it is unusable (the checks of contract section 2, steps 1-2). Shared with project-groups.js.
export function readRoot(jsonText) {
  if (typeof jsonText !== "string" || jsonText.length > MAX_UNITS || jsonText.trim() === "") return null;
  const root = JSON.parse(jsonText);
  return isObject(root) && root.version === 1 && isObject(root.projects) ? root : null;
}

export function leadIcons(jsonText, machine) {
  try {
    const root = readRoot(jsonText);
    if (!root) return {};
    const result = {};
    for (const project of Object.values(root.projects)) {
      if (!isObject(project)) continue;
      const lead = parseLead(project.lead, root.machine, machine);
      if (lead) result[lead.space] = isText(project.icon) ? project.icon : DEFAULT_ICON;
    }
    return result;
  } catch {
    return {};
  }
}

// Which projects chose their icon themselves: { spaces: { "<canonical lead space id>": true }, projects: { <project>: true } }. The
// others show the lead's sign (lib/lead-sign.js) in the window. Same rules as leadIcons.
export function ownIcons(jsonText, machine) {
  const none = { spaces: {}, projects: {} };
  try {
    const root = readRoot(jsonText);
    if (!root) return none;
    const { spaces, projects } = none;
    for (const [slug, project] of Object.entries(root.projects)) {
      if (!isObject(project)) continue;
      const own = isText(project.icon), lead = parseLead(project.lead, root.machine, machine);
      if (own) projects[slug] = true;
      if (lead && own) spaces[lead.space] = true;
      else if (lead) delete spaces[lead.space]; // the last project of a space wins, as in leadIcons
    }
    return { spaces, projects };
  } catch {
    return { spaces: {}, projects: {} };
  }
}

// What the window marks: { "<canonical lead space id>": { tab: <name> | null, icon } }. A bare lead marks its space's row,
// a tab lead the row of that tab (sidebar contract section 8). Same rules and fallback as leadIcons.
export function leadMarks(jsonText, machine) {
  try {
    const root = readRoot(jsonText);
    if (!root) return {};
    const result = {};
    for (const project of Object.values(root.projects)) {
      if (!isObject(project)) continue;
      const lead = parseLead(project.lead, root.machine, machine);
      if (lead) result[lead.space] = { tab: lead.tab, icon: isText(project.icon) ? project.icon : DEFAULT_ICON };
    }
    return result;
  } catch {
    return {};
  }
}
