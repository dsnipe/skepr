"""Answering what a task waits on, from the command line (SF-38): `herdr-task answer` answers its open card
as the chat's card does, `herdr-task reply` sends its live worker words. An Assistant uses them only on the person's
explicit word (templates/assistant.md).

The answer's JSON is core/asks.js's (answers, allow, deny, dismiss, chatAbout), ported here byte for byte (the tests
run both and compare): change one, change the other. It goes as the window's answerAsk() writes it (mods/chat/main.js):
how it went in end/<id>, then the answer in ans/<id>.json, which the waiting hook (ask-hook.sh) prints."""

import json
import os
import re
import secrets

from . import link
from .base import Fail, now, run
from .settings import bare
from .agents import asks_dir, fit, held_ask_entries, status_word, trust_asked
from .launch import caller_labels
from .ask import clear
from .store import Busy, LONG_WAIT, open_store

WHERE = "by the Assistant, on the person's word"
SHOWN, LINE = 2000, 2000  # a card shows this much of a request, each line up to LINE (core/asks.js)
PLAN_NO = "The person didn't approve this plan yet. Ask them what to change."
DENIED = "The person declined this in the chat."
TALK = ("The person wants to talk about these questions before answering. Don't ask them again now: wait for their "
        "message in the chat and answer it.")
WITHOUT_ROUND = (" (The person added no review round: ready still refuses a final commit nobody reviewed. Don't say ready; "
                 "ask again with herdr-task ask --want review-more if you need one.)")  # core/waits.js WITHOUT_ROUND
FILL = {"yes", "yep", "yeah", "yup", "ok", "okay", "sure", "please", "do", "it", "go", "ahead", "add", "give", "one", "1", "a",
        "more", "another", "review", "round", "thanks", "thank", "you"}
AGREE = {"yes", "yep", "yeah", "yup", "ok", "okay", "sure", "please", "do", "go"}


def _tokens(s):
    return re.findall(r"[^\W_]+", re.sub("['’]", "", str(s or "").lower()))


def _names_round(t):
    return ("round" in t or "another" in t or (("one" in t or "1" in t) and "more" in t)
            or (("add" in t or "give" in t) and ("one" in t or "1" in t or "a" in t)))


def _is_yes(t):
    return bool(t) and all(w in FILL for w in t) and (any(w in AGREE for w in t) or _names_round(t))


def round_answer(text, suggest=None):
    """core/waits.js roundAnswer (the same rule): "round" for a short whole-string yes to a review card, or the card's own
    suggested words when what comes before a parenthesis, colon or dash is such a yes and names a round; else "words"."""
    if not text.rstrip().endswith("?") and _is_yes(_tokens(text)):  # a question is never a yes
        return "round"
    head = _tokens(re.split(r"[(:—–.]| - ", text)[0])
    return "round" if suggest is not None and text == suggest and _is_yes(head) and _names_round(head) else "words"


DISMISSED = "The person dismissed this without answering"
# Half a character pair: JSON.stringify writes it escaped, and it can't be saved as it is.
LONE = re.compile("[%s-%s]" % (chr(0xD800), chr(0xDFFF)))


# ---- core/asks.js, in Python ----------------------------------------------------------------------------

