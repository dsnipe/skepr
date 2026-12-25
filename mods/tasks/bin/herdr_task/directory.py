"""The Assistants directory read from the cached reach map: no probe, no subprocess, nothing but a file (SF-10).

`herdr-task assistants` asks machines.reach(), which probes the other machines when its map is older than 30 s: seconds, and a
whole import of machines. A hook (docs/projects 09a, HK-PERF-1) cannot afford either, so it reads the map the scheduler keeps
(machines.REACH_EVERY_MS, 5 minutes) and takes it as it is, of any age: a new Assistant may be missing, a closed or moved one still
listed. Standalone on purpose: it imports layout (itself standalone) and nothing else, never machines, news or base. machines imports
the reader and the row builders back from here, so the two can never disagree.
"""

import json
import os

from . import layout

REACH_FILE = ".reach.json"      # in the task store: the reach map, written by machines.probe()
TOLD_FILE = ".told.json"        # there too: the messages `herdr-task tell` brought (tell.py), which hp's rule 8 reads


def store(home=None, env=None):
    """The task store (base.STORE for the real home): HERDR_TASK_STORE, else Skepr's tasks folder. `home` and `env` are
    layout.Where's: a scratch home passes env={} so the real folders are never reached."""
    env = os.environ if env is None else env
    return env.get("HERDR_TASK_STORE") or layout.Where(home=home, env=env).path("tasks")


def reach_path(home=None, env=None):
    return os.path.join(store(home, env), REACH_FILE)


def load(path):
    """The reach map file as it is (a dict), or None when it is missing, empty, unreadable or not JSON."""
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def nodes(graph):
    """Every machine in the map once (by its herdr-core id), with the route that reaches it from
    here: [{node, route: [{how, to}], name}]. Shorter routes first, herdr-core links before ssh."""
    out, seen, level = [], set(), [(graph, [])]
    while level:
        nxt = []
        for node, route in level:
            key = (node.get("core") or {}).get("id") or f"host:{node.get('host')}"
            if key in seen:
                continue
            seen.add(key)
            out.append({"node": node, "route": route, "name": route[-1]["to"] if route else "here"})
            for l in sorted(node.get("links") or [], key=lambda l: l["how"] != "herdr-core"):
                if isinstance(l.get("next"), dict) and l["next"].get("links") is not None:
                    nxt.append((l["next"], route + [{"how": l["how"], "to": l["to"]}]))
        level = nxt
    return out


def route_text(route):
    """How a route is written: laptop, or laptop>vm-x for a hop (each name as the machine
    before it calls the next)."""
    return ">".join(r["to"] for r in route)


def machine_rows(graph):
    """What `herdr-task machines reach --json` lists per machine: [{route, core, host, os, tools, links}]. A hook reads it from the cached map
    (hp's receive filter needs only route and core); machines.cmd_reach prints the same rows."""
    return [{"route": route_text(n["route"]) or None, "core": n["node"].get("core"), "host": n["node"].get("host"), "os": n["node"].get("os"),
             "tools": n["node"].get("tools"), "links": [{k: v for k, v in l.items() if k != "next"} for l in n["node"].get("links") or []]}
            for n in nodes(graph)]


def rows(graph):
    """Every live Assistant on every machine of the map: [{target, machine, route, how, address, space, space_name, folder, ...}].
    target is how to address it (vm-demo/t3, laptop>vm-x/t3, t3 here)."""
    out = []
    for n in nodes(graph):
        r = route_text(n["route"])
        for a in n["node"].get("assistants") or []:
            out.append({"target": f"{r}/{a['address']}" if r else a["address"], "machine": (n["node"].get("core") or {}).get("name"),
                        "route": r or None, "how": [x["how"] for x in n["route"]], **a})
    return out


def read(path=None, home=None, env=None):
    """(rows, at) from the cached reach map, whatever its age (never a probe), or None when there is no usable map: the file is
    missing, empty, unreadable, not JSON or not a reach map. `at` is when the map was made (ms, 0 when it does not say)."""
    d = load(path or reach_path(home, env))
    try:
        found = rows(d["graph"])
    except (TypeError, KeyError, AttributeError, IndexError):
        return None
    at = d.get("at")
    return found, (at if isinstance(at, (int, float)) and not isinstance(at, bool) else 0)
