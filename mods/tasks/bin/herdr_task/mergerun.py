"""Fast local merges (SF-76): `herdr-task merge-run`, what a task's agent runs once its merge is asked for and its
space has a merge check (tasks.merge_check).

It takes the folder's merge lock and every accepted task waiting to merge there into the same base, rebases them one
after another in the calling task's worktree (detached), runs ONE check on the result and fast-forwards the base to it:

- nothing to check: the base hasn't moved and the branch is exactly what said ready (as Accept's own fast-forward);
- light: every branch rebased cleanly and nothing that landed before it touches a file it touches, and Settings >
  Tasks > Merge check after a clean rebase is light. tasks.merge_check_light, else test/tools/run_light.py;
- full: everything else, with tasks.merge_check as before.

A batch whose check fails is tried again one task at a time. A merge not fully checked is noted for the base: once no
merge waits, the tick runs the full check on the base in the background (main_check_pass), and a failure there is news
to the space's Assistant naming the merges since the last green base.

The work runs in a process of its own (_merge-job): merge-run waits for it up to --wait seconds and, run again, keeps
waiting for the same one. A check takes longer than an agent's shell lets a command run."""

import fcntl
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

from .base import ENTRY, Fail, git, now, STORE
from .sent import done
from .settings import settings_for
from .store import locate, LONG_WAIT, open_store, Store

DIR = os.path.join(STORE, ".merge")
RUNS = "runs.jsonl"  # in DIR: one line per check run, with its times (stats.py reads it, SF-105)
WAIT_S = 540
STILL_RUNNING = 3
CHECK_TIMEOUT_S = 2 * 3600
BUSY_WAIT_S, BUSY_TRIES = 30, 120
# test/tools/run_fork.py refuses while another suite runs on the machine: waited for, never a failed check
BUSY = ("another test run is going on", "a run_fork run of this repo is going on")
LIGHT_SCRIPT = os.path.join("test", "tools", "run_light.py")
KINDS = ["none", "light", "full"]


def checks_for(s, t):
    """(the full merge check, the light one, "light" or "full") for this task's space; no full one: ""."""
    k = settings_for(s, t.get("space"))["tasks"]
    mode = "full" if k.get("merge_rebase") == "full" else "light"
    return str(k.get("merge_check") or "").strip(), str(k.get("merge_check_light") or "").strip(), mode


def base_of(t):
    return t.get("base") or "main"


def rev(folder, ref):
    ok, out, _ = git(folder, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}")
    return out if ok and out else None


def files_between(folder, a, b):
    ok, out, err = git(folder, "diff", "--name-only", "--no-renames", "-z", f"{a}..{b}")
    if not ok:
        raise Fail(f"git diff {a[:8]}..{b[:8]} failed: {err}")
    return {f for f in out.split("\0") if f}


def clean(wt, untracked=False):
    """Nothing uncommitted in wt; with `untracked`, no new files git doesn't know yet either."""
    ok, out, _ = git(wt, "status", "--porcelain", f"--untracked-files={'normal' if untracked else 'no'}")
    return ok and not out


def on_branch(wt):
    ok, out, _ = git(wt, "symbolic-ref", "--quiet", "--short", "HEAD")
    return out if ok else None


def rebasing(wt):
    for d in ("rebase-merge", "rebase-apply"):
        ok, p, _ = git(wt, "rev-parse", "--path-format=absolute", "--git-path", d)
        if ok and os.path.isdir(p):
            return True
    return False


def waiting(t):
    return bool(t.get("merge_requested") and t["state"] != "done" and t.get("mode") == "worktree"
                and t.get("worktree") and t.get("branch") and not t.get("pr"))


class Member:
    """One task in a merge run: its branch's tip, and what rebasing it gave."""

    def __init__(self, s, t, tip):
        self.id, self.ref, self.wt, self.branch = t["id"], s.ref(t), t["worktree"], t["branch"]
        self.head, self.tip = t.get("head"), tip
        self.order = (t.get("accepted_at") or t.get("merge_requested") or 0, t["id"])
        self.new = self.kind = self.why = None


