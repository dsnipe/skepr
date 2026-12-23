"""SF-100: the tokens a task's own agents used, summed from their session logs and kept on the task
(the logs age out). Counts and model names only: no word of a log is kept.

SF-106: beside the sums, usage["by"] splits them per (agent: main or subagent, exact model id, speed, service
tier, inference region); what a log does not say is None. cache_write is all of it; cache_write_5m and _1h are
the part whose lifetime the log gives (Claude Code). A model is never renamed or given to another.

SF-107: its reviewers' tokens too, the same fields, kept apart."""

import glob
import json
import os

from .base import hc_json, now
from .sessions import find_log

FIELDS = ("input", "cache_write", "cache_read", "output")
LENGTHS = ("cache_write_5m", "cache_write_1h")
SPLIT = FIELDS + LENGTHS
KEY = ("agent", "model", "speed", "tier", "geo")
CLAUDE = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens")
SYNTHETIC = "<synthetic>"  # Claude Code's own notes in place of a reply: no model was asked
CODEX_LINES = (b'"usage"', b'"token_count"', b'"turn_context"', b'"thread_settings_applied"')


def _num(v):
    return v if isinstance(v, int) and v > 0 else 0


def _str(v):
    return v if isinstance(v, str) and v else None


def _reply(o, subagent):
    """(key, counts in SPLIT order) of one Claude Code reply line, or None for a synthetic one."""
    m = o["message"]
    u, model = m["usage"], _str(m.get("model"))
    if model == SYNTHETIC:
        return None
    made = u.get("cache_creation") if isinstance(u.get("cache_creation"), dict) else {}
    kind = "subagent" if subagent or o.get("isSidechain") else "main"
    key = (kind, model, _str(u.get("speed")), _str(u.get("service_tier")), _str(u.get("inference_geo")))
    return key, [_num(u.get(k)) for k in CLAUDE] + [_num(made.get("ephemeral_5m_input_tokens")),
                                                   _num(made.get("ephemeral_1h_input_tokens"))]


def _codex(total, last):
    """What one change of a rollout's total_token_usage added, in SPLIT order. A total whose input went back
    down started again: all of it is new. Codex's input includes what was read from and written to the cache."""
    now_, was = [[_num(t.get(k)) for k in ("input_tokens", "cache_write_input_tokens", "cached_input_tokens",
                                           "output_tokens")] for t in (total, last)]
    if now_[0] >= was[0]:
        now_ = [max(a - b, 0) for a, b in zip(now_, was)]
    sent, written, cached, output = now_
    return [max(sent - cached - written, 0), written, cached, output, 0, 0]


def _add(into, key, got, turns=1):
    row = into.setdefault(key, [0] * (len(SPLIT) + 1))
    for i, v in enumerate(got + [turns]):
        row[i] += v


def _read(path, subagent, messages, codex):
    """One log, streamed. Claude Code's replies go into `messages` ({message id: (key, counts)}: a reply is
    split over several lines, and a resumed log repeats earlier ones), a Codex rollout's into `codex`
    ({key: counts + turns}), each to the model of the turn it was counted in."""
    total, model, tier = {}, None, None
    with open(path, "rb") as f:
        for n, line in enumerate(f):
            if not any(word in line for word in CODEX_LINES):
                continue  # most lines: never parsed
            try:
                o = json.loads(line)
                if o.get("type") == "assistant":
                    reply = _reply(o, subagent)
                    if not reply:
                        continue
                    key, got = reply
                    mid = o["message"].get("id") or (path, n)
                    if mid in messages:
                        was, before = messages[mid]
                        got = [max(a, b) for a, b in zip(got, before)]
                        # main wins (a subagent's log may repeat the reply it was started from), and a
                        # part one line lacks comes from another
                        key = ("main" if was[0] == "main" else key[0],) + tuple(a or b for a, b in zip(key[1:], was[1:]))
                    messages[mid] = (key, got)
                elif o.get("type") == "turn_context":
                    model = _str(o["payload"].get("model"))
                elif o.get("type") == "event_msg" and o["payload"].get("type") == "thread_settings_applied":
                    tier = _str(o["payload"]["thread_settings"].get("service_tier"))
                elif o.get("type") == "event_msg" and o["payload"].get("type") == "token_count":
                    u = o["payload"]["info"]["total_token_usage"]
                    if u != total:
                        kind = "subagent" if subagent else "main"
                        _add(codex, (kind, model, None, tier, None), _codex(u, total))
                        total = u
            except (ValueError, KeyError, TypeError, AttributeError):
                continue  # a line half written, or no usage in it


def _with_subagents(path):
    """(paths, subagents): a log, and a Claude Code session's own subagents' beside it."""
    own = sorted(glob.glob(os.path.join(glob.escape(path[:-len(".jsonl")]), "subagents", "**", "*.jsonl"),
                           recursive=True))  # a workflow's agents are a folder deeper
    return [path, *own], set(own)


