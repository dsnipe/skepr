"""News: what changed in a space's tasks, told to its Assistant."""

import copy
import fcntl
import html
import json
import os
import re
import select
import subprocess
import threading
import time
from contextlib import contextmanager

from .base import guard, hc_json, NotTaken, now, run, STORE, terminal, title_line, TimedOut, Unreachable
from .settings import bare
from .agents import (
    agent_log, agent_running, asking, detail, from_person, live_agents, log_tail, said, starting, status_word,
    STATUSES, trust_asked,
)
from .sessions import session_of
from . import clis
from .sent import done, send, write_json
from .launch import coordinator_in
from .ask import answered, clear, drop_left, take_left
from .store import Busy, Damaged, locate, read_list, Store, store_files
from .github import CHECKS_STUCK
from .output import line, minutes, view
from .takeover import backup_news


# ---- news -----------------------------------------------------------------------------------
# Herdr itself tells a space's Assistant (its coordinator) when one of its tasks needs the person
# (with the reason), is Ready, is Done, failed, or went quiet: one tagged line each, and the lines
# of one moment as one message (as Skepr's task news); workers don't report. The status is
# the one people see (view(): task_status() and its reason, as `list` and the Tasks panel). Each
# task's last told status is kept in .news.json, so a change is told once, also across restarts.
# A line goes only if its task still says so when it's sent: a status that flickers tells nothing.

NEWS = os.path.join(STORE, ".news.json")
NEWS_SETTLE_MS = 5000          # a line waits this long for others of the same moment
NEWS_KEEP_MS = 6 * 3600000     # undelivered (no Assistant to tell) this long: dropped
QUIET_MS = 20 * 60000          # Working with nothing happening this long: stalled


def activity(task, live):
    """When its agent last did something: its session log written, its status changed, a report."""
    times = [task.get("started") or 0, ((task.get("agents") or [{}])[-1] or {}).get("at") or 0,
             (task.get("progress") or {}).get("at") or 0]
    times += [k.get("status_ms") or 0 for k in live]
    log = agent_log(task)
    try:
        times.append(int(os.path.getmtime(log) * 1000) if log else 0)
    except OSError:
        pass
    return max(times)


def stall_of(task, v, live):
    """(mark, words) when a Working task went quiet (QUIET_MS) or is far past its own time left
    (as Skepr: its report's minutes, plus as many again, at least 20, gone by); else None.
    The mark says which stall it is: the same one is told once."""
    if v["status"] != "working" or task["state"] != "running" or starting(task) or task.get("retry") or task.get("limit_pause"):
        return None
    last = activity(task, live)
    if now() - last >= QUIET_MS:
        return f"quiet:{last}", f"went quiet: nothing for {(now() - last) // 60000} min"
    p = task.get("progress") or {}
    if isinstance(p.get("left"), (int, float)) and p.get("at"):
        eta = p["left"] // 60000
        gone = (now() - p["at"]) // 60000
        if gone > eta + max(eta, 20):
            return f"late:{p['at']}", f"is far past its time: said {minutes(eta)} left, {minutes(gone)} ago"
    return None


def news_line(s, t, v, event, words=None):
    from .mergerun import merged_words
    ref, title = s.ref(t), title_line(t["title"], 200)
    attr = lambda x: str(x).replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;").replace(">", "&gt;")
    note = " ".join(str(t.get("agents_md") or "").split())
    said = " ".join(str(t.get("summary") or "").split())
    text = {"ready": f"{ref} is ready: {title}" + (f" · {said}" if said else "") + (f" · For AGENTS.md: {note}" if note else ""),
            "needs-you": f"{ref} needs you: {v.get('why') or 'Needs you'} ({title})",
            "checks-started": f"{ref} checks started on GitHub ({title})",
            "failed": f"{ref} failed: {v.get('why') or 'Agent stopped'} ({title})",
            "stalled": f"{ref} {words} ({title})",
            "working-again": f"{ref} is working again: {(t.get('back') or {}).get('why') or 'its agent is at work again'} ({title})",
            "backup": f"{ref} backup: {words} ({title})",
            # Its space's "When a task is accepted" command failed (after_accept.py): the task stays done.
            "accept-failed": f"{ref} is done, but its \"When a task is accepted\" command failed: {words} ({title})",
            "done": f"{ref} is done" + (": merged" if t.get("merged") else ": nothing to merge" if t.get("nothing_to_merge")
                                        else ": accepted" if t.get("accepted_at") else "") + f" ({title})"
                    + (f" · {merged_words(t)}" if t.get("merge_ran") else "")}[event]
    return f'<herdr-news task="{attr(ref)}" event="{event}">{text.replace("<", "‹").replace(">", "›")}</herdr-news>'