def members_for(s, caller, say):
    """The calling task and every other accepted task that can merge with it, oldest Accept first. Another task joins
    only as it was accepted: its worktree clean, on its branch, at the commit it said ready at."""
    main, out = s.loc["folder"], []
    cmd = checks_for(s, caller)
    for t in s.data["tasks"]:
        if not waiting(t) or base_of(t) != base_of(caller):
            continue
        tip = rev(main, f"refs/heads/{t['branch']}")
        if t is not caller:
            wt = t["worktree"]
            if not (tip and tip == t.get("head") and os.path.isdir(wt) and checks_for(s, t) == cmd
                    and on_branch(wt) == t["branch"] and clean(wt, untracked=True) and not rebasing(wt)):
                say(f"{s.ref(t)} waits too, but not as it was accepted (new work, or a busy worktree): it merges by itself")
                continue
            if t.get("merge_failed") == tip:
                say(f"{s.ref(t)} waits too, but its check failed as it is: left out until its agent changes it")
                continue
        out.append(Member(s, t, tip))
    return sorted(out, key=lambda m: m.order)


def copy_sources(main, *revs):
    """{mods/<mod>/<name>: its source (lib/<name>, or core/<name>)} for the copies lib/COPIES lists at these commits."""
    out = {}
    for r in revs:
        ok, text, _ = git(main, "show", f"{r}:lib/COPIES")
        for line in (text.splitlines() if ok else []):
            line = line.split("#", 1)[0].strip()
            if ":" in line:
                name, mods = line.split(":", 1)
                name = name.strip()
                for mod in mods.split():
                    out[f"mods/{mod}/{name}"] = name if name.startswith("core/") else f"lib/{name}"
    return out


def shared_touch(files, copies):
    """files with the sync bookkeeping folded away: lib/COPIES is dropped, and a copy bin/sync-shared writes counts as its
    source (so one change to a shared file is one touch)."""
    return {copies.get(f, f) for f in files if f != "lib/COPIES"}


def classify(main, m, base_sha, before, mb):
    """(kind, why) for one branch rebased onto `before` (the base, plus the batch's tasks before it)."""
    if not m.head or m.tip != m.head:
        return "full", "its branch has commits since it said ready"
    landed = files_between(main, mb, before)
    if not landed:
        return "none", f"nothing landed since it was tested"
    mine = files_between(main, mb, m.tip)
    copies = copy_sources(main, before, m.tip)
    both = sorted(shared_touch(landed, copies) & shared_touch(mine, copies))
    if both:
        return "full", "what landed since touches files it touches: " + ", ".join(both[:5]) + (f" and {len(both) - 5} more" if len(both) > 5 else "")
    why = f"clean rebase, and none of the {len(landed)} file{'s' if len(landed) != 1 else ''} that landed since is one it touches"
    if (landed & mine) and not both:
        why += " (lib/COPIES and the copies bin/sync-shared writes don't count: they follow their source)"
    return "light", why


def stack(main, wt, base_sha, members, say):
    """Rebases the members one after another onto base_sha, in wt with HEAD detached. (the ones that rebased, the ones
    that conflicted); each gets .new, .kind and .why."""
    ok_members, conflicts, cur = [], [], base_sha
    for m in members:
        _, mb, _ = git(main, "merge-base", base_sha, m.tip)
        if not mb:
            m.why = f"its branch has no history in common with the base"
            conflicts.append(m)
            continue
        ok, merges, _ = git(main, "rev-list", "--merges", "--max-count=1", f"{mb}..{m.tip}")
        if merges or not ok:
            # A rebase would drop what its merge commits changed (a fix made while merging): taken only as it is.
            if cur != mb:
                m.why = "its branch has merge commits, which a rebase would drop"
                say(f"{m.ref}: {m.why}")
                conflicts.append(m)
                continue
            ok, _, err = git(wt, "checkout", "-q", "--detach", m.tip)
            if not ok:
                raise Stop(f"Couldn't check out {m.ref}'s branch to merge it: {err}")
            m.kind, m.why = classify(main, m, base_sha, cur, mb)
            m.new = cur = m.tip
            ok_members.append(m)
            continue
        ok, _, err = git(wt, "-c", "rebase.autoStash=false", "-c", "rebase.updateRefs=false", "rebase", "--onto", cur, mb, m.tip)
        if not ok:
            git(wt, "rebase", "--abort")
            git(wt, "checkout", "-q", "--detach", cur)
            m.why = f"it conflicts with {'the base' if cur == base_sha else 'the base and the tasks merging before it'}"
            say(f"{m.ref}: {m.why}")
            conflicts.append(m)
            continue
        m.kind, m.why = classify(main, m, base_sha, cur, mb)
        m.new = cur = rev(wt, "HEAD")
        ok_members.append(m)
    return ok_members, conflicts


