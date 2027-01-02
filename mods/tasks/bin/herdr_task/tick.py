"""Tick: one pass over the tasks (start queued ones, finish merged ones, retry cut turns, hand a
task whose CLI can't go on to its backup)."""

import fcntl
import json
import os
import secrets
import time

from .base import Fail, git, hc_json, now, PR_EVERY, run, SHELLS, STORE, stop_note, hung, TimedOut
from .settings import bare, machine_name, worker_argv
from .agents import (
    agent_log, agent_running, busy_again, detail, held_ask, last_question, live_agents, mid_turn_agents, own_work, ready_turns,
    status_word,
    task_status,
)
from .provider import nudge, provider_cut, provider_error, PROVIDER_WAITS, REASON_SLEPT
from .sessions import find_lost_logs, refresh_sessions, session_of
from .github import (CHECKS_STUCK, checks_stuck, stuck_words, already_merged, BEHIND, CHECKS_NEVER, checks_missing, checks_since, drop_branch, merge_checks, expected_checks, finish, github, merged_here, needs_approval, note_checks, pr_for_branch, pr_merged, pr_pending, pr_problem,
                     keep_unsaid, pr_view, pr_wait, queue_dropped_why, queue_entry, queue_merge, queue_refusal, unqueue, tidy_done, tidy_due, update_main, watch_main)
from .launch import default_space, end_rest, settle_start, track
from . import archive_file, copies, store
from .archive_file import ending, lost_log
from .store import Busy, Damaged, locate, skipping, number_queue, queue_order, read_list, Store, store_files
from .queues import machine_hold, refresh_ext, running_count, set_hold, waiting_ext, waiting_for
from . import outsiders, overload
from .pause import near_limit, pause_pass, plan_hold, wants_tick
from .archive import archive_pass
from .browsers import browser_pass
from .output import progress_clock, say
from .commands import back_to_work, begin, merge_now, MERGE_FAILED
from .news import news_pass, typing
from .sent import done, send, settle
from .planner.passes import planner_pass
from .activity import activity_pass, load_state, wants, save_state, slept_since_last_pass, note_naps, slept_since
from .takeover import cant_go_on, takeover
from .ghnews import held_by_base, main_pass, pr_deliver, pr_news
from . import nomachine
from .systemic import dropped, systemic_pass
from .scheduler import SCHEDULER
from .revive import NEEDS_RESUME, revive_pass
from . import projects


PR_WAIT_EVERY = 20000  # how often a pull request whose checks still run is read again (ms)


def at_work(s, t):
    """Its agent is mid-turn (working, or asking): a task is never marked merged under it (SHEP-23);
    a later tick looks again."""
    return bool(mid_turn_agents(live_agents(s.key(t)), detail))


def holds_open(s, t):
    """A merge GitHub reports never closes the task under it (#802, #844): reopened after its pull
    request merged (until its agent says ready), or Working with its agent still there (its brief
    may go on after the merge: it says ready, or ends, and is done then)."""
    return bool(t.get("kept_open")) or (t["state"] == "running" and any(agent_running(k) for k in live_agents(s.key(t))))


def merge_held(s, t):
    """Whether its pull request's merge waits to close the task (at_work(), holds_open()). #1124: once the task said
    ready on this pull request, its merge outranks an agent that only waits (idle, or asking the person): done, its
    running slot freed; only an agent mid-work still holds it, and a reopened task (kept_open) until it says ready."""
    if t.get("kept_open"):
        return True
    if t.get("ready_at"):
        return any(status_word(k) == "working" for k in mid_turn_agents(live_agents(s.key(t)), detail))
    return at_work(s, t) or holds_open(s, t)


QUEUE_GRACE = 2 * 60000  # a pull request just queued may take a moment to show in GitHub's queue


QUEUE_REMOVED = "GitHub's merge queue removed it"


def queue_pass(s, t, v, report):
    """A pull request Herdr put in GitHub's merge queue that is still open: still in the queue (or set
    to join it), it stays Merging; the queue removed it (a check failed there, a conflict), it
    needs attention, with the queue's reason (#742, #802). Removed only because its checks there
    timed out (busy runners: #1041), it is queued again once by itself, at the same commit."""
    if v.get("state") != "OPEN":
        t.pop("merge_queued", None)
        return
    if now() - t["merge_queued"] < QUEUE_GRACE:
        return
    q = queue_entry(t)
    if not q or q["in"] or q["auto"] or q.get("state") == "MERGED":
        return
    since = t.pop("merge_queued")
    why = (q.get("reason") or "").strip().rstrip(".")
    head = v.get("headRefOid")
    # SHEP-270: dropped because its group failed (another pull request's doing: queued again once), or
    # because its base fails the same check (held until it is green again, the Assistant told once).
    if "failed_checks" in why.lower().replace(" ", "_") and dropped(s, t, v, since, report):
        return
    if "timed_out" in why.lower().replace(" ", "_") and head and t.get("requeued") != head and not pr_problem(v):
        ok, err = queue_merge(t, head)
        if ok:
            t["requeued"], t["merge_queued"] = head, now()
            report.setdefault("requeued", []).append(s.ref(t))
            return
        why += f"; queuing it again failed: {err}"
    if queue_dropped_why(q.get("reason")) and head:
        # #1174: its own merge group failed (or conflicted) at this commit: never queued again as it is
        # (queue_refusal()); its agent hears to merge the base in (pr_news()).
        t["queue_out"] = {"head": head, "why": why, "at": now()}
    t["attention"], t["attention_at"] = QUEUE_REMOVED + (f": {why}." if why else "."), now()
    report["attention"].append(t["id"])


