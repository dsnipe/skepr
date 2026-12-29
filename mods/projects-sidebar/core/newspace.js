// The New space dialog's words and rules, the same in the window (mods/newspace) and on the web
// (web/plugins/places/add.tsx, service/spaces.ts): its field holds the folder the space is made in, its
// suggestions are that machine's recent folders (at most SHOWN), Browse… lists a folder's subfolders on
// another machine, and a folder outside git is offered "Make it a git repo". With more than one machine on, it starts
// with a Machine choice (a machine's + only preselects it); with one, the choice isn't shown.
// Plain JS (no herdr or node imports): bin/sync-shared copies it into mods/newspace/core/.

import { isWorktreePath } from "./paths.js";
export const WORDS = {
  title: "New space",
  on: (machine) => `on ${machine}`,
  machine: "Machine",
  label: "Icon and folder",
  placeholder: "~/path/to/folder",
  browse: "Browse…",
  loading: "Loading…",
  empty: "No folders inside",
  noMatch: "No matching folders",
  missing: "This folder doesn't exist. It will be created.",
  makeRepo: "Make it a git repo",
  makeRepoWhy: "so each task gets its own worktree",
  isRepo: "A git repo: each task gets its own worktree",
  create: "Create space",
  // New space's Project field, and New project's own folder (SF-250)
  project: "Project",
  noProject: "No project",
  addFolder: "Add a folder…",
  addFolderWhy: "makes a space for it",
  missingRepo: "This folder doesn't exist. It will be created, as a git repo.",
  denied: "No permission to make this folder. Choose another place.",
  blocked: "A file is in the way here. Choose another place.",
  closed: "No permission to open this folder. Choose another one.",
  fullPath: "Type a full path, like ~/dev/shop-app",
  openAlready: (name) => `${name} is open on this folder already, so no new space is made.`,
  openStuck: (name, why) => `${name || "A space"} is open on this folder and can't be taken${why ? `: ${why}` : ""}.`,
  unreachable: (machine) => `Couldn't reach ${machine}.`,
  creating: "Creating…",
  cancel: "Cancel",
  cantList: (dir, machine) => `Couldn't list ${dir}${machine ? ` on ${machine}` : ""}.`,
  cantMake: (dir) => `Couldn't make ${dir}.`,
  cantRepo: (why) => `Couldn't make it a git repo: ${why || "git failed"}`,
  // made, but not in the list yet (another machine's spaces still on their way): said, never closed silently
  notShown: (machine) => `Made it${machine ? ` on ${machine}` : ""}, but it hasn't shown up yet. It opens here once it does.`,
};

// What a folder typed for a new space is (sh -c FOLDER_STATE x <path>): "dir" it is there, "closed" there and cannot be
// opened, "missing" it can be made, "denied" the folder it would go in cannot be written, "file" a file is where the folder
// or one above it would be.
export const FOLDER_STATE = 'p=$1; if [ -d "$p" ]; then if [ -x "$p" ]; then echo dir; else echo closed; fi; exit 0; fi; ' +
  'if [ -e "$p" ] || [ -L "$p" ]; then echo file; exit 0; fi; a=$p; while :; do a=$(dirname -- "$a"); [ -e "$a" ] && break; ' +
  '[ "$a" = / ] || [ "$a" = . ] && break; done; if [ -e "$a" ] && [ ! -d "$a" ]; then echo file; elif [ -w "$a" ] && [ -x "$a" ]; then echo missing; else echo denied; fi';
export const FOLDER_STATES = ["dir", "closed", "missing", "denied", "file"];

// The suggestions shown at most.
export const SHOWN = 5;

// A new repo, as Skepr's: main, one empty commit, no hooks or signing in the way.
export const NEW_REPO = [["init", "-q", "--initial-branch=main"],
  ["-c", "user.useConfigOnly=false", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "First commit"]];

// A folder's subfolders, hidden ones left out, sorted (sh -c SUBFOLDERS x <dir>).
export const SUBFOLDERS = 'cd "$1" 2>/dev/null || exit 1; for d in */; do [ -d "$d" ] && printf "%s\\n" "${d%/}"; done; true';

// Folders as their repo's top folder (sh -c REPO_TOPS x <paths…>), one per line.
export const REPO_TOPS = 'for d; do [ -d "$d" ] || continue; git -C "$d" rev-parse --show-toplevel 2>/dev/null || echo "$d"; done';

// Builders' scratch folders (under /tmp, a scratchpad): nobody's work, never offered.
export const scratch = (p) => /^\/(private\/)?(var\/)?tmp(\/|$)/.test(p) || /\/scratchpad(\/|$)/.test(p);

