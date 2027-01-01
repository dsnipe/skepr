"""A task's proof and what its Accept card shows (as Skepr's merge card): the proof artifact
its agent made, and the evidence from Git, GitHub and that artifact, never the agent's own words
(only its summary)."""

import itertools
import os
import re

from .base import Fail, git, WHERE
from .github import BAD, CANT_READ_CHECKS, PENDING, pr_view
from . import nomachine
from .ghwriters import outside
from .store import left, lists_of, project_id, read_list, slot_names, slug_of

ARTIFACTS = WHERE.path("artifacts")
# Files named on the card, and commits.
FEW = 3
# Its Markdown documents shown in full on the card (SHEP-273, #1150): at most this many, each cut at this many characters.
DOCS = 5
DOC_MAX = 60000
MARKDOWN = re.compile(r"\.(md|markdown)$", re.I)


def artifacts_of(folder):
    """This folder's artifacts, newest first: from the list herdr-artifact uses for it (its rule, also after the repo
    was moved or renamed)."""
    pid = project_id(folder) if os.path.isdir(os.path.join(folder, ".git")) else None
    lists = lists_of(folder)
    mine = {os.path.basename(p) for p, _ in lists}
    folders = {d["folder"] for _, d in lists}
    slots = list(itertools.islice(slot_names(folder), 2))
    found = []
    try:
        names = os.listdir(ARTIFACTS)
    except OSError:
        return []
    for name in (n for n in names if n.endswith(".json")):
        d = read_list(os.path.join(ARTIFACTS, name))
        old = d.get("folder") if isinstance(d, dict) else None
        if not isinstance(old, str):
            continue
        theirs = d.get("project_id")
        same = theirs == pid if theirs else name in mine or old in folders
        if old == folder or (pid and same and left(old, folder, pid, sure=bool(theirs))):
            slot = slots.index(name[:-5]) if name[:-5] in slots else len(slots)
            foreign = bool(pid and theirs and theirs != pid)
            arts = d.get("artifacts") or []
            newest = max((a.get("at") or 0 for a in arts), default=0)
            found.append(((foreign, old != folder, name[:-5] != slug_of(old), slot, -newest, name), arts))
    return min(found, key=lambda f: f[0])[1] if found else []


def find_proof(s, t, given=None):
    """The task's proof artifact, {id, title}: the one given (ready --proof <id>), else its newest
    artifact titled as a proof ("HAT-2: ... · Proof") since it started. None: it made none. A proof
    is always a recipe (the person accepts from their phone too): a custom panel is refused."""
    arts = artifacts_of(s.loc["folder"])
    if given:
        a = next((a for a in arts if a.get("id") == given.strip()), None)
        if not a:
            raise Fail(f"No artifact {given} in {s.loc['folder']} (herdr-artifact list shows them).")
    else:
        ref, since = s.ref(t).upper(), t.get("started") or 0
        mine = [a for a in arts if (a.get("task") or "").upper() == ref and re.search(r"\bproof\b", a.get("title") or "", re.I)
                and (a.get("at") or 0) >= since]
        a = mine[0] if mine else None
    if not a:
        return None
    files = a.get("files") or []
    if "main.js" in files or "recipe.json" not in files:
        raise Fail(f"Your proof {a['id']} is a custom panel, which the person can't open on their phone. Make it a recipe "
                   f"(recipe.json; `herdr-artifact guide`, A task's proof), `herdr-artifact update {a['id']} <dir>`, then run ready again.")
    return {"id": a["id"], "title": a.get("title") or a["id"]}


def task_artifacts(s, t, proof=None):
    """The other artifacts its agent published for it since it started (a research task's report),
    newest first, [{id, title}]: linked on its Accept card beside its proof (SHEP-96)."""
    ref, since, skip = s.ref(t).upper(), t.get("started") or 0, (proof or {}).get("id")
    return [{"id": a["id"], "title": a.get("title") or a["id"]} for a in artifacts_of(s.loc["folder"])
            if a.get("id") and a["id"] != skip and (a.get("task") or "").upper() == ref and (a.get("at") or 0) >= since]