def refuse_queue(s, t, v, report):
    """#1174: a pull request put back in GitHub's merge queue from outside Herdr (an agent's or the
    Assistant's gh pr merge, GitHub's button) while it conflicts with its base, or at the commit whose
    merge group just failed, comes out again: each such try fails a merge group and costs every pull
    request behind it a new one. A failed group's commit is refused once (queued again after that, it
    is the person's call); a conflict always (the queue can't merge it). True when it took it out."""
    why = queue_refusal(t, v)
    head = v.get("headRefOid")
    if not why or (v.get("mergeable") != "CONFLICTING" and t.get("queue_refused") == head):
        return False
    q = queue_entry(t)
    if not q or not (q["in"] or q["auto"]):
        return False
    ok, err = unqueue(q)
    if not ok:
        report.setdefault("github_error", []).append(f"{s.ref(t)}: couldn't take it out of the merge queue: {err}")
        return False
    t["queue_refused"] = head
    s.dirty = True
    report.setdefault("unqueued", []).append(s.ref(t))
    return True


def back_in_queue(s, t, report):
    """#1041: a pull request the merge queue removed, queued again by hand (gh pr merge --auto, GitHub's
    button): Merging again, its "removed" attention gone, once GitHub shows it in the queue."""
    if t.get("merge_queued") or not (t.get("attention") or "").startswith(QUEUE_REMOVED):
        return
    q = queue_entry(t)
    if q and (q["in"] or q["auto"]):
        t.pop("attention", None)
        t.pop("attention_at", None)
        t["merge_queued"] = now()
        s.dirty = True
        report.setdefault("requeued", []).append(s.ref(t))


def facts(s, t, report):
    """A worktree task whose own work merged anywhere is done (once its agent is between turns, and
    a Working one once its agent is gone or says ready); a pull request's problems need the person."""
    seen_pr(s, t)
    if t.get("pr"):
        pr = t["pr"]
        if now() - pr.get("checked", 0) < PR_EVERY:
            return
        pr["checked"] = now()
        s.dirty = True
        v = pr_view(t)
        if not v:
            return
        v = keep_unsaid(pr, v)
        note_checks(s, t, v)
        # #1106: its Accept card then says Accept, not "Accept and merge" (proof.evidence)
        if v.get("state") == "CLOSED":
            pr["closed"] = True
        else:
            pr.pop("closed", None)
        if v.get("state") == "MERGED":
            if merge_held(s, t):
                return
            t["merged"] = True
            watch_main(s, t, (v.get("mergeCommit") or {}).get("oid"))
            if t.get("merge_queued"):
                # Herdr queued it: its base here catches up and its branch on GitHub goes, as a merge
                # Herdr made itself would (merge_now()).
                update_main(s, t)
                drop_branch(s, t)
            finish(s, t)
            report["done"].append(t["id"])
            return
        # merging by itself: only the base branch's required checks count (#1221), for its news too (a red optional
        # check sent to its agent would take it out of Ready, and the merge with it)
        if t.get("auto_merge"):
            v = merge_checks(t, v)
        v = nomachine.excused(t, v, s)  # SF-198: checks GitHub found no machine for run again, nobody is called
        problem = pr_problem(v)
        if t.get("merge_queued"):
            queue_pass(s, t, v, report)
        elif not refuse_queue(s, t, v, report):
            back_in_queue(s, t, report)
        if needs_approval(v):
            pr["needs_approval"] = True
        else:
            pr.pop("needs_approval", None)
        since, expect = checks_since(s, t, v), expected_checks(s, t, v.get("headRefOid"))
        # #1044, #1018: no checks yet (at its newest commit) while some will come is never "all passed".
        missing = checks_missing(v, since, expect)
        t["_pr_fresh"] = not problem and not pr_pending(v) and not needs_approval(v) and not missing
        # Ready only once its checks are done and GitHub knows it can merge (SHEP-175): Working till then.
        if (v.get("mergeable") or "").upper() == "MERGEABLE" and v.get("headRefOid"):
            pr["mergeable_head"] = v["headRefOid"]  # #1151: its later brief UNKNOWNs are no wait
        # SF-71: checks queued and not starting. A head change clears it quietly; anything else is "they started".
        head_was = (pr.get("unstarted") or {}).get("head")
        stuck = checks_stuck(v, pr, now()) if v.get("state") == "OPEN" else None
        unmanned = v.get("no_machine") or {}
        stuck = stuck or unmanned.get("over")
        if t["state"] == "ready":
            wait = pr_wait(v, since, expect, pr.get("mergeable_head"), stuck=bool(stuck))
            if wait != pr.get("wait"):
                if wait:
                    pr["wait"] = wait
                else:
                    pr.pop("wait", None)
            if wait:
                pr["checked"] = now() - PR_EVERY + PR_WAIT_EVERY
        try:
            pr_news(s, t, v, report)
        except Exception as e:  # never stops the tick
            report.setdefault("github_error", []).append(f"{s.ref(t)}: {e}")
        # Kept up to date while it is back at work too (a fix pushed: the problem goes away), so its
        # agent going quiet with the problem still there reads Needs you (on_it()).
        if problem and problem.startswith("Checks failing") and held_by_base(s, t, v):
            problem = None  # SHEP-270: its base fails the same checks: no Needs you till it is green again
        w = t.get("fix_withdrawn")
        if w and problem == w.get("attention") and (v.get("headRefOid") or None) == w.get("head"):
            problem = None  # #1086: its fix was withdrawn: the same problem at the same commit isn't raised again
        elif w:
            t.pop("fix_withdrawn")
            s.dirty = True
        was_stuck = (t.get("attention") or "").startswith(CHECKS_STUCK)
        if t["state"] in ("ready", "running") and problem != t.get("attention"):
            if problem:
                t["attention"], t["attention_at"] = problem, now()
                # its pull request's commit then: one failed event per commit (automations.same_failure)
                if v.get("headRefOid"):
                    t["attention_head"] = v["headRefOid"]
                else:
                    t.pop("attention_head", None)
                t.pop("merge_queued", None)
                report["attention"].append(t["id"])
            elif t.get("attention", "").startswith(("Checks failing", "It conflicts", "The pull request was closed", MERGE_FAILED, BEHIND)) \
                    or (t.get("attention") == CHECKS_NEVER and missing != "never") or (was_stuck and not stuck):
                t.pop("attention")
                t.pop("attention_head", None)
                if was_stuck and head_was in (None, v.get("headRefOid")) and v.get("state") == "OPEN":
                    t["checks_started"] = True  # news_pass tells the Assistant, if it was told they were stuck
        # Not its agent's to fix (no hand-off): the person's, in Waits on you. A failing check comes first.
        if stuck and not problem and t["state"] in ("ready", "running") \
                and (not t.get("attention") or t["attention"] == CHECKS_NEVER or t["attention"].startswith(CHECKS_STUCK)):
            words = nomachine.words(unmanned["names"]) if unmanned.get("over") else stuck_words(pr, stuck, now())
            if words != t.get("attention"):
                if not (t.get("attention") or "").startswith(CHECKS_STUCK):
                    t["attention_at"] = now()
                    t.pop("checks_started", None)
                    report["attention"].append(t["id"])
                t["attention"] = words
        if t["state"] == "ready" and t.get("auto_merge") and missing == "never" and not t.get("attention"):
            # Checks that should have started never did: it doesn't merge by itself (the person's Accept still can).
            t["attention"], t["attention_at"] = CHECKS_NEVER, now()
            report["attention"].append(t["id"])
    elif merged_here(s, t) and not at_work(s, t) and not t.get("kept_open"):
        # #989: reopened after its work merged (kept_open, until its agent says ready): its fix goes on.
        t["merged"] = True
        finish(s, t)
        report["done"].append(t["id"])
    elif t.get("own") and not at_work(s, t) and not holds_open(s, t) and now() - t.get("gh_checked", 0) >= PR_EVERY:
        # SHEP-59: its pull request squash-merged without the task knowing (opened by its agent), or a
        # Ready one whose work is already in its base: done, as ready would.
        t["gh_checked"] = now()
        s.dirty = True
        gone = already_merged(s, t) if t["state"] == "ready" else squash_merged(s, t)
        if gone is not None:
            t["merged"] = True
            if gone:
                watch_main(s, t, (gone.get("mergeCommit") or {}).get("oid"))
            finish(s, t)
            report["done"].append(t["id"])


