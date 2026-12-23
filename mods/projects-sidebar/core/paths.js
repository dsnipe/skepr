// Where Skepr keeps its own data (SHEP-141, SF-156): its own `skepr` folders, never under Herdr's name. The one
// source is mods/tasks/bin/herdr_task/layout.py (the move, healing, rollback); this is its table and its shell for
// the window's mods, the service and the web app. test/test_layout.py checks both say the same.
//   config ~/.config/skepr        settings.json, model-picks.json
//   data   ~/.local/share/skepr   tasks/, artifacts/, secrets/, worktrees/, tools.json, LAYOUT
//   state  ~/.local/state/skepr   service/, browser/, secret-drop/, secret-served/, cli-check.json, machine-hold.json
// SKEPR_HOME=<root> puts them under <root>/{config,data,state,cache} (SHEPHERDR_HOME, its name before, still works);
// else XDG_* are honoured. Until a machine's data moved (data/LAYOUT says 3) it is where it was: in the `shepherdr`
// folders (their LAYOUT says 2), or before that in ~/.herdr; after, the old paths link to the new ones, so a reader on
// either is right on any machine, old or new.
// Shared core: the source is core/paths.js; bin/sync-shared copies it into the mods in lib/COPIES.

export const LAYOUT = 3;
export const NAME = "skepr", BEFORE = "shepherdr";   // the folders' name now, and before (layout 2)
export const LEGACY = ".herdr";
export const ROLLBACK = ".layout-rollback";

// kind: [old path under home, base, new path under base]
export const KINDS = {
  "settings": [".herdr/shepherdr.json", "config", "settings.json"],
  "model-picks": [".herdr/model-picks.json", "config", "model-picks.json"],
  "tasks": [".herdr/tasks", "data", "tasks"],
  "artifacts": [".herdr/artifacts", "data", "artifacts"],
  "vault": [".herdr/vault.json", "data", "secrets/vault.json"],
  "secret-remote": [".herdr/secret-remote", "data", "secrets/remote"],
  "tools": [".herdr/tools.json", "data", "tools.json"],
  "service": [".herdr/shepherdr", "state", "service"],
  "browser": [".herdr/browser", "state", "browser"],
  "secret-drop": [".herdr/secret-drop", "state", "secret-drop"],
  "secret-served": [".herdr/secret-served", "state", "secret-served"],
  "cli-check": [".herdr/cli-check.json", "state", "cli-check.json"],
  "machine-hold": [".herdr/machine-hold.json", "state", "machine-hold.json"],
};

/** The machines among the names in <tasks>/.remote: herdr-task keeps a mark per machine there, named after it, and
 *  sidecars beside it ("<machine>.secret", cli.py install_secret) that are no machines. Every reader's one rule.
 *  @param {string[]} names */
export const remoteMachines = (names) => names.filter((n) => n && !n.startsWith(".") && !n.endsWith(".secret"));

const abs = (p) => (typeof p === "string" && p.startsWith("/") ? p.replace(/\/+$/, "") : null);

/** { config, data, state, cache } for a home and its environment (SKEPR_HOME, else SHEPHERDR_HOME, then XDG_*, then
 *  defaults). before: the ones the data had as Shepherdr. */
export function roots(home, env = {}, mac = false, before = false) {
  const one = (before ? null : abs(env.SKEPR_HOME)) ?? abs(env.SHEPHERDR_HOME);
  const templates = templatesDir(home, env), name = before ? BEFORE : NAME;
  if (one) return { config: `${one}/config`, data: `${one}/data`, state: `${one}/state`, cache: `${one}/cache`, templates };
  const x = (v, dflt) => `${abs(env[v]) ?? `${home}/${dflt}`}/${name}`;
  return { config: x("XDG_CONFIG_HOME", ".config"), data: x("XDG_DATA_HOME", ".local/share"), state: x("XDG_STATE_HOME", ".local/state"),
           cache: abs(env.XDG_CACHE_HOME) ? `${abs(env.XDG_CACHE_HOME)}/${name}` : `${home}/${mac ? "Library/Caches" : ".cache"}/${name}`, templates };
}

const number = (text) => Number(String(text ?? "").trim().split(/\s+/)[0]) || 0;