def numstat(out, files):
    """git --numstat lines added into files {path: [added, removed]} (binary files count 0)."""
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) == 3:
            a, r, path = parts
            cur = files.setdefault(path, [0, 0])
            cur[0] += int(a) if a.isdigit() else 0
            cur[1] += int(r) if r.isdigit() else 0


def name_status(out, seen):
    """git --name-status lines into seen {path: "A" | "M"}, oldest first (a file added, then changed, stays new);
    a deleted one goes (it may come back, as new)."""
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) != 2:
            continue
        kind, path = parts[0][:1], parts[1]
        if kind == "D":
            seen.pop(path, None)
        elif kind in ("A", "M"):
            seen.setdefault(path, kind)


def docs_of(main, rev, changed, only):
    """Its new and changed Markdown files as they are at rev, for the card to render (SHEP-273, #1150):
    {count, only (every file it changed is Markdown: a plan's, an email draft's task), list: [{path, new, text,
    cut}]}, new ones first; None when it changed none. changed is {path: "A" | "M"}, any file."""
    paths = sorted((p for p in changed if MARKDOWN.search(p)), key=lambda p: (changed[p] != "A", p))
    if not paths:
        return None
    out = []
    for p in paths[:DOCS]:
        try:
            ok, text, _ = git(main, "show", f"{rev}:{p}")
        except (UnicodeDecodeError, ValueError):
            ok, text = False, ""
        if not ok:
            continue
        cut = len(text) > DOC_MAX
        if cut:
            text = text[:DOC_MAX]
            text = text[:text.rfind("\n")] if "\n" in text else text
        out.append({"path": p, "new": changed[p] == "A", "text": text, "cut": cut})
    return {"count": len(paths), "only": only, "list": out} if out else None


def checks_of(t):
    """GitHub's checks on its pull request, in words: {state, text}; failed, running and skipped say so,
    so a green one is never assumed."""
    if not t.get("pr"):
        return {"state": "none", "text": "No GitHub checks here"}
    v = pr_view(t)
    if not v:
        return {"state": "unknown", "text": "Couldn't ask GitHub"}
    v = nomachine.excused(t, v)
    rows = v.get("statusCheckRollup") or []
    word = lambda c: (c.get("conclusion") or c.get("state") or "").upper()
    bad = [c.get("name") or c.get("context") or "a check" for c in rows if word(c) in BAD]
    running = [c for c in rows if (c.get("status") or c.get("state") or "").upper() in PENDING and not c.get("conclusion")]
    if bad:
        return {"state": "failed", "text": f"{len(bad)} failing: " + ", ".join(bad[:FEW])}
    if (v.get("no_machine") or {}).get("over"):
        return {"state": "unknown", "text": "GitHub found no machine for " + ", ".join(v["no_machine"]["names"][:FEW])}
    if running:
        return {"state": "running", "text": f"{len(running)} of {len(rows)} still running"}
    if v.get("checks_unknown"):
        # SHEP-179: this machine's GitHub token can't read its checks: never said to pass
        return {"state": "unknown", "text": CANT_READ_CHECKS}
    if not rows:
        return {"state": "none", "text": "No checks on its pull request"}
    # a skipped check ran nothing (this repository's macOS job on a pull request): never counted as passed
    skipped = [c.get("name") or c.get("context") or "a check" for c in rows if word(c) == "SKIPPED"]
    if not skipped:
        return {"state": "passed", "text": f"All {len(rows)} passed"}
    left = f"{len(skipped)} skipped: " + ", ".join(skipped[:FEW])
    if len(skipped) == len(rows):
        return {"state": "none", "text": left}
    return {"state": "passed", "text": f"{len(rows) - len(skipped)} passed, {left}"}


