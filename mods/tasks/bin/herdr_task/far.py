"""A line for an agent on another machine (vm/t3) is handed, with an id, to that machine's own herdr-task: it types the line
and remembers the id (SF-143). Whether it was typed is known where it is typed, and nowhere else: from here nobody reads that
agent's log or screen, and every line for another machine goes this one way (sent.send() brings it here).

The sender writes the line down first (a note in sent.UNSURE, state "out"), then hands it over: hand(). No answer, a limit
reached or a link that broke: the note stays, and hand_on() hands it over again in a later round, same id. It is said once that
machine says "typed". The lines for one agent go in their order: the next waits for the one before it.

The receiver, take(), keeps one file per id (TAKEN/<id>), which is its lock and its journal: "typing" is on disk before hc is
asked, "typed" after. An id it knows as typed is never typed again. One that was left at "typing" (this process was killed, the core
froze) is settled first, by what this machine's own core, log and screen say (sent.py's rules). It answers:

- typed: it is in that agent's terminal.
- waiting: it can't be typed now, and why. "open": an earlier try may still turn out to have typed it.
- gone: that agent has ended ("open": an earlier try may have typed it before).

Two instants are left. The receiver killed between "typing" and hc's answer, and neither the agent's log nor its screen can say:
it counts as typed (never twice), and the sender is told that it may not have arrived. A core there that froze with the line and was
restarted, and again nothing that can say: it is typed again, as here.

A herdr-task there that is too old to know _take gets this one's copy, as `herdr-task --on` gives it. Where no copy may go (a
machine with its own install, copies on hold, more than one hop) the line waits until that machine is updated."""

import fcntl
import json
import os
import re
import secrets
import shlex
import socket
import time

from . import sent
from .base import core_answers, Fail, hc_froze, hc_json, hung, NotAsked, NotTaken, now, run, STORE, terminal, TimedOut
from .link import lost

KEEP_MS = 6 * 3600000       # a line not confirmed for this long is given up, and its sender told (as a held line here)
REMEMBER_MS = 7 * 86400000  # an id is known this long after it was last handed over: far longer than any sender tries
LIMIT = 40                  # seconds one handing over may take there
AGAIN_MS = 60000            # a machine that took all of LIMIT, or is too old, is asked again after this, later up to
AGAIN_MOST = 5 * 60000      # this: each such try keeps a round waiting for LIMIT
GRACE_MS = 30000            # what a killed receiver had asked hc for may still be typed for this long
KEEP_LOST_MS = 7 * 86400000  # a line that was given up is listed this long (herdr-task undelivered)
ALERT_AGAIN_MS = 86400000   # and the person reminded of it this often, until the list was looked at
ALERT_TITLE = "Not delivered"
TAKEN = os.path.join(STORE, ".taken")
ID = re.compile(r"[0-9a-f]{24}")


def machine_of(address):
    """vm for vm/t3, laptop>vm-x for laptop>vm-x/t3 (machine by machine), None for an agent here."""
    return address.rsplit("/", 1)[0] if "/" in address else None


# ---- the sender --------------------------------------------------------------------------------------------------------

def hand(address, text, how="send", what=None, hows=None, later=False, told=None):
    """Hands a line to the agent's machine. "sent": typed there. "held": it is written down here and goes in a later round
    (why(): what it waits for). None: that agent has ended. how: "send" (this terminal's message) or "news" (nobody's).
    what: as sent.send()'s. hows: how each machine on the way is reached (machines.tell). later: only written down now.
    told: tell.py's record of the message, which that machine keeps too."""
    text = sent.left_to_say(address, text, what)
    if not text:  # a killed process had written just this down
        if not later:
            _go(address)
        return "held" if _out(address) else "sent"
    note = {"to": address, "text": text, "how": "send" if how == "send" else "news", "at": now(), "labels": {}, "by": sent.ME,
            "pid": os.getpid(), "id": secrets.token_hex(12), "from": os.environ.get("HC_TERMINAL_ID") or None,
            **({"what": what} if what else {}), **({"told": told} if told else {}), **({"hows": hows} if hows and set(hows) != {"herdr-core"} else {})}
    if not sent.write_down(note, "out"):
        raise Fail("nothing can be written down here, so it wasn't sent")
    if later:
        return "held"
    rests = _resting().get(machine_of(address))
    if rests:
        _change(note, {"why": rests})
        return "held"
    got = _go(address, mine=note["id"])
    if note["id"] in got:
        return {"typed": "sent", "gone": None}.get(got[note["id"]], "held")
    # behind an older line that waits, or another process handed it over meanwhile
    return "held" if any(x["id"] == note["id"] for x in _out(address)) else "sent"


