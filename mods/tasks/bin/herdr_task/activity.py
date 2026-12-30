"""A working agent's quiet spell and its last turn's summary, read from its session log (no screen reading).

Quiet (SF-52): a running task whose agent has made no tool call (or got no result) for QUIET_MS awake shows
"Quiet 3 m". The clock is sleep-aware: a Mac that sleeps does not count, because the time between two passes that
the monotonic clock (which stops in sleep) didn't see is taken off. It is kept in the task as
`quiet: {since, slept}` (since: the agent's last activity, slept: ms of sleep after it) only while it is quiet; a
reader shows now - since - slept.

Turn summary: when a turn ends (Claude Code's turn_duration line, Codex's task_complete) the task keeps
`turn: {at, ms, tools, errors}` for the person's "4 m 10 s, 12 tools, 1 error".
"""

import json
import os
import re
import time
from datetime import datetime

from .agents import agent_log, log_tail
from .base import now, STORE

QUIET_MS = 3 * 60 * 1000
TAIL = 262144       # what each pass reads of a log
TURN_TAIL = 4194304  # what a turn that just ended is counted from

# Every tick is a process of its own (the window's and the service's, every 15 s), so what a pass knows of the one before
# it, the wall and monotonic clocks it read and each task's slept time so far, is kept in a file beside the task lists.
STATE = os.path.join(STORE, ".activity.state")


def load_state(path=None):
    try:
        with open(path or STATE) as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = None
    d = d if isinstance(d, dict) else {}
    return {"wall": d.get("wall"), "mono": d.get("mono"), "seen": d.get("seen") if isinstance(d.get("seen"), dict) else {},
            "logs": d.get("logs") if isinstance(d.get("logs"), dict) else {}}


def save_state(state, path=None):
    path = path or STATE
    tmp = f"{path}.{os.getpid()}.tmp"
    try:
        with open(tmp, "w") as f:
            json.dump(state, f)
        os.replace(tmp, path)
    except OSError:
        pass  # never stops a tick


def awake():
    """Seconds the machine has been awake since boot, comparable between processes: macOS's CLOCK_UPTIME_RAW, else
    CLOCK_MONOTONIC (Linux: stops in suspend). Not time.monotonic(): on some Pythons it counts from the process's start."""
    return time.clock_gettime(getattr(time, "CLOCK_UPTIME_RAW", time.CLOCK_MONOTONIC))


def slept_since_last_pass(state, wall=None, mono=None):
    """The ms the machine slept since the pass the state remembers: wall time that passed while the monotonic clock
    (stopped in sleep on macOS and Linux) did not move. Updates the state's marks. No earlier pass, or a monotonic clock
    that went back (a reboot): 0."""
    wall = time.time() if wall is None else wall
    mono = awake() if mono is None else mono
    was_wall, was_mono = state.get("wall"), state.get("mono")
    state["wall"], state["mono"] = wall, mono
    if was_wall is None or was_mono is None or mono < was_mono or wall < was_wall:
        return 0
    gap = (wall - was_wall) - (mono - was_mono)
    return int(gap * 1000) if gap > 2 else 0  # under 2 s is clock noise, not a sleep


# When the machine slept, for every clock that counts waiting: a retry's (tick.retry_one) and a task's quiet spell
# before "stalled" (automations.diff_events). {wall, mono, naps: [[ended ms, ms asleep]]}.
NAPS = os.path.join(STORE, ".naps.state")
NAPS_KEPT = 200


def load_naps(path=None):
    try:
        with open(path or NAPS) as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = None
    d = d if isinstance(d, dict) else {}
    return {"wall": d.get("wall"), "mono": d.get("mono"), "naps": d.get("naps") if isinstance(d.get("naps"), list) else []}


def note_naps(wall=None, mono=None, path=None):
    """Notes the sleep since the last call, if any."""
    d = load_naps(path)
    wall = time.time() if wall is None else wall
    slept = slept_since_last_pass(d, wall, mono)
    if slept:
        d["naps"] = [*d["naps"], [int(wall * 1000), slept]][-NAPS_KEPT:]
    save_state(d, path or NAPS)


def slept_since(at, path=None):
    """The ms the machine has slept since the time at (ms), as far as note_naps() saw."""
    return sum(min(slept, end - at) for end, slept in load_naps(path)["naps"] if end > at)


