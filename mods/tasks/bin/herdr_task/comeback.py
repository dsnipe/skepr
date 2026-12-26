"""The projects' leads and the person's own Claude Code sessions come back after a reboot or a crash (SF-197), as an
Assistant's does (revive.py, whose pass runs this).

herdr-core gives a kept terminal its program back only when that program announced how (OSC 7577). Codex does, so a Codex
session is herdr-core's to bring back and is never touched here. Claude Code doesn't, so its terminals come back as a plain
shell. While Claude Code runs in one, each tick keeps on the terminal (label herdr.resume, "own": true) which conversation it
is and how it was started; once the terminal's own process is another one, that line is typed into the new shell.

Most of these were typed into a shell the person had open, so a shell with nothing in it says nothing by itself:

- quit: the same shell, its Claude Code gone. Still so GONE_MS later, the record is closed: that session stays closed, after
  a reboot too. Seen gone for less than that when the terminal was lost: the machine was going down (it ends the agents
  before the shells), unless the session's log ends with the person's /exit.
- lost: another process in the terminal. It comes back once, only at an empty prompt (prompt_word()) nobody has used yet
  (used()), and not when its conversation is open somewhere else. Until then it waits: what a new shell shows and runs as it
  starts says nothing about the person, and on a busy machine that takes minutes.

It comes back quiet: resumed, with nothing said to it. Only a lead whose conversation is gone gets a new one, told so."""

import json
import os
import re

from .base import now, process_rows, SHELLS
from .agents import _ps_started, runs_command
from .flags import CLAUDE, MANY, ONE, OPT
from .sessions import claude_homes, claude_log, kids, project_dir
from .settings import ASSISTANT_TEMPLATES, read_settings
from . import leads as lead_sessions, projects, revive

GONE_MS = 2 * 60000        # a Claude Code gone this long, its shell still there: the person quit it
PROC = "/proc"             # where Linux shows a process's environment; without it, ps is asked
PROMPT_MS = 60 * 60000     # a lost terminal that showed no usable prompt for this long is left as it is

# ---- how it was started -----------------------------------------------------------------------

SHORT = {"-n": ONE, "-d": OPT}
SET = {"--model": ONE, "--effort": ONE, "--settings": ONE, "--permission-mode": ONE}
# What picks a conversation or another place to work in, with its value when it has one (core/agents.js CLAUDE_ELSEWHERE).
ELSEWHERE = {"--resume", "-r", "--session-id", "--from-pr", "--teleport", "--worktree", "-w"}
ONCE = {"--continue", "-c", "--fork-session", "--tmux"}


def flags_of(argv):
    """A Claude Code command line with only its flags: no conversation, no worktree to make, no first message
    (core/agents.js freshSessionArgv does the same)."""
    out, rest, i = [argv[0]], [str(a) for a in argv[1:]], 0
    word = lambda n: n < len(rest) and not rest[n].startswith("-")
    while i < len(rest):
        a = rest[i]
        i += 1
        if a == "--":
            break  # its first message follows
        if a in ELSEWHERE:
            i += word(i)
            continue
        if a in ONCE or re.match(r"^--(resume|session-id|from-pr|teleport|worktree|tmux)=", a) or not a.startswith("-"):
            continue
        out.append(a)
        takes = SET.get(a) or SHORT.get(a) or CLAUDE.get(a)
        if takes == ONE and i < len(rest) or takes == OPT and word(i):
            out.append(rest[i])
            i += 1
        while takes == MANY and word(i):
            out.append(rest[i])
            i += 1
    return out


def claude_word(argv):
    """argv from its claude word on, or None."""
    at = next((i for i, a in enumerate(argv or []) if (i == 0 or not str(a).startswith("-")) and revive.kind_of(a) == "claude"), None)
    return None if at is None else list(argv[at:])


# ---- what runs now ----------------------------------------------------------------------------

def mine(k):
    """A kept terminal that may hold a session of the person's or a lead's: no Assistant, task agent, helper or loop."""
    labels = k.get("labels") or {}
    return bool(k.get("keep")) and not (k.get("parent") and k.get("die_with_parent")) and k.get("template") not in ASSISTANT_TEMPLATES \
        and not any(labels.get(x) for x in ("herdr.role", "herdr.task", "herdr.projects"))


def session_file(home, pid):
    try:
        with open(os.path.join(home, "sessions", f"{pid}.json")) as f:
            d = json.load(f)
    except (OSError, ValueError):
        return None
    return d if isinstance(d, dict) and d.get("sessionId") else None


def there(pid):
    try:
        os.kill(int(pid), 0)
    except PermissionError:
        return True
    except (OSError, TypeError, ValueError, OverflowError):
        return False
    return True