PR_OPEN_EVERY = 3 * 60000  # how often a Working task's branch is looked up for a pull request its agent opened


def seen_pr(s, t):
    """#1176: a Working task's pull request its agent opened before ready: kept as pr_seen ({number, url, repo}), so
    the task page shows its number and its Pull request tab from then on (ready adopts it as the task's own pr)."""
    if t.get("pr") or t["state"] != "running" or t.get("mode") != "worktree" or not t.get("branch"):
        if t.pop("pr_seen", None):
            s.dirty = True
        return
    if now() - t.get("pr_looked", 0) < PR_OPEN_EVERY:
        return
    t["pr_looked"] = now()
    s.dirty = True
    repo = github(s)
    found = pr_for_branch(t, repo) if repo else None
    if found:
        t["pr_seen"] = {"number": found["number"], "url": found["url"], "repo": repo}
    elif repo:
        t.pop("pr_seen", None)


def squash_merged(s, t):
    """A Working task's branch whose pull request (opened by its agent) merged at its tip: that
    pull request, recorded on the task, or None."""
    repo = github(s)
    found = pr_merged(t, repo, any_base=True) if repo else None
    if not found or found.get("headRefOid") != (t.get("own") or t.get("head")):
        return None
    t["pr"] = {"number": found["number"], "url": found["url"], "repo": repo}
    return {**t["pr"], "mergeCommit": found.get("mergeCommit")}


def back_pass(s, t, report):
    """A Ready task whose agent took up work again (a message from anyone in its chat) is Working
    again until its next ready (busy_again()); its Assistant hears it (news: working-again)."""
    live = live_agents(s.key(t))
    # Cheap while nothing works: hc ls alone; its records in full (roles) only then.
    if any(status_word(k) == "working" for k in live) and busy_again(t, mid_turn_agents(live, detail)):
        back_to_work(s, t, "its agent is at work again", auto=True)
        report.setdefault("working_again", []).append(s.ref(t))
        return
    # #1000: a whole turn between two passes (GitHub news woke it, it listed options and asked "pick
    # one" in its own terminal): never seen working, so the task stayed Ready and nobody heard. A
    # turn that asked or changed its branch takes it back to work: Needs you once it stays quiet
    # (settle_back() keeps it there). One that left nothing behind only moves its turns on.
    seen = t.get("ready_turns")
    if not isinstance(seen, dict) or t.get("merge_requested"):
        return
    turned = [k for k in live if status_word(k) in ("idle", "done") and k.get("address") in seen
              and (k.get("labels") or {}).get("herdr.role") != "reviewer" and (k.get("turn") or 0) > seen[k["address"]]]
    if not turned:
        return
    wt = t.get("worktree") if t.get("mode") == "worktree" else None
    moved = bool(wt and t.get("head") and os.path.isdir(wt)
                 and (git(wt, "rev-parse", "HEAD")[1] != t["head"] or git(wt, "status", "--porcelain", "--untracked-files=no")[1]))
    if moved or any(last_question(t, k["address"]) for k in turned):
        back_to_work(s, t, "its agent asked something" if not moved else "its agent changed its work", auto=True)
        report.setdefault("working_again", []).append(s.ref(t))
        return
    # #1108: a turn that left its own work running (a background job) isn't over yet: kept unrecorded, so a change
    # that work makes later is still this turn's and takes the task back to work
    if own_work(t, [detail(k) for k in turned], ready=True):
        return
    t["ready_turns"] = {**seen, **{k["address"]: k.get("turn") or 0 for k in turned}}
    s.dirty = True


