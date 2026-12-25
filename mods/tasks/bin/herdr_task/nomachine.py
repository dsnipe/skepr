"""SF-198: a check that GitHub found no machine for. Its job never started, so nothing was tested and nothing is broken:
the failed jobs are run again by themselves, a few times with a growing pause, and nobody is called meanwhile. Used for a
watched base branch (ghnews.main_check), a task's pull request (excused) and a merge-queue group (systemic.dropped).

How GitHub's API shows such a job: completed, "cancelled", no steps, and an annotation that says no runner took it. A run
a person cancelled and a job over its time limit are "cancelled" too: only the annotation tells them apart."""

import json
import re

from .base import keep, now
from .github import BAD, _run_of, gh, when


PAUSES = (10, 30, 60)       # minutes before each new try, counted from the end of the one before
LOST_MS = 3600000           # a try GitHub took but never shows for this long: given up, as a refused one
GOING_MS = 3 * 3600000      # a base branch's watch outlasts its end this long for tries under way
NOT_ACQUIRED = re.compile(r"not acquired by runner", re.I)


def ask(*path):
    ok, out, _ = gh("api", *path)
    try:
        return json.loads(out) if ok else None
    except ValueError:
        return None


def lacked_machine(repo, job):
    """Whether no machine took this failed job; None when GitHub couldn't say."""
    if job.get("steps"):
        return False
    notes = ask(f"repos/{repo}/check-runs/{job.get('id')}/annotations")
    if not isinstance(notes, list):
        return None
    return any(NOT_ACQUIRED.search(str(n.get("message") or "")) for n in notes if isinstance(n, dict))


def closing(job, jobs):
    """Whether this failed job is one that waits for all the others and wants each green: GitHub makes such a job last,
    once they ended (those that got no machine too). A skipped job counts for nothing: it may be made at any time."""
    jobs = [j for j in jobs if j.get("conclusion") != "skipped"]
    made = when(job.get("created_at"))
    before = [j for j in jobs if made and (when(j.get("created_at")) or made) < made]
    return len(before) == len(jobs) - 1 > 0 and all((when(j.get("completed_at")) or made * 2) <= made + 5000 for j in before)


def look(repo, runs):
    """Why these failed Actions runs (ids) failed: None when GitHub couldn't say, {"real": True} when anything but a
    missing machine is behind it, else {"names": the jobs without one, "also": the last job, red with them, "green": those
    that passed, "ended": when the last one ended (ms), "running": some job hasn't ended, or the run began again and
    nothing in it failed yet}. The one job excused beside them is the run's last: two red ones, or one made before the
    others ended, are failures of their own."""
    out = {"names": [], "also": [], "green": [], "ended": 0, "running": False}
    for run in runs:
        pages = ask("--paginate", "--slurp", f"repos/{repo}/actions/runs/{run}/jobs?per_page=100")
        try:
            jobs = [j for page in pages for j in page["jobs"]]
        except (TypeError, KeyError):
            return None
        failed = [j for j in jobs if (j.get("conclusion") or "").upper() in BAD | {"STALE"}]
        lost = []
        for j in failed:
            no = lacked_machine(repo, j)
            if no is None:
                return None
            if no:
                lost.append(j)
        rest = [j for j in failed if j not in lost]
        if not failed and all(j.get("status") == "completed" for j in jobs):
            # it began again and no job shows it yet, it is green by now, or GitHub failed it outside its jobs
            it = ask(f"repos/{repo}/actions/runs/{run}")
            if not isinstance(it, dict):
                return None
            if it.get("status") == "completed" and it.get("conclusion") != "success":
                return {"real": True}
        if (failed and not lost) or len(rest) > 1 or not all(closing(j, jobs) for j in rest):
            return {"real": True}
        out["names"] += [j.get("name") or "a job" for j in lost]
        out["also"] += [j.get("name") or "a job" for j in rest]
        out["green"] += [j.get("name") or "a job" for j in jobs if j.get("conclusion") == "success"]
        out["ended"] = max([out["ended"], *(when(j.get("completed_at")) or 0 for j in failed)])
        out["running"] = out["running"] or not failed or any(j.get("status") != "completed" for j in jobs)
    return out if runs else None