def pick(members, light_cmd, full_cmd, mode, wt):
    """(kind, why, command) of the one check for these members."""
    kind = max((m.kind for m in members), key=KINDS.index)
    worst = [m for m in members if m.kind == kind]
    why = "; ".join((f"{m.ref}: {m.why}" if len(members) > 1 else m.why) for m in worst)
    if kind == "none":
        return kind, why, None
    if kind == "light":
        if mode == "full":
            return "full", "Settings say a full check after a clean rebase", full_cmd
        cmd = light_cmd or (f"python3 {LIGHT_SCRIPT}" if os.path.isfile(os.path.join(wt, LIGHT_SCRIPT)) else "")
        if not cmd:
            return "full", f"this repo has no light check (tasks.merge_check_light or {LIGHT_SCRIPT})", full_cmd
        return kind, why, cmd
    return kind, why, full_cmd


def tool_path(path=None):
    """PATH with the folders a task's agent finds its tools in (machine.PATHS: ~/.local/bin, /opt/homebrew/bin,
    ~/.bun/bin ...) added at the end: the scheduler's own PATH lacks them (bun), a worker's shell has them."""
    from .machine import PATHS
    have = [p for p in (os.environ.get("PATH", "") if path is None else path).split(os.pathsep) if p]
    return os.pathsep.join(have + [d for d in PATHS if d not in have])


NOT_FOUND = 127  # the shell's "command not found": a tool is missing, which says nothing about the code


