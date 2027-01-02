"""Output: a task as JSON and as one line of text."""

import json
import re

from . import outsiders
from .base import now, title_line
from .agents import (
    agent_running, asking, detail, live_helpers, ask_reason, held_ask, last_words, own_line, permission_words, own_work, OUT_OF_ROUNDS, status_word,
    STATUSES, task_status, REASONS, fit,
)
from .answers import asks_of, request_detail, Unread
from .ask import card
from .settings import review_limits
from .queues import waiting_ext, waiting_for
from .store import priority_of


# ---- output ---------------------------------------------------------------------------------

def view(s, task, live=None, hide=True):
    known, live = live is not None, live if live is not None else []
    running = [k for k in live if agent_running(k)]
    v = dict(task)
    v["key"] = s.key(task)
    if task.get("outsider"):
        v["outsider"] = outsiders.summary(task["outsider"])  # never its text
    v["title"] = title_line(task.get("title"))
    if v["title"] != str(task.get("title") or "").strip():
        v["title_full"] = str(task.get("title") or "")  # an older task's, of several lines (SF-115)
    v["priority"] = priority_of(task)
    v["folder"] = s.loc["folder"]
    v["status"], v["needs"], v["why"] = task_status(task, running, hide)
    if v["needs"] == "asks":
        # Why it waits, at most LINE_MAX characters: a standard reason or its own question.
        k = next((k for k in running if status_word(k) == "blocked"), None) or next((k for k in running if asking(k)), None)
        st = k.get("status") if k and isinstance(k.get("status"), dict) else {}
        v["why"] = own_line(task, k and k["address"]) or (ask_reason(task, k["address"], held_ask(k["address"]), st.get("kind"), st.get("msg")) if k else v["why"])
    if v["needs"] in WORDS_KINDS:
        # Refused ready with its rounds used up (review_refusal): the Assistant can add one; else its question.
        # A merging worker's question (SF-90) is already in why: its last words may be turning a message down.
        asked = v["why"] if task.get("merge_requested") and v["needs"] == "reply" else None
        v["why"] = own_line(task) or asked or fit((task.get("ask") or {}).get("text") or "") or (OUT_OF_ROUNDS if task.get("review_out") else None) or last_words(task)
    # Quiet but on its own background work (SHEP-53), or said ready but not at rest yet (SHEP-148):
    # Working; kept on the task for the Tasks panel (core/tasks.js place()).
    v["own_work"] = (v["status"] == "working" and task["state"] in ("running", "ready") and bool(running)
                     and all(status_word(k) in ("idle", "done") for k in running)
                     and own_work(task, running, ready=task["state"] == "ready"))
    if known:
        progress_clock(s, task, v["status"])
    v["report"] = report_of(task, v["status"])
    v["status_text"] = STATUSES[v["status"]]
    v["live"] = [{"address": k["address"], "status": (k.get("status") or {}).get("state") if isinstance(k.get("status"), dict) else k.get("status"),
                  "tab": (k.get("labels") or {}).get("herdr.tab"), "role": (k.get("labels") or {}).get("herdr.role") or "worker"} for k in running]
    # Its worker's own helper agents (SHEP-54: a reviewer it started as an hc child), for the Tasks panel.
    v["subagents"] = subagents(s.key(task)) if known and running and task["state"] in ("running", "ready") else []
    v["ref"], v["prefix"] = s.ref(task), s.prefix
    v["waiting_for"] = waiting_for(s, task)
    v["waiting_ext"] = waiting_ext(task)
    # The stored task keeps "waits" as the words of why it waits (news_pass: the Tasks panel reads them from the
    # file); the view lists every open wait instead (waits_of), each with its own words in "why".
    v["waits"] = waits_of(task, v, running, review_words(s, task) if v["needs"] == "review" else None)
    return v


WORDS_KINDS = ("reply", "question", "review")  # waits with words and a reply box, no card


def review_words(s, task):
    """((rounds used, of), the last round's findings) for the review card; None with Review off."""
    from .commands import REVIEWED, rounds_used
    on, rounds = review_limits(s, task)
    if not on:
        return None
    last = next((x for x in reversed(task.get("reviews") or []) if x.get("result") in REVIEWED), None)
    return (rounds_used(task), rounds), (last or {}).get("text") or ""


ASK_TOOLS = ("AskUserQuestion", "request_user_input")


