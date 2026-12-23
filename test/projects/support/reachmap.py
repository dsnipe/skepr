"""A reach map for a test: the file herdr-task's scheduler keeps (herdr_task.machines.REACH, .reach.json in the task store) made from the
Assistants rows a scenario names, so a hook that reads the directory from it sees what the fake `herdr-task assistants`
prints. The rows go back out through herdr_task.directory.rows() unchanged (test_directory checks the round trip)."""
import json
import os

ROW_KEYS = ("target", "machine", "route", "how")      # what directory.rows() adds to an Assistant of the map


def graph(rows):
    """The reach graph whose Assistants are `rows` (the output shape of `herdr-task assistants --json`): one node per route, each linked
    from the one before it along the row's `how`. A route is "laptop>vm-x": names as the machine before calls the next."""
    here = {"core": {"id": "here", "name": None}, "host": "here", "links": [], "assistants": []}
    nodes = {(): here}
    for row in rows:
        route = tuple(row["route"].split(">")) if row.get("route") else ()
        how = list(row.get("how") or [])
        for depth in range(1, len(route) + 1):
            if route[:depth] not in nodes:
                node = {"core": {"id": ">".join(route[:depth]), "name": row.get("machine") if depth == len(route) else route[depth - 1]},
                        "host": route[depth - 1], "links": [], "assistants": []}
                nodes[route[:depth]] = node
                nodes[route[:depth - 1]]["links"].append({"how": how[depth - 1] if depth - 1 < len(how) else "herdr-core", "to": route[depth - 1],
                                                           "ok": True, "next": node})
        node = nodes[route]
        if node["core"]["name"] is None:
            node["core"]["name"] = row.get("machine")
        mine = {k: v for k, v in row.items() if k not in ROW_KEYS}
        if row.get("route") and str(mine.get("address", "")).startswith(row["route"] + "/"):
            mine["address"] = mine["address"][len(row["route"]) + 1:]       # the map holds a machine's own bare address; directory.rows() adds the route to the target
        node["assistants"].append(mine)
    return here


def add_machines(here, machines, force=False):
    """The machines `herdr-task machines reach --json` listed (`machines`: [{route, core}]) in the graph: a route is a node linked from the
    one before it. A name the Assistants' rows already gave a machine stays unless `force` (a test that says what the machines are)."""
    nodes = {(): here}
    for row in machines:
        route = tuple(row["route"].split(">")) if row.get("route") else ()
        for depth in range(1, len(route) + 1):
            if route[:depth] not in nodes:
                node = {"core": {"id": ">".join(route[:depth]), "name": route[depth - 1]}, "host": route[depth - 1], "links": [], "assistants": []}
                nodes[route[:depth]] = node
                nodes[route[:depth - 1]]["links"].append({"how": "herdr-core", "to": route[depth - 1], "ok": True, "next": node})
        core = row.get("core")
        if isinstance(core, dict):
            have = nodes[route]["core"]
            for key in ("id", "name"):
                if key in core and (force or have.get(key) is None or not nodes[route]["assistants"]):
                    have[key] = core[key]
    return here


def write(store, rows, at=1, machines=None, force=False):
    """The map as the scheduler leaves it in `store`/.reach.json."""
    os.makedirs(store, exist_ok=True)
    here = graph(rows)
    if machines:
        add_machines(here, machines, force)
    with open(os.path.join(store, ".reach.json"), "w", encoding="utf-8") as f:
        json.dump({"at": at, "graph": here}, f)