def _numbers(v):
    """As JSON.stringify writes a number: 1.0 is 1."""
    if isinstance(v, float) and v.is_integer() and abs(v) < 1e21:
        return int(v)
    if isinstance(v, dict):
        return {k: _numbers(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_numbers(x) for x in v]
    return v


def _js(v):
    """JSON.stringify(v): no spaces, words as they are, a lone surrogate escaped."""
    text = json.dumps(_numbers(v), ensure_ascii=False, separators=(",", ":"))
    return LONE.sub(lambda m: chr(92) + "u%04x" % ord(m.group(0)), text)


def _out(decision):
    return _js({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": decision}})


def allow():
    return _out({"behavior": "allow"})


def deny(message=DENIED):
    return _out({"behavior": "deny", "message": message})


def answers(req, picks, annotations=None):
    value = {**(req.get("tool_input") or {}), "answers": picks}
    if annotations:
        value["annotations"] = annotations
    return _out({"behavior": "allow", "updatedInput": value})


def chat_about():
    return deny(TALK)


def dismiss(kind):
    if kind == "questions":
        return deny(f"{DISMISSED}. Don't ask these questions again now: carry on with your best judgment, and say what you assumed.")
    if kind == "plan":
        return deny(f"{DISMISSED}: the plan isn't approved. Stay in plan mode and wait for the person's message.")
    return deny(f"{DISMISSED}: don't do it. Carry on without it, or another way.")


def card_kind(req):
    return {"AskUserQuestion": "questions", "ExitPlanMode": "plan"}.get(req.get("tool_name"), "permission")


def questions(req):
    """words(req).questions: [{text, multi, options: [{label, name, preview?}]}]."""
    value = req.get("tool_input") if isinstance(req.get("tool_input"), dict) else {}
    out = []
    for q in value.get("questions") if isinstance(value.get("questions"), list) else []:
        if not isinstance(q, dict) or not q.get("question"):
            continue
        opts = []
        for o in q["options"] if isinstance(q.get("options"), list) else []:
            label = o if isinstance(o, str) else str((o or {}).get("label") or "")
            if not label:
                continue
            item = {"label": label, "name": re.sub(r"\s*\(recommended\)\s*$", "", label, flags=re.I)}
            preview = o.get("preview") if isinstance(o, dict) else None
            if isinstance(preview, str) and preview:
                item["preview"] = preview if len(preview) <= 8000 else preview[:7999] + "…"
            opts.append(item)
        out.append({"text": str(q["question"]), "multi": q.get("multiSelect") is True, "options": opts})
    return out


def annotations_of(qs, picks):
    out = {}
    for q in qs:
        o = None if q["multi"] else next((x for x in q["options"] if x["name"] == picks.get(q["text"])), None)
        if o and o.get("preview"):
            out[q["text"]] = {"preview": o["preview"]}
    return out


def request_detail(req):
    """What a permission or plan asks, as the card shows it (words().detail), and whether it was cut."""
    tool = str(req.get("tool_name") or "")
    v = req.get("tool_input") if isinstance(req.get("tool_input"), dict) else {}
    change = lambda old, new: ["- " + x for x in str(old or "").split("\n")] + ["+ " + x for x in str(new or "").split("\n")]
    keys = {"ExitPlanMode": ["plan"], "Bash": ["description", "command"], "Write": ["file_path", "content"],
            "NotebookEdit": ["notebook_path", "new_source"], "Read": ["file_path"], "Glob": ["path"], "Grep": ["path"],
            "WebFetch": ["url", "prompt"], "WebSearch": []}
    if tool == "Edit":
        parts = [v.get("file_path"), *change(v.get("old_string"), v.get("new_string"))]
    elif tool == "MultiEdit":
        edits = v.get("edits") if isinstance(v.get("edits"), list) else []
        parts = [v.get("file_path"), *[x for e in edits for x in change((e or {}).get("old_string"), (e or {}).get("new_string"))]]
    elif tool in keys:
        parts = [v.get(k) for k in keys[tool]]
    else:
        mcp = re.match(r"^mcp__(.+?)__(.+)$", tool)
        parts = [mcp.group(2)] if mcp else []
        if v:
            parts.append(json.dumps(v, ensure_ascii=False, indent=1))
    lines = [x for p in parts if p is not None and p != "" for x in str(p).split("\n")]
    cut = len(lines) > SHOWN or any(len(x) > LINE for x in lines)
    return "\n".join(x if len(x) <= LINE else x[:LINE - 1] + "…" for x in lines[:SHOWN]), cut


def how_answered(kind, out):
    """howAnswered(): the card's quiet line."""
    d = json.loads(out)["hookSpecificOutput"]["decision"]
    plan = kind == "plan"
    if d["behavior"] == "deny" and str(d.get("message") or "").startswith(DISMISSED):
        return f"Dismissed {WHERE}"
    if d["behavior"] == "allow":
        return f"{'Approved' if plan else 'Answered' if 'updatedInput' in d else 'Allowed'} {WHERE}"
    if kind == "questions":
        return f"Left to talk over {WHERE}"
    return f"{'Sent back to planning' if plan else 'Denied'} {WHERE}"


# ---- the cards, here or on the terminal's machine -------------------------------------------------------

# As the window's REMOTE_LIST and REMOTE_ANSWER (mods/chat/main.js).
THERE = 'd="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/data/chat-asks"'
REMOTE_LIST = THERE + r'''; t=$1; shift
for f in "$d/req/$t".*.json; do [ -f "$f" ] || continue; n=${f##*/}; n=${n%.json}; [ -f "$d/ans/$n.json" ] && continue
  kill -0 "${n##*.}" 2>/dev/null || continue; printf 'req\t%s\t' "$n"; tr '\n\t' '  ' < "$f"; echo; done
for n in "$@"; do [ -f "$d/end/$n" ] && printf 'end\t%s\t%s\n' "$n" "$(head -n 1 "$d/end/$n")"; done; exit 0'''
REMOTE_ANSWER = THERE + r'''; mkdir -p "$d/ans" "$d/end"; [ -f "$d/req/$1.json" ] || exit 3
[ -f "$d/ans/$1.json" ] && exit 3
[ -z "$2" ] || printf '%s\n' "$2" > "$d/end/$1"
printf '%s' "$3" > "$d/ans/$1.json.tmp" && mv "$d/ans/$1.json.tmp" "$d/ans/$1.json"'''


def on_machine(machine, script, *args):
    return run(["hc", "exec", "--on", machine, "--timeout", "20", "--", "sh", "-c", script, "x", *args])


class Unread(Fail):
    """Another machine's cards couldn't be read: never taken as "no card"."""

    def __init__(self, machine, why):
        super().__init__(f"Can't read the cards on {machine} ({why}): nothing was sent. Try again once it's reachable.")
        self.machine = machine


def asks_of(address):
    """Every ask held for this terminal, oldest first: [(id, request, ms)]. "vm/t3": read on vm (Unread when it can't be)."""
    if "/" not in address:
        return held_ask_entries(address)
    machine, terminal = address.rsplit("/", 1)
    r = on_machine(machine, REMOTE_LIST, terminal)
    if r.returncode != 0:
        why = "its link is down" if link.lost(r) else (r.stderr or r.stdout).strip()[:200] or f"exit {r.returncode}"
        raise Unread(machine, why)
    out = []
    for line in r.stdout.split("\n"):
        part = line.split("\t", 2)
        if len(part) < 3 or part[0] != "req":
            continue
        try:
            out.append((part[1], json.loads(part[2]), int(part[1].split(".")[-2]) * 1000))
        except (ValueError, IndexError):
            pass
    return sorted(out, key=lambda x: x[2])


def ended(address, ask_id):
    """How an ask that is gone went (its end/<id> line), or None."""
    if "/" in address:
        machine, terminal = address.rsplit("/", 1)
        r = on_machine(machine, REMOTE_LIST, terminal, ask_id)
        rows = [x.split("\t", 2) for x in r.stdout.split("\n")]
        return next((x[2] for x in rows if len(x) == 3 and x[:2] == ["end", ask_id]), None)
    if "/" in ask_id or ask_id.startswith("."):
        return None
    try:
        with open(os.path.join(asks_dir(), "end", ask_id), encoding="utf-8") as f:
            return f.read().strip() or None
    except (OSError, ValueError):
        return None


def deliver(address, ask_id, out, how):
    """answerAsk(): how it went (end/<id>), then the answer in place at once; never over an answer already there."""
    gone = Fail(f"That card was answered already, or its agent stopped waiting on it ({ask_id}). Nothing was sent.")
    if "/" in address:
        machine = address.rsplit("/", 1)[0]
        r = on_machine(machine, REMOTE_ANSWER, ask_id, how, out)
        if r.returncode == 3:
            raise gone
        if link.lost(r):
            raise Fail(f"Can't reach {machine}: its link is down. Look at the task before answering again.")
        if r.returncode != 0:
            raise Fail(f"The answer didn't reach {machine}: {(r.stderr or r.stdout).strip() or 'no reason given'}")
        return
    d = asks_dir()
    req, ans = os.path.join(d, "req", f"{ask_id}.json"), os.path.join(d, "ans", f"{ask_id}.json")
    if not os.path.exists(req) or os.path.exists(ans):
        raise gone
    for sub in ("ans", "end"):
        os.makedirs(os.path.join(d, sub), exist_ok=True)
    with open(os.path.join(d, "end", ask_id), "w", encoding="utf-8") as f:
        f.write(f"{how}\n")
    tmp = f"{ans}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(out)
    try:
        os.link(tmp, ans)  # fails when another answer got there first
    except FileExistsError:
        raise gone from None
    finally:
        os.unlink(tmp)


# ---- the commands ----------------------------------------------------------------------------------------

def _task(args):
    """(ref, its view, its live workers) without writing anything."""
    from .commands import workers
    from .output import view
    from .agents import detail, live_agents
    with open_store(args, write="try") as s:
        t = s.find(args.id)
        live = [detail(k) for k in live_agents(s.key(t))] if t["state"] in ("running", "ready") else []
        return s.ref(t), view(s, t, live), workers(s, t) if live else []


def describe(w):
    """One open wait in lines: what it asks, its options, and the flags that answer it."""
    head = w["kind"] + (f" (ask {w['ask_id']})" if w.get("ask_id") else "")
    if w.get("questions"):
        out = [f"{head}:"]
        for q in w["questions"]:
            out.append(f"  {q['question']}" + (f" [{q['header']}]" if q.get("header") else "") + (" (pick any)" if q.get("multi") else ""))
            out.append("    options: " + (" | ".join(f'"{o}"' for o in q["options"]) or "none, answer in words"))
        many = len(w["questions"]) > 1
        out.append("  answer: " + ("--option \"<label>\" for each question in turn, or --answers '[\"…\", \"…\"]'" if many else
                                   "--option \"<label>\", --other \"<text>\"") + ", --dismiss, --chat-about")
        return out
    if w.get("ask_id"):
        out = [f"{head}: {w.get('request') or w.get('why')}"]
        rows = (w.get("detail") or "").split("\n") if w.get("detail") else []
        out += [f"  | {x}" for x in rows[:40]]
        if len(rows) > 40 or w.get("cut"):
            out.append("  | … more (show --json, or the card)")
        out.append("  too long to allow from here: --deny [\"why\"], --dismiss" if w.get("cut") else
                   f"  answer: --ask {w.get('ask_id')} --allow (this card only), --deny [\"why\"], --dismiss")
        return out
    if w.get("unread"):
        return [f"{head}: {w.get('why')} (the cards on {w['unread']} couldn't be read)"]
    if w.get("card") is False:
        return [f"{head}: {w.get('why')} (no card holds it: it waits only in the agent's terminal)"]
    if w["kind"] == "board":
        return [f"{head}: {w.get('why')} (the person's: herdr-task plan --confirm or --keep, and --note for a send-back)"]
    if w["kind"] in ("reply", "question", "review"):
        rounds = w.get("rounds")
        out = [f"{head}: {w.get('why')} (answer: herdr-task reply{', or review-more' if w['kind'] == 'review' else ''})"]
        if rounds:
            out.append(f"  used {rounds['used']} of {rounds['of']} review rounds; last round: {w.get('findings') or 'no findings given'}")
        if w.get("text"):
            to = f" ({w['source']})" if w.get("source") else ""
            out += [f"  | {x}" for x in w["text"].split("\n")[:20]] + ([f"  ^ sent{to}"] if to else [])
        if w.get("suggest"):
            out.append(f"  suggested answer: {w['suggest']}")
        return out
    return [f"{head}: {w.get('why')}"]


def _pick(q, said):
    """The option `said` names (its label, "(Recommended)" or not, in any case), else None."""
    for o in q["options"]:
        if said in (o["name"], o["label"]):
            return o["name"]
    hits = [o["name"] for o in q["options"] if said.strip().casefold() in (o["name"].casefold(), o["label"].casefold())]
    return hits[0] if len(hits) == 1 else None


def _options(q):
    return " | ".join(f'"{o["name"]}"' for o in q["options"]) or "none"


def picks_of(args, qs):
    """A question card's {question: answer} from --option, --other or --answers."""
    if not qs:
        raise Fail("That card holds no question to read: answer it in the terminal.")
    if args.other is not None:
        if len(qs) > 1:
            raise Fail(f"The card asks {len(qs)} questions: give each its answer with --answers '[\"…\", \"…\"]'.")
        if not args.other.strip():
            raise Fail("--other needs words.")
        return {qs[0]["text"]: args.other.strip()}
    if args.option:
        if len(qs) == 1:
            if len(args.option) > 1 and not qs[0]["multi"]:
                raise Fail("That question takes one answer.")
            wanted = [(qs[0], args.option)]
        else:
            if len(args.option) != len(qs) or any(q["multi"] for q in qs):
                raise Fail(f"The card asks {len(qs)} questions: one --option each, in order, or --answers (a question that takes "
                           "several needs --answers).")
            wanted = [(q, [o]) for q, o in zip(qs, args.option)]
        out = {}
        for q, said in wanted:
            got = set()
            for x in said:
                name = _pick(q, x)
                if name is None:
                    raise Fail(f"{x!r} is not one of the card's options for {q['text']!r}: {_options(q)}. Own words go with --other.")
                got.add((next(i for i, o in enumerate(q["options"]) if o["name"] == name), name))
            out[q["text"]] = ", ".join(n for _, n in sorted(got))
        return out
    try:
        given = json.loads(args.answers)
    except ValueError as e:
        raise Fail(f"--answers isn't JSON: {e}") from None
    if isinstance(given, dict):
        unknown = [k for k in given if k not in [q["text"] for q in qs]]
        if unknown:
            raise Fail(f"The card has no question {unknown[0]!r}.")
        given = [given.get(q["text"]) for q in qs]
    if not isinstance(given, list) or len(given) != len(qs):
        raise Fail(f"--answers needs one answer for each of the card's {len(qs)} questions, in order (or by question text).")
    out = {}
    for q, a in zip(qs, given):
        many = a if isinstance(a, list) else [a]
        if not many or not all(isinstance(x, str) and x.strip() for x in many) or (len(many) > 1 and not q["multi"]):
            raise Fail(f"Every question needs an answer in words (one, unless it takes several): {q['text']!r}.")
        out[q["text"]] = ", ".join(_pick(q, x) or x.strip() for x in many)
    return out


def shown(qs, picks):
    """What was answered, for the one line: words that are none of the card's options say so."""
    return "; ".join(a if all(_pick(q, x) for x in (a.split(", ") if q["multi"] else [a])) else f"{a} (own words)"
                     for q, a in ((q, picks[q["text"]]) for q in qs))


def built(args, req):
    """The answer the flags give to this request: (its JSON, what was said, in words)."""
    kind = card_kind(req)
    if args.dismiss:
        return dismiss(kind), ""
    if args.chat_about:
        if kind != "questions":
            raise Fail("--chat-about is for a question card: for a permission or plan, --deny \"why\".")
        return chat_about(), ""
    if args.allow:
        if kind == "questions":
            raise Fail("That card is a question, not a permission: --option, --other or --answers.")
        if request_detail(req)[1]:
            raise Fail("The request is too long to show in full: it is allowed only where it shows whole, the terminal.")
        return allow(), ""
    if args.deny is not None:
        if kind == "questions":
            raise Fail("That card is a question: --dismiss, --chat-about, or an answer.")
        why = args.deny.strip()
        return deny(why or (PLAN_NO if kind == "plan" else DENIED)), why
    if kind != "questions":
        raise Fail(f"That card asks for a {kind}, not an answer: --allow or --deny.")
    qs = questions(req)
    picks = picks_of(args, qs)
    return answers(req, picks, annotations_of(qs, picks)), shown(qs, picks)


def refuse_workers():
    if caller_labels().get("herdr.task"):
        raise Fail("A task's agent never answers a card: the person does, or their Assistant on their word.")


def cmd_answer(args):
    from .output import say
    refuse_workers()
    ref, v, _ = _task(args)
    unread = next((w["unread"] for w in v["waits"] if w.get("unread")), None)
    if unread:
        raise Unread(unread, "no answer")
    cards = [w for w in v["waits"] if w.get("ask_id")]
    if args.ask:
        chosen = next((w for w in cards if w["ask_id"] == args.ask), None)
        if not chosen:
            terminal = args.ask.split(".")[0]
            there = next((k["address"] for k in v.get("live") or [] if str(k.get("address", "")).split("/")[-1] == terminal), terminal)
            how = ended(there, args.ask)
            raise Fail(f"{ref} has no open card {args.ask}: " + (how or "it was answered, or its agent stopped waiting on it") + ".")
    elif len(cards) > 1:
        raise Fail(f"{ref} has {len(cards)} open cards; pick one with --ask <id>:\n" + "\n".join(x for w in cards for x in describe(w)))
    elif cards:
        chosen = cards[0]
    else:
        only = next((w for w in v["waits"] if w.get("card") is False), None)
        if only:
            raise Fail(f"{ref}'s {only['kind']} waits only in its agent's terminal: no card holds it. Answer it there.")
        raise Fail(f"{ref} waits on no card (it is {v['status']}): nothing to answer.")
    if args.allow and not args.ask and chosen["kind"] != "question":
        # A card the person never heard of may have taken the place of the one they allowed.
        raise Fail(f"--allow names its card: --ask <id>, the one you told the person about. If its id changed, tell them what it asks "
                   f"now. Open on {ref}:\n" + "\n".join(describe(chosen)))
    held = next((a for a in asks_of(chosen["address"]) if a[0] == chosen["ask_id"]), None)
    if not held:
        raise Fail(f"{ref}'s card is gone: " + (ended(chosen["address"], chosen["ask_id"]) or "answered, or its agent stopped waiting") + ".")
    req = held[1]
    out, said = built(args, req)
    how = how_answered(card_kind(req), out)
    deliver(chosen["address"], chosen["ask_id"], out, how)
    qs = questions(req)
    about = qs[0]["text"] if qs else chosen.get("request") or chosen.get("why")
    words = f' "{said}"' if said else ""
    say(args, {"ref": ref, "ask_id": chosen["ask_id"], "how": how, "said": said},
        f"{ref}: {how.replace(' ' + WHERE, '')}{words} ({fit(about)})")


RELAYED_KEPT = 5


def assistant_of(task):
    """Whether the caller is this task's space's Assistant, whose reply carries the person's word (SF-90): its
    terminal's labels say so. None to read (another machine's Assistant, a shell outside Herdr): not."""
    labels = caller_labels()
    space = labels.get("herdr.coordinator.space")
    return bool(labels.get("herdr.role") == "coordinator" and not labels.get("herdr.task")
                and space and task.get("space") and bare(space) == bare(task["space"]))


def relay(args, text):
    """The words as they go to the worker: marked as the person's, and kept on the task for it to check
    (herdr-task show), when the space's Assistant says they are (--persons-words); else as they are. It answers
    workers itself too (Autopilot), so its reply alone says nothing about whose words they are."""
    if not getattr(args, "persons_words", False):  # the planner's send-back calls cmd_reply with its own args
        return text
    with open_store(args, write="try") as s:
        if not assistant_of(s.find(args.id)):
            return text
    with open_store(args) as s:
        t = s.find(args.id)
        kept = {"id": secrets.token_hex(6), "at": now(), "text": text, "by": os.environ.get("HC_TERMINAL_ID")}
        t["relayed"] = [*(t.get("relayed") or []), kept][-RELAYED_KEPT:]
        s.dirty = True
        return f'<herdr-answer task="{s.ref(t)}" from="person" via="assistant" id="{kept["id"]}">\n{text}\n</herdr-answer>'


def cmd_reply(args):
    from .news import held_words, send_or_hold
    from .output import say
    text = args.text.strip()
    if not text:
        raise Fail("Nothing to send.")
    ref, v, live = _task(args)
    if not live:
        raise Fail(f"No agent is working on {ref} (it is {v['status']}): nothing was sent.")
    address = live[-1]["address"]
    # A review card's answer (SF-75): a yes adds the round itself, as review-more does (and tells the worker); anything
    # else goes as typed, with the rule that ready needs a reviewed final commit.
    asked = [w for w in v["waits"] if w["kind"] == "review" and w.get("want") == "review-more"]
    if asked:  # a plain question put while out of rounds, or plain instructions relayed, are not a round's card
        if round_answer(text, asked[0].get("suggest")) == "round":
            from .commands import cmd_review_more
            return cmd_review_more(args)
        without = WITHOUT_ROUND
    else:
        without = ""
    # Typed into a dialog or a card's prompt, the words would answer it. The folder-trust dialog has no status, no card
    # and its wait no address: the worker's own screen is read for it.
    held = asks_of(address)  # first: another machine that can't be read says so
    # "card" is only on a hook's waits: a question put with herdr-task ask (SF-61) has words, no card, and takes a reply
    dialog = any(w["kind"] in ("question", "permission", "plan", "trust") and "card" in w and w.get("address") in (None, address)
                 for w in v["waits"])
    if held or dialog or status_word(live[-1]) == "blocked" or trust_asked([live[-1]]):
        raise Fail(f"{ref}'s agent waits on a card or a dialog: answer that (herdr-task answer {ref}), then reply. Nothing was sent.")
    got = send_or_hold(address, relay(args, text) + without)
    if not got:
        raise Fail(f"Couldn't send it to {ref}'s agent ({address}).")
    try:
        with open_store(args, wait=LONG_WAIT) as s:  # it went: a failure here would have it sent again (SF-138)
            if clear(s.find(args.id)):  # answered: the card goes now, not at the scheduler's next look
                s.dirty = True
    except Busy:
        pass
    say(args, {"ref": ref, "to": address, "held": got == "held"},
        f"{ref}: " + (f"held for its agent ({address}); " + (f"{held_words(address)}." if "/" in address else
                                                                       "it goes once its turn ends or the person's unsent words are sent.")
                      if got == "held" else f"sent to its agent ({address})."))
