// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// The sidebar's settings: ~/.config/herdr-projects/sidebar.json, a file of the person's (docs/projects/sidebar-contract.md section 10).
// Not mod.json: that is code, and `shepherdr update` puts it back (Q-43). Pure: no herdr import; views/spaces.js reads the
// file with projects.json and gives the text here. lib/hp/sidebar.py is the Python twin (`hp doctor`).

const MAX_UNITS = 1048576; // as for projects.json: longer than 1 MiB is not read
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// `combined` is read by the lists view: tabs, or spaces above agents. `show_lead_tab_in_space`: a tab lead's row under its
// space too (dimmed), not only as the project's header. `flat_projects`: a project of two or more spaces is drawn as a region
// in its colour with its spaces flush, not as an indented group (SB-51). `project_scope`: with flat_projects, a strip of project chips
// above the spaces picks one project and folds the others (SB-52). `machine_tags`: with two or more machines, a space of another
// machine gets a dim tag with the machine's name and the machine's header row goes (SB-57). Every setting is true or false.
export const DEFAULTS = Object.freeze({
  combined: true,
  flat_projects: false,
  machine_tags: false,
  project_scope: false,
  show_lead_tab_in_space: false,
});

// The object `given` over the defaults; what does not fit keeps its default and is named in `problems`.
function merge(given, problems) {
  const result = { ...DEFAULTS };
  for (const [key, value] of Object.entries(given)) {
    if (!Object.hasOwn(DEFAULTS, key)) problems.push(`${key} is not a setting`);
    else if (typeof value === "boolean") result[key] = value;
    else problems.push(`${key} must be true or false`);
  }
  return result;
}

// { settings, problems } of the file's text (null: there is no file, which is not a problem). Never throws.
export function readSettings(text) {
  const nothing = (...problems) => ({ settings: { ...DEFAULTS }, problems });
  if (text === null || text === undefined) return nothing();
  if (typeof text !== "string") return nothing("it is not JSON");
  if (text.length > MAX_UNITS) return nothing("it is over 1 MiB");
  if (text.trim() === "") return nothing("the file is empty");
  let given;
  try {
    given = JSON.parse(text);
  } catch {
    return nothing("it is not JSON");
  }
  if (!isObject(given)) return nothing("it is not a JSON object");
  const problems = [];
  return { settings: merge(given, problems), problems };
}