def _out(address=None):
    return [x for x in sent.open_sends() if x["state"] == "out" and address in (None, x["to"])]


def waiting_from_here():
    """Whether this process wrote down a line that isn't confirmed yet."""
    return any(x["by"] == sent.ME for x in _out())


def _resting():
    """{machine: why} of those that didn't answer in LIMIT a moment ago: not asked again yet, by any process."""
    return {machine_of(x["to"]): x["why"] for x in _out() if x.get("again", 0) > now()}


def why(address):
    """What the newest line for this agent waits for, in words, or None."""
    left = _out(address)
    return next((x["why"] for x in left if x.get("why")), "it goes after the ones before it") if left else None


def take_back(address, text):
    """Takes back a line that isn't confirmed: it is not handed over again. True when that agent never hears it for certain;
    False too for one that may be typed there already."""
    with sent.notes() as items:
        gone = [x for x in items if x["state"] == "out" and x["to"] == address and x["text"] == text]
        items[:] = [x for x in items if x not in gone]
    return bool(gone) and not any(x.get("maybe") for x in gone)


def adopt(address, items):
    """Lines an older version held for an agent there (news.HELD): their ids come from what they are, so that a round killed
    half-way takes the same ones again."""
    import hashlib
    for x in items:
        sent.write_down({"to": address, "text": x["text"], "how": x.get("how", "send"), "at": x.get("at") or now(), "labels": {},
                         "by": sent.ME, "pid": os.getpid(), "saved": True,
                         "id": hashlib.sha256(json.dumps([address, x["text"], x.get("how"), x.get("at")]).encode()).hexdigest()[:24]}, "out")


def hand_on(report):
    """One round: every line not confirmed yet is handed over again."""
    quiet = set()
    for to in dict.fromkeys(x["to"] for x in _out()):
        if machine_of(to) in quiet or machine_of(to) in _resting():
            continue
        got = list(_go(to).values())
        if None in got:
            quiet.add(machine_of(to))
        if "typed" in got:
            report.setdefault("held", []).append({"to": to, "messages": got.count("typed")})
    tell_lost(report)


