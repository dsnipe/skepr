"""What is typed into an agent goes there once: every `hc send` herdr-task makes on its own goes through send() (SF-138). What
follows is about an agent on this machine. A line for one on another machine is handed to that machine's herdr-task (far.py),
and is a note here too (state "out") until that machine says it is typed.

A send that gets no answer has one of three ends (base.run asks the core before it gives up on one):

- held behind a person's unfinished draft here: nothing was typed. send() says False, as for an agent that can't take it now.
- not even asked, since hc hung a moment ago: NotAsked goes on to the caller, whose words wait.
- the core itself didn't answer: it types the words once it wakes. send() says True, they went, and keeps a note (UNSURE)
  with the labels that belong to them. Once hc answers again, settle() writes those labels. Only a core that was restarted
  since never typed them, or one that found a person's draft there and nobody waiting any more: then they are held for the
  next round (news.hold), or left to a caller that looks at the labels itself and says it all again (how="own").

This process can also be killed (a tick at its limit, the Mac going down) after the words went and before the list that says
so was saved. So the note of a send stays until its sender says it is saved (done()): the next one that is about to
type the same words there finds them said, or, for another machine, written down to be said."""

import atexit
import fcntl
import json
import os
import re
import secrets
import threading
import time
from contextlib import contextmanager

from .base import core_answers, hc_json, NotAsked, NotTaken, now, run as run_, STORE, terminal, TimedOut, Unreachable

UNSURE = os.path.join(STORE, ".unsure.json")
# [{to, text, how, at, labels, by, pid, state, held}]. state: "sending" (hc hasn't answered for NOTE_AFTER s), "went", and
# two its sender counts as said: "unsure" (it may still be typed) and "unlabelled" (typed, its labels are missing). For an agent
# on another machine only "out" (far.py: maybe, why, again, from; saved: its sender has saved that it said it), then "went", or
# "lost" (given up: lost, lost_at, told, alerted; kept for herdr-task undelivered).
# held: this machine's core answered other calls while this one waited: a person's draft is in its way.
ME = secrets.token_hex(4)   # this process: a pid is used again, and the scheduler keeps its own over a restart
NOTE_AFTER = 2              # seconds; a healthy hc send takes a tenth
SAID_KEEP_MS = 10 * 60000   # how long the words of a killed process are looked for
OPEN_KEEP_MS = 6 * 3600000  # and how long an hc that can't say what became of a line is asked


def write_json(path, value):
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:  # it holds what agents were told
        json.dump(value, f)
    os.replace(tmp, path)


@contextmanager
def notes():
    """The notes, under their lock; written back when they changed. Where nothing can be written (a sandbox) they are lost."""
    try:
        os.makedirs(STORE, exist_ok=True)
        lock = open(UNSURE + ".lock", "a")
    except OSError:
        yield []
        return
    with lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        items = open_sends()
        before = json.dumps(items)
        try:
            yield items
        finally:
            if json.dumps(items) != before:
                write_json(UNSURE, items)


def open_sends():
    try:
        with open(UNSURE) as f:
            items = json.load(f)
    except (OSError, ValueError):
        return []
    return items if isinstance(items, list) else []


def write_down(note, state):
    """A new note, once per id. False where nothing can be written."""
    with notes() as items:
        if all(x["id"] != note["id"] for x in items):
            items.append({**note, "state": state})
    return any(x["id"] == note["id"] for x in open_sends())


def _is(x, note):
    return (x["by"], x["id"]) == (note["by"], note["id"])


def _put(note, state=None, was=None):
    """Writes this note, in place of its earlier state. state None: it is dropped. was: only while it is still in that state,
    for a process that settles another's note: a third one may have done so meanwhile."""
    with notes() as items:
        if was and not any(_is(x, note) and x["state"] == was for x in items):
            return
        items[:] = [x for x in items if not _is(x, note)]
        if state:
            note["state"] = state
            items.append(dict(note))


def _cut_short(x):
    """Whether the process that wrote this note is gone, with nobody knowing what it saved."""
    if x["by"] == ME or x["state"] in ("unsure", "unlabelled") or x.get("saved"):
        return False
    if x["pid"] == os.getpid():
        return True
    try:
        os.kill(x["pid"], 0)
    except ProcessLookupError:
        return True
    except OSError:
        pass
    return False