def ask_questions(req):
    """The question texts and option labels of an ask's request: [{question, header?, options: [label]}]."""
    value = req.get("tool_input") if isinstance(req, dict) and isinstance(req.get("tool_input"), dict) else {}
    out = []
    for q in value.get("questions") if isinstance(value.get("questions"), list) else []:
        if not isinstance(q, dict) or not q.get("question"):
            continue
        opts = [o if isinstance(o, str) else (o or {}).get("label") for o in q["options"]] if isinstance(q.get("options"), list) else []
        item = {"question": str(q["question"]), "options": [str(o) for o in opts if o]}
        if q.get("multiSelect") is True:
            item["multi"] = True
        if q.get("header"):
            item["header"] = str(q["header"])
        out.append(item)
    return out


def ask_kind(req, why, trusting):
    """What an ask is, in a word: question, permission, plan or trust."""
    tool = req.get("tool_name") if isinstance(req, dict) else None
    if tool == "ExitPlanMode" or (not tool and why == REASONS["plan"]):
        return "plan"
    if tool in ASK_TOOLS:
        return "question"
    if tool:
        return "permission"
    if trusting:
        return "trust"
    if why == REASONS["permission"] or re.match(r"^(Run|Edit|Write|Read|Fetch|Search|Use)\b", str(why or "")):
        return "permission"
    return "question"


def waits_of(task, v, running, review=None):
    """Every open wait of a task on the person (SF-36): [{kind, since, title, why, ask_id?, address?, questions?, card?,
    request?, detail?, cut?}]. kind: question, permission, plan, trust, reply, ready, stopped, provider, attention. since:
    when it began (ms): the ask's own time, else when the task entered Needs you (needs_since, kept by news_pass), else the
    task's own attention or creation time; Ready: ready_at. Each card an agent holds is one wait, oldest first (SF-38:
    `herdr-task answer` picks among them by ask_id); a question's carries its question texts and option labels, a
    permission's or plan's what it asks (request, detail, cut), so a card can be drawn from the task alone. card is false
    for a question nothing holds any more (its hook is gone: it waits only in the agent's terminal)."""
    title = title_line(task.get("title"))
    if v["status"] == "ready":
        return [{"kind": "ready", "since": task.get("ready_at") or task.get("created_at") or 0, "title": title, "why": v.get("why")}]
    if v["status"] != "needs":
        return []
    needs, since = v.get("needs"), task.get("needs_since") or task.get("attention_at") or task.get("created_at") or 0
    cards, unread = [], {}
    for k in running:
        if not (status_word(k) == "blocked" or asking(k)):
            continue
        try:
            held = asks_of(k["address"])
        except Unread as e:
            held, unread[k["address"]] = [], e.machine
        for ask_id, req, at in held:
            kind = ask_kind(req, v.get("why"), bool(task.get("trust_ask")))
            w = {"kind": kind, "since": at, "title": title, "why": v.get("why"), "card": True, "address": k["address"], "ask_id": ask_id}
            qs = ask_questions(req)
            if qs:
                w["questions"] = qs
            elif isinstance(req, dict):
                value = req.get("tool_input") if isinstance(req.get("tool_input"), dict) else {}
                words = REASONS["plan"] if kind == "plan" else permission_words(req.get("tool_name"), value, req.get("cwd"))
                if words and req.get("tool_name") == "Bash" and value.get("dangerouslyDisableSandbox"):
                    words = "Run outside the sandbox:" + words[len("Run:"):]  # as the card's title says it
                w["request"] = words
                w["detail"], w["cut"] = request_detail(req)
            cards.append(w)
    cards.sort(key=lambda w: w["since"])
    if len(cards) > 1:  # each says its own words, not the task's one reason
        for w in cards:
            w["why"] = fit((w.get("questions") or [{}])[0].get("question") or w.get("request") or w["why"])
    if needs != "asks":
        w = {"kind": needs, "since": since, "title": title, "why": v.get("why")}
        if needs in WORDS_KINDS:
            # its question, what it sent its Assistant or what it last said, for the card a row opens (SF-37, SF-61)
            rounds = findings = None
            if needs == "review" and review:
                rounds, findings = review
            w.update(card(task, running[0]["address"] if running else None, rounds, findings))
        return [w, *cards]
    if cards:
        return cards
    k = next((k for k in running if status_word(k) == "blocked"), None) or next((k for k in running if asking(k)), None)
    address = k["address"] if k else None
    w = {"kind": ask_kind(None, v.get("why"), bool(task.get("trust_ask"))), "since": since, "title": title, "why": v.get("why"), "card": False}
    if address:
        w["address"] = address
    if address in unread:
        w["unread"] = unread[address]
    return [w]


