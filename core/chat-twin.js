// Shared core: the source is core/chat-twin.js; the window's chat and the service (the web app's chats) use it.
// Two live terminals whose agents write one conversation (a `claude --continue` took the newest one in the folder,
// which was another tab's). Claude Code only: its ~/.claude/sessions/<pid>.json names the session and when the process
// started, and the process's environment names its terminal (herdr-core's HC_TERMINAL_ID).

// Prints, for the agent under <pid>, one line per live process writing its session: "self|twin <pid> <startedAt> <terminal>"
// ("-" where unknown). Nothing when it has no session. Args: kind, pid. One grep of the sessions folder.
export const TWIN = `
kind="$1"; pid="$2"
[ "$kind" = claude ] || exit 0
procs() { if [ -r /proc/self/stat ]; then cat /proc/[0-9]*/stat 2>/dev/null | awk '{ p = $1; sub(/.*\\) /, ""); print p, $2 }'; else ps -axo pid=,ppid= 2>/dev/null; fi; }
kids() { procs | sort -n | awk -v r="$1" 'function walk(p,  c, m, j) { m = split(k[p], c, " "); for (j = 1; j <= m; j++) if (!(c[j] in s)) { s[c[j]] = 1; print c[j]; walk(c[j]) } } { k[$2] = k[$2] " " $1 } END { s[r] = 1; walk(r) }'; }
envof() { { if [ -r "/proc/$1/environ" ]; then tr '\\000' '\\n' < "/proc/$1/environ"; elif [ ! -d /proc/self ]; then ps -wwE -o command= -p "$1" | tr ' ' '\\n'; fi; } 2>/dev/null | sed -n "s/^$2=//p" | head -n 1; }
for p in "$pid" $(kids "$pid"); do
  c="$HOME/.claude"
  [ -f "$c/sessions/$p.json" ] || c=$(envof "$p" CLAUDE_CONFIG_DIR)
  j="$c/sessions/$p.json"
  [ -n "$c" ] && [ -f "$j" ] || continue
  id=$(sed -n 's/.*"sessionId":"\\([^"]*\\)".*/\\1/p' "$j")
  [ -n "$id" ] || continue
  for f in $(cd "$c/sessions" && grep -l -F "\\"sessionId\\":\\"$id\\"" *.json 2>/dev/null); do
    q=\${f%.json}
    case "$q" in *[!0-9]*) continue ;; esac
    tag=self
    if [ "$q" != "$p" ]; then
      tag=twin
      # an old file whose pid is gone, or is some other program's by now
      kill -0 "$q" 2>/dev/null || continue
      ps -o command= -p "$q" 2>/dev/null | grep -q claude || continue
    fi
    s=$(sed -n 's/.*"startedAt":\\([0-9]*\\).*/\\1/p' "$c/sessions/$f")
    t=$(envof "$q" HC_TERMINAL_ID)
    echo "$tag $q \${s:--} \${t:--}"
  done
  exit 0
done
true`;

// What a terminal is called beside a warning: its tab's name ("Assistant Skepr Fork" of "skepr-fork / Assistant
// Skepr Fork"), else its name, else its program, else its address.
export const tabName = (t) => String(t?.where ?? "").split(" / ").slice(1).join(" / ") || t?.name || t?.labels?.where || t?.program?.name || t?.address;

// The terminal that ran this session before <addr>'s agent did, as { address, where }, or null (its own session, the
// first of them, or no other live terminal has it). out: what TWIN printed; terminals: herdr-core's records.
export function twinOf(out, terminals, addr) {
  const lines = String(out ?? "").split("\n").map((l) => l.trim().split(" ")).filter((l) => l.length === 4);
  const self = lines.find((l) => l[0] === "self");
  if (!self) return null;
  const at = String(addr).lastIndexOf("/"), prefix = at >= 0 ? String(addr).slice(0, at + 1) : "";
  const before = (a, b) => (Number(a[2]) || 0) < (Number(b[2]) || 0) || ((Number(a[2]) || 0) === (Number(b[2]) || 0) && Number(a[1]) < Number(b[1]));
  let first = null;
  for (const l of lines) {
    if (l[0] !== "twin" || l[3] === "-" || !before(l, self) || (first && !before(l, first.line))) continue;
    const address = prefix + l[3];
    if (address === addr) continue;
    const t = [...(terminals ?? [])].find((k) => k?.address === address && k.state === "live");
    if (t) first = { line: l, t };
  }
  return first ? { address: first.t.address, where: tabName(first.t) } : null;
}

export const twinWords = (where) => `This tab runs the same conversation as ${where}. Both agents write one history.`;
export const TWIN_ACT = "Start a new session here";
export const TWIN_EVERY = 10000;