def settle_back(s, t, report):
    """A Ready task its agent's own turn took back to work (back_pass(): a message in its chat,
    a background job's notice waking it) is Ready again once that turn ended with nothing new: its
    branch where it said ready, nothing uncommitted, no question asked, no work of its own left
    running (SHEP-133). Else it stays Working, and Needs you once its agent stays quiet."""
    b = t.get("back") or {}
    # checks that sit queued on GitHub are nothing its agent can act on (SF-71): they don't keep it Working
    problem = t.get("attention") and not t["attention"].startswith(CHECKS_STUCK)
    if t["state"] != "running" or not b.get("auto") or problem or t.get("retry"):
        return False
    wt = t.get("worktree") if t.get("mode") == "worktree" else None
    if not wt or not t.get("head") or not os.path.isdir(wt):
        return False
    live = [k for k in map(detail, live_agents(s.key(t))) if agent_running(k)]
    if not live or any(status_word(k) not in ("idle", "done") for k in live):
        return False
    ok, head, _ = git(wt, "rev-parse", "HEAD")
    if not ok or head != t["head"] or git(wt, "status", "--porcelain", "--untracked-files=no")[1]:
        return False
    if any(last_question(t, k.get("address")) for k in live) or own_work(t, live):
        return False
    t["state"], t["ready_turns"] = "ready", ready_turns(live)
    if b.get("progress"):
        t["progress"] = b["progress"]
    else:
        t.pop("progress", None)
    t.pop("back", None)
    s.dirty = True
    report.setdefault("ready_again", []).append(s.ref(t))
    return True


def due_pass(s, report):
    """Scheduled tasks whose time has come (SHEP-38), a time passed while the machine was off too, join
    the queue in the order they were due: the queue below starts them (after their --after tasks,
    when there's room), each once."""
    for t in s.data["tasks"]:
        if t["state"] == "scheduled" and (t.get("scheduled_for") or 0) <= now():
            t["state"], t["queued_at"] = "queued", t.get("scheduled_for") or now()
            t.pop("scheduled_for", None)
            s.dirty = True
            report.setdefault("due", []).append(s.ref(t))


def revive_attention(s, t, needed):
    """#1080: a Working task whose agent a restart left a plain shell says it needs a resume (revive.needs_resume);
    that word goes once its agent runs again (a resume, a switch) or the task is no longer Working."""
    why = needed.get(s.key(t)) if t["state"] == "running" else None
    has = (t.get("attention") or "").startswith(NEEDS_RESUME)
    if why and not t.get("attention"):
        t["attention"], t["attention_at"] = why + ".", now()
        s.dirty = True
    elif has and not why and (t["state"] != "running" or any(agent_running(k) for k in live_agents(s.key(t)))):
        t.pop("attention", None)
        t.pop("attention_at", None)
        s.dirty = True


def cli_attention(s, t):
    """SF-125: a pi or opencode worker that stopped on a rejected key or a usage limit (its screen says so, clis.problem)
    is a task that needs the person, with that plain reason, never a silent shell. The reason goes when its agent works
    again or says nothing of it any more."""
    if t["state"] != "running":
        why = None
    else:
        why = next((k["cli_problem"] for k in live_agents(s.key(t)) if k.get("cli_problem")), None)
    if why and not t.get("attention"):
        t["attention"], t["attention_at"], t["attention_cli"] = why + ".", now(), True
        s.dirty = True
    elif t.get("attention_cli") and (not why or not (t.get("attention") or "").startswith(why)):
        t.pop("attention_cli", None)
        if t.get("attention") and not why:
            t.pop("attention", None)
            t.pop("attention_at", None)
        s.dirty = True


def adopt(s, t):
    """A queued task's worker that already runs, recorded as the task's agent (Working from now): its record, or None."""
    for k in map(detail, live_agents(s.key(t))):
        labels = k.get("labels") or {}
        if labels.get("herdr.role") == "reviewer" or not agent_running(k):
            continue
        queued = t.get("queue") or {}
        t["state"], t["started"], t["review_gate"] = "running", now(), True
        for key in ("queue", "queued_at", "held", "scheduled_for", "attention", "tab", "maybe_started"):
            t.pop(key, None)
        a = {"address": k["address"], "agent": labels.get("herdr.agent") or "", "at": now()}
        if queued.get("argv"):
            a["argv"] = queued["argv"]
        if queued.get("parent"):
            a["parent"] = queued["parent"]
        # as launch() records it: news goes to its space's Assistant, and its session is followed
        t["space"] = bare(queued.get("space") or labels.get("herdr.task.space") or "")
        t.setdefault("agents", []).append(a)
        s.dirty = True
        getattr(s, "save", lambda: None)()
        track(s, t, k["address"])
        return a
    return None