def subagent(k):
    """One helper as people see it: its role, its CLI, its status (working, needs, done) and since when."""
    lb = k.get("labels") or {}
    st = k.get("status")
    st = st.get("state") if isinstance(st, dict) else st
    cli = lb.get("herdr.agent") or ("codex" if "codex" in str(k.get("agent") or "") else "claude" if k.get("agent") else None)
    return {"address": k["address"], "parent": k.get("parent"), "role": lb.get("herdr.role") or "helper", "agent": cli,
            "name": k.get("name"), "status": "working" if st == "working" else "needs" if st == "blocked" else "done",
            "at": k.get("created_ms")}


def subagents(key):
    return [subagent(detail(k)) for k in live_helpers(key)]


def progress_clock(s, task, status):
    """A task's minutes left count down while it works and stop while it waits on the person: the
    report's clock (at) moves on by the time it waited (paused_at), noted whenever it's looked at."""
    p = task.get("progress")
    if not p or not s.write:
        return
    if status == "needs" and not p.get("paused_at"):
        p["paused_at"] = now()
        s.dirty = True
    elif status != "needs" and p.get("paused_at"):
        p["at"] = p.get("at", now()) + now() - p.pop("paused_at")
        s.dirty = True


# Minutes left show from the agent's very first estimate on, a rough guess beats none (as
# core/tasks.js estimated(), SHEP-13).
def estimated(p):
    return isinstance(p.get("left"), (int, float))


def report_of(task, status):
    """What its agent last reported (herdr-task status), as shown: {text, done, left (minutes, or
    None), paused}; None once it is ready, waits for a go or for other tasks."""
    p = task.get("progress")
    if not p or status not in ("working", "needs") or task["state"] != "running":
        return None
    left = None
    if estimated(p):
        rem = max(0, p["left"] - ((p.get("paused_at") or now()) - p.get("at", now())))
        left = 0 if rem < 60000 else -(-rem // 60000)
    return {"text": p.get("text", ""), "done": p.get("done"), "left": left, "paused": status == "needs"}


def minutes(n):
    return "<1m" if n < 1 else f"{n}m" if n < 60 else f"{round(n / 60)}h"


def say(args, data, text):
    if getattr(args, "json", False):
        print(json.dumps(data, indent=None))
    elif text:
        print(text)


def line(v):
    word = v.get("status_text") or v["state"]
    extra = v.get("why") or ""
    if v["status"] in ("ready", "merging") and not extra:
        extra = f"PR #{v['pr']['number']}" if v.get("pr") else v.get("branch") or ""
    elif v["status"] == "queued":
        wait = [f"{v['prefix']}-{i}" for i in v.get("waiting_for") or []] + (v.get("waiting_ext") or [])
        extra = v.get("reason") or ("after " + ", ".join(wait) if wait else "")
    elif v["status"] == "working" and v.get("report") and not extra:
        w = v["report"]
        extra = w["text"] + (f" · {w['done']}%" if w.get("done") is not None else "") + (f" · ~{minutes(w['left'])} left" if w.get("left") is not None else "")
    # What it comes after, beside its state: "Queued · after HAT-3", and a To do Start would only queue.
    wait = [f"{v['prefix']}-{i}" for i in v.get("waiting_for") or []] + (v.get("waiting_ext") or [])
    if v["status"] == "queued" and extra.startswith("after "):
        word, extra = f"{word} · {extra}", ""
    elif v["status"] == "todo" and wait:
        word = f"{word} · after {', '.join(wait)} (Start queues it)"
    mark = f"  [{v['priority']}]" if v.get("priority", "none") != "none" else ""
    if v.get("goal"):
        mark += f"  [{v['goal']}]"
    if v["state"] in ("todo", "scheduled") and (v.get("planner") or {}).get("delegated"):
        mark += "  [from the plan: only the person starts it]"
    o = v.get("outsider")
    if o:
        mark += f"  [outsider {o['who']}" + {"no": ": not read", "changed": ": changed since read"}.get(o["read"], "") + "]"
    return f"{v['ref']:<7} {word:<9} {title_line(v['title'], 100)}{mark}" + (f"  ({extra})" if extra else "")