/** This machine's paths now, for a program that can read files (layout.py's Where.level()): Skepr's folders, the
 *  shepherdr ones, or ~/.herdr. read(path): its text ("" when there is none); there(path): whether it exists.
 *  @param {string} home @param {Record<string, string | undefined>} env @param {boolean} mac
 *  @param {(path: string) => string} read @param {(path: string) => boolean} there @returns {ShepPaths} */
export function pathsHere(home, env, mac, read, there) {
  const now = roots(home, env, mac), was = roots(home, env, mac, true);
  if (there(`${home}/${LEGACY}/${ROLLBACK}`)) return pathsFrom(home, now, false);
  if (now.data !== was.data && number(read(`${now.data}/LAYOUT`)) >= LAYOUT && !there(`${was.data}/${ROLLBACK}`)) return pathsFrom(home, now, true);
  return number(read(`${was.data}/LAYOUT`)) >= 2 ? pathsFrom(home, was, true) : pathsFrom(home, now, false);
}

/** The role templates' folder herdr-core reads (#1182): $XDG_CONFIG_HOME/herdr-core/templates when that is set
 *  (absolute), else ~/.config/herdr-core/templates. Herdr's, not Skepr's: SKEPR_HOME doesn't move it. */
export const templatesDir = (home, env = {}) => `${abs(env.XDG_CONFIG_HOME) ?? `${home}/.config`}/herdr-core/templates`;

// The same in a shell, on the machine the command runs on (the agent's machine): sets SHEP_TEMPLATES. Put it first in
// a `sh -c` script.
export const TEMPLATES_SH = 'case "${XDG_CONFIG_HOME:-}" in /*) SHEP_TEMPLATES="${XDG_CONFIG_HOME%/}/herdr-core/templates";; '
  + '*) SHEP_TEMPLATES="$HOME/.config/herdr-core/templates";; esac\n';

/** Every kind's path: the new one when `migrated`, else the old one. Plus worktrees (where new ones go).
 *  @returns {ShepPaths} */
export function paths(home, env = {}, migrated = false, mac = false) {
  return pathsFrom(home, roots(home, env, mac), migrated);
}

/**
 * @typedef {{ roots: { config: string, data: string, state: string, cache?: string }, migrated: boolean, settings: string,
 *   "model-picks": string, tasks: string, artifacts: string, vault: string, "secret-remote": string, tools: string,
 *   service: string, browser: string, "secret-drop": string, "secret-served": string, "cli-check": string,
 *   "machine-hold": string, worktrees: string, templates: string }} ShepPaths
 */

/** The same from roots already known (what SH_PRINT printed on that machine).
 *  @param {string} home @param {{ config: string, data: string, state: string, cache?: string, templates?: string }} r @param {boolean} migrated
 *  @returns {ShepPaths} */
export function pathsFrom(home, r, migrated = false) {
  /** @type {any} */
  const out = { roots: r, migrated };
  for (const [k, [old, base, rel]] of Object.entries(KINDS)) out[k] = migrated ? `${r[base]}/${rel}` : `${home}/${old}`;
  out.worktrees = migrated ? `${r.data}/worktrees` : `${home}/.herdr/worktrees`;
  out.templates = r.templates ?? `${home}/.config/herdr-core/templates`;
  return out;
}

/** A task worktree's path (any machine, any root this or an older Skepr made them in): kept out of the lists of
 *  folders people work in. */
export const WORKTREE_RE = /\/(\.herdr|skepr|shepherdr)\/worktrees\//;
export const isWorktreePath = (p) => !!p && WORKTREE_RE.test(`${p}/`);

const shVar = (k) => "SHEP_" + k.toUpperCase().replace(/-/g, "_");

// Shell (any machine, old or new, run over herdr-core): sets SHEP_CONFIG, SHEP_DATA, SHEP_STATE and one variable per
// kind (SHEP_TASKS, SHEP_SETTINGS, SHEP_ARTIFACTS, ...), each where that machine's data is now (pathsHere). Put it
// first in a `sh -c` script. The same text as layout.py's SH.
const three = (root, a) => ["config", "data", "state"].map((k) => `${a}${k.toUpperCase()}="${root}/${k}";`).join(" ");
const xdg = (name, a) => `${a}CONFIG="\${XDG_CONFIG_HOME:-$HOME/.config}/${name}"; ${a}DATA="\${XDG_DATA_HOME:-$HOME/.local/share}/${name}"; `
  + `${a}STATE="\${XDG_STATE_HOME:-$HOME/.local/state}/${name}";`;