def _go(address, mine=None):
    """Hands over what is out for this agent, the oldest first, until one isn't taken: {id: "typed", "gone", "waiting", or None
    for no answer}. mine: the line whose sender hears of its end from hand()."""
    got = {}
    while True:
        x = next((x for x in _out(address) if x["id"] not in got), None)
        if not x:
            return got
        a = _hand_over(x)
        got[x["id"]] = a["is"]
        if a["is"] == "typed":
            if a.get("doubt"):
                sent.write_down({**x, "id": x["id"] + "?", "lost_at": now(),
                                 "lost": "may not have arrived: herdr-task there was stopped while it typed it"}, "lost")
            _typed(x)
        elif a["is"] == "gone":
            if x["id"] == mine:
                _change(x, None)
            else:
                _give_up(x, ("may not have arrived" if a.get("open") else "was not delivered") + ": that agent has ended")
        else:
            _change(x, dict(why=a["why"], again=now() + min(AGAIN_MOST, max(AGAIN_MS, (now() - x["at"]) // 4)) if a.get("slow") else None,
                            **({"maybe": None} if a["is"] == "waiting" and not a.get("open") or a.get("untyped") and not x.get("maybe") else {})))
            if now() - x["at"] < KEEP_MS:
                return got
            got[x["id"]] = "gone"  # that was its last try
            x = next((y for y in _out(address) if y["id"] == x["id"]), x)
            _give_up(x, f"{'may not have arrived' if x.get('maybe') else 'was not delivered'}: {a['why']}, for {KEEP_MS // 3600000} hours")
            if a["is"] is None:
                return got  # nor does that machine take the next one now


def _change(x, more):
    """Writes these on the note as it is now (None: takes them off); more None: the note goes."""
    with sent.notes() as items:
        for y in [y for y in items if y["id"] == x["id"]]:
            if more is None:
                items.remove(y)
                continue
            y.update({k: v for k, v in more.items() if v is not None})
            for k in [k for k, v in more.items() if v is None]:
                y.pop(k, None)


def _typed(x):
    """Confirmed. Until its sender has saved that it said it, the note stays for a next one that is about to say it again."""
    with sent.notes() as items:
        for y in [y for y in items if y["id"] == x["id"]]:
            if y.get("saved"):
                items.remove(y)
            else:
                y.update(state="went", at=now())


def _give_up(x, words):
    """It isn't handed over again. The note stays for KEEP_LOST_MS, whoever hears of it (tell_lost(), cmd_undelivered())."""
    with sent.notes() as items:
        for y in [y for y in items if y["id"] == x["id"]]:
            y.update(state="lost", lost=words, lost_at=now())


def _lost():
    """The lines that were given up, or may be missing. Dropped by age alone, counted from then: never one still handed over."""
    old = lambda x: x["state"] == "lost" and now() - x["lost_at"] > KEEP_LOST_MS
    if any(map(old, sent.open_sends())):
        with sent.notes() as items:
            items[:] = [x for x in items if not old(x)]
    return [x for x in sent.open_sends() if x["state"] == "lost" and not old(x)]


def tell_lost(report):
    """Says that lines were given up, or may be missing: to the agent that sent one, or to the person when that was a pass, a
    window, or an agent that has ended since. Telling drops nothing: `herdr-task undelivered` lists them all for KEEP_LOST_MS. So
    the person's alert is only a count, and comes again once a day until somebody has looked at that list."""
    from .agents import status_word
    from .news import news_send
    from .overload import alert_person
    esc = lambda s: " ".join(str(s).split()).replace("<", "‹").replace(">", "›")
    lost = [x for x in _lost() if not x.get("told")]
    persons = []
    for x in lost:
        if x.get("alerted"):
            persons.append(x)
            continue
        try:
            k = hc_json("get", x["from"]) if x.get("from") else None
            labels = (k or {}).get("labels") or {}
            if not (k and k.get("state") == "live" and (labels.get("herdr.role") == "coordinator" or labels.get("herdr.task"))):
                persons.append(x)
            elif status_word(k) != "blocked" and news_send(
                    x["from"], f'<herdr-news event="undelivered">Your message to {esc(x["to"])} {esc(x["lost"])}. It began: '
                               f'{esc(re.sub(r"<[^>]*>", " ", x["text"]))[:160]} (all of it: herdr-task undelivered)</herdr-news>'):
                _change(x, {"told": True})
                report.setdefault("undelivered", []).append({"to": x["to"], "why": x["lost"]})
        except TimedOut:
            continue
    if all(now() - x.get("alerted", 0) < ALERT_AGAIN_MS for x in persons):
        return
    n = len(_lost())
    try:
        if not alert_person(ALERT_TITLE, f"{n} message{'s' if n > 1 else ''} may not have reached "
                                         f"{'other machines' if n > 1 else 'another machine'}: herdr-task undelivered", "undelivered"):
            return
    except TimedOut:
        return
    for x in persons:
        if not x.get("alerted"):
            report.setdefault("undelivered", []).append({"to": x["to"], "why": x["lost"]})
        _change(x, {"alerted": now()})


def cmd_undelivered(args):
    """herdr-task undelivered: every line that was given up, or may be missing, whoever was told of it."""
    from .output import say
    from .overload import clear_alert
    lost = sorted(_lost(), key=lambda x: x["at"], reverse=True)
    if any(x.get("alerted") and not x.get("told") for x in lost):
        try:
            for x in lost:
                if x.get("alerted"):
                    _change(x, {"told": True})
            clear_alert(ALERT_TITLE)
        except (OSError, TimedOut):
            pass  # a sandbox, or a core that hangs: the alert comes again
    rows = [{"to": x["to"], "at": x["at"], "why": x["lost"], "text": x["text"], **({"from": x["from"]} if x.get("from") else {})} for x in lost]
    days = KEEP_LOST_MS // 86400000
    if not rows:
        return say(args, {"undelivered": []}, f"Nothing undelivered to another machine in the last {days} days.")
    plain = lambda s: "".join(c for c in s if c.isprintable() or c in "\n\t")  # nothing that a terminal acts on
    out = [f"{len(rows)} message{'s' if len(rows) > 1 else ''} not delivered to another machine, or maybe not (kept {days} days):"]
    for r in rows:
        out.append(f"\nTo {r['to']}{', from ' + r['from'] if r.get('from') else ''}, {time.strftime('%Y-%m-%d %H:%M', time.localtime(r['at'] / 1000))}: "
                   f"{r['why']}\n" + "\n".join("  " + line for line in r["text"].split("\n")))
    say(args, {"undelivered": rows}, plain("\n".join(out)))


def hops(names, hows, inner, timeout=None):
    """argv that runs inner on the last machine of the route, through each hop as it allows."""
    argv = inner
    for n, (to, how) in reversed(list(enumerate(zip(names, hows)))):
        limit = ["--timeout", str(timeout)] if timeout and not n else []
        argv = ["hc", "exec", "--on", to, *limit, "--", *argv] if how == "herdr-core" else \
            ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", to, shlex.join(argv)]
    return argv


def _hand_over(x):
    """One line handed over once: that machine's answer, or {"is": None} when none came."""
    there, address = machine_of(x["to"]), x["to"].rsplit("/", 1)[1]
    here = {"is": None, "why": "herdr-core here doesn't answer"}
    if hung():
        return here
    silent = lambda words: {"is": None, "why": words, "slow": True}

    ask = {"v": 1, "id": x["id"], "to": address, "text": x["text"], "how": x["how"], **({"told": x["told"]} if x.get("told") else {})}
    if x["how"] == "send" and x.get("from"):
        try:
            ask["from"] = {"core": _core(), "terminal": x["from"]}
        except TimedOut:
            return here
    if not x.get("maybe"):
        _change(x, {"maybe": True})  # from here on it may be typed there
    names = there.split(">")
    argv = hops(names, x.get("hows") or ["herdr-core"] * len(names),
                ["sh", "-c", 'exec "${0:-$HOME/.local/bin/herdr-task}" _take "$1"', os.environ.get("HERDR_TASK_REMOTE_BIN", ""), json.dumps(ask)], LIMIT)
    for updated in (False, True):
        since = time.monotonic()
        try:
            r = run(argv, timeout=LIMIT + 5)
        except (TimedOut, OSError):
            if core_answers():
                return silent(f"{there} didn't answer in {LIMIT} s")
            hc_froze()
            return here
        a = _answer(r, x["id"])
        if a:
            return a
        if time.monotonic() - since > LIMIT - 1:  # hc's own limit ended it
            return silent(f"{there} didn't answer in {LIMIT} s")
        old = r.returncode == 127 or (r.returncode == 2 and "invalid choice" in r.stderr)
        if not old or updated or not _update(there, x):
            break
    if lost(r):
        return {"is": None, "why": f"{there} can't be reached now"}
    if old:
        return {**silent(f"Skepr on {there} is too old to take messages: update it there"), "untyped": True}
    words = (r.stderr or r.stdout).strip().split("\n")[-1][:200]
    return {"is": None, "why": f"herdr-task on {there} didn't take it" + (f": {words}" if words else "")}


def _answer(r, id):
    for line in reversed(r.stdout.strip().split("\n")):
        try:
            a = json.loads(line)
        except ValueError:
            continue
        if isinstance(a, dict) and a.get("id") == id and a.get("is") in ("typed", "waiting", "gone"):
            return {"why": "it can't take it now", **a}
    return None


def _update(there, x):
    """A herdr-task there from before _take gets this one's copy, as --on would give it. Whether it did."""
    if ">" in there or x.get("hows") or os.environ.get("HERDR_TASK_REMOTE_BIN"):
        return False
    from .cli import install_on
    try:
        return install_on(there)
    except (Fail, TimedOut, OSError):
        return False


def _core():
    """This machine's name for another one: its core's id, as hc itself names a sender."""
    return ((hc_json("server", "status") or {}).get("core") or {}).get("id") or socket.gethostname()


# ---- the receiver ------------------------------------------------------------------------------------------------------

def _waiting(words, open=False):
    return {"is": "waiting", "why": words, **({"open": True} if open else {})}


def cmd_take(text):
    """herdr-task _take <json>: another machine's herdr-task hands a line over."""
    try:
        ask = json.loads(text)
        id, address, words, how = ask["id"], ask["to"], ask["text"], ask.get("how", "send")
        good = ID.fullmatch(id) and address and "/" not in address and not address.startswith("-") and isinstance(words, str) and words
    except (ValueError, KeyError, TypeError, AttributeError):
        good = False
    if not good:
        print("herdr-task: _take takes one line as another machine's herdr-task hands it over")
        return 1
    try:
        if ask.get("told"):
            from .tell import arrived
            arrived(ask["told"], address)  # before it is typed: the agent may answer at once
        a = take(id, address, words, how, ask.get("from"))
    except (TimedOut, Fail, OSError) as e:
        a = _waiting(str(e), open=True)
    print(json.dumps({"id": id, **a}))
    return 0


def take(id, address, text, how="send", by=None):
    """Types a handed line unless this id was typed already. by: {core, terminal} of the agent whose message it is."""
    try:
        os.makedirs(TAKEN, exist_ok=True)
        f = open(os.path.join(TAKEN, id), "a+")
    except OSError as e:
        return _waiting(f"herdr-task can't write there ({e.strerror})")  # never typed without its note
    with f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return _waiting("it is being typed", open=True)  # handed over twice at once
        try:
            return _take(f, address, text, how, by)
        finally:
            _forget()


def _handled(f):
    """_forget() counts from here."""
    os.utime(f.name, (now() / 1000, now() / 1000))


def _rows(f):
    f.seek(0)
    out = []
    for line in f.read().split("\n"):
        try:
            d = json.loads(line)
        except ValueError:
            continue  # the last one, cut by a kill
        if isinstance(d, dict) and d.get("state"):
            out.append(d)
    return out


def _take(f, address, text, how, by):
    from .agents import status_word
    from .news import codex_busy, sent_in, typing

    def note(state, **more):
        f.write("\n" + json.dumps({"state": state, "at": now(), "to": address, **more}))
        f.flush()
        os.fsync(f.fileno())
        _handled(f)

    rows = _rows(f)
    _handled(f)
    last = rows[-1] if rows else {}
    if last.get("state") == "typed":
        return {"is": "typed", **({"doubt": True} if last.get("doubt") else {})}
    unsettled = last.get("state") in ("typing", "asked")
    k = terminal(address)
    if not k or k.get("state") != "live":
        return {"is": "gone", **({"open": True} if unsettled else {})}
    if unsettled:
        there, doubt = _settled(rows, address, text)
        if there is None:
            return _waiting("herdr-core there hasn't answered yet", open=True)
        if there:
            note("typed", **({"doubt": True} if doubt else {}))
            return {"is": "typed", **({"doubt": True} if doubt else {})}
        note("not")  # what said so (a draft in its way) may be gone by the next try
    if status_word(k) == "blocked":
        return _waiting("it waits on a question or a permission")  # typed now, it would answer that
    if typing(address, k):
        return _waiting("the person is writing to it")
    if codex_busy(k):
        return _waiting("it is in the middle of a turn")
    env = {x: v for x, v in os.environ.items() if x != "HC_TERMINAL_ID"}
    if how == "send" and by:
        env["HC_TERMINAL_ID"] = _caller(by)  # hc marks it as that agent's message: never the person's own words
    note("typing")
    try:
        r = run(["hc", "send", address, text], env=env)
    except (NotTaken, NotAsked) as e:
        note("not")
        return _waiting("the person is writing to it" if isinstance(e, NotTaken) else "herdr-core there doesn't answer")
    except TimedOut:
        note("asked")
        return _waiting("herdr-core there doesn't answer", open=True)
    if r.returncode == 5:  # the core went away during the call: it stays at "typing"
        return _waiting("herdr-core there went away", open=True)
    if r.returncode != 0:
        note("not")
        k = terminal(address)
        return _waiting("herdr-core there refused it") if k and k.get("state") == "live" else {"is": "gone"}
    note("typed")
    try:
        sent_in(address, text, how)
    except TimedOut:
        pass  # it went
    return {"is": "typed"}


def _settled(rows, address, text):
    """What became of a try that didn't end: (typed: True, False, or None: not to be said yet; whether that is a guess)."""
    last = rows[-1]
    core = sent.core_since()
    if core is None or 0 <= now() - last["at"] < (GRACE_MS if last["state"] == "typing" else 0):
        return None, False
    since = next(r["at"] for r in reversed(rows) if r["state"] == "typing")  # an earlier try ended in "not"
    if last["state"] == "asked":  # hc had it, and the core didn't answer: as a send of this machine's own
        return not sent.never_typed({"to": address, "text": text, "at": since, "core": core}, False), False
    # killed, perhaps before hc was asked: only the agent can say
    there = sent.arrived(address, text, since)
    if there is False:
        time.sleep(2)
        there = sent.arrived(address, text, since)
    return there is not False, there is None


def _caller(by):
    """The sender as hc here names it: the machine's name when it is linked back, else its core's id."""
    core, there = str(by.get("core") or "?"), str(by.get("terminal") or "?")
    linked = (hc_json("machine", "ls") or {}).get("machines") or []
    return f"{next((m['name'] for m in linked if m.get('id') == core and m.get('name')), core)}/{there}"


def _forget():
    """Ids nobody has handed over for REMEMBER_MS."""
    try:
        for n in os.listdir(TAKEN):
            p = os.path.join(TAKEN, n)
            if now() - os.path.getmtime(p) * 1000 > REMEMBER_MS:
                os.remove(p)
    except OSError:
        pass  # another one is at it