def tick_store(s, report):
    """One folder's turn: Ready tasks back at work are Working again, merged tasks become done,
    auto-merges go when they can, and queued tasks start while there's room."""
    needed = {x["task"]: x["why"] for x in report.get("revive_needed") or []}
    for t in s.data["tasks"]:
        revive_attention(s, t, needed)
        try:
            cli_attention(s, t)
        except Exception as e:  # never stops the tick
            report.setdefault("cli_error", []).append(f"{s.ref(t)}: {e}")
        try:
            pause_pass(s, t, report)
        except Exception as e:  # never stops the tick
            report.setdefault("limit_error", []).append(f"{s.ref(t)}: {e}")
        try:
            if t["state"] == "ready":
                back_pass(s, t, report)
            elif t["state"] == "running" and (t.get("back") or {}).get("auto"):
                settle_back(s, t, report)
            if t.get("worktree") and t["state"] in ("running", "ready"):
                facts(s, t, report)
        except TimedOut as e:
            if hung():  # hc itself: every task would wait for it
                raise
            t.pop("_pr_fresh", None)
            report.setdefault("timed_out", []).append(f"{s.ref(t)}: {e}")  # its repository: the others go on
            continue
        if t.get("worktree") and t["state"] in ("running", "ready"):
            if t["state"] == "ready" and (t.get("pr") or {}).get("news"):
                try:
                    pr_deliver(s, t, report)
                except Exception as e:  # never stops the tick
                    report.setdefault("github_error", []).append(f"{s.ref(t)}: {e}")
            if t["state"] == "ready" and t.get("auto_merge") and t.get("pr") and not t.get("attention") and t.get("_pr_fresh"):
                if not merge_now(s, t):
                    report["done"].append(t["id"])
            t.pop("_pr_fresh", None)
        # SF-135: what is done so far is kept even if a later task's program doesn't answer
        getattr(s, "save", lambda: None)()
    due_pass(s, report)
    getattr(s, "save", lambda: None)()
    if number_queue(s.data):  # a queue written before positions were gets them on the first pass
        s.dirty = True
    queued = queue_order(s.data["tasks"])
    n = running_count(s) if queued else 0
    budget = [3]  # other machines asked this pass, at most
    for t in queued:
        waits = bool(waiting_for(s, t))
        if not waits:
            refresh_ext(s, t, budget=budget)
            waits = bool(waiting_ext(t))
        if waits or n >= s.max_running():
            if t.pop("held", None):  # waits for something else now
                s.dirty = True
            continue
        # Its machine too busy (HERD-40): it, and every one after it, waits with why.
        held = overload.hold(s, waits=True) or machine_hold()
        limited = None if held else plan_hold(s, t)
        if limited:  # only tasks of that CLI wait; the queue goes on behind them
            if t.get("held") != limited:
                t["held"] = limited
                s.dirty = True
            continue
        if (t.get("held") or None) != held:
            t["held"] = held
            if not held:
                t.pop("held")
            s.dirty = True
        q = t.get("queue") or {}
        # An agent of its own runs already (a start hc didn't answer in time, a tick killed mid-start): taken up,
        # never a second one. While held, only asked of a task whose start may have launched one: a hold costs no
        # program per task.
        there = adopt(s, t) if not held or t.get("maybe_started") else None
        if there:
            n += 1
            report["started"].append({"folder": s.loc["folder"], "id": t["id"], "ref": s.ref(t), "terminal": there["address"]})
            continue
        if outsiders.unread(t):
            outsiders.hold(t)
            s.dirty = True
            continue
        if held:
            if overload.held_words(held):
                report.setdefault("overload_waiting", []).append((s.ref(t), q.get("space") or t.get("space")))
            continue
        try:
            sp = q.get("space") or t.get("space") or default_space()
            a = begin(s, t, q.get("argv") or worker_argv(s, t, sp), sp, q.get("parent"))
        except TimedOut:
            # not the task's fault: it stays queued (its new worktree kept), and a later tick starts it
            s.dirty = True
            getattr(s, "save", lambda: None)()
            raise
        except Fail as e:
            # Out of the queue, and said on the task: tried again every tick, it would never end (as on main: Needs you).
            from .automations import couldnt_start
            t["state"], t["started"] = "running", now()
            for k in ("queue", "queued_at", "held"):
                t.pop(k, None)
            couldnt_start(s, t, e)
            continue
        n += 1
        report["started"].append({"folder": s.loc["folder"], "id": t["id"], "ref": s.ref(t), "terminal": a["address"]})
    if s.data.get("systemic"):
        try:
            systemic_pass(s, report)
        except Exception as e:  # never stops the tick
            report["systemic_error"] = str(e)
    if s.data.get("main_watch"):
        try:
            main_pass(s, report)
        except Exception as e:  # never stops the tick
            report["main_error"] = str(e)
    if s.data.get("main_check"):
        try:
            from .mergerun import main_check_pass
            main_check_pass(s, report)
        except Exception as e:  # never stops the tick
            report["main_check_error"] = str(e)


def activity_tick(folder=None):
    """Quiet spells and turn summaries (activity.py) of every list that has a running or Ready task. One reading of the
    machine's sleep per tick, shared by the lists and kept for the next tick (a process of its own)."""
    state = load_state()
    slept = slept_since_last_pass(state)
    for p in store_files(folder):
        d = read_list(p)
        if not d or not os.path.isdir(d.get("folder") or "") or not any(wants(t, state, f"{p}|{t.get('id')}") for t in d.get("tasks") or []):
            continue
        with skipping(), Store(locate(d["folder"])) as s:
            activity_pass(s, state, slept, p)
    save_state(state)


def lost_logs_pass(report, folder=None):
    """Finds the log of every ended task agent here whose session no pass saw (a short run), so its
    chat reads back after its terminal is gone (SHEP-26). Cheap once each was looked for."""
    for p in store_files(folder):
        d = read_list(p)
        tasks = (d or {}).get("tasks") or []
        if not d or not os.path.isdir(d.get("folder") or "") or not any(lost_log(t, a) for t in tasks for a in t.get("agents") or []):
            continue
        with skipping(report), Store(locate(d["folder"])) as s:
            for t in s.here:
                if any(lost_log(t, a) for a in t.get("agents") or []):
                    find_lost_logs(s, t)
                    report.setdefault("logs_found", []).append(s.ref(t))


# ---- Done tasks end their agents (as Skepr) -----------------------------------------------
# A Done task's worker and reviewer terminals end (their shells too) once the final news went
# and its agent is quiet; their sessions stay recorded on the task, so `resume` brings one back
# (which makes it running again). Ready tasks keep theirs. Only terminals labelled with that
# task's herdr.task key are touched. "ended_at" says a pass found nothing left of it.

DONE_GRACE_MS = 60000          # the done news and the agent's last words go first
DONE_WORKING_MS = 15 * 60000   # an agent still working this long after Done ends anyway
GUARD_MEMORY = 85              # memory in use (%) past which the guard acts (memory_guard())
GUARD_FILE = os.path.join(STORE, ".memory-guard.json")
GUARD_ALERT_EVERY_MS = 30 * 60000
GUARD_BACK_UNDER = 75          # memory (%) the guard's alert time is forgotten under: dips around GUARD_MEMORY keep it (#1047)


def end_done(s, t, report, pressed=False):
    """Ends what is left of one Done task's agents now, or what may end: a shell at once, an agent
    once it's idle (or working past DONE_WORKING_MS); under memory pressure (pressed) every idle
    one at once. Returns the addresses it ended."""
    done_at = t.get("done_at") or 0
    if not pressed and now() - done_at < DONE_GRACE_MS:
        return []
    me = os.environ.get("HC_TERMINAL_ID")
    live = [detail(k) for k in live_agents(s.key(t))]
    live = [k for k in live if k.get("address") != me and (k.get("labels") or {}).get("herdr.role") != "coordinator"]
    if not live:
        t["ended_at"] = now()
        s.dirty = True
        return []
    refresh_sessions(s, t, live)
    ended = []
    for k in live:
        if agent_running(k) and status_word(k) == "working" and now() - done_at < DONE_WORKING_MS:
            continue
        if quiet_hc("kill", k).returncode == 0:
            stop_note("end-done", task=s.ref(t), terminal=k["address"], status=status_word(k), pressed=pressed)
            ended.append(k)
    if ended:
        report.setdefault("ended", []).append({"task": s.ref(t), "terminals": [k["address"] for k in ended]})
    return ended