export const SH = [
  `if [ -n "\${SKEPR_HOME:-}" ]; then ${three("$SKEPR_HOME", "SHEP_")} `
    + `elif [ -n "\${SHEPHERDR_HOME:-}" ]; then ${three("$SHEPHERDR_HOME", "SHEP_")} else ${xdg(NAME, "SHEP_")} fi`,
  `if [ -n "\${SHEPHERDR_HOME:-}" ]; then ${three("$SHEPHERDR_HOME", "SHEP_WAS_")} else ${xdg(BEFORE, "SHEP_WAS_")} fi`,
  'SHEP_N="$(cut -c1 "$SHEP_DATA/LAYOUT" 2>/dev/null)"; SHEP_WAS_N="$(cut -c1 "$SHEP_WAS_DATA/LAYOUT" 2>/dev/null)"; SHEP_ON=1',
  `if [ -e "$HOME/${LEGACY}/${ROLLBACK}" ]; then SHEP_ON=`,
  `elif [ "$SHEP_N" = ${LAYOUT} ] && [ ! -e "$SHEP_WAS_DATA/${ROLLBACK}" ]; then :`,
  'elif [ "$SHEP_WAS_N" = 2 ]; then SHEP_CONFIG="$SHEP_WAS_CONFIG"; SHEP_DATA="$SHEP_WAS_DATA"; SHEP_STATE="$SHEP_WAS_STATE"',
  "else SHEP_ON=; fi",
  'if [ -n "$SHEP_ON" ]; then',
  Object.entries(KINDS).map(([k, [, b, rel]]) => `${shVar(k)}="$SHEP_${b.toUpperCase()}/${rel}";`).join(" "),
  "else",
  Object.entries(KINDS).map(([k, [old]]) => `${shVar(k)}="$HOME/${old}";`).join(" "),
  "fi",
].join("\n") + "\n";

// Python (3.8+), for scripts run on another machine (python3 -c): SHEP(".herdr/vault.json") is that path on that
// machine, new or old as it is there. Needs `import os`. The same text as layout.py's PY (test/test_layout.py checks).
const pyTable = "{" + Object.values(KINDS).map(([old, b, rel]) => `'${old}': ('${b}', '${rel}')`).join(", ") + "}";
export const PY = `
def SHEP(rel, _t=${pyTable}):
    H, E, J = os.path.expanduser("~"), os.environ, os.path.join
    a = lambda v: E.get(v) if (E.get(v) or "").startswith("/") else None
    R = lambda one, name: dict((k, J(one, k)) for k in ("config", "data", "state")) if one else {
        "config": J(a("XDG_CONFIG_HOME") or J(H, ".config"), name),
        "data": J(a("XDG_DATA_HOME") or J(H, ".local", "share"), name),
        "state": J(a("XDG_STATE_HOME") or J(H, ".local", "state"), name)}
    new, was = R(a("SKEPR_HOME") or a("SHEPHERDR_HOME"), "${NAME}"), R(a("SHEPHERDR_HOME"), "${BEFORE}")
    def on(r, n, *marks):
        try:
            with open(J(r["data"], "LAYOUT")) as f:
                return int((f.read().split() or ["0"])[0]) >= n and not any(os.path.lexists(m) for m in marks)
        except (OSError, ValueError):
            return False
    back = J(H, "${LEGACY}", "${ROLLBACK}")
    r = new if new != was and on(new, ${LAYOUT}, back, J(was["data"], "${ROLLBACK}")) else was if on(was, 2, back) else None
    for old, (base, sub) in _t.items():
        if r and (rel == old or rel.startswith(old + "/")):
            return J(r[base], sub + rel[len(old):])
    return J(H, rel)
`;

/** A script that prints this machine's paths as JSON, for callers with no environment of their own (the window). */
export const SH_PRINT = SH + TEMPLATES_SH + 'printf \'{"home":"%s","config":"%s","data":"%s","state":"%s","templates":"%s","on":%s}\\n\' "$HOME" "$SHEP_CONFIG" "$SHEP_DATA" "$SHEP_STATE" "$SHEP_TEMPLATES" '
  + `"$( [ "$SHEP_TASKS" = "$SHEP_DATA/tasks" ] && echo true || echo false )"`;
