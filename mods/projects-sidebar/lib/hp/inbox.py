"""The receive journal `DATA/state/inbox/<terminal>.jsonl` (docs/projects/09a 5.3.5, rule 8).

The receive filter writes a line for every message it lets through; the rules read it to allow a reply.
Every unreadable line is skipped (GEN-9: a half-written file is "no data").
"""
import fcntl
import json
import os
import re
from datetime import datetime, timedelta, timezone

from hp.fsutil import atomic_write

RETENTION = timedelta(days=7)
MAX_LINES = 500
_FILE_NAME = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9._-]*")


def parse_time(value):
    # Python 3.9's fromisoformat does not know the `Z` suffix
    dt = datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


class Inbox:
    def __init__(self, directory, now, window_s):
        self.directory = directory
        self.now = parse_time(now) if isinstance(now, str) else now
        self.window_s = window_s

    def _path(self, terminal):
        if not _FILE_NAME.fullmatch(terminal):
            raise ValueError("not a terminal name: %r" % terminal)
        return os.path.join(self.directory, terminal + ".jsonl")

    def record(self, terminal, from_terminal, from_space):
        """Append a message from `from_terminal` that reached `terminal`; keep 7 days and 500 lines (HK-UP-9).

        The file is rewritten as a whole through a rename (GEN-9), under a lock, so that parallel hooks lose
        nothing and a reader never sees half a line. Raises OSError; the caller lets the message pass anyway."""
        path = self._path(terminal)
        os.makedirs(self.directory, exist_ok=True)
        entry = {"ts": self.now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "from_terminal": from_terminal,
                 "from_space": from_space, "to_terminal": terminal}
        with open(os.path.join(self.directory, ".lock-" + terminal), "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                with open(path, encoding="utf-8") as f:
                    old = f.read().splitlines()
            except OSError:
                old = []
            kept = [line for line in old if self._fresh(line)]
            kept.append(json.dumps(entry))
            atomic_write(path, "\n".join(kept[-MAX_LINES:]) + "\n")

    def _fresh(self, line):
        try:
            return parse_time(json.loads(line)["ts"]) >= self.now - RETENTION
        except (ValueError, KeyError, TypeError):
            return False

    def recent(self, terminal):
        """Journal entries of `terminal` inside the reply window, newest first."""
        if self.window_s <= 0:
            return []
        try:
            with open(self._path(terminal), encoding="utf-8") as f:
                lines = f.read().splitlines()
        except (OSError, ValueError):
            return []
        found = []
        for line in lines:
            try:
                entry = json.loads(line)
                when = parse_time(entry["ts"])
                if not isinstance(entry["from_terminal"], str):
                    continue
            except (ValueError, KeyError, TypeError):
                continue
            if 0 <= (self.now - when).total_seconds() <= self.window_s:
                found.append((when, entry))
        return [entry for _when, entry in sorted(found, key=lambda pair: pair[0], reverse=True)]

    def heard_from(self, terminal, senders):
        """Did any of `senders` (terminal addresses) write to `terminal` within the window?"""
        senders = set(senders)
        return any(e["from_terminal"] in senders for e in self.recent(terminal))
