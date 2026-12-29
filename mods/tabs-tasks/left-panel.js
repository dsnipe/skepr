// The left panel of Skepr's one layout follows the Projects add-on's switch while the window is open (SF-232): the layout's node
// "spaces" shows the panel with projects (mods/projects-sidebar, its lists view) or the one with plain spaces (mods/spaces-chat).
// Done here since this bar always is. The installer sets the same two (bin/skepr, PANELS: test/test_one_layout.py compares them).
// Anything else in that node is the person's own and stays. The node keeps its id, so its size and place stay too.

import { appHome, layout, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { on } from "./addons.js";
import { LEADS } from "./core/roles.js";
import { LEAD_PLACES } from "./lead-tab.js";

export const LAYOUT = "skepr";
export const PANEL = "spaces";
export const PANELS = {
  projects: { mod: "projects-sidebar", props: { view: "lists" } },
  plain: { mod: "spaces-chat" },
};

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

/** Which of PANELS a layout's tree shows, or null: another one, or the person's own there. */
export function panelOf(tree) {
  const c = find(tree, PANEL)?.content;
  if (c?.mod === PANELS.plain.mod && !Object.keys(c.props ?? {}).length) return "plain";
  const props = c?.mod === PANELS.projects.mod ? Object.entries(c.props ?? {}) : [];
  return props.length === 1 && props[0][0] === "view" && props[0][1] === "lists" ? "projects" : null;
}

// An edit of that one block in the layout's file (not layout.set, which would write the person's clicked sizes into it), only
// if the file is unchanged since it was read; else it is read again.
async function put(want) {
  const path = `${appHome()}/layouts/${LAYOUT}.json`;
  for (let i = 0; ; i++) {
    const text = await readTextFile(path);
    const tree = JSON.parse(text ?? "null"), have = panelOf(tree);
    if (!have || have === want) return;
    find(tree, PANEL).content = PANELS[want];
    try { await writeTextFile(path, JSON.stringify(tree, null, 2), text); return; }
    catch (e) { if (i >= 2) throw e; }
  }
}

// The panel with projects tells the other mods who leads what. Gone from the window, it can't take that back: its lead's
// tabs and the role "Lead" would stay.
function forgetLeads() {
  if (shared(LEADS)?.length) setShared(LEADS, []);
  const places = shared(LEAD_PLACES);
  if ([places?.leads, places?.spaces, places?.titles].some((o) => Object.keys(o ?? {}).length)) setShared(LEAD_PLACES, { ...places, leads: {}, spaces: {}, titles: {} });
}

export class LeftPanel {
  constructor() {
    // the switches as saved were read (main.js); before that shared "addons.off" may be an older word
    this.ready = false;
    this.waitUntil = 0; // after a write that failed: not again at once
  }

  /** Called a few times a second. */
  async follow(now = Date.now()) {
    if (!this.ready || shared("layout") !== LAYOUT || now < this.waitUntil) return;
    const shown = panelOf(layout()), want = on("projects") ? "projects" : "plain";
    if (shown === "plain" && want === "plain") forgetLeads();
    if (!shown || shown === want) return;
    try { await put(want); }
    catch (e) {
      this.waitUntil = now + 10000;
      console.error("left panel: the layout couldn't be changed:", e?.message ?? e);
    }
  }
}