def ask_line(s, t):
    a, ref = t["ask"], s.ref(t)
    want = f' want="{a["want"]}"' if a.get("want") else ""
    text = " ".join(str(a.get("text") or "").split())
    if a.get("suggest"):
        text += f" · Suggested answer: {a['suggest']}"
    return f'<herdr-ask task="{ref}"{want}>{text.replace("<", "‹").replace(">", "›")}</herdr-ask>'


def checks_started(t, told):
    """Its checks, stuck in GitHub's queue, started (tick.py, SF-71): news only if its Assistant was told they
    were stuck. The task's flag goes either way."""
    return bool(t.pop("checks_started", None)) and told


def accept_failed(t):
    """Its "When a task is accepted" command failed and its Assistant wasn't told yet."""
    aa = t.get("after_accept") or {}
    return aa.get("state") == "failed" and not aa.get("told")


def accept_failure(t):
    from .after_accept import failure_words
    aa = t["after_accept"]
    return failure_words(aa) + (f". All its output: {aa['log']}" if aa.get("log") else "")


def news_state(s, t, live):
    """What news would say of this task now: {status, why, event, stall}, with live = its running agents."""
    if t["state"] in ("running", "ready"):
        v = view(s, t, live, hide=False)  # a question hidden while its agent works on is no news (SF-80)
    else:
        v = {"status": t["state"] if t["state"] in STATUSES else "todo", "needs": None, "why": None}
    event = {"ready": "ready", "done": "done", "needs": "needs-you"}.get(v["status"])
    if event == "needs-you" and (v["needs"] in ("stopped", "provider") or str(v.get("why") or "").startswith("Couldn't start")):
        event = "failed"
    stall = stall_of(t, v, live) if v["status"] == "working" else None
    return v, event, stall


