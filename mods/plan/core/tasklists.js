// Every folder's task list in a machine's ~/.herdr/tasks, as the Tasks and Jump panels read them.
// Shared core: the source is core/tasklists.js (the window's mods, the service and the web app all use it);
// bin/sync-shared copies it into each mod in lib/COPIES. Edit core/tasklists.js, never a copy, then run bin/sync-shared.
//
// The rule (herdr-task's is_task_list in mods/tasks/bin/herdr_task/store.py; keep them equal): a
// file there is a task list only when it's a JSON object with a string "folder" and a list
// "tasks". Everything else (herdr-task's own .news.json, .seen.json, .newslog.json, ...; some are
// lists) is skipped. A folder under a hidden one has a dot slug (~/.config/x: .config-x.json), so
// file names can't tell them apart.
//
// SF-172: a list's archived tasks are in a file beside it, <list>.json.archive (herdr-task's archive_file.py), which changes
// only when a task is archived or brought back: it is sent again only then. taskLists and panelLists put them back
// among the list's tasks, so whoever uses a list finds every task in it, as before.

// herdr-task's own files beside the lists (herdr-task's copies.py OWN; a test holds them together): never a list,
// damaged or not. SF-136: any other .json file that can't be read, or that had copies and is gone, is said.
export const OWN_FILES = [".assistant-settings.json", ".autopilot.json", ".feedback.json", ".found.json", ".held.json", ".home.json", ".leads.json",
  ".machines.json", ".memory-guard.json", ".news-loop.json", ".news.json", ".newslog.json", ".planner-places.json", ".planner.json",
  ".reach.json", ".reactions.json", ".retries.json", ".roles.json", ".scheduler.json", ".seen.json", ".stats-artifact.json", ".unsure.json"];
const own = new Set(OWN_FILES);
const WRONG = { damaged: "is damaged", unreadable: "can't be opened (no permission)", lost: "is lost: its file is gone" };
const ARCHIVE = ".json.archive";
const wrong = (name, kind) => (name.endsWith(ARCHIVE) ? `The archive ${name} ${WRONG[kind]}, so its archived tasks don't show.`
  : `The task list ${name} ${WRONG[kind]}, so its tasks don't show.`)
  + (kind === "unreadable" ? "" : ` Bring it back: herdr-task restore-list ${name.replace(/\.json(\.archive)?$/, "")}${name.endsWith(ARCHIVE) ? " --archive" : ""}`);

// Every file, then the lists that had copies and are gone. A file that can't be opened says so in place of its text,
// and the next one still starts on its own line. Then the archives, after every list (a task on its way between the two
// is in one of them): an archive's first line is its rev, which is the stamp here; one the caller has already
// ("<name><tab><stamp>" among the arguments) comes back as "=".
const LOOP = 'for f in *.json .*.json; do [ -f "$f" ] && { printf "%s\\n" "$f"; cat "$f" 2>/dev/null || printf "!unreadable"; printf "\\n@@herdr-task-list@@\\n"; }; done; '
  + 'for d in .copies/*.json .copies/.*.json; do n=${d#.copies/}; [ -d "$d" ] && [ ! -e "$n" ] && printf "%s\\n!lost\\n@@herdr-task-list@@\\n" "$n"; done; '
  + 't=$(printf "\\t"); for f in *.json.archive .*.json.archive; do [ -f "$f" ] || continue; r=; IFS= read -r r 2>/dev/null < "$f"; b=; '
  + 'for k in "$@"; do [ -n "$r" ] && [ "$k" = "$f$t$r" ] && b="="; done; printf "%s\\t%s\\n" "$f" "$r"; '
  + 'if [ -n "$b" ]; then printf "="; else cat "$f" 2>/dev/null || printf "!unreadable"; fi; printf "\\n@@herdr-task-list@@\\n"; done; true';

// Prints each file's name on a line, then the file, then a line of its own between files (output
// stops at a NUL, so not that). Run with exec("sh", ["-c", READ_LISTS, ...listArgs(kept)], { on }): kept as taskLists fills it.
import { SH } from "./paths.js";
import { titleLine } from "./tasks.js";

// Titles as every screen draws them: one line (SF-115). The files keep what they hold. A task with no brief whose
// title holds one (several lines) gets it as its brief here, so its details and mentions still say it.
function oneLineTitles(d) {
  for (const x of [...d.tasks, ...(Array.isArray(d.automations) ? d.automations : [])]) {
    // SF-284: a task added before it kept its space has it in its queue
    if (x && !x.space && x.queue?.space) x.space = String(x.queue.space).split("/").pop();
    if (!x || typeof x.title !== "string") continue;
    if (!x.prompt && /\n\s*\S/.test(x.title.trim())) x.prompt = x.title;
    x.title = titleLine(x.title);
  }
  return d;
}
export const READ_LISTS = SH + 'cd "$SHEP_TASKS" 2>/dev/null || exit 0; ' + LOOP;

export const isTaskList = (d) => !!d && typeof d === "object" && !Array.isArray(d) && typeof d.folder === "string" && Array.isArray(d.tasks);

