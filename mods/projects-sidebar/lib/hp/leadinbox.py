"""The durable inbox of news digests for a project whose lead is a tab (docs/projects/09a 6.6, NEWS-20..NEWS-23).

A tab is a person's own session: `tell-assistant` does not address it and no digest is typed into it (the loop's only prompt to
a tab is the quiet nudge of NEWS-26, which carries no digest). The news loop
writes each digest here, one file per project, `DATA/state/news/lead-inbox/<project>.json`; the UserPromptSubmit hook of
the lead tab appends the pending digests to the next prompt and then marks them delivered. Delivery is at-least-once up to
the hook's own crash: the marks are written after the text was emitted, so a hook that dies between the two repeats the
digest. HP-30 (Q-44) closes the loss: a digest is first *offered* (counted, kept) and removed only by the confirmation that is the
last act of the hook run; a hook whose output Claude Code drops (a timeout) never reaches it, and the next prompt offers the
digest again, marked "(again: ...)", up to MAX_OFFERS times (NEWS-31, NEWS-32).

Writes are atomic and locked (GEN-9); every unreadable file is "no data".
"""
import fcntl
import json
import os
import re
from collections import namedtuple

from hp.fsutil import atomic_write
from hp.inbox import parse_time

MAX_DIGESTS = 50              # kept per project; the oldest go first when a lead tab is never prompted
MAX_INJECT_CHARS = 8000       # one emission stays well under Claude Code's 10 000 characters of hook context
_SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")

MAX_OFFERS = 3               # a digest offered this many times without a confirmation is dropped (a hook that is always killed)
AGAIN = "(again: the last prompt may not have shown it)"

# text to inject, ids to offer and later confirm, ids of digests that were offered MAX_OFFERS times without a confirmation
Taken = namedtuple("Taken", "text ids dropped")


def _stamp(when):
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def _nudge(raw):
    """The nudge bookkeeping of a file, or {} when it is missing or unusable (a count that is not a number is no data)."""
    if not isinstance(raw, dict):
        return {}
    count, last = raw.get("count"), raw.get("last")
    if not (isinstance(count, int) and not isinstance(count, bool) and count >= 0 and isinstance(last, str)):
        return {}
    try:
        parse_time(last)
    except (ValueError, TypeError, AttributeError):
        return {}
    return {"count": count, "last": last}


def offers_of(entry):
    """How many times a digest was offered; a damaged value is 0 (the digest is then shown plain: a duplicate, never a loss)."""
    n = entry.get("offers")
    return n if isinstance(n, int) and not isinstance(n, bool) and n >= 0 else 0


def _valid(entry):
    return (isinstance(entry, dict) and isinstance(entry.get("id"), int) and not isinstance(entry.get("id"), bool)
            and isinstance(entry.get("ts"), str) and isinstance(entry.get("text"), str))


def parse(text):
    """(entries, next id, nudge) of a lead inbox file's text; ValueError and friends (the caller's "no data", GEN-9) when it has
    the wrong shape. The one reading of the file: the sidebar reads the same entries (docs/projects/sidebar-contract.md 9.2)."""
    raw = json.loads(text)
    entries = raw["digests"]
    if not isinstance(entries, list) or not all(_valid(e) for e in entries):
        raise ValueError("wrong shape")
    if entries:
        parse_time(entries[0]["ts"])
    return (entries, max([raw.get("next", 1) if isinstance(raw.get("next"), int) else 1] + [e["id"] + 1 for e in entries]),
            _nudge(raw.get("nudge")))


