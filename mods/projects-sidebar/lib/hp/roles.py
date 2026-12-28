"""What role block each terminal was last given (docs/projects/09a 5.5, HK-RR-*; decision Q-33).

One small file per terminal under `DATA/state/roles/<terminal>.json`: `{"key", "sha", "project"[, "retry_after"]}` = a hash of the projects.json and
the prompts the terminal was last judged against (`state_key`), the 8-character `sha` of the role block it was handed
(null: none) and that block's project. A prompt that finds the same `key` has nothing to ask; a changed key makes the
hook compare the `sha` of the block the terminal should have now with the stored one. Writes are atomic (GEN-9); an unreadable
or wrongly shaped file is "no state"; the directory is pruned by age and by count so that it cannot grow without bound.
"""
import hashlib
import json
import math
import os
import re
import time

from hp.fsutil import atomic_write
from hp.render import escape

MAX_FILES = 500
MAX_AGE_S = 14 * 24 * 3600      # a terminal that has not been judged for two weeks is gone (its file is pruned)
TOUCH_AFTER_S = 24 * 3600       # a live terminal's file is touched at most this often so that it is not pruned
_NAME = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9._-]*")
_SHA = re.compile(r'^<hp-role [^>]*\bsha="([0-9a-f]{8})"')


def state_key(projects_path, prompts_dir, leads=b""):
    """What a terminal was judged against: the first 16 characters of the sha256 of the projects.json bytes and of every prompt
    (`*.md`, name and bytes) in the prompts folder, or None when projects.json cannot be read. A changed prompt changes the
    block's text and so its sha, which is why the prompts are part of the key (a `skepr update` reaches running sessions). `leads`
    (leads.state): which session leads each project, so a new lead and the one it was before hear it with their next prompt."""
    try:
        with open(projects_path, "rb") as f:
            digest = hashlib.sha256(f.read())
    except OSError:
        return None
    try:
        for name in sorted(os.listdir(prompts_dir)):
            if name.endswith(".md"):
                with open(os.path.join(prompts_dir, name), "rb") as f:
                    digest.update(b"\0" + name.encode("utf-8") + b"\0" + f.read())
    except OSError:
        pass
    digest.update(leads)
    return digest.hexdigest()[:16]


def block_sha(block):
    """The `sha` attribute of a role block, or None."""
    m = _SHA.match(block)
    return m.group(1) if m else None


def unescape(text):
    """The inverse of render.escape, for a value read back from a block header."""
    return text.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")


def none_block(project, said=None):
    """The block that withdraws a role (HK-RR-5): the one block that has no `sha`. `said` is how its text names the project."""
    return ('<hp-role project="%s" role="none">You are no longer in project %s; this replaces your earlier project role. '
            'No project rules apply to you now.</hp-role>' % (escape(project), escape(said or project)))


def _finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


class RoleState:
    def __init__(self, directory):
        self.directory = directory

    def _path(self, terminal):
        if not isinstance(terminal, str) or not _NAME.fullmatch(terminal):
            raise ValueError("not a terminal name: %r" % (terminal,))
        return os.path.join(self.directory, terminal + ".json")

    def get(self, terminal):
        """The state of `terminal`, or None (no file, unreadable, wrong shape)."""
        try:
            with open(self._path(terminal), encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            return None
        if (not isinstance(data, dict) or not isinstance(data.get("key"), str)
                or not (data.get("sha") is None or isinstance(data.get("sha"), str))
                or not (data.get("project") is None or isinstance(data.get("project"), str))
                or (data.get("sha") is not None and data.get("project") is None)
                or not (data.get("said") is None or isinstance(data.get("said"), str))
                or not (data.get("retry_after") is None or _finite(data.get("retry_after")))):
            return None
        data.pop("pending", None)        # a file an older version wrote (the background judging, removed in M5.4): the field is ignored and the next write leaves it out
        return data

    def put(self, terminal, key, sha, project, retry_after=None, said=None):
        """`retry_after` (epoch seconds) is set when judging could not decide: the same key is then not judged again before it.
        `said` is the project's name for the withdrawal, kept only when it differs from the id: the project may be gone by then."""
        data = {"key": key, "sha": sha, "project": project}
        if said and said != project:
            data["said"] = said
        if retry_after is not None:
            data["retry_after"] = retry_after
        atomic_write(self._path(terminal), json.dumps(data) + "\n")
        self.prune()

    def drop(self, terminal):
        try:
            os.unlink(self._path(terminal))
        except FileNotFoundError:
            pass

    def touch(self, terminal):
        """Keep a live terminal's file from aging out (at most once a day)."""
        path = self._path(terminal)
        try:
            if time.time() - os.path.getmtime(path) > TOUCH_AFTER_S:
                os.utime(path, None)
        except OSError:
            pass

    def prune(self):
        """Remove the files of terminals not judged for MAX_AGE_S, then the oldest ones above MAX_FILES."""
        try:
            entries = []
            for name in os.listdir(self.directory):
                if name.endswith(".json") and not name.startswith("."):
                    path = os.path.join(self.directory, name)
                    entries.append((os.path.getmtime(path), path))
        except OSError:
            return
        now = time.time()
        entries.sort()
        doomed = [p for m, p in entries if now - m > MAX_AGE_S]
        keep = [e for e in entries if e[1] not in doomed]
        doomed += [p for _m, p in keep[:max(0, len(keep) - MAX_FILES)]]
        for path in doomed:
            try:
                os.unlink(path)
            except OSError:
                pass