def _rest(x, text, what=None):
    """These words less this note's, or None: nothing of it is in them. They may be said for the same thing, begin with the
    note's (held_pass joins an agent's lines), or be a batch of news made anew, with some of its lines (one tag each)."""
    if what and what == x.get("what"):
        return ""
    if (text + "\n").startswith(x["text"] + "\n"):
        return text[len(x["text"]):].strip("\n")
    had = {line for line in x["text"].split("\n") if line.startswith("<herdr-news ") and line.endswith("</herdr-news>")}
    left = [line for line in text.split("\n") if line not in had]
    return "\n".join(left).strip("\n") if len(left) < text.count("\n") + 1 else None


def left_to_say(address, text, what=None):
    """text, less what a process that was killed had typed there already, or written down for an agent on another machine (this
    process takes that over): "" when all of it."""
    with notes() as items:
        # this process says the same again on purpose: the first time is saved
        items[:] = [x for x in items if not (x["by"] == ME and x["to"] == address and x["text"] == text and x["state"] == "went")]
        for x in items:
            if x["to"] != address or not _cut_short(x) or not (x["state"] == "out" or x["state"] == "went" and now() - x["at"] < SAID_KEEP_MS):
                continue
            rest = _rest(x, text, what)
            if rest is not None:
                if x["state"] == "out":
                    x.update(by=ME, pid=os.getpid())
                else:
                    items.remove(x)
                return rest
    return text


def send(address, text, how="send", labels=None, env=None, held=False, run=run_, what=None):
    """Types text into an agent's terminal and presses Enter; then writes `labels` ({key: value}) on it. True: it went.
    False: it can't take it now. how: "send" or "news", as news.hold keeps it, or "own": the caller sees by its labels that
    it is still to be said. held: NotTaken goes on to a caller that then holds the words (news.send_or_hold). what: a name
    for words that differ each time they are said (a wake with its time). To an agent on another machine: True as soon as it
    is written down, for its machine to type (far.hand()); labels are only for agents here."""
    if "/" in address:
        if labels:
            raise ValueError("a line for another machine takes no labels")
        from .far import hand
        return bool(hand(address, text, how, what))
    there = [x for x in open_sends() if x["to"] == address]
    if there:
        if any(x["by"] != ME for x in there):
            settle()  # in order: what went before it first
            if any(x["to"] == address and x["state"] == "sending" and _cut_short(x) and _rest(x, text, what) is not None for x in open_sends()):
                return False  # a killed process may have typed just this, and its machine can't be asked now
        text = left_to_say(address, text, what)
        if not text:
            return True
    by = (env or os.environ).get("HC_TERMINAL_ID")   # whose message it is, should another process hold it (_hold)
    note = {"to": address, "text": text, "how": how, "at": now(), "labels": labels or {}, "by": ME, "pid": os.getpid(),
            "id": secrets.token_hex(4), **({"what": what} if what else {}), **({"from": by} if by and how == "send" else {})}

    def waits():
        _put(note, "sending")
        if core_answers():
            note["held"] = True
            _put(note, "sending")

    slow = threading.Timer(NOTE_AFTER, waits)
    slow.daemon = True
    slow.start()
    try:
        try:
            r = run(["hc", "send", address, text], **({"env": env} if env else {}))
            went = r.returncode == 0
        finally:
            slow.cancel()
            slow.join()
    except (NotTaken, NotAsked) as e:
        _put(note)
        if held or isinstance(e, NotAsked):
            raise
        return False
    except TimedOut:
        _put(note, "unsure")
        return True
    _put(note, "went" if went else None)
    if went and labels:
        try:
            label(address, labels, run)
        except TimedOut:
            _put(note, "unlabelled")
            return True
        note["labels"] = {}
        _put(note, None if how == "own" else "went")  # its labels say it all
    return went


def label(address, labels, run=run_):
    run(["hc", "label", address, *[f"{k}={v}" for k, v in labels.items()]])


def done(address=None):
    """What this process sent (to that agent) is saved wherever it has to be. Every pass says so right after it saved: a note
    that outlived that would have the same words, said again on purpose, taken for these once this process is killed. All of
    it is at a process's end, and at the end of a scheduler's round. One still to be handed on (far.py) stays until it is."""
    mine = lambda x: x["by"] == ME and address in (None, x["to"]) and (x["state"] == "went" or x["state"] == "out" and not x.get("saved"))
    if any(map(mine, open_sends())):
        with notes() as items:
            items[:] = [x for x in items if not (mine(x) and x["state"] == "went")]
            for x in filter(mine, items):
                x["saved"] = True


atexit.register(done)


def core_since():
    """When this machine's core started, or None while it doesn't answer."""
    up = (hc_json("server", "status") or {}).get("uptime_ms")
    return now() - up if isinstance(up, (int, float)) else None


