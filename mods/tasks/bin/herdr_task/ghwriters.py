"""Who wrote a comment or review on a pull request (SF-320). In a public repository anybody can write one, so only words
by someone who may push to the repository reach its agent as a wish."""

import re

from .base import now
from .github import denied, gh

KNOWN_MS = 3600000   # how long GitHub's answer about a writer is kept
LOOKS = 10           # writers asked about in one pass at most: the rest wait for the next
TRIES = 3            # looks without an answer before a comment stays with the outsiders'
OUTSIDE_KEPT = 50    # comments by outsiders remembered on a task
PUSHES = ("admin", "write")  # GitHub's words for it: "maintain" comes as write, "triage" as read
LOGIN = re.compile(r"[A-Za-z0-9_-]{1,64}")


def asked(path, jq):
    """(answer, settled) of one look: settled False when GitHub gave none this time (the network, a rate limit)."""
    ok, out, err = gh("api", path, "--jq", jq)
    if ok:
        return out.strip(), True
    err = (err or "").lower()
    return None, "rate limit" not in err and ("http 404" in err or denied(err))


def may_push(repo, login):
    """Whether this account may push to the repository: GitHub's permission on it, not the word beside the name (a
    "collaborator" can be read only, and in a public repository everybody has "read"). Where this token may not ask, only
    its own account is known. None: no answer this time."""
    word, settled = asked(f"repos/{repo}/collaborators/{login}/permission", ".permission")
    if word is not None:
        return word in PUSHES
    if not settled:
        return None
    me, settled = asked("user", ".login")
    return me.lower() == login.lower() if me else (False if settled else None)


def standing(s, repo, c, looks):
    """A comment's writer (c: pr_comments()'s row): "push", "app" (one the repository installed), "outside", or None when
    GitHub gave no answer yet. One look per writer, kept for KNOWN_MS in the task list; looks: [how many are left]."""
    if c.get("by") == "Bot":
        # GitHub's own word for an app's account: nobody can sign up as one, and an app writes only where it is installed.
        return "app"
    login = c.get("login") or ""
    if not LOGIN.fullmatch(login):
        return "outside"
    kept = s.data.get("gh_writers") or {}
    who = {k: x for k, x in (kept.get("who") or {}).items() if now() - x["at"] < KNOWN_MS} if kept.get("repo") == repo else {}
    known = who.get(login.lower())
    if not known:
        if looks[0] <= 0:
            return None
        looks[0] -= 1
        can = may_push(repo, login)
        if can is None:
            return None
        known = who[login.lower()] = {"can": can, "at": now()}
        s.data["gh_writers"] = {"repo": repo, "who": who}
        s.dirty = True
    return "push" if known["can"] else "outside"


def sort_out(s, pr, rows):
    """Who wrote each of a pull request's comments (rows: all there are now): pr["sorted"] {id: "push" | "app" | "outside"},
    each settled once, whenever it was written. The outsiders' words go nowhere: who wrote, when and the link are kept in
    pr["outside"] for the person. One whose writer GitHub couldn't tell counts there too, and is looked at again
    (pr["held"]), TRIES times. {id: standing or None} of them all."""
    looks, met, held = [LOOKS], {}, {}
    there = {c["id"] for c in rows}
    known = {i: k for i, k in (pr.get("sorted") or {}).items() if i in there}
    left_out = {x["id"]: x for x in pr.get("outside") or [] if x["id"] in there}
    for c in rows:
        if c["id"] in known:
            continue
        key = (c.get("by"), c.get("login"))
        if key not in met:
            left = looks[0]
            met[key] = standing(s, pr["repo"], c, looks), looks[0] < left
        is_, tried = met[key]
        if is_ is None:
            n = (pr.get("held") or {}).get(c["id"], 0) + tried
            if n < TRIES:
                held[c["id"]] = n
            else:
                is_ = "outside"
        if is_:
            known[c["id"]] = is_
        if is_ in ("push", "app"):
            left_out.pop(c["id"], None)
        else:
            left_out[c["id"]] = {"id": c["id"], "who": c["who"], "url": c["url"], "at": c["at"]}
    pr["sorted"], pr["held"] = known, held
    pr["outside"] = sorted(left_out.values(), key=lambda x: x["at"])[-OUTSIDE_KEPT:]
    s.dirty = True
    return {c["id"]: known.get(c["id"]) for c in rows}


def outside(t):
    """What its Accept card and `show` say of comments by people not known to be able to push: {count, more (there may be
    others), who (the newest writers, three at most), writers (how many), url (the newest comment)}, or None. Never their words."""
    rows = (t.get("pr") or {}).get("outside") or []
    if not rows:
        return None
    who = list(dict.fromkeys(x["who"] for x in reversed(rows)))
    return {"count": len(rows), "more": len(rows) >= OUTSIDE_KEPT, "who": who[:3], "writers": len(who),
            "url": rows[-1]["url"] or t["pr"].get("url") or ""}