def stamp(d):
    """A log line's time in ms, 0 when it has none."""
    s = d.get("timestamp")
    if isinstance(s, (int, float)):
        return int(s)
    try:
        return int(datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return 0


def blocks(d):
    c = (d.get("message") or {}).get("content")
    return [b for b in c if isinstance(b, dict)] if isinstance(c, list) else []


def is_tool(d):
    """A line that is the agent calling a tool, or a tool's result coming back (Claude Code's or Codex's)."""
    if d.get("type") in ("assistant", "user"):
        return any(b.get("type") in ("tool_use", "tool_result") for b in blocks(d))
    p = d.get("payload") if d.get("type") == "response_item" else None
    return bool(p) and str(p.get("type") or "").endswith(("_call", "_call_output"))


def is_error(d):
    """A tool's result that failed: Claude's is_error, Codex's non-zero exit."""
    if d.get("type") == "user":
        return not d.get("isSidechain") and any(b.get("type") == "tool_result" and b.get("is_error") is True for b in blocks(d))
    p = d.get("payload") if d.get("type") == "response_item" else None
    if p and str(p.get("type") or "").endswith("_call_output"):
        out = p.get("output")
        text = out if isinstance(out, str) else str((out or {}).get("output") or out)
        code = re.search(r"Process exited with code (-?\d+)", text) or re.search(r'"exit_code":\s*(-?\d+)', text)
        return bool(code) and code.group(1) != "0"
    return False


def human(d):
    """The person (or another agent) writing to the agent: a turn starts."""
    if d.get("type") == "user" and not d.get("isSidechain") and not d.get("isMeta"):
        c = (d.get("message") or {}).get("content")
        return isinstance(c, str) or (isinstance(c, list) and not any(isinstance(b, dict) and b.get("type") == "tool_result" for b in c))
    return d.get("type") == "event_msg" and (d.get("payload") or {}).get("type") in ("user_message", "task_started")


def ends(d):
    """A line that says a turn is over."""
    if d.get("type") == "system" and d.get("subtype") == "turn_duration":
        return True
    return d.get("type") == "event_msg" and (d.get("payload") or {}).get("type") in ("task_complete", "turn_aborted")


def last_activity(rows):
    """-> (ms of the agent's last tool call or result, or of the message that started its turn, whether its turn is
    over). Newest first, until a turn's end or start settles it."""
    for d in reversed(rows):
        if ends(d):
            return stamp(d), True
        if is_tool(d) or human(d):
            return stamp(d), False
    return 0, True


def turn_of(rows):
    """The newest finished turn in rows: {at, ms, tools, errors}, or None. Counts the tool calls and failed results
    between the turn before it (or the start of rows) and its end line."""
    end = next((i for i in range(len(rows) - 1, -1, -1) if ends(rows[i])), None)
    if end is None:
        return None
    before = next((i for i in range(end - 1, -1, -1) if ends(rows[i])), -1)
    part = rows[before + 1:end]
    begin = next((stamp(d) for d in part if human(d)), 0)
    done = rows[end]
    at = stamp(done)
    ms = done.get("durationMs") if isinstance(done.get("durationMs"), (int, float)) else (at - begin if begin and at > begin else None)
    if ms is None:
        return None
    tools = sum(1 for d in part if d.get("type") == "assistant" and not d.get("isSidechain") for b in blocks(d) if b.get("type") == "tool_use")
    tools += sum(1 for d in part if d.get("type") == "response_item" and str((d.get("payload") or {}).get("type") or "").endswith("_call"))
    errors = sum(1 for d in part if is_error(d))
    return {"at": at, "ms": int(ms), "tools": tools, "errors": errors}


def stat_of(log):
    """A log's [mtime ms, size], None when it can't be read."""
    try:
        st = os.stat(log)
    except (OSError, TypeError):
        return None
    return [int(st.st_mtime * 1000), st.st_size]


def wants(t, state, key):
    """Whether a task needs a pass: it runs (its quiet spell), keeps a quiet spell it no longer has the right to, or is
    Ready or Done and its agent's log changed since a pass last read it (a Ready task's agent ends its turn after it said
    ready). Reads nothing but the log's stat, so a list with nothing to do is never opened."""
    if t.get("state") == "running" or t.get("quiet"):
        return True
    if t.get("state") not in ("ready", "done"):
        return False
    log = agent_log(t)
    here = stat_of(log) if log else None
    return bool(here) and state["logs"].get(key) != here


def pass_task(state, key, t, slept, clock=None):
    """One task: its quiet spell (running only) and its newest turn. state: load_state(); its seen[key] is [last
    activity, slept ms since it], its logs[key] what the log's stat was when it was last read. -> whether the task
    changed."""
    seen = state["seen"]
    clock = clock or now()
    log = agent_log(t)
    changed = False
    running = t.get("state") == "running"
    if not running:
        if t.get("quiet"):
            t.pop("quiet")
            changed = True
        seen.pop(key, None)
        if not wants(t, state, key):
            return changed
    if log and not running:
        state["logs"][key] = stat_of(log)
    rows = log_tail(log, TAIL) if log else []
    last, over = last_activity(rows)
    if running:
        mark = seen.get(key)
        if not mark or mark[0] != last:
            # new activity: the sleep before it never counts; a quiet spell kept by an earlier pass carries on
            kept = t.get("quiet") or {}
            mark = seen[key] = [last, kept.get("slept", 0) if kept.get("since") == last else 0]
        else:
            mark[1] += slept
        quiet = None if over or not last or clock - last - mark[1] < QUIET_MS else {"since": last, "slept": mark[1]}
        if (t.get("quiet") or None) != quiet:
            if quiet:
                t["quiet"] = quiet
            else:
                t.pop("quiet", None)
            changed = True
    if over and rows:
        # a turn ended since the one the task keeps: counted from a longer tail
        done = next((stamp(d) for d in reversed(rows) if ends(d)), 0)
        if done and done > (t.get("turn") or {}).get("at", 0):
            turn = turn_of(log_tail(log, TURN_TAIL))
            if turn and turn["at"] > (t.get("turn") or {}).get("at", 0):
                t["turn"] = turn
                changed = True
    return changed


def activity_pass(s, state, slept=0, where=None):
    """Every running task of a list (a Store), and the Ready ones whose agent wrote since their last turn was kept;
    state: load_state(); where: the list's path (the key's start); slept: the ms the machine slept since the last tick. Sets s.dirty only when something changed."""
    where = where or s.path
    live = set()
    for t in s.data["tasks"]:
        key = f"{where}|{t.get('id')}"
        live.add(key)
        if wants(t, state, key):
            if pass_task(state, key, t, slept):
                s.dirty = True
        else:
            state["seen"].pop(key, None)
    for kind in ("seen", "logs"):
        for key in [k for k in state[kind] if k.startswith(f"{where}|") and k not in live]:
            del state[kind][key]
