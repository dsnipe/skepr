"""Add-ons from the command line (GitHub #1091): which are off, and a switch for each, as Settings › Add-ons has.

Since 3.1.35 herdr-task obeys the add-ons switched off (Everywhere's "off" in the settings file: base.addon_off), so
tell-assistant, assistants, autopilot and the sync say when one they need is off (off_note) instead of going quiet.
A flip goes through this machine's Skepr service when it runs (it writes the settings file and the window's shared
list together, as the web app's switch does); without one, straight into the settings file.
An experiment (base.EXPERIMENTS) is an add-on that is off, and shown nowhere, until `skepr experiments on <id>`
(docs/experiments.md): it goes the same way, into Everywhere's "experiments", which has the ones that are on.
"""

import json
import os

from .base import addon_off, APP_HOME, EXPERIMENTS, Fail, off_in, WHERE
from .settings import read_settings, SETTINGS

# The add-ons herdr-task itself obeys, by their titles in lib/addons.json (test_other_machines checks they agree), so a
# machine with only herdr-task (no lib/addons.json) can still say which one is off.
NAMES = {"machines": "Other machines", "autopilot": "Autopilot", "browser": "Task browser", "chat": "Chat",
         "insights": "Insights", "usage": "Usage log"}
# Whose page in Settings has an add-on's switch, where it isn't General (core/settings.js PAGES).
PAGES = {"machines": "Machines", "web": "Phone & web", "reactions": "Agents"}


def manifest():
    """lib/addons.json's add-ons as installed here (the window's, else the web-only install's), or []."""
    share = os.path.join(os.path.expanduser("~"), ".local", "share")
    for p in (os.path.join(APP_HOME, "lib", "addons.json"), os.path.join(share, "skepr", "lib", "addons.json"),
              os.path.join(share, "shepherdr", "lib", "addons.json")):
        try:
            with open(p) as f:
                return json.load(f).get("addons") or []
        except (OSError, ValueError, AttributeError):
            continue
    return []


def title(addon_id):
    return next((a.get("title") for a in manifest() if a.get("id") == addon_id), None) or NAMES.get(addon_id) or addon_id


def off_note(addon_id):
    """Plain words for an add-on that is off and what turns it on; None when it is on."""
    if not addon_off(addon_id):
        return None
    if addon_id in EXPERIMENTS:
        return f"{title(addon_id)} is an experiment and is off on this machine: `skepr experiments on {addon_id}` turns it on."
    return (f"The {title(addon_id)} add-on is off on this machine: turn it on in Settings › {PAGES.get(addon_id, 'General')}, "
            f"or run `herdr-task addons on {addon_id}`.")


def kept(field):
    """Everywhere's "off" (add-ons switched off) or "experiments" (those turned on)."""
    ids = (read_settings().get("everywhere") or {}).get(field)
    return ids if isinstance(ids, list) else []


def is_on(addon_id):
    return not off_in(read_settings().get("everywhere") or {}, addon_id)


