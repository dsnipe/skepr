"""The usage-limit pause (SF-54): past machine.PAUSE_AT percent of a CLI's 5-hour window, new tasks on that
CLI wait and its running workers are asked to stop between steps; after the window resets they are told to go on.

The numbers are machine.py's (the status line's cache, Codex's session logs). A paused task keeps
`limit_pause` = {cli, until, to, at}: until is the reset (ms), to the addresses that were asked to stop."""

import time

from .agents import agent_running, detail, last_question, live_agents, status_word
from .base import keep, now
from .machine import claude, codex, pause_until
from .sent import done

NAMES = {"claude": "Claude Code", "codex": "Codex"}
READS = {"claude": claude, "codex": codex}
FRESH_MS = 10000          # one reading serves a whole tick
RESET_SLACK_MS = 60000    # told to go on this long after the reset
GONE_MS = 30 * 60000      # no agent found this long after the reset: it ended, nobody to tell (a failed hc ls, a revive)
_read = {}


def reading(cli):
    """pause_until() of this CLI here: (reset ms, percent used), or None. Never raises."""
    hit = _read.get(cli)
    if hit and 0 <= now() - hit[0] < FRESH_MS:
        return hit[1]
    try:
        out = pause_until(READS[cli](), now()) if cli in READS else None
    except Exception:
        out = None
    _read[cli] = (now(), out)
    return out


def clock(ms):
    return time.strftime("%H:%M", time.localtime(ms / 1000))


def plan_hold(s, task, argv=None):
    """Why a start of this task waits for its CLI's usage limit, in plain words, or None. argv: what the start would
    run, when the caller has resolved it (start --agent, a space's own Workers setting)."""
    if not any(reading(c) for c in READS):
        return None
    try:
        from .settings import agent_key, worker_argv
        argv = argv or (task.get("queue") or {}).get("argv") or worker_argv(s, task)
        cli = agent_key([str(x) for x in argv])
    except Exception:
        return None
    hit = reading(cli)
    if not hit:
        return None
    return f"{NAMES[cli]}'s 5-hour limit is {int(hit[1])}% used (resets {clock(hit[0])})"


def stop_words(cli, until, used):
    return (f"Shepherdr: {NAMES[cli]}'s 5-hour usage limit is {int(used)}% used and resets at {clock(until)}. "
            "Pause between steps: finish the step you are on, commit what works, say in one line where you stopped, "
            "and end your turn. Don't start anything new, and don't ask the person about this. "
            "Shepherdr tells you to continue after the reset.")


GO_ON = "Shepherdr: the usage limit has reset. Continue your task where you stopped."


def wants_tick(task, limited):
    """Whether a tick has to open this task's list for the pause's sake, worktree or not: a pause to end or take back
    (whatever the task's state now), or a running task while a limit is near (limited: near_limit())."""
    return bool(task.get("limit_pause")) or (limited and task.get("state") == "running") or bool(task.get("attention_cli")) or (
        task.get("state") == "running" and ((task.get("agents") or [{}])[-1].get("agent") in ("pi", "opencode")))


def near_limit():
    return any(reading(c) for c in READS)


def cli_of(k):
    a = (k.get("labels") or {}).get("herdr.agent")
    return a if a in READS else None


def workers(s, task):
    return [k for k in live_agents(s.key(task)) if (k.get("labels") or {}).get("herdr.role") != "reviewer"]


def unsaid(p, addr):
    """Takes back a stop that is still held for this agent (the person was writing to it, a Codex mid-turn). True when
    it was still held: the agent never heard it."""
    text = (p.get("said") or {}).get(addr)
    return bool(text) and drop_held(addr, text)


def pause_pass(s, task, report):
    """One task's turn in the tick: asks its working agents to stop while their CLI is near its limit, and tells
    them to go on once the window has reset. A stop not delivered by then, or by the time the task left running, is
    taken back."""
    from .news import send_or_hold
    p = task.get("limit_pause")
    if task["state"] != "running":
        if p:
            for addr in p.get("to") or []:
                unsaid(p, addr)
            task.pop("limit_pause")
            s.dirty = True
        return
    if p:
        if now() < p["until"] + RESET_SLACK_MS:
            if p.get("rest"):
                stop(s, task, p)  # the ones a round that was cut short didn't reach
            asks = any(last_question(task, addr) for addr in p.get("to") or [])
            if asks != bool(p.get("asks")):  # it asked the person something: that shows, not the pause
                if asks:
                    p["asks"] = True
                else:
                    p.pop("asks")
                s.dirty = True
            return
        here = {k["address"]: k for k in workers(s, task)}
        if not here and now() < p["until"] + GONE_MS:
            return  # hc didn't answer, or its agent is still coming back
        left = []
        for addr in list(p.get("to") or []):
            k = here.get(addr)
            if unsaid(p, addr):
                continue  # it never heard the stop
            if not k or not agent_running(detail(k)):
                if now() < p["until"] + GONE_MS:
                    left.append(addr)  # a plain shell for now: a revive brings its agent back
                continue  # later: it ended
            if not send_or_hold(addr, GO_ON, "news"):
                left.append(addr)
                continue
            p["to"] = [x for x in p["to"] if x != addr]  # told: never again, though the next one hangs (SF-138)
            keep(s)
            done(addr)
        if left:
            p["to"] = left
        else:
            task.pop("limit_pause")
            report.setdefault("limit_resumed", []).append(s.ref(task))
        s.dirty = True
        return
    if not any(reading(c) for c in READS):
        return
    rest, until, which = {}, 0, None
    for k in workers(s, task):
        k = detail(k)
        cli = cli_of(k)
        hit = reading(cli) if cli else None
        if not hit or not agent_running(k) or status_word(k) != "working":
            continue
        rest[k["address"]] = stop_words(cli, *hit)
        until, which = max(until, hit[0]), cli
    if rest:
        p = task["limit_pause"] = {"cli": which, "until": until, "to": [], "said": {}, "rest": rest, "at": now()}
        stop(s, task, p)
        if task.get("limit_pause"):
            report.setdefault("limit_paused", []).append(s.ref(task))


def stop(s, task, p):
    """Asks each agent in p["rest"] to stop, one at a time and on disk after each: one that hangs is asked again next
    round, the ones before it are not (SF-138). None could take it: no pause, as if it was never asked."""
    from .news import send_or_hold
    for addr, text in list(p["rest"].items()):
        if send_or_hold(addr, text, "news"):
            p["said"][addr] = text
            p["to"].append(addr)
        del p["rest"][addr]
        keep(s)
        done(addr)
    p.pop("rest")
    if not p["to"]:
        task.pop("limit_pause")
    s.dirty = True


def drop_held(addr, text):
    from .news import drop_held as drop
    return drop(addr, text)


STATUS_GRACE_MS = 10 * 60000  # still "Paused" this long after the reset, while it is being told to go on


def paused_line(task):
    """A running task's "Paused for the usage limit until 14:20", or None. As core/tasks.js pausedLine()."""
    p = task.get("limit_pause") if task.get("state") == "running" else None
    if not p or p.get("asks") or now() >= (p.get("until") or 0) + STATUS_GRACE_MS:
        return None
    return f"Paused for the usage limit until {clock(p['until'])}"
