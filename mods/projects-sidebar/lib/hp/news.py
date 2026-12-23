"""The news loop's logic (docs/projects/09a section 6): what changed in the members' tasks, the digest, the state files.

Pure functions and one small store; no process, no clock of its own and no external command: the caller hands in
the task listing, the time and a `send(text)` that raises SendFailed. That keeps every rule testable on a fake clock.
"""
import json
import os
from collections import namedtuple
from datetime import timedelta

from hp.fsutil import atomic_write
from hp.inbox import parse_time

MAX_LINES = 20                 # body lines of one digest (NEWS-7)
MAX_TEXT = 120                 # title and `why` (NEWS-7)
SENT_RETENTION = timedelta(days=7)
BACKOFF_FIRST_S, BACKOFF_MAX_S = 60, 600
WARN_ATTEMPTS = 3              # failed deliveries in a row after which doctor warns (NEWS-10)
HELD_WINDOW = timedelta(hours=24)
DEAD_AFTER_INTERVALS = 3       # the heartbeat is too old after this many intervals (NEWS-12)

# status in `herdr-task list` -> the word the digest uses; any other status is only an event for a new task
EVENT_WORDS = {"ready": "ready", "needs": "needs-you", "done": "done", "failed": "failed", "stalled": "stalled"}

Outcome = namedtuple("Outcome", "kind count")      # kind: baseline | quiet | waiting | sent | failed


class NotNow(Exception):
    """The digest cannot go to the lead now, and that is no failure (HP-40, NEWS-33): the lead's space was closed or opened again and the
    match has not held long enough, or Herdr did not answer. The events stay pending and no attempt is counted."""


class SendFailed(Exception):
    """The digest was not delivered (unavailable, unknown, timeout); the events stay pending. A digest Shepherdr
    accepted as held is not a failure (Q-O11): `send` returns True for it."""


def stamp(when):
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def event_word(old, new):
    """The digest word for a task going from status `old` (None: a new task) to `new`, or None when it is no event (NEWS-3)."""
    if old == new:
        return None
    if old is None:
        return None if new == "todo" else EVENT_WORDS.get(new, new)
    if new in EVENT_WORDS:
        return EVENT_WORDS[new]
    return "working-again" if old == "ready" and new == "working" else None


def current_tasks(listing, folders, lead_space, log):
    """`{folder: {key: {ref, status, why, title}}}` for the member folders in a `herdr-task list --all --json` answer.

    A task the lead's own space started is left out (NEWS-19); a folder or task row of the wrong shape is skipped
    with a log line (NEWS-11); a folder the answer does not mention is simply absent. `folders` is {path: name}."""
    if not isinstance(listing, list):
        raise ValueError("herdr-task list --all did not print a list of folders")
    found = {}
    for entry in listing:
        folder = entry.get("folder") if isinstance(entry, dict) else None
        if folder not in folders:
            continue
        if not isinstance(entry.get("tasks"), list):
            log("news: the task list of %s has an unexpected shape, skipped" % folder)
            continue
        rows = {}
        for task in entry["tasks"]:
            ref = task.get("ref") if isinstance(task, dict) else None
            if not (isinstance(ref, str) and ref and isinstance(task.get("status"), str)):
                log("news: a task row of %s has no ref or status, skipped" % folder)
                continue
            if lead_space is None or task.get("space") != lead_space:
                rows["%s#%s" % (folder, ref)] = {"ref": ref, "status": task["status"], "why": task.get("why"),
                                                 "title": task.get("title")}
        found[folder] = rows
    return found


def _clean(value, limit=MAX_TEXT):
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else text[:limit - 1] + "…"


def _escape(text):
    return text.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


def _line(event):
    why = _clean(event["why"])
    return '%s: %s %s%s "%s"' % (_escape(event["member"]), _escape(event["ref"]), event["word"],
                                 ": " + _escape(why) if why else "", _escape(_clean(event["title"])))


DIGEST_TAG = "herdr-projects-news"       # to an Assistant lead (tell-assistant)
INBOX_TAG = "hp-news"                    # to a tab lead: appended to its next prompt (NEWS-20)


def format_digest(project, events, until, tag=DIGEST_TAG):
    """The `<herdr-projects-news>` message for `events` (a list, never empty), at most MAX_LINES body lines (NEWS-7)."""
    shown = events if len(events) <= MAX_LINES else events[:MAX_LINES - 1]
    lines = [_line(e) for e in shown]
    if len(shown) < len(events):
        lines.append("… and %d more" % (len(events) - len(shown)))
    head = '<%s project="%s" from="%s" to="%s" count="%d">' % (
        tag, _escape(project), min(e["at"] for e in events), stamp(until), len(events))
    return "\n".join([head] + lines + ["</%s>" % tag])