// Paths as the dialog shows them: from the machine's home as ~.
export const tilde = (p, home) => (p === home ? "~" : p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);
export const untilde = (p, home) => (p === "~" ? home : p.startsWith("~/") ? home + p.slice(1) : p);
export const base = (p, home) => (p === home ? "Home" : p.split("/").filter(Boolean).pop() ?? p);
export const parent = (p) => p.replace(/\/[^/]+\/?$/, "") || "/";

// The folder a field's text names, or null when it isn't a path (a filter word).
export const pathOf = (text, home) => {
  const f = String(text ?? "").trim();
  return /^[~/]/.test(f) ? untilde(f.length > 1 ? f.replace(/\/+$/, "") : f, home) : null;
};

// The folder a field's text is inside, as a shell completes a path: the part up to its last / (as a path) and
// the word after it, or null when the text has no / or isn't a path ("~/dev/sh" → { dir: <home>/dev, word: "sh" }).
export const typedDir = (text, home) => {
  const f = String(text ?? "").trimStart();
  const i = f.lastIndexOf("/");
  if (i < 0 || !/^[~/]/.test(f)) return null;
  const d = f.slice(0, i + 1);
  return { dir: d === "/" ? "/" : untilde(d.replace(/\/+$/, "") || "/", home), word: f.slice(i + 1) };
};

// A folder as the field holds it to list what's inside: from home as ~, ending in /.
export const asDir = (p, home) => { const t = tilde(p, home); return t.endsWith("/") ? t : t + "/"; };

// A folder's subfolders (paths) whose name matches `word`, ignoring case: those starting with it first, then
// those containing it, each in their order.
export function matching(paths, word) {
  const w = String(word ?? "").toLowerCase();
  if (!w) return [...paths];
  const name = (p) => (p.split("/").filter(Boolean).pop() ?? p).toLowerCase();
  return [...paths.filter((p) => name(p).startsWith(w)), ...paths.filter((p) => !name(p).startsWith(w) && name(p).includes(w))];
}

// The suggestions: `all` (recent folders, Browse…'s picks first) matching what's typed (all of them for
// an empty field or a path), at most SHOWN, the field's own folder left out.
export function suggestions(all, text, home) {
  const word = String(text ?? "").trim().toLowerCase();
  const p = pathOf(text, home);
  return all.filter((f) => f !== p && (!word || tilde(f, home).toLowerCase().includes(word) || base(f, home).toLowerCase().includes(word)))
    .slice(0, SHOWN);
}

// A machine's recent folders from its terminals ({ cwd, at } newest first), before they are made their repo's top:
// no scratch and no task worktree, at most 40 asked.
export function recentCandidates(list) {
  const at = new Map();
  for (const { cwd, at: t } of list) if (cwd && !isWorktreePath(cwd)) at.set(cwd, Math.max(at.get(cwd) ?? 0, t ?? 0));
  return [...at.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, 40);
}

// REPO_TOPS' answer as the recent folders: each once, no task worktree, at most 8.
export function recentFrom(stdout) {
  const out = [];
  for (const p of String(stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean)) {
    if (!out.includes(p) && !isWorktreePath(p)) out.push(p);
    if (out.length >= 8) break;
  }
  return out;
}

// Where the field starts: the folder the person works in (as its recent repo's top when it is in one),
// else home; never a scratch folder.
export function startFolder(at, recent, home) {
  if (!at || scratch(at)) return home;
  return recent.find((r) => at === r || at.startsWith(r + "/")) ?? at;
}

// Whether "Make it a git repo" shows: a folder known not to be in a repo, not home or /.
export const offersRepo = (folder, inRepo, home) => Boolean(folder) && folder !== home && folder !== "/" && inRepo === false;

// What Herdr calls an unnamed space there: "Home" at home, else its repo's top folder, else the folder.
export const placeName = (folder, top, home) => (folder === home ? "Home" : (top || folder).split("/").filter(Boolean).pop() ?? folder);

// The machines New space can make a space on: those on and reachable (`list`: { key, on }, key null for this
// computer), in their order. The Machine choice shows only when there are two or more.
export const reachable = (list) => list.filter((m) => m.on).map((m) => m.key);
export const choosesMachine = (keys) => keys.length > 1;

// The machine the dialog starts on: the one asked for (a machine's +), else the shown space's, when it can be reached;
// else the first that can (this computer first when it is on). undefined: none can.
export function startMachine(keys, asked, shown) {
  for (const k of [asked, shown]) if (k !== undefined && keys.includes(k)) return k;
  return keys.length ? keys[0] : undefined;
}