def named(pid, homes):
    """(its process, what its session file says, its config folder) of the Claude Code at or under pid, or None."""
    for p in (str(pid), None):
        for q in [p] if p else kids(pid):  # (the process table is read only when it isn't the terminal's own)
            for home in homes:
                d = session_file(home, q)
                if d:
                    return q, d, home
    return None


def config_dirs(pids):
    """{pid: its CLAUDE_CONFIG_DIR} of these processes, asked in one go."""
    out, texts = {}, {}
    if os.path.isdir(PROC):
        for p in pids:
            try:
                with open(f"{PROC}/{p}/environ", "rb") as f:
                    texts[p] = f.read().decode("utf-8", "replace").split("\0")
            except OSError:
                pass
    elif pids:
        for line in revive.run(["ps", "-wwE", "-o", "pid=,command=", "-p", ",".join(pids)]).stdout.splitlines():
            p, *words = line.split() or [""]
            texts[p] = words
    for p, words in texts.items():
        got = next((w[18:] for w in words if w.startswith("CLAUDE_CONFIG_DIR=") and len(w) > 18), None)
        if got:
            out[p] = got
    return out


def front(k):
    """The pid in front of terminal k when that is Claude Code (or a command that runs it), else None."""
    fg = k.get("foreground") or {}
    if not fg.get("pid") or not (claude_word(fg.get("argv")) or claude_word(k.get("argv"))):
        return None
    shell = os.path.basename(fg.get("name") or "") in SHELLS
    return None if shell and not runs_command(fg.get("argv")) else str(fg["pid"])


def record_of(k, rec, found, lead=False):
    """How to bring back the conversation Claude Code has open in k, or None when it is no conversation of the person's.
    lead: what leads() says of k."""
    pid, d, home = found
    if d.get("kind") not in (None, "interactive") or d.get("entrypoint") not in (None, "cli"):
        return None
    sid, cwd = d["sessionId"], d.get("cwd")
    log = (rec or {}).get("log") if (rec or {}).get("session") == sid else None
    if not log or not os.path.isfile(log):
        log = claude_log([home], sid, cwd)
    launch = k.get("argv") or []
    direct = claude_word(launch)
    argv = direct or claude_word(k["foreground"].get("argv"))
    if not direct:
        argv[0] = "claude"
    shell = not direct or any(os.path.basename(str(a)) in SHELLS for a in launch[:len(launch) - len(direct)])
    # The folder its log is kept under: `claude --resume` looks for the conversation from there.
    places = [x for x in (cwd, k["foreground"].get("cwd"), k.get("cwd")) if x]
    kept = os.path.basename(os.path.dirname(log)) if log else None
    at = next((x for x in places if kept and os.path.basename(project_dir(x)) == kept), places[0] if places else None)
    return {"own": True, "kind": "claude", "session": sid, "log": log, "argv": revive.picked(k, "claude", sid, flags_of(argv)),
            "cwd": at, "pid": k.get("pid"), "agent": pid, "shell": shell, **({} if lead is False else {"lead": True}),
            **({"home": home} if home != claude_homes()[-1] else {})}


def still_there(rec):
    """Its Claude Code runs though another program is in front: suspended (ctrl+z), or an editor it opened."""
    d = session_file(rec.get("home") or claude_homes()[-1], rec.get("agent"))
    return bool(d) and d["sessionId"] == rec.get("session") and there(rec.get("agent"))


def close(k, why):
    """This terminal's session stays closed from now on, whatever happens to the terminal."""
    revive.write_record(k, {"own": True, "ended": now(), "why": why})


def watch(terms, running):
    """Keeps each one's record up to date and adds the conversations open here to `running`. (the lost ones [(k, rec)], how
    many brought back here aren't up yet)"""
    recs = {k["address"]: r for k in terms for r in [revive.read_record(k)] if r and r.get("own")}
    homes = claude_homes()
    fronts = {k["address"]: front(k) for k in terms}
    found = {}
    for k in terms:
        if fronts[k["address"]]:
            own = (recs.get(k["address"]) or {}).get("home")
            found[k["address"]] = named(fronts[k["address"]], [*([own] if own else []), *homes])
    # a config folder of its own (CLAUDE_CONFIG_DIR): asked only for one not found without
    asked = config_dirs([fronts[a] for a, f in found.items() if not f])
    is_lead = leads() if found else None
    lost, starting = [], 0
    for k in terms:
        a, rec = k["address"], recs.get(k["address"])
        if fronts[a]:
            got = found[a] or (named(fronts[a], [asked[fronts[a]]]) if fronts[a] in asked else None)
            new = record_of(k, rec, got, is_lead(k, rec)) if got else None
            if new:
                running.add(new["session"])
                if new != rec:
                    revive.write_record(k, new)
                continue
        if not rec or rec.get("ended"):
            continue
        if rec.get("pid") != k.get("pid"):
            if not fronts[a]:  # else a Claude Code the person started there is on its way up
                lost.append((k, rec))
        elif rec.get("how") and now() - (rec.get("sent") or 0) < revive.START_MS:
            starting += 1
        elif still_there(rec):
            running.add(rec["session"])
        elif not rec.get("gone"):
            revive.write_record(k, {**rec, "gone": now()})
        elif now() - rec["gone"] >= GONE_MS:
            close(k, "quit")
    return lost, starting