def evidence(s, t):
    """What an Accept card shows: {summary, details, commits: {count, list}, diff: {files, added, removed,
    list} or None, docs (its Markdown files to read: docs_of) or None, git (False: not a git folder), scope, checks,
    proof, outside (comments on its pull request by people not known to be able to push: who and where, never the words) or
    None, artifacts (its others), merges (Accept merges its branch first: an open pull request or commits past its
    base; the button says so)}."""
    main, out = s.loc["folder"], {"summary": t.get("summary"), "details": t.get("details"), "proof": t.get("proof") or find_proof(s, t)}
    out["artifacts"] = task_artifacts(s, t, out["proof"])
    out["outside"] = outside(t)
    commits, files, changed, rev = [], {}, {}, None
    fmt = "--format=%h%x09%s"
    if s.loc["kind"] != "repo":
        out.update(git=False, commits={"count": 0, "list": []}, diff=None, checks=checks_of(t), merges=False)
        return out
    if t.get("mode") == "worktree" and t.get("branch"):
        # Its branch past where it meets its base: exactly what Accept merges.
        ok, tip, _ = git(main, "rev-parse", "--verify", "--quiet", f"refs/heads/{t['branch']}")
        tip = tip if ok and tip else t.get("head")
        base = t.get("base") or "main"
        since = base if git(main, "rev-parse", "--verify", "--quiet", base)[0] else t.get("start")
        if tip and since:
            ok, log, _ = git(main, "log", fmt, f"{since}..{tip}")
            commits = [line.split("\t", 1) for line in log.splitlines() if "\t" in line] if ok else []
            ok, diff, _ = git(main, "diff", "--numstat", f"{since}...{tip}")
            if ok:
                numstat(diff, files)
            else:
                files = None
            ok, names, _ = git(main, "diff", "--name-status", "--no-renames", f"{since}...{tip}")
            if ok:
                name_status(names, changed)
            rev = tip
        out["scope"] = f"{t['branch']} into {base}"
    else:
        # In the folder itself: the commits made here while it worked (other work committed here
        # meanwhile counts too, so the card says "while it worked").
        # not ready yet: no end (a missing ready_at once read as "until 60 s after 1970": a flaky empty card)
        start, end = (t.get("started") or 0) // 1000, (t["ready_at"] // 1000 + 60) if t.get("ready_at") else None
        # git reads --since=@0 as now (nothing): no start known, no lower bound
        rng = ([f"--since=@{start}"] if start else []) + ([f"--until=@{end}"] if end else [])
        ok, log, _ = git(main, "log", fmt, *rng)
        commits = [line.split("\t", 1) for line in log.splitlines() if "\t" in line] if ok else []
        ok, diff, _ = git(main, "log", "--numstat", "--format=", *rng)
        if ok:
            numstat(diff, files)
        else:
            files = None
        ok, names, _ = git(main, "log", "--reverse", "--name-status", "--no-renames", "--format=", *rng)
        if ok:
            name_status(names, changed)
        rev = "HEAD"
        out["scope"] = "committed here while it worked"
    out["git"] = True
    out["commits"] = {"count": len(commits), "list": [{"sha": c[0], "subject": c[1]} for c in commits[:FEW]]}
    out["diff"] = None if files is None else {
        "files": len(files), "added": sum(v[0] for v in files.values()), "removed": sum(v[1] for v in files.values()),
        "list": [{"path": p, "added": v[0], "removed": v[1]} for p, v in sorted(files.items(), key=lambda x: -(x[1][0] + x[1][1]))[:FEW]]}
    out["docs"] = docs_of(main, rev, changed, bool(changed) and all(MARKDOWN.search(p) for p in changed)) if rev else None
    out["checks"] = checks_of(t)
    # What Accept does (cmd_accept): a worktree task's branch with work of its own is merged first; else only done.
    out["merges"] = bool(t.get("mode") == "worktree" and t.get("branch") and (t.get("pr") or commits)
                         and not (t.get("pr") or {}).get("closed"))  # #1106: closed on GitHub, Accept merges nothing
    return out
