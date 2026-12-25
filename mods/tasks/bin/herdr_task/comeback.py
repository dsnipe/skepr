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
- lost: another process in the terminal. It comes back once, and never into a shell where something runs or something is
  typed (prompt_word()), nor when its conversation is open somewhere else.

It comes back quiet: resumed, with nothing said to it. Only a lead whose conversation is gone gets a new one, told so."""

import json
import os
import re

from .base import now, process_rows, SHELLS
from .agents import _ps_started, runs_command
from .flags import CLAUDE, MANY, ONE, OPT
from .sessions import claude_homes, claude_log, kids, project_dir
from .settings import ASSISTANT_TEMPLATES, read_settings
from . import projects, revive

GONE_MS = 2 * 60000        # a Claude Code gone this long, its shell still there: the person quit it
PROMPT_MS = 60 * 60000     # a lost terminal that showed no usable prompt for this long is left as it is
BUSY_MS = 5 * 60000        # one program in front of a new shell for this long is the person's, not the shell's own start-up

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
    if os.path.isdir("/proc/self"):
        for p in pids:
            try:
                with open(f"/proc/{p}/environ", "rb") as f:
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


def record_of(k, rec, found):
    """How to bring back the conversation Claude Code has open in k, or None when it is no conversation of the person's."""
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
            "cwd": at, "pid": k.get("pid"), "agent": pid, "shell": shell,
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
    lost, starting = [], 0
    for k in terms:
        a, rec = k["address"], recs.get(k["address"])
        if fronts[a]:
            got = found[a] or (named(fronts[a], [asked[fronts[a]]]) if fronts[a] in asked else None)
            new = record_of(k, rec, got) if got else None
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

SIGN = re.compile(r"[$%#❯›»λ>](?=\s|$)")
ASKS = re.compile(r"(\?|:|\[[yYnN]/[yYnN]\])\s*$")


def prompt_word(line, cwd=None):
    """What a shell's last line says: "empty" (a prompt, nothing typed), "typed", "asks" (a question: a password, y/n), or
    None: a prompt of a kind not known here."""
    line = line.rstrip()
    if ASKS.search(line):
        return "asks"
    if line.startswith("➜"):  # oh-my-zsh's own: ➜  <folder> git:(<branch>) ✗
        rest = line[1:].strip()
        folder = next((x for x in (os.path.basename((cwd or "").rstrip("/")), "~", "/") if x and (rest + " ").startswith(x + " ")), None)
        if folder is None:
            return None
        return "typed" if re.sub(r"^\s*(git:\(.*?\)(\s*✗)?)?", "", rest[len(folder):]).strip() else "empty"
    m = SIGN.search(line)
    if not m:
        return None
    rest = line[m.end():]
    # what stands far to the right is the prompt's own (a clock, a branch); typed words follow the sign directly
    return "empty" if not rest.strip(" $%#❯›»λ>") or re.match(r"\s{3,}\S", rest) else "typed"


def shell_word(k, rec):
    """Whether its line may be typed into k's new shell now: ("go" | "wait" | "leave", the record to keep while waiting)."""
    pid = k.get("pid")
    wait = rec.get("wait") if (rec.get("wait") or {}).get("pid") == pid else {"pid": pid, "at": now()}
    if now() - wait["at"] > PROMPT_MS:
        return "leave", rec
    fg = k.get("foreground") or {}
    busy = k.get("state") != "live" or os.path.basename(fg.get("name") or "") not in SHELLS or fg.get("pid") != pid
    if busy:
        # before its first prompt a shell runs its own start-up programs (slowly, after a reboot); after it, or one
        # program all the time, what runs there is the person's
        was = wait.get("busy") or {}
        if wait.get("line") or was.get("pid") == fg.get("pid") and now() - was["at"] >= BUSY_MS:
            return "leave", rec
        return "wait", {**rec, "wait": wait if was.get("pid") == fg.get("pid") else {**wait, "busy": {"pid": fg.get("pid"), "at": now()}}}
    screen = revive.run(["hc", "read", k["address"]]).stdout
    line = next((x.rstrip() for x in reversed(screen.split("\n")) if x.strip()), "")
    word = prompt_word(line, fg.get("cwd") or k.get("cwd")) if line else "asks"
    if word == "typed":
        return "leave", rec
    if word == "empty":
        return "go", rec
    if word is None:
        # a prompt not known: the same line at two looks is nobody typing, another one may be
        if wait.get("line"):
            return ("go" if wait["line"] == line else "leave"), rec
        wait = {**wait, "line": line}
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
    another agent may start now."""
    if not lead and not wanted():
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
    argv = revive.resume_argv("claude", rec["argv"], rec["session"]) if log else [*rec["argv"], revive.lost_message()]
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
    """A function: is this terminal a project's lead tab?"""
    tabs = projects.lead_tabs(projects.read())
    return lambda k: projects.is_lead(k, tabs)