# ---- bringing one back ------------------------------------------------------------------------

SIGN = re.compile(r"[$%#❯›»λ>▶►➤❱⟩](?=\s|$)|╰─+(?=\s|$)")
ASKS = re.compile(r"(\?|:|\[[yYnN]/[yYnN]\])\s*$")
PERCENT = re.compile(r"(^|[\s\[(])\d+([.,]\d+)?%(?!.*[$#❯›»λ>▶►➤❱⟩]$)")  # progress, unless the line ends in a prompt's sign
RIGHT = re.compile(r"((?:^|\s)[$%#❯›»λ>])\s{3,}\S.*$")  # what stands far to the right of a prompt is its own: a clock, a branch
# zsh's prompts for the rest of a command begun above ("quote>"), and bash's (">")
GOES_ON = re.compile(r"^((\w+ )*(d?quote|bquote|cmdsubst|heredocd?|for|foreach|while|until|repeat|if|elif|else|then|case|select|array|math|"
                     r"mathsubst|braceparam|cursh|subsh|pipe|cmdand|cmdor|function|always|cond))?>(\s|$)")
# herdr-core's line under the old screen it puts back with restore_screen = true
DIVIDER = re.compile(r"^-- .*this is a new shell --$")
POWERLINE = chr(0xE0B0)                             # what ends each part of a powerline prompt, the last one too


def prompt_word(line, cwd=None):
    """What a shell's last line says: "empty" (a prompt, nothing typed), "typed", "asks" (a question: a password, y/n), or
    None: a prompt of a kind not known here, or no prompt."""
    line = RIGHT.sub(r"\1", line.rstrip())
    if ASKS.search(line):
        return "asks"
    if GOES_ON.match(line):
        return "typed"
    if PERCENT.search(line):
        return None
    if line.startswith("➜"):  # oh-my-zsh's own: ➜  <folder> git:(<branch>) ✗
        rest = line[1:].strip()
        folder = next((x for x in (os.path.basename((cwd or "").rstrip("/")), "~", "/") if x and (rest + " ").startswith(x + " ")), None)
        if folder is None:
            return None
        return "typed" if re.sub(r"^\s*(git:\(.*?\)(\s*✗)?)?", "", rest[len(folder):]).strip() else "empty"
    m = SIGN.search(line)
    if not m and POWERLINE not in line:
        return None
    rest = line[m.end():] if m else line.rsplit(POWERLINE, 1)[1]
    # (a powerline prompt's right side is told by the space before it, too)
    return "empty" if not rest.strip(" $%#❯›»λ>") or re.match(r"\s{3,}\S", rest) else "typed"


def used(prompt, before, cwd=None):
    """Whether one of the lines shown before this empty prompt is the same prompt with words after it: the person has typed
    in this shell. The same prompt: it starts with the same word (a folder or a branch in it may have changed)."""
    first = re.match(r"[^\s:]*", prompt.strip()).group(0) or prompt.strip()
    if first in ("$", "%", "#", ">"):
        return False  # a build prints its commands just so ("$ tsc", "> shop-site@1.0.0 build")
    said = lambda x: prompt_word(x, cwd) in ("typed", "asks") or re.match(r"➜\s+\S+\s+git:\(.*?\)(\s*✗)?\s+[^\s✗]", x)
    return any(re.match(re.escape(first) + r"(?=[\s:]|$)", x) and said(x) for x in (y.strip() for y in before))


def shell_word(k, rec):
    """Whether its line may be typed into k's new shell now: ("go" | "wait" | "leave", the record to keep while waiting)."""
    pid = k.get("pid")
    wait = rec.get("wait") if (rec.get("wait") or {}).get("pid") == pid else {"pid": pid, "at": now()}
    if now() - wait["at"] > PROMPT_MS:
        return "leave", rec
    fg = k.get("foreground") or {}
    if k.get("state") == "live" and os.path.basename(fg.get("name") or "") in SHELLS and fg.get("pid") == pid:
        cwd = fg.get("cwd") or k.get("cwd")
        shown = [x.rstrip() for x in revive.run(["hc", "read", k["address"], "--lines", "500"]).stdout.split("\n") if x.strip()]
        shown = shown[max((n + 1 for n, x in enumerate(shown) if DIVIDER.match(x)), default=0):]
        line = shown[-1] if shown else ""
        if line and prompt_word(line, cwd) == "empty":
            return ("leave" if used(line, [*shown[:-1], wait.get("line") or ""], cwd) else "go"), rec
        # Its start-up's own words, a question, a command half typed, or a prompt not known here: none is safe to type at,
        # and none says the person took this shell. The line is kept: words since taken back count as typed.
        if line:
            wait = {**wait, "line": line[:200]}
    return "wait", {**rec, "wait": wait}


