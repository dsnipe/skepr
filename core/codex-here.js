// Shared core: the source is core/codex-here.js; the window's chat and the service (the web app's chats) use it.
// A Codex started by hand runs through Codex's shared background server, so the chat can't find its conversation
// (core/chat-log.js FIND says "daemon"). "Restart to open it here": quit that Codex in its terminal and start it
// again there with --no-daemon on the conversation the person picks (which one is theirs can't be told: SF-103).
// The server is never stopped. It keeps a conversation open for a minute after its last Codex left (Codex's
// thread_unload_delay_secs, 60 by default), and Codex refuses to open one "open in another app", so the new Codex
// waits until the server has closed its file.
import { resumeArgv, launchArgv } from "./agents.js";
import { draftOf } from "./send.js";

// How it is said, in the window's chat and the web's alike.
export const HERE = {
  title: "Codex runs through its shared server",
  body: "So the chat can't tell which conversation is yours. Restarting quits Codex in its terminal and opens it again there, on its own, so it shows here.",
  act: "Restart to open it here",
  working: "Codex is working: you can restart it when it has finished.",
  pick: "Which conversation is this one?",
  pickBody: "Codex can't tell Skepr, so pick it.",
  none: "There is no saved conversation yet.",
  fresh: "Start a new conversation instead",
  cancel: "Cancel",
  looking: "Looking for the recent conversations…",
  quitting: "Quitting Codex…",
  waiting: "Waiting for Codex's shared server to let go of the conversation (about a minute)…",
  opening: "Opening it again…",
  gone: "Codex quit",
};

const HOLDING = String.raw`
procs() { ps -axo pid=,command= 2>/dev/null; }
# Codex processes, and which of them are its servers ("codex app-server --listen unix://").
codexes() { procs | awk '$2 ~ /(^|\/)codex$/ { print $1 }'; }
daemons() { procs | awk '$2 ~ /(^|\/)codex$/ && $3 == "app-server" && / --listen unix:/ { print $1 }'; }
held() { if [ -d "/proc/$1/fd" ]; then for d in /proc/$1/fd/*; do readlink "$d"; done 2>/dev/null; else lsof -p "$1" -Fn 2>/dev/null | sed -n 's/^n//p'; fi | grep '/rollout-.*\.jsonl$'; }
`;

// The recent conversations of the Codex under <pid>: its CODEX_HOME's rollouts. Prints "E <its CODEX_HOME>" (only when
// it has its own), then for each "F <server|other|-> <seconds> <path>", "M <the start of its first line>" and
// "U <its first message>". Args: pid.
export const LIST = HOLDING + String.raw`
own=$({ if [ -r "/proc/$1/environ" ]; then tr '\000' '\n' < "/proc/$1/environ"; elif [ ! -d /proc/self ]; then ps -wwE -o command= -p "$1" | tr ' ' '\n'; fi; } 2>/dev/null | sed -n 's/^CODEX_HOME=//p' | head -n 1)
[ -n "$own" ] && echo "E $own"
home=$own; [ -n "$home" ] || home="$HOME/.codex"
s=" $(daemons | tr '\n' ' ')"
server=""; other=""
for p in $(codexes); do
  case "$s" in *" $p "*) server="$server
$(held "$p")";; *) other="$other
$(held "$p")";; esac
done
recent=$(find "$home/sessions" -name 'rollout-*.jsonl' -mtime -30 -exec ls -t {} + 2>/dev/null | head -n 40)
printf '%s\n%s\n' "$server" "$recent" | grep '/rollout-' | awk '!seen[$0]++' | while IFS= read -r f; do
  [ -f "$f" ] || continue
  flag="-"
  printf '%s\n' "$server" | grep -qxF "$f" && flag=server
  printf '%s\n' "$other" | grep -qxF "$f" && flag=other
  echo "F $flag $(date -r "$f" +%s 2>/dev/null || echo 0) $f"
  echo "M $(head -n 1 "$f" | cut -c1-2000)"
  grep -m 8 -E '"type":"user_message"|"role":"user"' "$f" | cut -c1-600 | sed 's/^/U /'
done
true`;

// "yes" while a Codex server holds the conversation <id> open. Args: id.
export const HELD = HOLDING + String.raw`
for p in $(daemons); do held "$p" | grep -q -- "-$1\.jsonl$" && { echo yes; exit 0; }; done
true`;