def run_shell(cmd, cwd, env, out):
    """(exit code, its output's end), the whole output going to the open file out."""
    out.write(f"$ {cmd}\n")
    out.flush()
    start = out.tell()
    p = subprocess.Popen(["/bin/sh", "-c", cmd], cwd=cwd, env={**os.environ, "PATH": tool_path(), **env}, stdin=subprocess.DEVNULL,
                         stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        code = p.wait(timeout=CHECK_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(p.pid, 9)
        except OSError:
            p.kill()
        p.wait()
        code = 124
        out.write(f"\nStopped: still running after {CHECK_TIMEOUT_S // 3600} h.\n")
    out.flush()
    with open(out.name, errors="replace") as f:
        f.seek(start)
        return code, f.read()[-3000:]


def lock_file(slug, what, say=None):
    """An exclusive lock on <slug>.<what>.lock, waited for; closed to release it."""
    os.makedirs(DIR, exist_ok=True)
    f = open(os.path.join(DIR, f"{slug}.{what}.lock"), "a")
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        if say:
            say(f"waiting for {'another merge here' if what == 'merge' else 'another full check here'}")
        fcntl.flock(f, fcntl.LOCK_EX)
    return f


def set_up(folder, space, wt, out):
    """The space's "Before the agent starts" command (tasks.setup), in a merge's own worktree as in a task's: its
    dependencies. None when it passed or there is none, else what to say."""
    with Store(locate(folder), write=False) as s:
        cmd = str(settings_for(s, space)["tasks"].get("setup") or "").strip()
    if not cmd:
        return None
    code, tail = run_shell(cmd, wt, {}, out)
    return None if code == 0 else f"The setup command (Settings > Tasks > Before the agent starts) failed with exit code {code}, so no check ran:\n{tail.strip()[-800:]}"


def record_run(run, say):
    """Appends one check run. The numbers are for Insights only: a disk that refuses them never stops a merge."""
    try:
        os.makedirs(DIR, exist_ok=True)
        with open(os.path.join(DIR, RUNS), "a") as f:
            f.write(json.dumps(run) + "\n")
    except OSError as e:
        say(f"couldn't keep the check's run time: {e}")


def run_check(slug, kind, cmd, wt, base_sha, out, say, run):
    """(passed, the end of its output, its exit code). A full check holds the folder's suite lock and waits out another
    test run. `run` ({on, folder, space, tasks}) is recorded with the check's own times, the waits before it left out;
    a check that never really ran (a missing tool, another test run still going) is not."""
    env = {"HERDR_MERGE_BASE": base_sha}
    held = lock_file(slug, "suite", say) if kind == "full" else None
    try:
        for _ in range(BUSY_TRIES):
            start = now()
            code, tail = run_shell(cmd, wt, env, out)
            end = now()
            busy = kind == "full" and code != 0 and any(b in tail for b in BUSY)
            if not busy:
                break
            say(f"another test run is going on: trying again in {BUSY_WAIT_S} s")
            time.sleep(BUSY_WAIT_S)
        if not busy and code != NOT_FOUND:
            record_run({"start": start, "end": end, "kind": kind, "passed": code == 0, **run}, say)
        return code == 0, tail, code
    finally:
        if held:
            held.close()


def move_base(main, base, sha, was):
    """Fast-forwards the base branch to sha (from was). None when done, else why not."""
    if on_branch(main) == base:
        ok, _, err = git(main, "merge", "--ff-only", "-q", sha)
    else:
        tmp = f"refs/herdr-merge/{os.getpid()}"
        git(main, "update-ref", tmp, sha)
        ok, _, err = git(main, "fetch", "-q", ".", f"{tmp}:refs/heads/{base}")
        git(main, "update-ref", "-d", tmp)
    return None if ok else (err or "git refused the fast-forward")


def note_unchecked(folder, base, members, kind, sha, before, space):
    """A merge that didn't run the full check is kept for the full run on the base (main_check_pass). A full check
    before a merge proves the base green only when no such merge waits for it: it compares with the base as it is, so
    what a light merge broke would pass as known. Only the full run on the base clears those."""
    with Store(locate(folder), wait=LONG_WAIT) as s:
        all_ = s.data.setdefault("main_check", {})
        e = all_.setdefault(base, {})
        if kind == "full" and not e.get("merges"):
            e.clear()
            e["green"] = sha
        elif kind == "light" or e.get("merges"):
            e.setdefault("merges", []).extend({"task": m.ref, "sha": m.new, "before": before, "kind": kind, "at": now()} for m in members)
            e["space"] = space
            e.pop("failed", None)
        if not e:
            all_.pop(base)
        if not all_:
            s.data.pop("main_check")
        s.dirty = True


class Stop(Exception):
    """The calling task can't merge now: what its agent does about it."""


def attempt(loc, slug, wt, caller, members, base, full_cmd, light_cmd, mode, out, say):
    """One try at landing members (rebased together in wt, the run's own worktree; one check). Returns (landed,
    conflicts, failure) where failure is None or (kind, the check's output's end). Retries when the base or a member
    moved while the check ran."""
    main = loc["folder"]
    for _ in range(3):
        base_sha = rev(main, f"refs/heads/{base}")
        if not base_sha:
            raise Stop(f"There is no branch {base} in {main}.")
        git(wt, "reset", "-q", "--hard")  # what an earlier try's check left behind
        git(wt, "clean", "-q", "-fd")
        ok, _, err = git(wt, "checkout", "-q", "--detach", base_sha)
        if not ok:
            raise Stop(f"Couldn't check out {base} in {wt}: {err}")
        good, conflicts = stack(main, wt, base_sha, members, say)
        if not good:
            return [], conflicts, None
        kind, why, cmd = pick(good, light_cmd, full_cmd, mode, wt)
        names = ", ".join(m.ref for m in good)
        ran = f"{kind} check" if cmd else "no check"
        say(f"{names}: {ran} ({why})")
        t0 = time.monotonic()
        if cmd:
            with Store(locate(main), write=False) as s:
                space = s.find(str(caller.id)).get("space")
            unready = set_up(main, space, wt, out)
            if unready:
                raise Stop(unready)
            run = {"on": "merge", "folder": main, "space": space, "tasks": [m.ref for m in good]}
            passed, tail, _ = run_check(slug, kind, cmd, wt, base_sha, out, say, run)
            if not passed:
                if len(good) == 1:
                    note_failed(main, good[0])
                return [], conflicts, (kind, tail)
        secs = round(time.monotonic() - t0)
        sha = good[-1].new
        # Still as they were? The check took a while: a task taken up again, or a base that moved, starts over.
        with Store(locate(main), write=False) as s:
            now_waiting = {t["id"] for t in s.data["tasks"] if waiting(t)}
        stale = [m for m in good if m.id not in now_waiting or rev(main, f"refs/heads/{m.branch}") != m.tip
                 or (m.id != caller.id and not clean(m.wt, untracked=True))]
        if stale:
            say(", ".join(m.ref for m in stale) + " changed while the check ran: left out")
            members = [m for m in members if m not in stale]
            if any(m.id == caller.id for m in stale):
                raise Stop("Its branch or its task changed while the check ran. Look at it, then run merge-run again.")
            continue
        if rev(main, f"refs/heads/{base}") != base_sha:
            say(f"{base} moved while the check ran: again on the new {base}")
            continue
        mark_landing(main, good)
        refused = move_base(main, base, sha, base_sha)
        if refused:
            mark_landing(main, good, undo=True)
            raise Stop(f"Couldn't move {base} to the merged work: {refused}\nIf {main} has uncommitted changes in the way, or another "
                       f"worktree has {base} checked out, stop and tell the person; don't stash or reset their work.")
        for m in good:
            m.ran = {"kind": kind if cmd else "none", "why": why, "seconds": secs,
                     **({"with": [x.ref for x in good if x is not m]} if len(good) > 1 else {})}
        with Store(locate(main), write=False) as s:
            space = s.find(str(caller.id)).get("space")
        note_unchecked(main, base, good, kind if cmd else "none", sha, base_sha, space)
        say(f"{names} merged into {base} at {sha[:9]}")
        return good, conflicts, None
    raise Stop(f"{base} kept moving while the check ran. Run merge-run again.")


def note_failed(folder, m):
    """Its check failed as it is: other tasks' merges leave it out until its branch changes (members_for)."""
    with Store(locate(folder), wait=LONG_WAIT) as s:
        s.find(str(m.id))["merge_failed"] = m.tip
        s.dirty = True


def mark_landing(folder, members, undo=False):
    """Before the base moves to them: from that moment the tick can see these tasks merged and tidy them up, so it must
    already know to keep whatever in their worktrees doesn't merge (unmerged()). undo: the base didn't move."""
    with Store(locate(folder), wait=LONG_WAIT) as s:
        for m in members:
            t = s.find(str(m.id))
            if undo:
                was = (t.pop("merge_run", None) or {}).get("own")
                if was:
                    t["own"] = was
                else:
                    t.pop("own", None)
            else:
                t["merge_run"] = {"from": m.tip, "own": t.get("own")}
                t["own"] = m.new
        s.dirty = True


def finish_all(folder, landed, say):
    """The landed tasks are done. Each branch moves to its rebased commits first, so its worktree can tidy itself; a
    worktree with anything in it that didn't merge (new commits, edits, new files) is kept."""
    for m in landed:
        there = os.path.isdir(m.wt)
        if there and on_branch(m.wt) == m.branch and clean(m.wt) and rev(m.wt, "HEAD") == m.tip and m.new != m.tip:
            ok, _, err = git(m.wt, "reset", "-q", "--keep", m.new)
            if not ok:
                say(f"{m.ref}: couldn't move its branch to the merged commits: {err}")
        if rev(folder, f"refs/heads/{m.branch}") not in (None, m.tip, m.new) or (there and not clean(m.wt, untracked=True)):
            say(f"{m.ref}: there is work in {m.wt} that wasn't part of the merge: its worktree and branch are kept")
    from .github import finish
    with Store(locate(folder), wait=LONG_WAIT) as s:
        for m in landed:
            t = s.find(str(m.id))
            t["merged"], t["own"], t["merge_ran"] = True, m.new, m.ran
            t.pop("merge_failed", None)
            finish(s, t, even_if_busy=True)


def unmerged(folder, t):
    """For remove_worktree(), of a task merge-run landed: something in its worktree or on its branch didn't merge (new
    files, edits, commits made since)."""
    wt, br = t.get("worktree"), t.get("branch")
    merged = (t.get("own"), t["merge_run"].get("from"))
    heads = [rev(folder, f"refs/heads/{br}") if br else None]
    if wt and os.path.exists(os.path.join(wt, ".git")):
        if not clean(wt, untracked=True):
            return True
        heads.append(rev(wt, "HEAD"))  # commits on a detached HEAD are work too
    return any(x and x not in merged and not git(folder, "merge-base", "--is-ancestor", x, base_of(t))[0] for x in heads)


def merged_words(t):
    r = t.get("merge_ran") or {}
    if not r:
        return ""
    words = "no check needed" if r.get("kind") == "none" else f"{r.get('kind')} check"
    return words + (f" ({r['why']})" if r.get("why") else "") + (f", with {', '.join(r['with'])}" if r.get("with") else "")


def merge(folder, task_id, out, say):
    """The whole of a merge run for one task. Returns (exit code, what its agent is told)."""
    loc = locate(folder)
    with Store(loc, write=False) as s:
        slug = s.slug
    held = lock_file(slug, "merge", say)
    try:
        with Store(loc, write=False) as s:
            t = s.find(task_id)
            ref = s.ref(t)
            if t["state"] == "done" and t.get("merged"):
                return 0, f"{ref} is merged and done" + (f": {merged_words(t)}" if t.get("merge_ran") else "") + "."
            if not waiting(t):
                return 1, f"{ref} isn't waiting to merge here (it merges once the person accepts it)."
            full_cmd, light_cmd, mode = checks_for(s, t)
            if not full_cmd:
                return 1, f"{ref}'s space has no merge check set (tasks.merge_check): merge it by hand, as the merge message says."
            wt, br, base = t["worktree"], t["branch"], base_of(t)
            if rebasing(wt):
                return 1, f"A rebase is in progress in {wt}. Finish or abort it, then run merge-run again."
            if on_branch(wt) != br:
                return 1, f"{wt} isn't on {br}. Check it out, then run merge-run again."
            if not clean(wt):
                return 1, f"{wt} has uncommitted changes. Commit them, then run merge-run again."
            members = members_for(s, t, say)
        caller = next(m for m in members if m.id == t["id"])
        main, landed, lines = loc["folder"], [], []
        conflicts, failure = [], None
        # A worktree of the run's own: the task's stays on its branch, so work done in it meanwhile is seen and kept.
        scratch = tempfile.mkdtemp(prefix="herdr-merge-")
        work = os.path.join(scratch, os.path.basename(main))
        try:
            ok, _, err = git(main, "worktree", "add", "-q", "--detach", work, base)
            if not ok:
                raise Stop(f"Couldn't make a worktree to merge in: {err}")
            done, conflicts, failure = attempt(loc, slug, work, caller, members, base, full_cmd, light_cmd, mode, out, say)
            landed += done
            if failure and len(members) > 1:
                say(f"the check failed for {len(members)} tasks together: trying them one at a time")
                conflicts, failure = [], None
                for m in members:
                    one, c, f = attempt(loc, slug, work, caller, [m], base, full_cmd, light_cmd, mode, out, say)
                    landed += one
                    if m is caller:
                        conflicts, failure = c, f
                    elif c or f:
                        say(f"{m.ref} didn't merge ({'its check failed' if f else m.why}): its own agent takes it from here")
        except Stop as e:
            lines.append(str(e))
            conflicts, failure = [], None
        finally:
            git(main, "worktree", "remove", "--force", work)
            shutil.rmtree(scratch, ignore_errors=True)
            git(main, "worktree", "prune")
            if landed:
                finish_all(main, landed, say)
        mine = next((m for m in landed if m.id == caller.id), None)
        if mine:
            with Store(loc, write=False) as s:
                return 0, f"{ref} is merged into {base} and done: {merged_words(s.find(task_id))}."
        if any(m.id == caller.id for m in conflicts):
            how = f"git merge {base}" if "merge commits" in (caller.why or "") else f"git rebase {base}"
            return 1, f"{ref}: {caller.why}. In {wt}: {how}, resolve any conflicts, then run merge-run again (it then runs the full check)."
        if failure:
            kind, tail = failure
            return 1, f"{ref}: the {kind} check failed on your branch rebased onto {base}. Fix it in {wt}, commit, then run merge-run again.\n{tail.strip()[-1500:]}"
        return 1, "\n".join(lines) or f"{ref} didn't merge. Run merge-run again."
    finally:
        held.close()


# ---- the command and its job --------------------------------------------------------------------------------------

def job_paths(slug, task_id):
    return os.path.join(DIR, f"{slug}-{task_id}.json"), os.path.join(DIR, f"{slug}-{task_id}.log")


def read_job(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_job(path, value):
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(value, f)
    os.replace(tmp, path)


def alive(pid):
    try:
        os.kill(int(pid), 0)
    except (OSError, TypeError, ValueError):
        return False
    return True


def spawn(args):
    """A herdr-task command of its own, detached (patched in tests)."""
    return subprocess.Popen([sys.executable, ENTRY, *args], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, start_new_session=True)


def cmd_merge_run(args):
    with open_store(args, write=False) as s:
        t = s.find(args.id)
        slug, task_id, folder, ref = s.slug, str(t["id"]), s.loc["folder"], s.ref(t)
    os.makedirs(DIR, exist_ok=True)
    state, log = job_paths(slug, task_id)
    j = read_job(state)
    child = None
    if not (j and j.get("state") == "running" and alive(j.get("pid"))):
        write_job(state, {"state": "starting"})
        child = spawn(["_merge-job", task_id, "--folder", folder])
        write_job(state, {"state": "running", "pid": child.pid})
    end = time.monotonic() + args.wait
    while True:
        if child is not None:
            child.poll()  # reaped, so a finished job's pid isn't alive
        j = read_job(state) or {}
        if j.get("state") == "done":
            print(j.get("text") or "")
            if j.get("code"):
                sys.exit(j["code"])
            return
        if j.get("state") == "running" and not alive(j.get("pid")):
            time.sleep(0.5)  # it may have written its result just before it ended
            if (read_job(state) or {}).get("state") == "running":
                raise Fail(f"{ref}'s merge run stopped without a result (log: {log}). Run merge-run again.")
            continue
        if time.monotonic() >= end:
            print(f"{ref} is still merging (log: {log}). Run the same command again to keep waiting; it doesn't start twice.")
            sys.exit(STILL_RUNNING)
        time.sleep(1)


def cmd_merge_job(args):
    loc = locate(args.folder)
    with Store(loc, write=False) as s:
        slug = s.slug
    state, log = job_paths(slug, str(args.id))
    code, text = 1, ""
    with open(log, "w") as out:
        def say(line):
            out.write(f"{time.strftime('%H:%M:%S')} {line}\n")
            out.flush()
        try:
            say("load %.1f %.1f %.1f" % os.getloadavg())
            code, text = merge(args.folder, str(args.id), out, say)
        except Exception as e:  # noqa: BLE001 - the waiting merge-run must hear of anything
            import traceback
            out.write(traceback.format_exc())
            code, text = 1, f"The merge run broke: {e} (log: {log})"
        say(text)
    write_job(state, {"state": "done", "code": code, "text": text})


# ---- the full check on the base, after light merges ---------------------------------------------------------------

FRESH_MS = 30 * 60000  # a merge just asked for goes first; one that has sat this long (a conflict, a red check) holds nothing up


def merging_now(s):
    """A merge run holds the folder's lock, or a task's merge was asked for a moment ago."""
    if any(waiting(t) and now() - (t.get("merge_requested") or 0) < FRESH_MS for t in s.data["tasks"]):
        return True
    try:
        f = open(os.path.join(DIR, f"{s.slug}.merge.lock"), "a")
    except OSError:
        return False
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return True
    finally:
        f.close()
    return False


def main_check_pass(s, report):
    """From the tick: once no merge waits in this folder, the full check runs on a base that took light merges, in the
    background; a failure's news goes to the space's Assistant."""
    all_ = s.data.get("main_check") or {}
    for base, e in all_.items():
        n = e.get("notice")
        if n and not n.get("sent"):
            from .news import coordinator_in, news_send
            to = coordinator_in(e.get("space"))
            if to and news_send(to, n["text"]):
                n["sent"] = now()
                s.dirty = True
                getattr(s, "save", lambda: None)()  # SF-135: it went: recorded before anything else can fail
                done(to)
                report.setdefault("news", []).append({"to": to, "lines": ["main-check-failed"]})
        run_ = e.get("running")
        if run_ and alive(run_.get("pid")):
            continue
        if run_:
            e.pop("running")
            s.dirty = True
        if not e.get("merges") or merging_now(s):
            continue
        sha = rev(s.loc["folder"], f"refs/heads/{base}")
        if not sha or sha == e.get("failed"):
            continue  # a red base is looked at again once it moves
        if e.get("tried") and now() - e["tried"] < 5 * 60000:
            continue
        p = spawn(["_main-check", base, "--folder", s.loc["folder"]])
        e["running"], e["tried"] = {"pid": p.pid, "at": now()}, now()
        s.dirty = True
        report.setdefault("main_checks", []).append(base)


def main_failure(base, sha, merges, green, log):
    who = ", ".join(f"{m['task']} ({str(m['sha'])[:7]}, {m['kind']} check)" for m in merges)
    since = f"since the last green {base}" + (f" ({green[:7]})" if green else "")
    return (f'<herdr-news event="main-check-failed">{base} fails the full merge check at {sha[:7]}. Merges {since}: {who}. '
            f"Find which one broke it and have it fixed. All its output: {log}</herdr-news>")


def not_started(loc, base, sha, why):
    """The full check on the base never ran: news once per commit and reason, and no verdict, so the tick tries again.
    The reason is its first line: the output after it changes from run to run."""
    text = f'<herdr-news event="main-check-failed">The full merge check of {base} at {sha[:7]} could not start: {" ".join(why.split()).replace("<", "‹").replace(">", "›")}</herdr-news>'
    with Store(loc, wait=LONG_WAIT) as s:
        e = (s.data.get("main_check") or {}).get(base)
        key = f"{sha} {why.strip().splitlines()[0] if why.strip() else ''}"
        if e is not None and (e.get("notice") or {}).get("key") != key:
            e["notice"] = {"text": text, "key": key, "at": now()}
            s.dirty = True


def cmd_main_check(args):
    loc = locate(args.folder)
    base = args.base
    with Store(loc, write=False) as s:
        slug = s.slug
        e = (s.data.get("main_check") or {}).get(base) or {}
        merges = list(e.get("merges") or [])
        if not merges:
            return
        green, space = e.get("green"), e.get("space")
        cmd = str(settings_for(s, space)["tasks"].get("merge_check") or "").strip()
    main = loc["folder"]
    sha = rev(main, f"refs/heads/{base}")
    if not sha or not cmd:
        return
    # Compared with the last base known good (run_fork.py reads HERDR_MERGE_BASE): against itself nothing would be new.
    baseline = green or merges[0]["before"]
    log = os.path.join(DIR, f"{slug}-main-check.log")
    scratch = tempfile.mkdtemp(prefix="herdr-main-check-")
    wt = os.path.join(scratch, os.path.basename(main))
    try:
        ok, _, err = git(main, "worktree", "add", "-q", "--detach", wt, sha)
        if not ok:
            not_started(loc, base, sha, err)
            return
        with open(log, "w") as out:
            def say(line):
                out.write(line + "\n")
                out.flush()
            say(f"full merge check of {base} at {sha}, compared with {baseline}")
            unready = set_up(main, space, wt, out)
            if unready:
                not_started(loc, base, sha, unready)  # no check ran: no verdict on main, tried again later
                return
            run = {"on": "base", "folder": main, "space": space, "tasks": [m["task"] for m in merges]}
            passed, tail, code = run_check(slug, "full", cmd, wt, baseline, out, say, run)
            if code == NOT_FOUND:
                # A fixed first line: the news is told once per commit and reason, whatever the output says after it.
                lines = [l.strip() for l in tail.splitlines() if "not found" in l] or [l.strip() for l in tail.splitlines() if l.strip()][-1:]
                not_started(loc, base, sha, "the check could not run a tool (exit 127)" + (f"\n{lines[-1]}" if lines else ""))
                return  # no verdict on main, tried again later
    finally:
        git(main, "worktree", "remove", "--force", wt)
        shutil.rmtree(scratch, ignore_errors=True)
        git(main, "worktree", "prune")
    if not passed and any(b in tail for b in BUSY):
        return  # never got to run: the next tick tries again
    with Store(loc, wait=LONG_WAIT) as s:
        all_ = s.data.get("main_check") or {}
        e = all_.get(base)
        if e is None:
            return
        e.pop("running", None)
        now_merges = e.get("merges") or []
        covered = [m for m in now_merges if git(main, "merge-base", "--is-ancestor", m["sha"], sha)[0]]
        if passed:
            e["merges"] = [m for m in now_merges if m not in covered]
            e["green"] = sha
            e.pop("failed", None)
            e.pop("notice", None)
        else:
            e["failed"] = sha
            e["notice"] = {"text": main_failure(base, sha, covered or merges, green, log), "at": now()}
        s.dirty = True
