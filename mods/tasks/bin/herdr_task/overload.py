"""New tasks wait while this machine is overloaded (SF-137): queued tasks stay queued and start by themselves, one at
a time, once it calms down. Only starts are held: nothing running is touched.

The measure is the 5-minute load average per processor core (os.getloadavg: no program run, and already smoothed by the
system). Two levels keep it from flapping: held above the folder's "overload" setting (25 by default, 0 is off), let go
only below LET_GO of it. SF-130 on 8 cores: an ordinary working morning ran at 33-157 (median 74, up to 20 a core),
waits grew past 120 (15 a core), and at 260-370 (32-46 a core) no processor was free. Memory pressure and swap do not
tell them apart on macOS (pressure "warn" and 11 GB swapped at load 32), so they are not used here; Settings >
Machines has its own memory limit."""

import json
import os
import sys

from .base import now
from .settings import machine_name, settings_for

LET_GO = 0.6                 # let go below this share of the level (25 a core: below 15)
PAUSE_MS = 3 * 60000         # between starts after a hold
TELL_AFTER_MS = 30 * 60000   # a hold this long is told once
BUSY_MS = 5 * 60000          # an Assistant that can't take the news this long: the person is told instead
STALE_MS = 10 * 60000        # a hold nobody has looked at for this long (the Mac asleep) is forgotten
TOUCH_MS = 60000             # the state file is written at most this often while nothing changes
SHOWN_MS = 5 * 60000         # the load in the words is renewed this often (each change rewrites the task list)

# Beside the task lists, as machine-hold.json.
def _file():
    from .queues import HOLD_FILE
    return os.path.join(os.path.dirname(HOLD_FILE), "overload.json")


FILE = None  # set by tests
ONE_AT_A_TIME = "was overloaded, queued tasks start one at a time"
OVERLOADED = "is overloaded"


def measure():
    """(5-minute load, cores). OSError when it can't be read."""
    return os.getloadavg()[1], os.cpu_count() or 1


def read():
    try:
        with open(FILE or _file()) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def write(d):
    path = FILE or _file()
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump(d, f)
        os.replace(tmp, path)
    except OSError:
        pass  # a sandboxed read: the next look decides again


def name():
    """This machine, in the words of a hold: as a tick named it (kept in machine-hold.json), else as the settings do."""
    from .queues import _hold, HOLD_FILE
    named = _hold.get("machine")
    if "machine" not in _hold:
        try:
            with open(HOLD_FILE) as f:
                named = json.load(f).get("machine")
        except (OSError, ValueError, AttributeError):
            pass
    return named or machine_name() or ("the Mac" if sys.platform == "darwin" else "this computer")


def held_words(reason):
    return bool(reason) and (OVERLOADED in reason or ONE_AT_A_TIME in reason)


def hold(s, waits=False):
    """Why a new start of this folder waits for the machine to calm down, or None. waits: a queued task is asking
    (it keeps the one-at-a-time spacing up). The level is the folder's, so two folders can differ."""
    try:
        # Kept on the store: a list asks once a task, and each settings read parses the file again.
        level = getattr(s, "overload_level", None)
        if level is None:
            level = s.overload_level = float(settings_for(s)["tasks"].get("overload") or 0)
        if level <= 0:
            return None
        load, cores = measure()
    except (OSError, AttributeError, TypeError, ValueError):
        return None
    d, at = read(), now()
    levels = d.setdefault("levels", {})
    key = "%g" % level
    e = levels.get(key)
    if e and at - (e.get("seen") or 0) > STALE_MS:
        e = None
    was = dict(e) if e else None
    per = load / cores
    if per >= level or (e and e.get("holding") and per >= level * LET_GO):
        e = e or {}
        e["holding"] = True
        if at - (e.get("shown_at") or 0) >= SHOWN_MS:
            e["shown"], e["shown_at"] = round(load), at
        why = f"{name()} {OVERLOADED} (load {e['shown']})"
    elif e:
        if e.get("holding"):
            e["holding"], e["waiter"] = False, at
            e.pop("shown_at", None)
        if at - (e.get("waiter") or 0) > PAUSE_MS + TOUCH_MS:
            e, why = None, None  # nothing has waited since: starts are no longer spaced
        else:
            # A queued task asking keeps the spacing up, also while something else holds it (Machines' limits).
            if waits and at - e["waiter"] >= TOUCH_MS:
                e["waiter"] = at
            why = f"{name()} {ONE_AT_A_TIME}" if at - (d.get("last_start") or 0) < PAUSE_MS else None
    else:
        return None
    if e:
        if at - (e.get("seen") or 0) >= TOUCH_MS or not was:
            e["seen"] = at
        levels[key] = e
    else:
        levels.pop(key, None)
    if e != was:
        write(d)
    return why