const ID = /-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/;
// A JSON string's words from a line that may be cut off mid-way.
const field = (line, name) => {
  const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)(?=")?`).exec(line);
  if (!m) return "";
  try { return JSON.parse(`"${m[1].replace(/\\(u[0-9a-fA-F]{0,3})?$/, "")}"`); } catch { return m[1]; }
};

// The person's words of a user line, or "" for what Codex itself puts there (its instructions, the surroundings).
function titleOf(line) {
  const text = (field(line, "message") || field(line, "text")).replace(/^<hc from=[^>]*>/, "").replace(/<\/hc>\s*$/, "").replace(/\s+/g, " ").trim();
  return /^(<|# AGENTS)/.test(text) ? "" : text.slice(0, 120);
}

/** LIST's lines -> { home, rows: [{ id, cwd, at (ms), title, held }] }. Subagents' conversations and ones another
 *  terminal's Codex has open are left out. */
export function parseList(text) {
  let home = null;
  const rows = [];
  let row = null;
  for (const line of String(text ?? "").split("\n")) {
    const kind = line.slice(0, 2), rest = line.slice(2);
    if (kind === "E ") home = rest;
    else if (kind === "F ") {
      const m = /^(\S+) (\d+) (.*)$/.exec(rest), id = m && ID.exec(m[3]);
      row = id ? { id: id[1], at: Number(m[2]) * 1000, held: m[1] === "server", taken: m[1] === "other", cwd: "", title: "" } : null;
      if (row) rows.push(row);
    } else if (kind === "M " && row) {
      row.cwd = field(rest, "cwd");
      if (/"source":\{"subagent"/.test(rest)) row.taken = true;
    } else if (kind === "U " && row && !row.title) row.title = titleOf(rest);
  }
  // one conversation once: a server and the folder search can name one file by two paths (/tmp, /private/tmp)
  const one = new Map();
  for (const { taken, ...r } of rows) {
    const was = one.get(r.id);
    if (taken || was?.taken) one.set(r.id, { taken: true });
    else one.set(r.id, was ? { ...was, held: was.held || r.held } : r);
  }
  return { home, rows: [...one.values()].filter((r) => !r.taken) };
}

/** Its own folder's first, then what the server has open, then the newest; at most eight. */
export const sortRows = (rows, cwd) => [...rows].sort((a, b) =>
  (b.cwd === cwd) - (a.cwd === cwd) || b.held - a.held || b.at - a.at).slice(0, 8);

const word = (s) => (/^[\w./=:,@%+-]+$/.test(s) ? s : `'${String(s).replace(/'/g, "'\\''")}'`);
const CODEX = /(^|\/)codex$/;

// The command that opens conversation `id` (null: a new one) again with its flags.
export function hereArgv(argv, id) {
  const at = argv.findIndex((a) => CODEX.test(String(a)));
  const own = at < 0 ? ["codex"] : argv.slice(at);
  if (id) return resumeArgv("codex", own, id);
  // a new one: its flags, without what resumed a conversation or a first message
  return launchArgv(resumeArgv("codex", own, "-").filter((a, i, all) => a !== "-" && !(a === "resume" && i <= 2)));
}

export const commandLine = (argv, home) => [...(home ? ["env", `CODEX_HOME=${home}`] : []), ...argv].map(word).join(" ");

const isCodex = (fg) => Boolean(fg) && (fg.argv ?? []).some((a) => CODEX.test(String(a)));
const get = async (io, addr) => {
  const r = await io.hc(["get", addr, "--json"]);
  try { const t = JSON.parse(r.stdout); return t && !t.error ? t : null; } catch { return null; }
};
const screenOf = async (io, addr) => {
  const r = await io.hc(["read", addr, "--lines", "0"]);
  return r.code === 0 ? r.stdout ?? "" : null;
};

// The screen down to the first blank line under Codex's prompt: its footer (two lines since 0.180) is not typed text.
export function promptPart(screen) {
  const lines = String(screen).split("\n");
  const at = lines.findLastIndex((l) => l.startsWith("›"));
  const end = at < 0 ? -1 : lines.findIndex((l, i) => i > at && !l.trim());
  return (end < 0 ? lines : lines.slice(0, end)).join("\n");
}

/** The terminal of a Codex that can be restarted here, or an Error saying why not. */
async function daemonCodex(io, addr) {
  const t = await get(io, addr);
  if (!t || t.state !== "live" || !isCodex(t.foreground)) throw new Error("Codex isn't running in that terminal any more.");
  if ((t.foreground.argv ?? []).includes("--no-daemon")) throw new Error("This Codex already runs on its own.");
  return t;
}

/** The conversations to pick from: { rows, home }. */
export async function candidates(io, addr) {
  const t = await daemonCodex(io, addr);
  const r = await io.sh(LIST, [String(t.foreground.pid)]);
  if (r.code !== 0) throw new Error("Couldn't list Codex's conversations there.");
  const found = parseList(r.stdout);
  return { home: found.home, rows: sortRows(found.rows, t.foreground.cwd ?? t.cwd) };
}

// an error from after Codex quit: there is nothing to restart, and its words say what to run
const quitError = (words) => Object.assign(new Error(words), { quit: true });

// until(look) -> what look() returned once it was truthy, else null after `ms`
async function until(io, ms, every, look) {
  for (let left = ms; ; left -= every) {
    const v = await look();
    if (v || left <= 0) return v || null;
    await io.sleep(every);
  }
}

/** Quits the daemon Codex in `addr` and starts it there again with --no-daemon on conversation `id` (null: a new
 *  one). io: { hc(args), sh(script, args), sleep(ms), step(words) }. Throws the words for the person; whatever fails,
 *  the conversation stays saved. */
export async function restartHere(io, addr, id) {
  if (id !== null && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(id))) throw new Error("That isn't a conversation of Codex's.");
  const t = await daemonCodex(io, addr);
  const st = typeof t.status === "string" ? t.status : t.status?.state;
  const screen = await screenOf(io, addr);
  if (screen === null) throw new Error("Couldn't read its terminal. Nothing was changed.");
  if (st === "working" || st === "blocked" || /esc to interrupt/i.test(screen)) throw new Error("Codex is working. Nothing was changed: try again when it has finished.");
  const draft = draftOf(promptPart(screen), "codex");
  if (draft === null) throw new Error("Codex is asking something in its terminal. Answer it there first. Nothing was changed.");
  if (draft) throw new Error("There is unsent text in its terminal. Send or clear it there first. Nothing was changed.");
  if (t.pid === t.foreground.pid) throw new Error("Codex is the only program in its terminal, so quitting would close it. Nothing was changed: quit it yourself and run codex --no-daemon resume.");
  const found = parseList((await io.sh(LIST, [String(t.foreground.pid)])).stdout);
  const argv = hereArgv(t.foreground.argv, id), line = commandLine(argv, found.home);
  const was = t.foreground.pid;

  io.step(HERE.quitting);
  // Ctrl+C on an idle, empty box quits; it never sends anything
  await io.hc(["keys", addr, "ctrl+c"]);
  const gone = await until(io, 10000, 500, async () => {
    const now = await get(io, addr);
    return !now || now.state !== "live" || !isCodex(now.foreground) ? now ?? { state: "ended" } : null;
  });
  if (!gone) {
    // its "Cancel task / Run in background / Exit" list, when a turn started meanwhile: back out of it
    if (/Run in background/.test((await screenOf(io, addr)) ?? "")) await io.hc(["keys", addr, "esc"]);
    throw new Error(`Codex didn't quit. Nothing was changed: quit it in its terminal, then run ${line}`);
  }
  if (gone.state !== "live") throw quitError(`Its terminal closed with Codex. The conversation is saved: run ${line}`);

  if (id) {
    io.step(HERE.waiting);
    const free = await until(io, 120000, 3000, async () => {
      const r = await io.sh(HELD, [id]);
      return r.code === 0 && !String(r.stdout).includes("yes");
    });
    if (!free) {
      // held for longer than a quit one is: another Codex or app has it, so it may not be this terminal's. Open
      // nothing: the terminal stays at its shell.
      throw quitError(`Codex quit, but the conversation you picked is open somewhere else (another window or app?), so it wasn't opened here. Nothing is lost. In its terminal run ${commandLine(["codex", "resume", "--no-daemon"], found.home)} and pick this terminal's conversation, or close the picked one there and run ${line}`);
    }
  }
  io.step(HERE.opening);
  const sent = await io.hc(["send", addr, line]);
  const up = sent.code === 0 && await until(io, 30000, 1000, async () => {
    const now = await get(io, addr);
    return isCodex(now?.foreground) && now.foreground.pid !== was && now.foreground.argv.includes("--no-daemon");
  });
  if (!up) throw quitError(`Codex quit but didn't start again. The conversation is saved: in its terminal run ${line}`);
}