def news_pass(report, folder=None, every=None):
    """Notes each task's status; queues a line for each change worth telling, and sends the lines
    that settled, one message per Assistant. Runs inside the tick lock (scheduler, tick). every: the
    terminals' records this tick has read (revive_pass), for lead_pass and who_pass."""
    try:
        with open(NEWS) as f:
            state = json.load(f)
    except (OSError, ValueError):
        state = {}

    def keep():
        write_json(NEWS, state)

    seen, outbox, quiet = state.setdefault("seen", {}), state.setdefault("outbox", []), state.setdefault("quiet", {})
    told_stuck = state.setdefault("told_stuck", {})  # the tasks whose Assistant heard their checks don't start
    current = {}  # key -> (status, stall mark), to check queued lines against
    skipped = set()  # folders whose tasks couldn't be looked at this time (SF-135)
    for path in store_files(folder):
        d = read_list(path)
        if not d or not os.path.isdir(d.get("folder") or ""):
            continue
        active = any(t.get("state") in ("running", "ready") or accept_failed(t) for t in d.get("tasks") or [])
        with unless_skipped(state, skipped, d["folder"]), Store(locate(d["folder"]), write=active) as s:
            mine = seen.setdefault(s.slug, {})
            # The first look at a list only notes how its tasks are: old news isn't news.
            first = "_init" not in mine
            mine["_init"] = True
            # The Tasks panels' "3/3" (SF-39): this list's "Tasks at once" as the settings say it now; they don't read them.
            if s.write and s.data.get("slots") != s.max_running():
                s.data["slots"] = s.max_running()
                s.dirty = True
            # What a sandboxed agent left (SF-61): on disk before its file goes (SF-138), before any task is marked as told, and
            # before hc is asked anything (SF-135).
            left = [t for t in s.data["tasks"] if s.write and t["state"] in ("running", "ready") and take_left(t, s.loc["folder"])]
            if left:
                s.dirty = True
                s.save()
                for t in left:
                    drop_left(t, s.loc["folder"])
            for t in s.here:
                key = f"{s.slug}#{t['id']}"
                if s.write and t["state"] in ("running", "ready"):
                    # A question someone has answered since.
                    if answered(t) and clear(t):
                        s.dirty = True
                live = [k for k in map(detail, live_agents(s.key(t))) if agent_running(k)] if t["state"] in ("running", "ready") else []
                v, event, stall = news_state(s, t, live)
                # The Tasks panel reads the store, not the log: why its agent waits (its own status
                # line, its question, its last words), as `list` says it, it shows from here.
                # When it entered Needs you, and what for (SF-36): kept while it stays there, cleared once it leaves.
                if s.write:
                    if v["status"] == "needs":
                        if not t.get("needs_since"):
                            t["needs_since"] = now()
                            s.dirty = True
                        if t.get("needs_kind") != v.get("needs"):
                            t["needs_kind"] = v.get("needs")
                            s.dirty = True
                    elif t.get("needs_since") or t.get("needs_kind"):
                        # A question or permission that stopped waiting with its agent still there was answered, wherever
                        # (a row, the chat, the terminal): the panels' "Last answer N ago" (SF-39).
                        if t.get("needs_kind") == "asks" and live:
                            t["answered_at"] = now()
                        t.pop("needs_since", None)
                        t.pop("needs_kind", None)
                        s.dirty = True
                waits = v["why"] if v.get("needs") in ("reply", "asks", "question", "review") else None
                if s.write and t.get("waits") != waits:
                    if waits:
                        t["waits"] = waits
                    else:
                        t.pop("waits", None)
                    s.dirty = True
                # Claude Code's folder-trust dialog (#755): Needs you in the Tasks panel too (its agent
                # reports no status while it shows).
                trust = trust_asked(live) if v.get("needs") == "asks" else None
                if s.write and t.get("trust_ask") != trust:
                    if trust:
                        t["trust_ask"] = trust
                    else:
                        t.pop("trust_ask", None)
                    s.dirty = True
                # #995: its question or permission held on the chat's card while its agent reads
                # working (Codex, until its hook returns): Needs you in the Tasks panel too.
                held = next((k["address"] for k in live if status_word(k) != "blocked" and asking(k)), None) \
                    if v.get("needs") == "asks" else None
                if s.write and t.get("held_ask") != held:
                    if held:
                        t["held_ask"] = held
                    else:
                        t.pop("held_ask", None)
                    s.dirty = True
                # #1082: Ready through a turn nobody asked for (a compaction, a toast): Ready in the Tasks panel too.
                unasked = v["status"] == "ready" and any(status_word(k) == "working" for k in live)
                if s.write and bool(t.get("unasked_turn")) != unasked:
                    if unasked:
                        t["unasked_turn"] = True
                    else:
                        t.pop("unasked_turn", None)
                    s.dirty = True
                # Quiet on its own background work (SHEP-53): Working in the Tasks panel too.
                if s.write and bool(t.get("own_work")) != bool(v.get("own_work")):
                    if v.get("own_work"):
                        t["own_work"] = True
                    else:
                        t.pop("own_work", None)
                    s.dirty = True
                cur = {"status": v["status"], "why": v.get("why"), "stall": stall[0] if stall else None}
                current[key] = cur
                prev = mine.get(str(t["id"]))
                if prev is None and t.get("unarchived") and not first:
                    prev = {"status": "done"}   # back from the archive (SF-172), where it was no longer looked at: not new
                mine[str(t["id"])] = {"status": cur["status"], "stall": cur["stall"] or (prev or {}).get("stall"),
                                      **({"needs": v["needs"]} if v.get("needs") else {})}
                stuck = (t.get("attention") or "").startswith(CHECKS_STUCK)
                started = False
                if s.write and not stuck:
                    started = checks_started(t, told_stuck.pop(key, False))
                    s.dirty = s.dirty or started
                # Its backup took over (takeover()): told once; on a first look, old news.
                b = t.get("backup") or {}
                backup = s.write and b.get("state") == "started" and not b.get("told")
                if backup:
                    b["told"] = True
                    s.dirty = True
                # Its "When a task is accepted" command failed (after_accept.py): told once, even on a first look.
                failed = s.write and accept_failed(t)
                if failed:
                    t["after_accept"]["told"] = True
                    s.dirty = True
                if (first and not failed) or t.get("archived") or not t.get("space"):
                    continue
                lines = [("backup", news_line(s, t, v, "backup", backup_news(t)))] if backup else []
                if failed:
                    lines.append(("accept-failed", news_line(s, t, v, "accept-failed", accept_failure(t))))
                if started:
                    lines.append(("checks-started", news_line(s, t, v, "checks-started")))
                # Taken back to work after it said ready (back_to_work(), busy_again()): told as it happens.
                # Its agent took up what needed the person (failing checks: on_it()) too.
                if v["status"] == "working" and ((prev or {}).get("status") in ("ready", "merging")
                                                 or (prev or {}).get("needs") == "attention" and t.get("attention")):
                    event = "working-again"
                if event and (prev or {}).get("status") != v["status"]:
                    lines.append((event, news_line(s, t, v, event)))
                # A question it put to its Assistant (herdr-task ask --to assistant): told once.
                q = t.get("ask") or {}
                if s.write and q.get("to") == "assistant" and not q.get("told"):
                    q["told"] = True
                    s.dirty = True
                    lines.append(("ask", ask_line(s, t)))
                if stall and stall[0] != (prev or {}).get("stall"):
                    lines.append(("stalled", news_line(s, t, v, "stalled", stall[1])))
                for ev, text in lines:
                    if any((x["key"], x["event"], x["text"]) == (key, ev, text) for x in outbox):
                        continue  # queued by a pass cut short before its list said so
                    # A newer word on the same task replaces one not sent yet.
                    # A backup's line stands apart: it neither replaces nor is replaced.
                    outbox[:] = [x for x in outbox if not (x["key"] == key and not {"backup", "accept-failed", "ask", "checks-started"} & {ev, x["event"]}
                                                           and (x["event"] == ev or ev != "stalled"))]
                    outbox.append({"key": key, "space": bare(t["space"]), "folder": os.path.basename(s.loc["folder"]), "event": ev, "status": v["status"],
                                   "stall": stall[0] if ev == "stalled" else None, "text": text, "at": now(),
                                   **({"stuck": True} if stuck and ev == "needs-you" else {})})
            ids = {str(t["id"]) for t in s.here}
            for k in [k for k in mine if k not in ids and k != "_init"]:
                mine.pop(k)
            if s.dirty:
                keep()  # SF-138: the line first, then the mark that it was told: a pass cut short between them loses nothing
    report.setdefault("news", [])
    # Still true? A line whose task moved on since (or was removed) goes unsaid.
    def holds(x):
        c = current.get(x["key"])
        if (c is None and (folder or x.get("folder") in skipped)) or x["event"] in ("backup", "accept-failed", "ask", "checks-started"):
            return True  # another folder's task: not looked at this time; a backup's, failed command's or question's line is news either way
        return bool(c) and (c["stall"] == x["stall"] if x["event"] == "stalled" else c["status"] == x["status"])
    outbox[:] = [x for x in outbox if holds(x) and now() - x["at"] < NEWS_KEEP_MS]
    keep()  # SF-135: what follows asks hc again, and the lists already say what was told
    for space in dict.fromkeys(x["space"] for x in outbox):
        batch = [x for x in outbox if x["space"] == space]
        if now() - min(x["at"] for x in batch) < NEWS_SETTLE_MS:
            continue
        try:
            to = coordinator_in(space)
            k = hc_json("get", to) if to else None
            sent = to and news_send(to, "\n".join(x["text"] for x in batch))
        except TimedOut as e:  # its lines wait for the next round
            report.setdefault("timed_out", []).append(str(e))
            continue
        if sent:
            outbox[:] = [x for x in outbox if x not in batch]
            told_stuck.update({x["key"]: True for x in batch if x.get("stuck")})
            keep()  # it is in the agent's terminal: recorded at once, never typed again
            done(to)
            report["news"].append({"to": to, "lines": [x["text"] for x in batch]})
            # Kept for the main machine's home Assistant, which keeps every machine's overview.
            try:
                from .home import log_news
                log_news([{"at": now(), "space": space, "folder": batch[0].get("folder"), "to": to, "lines": [x["text"] for x in batch]}])
            except Exception:  # never stops the news
                pass
            # Read before the news: a <no-reply> to it leaves it read (news_read()).
            read = (k.get("labels") or {}).get(READ) if k else None
            if k and str(read) == str(k.get("turn")) and to not in quiet:
                quiet[to] = {"turn": k.get("turn"), "at": now()}
    # Settings changed for a space: its running Assistant told once, in one message (assistant_settings.py).
    try:
        from .assistant_settings import settings_pass
        settings_pass(report, quiet)
    except Exception as e:  # never stops the news
        report["settings_error"] = str(e)
    # Reactions changed for a space: every other running agent its hook taught told once (reactions.py).
    try:
        from .reactions import reactions_pass
        reactions_pass(report, quiet)
    except Exception as e:  # never stops the news
        report["reactions_error"] = str(e)
    # Each project's lead is kept to its session (leads.py), before who_pass asks who leads.
    try:
        if every:
            from .leads import lead_pass
            lead_pass(report, every)
    except Exception as e:  # never stops the news
        report["leads_error"] = str(e)
    # A role the person gave a session, changed or took away: that session told once (who.py).
    try:
        if every:
            from .who import who_pass
            who_pass(report, quiet, every)
    except Exception as e:  # never stops the news
        report["roles_error"] = str(e)
    news_read(quiet)
    held_pass(report)
    keep()