def end_done_pass(report, folder=None, pressed=False):
    """Every Done task here with agents left ends them (end_done()), and once none is left its
    worktree goes (tidy_done(), SHEP-161). Cheap when nothing's left: a task is looked at once after
    each time it became Done, and again only while its worktree is still on disk."""
    ended = []
    for p in store_files(folder):
        d = read_list(p)
        tasks = (d or {}).get("tasks") or []
        if not d or not os.path.isdir(d.get("folder") or "") or not any(ending(t) or tidy_due(t) for t in tasks):
            continue
        with skipping(report), Store(locate(d["folder"])) as s:
            for t in s.here:
                if ending(t):
                    ended += end_done(s, t, report, pressed)
                if not ending(t) and tidy_due(t):
                    try:
                        tidy_done(s, t, report)
                    except Exception as e:  # never stops ending the others
                        report.setdefault("tidy_error", []).append(f"{s.ref(t)}: {e}")
    if ended:
        # Ended terminals leave hc's list too (a moment after: hc rm takes finished ones only).
        time.sleep(1)
        for k in ended:
            quiet_hc("rm", k)
    return [k["address"] for k in ended]


def quiet_hc(verb, k):
    """hc kill / rm of a Done task's terminal, asked as its parent: a parent that ends its own
    child has seen the news, so no "exited" note is typed into the Assistant (hc's caller)."""
    env = dict(os.environ)
    env.pop("HC_TERMINAL_ID", None)
    if k.get("parent"):
        env["HC_TERMINAL_ID"] = k["parent"]
    return run(["hc", verb, k["address"]], env=env)


_guard_label_checked = False


def clear_memory_alert():
    """The memory guard's alert label off the scheduler's terminal, if that is what it holds (an agent's own alert
    there is left alone)."""
    k = hc_json("get", SCHEDULER)
    try:
        a = json.loads(((k or {}).get("labels") or {}).get("herdr.alert") or "null")
    except ValueError:
        return
    if isinstance(a, dict) and a.get("about") and str(a.get("title", "")).startswith("Memory at "):
        run(["hc", "label", SCHEDULER, "herdr.alert="])


def memory_guard(report):
    """Past GUARD_MEMORY% memory in use, before oomd ends everything: idle agents of Done tasks
    end first (whatever their grace), then the person is told (an alert from the scheduler's
    terminal, once per 30 min while it stays high). HERD-40's hold keeps new tasks waiting."""
    from .machine import sample
    h = sample()
    try:
        with open(GUARD_FILE) as f:
            g = json.load(f)
    except (OSError, ValueError):
        g = {}
    if h["memory"] <= GUARD_MEMORY:
        # #1047: removed at every dip to 85%, memory hovering at 85-86% alerted each tick (every 15 s); the alert
        # time stays until memory is well under, so one toast per GUARD_ALERT_EVERY_MS while it stays near the limit
        if h["memory"] <= GUARD_BACK_UNDER:
            if g:
                try:
                    os.remove(GUARD_FILE)
                except OSError:
                    pass
            # SHEP-246: its alert is a state that is over now: the label goes too (it stayed for days, and a phone's
            # glance listed it as current); once per scheduler start too, for one left by a version before this
            global _guard_label_checked
            if g or not _guard_label_checked:
                _guard_label_checked = True
                clear_memory_alert()
        return
    ended = end_done_pass(report, pressed=True)
    if ended:
        h = sample()
    report["memory_guard"] = {"memory": h["memory"], "ended": ended}
    if ended:
        stop_note("memory-guard", memory=h["memory"], terminals=ended)
    if h["memory"] <= GUARD_MEMORY or now() - (g.get("alerted") or 0) < GUARD_ALERT_EVERY_MS:
        return
    k = hc_json("get", SCHEDULER)
    if not k or k.get("state") != "live":
        return
    agents = sum(1 for x in (hc_json("ls") or {}).get("terminals", []) if "/" not in x.get("address", "/")
                 and x.get("agent") and x.get("agent") not in SHELLS)
    alert = {"id": secrets.token_hex(4), "at": now(), "title": f"Memory at {h['memory']}%",
             "body": (f"Ended {len(ended)} finished agent{'s' if len(ended) != 1 else ''}. " if ended else "")
             + f"{agents} agents still run here. New tasks wait. Close apps or finish tasks before the system ends them all.",
             "about": True, "task": machine_name() or "This computer"}
    if run(["hc", "label", SCHEDULER, "herdr.alert=" + json.dumps(alert, ensure_ascii=False, separators=(",", ":"))]).returncode == 0:
        g["alerted"] = now()
        report["memory_guard"]["alert"] = alert["title"]
    tmp = f"{GUARD_FILE}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(g, f)
    os.replace(tmp, GUARD_FILE)


RETRIES = os.path.join(STORE, ".retries.json")
STALE_CUT_MS = 30 * 60000


