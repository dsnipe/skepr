"""Stand-in for herdr_task.leads: choose() (the real one is tested in test/test_leads.py) notes the choice as the real one does."""
import json
import os

from ._scenario import Fail, record, scenario


def hold(path=None, wait=None):
    record("herdr_task.leads hold")
    return lambda: record("herdr_task.leads release")


def choose(known, slug, terminal=None, follow=None, path=None):
    record("herdr_task.leads choose %s %s%s" % (slug, terminal or "-", " was %s" % follow if follow else ""))
    if scenario().get("choose"):
        raise Fail(scenario()["choose"])
    lead = known["projects"].get(slug, {}).get("lead") or ""
    key = lead[4:].rpartition("/")[2] if lead.startswith("tab:") else None
    data = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    if follow:
        data[slug]["lead"] = key
    elif key and terminal:
        data[slug] = {"lead": key, "at": terminal, "session": None}
    else:
        data.pop(slug, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)


def again(known, slug, entry):
    record("herdr_task.leads again %s %s" % (slug, entry.get("at")))
    if scenario().get("again") == "fail":
        raise Fail("hc doesn't answer")
    return None if scenario().get("again") == "closed" else {"address": entry.get("at")}


def restore(known, entries, path=None):
    record("herdr_task.leads restore %s" % " ".join("%s %s" % (s, e.get("at")) for s, e in entries.items()))
    if scenario().get("restore"):
        raise Fail(scenario()["restore"])
    data = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    data.update(entries)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return {s: None if scenario().get("again") == "closed" else e.get("at") for s, e in entries.items()}