// One of READ_LISTS's files by its name (".autopilot.json": that machine's Autopilot), parsed; null when it isn't there.
export function fileIn(stdout, name) {
  for (const x of (stdout ?? "").split("\n@@herdr-task-list@@\n")) {
    const nl = x.indexOf("\n");
    if (x.slice(0, nl) !== name) continue;
    try { return JSON.parse(x.slice(nl + 1)); } catch { return null; }
  }
  return null;
}

// READ_LISTS's or READ_PANEL's output -> [[name, stamp, body, whole]] (whole: the chunk ended as written).
function chunks(stdout) {
  const all = (stdout ?? "").split("\n@@herdr-task-list@@\n");
  const out = [];
  all.forEach((x, i) => {
    const nl = x.indexOf("\n");
    if (!x.trim() || nl < 0) return;
    const [name, stamp] = x.slice(0, nl).split("\t");
    out.push([name, stamp ?? "", x.slice(nl + 1), i < all.length - 1]);
  });
  return out;
}

// What is wrong with a chunk: "lost", "damaged", "unreadable" or null.
function problemOf(name, body, whole) {
  if (!name.endsWith(".json") && !name.endsWith(ARCHIVE)) return null;
  if (body === "!lost" || body === "!damaged" || body === "!unreadable") return body.slice(1);
  if (own.has(name) || !whole || body === "=") return null;
  try { JSON.parse(body); } catch { return "damaged"; }
  return null;
}

// Another machine's warning lines: each says which (label), and how to restore one there.
export const onMachine = (warn, machine, label) => warn.split("\n")
  .map((l) => `${label}: ${l.replace("herdr-task restore-list", `herdr-task --on ${machine} restore-list`)}`).join("\n");

// What is wrong with the lists READ_LISTS read, in words.
export function listProblems(stdout) {
  const all = chunks(stdout), there = new Set(all.map(([name]) => name));
  return [...all.map(([name, , body, whole]) => [name, problemOf(name, body, whole)]).filter(([, p]) => p),
    ...all.filter(([name, , body, whole]) => whole && name.endsWith(".json") && body.includes('"archive":') && lostArchive(name, parsed(body), there))
      .map(([name]) => [name + ".archive", "lost"])].map(([name, p]) => wrong(name, p));
}
const parsed = (body) => { try { return JSON.parse(body); } catch { return null; } };
// A list that names an archive which isn't there.
const lostArchive = (name, d, there) => isTaskList(d) && Boolean(d.archive?.rev) && !there.has(name + ".archive");

// A list with the archived tasks of its archive put back in their numbers' places (one in both files: the list's).
function withArchive(d, archive) {
  if (!isTaskList(archive) || !archive.tasks.length) return d;
  const here = new Set(d.tasks.map((t) => t?.id));
  return { ...d, tasks: [...d.tasks, ...archive.tasks.filter((t) => !here.has(t?.id))].sort((a, b) => (a?.id ?? 0) - (b?.id ?? 0)) };
}

// READ_LISTS's arguments: the archives in `kept` (a Map taskLists fills), sent again only once they changed.
export const listArgs = (kept) => ["sh", ...[...(kept ?? new Map())].filter(([, f]) => f.stamp).map(([n, f]) => `${n}\t${f.stamp}`)];

// READ_LISTS's output -> [{ slug, ...list }], task lists only, archived tasks among each list's. kept: the archives as
// read, for listArgs and the next call.
export function taskLists(stdout, kept = new Map()) {
  const out = [], archives = new Map();
  for (const [name, stamp, body] of chunks(stdout)) {
    const slug = name.replace(/\.json$/, "");
    if (name.endsWith(ARCHIVE)) {
      const f = body === "=" ? kept.get(name) : { stamp, data: parsed(body) };
      if (f?.data) archives.set(name, body === "=" ? f : { stamp, data: isTaskList(f.data) ? oneLineTitles(f.data) : f.data });
      continue;
    }
    const d = parsed(body);
    if (slug && isTaskList(d)) out.push({ slug, ...oneLineTitles(d) });
  }
  kept.clear();
  for (const [name, f] of archives) kept.set(name, f);
  return out.map((l) => withArchive(l, archives.get(l.slug + ARCHIVE)?.data));
}