class LeadInbox:
    def __init__(self, directory):
        self.directory = directory

    def _path(self, slug):
        if not _SLUG.fullmatch(slug):
            raise ValueError("not a project slug: %r" % slug)
        return os.path.join(self.directory, slug + ".json")

    def _read(self, slug):
        """(entries, next id); anything unreadable is no data (GEN-9)."""
        return self._read_all(slug)[:2]

    def _read_all(self, slug):
        """(entries, next id, nudge): the nudge bookkeeping of NEWS-26, {} when none was sent for this batch."""
        try:
            with open(self._path(slug), encoding="utf-8") as f:
                return parse(f.read())
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return [], 1, {}

    def _write(self, slug, entries, next_id, nudge=None):
        data = {"next": next_id, "digests": entries}
        if nudge:
            data["nudge"] = nudge
        atomic_write(self._path(slug), json.dumps(data, ensure_ascii=False) + "\n")

    def _locked(self, slug):
        os.makedirs(self.directory, exist_ok=True)
        self._path(slug)
        lock = open(os.path.join(self.directory, ".lock-" + slug), "w")
        fcntl.flock(lock, fcntl.LOCK_EX)
        return lock

    def load(self, slug):
        return self._read(slug)[0]

    def pending_slugs(self):
        """The projects with at least one undelivered digest (a cheap directory scan: no process, no projects.json)."""
        try:
            names = os.listdir(self.directory)
        except OSError:
            return []
        return sorted(n[:-5] for n in names if n.endswith(".json") and _SLUG.fullmatch(n[:-5]) and self.load(n[:-5]))

    def append(self, slug, text, now):
        """Add a digest; raises OSError (the news loop then keeps the events pending and retries, NEWS-10)."""
        with self._locked(slug):
            entries, next_id, nudge = self._read_all(slug)
            entries.append({"id": next_id, "ts": _stamp(now), "text": text})
            self._write(slug, entries[-MAX_DIGESTS:], next_id + 1, nudge)

    def drop(self, slug):
        try:
            os.unlink(self._path(slug))
        except FileNotFoundError:
            pass

    def take(self, slug, said=None):
        """The text to add to a prompt (the newest digests that fit, in time order, a line saying how many older ones were left
        out, and the "again" line before a digest that an earlier hook offered without confirming it) and the ids of every
        digest it covers. Pure: nothing is written (the caller offers the ids just before it prints, and confirms them last).
        A digest already offered MAX_OFFERS times is not shown; its id is in `dropped` and `offer` removes it."""
        everything = self.load(slug)
        entries = [e for e in everything if offers_of(e) < MAX_OFFERS]
        texts = {e["id"]: (AGAIN + "\n" + e["text"]) if offers_of(e) else e["text"] for e in entries}
        shown, size = [], 0
        for entry in reversed(entries):
            if shown and size + len(texts[entry["id"]]) + 2 > MAX_INJECT_CHARS:
                break
            shown.append(entry)
            size += len(texts[entry["id"]]) + 2
        shown.reverse()
        parts = [texts[e["id"]] for e in shown]
        if len(shown) < len(entries):
            left = len(entries) - len(shown)
            parts.insert(0, "(%d older news digest%s of project %s %s left out; run hp status for the state)"
                         % (left, "" if left == 1 else "s", said or slug, "was" if left == 1 else "were"))
        return Taken("\n\n".join(parts) if entries else "", [e["id"] for e in entries],
                     [e["id"] for e in everything if offers_of(e) >= MAX_OFFERS])

    def offer(self, slug, ids):
        """The hook is about to print the digests `ids`: count one offer on each (they stay in the inbox) and remove the digests
        that were offered MAX_OFFERS times already. Returns the ids removed. Ids that are gone are ignored; with nothing to
        change no file is written."""
        with self._locked(slug):
            entries, next_id, nudge = self._read_all(slug)
            wanted = set(ids)
            kept, dropped, changed = [], [], False
            for entry in entries:
                if offers_of(entry) >= MAX_OFFERS:
                    dropped.append(entry["id"])
                    changed = True
                    continue
                if entry["id"] in wanted:
                    entry = dict(entry, offers=offers_of(entry) + 1)
                    changed = True
                kept.append(entry)
            if changed:
                if kept:
                    self._write(slug, kept, next_id, nudge)
                else:
                    self.drop(slug)
            return dropped

    def mark_delivered(self, slug, ids):
        """The confirmation, the last act of a finished hook run (NEWS-32): remove the digests `ids` (those offered and printed);
        digests that arrived since stay. A prompt reached the tab, so the nudge
        bookkeeping starts again for what is left (NEWS-26)."""
        with self._locked(slug):
            entries, next_id = self._read(slug)
            kept = [e for e in entries if e["id"] not in set(ids)]
            if kept:
                self._write(slug, kept, next_id)
            else:
                self.drop(slug)

    def nudge_state(self, slug, now):
        """What the nudge decision needs (NEWS-26): {"count", "oldest_age_s", "nudges", "last_nudge_age_s"}; the last two are 0 and
        None when no nudge went out for the current batch."""
        entries, _, nudge = self._read_all(slug)
        oldest = min((parse_time(e["ts"]) for e in entries), default=None)
        last = nudge.get("last")
        return {"count": len(entries), "oldest_age_s": int((now - oldest).total_seconds()) if oldest else None,
                "nudges": nudge.get("count", 0),
                "last_nudge_age_s": int((now - parse_time(last)).total_seconds()) if last else None}

    def record_nudge(self, slug, now):
        """One more nudge attempt for the current batch (sent, held or failed alike: the cooldown applies to all). A no-op when
        nothing is pending (the file is gone)."""
        with self._locked(slug):
            entries, next_id, nudge = self._read_all(slug)
            if entries:
                self._write(slug, entries, next_id, {"count": nudge.get("count", 0) + 1, "last": _stamp(now)})

    def health(self, slugs, now):
        """{slug: {"count": undelivered digests, "oldest_age_s": age of the oldest or None, "nudges": nudges sent for the batch,
        "last_nudge_age_s": age of the last one or None}} for `hp doctor` (DOC-NEWS)."""
        return {slug: self.nudge_state(slug, now) for slug in slugs}