@contextmanager
def unless_skipped(state, skipped, folder):
    """One list's look in news_pass: a list that is busy, or whose program doesn't answer, leaves the news state as it was
    before it, and the other lists are still looked at (SF-135)."""
    before = copy.deepcopy(state)
    try:
        yield
    except (Busy, TimedOut, Damaged):
        for k, v in state.items():
            if isinstance(v, dict):
                v.clear()
                v.update(before[k])
            elif isinstance(v, list):
                v[:] = before[k]
        skipped.add(os.path.basename(folder))


READ = "herdr.chat.read"  # the Assistant's turn last read (mods/chat/unread.js)
NO_REPLY = re.compile(r"^\s*(?:<hc\s+no-reply\b[^>]*/>|</?no-reply\b[^\n]*)\s*$")


def news_read(quiet):
    """Unread is a new turn of the Assistant's (mods/chat/unread.js). News it answered only with
    <no-reply> shows nothing, so it isn't new: an Assistant read before the news is read after
    it too. quiet = {address: {turn, at}}, the ones told while read; done ones leave it."""
    for addr, q in list(quiet.items()):
        k = hc_json("get", addr) or {}
        if k.get("state") != "live" or now() - q["at"] > 30 * 60000:
            quiet.pop(addr)
            continue
        if status_word(k) == "working" or (k.get("turn") or 0) <= (q.get("turn") or 0):
            continue
        quiet.pop(addr)
        if str((k.get("labels") or {}).get(READ)) != str(q["turn"]):
            continue  # read since, or changed by someone else
        log = session_of((k.get("foreground") or {}).get("pid") or "")[1] if (k.get("foreground") or {}).get("pid") else None
        for d in reversed(log_tail(log, 65536)):
            if from_person(d) is not None:
                break
            text = said(d)
            if text is None or not text:
                continue
            if all(NO_REPLY.match(line) for line in text.split("\n") if line.strip()):
                run(["hc", "label", addr, f"{READ}={k.get('turn')}"])
            break


