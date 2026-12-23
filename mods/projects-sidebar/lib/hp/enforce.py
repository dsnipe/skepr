"""Enforcement mode and the would-block log (docs/projects/09a 5.4, HK-ENF-*, PJ-41; decision Q-32).

The two blocking hooks (the send check and the receive filter) always compute their decision. In `observe` mode (the
default) they block and drop nothing and append each would-be refusal to `DATA/log/would-block.jsonl`; in `block` mode
they act as before and append what they did. The log holds names, ids, the rule and the reason text, never the message
or the command (HK-ENF-3).
"""
import fcntl
import json
import os
from datetime import datetime, timezone

from hp.fsutil import atomic_write

MODES = ("observe", "block")
DEFAULT_MODE = "observe"
LOG_NAME = "would-block.jsonl"
MAX_BYTES = 512 * 1024          # the file is rotated to `.1` (one copy kept) once it is over this size
REASON_MAX = 2000
HOOK_SEND = "pre-tool-use"
HOOK_RECEIVE = "user-prompt-submit"
SINCE_NAME = "observe-since"


def log_path(data):
    return os.path.join(data, "log", LOG_NAME)


def rule_id(decision):
    """The rule that refused: the decision's own name (`deny:a` to `deny:e` are the codes of the refusal texts, or `unknown-caller`)."""
    return decision.rule if decision.rule != "none" else "deny"


def party(who):
    """A sender or a target as names and canonical ids: an Actor, or the string the command gave."""
    if isinstance(who, str):
        return {"given": who}
    out = {"terminal": who.terminal, "kind": who.kind, "role": who.role, "project": who.project,
           "name": who.space_name, "id": who.space}
    if who.tab and who.kind == "tab":          # an Assistant's terminal also carries its tab labels: not part of who it is
        out["tab"] = who.tab
    return {k: v for k, v in out.items() if v is not None}


def _stamp(now):
    if isinstance(now, str):
        return now
    return now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def record(data, hook, mode, rule, sender, target, reason, now):
    """Append one event (atomic append under a lock, rotation over MAX_BYTES). Raises OSError; the hook goes on regardless."""
    event = {"ts": _stamp(now), "hook": hook, "mode": mode, "rule": rule, "sender": party(sender), "target": party(target),
             "reason": str(reason)[:REASON_MAX]}
    path = log_path(data)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    line = (json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8")
    lock_path = os.path.join(data, "state", ".lock-would-block")
    os.makedirs(os.path.dirname(lock_path), exist_ok=True)
    with open(lock_path, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            if os.path.getsize(path) >= MAX_BYTES:
                os.replace(path, path + ".1")
        except OSError:
            pass
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        try:
            os.write(fd, line)
        finally:
            os.close(fd)
    return event


def _day_or_time(text):
    """A `--since` value as a UTC datetime: a day (YYYY-MM-DD) or a full time; ValueError otherwise."""
    text = text.strip()
    when = datetime.fromisoformat(text[:-1] + "+00:00" if text.endswith("Z") else text)
    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)


def parse_since(text):
    return _day_or_time(text)


def _time_of(event):
    when = _day_or_time(event["ts"])
    return when


def read_events(data, since=None):
    """Every event of the log and of its rotated copy, newest first; a line that is not an event is skipped (GEN-9)."""
    floor = parse_since(since) if since else None
    found = []
    for path in (log_path(data), log_path(data) + ".1"):
        try:
            with open(path, encoding="utf-8") as f:
                lines = f.read().splitlines()
        except OSError:
            continue
        for line in lines:
            try:
                event = json.loads(line)
                when = _time_of(event)
                if not isinstance(event.get("hook"), str):
                    continue
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
            if floor is None or when >= floor:
                found.append((when, event))
    found.sort(key=lambda pair: pair[0], reverse=True)
    return [event for _when, event in found]


def counts(events, mode=None):
    """(sends, incoming messages) among `events`, only those of `mode` when given."""
    chosen = [e for e in events if mode is None or e.get("mode") == mode]
    return (sum(1 for e in chosen if e.get("hook") == HOOK_SEND), sum(1 for e in chosen if e.get("hook") == HOOK_RECEIVE))


def since_path(data):
    return os.path.join(data, "state", SINCE_NAME)


def read_since(data):
    """The day (UTC) the first decision was judged in observe mode, or None."""
    try:
        with open(since_path(data), encoding="utf-8") as f:
            text = f.read().strip()
        return text[:10] if text else None
    except OSError:
        return None


def touch_since(data, now):
    """Remember the first day a hook judged something while observing (so `hp doctor` can say since when); never overwrites."""
    path = since_path(data)
    if not os.path.exists(path):
        atomic_write(path, _stamp(now)[:10] + "\n")
