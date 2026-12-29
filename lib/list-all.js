// `herdr-task list --all --json` for this computer or a machine (--on), one read for every mod that wants it: the chats'
// news lines, the inbox's waiting list and Plan's "what a Start would wait for". A read costs about a second of
// processor, so callers share one per machine per LIST_MAX_AGE: a module's memory is shared by the copies of one mod
// only (herdr-app runs a module once per source file), so across mods they meet in a cache file under
// <app home>/data/list-all, behind a lock (READER). A failed read keeps the last good list and isn't tried again for
// LIST_MAX_AGE after it failed. Nothing here has a timer: nothing is read unless someone asks.
// The window's memory (SF-282): every mod that asks holds a list of its own, and each reload of a mod leaves one behind in
// Herdr's engine for good. So a list has only what the window reads (LIST_DROP goes), its text isn't kept beside it (a
// digest says whether it changed), and an unchanged one isn't sent again.
//   await readAll(machine)                        the groups (`list --all --json`), at most LIST_MAX_AGE old, or null
//                                                 before the first good read
//   await readAll(machine, { after: Date.now() })  after an action: from a read that started at that moment or later
// Shared: the source is lib/list-all.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { exec, appHome } from "herdr";

// Under 8 s (the chats ask twice a second) and at most 8 reads a minute.
export const LIST_MAX_AGE = 7500;
// A read that ended this recently is used even when it started longer ago than LIST_MAX_AGE, so a machine where reads
// take that long isn't read back to back.
const IDLE = 2000;
const STUCK = 75000; // the exec below is given 60 s

// What no mod reads of a task in this list: briefs, reviews, usage and logs were most of it. A mod that comes to need one
// takes it out here (the Tasks panel and the Accept card read their own).
export const LIST_DROP = ["prompt", "details", "reviews", "reviewer_usage", "reviewer_logs", "usage", "pr_body", "pr_note", "brief_review",
  "agents_md", "readies", "worktree_stopped"];

// args: herdr-task, machine ("" here), cache folder, after, oldest start wanted, when asked (all ms), the digest of the list
// held (or ""). Prints the read's "start end digest" line and then the list, or "=" when it is the one held; exits 1 when
// it failed. A waiter gets the read it waited for.
export const READER = `# herdr-list-all
import fcntl, hashlib, json, os, subprocess, sys, time
cli, machine, folder = sys.argv[1:4]
after, need, asked = map(int, sys.argv[4:7])
held = sys.argv[7] if len(sys.argv) > 7 else ""
drop = set(${JSON.stringify(LIST_DROP)})
os.makedirs(folder, mode=0o700, exist_ok=True)
base = os.path.join(folder, "m-" + machine.replace("/", "_") if machine else "here")

def load(path):
    try:
        with open(path, "rb") as f:
            start, end = map(int, f.readline().split())
            return start, end, f.read()
    except (OSError, ValueError):
        return None

def save(path, start, end, body):
    tmp = "%s.%d" % (path, os.getpid())
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
        f.write(b"%d %d\\n" % (start, end) + body)
    os.replace(tmp, path)

def usable(got):
    return got and got[0] >= after and (got[0] >= need or got[1] >= asked - ${IDLE})

def failed(got):  # by when it failed: one that hung for long isn't tried again at once
    return got and got[0] >= after and got[1] >= need

def slim(body):  # not JSON after all: as it came, for the reader to refuse
    try:
        groups = json.loads(body.decode("utf-8"))
        for g in groups:
            g["tasks"] = [{k: v for k, v in t.items() if k not in drop} for t in g.get("tasks") or []]
        return json.dumps(groups, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")
    except (ValueError, TypeError, AttributeError):
        return body

def emit(start, end, body):
    digest = hashlib.sha256(body).hexdigest()[:32]
    sys.stdout.buffer.write(b"%d %d %s\\n" % (start, end, digest.encode()) + (b"=" if digest == held else body))

with open(base + ".lock", "a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    got = load(base + ".json")
    if usable(got):
        emit(*got)
        sys.exit(0)
    if failed(load(base + ".failed")):
        sys.exit(1)
    start = int(time.time() * 1000)
    try:
        r = subprocess.run([cli, *(["--on", machine] if machine else []), "list", "--all", "--json"],
                           stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
        body = r.stdout if r.returncode == 0 and r.stdout.lstrip()[:1] == b"[" else None
    except (OSError, subprocess.SubprocessError):
        body = None
    end = int(time.time() * 1000)
    if body is None:
        save(base + ".failed", start, end, b"")
        sys.exit(1)
    body = slim(body)
    save(base + ".json", start, end, body)
    emit(start, end, body)
`;

const states = new Map(); // machine ("" here) -> { groups, digest, at, end, failed, pending, pendingAt }

export function readAll(machine, { after = 0, maxAge = LIST_MAX_AGE } = {}) {
  const key = machine ?? "";
  if (!states.has(key)) states.set(key, { groups: null });
  const s = states.get(key), now = Date.now();
  if (s.at >= after && (now - s.at < maxAge || now - s.end < IDLE)) return Promise.resolve(s.groups);
  // One under way is waited for, unless it is past its exec's own limit: it never ends then (hung, or cut off by Herdr).
  if (s.pending && s.pendingAt >= after && Math.abs(now - s.pendingAt) < STUCK) return s.pending;
  if (!after && now - s.failed < maxAge) return Promise.resolve(s.groups);
  s.pendingAt = now;
  const p = read(s, key, after, now - maxAge, now).finally(() => { if (s.pending === p) s.pending = null; });
  return (s.pending = p);
}

async function read(s, machine, after, need, asked) {
  const r = await exec("python3", ["-c", READER, `${appHome()}/mods/tasks/bin/herdr-task`, machine,
    `${appHome()}/data/list-all`, String(after), String(need), String(asked), s.digest ?? ""], { timeout: 60000 }).catch(() => null);
  const nl = r?.code === 0 ? r.stdout.indexOf("\n") : -1;
  let ok = false;
  if (nl > 0) {
    const [a, b, digest] = r.stdout.slice(0, nl).split(" ");
    const start = Number(a), end = Number(b), body = r.stdout.slice(nl + 1);
    // A read asked for later may have answered first: never go back.
    ok = start < s.at;
    if (!ok) {
      // The same output keeps the same list, so a caller can tell nothing changed.
      // ("=" is about the list held when it was asked; with another one by now the next read asks anew)
      if (digest && digest === s.digest) ok = true;
      else if (body !== "=") {
        try {
          const groups = JSON.parse(body);
          if (Array.isArray(groups)) { s.groups = groups; s.digest = digest; ok = true; }
        } catch {}
      }
      if (ok) { s.at = start; s.end = end; }
    }
  }
  // Stamped when it failed, not when it was asked: a read that hangs longer than maxAge would be tried again at once.
  if (!ok) s.failed = Date.now();
  return s.groups;
}