def said_exit(log):
    """Whether the last thing in a session's log is the person's /exit (or /quit)."""
    try:
        with open(log, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 65536))
            lines = f.read().decode("utf-8", "replace").split("\n")
    except OSError:
        return False
    for line in reversed(lines):
        if '"type":"user"' in line.replace('": "', '":"'):
            if "<local-command-stdout>" in line:
                continue  # what /exit itself answered
            return bool(re.search(r"<command-name>/(exit|quit)</command-name>", line))
        if '"type":"assistant"' in line.replace('": "', '":"'):
            return False
    return False


def open_now(lost):
    """The conversations a Claude Code of this account has open now, in Herdr or not (another terminal app, an editor),
    looked for where the lost ones' are kept."""
    out, rows = set(), None
    for home in dict.fromkeys([*claude_homes(), *(rec["home"] for _, rec in lost if rec.get("home"))]):
        try:
            names = os.listdir(os.path.join(home, "sessions"))
        except OSError:
            continue
        for n in names:
            pid = n[:-5]
            d = session_file(home, pid) if n.endswith(".json") and pid.isdigit() and there(pid) else None
            if not d:
                continue
            if rows is None:  # when each process started
                rows = {p[0]: _ps_started(" ".join(p[2:7])) for p in (x.split(None, 7) for x in process_rows(revive.run).splitlines()) if len(p) > 6}
            # a file left from before the reboot may name a pid that is another program's now: one younger than the file
            said, began = d.get("startedAt"), rows.get(pid)
            if not began or not isinstance(said, (int, float)) or began <= said / 1000 + 5:
                out.add(d["sessionId"])
    return out


def wanted():
    """Settings › Agents: the person's own sessions come back (on unless turned off)."""
    e = read_settings().get("everywhere")
    a = e.get("agents") if isinstance(e, dict) else None
    return not (isinstance(a, dict) and a.get("comeback") is False)


def bring(k, rec, running, room, report, lead=False):
    """One lost terminal's next step; True when its line was typed. running: the conversations open now; room: whether
    another agent may start now. lead: what leads() says of it."""
    if not lead and not wanted():
        if lead is False:
            close(k, "off")
        return False
    if not room:
        return False
    home = rec.get("home") or claude_homes()[-1]
    log = rec.get("log") if rec.get("log") and os.path.isfile(rec["log"]) else claude_log([home], rec.get("session") or "", rec.get("cwd"))
    folder = bool(rec.get("cwd")) and os.path.isdir(rec["cwd"])
    if rec.get("gone") and said_exit(log or ""):
        close(k, "quit")
        return False
    if not folder or not (log or lead):
        if not folder or lead is False:
            close(k, "lost")
        return False
    if rec.get("session") in running:
        close(k, "open elsewhere")
        return False
    word, kept = shell_word(k, rec)
    if word == "leave":
        close(k, "in use")
        return False
    if word == "wait":
        if kept != rec:
            revive.write_record(k, kept)
        return False
    how = "resume" if log else "fresh"
    # ("--": the last flag may take more than one word)
    argv = revive.resume_argv("claude", rec["argv"], rec["session"]) if log else [*rec["argv"], "--", revive.lost_message()]
    shell = (k.get("argv") or [""])[0]
    env = {"CLAUDE_CONFIG_DIR": rec["home"]} if rec.get("home") else {}
    line = revive.shell_line(shell, rec["cwd"], env, argv, not rec.get("shell"))
    new = {x: v for x, v in rec.items() if x not in ("wait", "gone")}
    new.update(pid=k.get("pid"), how=how, sent=now(), log=log)
    if not revive.send(k["address"], line, "own", {revive.LABEL: json.dumps(new, separators=(",", ":"))}, revive.without_caller(), run=revive.run):
        report.setdefault("revive_failed", []).append({"terminal": k["address"], "why": "hc didn't take the line"})
        return False
    running.add(rec["session"])
    report.setdefault("revived", []).append({"terminal": k["address"], "how": how, "session": rec["session"], "whose": "lead" if lead else "own"})
    return True


def leads():
    """A function: is this terminal a project's lead (leads.py)? None: it was one when its record was made, and projects.json can't
    be read now, so nothing is decided about it that can't be taken back."""
    d = projects.read()
    tabs = projects.lead_tabs(d)
    unknown = d is None and projects.here()
    kept = lead_sessions.read()
    return lambda k, rec: lead_sessions.is_lead(k, tabs, kept) or (None if unknown and (rec or {}).get("lead") else False)