def news_send(address, text, check=True, how="news", labels=None, held=False, what=None):
    """Delivers news as the chat delivers the person's words: typed in, sent at once mid-turn (for
    Claude Code its "send now", Ctrl+Enter). Not as a message from this terminal: no <hc from>.
    False when it can't take it now (a dialog of its own is open, or the person is writing to it:
    typing()): tried again next time. check=False: typing() was just asked. how, labels, held, what: sent.send's. For an agent
    on another machine all of this is its own machine's to see to (far.py)."""
    if "/" in address:
        return send(address, text, how, labels, what=what)
    if check and typing(address):
        return False
    if codex_busy(hc_json("get", address)):
        return False
    env = {k: v for k, v in os.environ.items() if k != "HC_TERMINAL_ID"}
    if not send(address, text, how, labels, env, held, run, what):
        return False
    try:
        sent_in(address, text)
    except TimedOut:
        pass  # it went: saying otherwise would type it a second time
    return True


def sent_in(address, text, how="news"):
    """After it was typed: a CLI that only took it into its input box is told to send it."""
    if how == "news":
        send_now(address, text)
    elif is_codex(hc_json("get", address)):
        codex_settle(address, text)


# at any width: a narrow terminal cuts the words at a space
SEND_NOW = re.compile(r"ctrl\+enter\s+to\s+send\s+now", re.I)


def send_now(address, text):
    """After a send: a CLI that only took the message into its input box mid-turn is told to send it."""
    k = hc_json("get", address) or {}
    if is_codex(k):
        codex_settle(address, text)
    elif (k.get("labels") or {}).get("herdr.agent", "claude") == "claude" and status_word(k) == "working":
        for i in range(4):
            time.sleep(0.3 if i else 0.15)
            screen = run(["hc", "read", address, "--lines", "40"]).stdout
            if SEND_NOW.search(screen):
                run(["hc", "keys", address, "ctrl+enter"])
                break


# ---- Codex mid-turn (#1227) -------------------------------------------------------------------
# A message pasted into Codex while it works can sit in its input box unsent ("tab to queue message"), at times
# missing its first letter, and hc send says nothing of it. So nothing automatic goes to a working Codex: it
# waits until the turn ends (as Codex's own queue would), and after a send the input box is checked.

def is_codex(k):
    k, st = k or {}, (k or {}).get("status")
    return (k.get("labels") or {}).get("herdr.agent") == "codex" or (isinstance(st, dict) and "codex" in str(st.get("app") or ""))


def codex_busy(k):
    """A live Codex in the middle of a turn: what's sent to it now waits."""
    if k and (k.get("labels") or {}).get("herdr.agent") in clis.OTHERS:
        return status_word(clis.overlay(k)) == "working"  # as for Codex: what's sent now would sit in its input box
    return bool(k) and is_codex(k) and status_word(k) == "working"