def record(old, sha):
    """The tries kept for commit sha: old when it is that commit's, else new ones. {"sha", "since", "n": tries made,
    "at": when the last was, "sig" and "found": look()'s last answer and what it was about, "refused": why GitHub didn't
    run them again, "over": its news went out}."""
    return old if (old or {}).get("sha") == sha else {"sha": sha, "since": now(), "n": 0}


def seen(r, sig, repo, runs):
    """look(), asked once per result (sig names it: the runs' attempts, or their jobs) and try. What was known before the
    last try isn't its result."""
    sig = f"{r['n']} {sig}"
    if r.get("sig") == sig:
        return r["found"]
    found = look(repo, runs)
    if found and (found.get("real") or not found["running"] and found["ended"] > r.get("at", 0)):
        r["sig"], r["found"] = sig, found
    return found


def step(r, found):
    """What the record says to do about found: "wait", "try" (its pause is over), "over" (every try made, still no
    machine) or "refused" (GitHub didn't run them again)."""
    if r.get("refused"):
        return "refused"
    if found["running"]:
        return "wait"
    if r["n"] and found["ended"] <= r["at"]:  # the last try's result isn't there yet
        return "refused" if now() - r["at"] > LOST_MS else "wait"
    if r["n"] >= len(PAUSES):
        return "over"
    return "wait" if now() < found["ended"] + PAUSES[r["n"]] * 60000 else "try"


def run_again(s, r, repo, runs):
    """One more try: the failed jobs of these runs, on GitHub. Counted on disk before GitHub is asked, so a pass cut
    short never starts them twice. Returns step()'s word after it."""
    r["n"], r["at"] = r["n"] + 1, now()
    keep(s)
    for run in runs:
        ok, _, err = gh("run", "rerun", str(run), "--repo", repo, "--failed")
        if not ok and "already running" not in (err or ""):
            r["refused"] = (err or "GitHub refused")[:200]
            s.dirty = True
            return "refused"
    return "wait"


def going(r):
    """A base branch's tries are under way: its watch goes on for them."""
    return bool(r) and not (r.get("over") or r.get("refused") or (r.get("found") or {}).get("real")) \
        and now() - max(r["since"], r.get("at") or 0) < GOING_MS


def excused(t, v, s=None):
    """A pull request's view (v: pr_view's answer) with the checks that failed only for want of a machine shown as still
    running, so it waits and is no problem of anyone's; every other failure as it is. "no_machine" on it: {"names", "over":
    every try made}. s: the open list, given by the tick alone: a try that is due is made."""
    pr = t.get("pr") or {}
    rows = v.get("statusCheckRollup") or []
    bad = [c for c in rows if (c.get("conclusion") or c.get("state") or "").upper() in BAD]
    if v.get("state") != "OPEN" or not bad:
        return v
    runs = sorted({_run_of(c) or 0 for c in bad})
    if not runs[0]:
        return v  # not a check of GitHub Actions
    r = record(pr.get("no_machine"), v.get("headRefOid"))
    found = seen(r, ",".join(sorted(c["detailsUrl"] for c in bad)), pr["repo"], runs)
    if not found and r["n"] and now() - r["at"] < LOST_MS:
        found = {"names": [], "running": True}  # no answer while it runs again: that is no failure
    if not found:
        return v
    pr["no_machine"] = r
    if found.get("real"):
        return v
    todo = step(r, found)
    if todo == "try" and s:
        todo = run_again(s, r, pr["repo"], runs)
    if todo == "refused":
        return v
    return {**v, "statusCheckRollup": [{**c, "status": "IN_PROGRESS", "conclusion": ""} if c in bad else c for c in rows],
            "no_machine": {"names": found["names"], "over": todo == "over"}}


def words(names):
    """The attention of a pull request whose tries are over (it begins as CHECKS_STUCK: the person's, not its agent's)."""
    more = f" + {len(names) - 3} more" if len(names) > 3 else ""
    return (f"Checks not starting on GitHub: no machine was found for {', '.join(names[:3])}{more} in {len(PAUSES) + 1} tries. "
            "The code is not at fault.")
