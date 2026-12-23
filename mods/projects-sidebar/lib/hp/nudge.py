"""The quiet "news waiting" nudge for an idle lead tab (HP-18, docs/projects/09a 6.7, NEWS-26..NEWS-30).

A lead tab is the person's own session: the digests wait in its lead inbox until a prompt arrives (NEWS-20). When the tab is idle
and has been so for a while, the loop sends it ONE short plain prompt; the tab's UserPromptSubmit hook then adds the digests to it.
The decision is a pure function (`decide`); what is typed, and when the person is typing, is Shepherdr's own code (`send`,
`herdr_task.news.send_or_hold`, imported from the sibling mod): we never scrape a screen ourselves and never edit a Shepherdr file.
"""
import threading
from collections import namedtuple

from hp.adapter import tasks_module

GRACE_S = 90               # the oldest digest must be this old: a burst becomes one nudge (NEWS-27)
COOLDOWN_S = 600           # between two nudges to one tab
MAX_PER_BATCH = 3          # nudges for the digests that wait now; after that, quiet until something is delivered
SEND_TIMEOUT_S = 45        # a hung Shepherdr call must not stop the loop (its heartbeat)
IDLE_WORDS = ("done", "idle")
TEXT = "hp: project news is waiting ({count}). Read it, and tell me only what changes the plan."

Decision = namedtuple("Decision", "send reason address")      # reason: "send" or why not


class Unavailable(Exception):
    """Shepherdr's delivery cannot be used for the nudge (not importable, refused it, raised, hung)."""


def text(count):
    return TEXT.format(count=count)


def status_word(terminal):
    """The status of an `hc get` answer ("done", "idle", "working", "blocked" ...), or None."""
    status = (terminal or {}).get("status")
    word = status.get("state") if isinstance(status, dict) else status
    return word if isinstance(word, str) else None


def decide(*, lead_is_tab, active, switched_off, policy_on, count, oldest_age_s, nudges, last_nudge_age_s, terminals):
    """Whether to nudge the lead tab of a project now (N1, N4). `terminals` is a function returning [(address, status word)]
    for the agent terminals of the tab; it is called only when everything else allows a nudge (no external call otherwise).
    Returns Decision(send, reason, address); the person typing is the sender's business (`send`), not decided here."""
    if switched_off:
        return Decision(False, "add-on-off", None)
    if not lead_is_tab:
        return Decision(False, "not-a-tab-lead", None)
    if not active:
        return Decision(False, "paused", None)
    if not policy_on:
        return Decision(False, "policy-off", None)
    if count <= 0 or oldest_age_s is None:
        return Decision(False, "nothing-waiting", None)
    if oldest_age_s < GRACE_S:
        return Decision(False, "grace", None)
    if nudges >= MAX_PER_BATCH:
        return Decision(False, "limit", None)
    if last_nudge_age_s is not None and last_nudge_age_s < COOLDOWN_S:
        return Decision(False, "cooldown", None)
    found = terminals()
    if not found:
        return Decision(False, "no-terminal", None)
    for address, status in found:
        if status in IDLE_WORDS:
            return Decision(True, "send", address)
    return Decision(False, "not-idle", None)


def send(address, message, timeout=SEND_TIMEOUT_S):
    """Hand `message` to Shepherdr's own delivery (`herdr_task.news.send_or_hold`, imported here): it types it now (no one is writing to the
    tab) or keeps it until they stop. Returns "sent" or "held"; raises Unavailable when Shepherdr cannot be imported, refused it, raised,
    or hung. `how` is "news": the text arrives bare, as the person's own words, not wrapped in `<hc from=...>` as a plain `hc send` from
    the loop's terminal would be. The call runs in a thread that is given up on after `timeout`."""
    box = {}
    try:
        news = tasks_module("news")      # here, outside the limit: a cold import is work, not a wait
    except Exception as e:               # a missing module, a syntax error, an import that fails inside it: all "cannot be imported"
        raise Unavailable("Shepherdr's news module cannot be imported (%s: %s)" % (type(e).__name__, e))

    def call():
        try:
            box["result"] = news.send_or_hold(address, message, "news")
        except BaseException as e:      # a thread must not die silently
            box["error"] = e

    worker = threading.Thread(target=call, daemon=True)
    worker.start()
    worker.join(timeout)
    if worker.is_alive():
        raise Unavailable("Shepherdr did not answer in %d s" % timeout)
    if "error" in box:
        raise Unavailable("Shepherdr's send failed (%s: %s)" % (type(box["error"]).__name__, box["error"]))
    if box.get("result") not in ("sent", "held"):
        raise Unavailable("Shepherdr could not deliver it (hc refused)")
    return box["result"]