def codex_settle(address, text, tries=3):
    """After a send to Codex: a draft it left for the queue is queued (Tab); one still in its input box (the last
    › line on, past the conversation) is sent. Never presses anything when the box is empty."""
    words = re.sub(r"\s+", " ", text).strip()
    probe = words[1:25].strip()  # past the first letter, which may be the one dropped
    for i in range(tries):
        time.sleep(0.4 if i else 0.25)
        lines = run(["hc", "read", address, "--lines", "30"]).stdout.split("\n")
        at = max((n for n, ln in enumerate(lines) if ln.lstrip().startswith("›")), default=None)
        box = " ".join(ln.strip() for ln in lines[at:]) if at is not None else ""
        if re.search(r"tab to queue", box, re.I):
            run(["hc", "keys", address, "tab"])
            return "queued"
        if probe and probe in box:
            run(["hc", "keys", address, "enter"])
            return "sent"
    return None


def plain_send(address, text, held=False, by=None):
    """An agent's message (hc send) to `address`; for Codex, its input box checked after (codex_settle). by: the session it is
    from, when another process sends it: hc marks it with that."""
    if not send(address, text, held=held, run=run, **({"env": {**os.environ, "HC_TERMINAL_ID": by}} if by else {})):
        return False
    if "/" in address:
        return True
    try:
        sent_in(address, text, "send")
    except TimedOut:
        pass  # it went
    return True


# ---- the person is writing ------------------------------------------------------------------
# Nothing automatic is typed into an agent while the person writes to it (HERD-71): news,
# autopilot wakes, the overview, GitHub news, another Assistant's words, a task's messages. They
# wait until the person has sent or cleared what they wrote, then go as one message. Writing is
# its chat box holding unsent words (mods/chat labels the terminal herdr.typing=<ms>, again each
# minute while they stay, removed once they're gone), or the CLI's own input line holding text
# typed in its terminal (read off the screen: the CLI's dim placeholder or suggestion isn't
# theirs). hc send itself also waits until no key went in for ~3 s.

TYPING = "herdr.typing"
TYPING_KEEP_MS = 5 * 60000     # unsent words untouched this long hold nothing any more
# The person's last message to an agent: the chat (window or web) labels its terminal herdr.said=<ms>
# as it sends (core/send.js markSaid). Autopilot waits while they chat (#1217).
SAID = "herdr.said"
CHATTING_MS = 5 * 60000        # a message this recent: the person is chatting with it


def chatting(k):
    """Whether the person wrote to this agent (k: its hc get) in the last CHATTING_MS."""
    try:
        at = int(((k or {}).get("labels") or {}).get(SAID) or 0)
    except ValueError:
        return False
    return bool(at) and now() - at < CHATTING_MS
HELD = os.path.join(STORE, ".held.json")  # {address: [{text, how, at}]}: held_pass sends them
ESCAPES = re.compile(r"\x1b(?:\[([0-9;:?<=>!]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|P[^\x1b]*\x1b\\|[()*+][0-9A-Za-z]|.)"
                     r"|[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]|[\r\n]|[^\x1b\x00-\x1f\x7f]+", re.S)
PROMPT = re.compile(r"^\s*[❯›>]\s")   # Claude Code's input line, Codex's
RULE = re.compile(r"^\s*[─━]{8,}")     # Claude Code's box edge