// ---- the window's panels (#1175) ----------------------------------------------------------------------------------
// Herdr caps an exec's output at 8 MiB and the window's script runtime stops ("interrupted") on a big string: a busy
// machine's lists (hundreds of archived tasks, each with its whole prompt) left the Tasks panel empty with no word.
// The panels read with READ_PANEL instead: each list on its own, written compact, without what they never show (a
// task's prompt, details, reviews, AGENTS.md notes; any other text cut at SLIM_CUT), and only the lists that changed
// since the last read (the others come back as "=", kept from before). Without python3 there it is READ_LISTS.
// exec("sh", ["-c", READ_PANEL, ...panelArgs(files)], { on }); panelLists(stdout, files) -> { lists, files, warn }.
const SLIM_DROP = ["prompt", "details", "agents_md", "brief_review", "pr_note", "reviews"];
export const SLIM_CUT = 1000;
export const PANEL_WARN = 4 * 1024 * 1024;   // well under Herdr's 8 MiB, where the window's runtime may give up
const readPy = (drop, cut) => `import json, os, stat, sys
known = dict(a.split("\\t", 1) for a in sys.argv[1:] if "\\t" in a)
drop, cut = set(${JSON.stringify(drop)}), ${cut}
def slim(t):
    if not isinstance(t, dict):
        return t
    o = {k: v for k, v in t.items() if k not in drop}
    for k, v in o.items():
        if isinstance(v, str) and len(v) > cut:
            o[k] = v[:cut] + "\\u2026"
    return o
out = sys.stdout.buffer
own = set(${JSON.stringify(OWN_FILES)})
def say(n, stamp, body):
    out.write((n + "\\t" + stamp + "\\n" + body + "\\n@@herdr-task-list@@\\n").encode("utf-8", "replace"))
names = sorted(os.listdir("."))
for n in [n for n in names if n.endswith(".json")] + [n for n in names if n.endswith(".json.archive")]:
    try:
        st = os.stat(n)
        if not stat.S_ISREG(st.st_mode):
            continue
        stamp = "%d:%d" % (st.st_size, st.st_mtime_ns)
        if known.get(n) == stamp:
            body = "="
        else:
            with open(n, "rb") as f:
                d = json.loads(f.read().decode("utf-8"))
            if isinstance(d, dict) and isinstance(d.get("folder"), str) and isinstance(d.get("tasks"), list):
                d = dict(d, tasks=[slim(t) for t in d["tasks"]])
            elif n not in own and os.path.isdir(os.path.join(".copies", n)):
                stamp, d = "", None
            body = "!damaged" if d is None and not stamp else json.dumps(d, ensure_ascii=False, separators=(",", ":"))
    except FileNotFoundError:
        continue
    except (OSError, ValueError) as e:
        if n in own:
            continue
        stamp, body = "", "!unreadable" if isinstance(e, OSError) else "!damaged"
    say(n, stamp, body)
for n in sorted(os.listdir(".copies")) if os.path.isdir(".copies") else []:
    if n.endswith(".json") and os.path.isdir(os.path.join(".copies", n)) and not os.path.exists(n):
        say(n, "", "!lost")
`;
const PANEL_PY = readPy(SLIM_DROP, SLIM_CUT);
// The service's read: the same script with every field and every text in full (the web app shows them).
const FULL_PY = readPy([], Number.MAX_SAFE_INTEGER);
export const READ_PANEL = SH + 'cd "$SHEP_TASKS" 2>/dev/null || exit 0; p=$1; shift; if command -v python3 >/dev/null 2>&1; then exec python3 -c "$p" "$@"; fi; ' + LOOP;

// READ_PANEL's arguments: its script, then each file read before with its stamp (sent again only once it changed).
export const panelArgs = (files) => ["sh", PANEL_PY, ...known(files)];
// The same for READ_PANEL reading in full (the service): each file read before is sent again only once it changed.
export const keptArgs = (files) => ["sh", FULL_PY, ...known(files)];
const known = (files) => [...(files ?? new Map())].filter(([, f]) => f.stamp).map(([n, f]) => `${n}\t${f.stamp}`);

// READ_PANEL's output -> { lists: [{ slug, ...list }] (task lists only), files: Map name -> { stamp, data } (keep it
// for the next read), warn: the lists that are damaged, unreadable or
// lost, and words when the read came near what Herdr passes back; else null }.
// sized: false leaves out the words about a very big read (the service has no window script to stop).
export function panelLists(stdout, files = new Map(), { sized = true } = {}) {
  const next = new Map(), problems = [];
  for (const [name, stamp, body, whole] of chunks(stdout)) {
    let data = null;
    if (body === "=") {
      if (!files.has(name)) continue;
      data = files.get(name).data;
    } else {
      const bad = problemOf(name, body, whole);
      if (bad) problems.push(wrong(name, bad));
      else try { data = JSON.parse(body); } catch {}
    }
    next.set(name, { stamp: data === null ? "" : stamp, data });
  }
  const lists = [];
  for (const [name, f] of next) {
    const slug = name.replace(/\.json$/, "");
    if (!slug || name.endsWith(ARCHIVE) || !isTaskList(f.data)) continue;
    if (lostArchive(name, f.data, next)) problems.push(wrong(name + ".archive", "lost"));
    const archive = next.get(name + ".archive")?.data;
    lists.push(withArchive({ slug, ...oneLineTitles(f.data) }, isTaskList(archive) ? oneLineTitles(archive) : null));
  }
  const size = (stdout ?? "").length;
  const big = sized && size > PANEL_WARN
    ? [`The task lists here are very big (${(size / 1048576).toFixed(1)} MB read): some may not show. Remove tasks you no longer need.`]
    : [];
  const warn = [...problems, ...big].join("\n") || null;
  return { lists, files: next, warn };
}