def retry_one(row, k, log, report):
    """One agent's provider retry: the row it has now (None: no cut). The row is
    {address, role, space, log, cut, tries, reason, due | over, nudged}."""
    addr = k["address"]
    cut = provider_cut(log) if log else None
    if not cut:
        return None
    if not row or row.get("cut") != cut["id"]:
        # One that ended long before Herdr first saw it is left to the person (old news).
        # Time the machine slept since doesn't count: nobody could have seen it then.
        if (not row or not row.get("cut")) and cut.get("at") and now() - cut["at"] - slept_since(cut["at"]) > STALE_CUT_MS:
            return {**(row or {}), "address": addr, "log": log, "cut": cut["id"], "stale": True}
        f = provider_error(cut["text"], cut["code"], cut["status"])
        slept = f["reason"] == REASON_SLEPT  # no try of the provider's: always a minute after waking
        wait = PROVIDER_WAITS[0] if slept else f["passing"] and cut["tries"] <= len(PROVIDER_WAITS) and PROVIDER_WAITS[cut["tries"] - 1]
        labels = k.get("labels") or {}
        row = {"address": addr, "role": labels.get("herdr.role") or "worker", "space": labels.get("herdr.space"),
               "log": log, "cut": cut["id"], "tries": cut["tries"],
               "reason": f"{f['reason']}, still after {cut['tries']} tries" if f["passing"] and not wait else f["reason"],
               "at": now(), **({"due": now() + wait * 60000} if wait else {"over": True})}
        report["retries"].append({"address": addr, "reason": row["reason"], "tries": row["tries"], "over": bool(row.get("over"))})
    # A wait counts only while the machine is awake: what it slept meanwhile is added back.
    if row.get("due") and row.get("at"):
        nap = slept_since(row["at"])
        if nap > row.get("slept", 0):
            row = {**row, "due": row["due"] + nap - row.get("slept", 0), "slept": nap}
    # Not into words the person is writing to it (HERD-71): the next round tries again.
    if row.get("due") and row["due"] <= now() and status_word(k) != "working" and not typing(addr, k):
        if send(addr, nudge(row["reason"]), run=run):
            row = {**row, "nudged": now()}
            row.pop("due")
            keep_nudge(row)
    return row


def keep_nudge(row):
    """A nudge is in the agent's terminal: recorded at once, so a pass cut short later never types it again (SF-135)."""
    try:
        with open(RETRIES) as f:
            rows = json.load(f)
    except (OSError, ValueError):
        rows = {}
    old = rows.get(row["address"]) or {}
    rows[row["address"]] = {k: v for k, v in {**old, **row}.items() if k != "due"}
    tmp = f"{RETRIES}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(rows, f)
    os.replace(tmp, RETRIES)
    done(row["address"])


def retry_log(was, pid):
    """An Assistant's session log for the retry pass. While its pid is unchanged a Codex rollout is kept (finding it
    costs an lsof on macOS); a Claude Code log is looked for again, the cached one only when none is found."""
    cached = was.get("log") if was.get("pid") == pid else None
    if cached and "/rollout-" in cached:
        return cached
    return (session_of(pid)[1] if pid else None) or cached


def retry_pass(report):
    """Provider retries for every live coordinator and task worker here: a turn its provider cut
    off (its own log says so) gets "carry on" after 1, 2, 4 and 8 minutes; the fifth cut, or an
    error waiting can't fix, needs the person. Rows live in .retries.json; a task's row is also on
    the task (its "retry"), which its status reads. Reviewers are left alone, as are agents that
    work, ask (a card Herdr holds) or were written to since (their log no longer ends on the cut)."""
    report.setdefault("retries", [])
    try:
        with open(RETRIES) as f:
            old = json.load(f)
    except (OSError, ValueError):
        old = {}
    rows = {}
    for k in (hc_json("ls", "--label", "herdr.role=coordinator") or {}).get("terminals", []):
        if k.get("state") != "live" or "/" in k["address"] or held_ask(k["address"]):
            continue
        k = detail(k)
        k["labels"] = dict(k.get("labels") or {}, **{"herdr.role": "coordinator"})
        if not agent_running(k) or status_word(k) == "blocked":
            continue
        pid = (k.get("foreground") or {}).get("pid")
        was = old.get(k["address"]) or {}
        log = retry_log(was, pid)
        row = retry_one(was or None, k, log, report)
        if row:
            rows[k["address"]] = {**row, "pid": pid}
        elif pid and log:
            rows[k["address"]] = {"address": k["address"], "pid": pid, "log": log}
    for path in store_files():
        d = read_list(path)
        if not d or not os.path.isdir(d.get("folder") or ""):
            continue
        tasks = [t for t in d.get("tasks") or [] if t.get("state") == "running" or t.get("retry")]
        if not tasks:
            continue
        looked = False
        with skipping(report), Store(locate(d["folder"])) as s:
            for t in s.here:
                if t["state"] != "running":
                    if t.pop("retry", None):
                        s.dirty = True
                    continue
                mine = [detail(k) for k in live_agents(s.key(t))]
                want = None
                for k in mine:
                    if (k.get("labels") or {}).get("herdr.role") == "reviewer" or not agent_running(k) or held_ask(k["address"]):
                        continue
                    if not agent_log(t, k["address"]):
                        refresh_sessions(s, t, [k])
                    log = agent_log(t, k["address"])
                    # Blocked waits for the person, unless its log ends on what only the backup gets past.
                    if status_word(k) == "blocked" and not cant_go_on(log):
                        continue
                    b = t.get("backup") or {}
                    if b.get("state") == "started" and b.get("from_address") == k["address"]:
                        continue  # the agent its backup took over from, still ending
                    row = retry_one(old.get(k["address"]), k, log, report)
                    if row and row.get("over") and not row.get("stale"):
                        row = takeover(s, t, k, row, log, report)
                    if row:
                        row["task"] = f"{s.loc['folder']}#{t['id']}"
                        rows[k["address"]] = row
                    if row and not row.get("stale"):
                        want = {x: row[x] for x in ("address", "reason", "tries", "due", "over") if x in row}
                # SHEP-189: a running task whose agents were all running and now are not has gone
                # "stopped". Logged once at the moment it happens: which terminals, what Herdr saw.
                up = any(agent_running(k) and (k.get("labels") or {}).get("herdr.role") != "reviewer" for k in mine)
                if t.get("alive") and not up:
                    from .machine import sample
                    h = sample()
                    stop_note("gone", task=s.ref(t), memory=h["memory"], load=h["load"], terminals=[
                        {"address": k["address"], "state": k.get("state"), "status": status_word(k),
                         "foreground": (k.get("foreground") or {}).get("name"), "role": (k.get("labels") or {}).get("herdr.role")}
                        for k in mine if (k.get("labels") or {}).get("herdr.role") != "reviewer"])
                if bool(t.get("alive")) != up:
                    t["alive"] = up
                    s.dirty = True
                if (t.get("retry") or None) != want:
                    if want:
                        t["retry"] = want
                    else:
                        t.pop("retry", None)
                    s.dirty = True
                progress_clock(s, t, task_status(t, [k for k in mine if agent_running(k)])[0])
            looked = True
        if not looked:  # its tasks keep the rows they had
            try:
                with open(RETRIES) as f:
                    had = json.load(f)
            except (OSError, ValueError):
                had = old
            rows.update({a: r for a, r in had.items() if str(r.get("task") or "").startswith(d["folder"] + "#")})
    if rows != old:
        tmp = f"{RETRIES}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump(rows, f)
        os.replace(tmp, RETRIES)