def screen_raw(address):
    """Its screen as herdr-core repaints it for a watcher (hc attach --observe: never types or
    resizes), colors and all; '' when it can't be read."""
    guard(["hc"])
    env = {k: v for k, v in os.environ.items() if k != "HC_TERMINAL_ID"}
    p = subprocess.Popen(["hc", "attach", "--observe", address], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    out, start, last = b"", time.time(), None
    try:
        while time.time() - start < 3:
            if select.select([p.stdout], [], [], 0.15)[0]:
                b = os.read(p.stdout.fileno(), 65536)
                if not b:
                    break
                out, last = out + b, time.time()
            elif last and time.time() - last > 0.25:
                break  # the repaint is all there
    finally:
        p.kill()
        p.wait()
    return out.decode("utf-8", "replace")


def screen_rows(raw):
    """A repaint's rows: {row: {col: (char, dim)}}. Only what a repaint uses: text, line ends,
    cursor moves, clears and SGR's dim and inverse (the drawn cursor). A cell is (char, dim, inverse)."""
    rows, row, col, dim, inv = {}, 0, 0, False, False
    for m in ESCAPES.finditer(raw):
        s, op = m.group(0), m.group(2)
        if s[0] == "\x1b":
            if op == "m":
                ps, i = (m.group(1) or "0").replace(":", ";").split(";"), 0
                while i < len(ps):
                    if ps[i] in ("38", "48", "58"):  # a color: 38;5;n or 38;2;r;g;b
                        i += 3 if ps[i + 1:i + 2] == ["5"] else 5
                        continue
                    dim = True if ps[i] == "2" else False if ps[i] in ("", "0", "22") else dim
                    inv = True if ps[i] == "7" else False if ps[i] in ("", "0", "27") else inv
                    i += 1
            elif op in ("H", "f") and not (m.group(1) or "").startswith("?"):
                a = (m.group(1) or "").split(";")
                row, col = int(a[0] or 1) - 1, int(a[1] or 1) - 1 if len(a) > 1 and a[1] else 0
            elif op == "G":
                col = int(m.group(1) or 1) - 1
            elif op == "J" and m.group(1) in ("2", "3"):
                rows = {}
        elif s == "\r":
            col = 0
        elif s == "\n":
            row, col = row + 1, 0
        elif s[0] >= " ":
            line = rows.setdefault(row, {})
            for ch in s:
                line[col] = (ch, dim, inv)
                col += 1
    return rows


def typed_input(raw):
    """What the person typed in an agent CLI's input line on this screen (Claude Code's ❯ box,
    Codex's ›): the bottom-most prompt line and the lines under it, without the CLI's dim
    placeholder or suggestion. '' when it's empty or there's none."""
    rows = screen_rows(raw)
    text = {r: "".join(c[0] for _, c in sorted(line.items())).replace("\xa0", " ") for r, line in rows.items()}
    marks = [r for r in sorted(rows) if PROMPT.match(text[r])]
    if not marks:
        return ""
    top, out = marks[-1], []
    for r in range(top, max(rows) + 1):
        if r != top and (RULE.match(text.get(r, "")) or not text.get(r, "").strip()):
            break
        cs = sorted(rows.get(r, {}).items())
        if r == top:
            cs = cs[PROMPT.match(text[r]).end():]
        out.append([c for _, c in cs])
    # An empty box's placeholder has the cursor on its first letter, so that letter alone isn't dim: "Send a message to
    # try again", after a failed turn, read as a typed "S" and held every retry and reply (SF-285).
    said = [c for line in out for c in line if c[0].strip()]
    if len(said) > 1 and said[0][2] and all(c[1] for c in said[1:]):
        return ""
    return "\n".join("".join(ch for ch, dim, _ in line if not dim) for line in out).strip()


def typing(address, k=None):
    """Why the person is writing to this agent now, else None: "chat" (its chat box holds unsent
    words) or "input" (its CLI's input line holds text they typed). k: its hc get, when at hand.
    Of an agent on another machine always None: that machine's herdr-task looks, as it types (far.py)."""
    if "/" in address:
        return None
    if k is None:
        k = hc_json("get", address)
    if not k or k.get("state") != "live":
        return None
    try:
        at = int((k.get("labels") or {}).get(TYPING) or 0)
    except ValueError:
        at = 0
    if at and now() - at < TYPING_KEEP_MS:
        return "chat"
    typed = typed_input(screen_raw(address))
    if not typed:
        return None
    # #1207: the agent's own suggested next message (<hc suggest="…"/>) sitting in its input is no one typing: held
    # for it, review-more's message (and any news) waited for good, the agent idle till a person pressed Enter.
    return None if same_words(typed, suggested(k)) else "input"


SUGGEST = re.compile(r"<hc\s+suggest=\"([^\"]*)\"\s*/?>")


def same_words(a, b):
    return bool(a and b) and " ".join(a.split()).casefold() == " ".join(b.split()).casefold()


def suggested(k):
    """The next message this agent's newest reply suggests (its last <hc suggest="…"/>), or None: none, or the person
    wrote since. k: its hc get (its session log from its herdr.resume label)."""
    try:
        log = json.loads(((k or {}).get("labels") or {}).get("herdr.resume") or "{}").get("log")
    except (ValueError, AttributeError):
        return None
    for d in reversed(log_tail(log, 65536)):
        if from_person(d) is not None:
            return None
        text = said(d)
        if text:
            found = SUGGEST.findall(text)
            return html.unescape(found[-1]) if found else None
    return None


_holding = threading.local()  # .held: what this thread has open


@contextmanager
def held_messages():
    """HELD under its lock (the scheduler and an agent's herdr-task may both write it). Asked for again under it (held_pass
    sends, and that send finds a line of a killed process that must be held: sent.settle()), it is the same one: the lock
    would wait for itself for ever."""
    if getattr(_holding, "held", None) is not None:
        yield _holding.held
        write_json(HELD, _holding.held)  # now: whoever asked drops its own note of it next
        return
    os.makedirs(STORE, exist_ok=True)
    with open(HELD + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with open(HELD) as f:
                held = json.load(f)
        except (OSError, ValueError):
            held = {}
        _holding.held = held
        try:
            yield held
        finally:  # what was sent before hc stopped answering stays sent
            _holding.held = None
            write_json(HELD, held)


def hold(address, text, how="send", note=None, by=None):
    """Keeps a message for an agent the person is writing to, or one waiting on a question (a Mark up note, #1213);
    held_pass sends it once they've stopped, or it's answered. how: "send" (a plain hc send, as an agent's message)
    or "news" (news_send). note: the id of the note it comes from (sent.settle): held once, however often it is asked. For an
    agent on another machine it is written down to be handed to that machine (far.py). by: the session whose message it is, when
    not this one: kept, so that hc marks it as that session's later too, and nobody takes it for the person's own (SF-201)."""
    if "/" in address:
        from .far import hand
        hand(address, text, how, later=True)
        return
    by = (by or (None if note else os.environ.get("HC_TERMINAL_ID"))) if how == "send" else None
    with held_messages() as held:
        items = held.setdefault(address, [])
        if not note or all(x.get("note") != note for x in items):
            items.append({"text": text, "how": how, "at": now(), **({"note": note} if note else {}), **({"from": by} if by else {})})


def drop_held(address, text):
    """Takes back a message still held for `address`. True when it was there."""
    if "/" in address:
        from .far import take_back
        return take_back(address, text)
    if not os.path.exists(HELD):
        return False
    with held_messages() as held:
        items = held.get(address) or []
        kept = [x for x in items if x.get("text") != text]
        if kept:
            held[address] = kept
        else:
            held.pop(address, None)
        return len(kept) != len(items)


def send_or_hold(address, text, how="send"):
    """Sends it now, or holds it while the person is writing to that agent. Returns "sent",
    "held", or None when it couldn't go (hc refused it). On another machine: "held" is any wait (held_words())."""
    if "/" in address:
        from .far import hand
        return hand(address, text, how)
    if typing(address) or codex_busy(hc_json("get", address)):
        hold(address, text, how)
        return "held"
    try:
        went = news_send(address, text, check=False, held=True) if how == "news" else plain_send(address, text, held=True)
    except NotTaken:  # the person began to write there just now
        hold(address, text, how)
        return "held"
    return "sent" if went else None


def held_words(address):
    """Why a line for this agent was held, and when it goes."""
    from .far import why
    words = why(address) if "/" in address else None
    return f"{words}; it goes by itself once it can" if words else "the person is writing to it; it goes once they've sent or cleared that"


def held_pass(report):
    """Sends what was held for agents the person no longer writes to, one message per agent and
    kind. Dropped once its agent has ended, or after NEWS_KEEP_MS. Then what waits to be handed to
    other machines (far.py)."""
    from .far import hand_on
    try:
        held_here(report)
    finally:
        hand_on(report)


def held_here(report):
    from .far import adopt
    if not os.path.exists(HELD):
        return
    with held_messages() as held:
        for addr, items in list(held.items()):
            if "/" in addr:  # held by a version from before far.py
                adopt(addr, items)
                held.pop(addr)
                continue
            items[:] = [x for x in items if now() - (x.get("at") or 0) < NEWS_KEEP_MS]
            try:
                held_for(addr, items, held, report)
            except Unreachable:
                continue  # hc can't say what it is now: its lines wait, the others go on
            if not items:
                held.pop(addr)


def held_for(addr, items, held, report):
    """held_pass for one agent; items is emptied of what went, and of all when that agent has ended."""
    k = terminal(addr) if items else None
    if not k or k.get("state") != "live":
        items.clear()
        return
    if typing(addr, k) or codex_busy(k) or status_word(k) == "blocked":
        return  # blocked: on a question card (#1213), and hc send would answer its dialog
    for how, by in dict.fromkeys(sorted(((x.get("how", "send"), x.get("from")) for x in items), key=lambda x: x[0] != "news")):
        batch = [x for x in items if (x.get("how", "send"), x.get("from")) == (how, by)]
        text = "\n\n".join(x["text"] for x in batch)
        ok = news_send(addr, text, check=False) if how == "news" else plain_send(addr, text, **({"by": by} if by else {}))
        if ok:
            items[:] = [x for x in items if x not in batch]
            write_json(HELD, held)
            done(addr)
            report.setdefault("held", []).append({"to": addr, "messages": len(batch)})
