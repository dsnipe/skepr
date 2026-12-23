"""Stand-in for herdr_task.machines: the Assistants directory and tell(), answered from the scenario."""
import json
import os

from ._scenario import Fail, call, record, reference, scenario

TELL_WAIT = 60


def directory(refresh=False, max_age=30000):
    """(map, rows) as the real one: what `herdr-task assistants` printed (scenario data "assistants", else the reference list)."""
    rows = call("herdr-task assistants", lambda data: data.get("assistants", reference("assistants.json")))
    return {}, rows


def tell(target, text, sender=None):
    """The answers of Shepherdr 3.1.46's `tell-assistant`: the scenario's "tell" is ok, held, or a refusal."""
    record("herdr-task tell-assistant %s %s" % (target, text))
    calls = os.environ.get("HP_FAKE_CALLS")
    if calls:
        with open(calls + ".tell.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"target": target, "text": text}) + "\n")
    mode = scenario().get("tell", "ok")
    if isinstance(mode, dict):
        mode = mode.get(target, "ok")
    why = {"not found": "no live Assistant %r reachable from here (herdr-task assistants lists them)" % target,
           "unavailable": "couldn't deliver to %s" % target,
           "typing": "not sent: the person is writing to that Assistant right now; try again in a few minutes",
           "no answer": "no answer from Herdr in 60 s, so it may not have arrived; check that Assistant before sending again",
           }.get(mode)
    if why:
        raise Fail(why)
    return {"to": target, "space": None, "can_reply": True, "from": "t9x", "held": mode == "held"}