def unfinished_pass(report, folder=None):
    """First in every round: what an earlier one, or a command, left unknown is settled before anything is built on it
    (SF-138): messages whose typing wasn't confirmed (sent.settle), starts (launch.settle_start), agents to end."""
    settle()
    for p in store_files(folder):
        d = read_list(p)
        if not d or not os.path.isdir(d.get("folder") or "") or not any(t.get("starting") or t.get("ending") for t in d.get("tasks") or []):
            continue
        with skipping(report), Store(locate(d["folder"])) as s:
            for t in s.here:
                a = settle_start(s, t)
                if a:
                    report["started"].append({"folder": s.loc["folder"], "id": t["id"], "ref": s.ref(t), "terminal": a["address"]})
                end_rest(s, t)


def cmd_tick(args):
    """Starts queued tasks that can go now and finds merged ones. Cheap when nothing waits; one
    at a time (a second tick while one runs does nothing)."""
    os.makedirs(STORE, exist_ok=True)
    lock = open(os.path.join(STORE, ".tick.lock"), "a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        say(args, {"busy": True}, "Another tick is running.")
        return
    report = {"started": [], "done": [], "attention": [], "fired": [], "retries": []}
    if getattr(args, "machine", None) or getattr(args, "hold", None):
        try:
            set_hold(args.machine, json.loads(args.hold) if args.hold else None)
        except ValueError:
            pass
    try:
        note_naps()  # before anything that counts a wait or a quiet spell
    except Exception as e:  # never stops the queue
        report["naps_error"] = str(e)
    try:
        unfinished_pass(report, args.folder)
    except Exception as e:  # never stops the queue
        report["unfinished_error"] = str(e)
    every = None
    try:
        # First: an Assistant or worker the core gave a plain shell (a crash, a reboot) gets its agent back.
        every = revive_pass(report)
    except Exception as e:  # never stops the queue
        report["revive_error"] = str(e)
    try:
        retry_pass(report)
    except Exception as e:  # never stops the queue
        report["retry_error"] = str(e)
    try:
        archive_pass(report, args.folder)
    except Exception as e:  # never stops the queue
        report["archive_error"] = str(e)
    limited = near_limit()
    lists = store_files(args.folder)
    if args.folder:
        bad = [b for p in lists for b in copies.problems_of(p)[1]]
    else:
        bad = copies.FOUND.get(store.STORE, [])
    if bad:  # said on every tick until it is brought back
        report["damaged_lists"] = [copies.describe(p, state) for p, state in bad]
    for p in lists:
        d = read_list(p)
        tasks = (d or {}).get("tasks") or []
        if not d or not os.path.isdir(d.get("folder") or "") or not (d.get("main_watch") or d.get("main_check") or d.get("systemic") or any(
                t.get("state") in ("queued", "scheduled", "ready") or (t.get("worktree") and t.get("state") == "running") or wants_tick(t, limited)
                for t in tasks)):
            continue
        try:
            with Store(locate(d["folder"])) as s:
                tick_store(s, report)
        except Busy as e:  # that list next tick; the others go on
            report.setdefault("busy_lists", []).append(str(e))
        except TimedOut as e:  # as is one whose program didn't answer
            report.setdefault("timed_out", []).append(str(e))
        except Damaged as e:  # damaged since this tick looked
            report.setdefault("damaged_lists", []).append(str(e))
    try:
        overload.tell_long_wait(report.pop("overload_waiting", []), report,
                                not (args.folder or report.get("busy_lists") or report.get("timed_out")))
    except Exception as e:  # never stops the queue
        report["overload_error"] = str(e)
    try:
        activity_tick(args.folder)
    except Exception as e:  # never stops the queue
        report["activity_error"] = str(e)
    try:
        news_pass(report, args.folder, every)
    except Exception as e:  # never stops the queue
        report["news_error"] = str(e)
    try:
        end_done_pass(report, args.folder)
        memory_guard(report)
    except Exception as e:  # never stops the queue
        report["ended_error"] = str(e)
    try:
        lost_logs_pass(report, args.folder)
    except Exception as e:  # never stops the queue
        report["logs_error"] = str(e)
    try:
        browser_pass(report)
    except Exception as e:  # never stops the queue
        report["browser_error"] = str(e)
    try:
        # the copies of what changed (a save takes one too), and half files dead writers left
        for p in lists:
            for at in (p, archive_file.path_of(p)):
                err = copies.take(at)
                if err:
                    report.setdefault("copy_errors", []).append(err)
        copies.clean_leftovers(store.STORE)
    except Exception as e:  # never stops the queue
        report["copy_errors"] = [str(e)]
    lock.close()  # the planner link talks to a server: never under the tick's lock
    try:
        if not args.folder:
            projects.loop_pass(report)
    except Exception as e:  # never stops the queue
        report["news_loop_error"] = str(e)
    try:
        if not args.folder:
            planner_pass(report)
    except Exception as e:  # never stops the queue
        report["planner_error"] = str(e)
    if hung():  # a pass caught it: still not a finished tick (the service's health says it is overdue)
        raise Fail(hung())
    say(args, report, "; ".join(f"{k}: {v}" for k, v in report.items() if v) or "Nothing to do.")