def _usage(paths, subagents):
    """{input, cache_write, cache_read, output, turns, by, logs, at} summed from these logs."""
    messages, split, logs = {}, {}, 0
    for path in dict.fromkeys(paths):
        try:
            _read(path, path in subagents, messages, split)
        except OSError:
            continue
        logs += 1
    for key, got in messages.values():
        _add(split, key, got)
    by = [{**dict(zip(KEY, key)), **dict(zip(SPLIT + ("turns",), row))}
          for key, row in sorted(split.items(), key=lambda kv: [x or "" for x in kv[0]])]
    return {**{k: sum(r[k] for r in by) for k in FIELDS + ("turns",)}, "by": by, "logs": logs, "at": now()}


def count(s, task):
    """{input, cache_write, cache_read, output, turns, by, logs, at} of the task's agents[] rows. A Claude
    Code session's own subagents (<session>/subagents/*.jsonl) count with it; agents it started as hc
    children (its reviewer) are not on the task, so they don't (keep_reviewers()). turns: model replies."""
    folders = [task.get("worktree"), s.loc.get("folder")]
    rows = task.get("agents") or []
    taken = {p for a in rows for p in [a.get("log"), *(a.get("old_logs") or [])] if p}
    paths, subagents = [], set()
    for a in rows:
        log = a.get("log")
        if not (log and os.path.isfile(log)):
            log = find_log(a, s.ref(task), folders + [a.get("cwd")], taken)
        for p in [*(a.get("old_logs") or []), log]:
            if p:
                taken.add(p)
                found, own = _with_subagents(p)
                paths += found
                subagents |= own
    return _usage(paths, subagents)


def _total(usage):
    return sum(usage.get(k, 0) for k in FIELDS)


def find_reviewers(s, task):
    """Records the session log of each reviewer the task's agent started (SF-107): an hc child labelled
    herdr.role=reviewer, still listed once it ended, whose herdr.resume label names its exact session
    (revive.py writes it while it runs). Into task["reviewer_logs"] ({log: terminal}), a terminal with
    no such record into task["reviewer_unread"]. False when hc couldn't be asked."""
    listed = hc_json("ls", "--all", "--label", f"herdr.task={s.key(task)}", "--label", "herdr.role=reviewer")
    if listed is None:
        return False
    logs = dict(task.get("reviewer_logs") or {})
    unread = set(task.get("reviewer_unread") or [])
    for k in listed.get("terminals") or []:
        address = k.get("address")
        try:
            log = json.loads((hc_json("get", address) or {})["labels"]["herdr.resume"])["log"]
        except (ValueError, KeyError, TypeError):
            log = None
        if isinstance(log, str) and log:
            logs[log] = address
            unread.discard(address)
        elif address not in logs.values():
            unread.add(address)
    for key, value in (("reviewer_logs", logs), ("reviewer_unread", sorted(unread))):
        if value != (task.get(key) or type(value)()):
            task[key] = value
            s.dirty = True
    return True


def _rounds(task):
    return sum(1 for r in task.get("reviews") or [] if r.get("result") in ("report", "pass", "changes"))


def note_round(s, task):
    """At `reviewed`: notes the round's reviewer. A round that brings no new one is remembered for good, so
    another round's spare reviewer never stands in for it."""
    before = len(task.get("reviewer_logs") or {})
    if find_reviewers(s, task) and len(task.get("reviewer_logs") or {}) <= before:
        task["reviewer_lost"] = int(task.get("reviewer_lost") or 0) + 1
        s.dirty = True


def drop_rounds(task):
    """A reopen drops the recorded rounds: how many there were stays."""
    if _rounds(task):
        task["reviewer_rounds_before"] = int(task.get("reviewer_rounds_before") or 0) + _rounds(task)


def keep_reviewers(s, task):
    """Writes task["reviewer_usage"]: count()'s fields for its reviewers, never added to task["usage"].
    counted: every reviewer of it is in the sum, at least one per review round recorded; else the sum
    may fall short, and stats leave it out."""
    asked = find_reviewers(s, task)
    logs = task.get("reviewer_logs") or {}
    rounds = int(task.get("reviewer_rounds_before") or 0) + _rounds(task)
    whole = not task.get("reviewer_unread") and not task.get("reviewer_lost") and len(logs) >= rounds
    found = [_with_subagents(log) for log in logs]
    got = _usage([p for paths, _ in found for p in paths], set().union(*(own for _, own in found)))
    kept = task.get("reviewer_usage") or {}
    if _total(got) >= _total(kept):
        new = {**got, "summed": sorted(logs), "counted": whole and asked and all(os.path.isfile(p) for p in logs)}
    else:  # some logs aged out: the last sum stays, and it is all of them only if no reviewer is new to it
        new = {**kept, "counted": bool(kept.get("counted")) and whole and set(logs) <= set(kept.get("summed") or [])}
    task["reviewer_usage"] = new
    s.dirty = True


def keep(s, task):
    """Writes task["usage"] and task["reviewer_usage"] afresh (never added to the last). Logs only grow, so
    a smaller sum means some aged out: the last one stays. Never fails the ready or merge it is part of."""
    try:
        got = count(s, task)
        if _total(got) >= _total(task.get("usage") or {}):
            task["usage"] = got
            s.dirty = True
    except Exception:
        pass
    try:
        keep_reviewers(s, task)
    except Exception:
        # hc couldn't be run: an earlier sum may no longer be all of them
        if task.get("reviewer_usage"):
            task["reviewer_usage"]["counted"] = False
            s.dirty = True