def note_start():
    """A task started: the next one after a hold waits PAUSE_MS from now."""
    d = read()
    d["last_start"] = now()
    write(d)


def coordinator_in(space):
    from .launch import coordinator_in as find
    return find(space)


def news_send(address, text):
    from .news import news_send as send
    return send(address, text)


ALERT_TITLE = "Tasks are waiting"


def clear_alert():
    """Takes the alert off again, unless something else is on the label by now (the memory guard's)."""
    from .base import hc_json, run
    from .scheduler import SCHEDULER
    k = hc_json("get", SCHEDULER)
    try:
        a = json.loads(((k or {}).get("labels") or {}).get("herdr.alert") or "null")
    except ValueError:
        return
    if isinstance(a, dict) and a.get("title") == ALERT_TITLE:
        run(["hc", "label", SCHEDULER, "herdr.alert="])


def just_alerted(k, kind=""):
    """Whether the scheduler's terminal (its hc get) got an alert (of that kind) a moment ago: one label holds one alert, and
    who shows it reads it once a second."""
    try:
        a = json.loads((k.get("labels") or {}).get("herdr.alert") or "{}")
        return str(a.get("id")).startswith(kind) and 0 <= now() - (a.get("at") or 0) < 5000
    except (ValueError, AttributeError, TypeError):
        return False


def alert_person(title, body, kind="overload"):
    """A toast from the scheduler's terminal, as the memory guard's."""
    from .base import hc_json, run
    from .scheduler import SCHEDULER
    k = hc_json("get", SCHEDULER)
    if not k or k.get("state") != "live":
        return False
    if kind != "overload" and just_alerted(k):
        return False  # the last one first
    alert = {"id": f"{kind}-{now()}", "at": now(), "title": title, "body": body, "about": True, "task": name()}
    return run(["hc", "label", SCHEDULER, "herdr.alert=" + json.dumps(alert, separators=(",", ":"))]).returncode == 0


def update(change):
    """Changes the file as it is now, not as it was before a slow call (another command may have written since)."""
    d = read()
    change(d)
    write(d)


def tell_long_wait(waiting, report, complete=True):
    """A space whose tasks have waited TELL_AFTER_MS for the machine hears it once (the person, when its Assistant
    can't). waiting: [(ref, space)] held this tick. complete: every list was looked at, so a space not in it has
    nothing waiting: its clock starts over, and the person's alert goes once nobody waits."""
    d, at = read(), now()
    waits = d.get("waits") or {}
    was = json.dumps(d, sort_keys=True)
    spaces = {}
    for ref, space in waiting:
        spaces.setdefault(space or "", []).append(ref)
    if complete:
        for k in [k for k in waits if k not in spaces]:
            del waits[k]
    for k in spaces:
        w = waits.get(k)
        if not w or at - w["seen"] > STALE_MS:
            waits[k] = {"since": at, "seen": at}
        elif at - w["seen"] >= TOUCH_MS:
            w["seen"] = at
    if waits:
        d["waits"] = waits
    else:
        d.pop("waits", None)
    if complete and not waiting and d.pop("alerted", None):
        clear_alert()
    if json.dumps(d, sort_keys=True) != was:
        write(d)

    def heard(k, person=False):
        def change(d):
            d.setdefault("waits", {}).setdefault(k, dict(waits[k]))["told"] = True
            if person:
                d["alerted"] = True
        update(change)

    def words(refs, minutes):
        return (f"{', '.join(refs)} {'has' if len(refs) == 1 else 'have'} waited {minutes} minutes for {name()} to calm "
                f"down and will start by {'itself' if len(refs) == 1 else 'themselves'}. "
                f"herdr-task start <id> --now starts one anyway.")

    unheard = []
    for k, refs in spaces.items():
        w = waits[k]
        minutes = (at - w["since"]) // 60000
        if w.get("told") or at - w["since"] < TELL_AFTER_MS:
            continue
        to = coordinator_in(k or None)
        if to and news_send(to, f'<herdr-news event="overload">{words(refs, minutes)}</herdr-news>'):
            heard(k)
            report["overload_told"] = minutes
        elif not to or at - w["since"] >= TELL_AFTER_MS + BUSY_MS:  # one only busy now is tried again
            unheard.append((k, refs, minutes))
    if unheard and alert_person(ALERT_TITLE, words([r for _, refs, _ in unheard for r in refs], unheard[0][2])):
        for k, _, minutes in unheard:
            heard(k, person=True)
            report["overload_told"] = minutes
