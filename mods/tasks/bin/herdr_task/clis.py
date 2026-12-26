"""pi and opencode as task agents (SF-125): what claude and codex get from their own logs and hooks, these two get here.

Neither CLI reports its status to hc, and neither keeps a Claude Code or Codex style log Herdr can read, so:
- their screen says working, blocked (opencode's permission prompt) and why one stopped for good (a rejected key,
  a usage limit): `state()`, `problem()`, `overlay()`;
- their session is named at launch (pi: --session-id <uuid>) or asked of the CLI afterwards (opencode: its session list
  of the task's folder), then resumed with --session.

Neither CLI is made read-only or sandboxed by Skepr: pi has no permission system at all, and opencode's --auto
approves everything its own config doesn't deny. Both stay opt-in (only a task, a space or Settings that names them
runs one), and a reviewer is only allowed where the CLI can be limited to reading (pi, with a tool allow-list)."""

import glob
import json
import os
import re
import subprocess
import uuid

from .base import HOME, hc_json, now, run

PI, OPENCODE = "pi", "opencode"
OTHERS = (PI, OPENCODE)
NAMES = {PI: "pi", OPENCODE: "opencode"}

# pi's own tools a reviewer may use: reading only (its bash, edit and write are left out; no extension or MCP tool).
PI_REVIEW_TOOLS = "read,grep,find,ls"
# pi asks "trust project-local files?" before anything when a folder holds some, nobody at the keys: a worker's folder is
# the person's own repository (as Codex's, launch.trust_roots), so it is trusted; a reviewer ignores them (it reads only).
PI_REVIEW_FLAGS = ["--tools", PI_REVIEW_TOOLS, "--no-extensions", "--no-mcp", "--no-approve"]
PI_LEVELS = ("off", "minimal", "low", "medium", "high", "xhigh", "max")


def kind_of(word):
    b = os.path.basename(str(word))
    return b if b in OTHERS else None


# ---- the screen ------------------------------------------------------------------------------

# pi: "Working (esc to interrupt)", "Retrying (2/3) in 8s... (esc to cancel)"; opencode: "esc interrupt" in its footer.
WORKING = {PI: re.compile(r"\bWorking\b.{0,40}to interrupt|Retrying \(\d+/\d+\) in|\bCompacting\b.{0,30}to cancel", re.I),
           OPENCODE: re.compile(r"\besc\s+(?:to\s+)?interrupt\b", re.I)}
# opencode's permission prompt: nobody answers it unless the person does ("Needs you").
BLOCKED = {OPENCODE: re.compile(r"Permission required|Allow once|Allow always", re.I)}
# What each CLI draws when a request fails: pi's showError ("Error: ..."), "Retry failed after N attempts: ...", opencode's
# error line. Only the lines from the last one on can name a key or a limit: a task talking about "a 401" is no failure.
ERROR_LINE = re.compile(r"^\s*(?:[^\w\s]\s*)?(?:Error\b|Retry failed after\b|APIError\b|API error\b|Request failed\b)", re.I)
ERROR_LINES = 4
# opencode says it on a line of its own (in a box, maybe): a sentence that mentions it is only talk
# (cut in two lines on a narrow terminal, at a space, with its box's sides between)
FREE_LIMIT = re.compile(r"[\W_]*(?:error[\W_]*)?free[\W_]+usage[\W_]+limit[\W_]+reached[\W_]*", re.I)
LIMIT = re.compile(r"\b(?:rate|usage|quota)[ _-]?limit|insufficient[ _](?:credits?|balance|quota)|exceeded your (?:current )?quota|"
                   r"credit balance is too low|\b429\b", re.I)
AUTH = re.compile(r"\b401\b|invalid[ _]x-api-key|invalid[ _]api[ _]key|incorrect api key|authentication[_ ]error|"
                  r"no api key (?:found|for)|api key (?:is )?(?:missing|invalid|rejected)|unauthori[sz]ed", re.I)
PROVIDERS = (("anthropic", "Anthropic"), ("x-api-key", "Anthropic"), ("openrouter", "OpenRouter"), ("openai", "OpenAI"),
             ("deepseek", "DeepSeek"), ("zai", "Z.ai"), ("google", "Google"), ("gemini", "Google"))
TAIL = 25  # lines of the screen that count: older ones are history


def _tail(screen):
    lines = [x for x in str(screen or "").split("\n") if x.strip()]
    return "\n".join(lines[-TAIL:])


def _flat(text):
    """Its words on one line: a narrow terminal keeps its last viewer's width, and the CLI cuts its lines to it."""
    return re.sub(r"[\s│┃]+", " ", text)


def state(kind, screen):
    """'working', 'blocked' or 'idle' by what `kind`'s screen shows; None when there's no screen to read."""
    tail = _tail(screen)
    if not tail:
        return None
    last = _flat("\n".join(tail.split("\n")[-12:]))
    if kind in BLOCKED and BLOCKED[kind].search(last):
        return "blocked"
    if WORKING.get(kind) and WORKING[kind].search(last):
        return "working"
    return "idle"


def problem(kind, screen):
    """Why `kind` stopped for good, as a plain line of at most 40 characters ("pi: the Anthropic key was rejected",
    "opencode: free limit reached"), or None. Only on an agent that isn't working: an error it is retrying is no reason."""
    if state(kind, screen) != "idle":
        return None
    last = "\n".join(_tail(screen).split("\n")[-12:])
    name = NAMES.get(kind, kind)
    lines = last.split("\n")
    if any(FREE_LIMIT.fullmatch("\n".join(lines[i:i + n])) for i in range(len(lines)) for n in (1, 2, 3)):
        return f"{name}: free limit reached"
    at = max((i for i, x in enumerate(lines) if ERROR_LINE.match(x)), default=None)
    if at is None:
        return None
    block = _flat("\n".join(lines[at:at + ERROR_LINES]))
    if AUTH.search(block):
        low = block.lower()
        who = next((label for key, label in PROVIDERS if key in low), None)
        return f"{name}: the {who} key was rejected" if who else f"{name}: its API key was rejected"
    if LIMIT.search(block):
        return f"{name}: usage limit reached"
    return None