def backoff_s(attempts):
    return min(BACKOFF_MAX_S, BACKOFF_FIRST_S * 2 ** (attempts - 1))


class State:
    """DATA/state/news/<project>.json (NEWS-8): the spec's keys plus `folders` (which folders were baselined) and
    `attempts` / `next_try` (the failed deliveries in a row and when to try again)."""

    def __init__(self, snapshot, folders, pending, sent, last_sent, attempts, next_try, held=None):
        self.snapshot, self.folders, self.pending, self.sent = snapshot, folders, pending, sent
        self.last_sent, self.attempts, self.next_try = last_sent, attempts, next_try
        self.held = held or []      # when digests were accepted as held by Shepherdr (kept 24 h, for doctor)

    @classmethod
    def new(cls):
        return cls({}, [], [], {}, None, 0, None)

    def to_dict(self):
        return {"snapshot": self.snapshot, "folders": self.folders, "pending": self.pending, "sent": self.sent,
                "last_sent": self.last_sent, "attempts": self.attempts, "next_try": self.next_try,
                "held": self.held}

    @classmethod
    def from_dict(cls, raw):
        if not isinstance(raw, dict):
            raise ValueError("not an object")
        for key, kind in (("snapshot", dict), ("folders", list), ("pending", list), ("sent", dict)):
            if not isinstance(raw.get(key), kind):
                raise ValueError("'%s' is missing or has the wrong type" % key)
        if not (all(isinstance(f, str) for f in raw["folders"])
                and all(isinstance(row, dict) and isinstance(row.get("status"), str) for row in raw["snapshot"].values())
                and all(isinstance(e, dict) and all(isinstance(e.get(k), str) for k in ("key", "ref", "member", "word", "at"))
                        for e in raw["pending"])):
            raise ValueError("a folder, snapshot row or pending event has the wrong shape")
        attempts = raw.get("attempts")
        if not isinstance(attempts, int) or isinstance(attempts, bool):
            raise ValueError("'attempts' is missing or has the wrong type")
        try:
            for stamped in list(raw["sent"].values()) + [raw[k] for k in ("last_sent", "next_try") if raw.get(k) is not None]:
                parse_time(stamped)
        except (AttributeError, TypeError) as e:
            raise ValueError("a time is not a string: %s" % e)
        held = raw.get("held", [])
        if not isinstance(held, list):
            raise ValueError("'held' has the wrong type")
        try:
            for stamped in held:
                parse_time(stamped)
        except (AttributeError, TypeError) as e:
            raise ValueError("a time is not a string: %s" % e)
        return cls(raw["snapshot"], raw["folders"], raw["pending"], raw["sent"], raw.get("last_sent"), attempts,
                   raw.get("next_try"), held)


class Store:
    """The state directory: one file per project and the loop's heartbeat. Writes are atomic (GEN-9)."""

    def __init__(self, directory, log):
        self.directory, self.log = directory, log

    def _path(self, name):
        return os.path.join(self.directory, name)

    def load(self, slug):
        """The project's state, or None when the next tick must be a baseline: no file, or an empty or broken one (logged)."""
        try:
            with open(self._path(slug + ".json"), encoding="utf-8") as f:
                text = f.read()
        except FileNotFoundError:
            return None
        except OSError as e:
            self.log("news: the state of %s cannot be read (%s), new baseline" % (slug, e))
            return None
        try:
            return State.from_dict(json.loads(text))
        except ValueError as e:
            self.log("news: the state of %s is %s, new baseline" % (
                slug, "empty" if not text.strip() else "broken (%s)" % e))
            return None

    def save(self, slug, state):
        atomic_write(self._path(slug + ".json"), json.dumps(state.to_dict(), ensure_ascii=False, sort_keys=True) + "\n")

    def drop(self, slug):
        try:
            os.unlink(self._path(slug + ".json"))
        except FileNotFoundError:
            pass

    def beat(self, now, pid):
        atomic_write(self._path("heartbeat"), json.dumps({"ts": stamp(now), "pid": pid}) + "\n")

    def heartbeat(self):
        """(time, pid) of the last tick, or None when there is none or it is unreadable."""
        try:
            with open(self._path("heartbeat"), encoding="utf-8") as f:
                raw = json.load(f)
            return parse_time(raw["ts"]), int(raw["pid"])
        except (OSError, ValueError, KeyError, TypeError):
            return None


