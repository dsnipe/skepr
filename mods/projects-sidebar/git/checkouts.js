// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// Which repository a space is in, from Git, with no view state: for nesting worktrees
// under their main checkout and for "Grouped by main space".
import { exec } from "herdr";

// The first terminal defines a space's checkout, not whichever pane is focused.
// Pass a panes() snapshot: each API call copies the full pane list.
export function spaceFolder(space, paneList) {
  const tabIDs = new Set((space.tabs ?? []).map((tab) => tab.id));
  return paneList.find((pane) => tabIDs.has(pane.tab) && pane.cwd)?.cwd || space.folder;
}

export const checkoutKey = (space, paneList) =>
  JSON.stringify([space.machine ?? null, spaceFolder(space, paneList)]);

// { repo, linked }, or null if this isn't a repository.
// Throws when Git couldn't be asked, so the caller keeps what it knew.
export async function readCheckout(cwd, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
  if (top.code !== 0) {
    if (/not a git repository/i.test(top.stderr)) return null;
    throw new Error("Cannot read repository metadata");
  }
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd,
    on,
  });
  if (common.code !== 0) throw new Error("Cannot read repository metadata");

  // The repo's own .git folder names it; a worktree's top differs from it.
  const repo = common.stdout.trim();
  return { repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
}
