"""The news loop's memory of a reopened space (HP-40, NEWS-33, Q-56): DATA/state/identity.json.

A lead whose space was closed and opened again is found again by name and folder (PJ-44, identity.py), but the loop SENDS to the new space
only after the same match held on two ticks, at least about one interval apart: a digest typed into the wrong Assistant cannot be taken
back, and a match that is only a moment old (a window that is still loading, a namesake opened and closed) is not to be trusted yet.

  {"settle": {"<recorded id>": {"live": "<live id>", "first": "<time>", "ticks": 2}},
   "said":   {"<project>": "<what the log said last, so it is said again only when it changes>"}}

`settle` is pure; `Store` reads tolerantly (anything wrong is "empty", logged) and writes atomically and bounded (GEN-9). It is not
projects.json: nothing here is written into the person's file (Q-53).
"""
import json
import os

from hp.fsutil import atomic_write
from hp.inbox import parse_time

SETTLE_TICKS = 2          # the same match on this many ticks in a row
SETTLE_FRACTION = 0.9     # ... and at least this much of an interval since the first one (two runs at once are one tick in time)
MAX_TICKS = 1000
MAX_ENTRIES = 200


def stamp(when):
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def settle(prev, live, now, interval_s):
    """(entry, go) for a recorded id that is reopened as `live` on this tick. `prev` is its entry from the last tick (or None). The entry
    is kept for the next tick; `go` says the match has held long enough to send to it."""
    try:
        first = parse_time(prev["first"]) if prev and prev.get("live") == live else None
    except (AttributeError, KeyError, TypeError, ValueError):
        first = None
    if first is None or now < first:                        # a new match, or a clock set back: it starts again
        return {"live": live, "first": stamp(now), "ticks": 1}, False
    ticks = min(MAX_TICKS, int(prev.get("ticks", 1)) + 1)
    return {"live": live, "first": prev["first"], "ticks": ticks}, (
        ticks >= SETTLE_TICKS and (now - first).total_seconds() >= SETTLE_FRACTION * interval_s)


def _entry_ok(entry):
    if not (isinstance(entry, dict) and isinstance(entry.get("live"), str) and isinstance(entry.get("first"), str)
            and isinstance(entry.get("ticks"), int) and not isinstance(entry.get("ticks"), bool)):
        return False
    try:
        parse_time(entry["first"])
    except (AttributeError, TypeError, ValueError):
        return False
    return True


class Store:
    def __init__(self, path, log):
        self.path, self.log = path, log

    def read(self):
        """{"settle": {...}, "said": {...}}; empty (and logged) when the file is missing, unreadable or wrongly shaped."""
        empty = {"settle": {}, "said": {}}
        try:
            with open(self.path, encoding="utf-8") as f:
                raw = json.load(f)
        except FileNotFoundError:
            return empty
        except (OSError, ValueError) as e:
            self.log("news: the identity state cannot be read (%s), starting again" % e)
            return empty
        if not (isinstance(raw, dict) and isinstance(raw.get("settle"), dict) and isinstance(raw.get("said"), dict)
                and all(isinstance(k, str) and _entry_ok(v) for k, v in raw["settle"].items())
                and all(isinstance(k, str) and isinstance(v, str) for k, v in raw["said"].items())):
            self.log("news: the identity state has the wrong shape, starting again")
            return empty
        return {"settle": raw["settle"], "said": raw["said"]}

    def write(self, data):
        """Atomic and bounded; False (logged) when it cannot be written: a reopened lead then never settles, which is the safe side."""
        bounded = {key: dict(sorted(data[key].items())[:MAX_ENTRIES]) for key in ("settle", "said")}
        try:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            atomic_write(self.path, json.dumps(bounded, sort_keys=True) + "\n")
        except OSError as e:
            self.log("news: the identity state cannot be written (%s): a reopened lead is not sent to until it can be" % e)
            return False
        return True