def _detect(state, current, folders, now):
    """Update `state.snapshot` from `current` and return the new events (NEWS-2, NEWS-3, NEWS-9)."""
    events = []
    for folder in sorted(current):
        rows = current[folder]
        known = folder in state.folders             # a folder seen for the first time is a baseline of its own
        for key in [k for k in state.snapshot if k.startswith(folder + "#") and k not in rows]:
            del state.snapshot[key]
        for key, row in sorted(rows.items()):
            old = state.snapshot.get(key)
            old_status = old["status"] if old else None
            word = event_word(old_status, row["status"])
            if known and old_status is not None and old_status != row["status"]:
                for mark in [m for m in state.sent if m.startswith(key + "|")]:      # any status change: all marks go
                    del state.sent[mark]
            if known and word and "%s|%s" % (key, word) not in state.sent and not any(
                    p["key"] == key and p["word"] == word for p in state.pending):
                events.append({"key": key, "ref": row["ref"], "member": folders[folder], "word": word,
                               "why": row["why"], "title": row["title"], "at": stamp(now)})
            state.snapshot[key] = {"status": row["status"], "why": row["why"], "title": row["title"]}
        if not known:
            state.folders.append(folder)
    return events


def tick_project(slug, store, listing, folders, lead_space, send, now, gap_s, log, tag=DIGEST_TAG):
    """One tick for one active project. Returns an Outcome; raises ValueError for an unusable listing and OSError
    when the state cannot be written (the caller isolates both, NEWS-11).

    Order (NEWS-10): detect, save the detection, send, then save the mark. A failed send keeps the events pending
    and backs off; a crash between send and the last save repeats the digest once."""
    state = store.load(slug)
    baseline = state is None
    state = state or State.new()
    state.pending.extend(_detect(state, current_tasks(listing, folders, lead_space, log), folders, now))
    state.sent = {k: ts for k, ts in state.sent.items() if parse_time(ts) >= now - SENT_RETENTION}
    store.save(slug, state)
    if baseline:
        return Outcome("baseline", 0)
    if not state.pending:
        return Outcome("quiet", 0)
    if (state.next_try and now < parse_time(state.next_try)) or (
            state.last_sent and (now - parse_time(state.last_sent)).total_seconds() < gap_s):
        return Outcome("waiting", len(state.pending))
    events = list(state.pending)
    try:
        held = send(format_digest(slug, events, now, tag))
    except NotNow:
        return Outcome("waiting", len(events))
    except SendFailed as e:
        state.attempts += 1
        state.next_try = stamp(now + timedelta(seconds=backoff_s(state.attempts)))
        store.save(slug, state)
        log("news: %s: digest of %d event(s) not delivered (%s), attempt %d, next try %s" % (
            slug, len(events), e, state.attempts, state.next_try))
        return Outcome("failed", len(events))
    state.sent.update({"%s|%s" % (e["key"], e["word"]): stamp(now) for e in events})
    state.pending, state.last_sent, state.attempts, state.next_try = [], stamp(now), 0, None
    state.held = [h for h in state.held if parse_time(h) >= now - HELD_WINDOW]
    if held:                                   # Q-O11: Shepherdr accepted it and delivers it itself
        state.held.append(stamp(now))
        log("news: %s: digest of %d event(s) accepted as held by Shepherdr; it delivers them itself" % (slug, len(events)))
    store.save(slug, state)
    return Outcome("sent", len(events))


def health(store, slugs, now, interval_s):
    """What `hp doctor` (step 7) needs: the loop's liveness by its heartbeat (NEWS-12) and every project's state.

    `loop` is alive | dead (heartbeat older than 3 x interval) | missing; a project's `warn` is set after
    WARN_ATTEMPTS failed deliveries in a row (NEWS-10)."""
    beat = store.heartbeat()
    report = {"loop": "missing", "age_s": None, "pid": None, "projects": {}}
    if beat:
        age = int((now - beat[0]).total_seconds())
        report.update(loop="alive" if age <= DEAD_AFTER_INTERVALS * interval_s else "dead", age_s=age, pid=beat[1])
    reader = Store(store.directory, lambda message: None)
    for slug in slugs:
        state = reader.load(slug)
        report["projects"][slug] = {"state": "ok" if state else "missing",
                                    "attempts": state.attempts if state else 0,
                                    "warn": bool(state) and state.attempts >= WARN_ATTEMPTS,
                                    "held_24h": sum(1 for h in state.held if parse_time(h) >= now - HELD_WINDOW) if state else 0}
    return report