_seen = {}
SEEN_FOR = 3000  # ms a screen read serves


def read_screen(address):
    got = _seen.get(address)
    if got and now() - got[0] < SEEN_FOR:
        return got[1]
    screen = run(["hc", "read", address, "--lines", "40"]).stdout or ""
    _seen[address] = (now(), screen)
    return screen


def overlay(k):
    """`k` (an hc record with its labels) with the status its screen shows, and `cli_problem` when it stopped for good,
    for an agent of these two kinds; any other record as it is. hc has no status of its own for them."""
    kind = (k.get("labels") or {}).get("herdr.agent")
    if kind not in OTHERS or k.get("state") != "live":
        return k
    if not (k.get("foreground") or {}).get("name"):
        k = dict(k, **{x: v for x, v in (hc_json("get", k["address"]) or {}).items() if x in ("foreground", "argv", "cwd", "pid")})  # hc ls has none
    fg = os.path.basename((k.get("foreground") or {}).get("name") or "")
    if fg in ("sh", "bash", "zsh", "fish", "dash", "ksh"):
        return k  # a plain shell: nothing runs there, revive's business
    screen = read_screen(k["address"])
    st = state(kind, screen)
    if not st:
        return k
    out = dict(k, status={"state": st, "app": kind})
    why = problem(kind, screen)
    if why:
        out["cli_problem"] = why
    return out


# ---- sessions --------------------------------------------------------------------------------

def session_flag(argv):
    """The session id a pi or opencode argv names (--session-id / --session / -s), or None."""
    argv = [str(a) for a in argv or []]
    for i, a in enumerate(argv):
        if a in ("--session-id", "--session", "-s") and i + 1 < len(argv):
            return argv[i + 1]
        m = re.match(r"^--session(?:-id)?=(.+)$", a)
        if m:
            return m.group(1)
    return None


def pi_home():
    return os.environ.get("PI_CODING_AGENT_DIR") or os.path.join(HOME, ".pi", "agent")


def pi_log(sid):
    """pi's session file by its id (~/.pi/agent/sessions/<folder>/<time>_<id>.jsonl), or None."""
    if not sid:
        return None
    found = glob.glob(os.path.join(pi_home(), "sessions", "*", f"*_{glob.escape(sid)}.jsonl"))
    return max(found, key=os.path.getmtime) if found else None


def opencode_session(cwd):
    """The newest top-level opencode session of the folder `cwd` (`opencode session list`, no model call), or None."""
    try:
        r = subprocess.run(["opencode", "session", "list", "--format", "json", "--max-count", "1"], cwd=cwd or None, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, timeout=15)
        data = json.loads(r.stdout or "[]")
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    rows = data.get("sessions") if isinstance(data, dict) else data
    for row in rows if isinstance(rows, list) else []:
        if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"]:
            return row["id"]
    return None


def session_of_agent(kind, argv, cwd):
    """(session id, log path) of a running agent of these kinds: pi's from its own --session-id, opencode's asked of its
    CLI for the folder. (None, None) when it isn't known (yet)."""
    sid = session_flag(argv)
    if kind == PI:
        return (sid, pi_log(sid)) if sid else (None, None)
    return (sid or opencode_session(cwd), None)


def with_session(argv):
    """(argv, session): a pi argv that names a session of its own (resumed later by that name); opencode's is found
    afterwards. Any other argv as it is."""
    if kind_of(argv[0]) != PI or session_flag(argv):
        return list(argv), session_flag(argv)
    sid = str(uuid.uuid4())
    return [*argv, "--session-id", sid], sid


def without_session(argv):
    out, i = [], 0
    argv = [str(a) for a in argv]
    while i < len(argv):
        a = argv[i]
        if a in ("--session-id", "--session", "-s") and i + 1 < len(argv):
            i += 2
            continue
        if a in ("--continue", "-c", "--resume", "-r") or re.match(r"^--session(?:-id)?=", a):
            i += 1
            continue
        out.append(a)
        i += 1
    return out


def resume_argv(argv, session):
    """argv resuming `session`."""
    base = without_session(argv)
    if kind_of(base[0]) == PI:
        return [*base, "--session-id", session]
    return [*base, "--session", session]


def with_message(argv, message):
    """argv with the first message: pi takes it as a word; opencode only through --prompt (a word is a directory)."""
    if not message:
        return list(argv)
    if kind_of(argv[0]) == OPENCODE:
        return [*without_prompt(argv), "--prompt", message]
    return [*argv, message]


def without_prompt(argv):
    out, i = [], 0
    argv = [str(a) for a in argv]
    while i < len(argv):
        if argv[i] in ("--prompt", "-p") and i + 1 < len(argv):
            i += 2
            continue
        out.append(argv[i])
        i += 1
    return out


def cmd_models(args):
    """herdr-task models --agent pi|opencode: what the CLI offers here (its own list; none when it isn't installed)."""
    from .output import say
    from .settings import agent_models
    got = agent_models(args.agent) or {"models": [], "efforts": []}
    say(args, {"agent": args.agent, **got}, "\n".join(m["id"] for m in got["models"]) or f"{args.agent} offers no model list here.")