def plain(text):
    """text as its letters and digits alone, of any script: a screen wraps the rest, a CLI draws around it."""
    return "".join(c for c in text if c.isalnum())


def strings(d):
    """Every text in a session log's line."""
    if isinstance(d, str):
        yield d
    elif isinstance(d, (dict, list)):
        for k, v in d.items() if isinstance(d, dict) else enumerate(d):
            if k != "timestamp":
                yield from strings(v)


SHORT, PIECE = 12, 40  # letters: fewer may stand on any screen by chance; a longer text is looked for there in pieces
SCREEN_MS = 5 * 60000  # words missing from a screen this long after say nothing: they may have scrolled away


def arrived(address, text, since):
    """Whether the words are in that agent's session log since then, or on its screen (where the same words said earlier
    read as these). None: neither can say. Unreachable: hc can't now, ask again later."""
    from .agents import _ms, LOG_BACK_MAX, log_back
    from .news import screen_raw
    words = plain(text)
    said = lambda lines: any(words == x if len(words) < SHORT else words in x for d in lines for x in map(plain, strings(d)))
    k = terminal(address)
    if not words or not k:
        return None
    try:
        log = json.loads((k.get("labels") or {}).get("herdr.resume") or "{}").get("log")
    except (ValueError, AttributeError):
        log = None
    if not log:
        lines, whole = [], False
    else:
        lines = [d for d in log_back(log, since) if (_ms(d.get("timestamp")) or since) >= since]
        whole = os.path.isfile(log) and os.path.getsize(log) <= LOG_BACK_MAX
    if said(lines):
        return True
    screen = plain(re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)", "", screen_raw(address)))
    # its pieces, not its beginning: many lines open and close alike (<herdr-answer task=…>), and some may have scrolled off
    pieces = [words[i:i + PIECE] for i in range(0, len(words), PIECE)]
    if sum(p in screen for p in pieces) > 0.7 * len(pieces):
        return True if len(words) >= SHORT else False if whole else None
    # missing from a log read back to then, or, with no log, from the screen before it could scroll away
    return False if whole or (screen and not log and now() - since < SCREEN_MS) else None


def never_typed(x, cut):
    """Whether the core that was to type this note's words, and answers now, never did: it was restarted since, or found a
    person's draft in the way, and dropped them once their hc was killed. The agent itself says (arrived()). Where it can't, a
    restarted core or a draft that was seen in the way did stop them."""
    from .news import typing
    restarted = x["core"] > x["at"]
    if not restarted and not x.get("held") and not typing(x["to"]):
        return False
    there = arrived(x["to"], x["text"], x["at"])
    if there is False:  # a core that woke a moment ago may be at it
        time.sleep(2)
        there = arrived(x["to"], x["text"], x["at"])
    return there is False or (there is None and bool(restarted or cut or x.get("held")))


def _hold(x):
    """Holds the words of this note for the next round, in its place. The lock of the held lines says which of two processes
    does it, and the note goes last: killed between the two, the next one finds the line held under its id."""
    from .news import held_messages, hold
    with held_messages():
        if any(_is(y, x) and y["state"] == x["state"] for y in open_sends()):
            hold(x["to"], x["text"], x["how"], note=x["id"], by=x.get("from"))
            _put(x)


def settle():
    """Closes what was left open, once hc answers (else TimedOut): run first in every round, and by a send to an agent that has
    a note; two processes may be at it. What is still to be handed to another machine is far.hand_on()'s."""
    if all(x["state"] in ("out", "lost") for x in open_sends()):
        return
    core = core_since()
    if core is None:
        return
    for x in open_sends():
        cut = _cut_short(x)
        if x["state"] in ("out", "lost") or not cut and x["state"] not in ("unsure", "unlabelled"):
            continue
        was = x["state"]
        try:
            # (one for another machine is from before far.py, or confirmed there: it counts as said)
            lost = was in ("sending", "unsure") and "/" not in x["to"] and never_typed({**x, "core": core}, cut)
            if x["labels"] and not lost and "/" not in x["to"]:
                label(x["to"], x["labels"])
                x["labels"] = {}
        except Unreachable:
            if now() - x["at"] > OPEN_KEEP_MS:
                _put(x, was=was)
            continue  # asked again another round
        if lost and not cut and x["how"] != "own":
            _hold(x)
        elif cut and not lost and now() - x["at"] < SAID_KEEP_MS:
            _put(x, "went", was=was)
        else:
            _put(x, was=was)  # lost: a killed process saved nothing, and whoever wanted it said says it again