def _service_flip(addon_id, on):
    """Through this machine's service (it updates the window too): None when no service answers here, else
    (ok, error)."""
    import urllib.error  # here: with ssl and http behind it, too dear for every herdr-task start (SF-134)
    import urllib.request
    data = WHERE.path("service")
    try:
        with open(os.path.join(data, "service.json")) as f:
            svc = json.load(f)
        with open(os.path.join(data, "token")) as f:
            token = f.read().strip()
        base = f"http://127.0.0.1:{int(svc['port'])}"
        with urllib.request.urlopen(base + "/api/health", timeout=3) as r:
            if json.load(r).get("id") != svc.get("id"):
                return None
    except (OSError, ValueError, KeyError, TypeError, urllib.error.URLError):
        return None
    req = urllib.request.Request(base + "/api/action", method="POST", data=json.dumps(
        {"type": "setting", "key": f"addon.{addon_id}", "value": "on" if on else "off"}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            got = json.load(r)
    except (OSError, ValueError, urllib.error.URLError) as e:
        return False, str(e)
    return bool(got.get("ok")), got.get("error")


def _file_flip(addon_id, on, addons):
    d = read_settings()
    if d.get("pushed_from"):
        raise Fail("This machine's Skepr settings are a copy from the machine whose window sets them: switch it there.")
    field = "experiments" if addon_id in EXPERIMENTS else "off"
    ids = kept(field)
    by = {a.get("id"): a for a in addons}
    if on:
        need = [n for n in (by.get(addon_id) or {}).get("needs") or [] if not is_on(n)]
        if need:
            raise Fail(f"Turn on what it needs first: {', '.join(title(n) for n in need)}.")
    else:
        users = [a.get("id") for a in addons if is_on(a.get("id")) and addon_id in (a.get("needs") or [])]
        if users:
            raise Fail(f"Turn off what needs it first: {', '.join(title(n) for n in users)}.")
    # the usage log goes off under both its ids: a linked machine with an older Skepr knows only "insights" (lib/addons.js)
    its = ["insights", "usage"] if addon_id == "usage" else [addon_id]
    ids = list(dict.fromkeys(ids + its)) if on == (field == "experiments") else [x for x in ids if x not in its]
    e = d.setdefault("everywhere", {})
    if ids:
        e[field] = ids
    else:
        e.pop(field, None)
    d.setdefault("version", 1)
    os.makedirs(os.path.dirname(SETTINGS), exist_ok=True)
    tmp = f"{SETTINGS}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=2)
        f.write("\n")
    os.replace(tmp, SETTINGS)


def flip(addon_id, on, addons):
    """Switches it where the settings are kept. -> the words that follow "… is on now." (an open window that can't follow)."""
    got = _service_flip(addon_id, on)
    if got is not None and not got[0]:
        raise Fail(got[1] or "the service refused it")
    if got is None or is_on(addon_id) != on:  # none answers, or one from before experiments
        _file_flip(addon_id, on, addons)
        return "file", " An open Herdr window here shows it once Herdr starts again."
    return "service", ""


def cmd_addons(args):
    from .output import say
    addons = manifest()
    switchable = [a for a in addons if a.get("switch")] or [{"id": k, "title": v} for k, v in NAMES.items() if k != "chat"]
    switchable = [a for a in switchable if a["id"] not in EXPERIMENTS or is_on(a["id"])]  # one that is off is said nowhere
    if not args.addons or args.addons == "list":
        rows = [{"id": a["id"], "title": a.get("title") or a["id"], "on": is_on(a["id"])} for a in switchable]
        say(args, {"addons": rows}, "\n".join(f"{r['title']} ({r['id']}): {'on' if r['on'] else 'off'}" for r in rows))
        return
    want = args.addon
    hit = next((a for a in switchable if want in (a["id"], a.get("title"))) or
               (a for a in switchable if want.casefold() == (a.get("title") or "").casefold()), None)
    if not hit:
        raise Fail(f"No add-on {want!r} with a switch: " + ", ".join(a["id"] for a in switchable))
    on = args.addons == "on"
    if is_on(hit["id"]) == on:
        say(args, {"id": hit["id"], "on": on}, f"{hit.get('title')} is {'on' if on else 'off'} already.")
        return
    via, note = flip(hit["id"], on, addons)
    say(args, {"id": hit["id"], "on": on, "via": via},
        f"{hit.get('title')} is {'on' if on else 'off'} now.{note}")


def cmd_experiments(args):
    """`skepr experiments [on|off <id> …]`: the add-ons marked "experiment", which nothing else in Skepr names while they are off."""
    from .output import say
    addons = manifest()
    by = {a.get("id"): a for a in addons}
    do = args.experiments or "list"
    if do == "list":
        rows = [{"id": x, "title": title(x), "on": is_on(x), "about": (by.get(x) or {}).get("about") or ""} for x in EXPERIMENTS]
        say(args, {"experiments": rows}, "\n".join(
            f"{r['id']:<10} {'on ' if r['on'] else 'off'}  {r['title']}{': ' + r['about'].split('. ')[0].rstrip('.') + '.' if r['about'] else ''}" for r in rows))
        return
    ids, words = [], []
    for want in args.ids:
        if want.casefold() in ("usage", title("usage").casefold()):  # one until SF-261
            here = is_on("usage")
            words.append(f"{title('usage')} is an ordinary add-on now, not an experiment: on for everybody unless switched off. It is {'on' if here else 'off'} here, and this changed nothing: "
                         f"`herdr-task addons {'off' if here else 'on'} usage`, or Settings › General, turns it {'off' if here else 'on'}.")
            continue
        x = next((x for x in EXPERIMENTS if want == x), None) or next((x for x in EXPERIMENTS if want.casefold() == title(x).casefold()), None)
        if not x:
            raise Fail(f"No experiment {want!r}. There are: {', '.join(EXPERIMENTS)}.")
        ids.append(x)
    on, done, note = do == "on", [], ""
    for x in dict.fromkeys(ids):
        if is_on(x) == on:
            words.append(f"{title(x)} is {do} already.")
        else:
            note = flip(x, on, addons)[1]
            words.append(f"{title(x)} is {do} now." + ("" if on else " What it kept stays, for when it is on again."))
        done.append({"id": x, "on": on})
    say(args, {"experiments": done}, "\n".join(words) + (f"\n{note.strip()}" if note else ""))
