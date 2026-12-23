"""hp portfolio (docs/projects/09-spec.md CLI-32): one row per project of what waits on the person, as data.

The same cheap read as `hp status` (CLI-26): one `list --folder` per folder, asked at the same time, `status.read_folders` with a reducer of its
own that keeps the times; nothing here writes a file, sends anything or asks `--all`. A space or folder that does not answer is "unknown"
for that space only, never the command. Per project: its spaces, the counts (needs you, ready, working, done this week), the oldest wait
and every task that waits on the person (needs you, failed, ready) with its age. Spaces of no project are one more row ("loose").
"""
from hp.adapter import ExternalError
from hp.status import COUNTED, WORDS, read_folders, _title

WEEK_S = 7 * 86400
WAITING = ("needs", "failed", "ready")          # what waits on the person: a blocked agent, a failed task, a Ready one for Accept
WAIT_ORDER = {s: i for i, s in enumerate(WAITING)}
COUNT_KEYS = ("needs_you", "ready", "working", "done_week")
PRIORITIES = ("urgent", "high", "medium", "low")    # herdr-task's, most urgent first (test_task_priority holds them together)


def _seconds(value):
    """A task's time in seconds, or None. herdr-task keeps milliseconds; a plain seconds value (older stores) is taken as it is."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        return None
    return value / 1000.0 if value > 1e11 else float(value)


def _since(task):
    """When the task began to wait on the person, or None (no time was kept): a Ready task since `ready_at`; a task that needs the person
    since `attention_at` (what Herdr found) or `progress.paused_at` (the first look at it while it waited). A blocked agent with neither
    has no age: it is shown as waiting, never with a made-up one."""
    status = task.get("status")
    if status == "ready":
        return _seconds(task.get("ready_at"))
    progress = task.get("progress") if isinstance(task.get("progress"), dict) else {}
    return _seconds(task.get("attention_at")) or _seconds(progress.get("paused_at"))


def reduce_task(task):
    """One task as the portfolio keeps it, or None for a task that counts nowhere (todo, queued, scheduled, merging) and has no
    priority either (a project's priority is its open tasks' highest, so those with one are kept)."""
    if not isinstance(task, dict):
        return None
    status = task.get("status")
    priority = task.get("priority") if status != "done" and task.get("priority") in PRIORITIES else None
    if status not in COUNTED + ("done",) and priority is None:
        return None
    return {"ref": str(task.get("ref") or task.get("id") or "?"), "status": status, "title": _title(task), "priority": priority,
            "since": _since(task) if status in WAITING else None,
            "done_at": _seconds(task.get("done_at") or task.get("accepted_at")) if status == "done" else None}


def _counts(rows, now):
    c = {k: 0 for k in COUNT_KEYS}
    for r in rows:
        if r["status"] in ("needs", "failed"):
            c["needs_you"] += 1
        elif r["status"] == "ready":
            c["ready"] += 1
        elif r["status"] == "working":
            c["working"] += 1
        elif r["status"] == "done" and r["done_at"] is not None and 0 <= now - r["done_at"] <= WEEK_S:
            c["done_week"] += 1
    return c


def _space(space, name, role, local, answers, closed, now):
    """(entry, rows): one space as {space, name, role, state, reason, reopened_as, counts}, and its tasks' rows."""
    entry = {"space": space, "name": name, "role": role, "state": "ok", "reason": None, "reopened_as": None,
             "counts": {k: 0 for k in COUNT_KEYS}, "waiting": []}
    if closed and space in closed:
        state, twin, note = closed[space]
        entry.update(state=state, reopened_as=twin, reason=note)
        return entry, []
    if local is None:
        entry.update(state="unknown", reason="not answered")
        return entry, []
    machine = space.rpartition("/")[0]
    if machine != local:
        entry.update(state="away", reason="another machine")
        return entry, []
    if not answers["folders_of"](space):
        entry.update(state="unknown", reason="no folder known")
        return entry, []
    folders = answers["claim"](space)
    if not folders:
        entry["reason"] = "its folder is counted with another space"        # state stays ok: nothing is missing, it is not counted twice
        return entry, []
    rows = []
    for folder in folders:
        got, reason = answers["tasks"].get(folder, (None, "not asked"))
        if got is None:
            entry.update(state="unknown", reason=reason)
            return entry, []
        rows += got
    entry["counts"] = _counts(rows, now)
    return entry, [dict(r, space=name, machine=machine) for r in rows]


def _wait_of(row, now):
    return None if row["since"] is None else max(0, int(now - row["since"]))


def _waiting_list(rows, now):
    """The tasks that wait on the person, as the artifact lists them: blocked agents and failed first, then Ready; the oldest first (a task
    with no known age after the ones with one)."""
    out = [{"ref": r["ref"], "status": r["status"], "title": r["title"], "age_s": _wait_of(r, now), "space": r["space"],
            "machine": r["machine"]} for r in rows]
    out.sort(key=lambda w: (WAIT_ORDER[w["status"]] if w["status"] == "ready" else 0, w["age_s"] is None, -(w["age_s"] or 0), w["ref"]))
    return out


def _summary(spaces, rows, now):
    counts = {k: sum(s["counts"][k] for s in spaces) for k in COUNT_KEYS}
    waiting = _waiting_list([r for r in rows if r["status"] in WAITING], now)
    ages = [w["age_s"] for w in waiting if w["age_s"] is not None]
    return {"counts": counts, "oldest_wait_s": max(ages) if ages else None, "waiting": waiting,
            "unknown_spaces": sum(1 for s in spaces if s["state"] != "ok")}


def _priority(rows):
    """The highest priority of the tasks not done yet, None without one."""
    found = [PRIORITIES.index(r["priority"]) for r in rows if r["priority"]]
    return PRIORITIES[min(found)] if found else None


def _sort_key(p):
    c = p["counts"]
    return (-(c["needs_you"] + c["ready"]), -(p["oldest_wait_s"] or 0), p["slug"])


def collect(ctx, model, resolver, slugs, namer, closed=None):
    """The portfolio as data: {generated_at, machine, projects: [...sorted by what waits on the person], loose, totals}. `loose` is the
    one row of this machine's open spaces that belong to no project (None when the list of spaces is not known)."""
    now = ctx.now.timestamp()
    try:
        local = ctx.local_machine()
    except ExternalError:
        local = None
    chosen = [model.projects[s] for s in slugs]
    plan = []
    for p in chosen:
        spaces = []
        if p.lead is not None:
            spaces.append((p.lead, "lead" if not p.lead_tab else "member"))
        spaces += [(m, "member" if p.lead is not None else "space") for m in p.members if m != p.lead]
        plan.append((p, spaces))
    loose_spaces, loose_known = [], False
    held = {s for p in model.projects.values() for s in ([p.lead] if p.lead else []) + list(p.members)}
    if local is not None:
        try:
            loose_spaces = [(c, n) for c, n, _f in resolver.spaces() if c not in held and c.rpartition("/")[0] == local]
            loose_known = True
        except ExternalError:
            pass
    try:
        folders_of = resolver.folders_of
        wanted = {f for _p, spaces in plan for s, _r in spaces if local and s.rpartition("/")[0] == local for f in folders_of(s)}
        wanted |= {f for s, _n in loose_spaces for f in folders_of(s)}
    except ExternalError:
        folders_of, wanted = (lambda _s: []), set()
    tasks = read_folders(ctx.adapter, wanted, reduce_task)
    claimed = set()                  # a folder's tasks are counted once, for the first space that has the folder (spaces that share a folder
                                     # share its task list: counting it for each would double every number)

    def own_folders(space):
        mine = [f for f in folders_of(space) if f not in claimed]
        claimed.update(mine)
        return mine
    answers = {"folders_of": folders_of, "claim": own_folders, "tasks": tasks}
    projects = []
    for p, spaces in plan:
        entries, rows = [], []
        for s, role in spaces:
            entry, waiting = _space(s, namer(s), role, local, answers, closed, now)
            entries.append(entry)
            rows += waiting
        row = {"slug": p.slug, "title": p.title, "status": p.status, "spaces": entries, "priority": _priority(rows)}
        row.update(_summary(entries, rows, now))
        projects.append(row)
    projects.sort(key=_sort_key)
    loose = None
    if loose_known:
        entries, rows = [], []
        for s, name in loose_spaces:
            entry, waiting = _space(s, name, "space", local, answers, None, now)
            entries.append(entry)
            rows += waiting
        loose = {"spaces": entries}
        loose.update(_summary(entries, rows, now))
    parts = projects + ([loose] if loose else [])
    totals = {k: sum(p["counts"][k] for p in parts) for k in COUNT_KEYS}
    return {"generated_at": ctx.now.strftime("%Y-%m-%dT%H:%M:%SZ"), "machine": local, "projects": projects, "loose": loose, "totals": totals}


def age_words(seconds):
    """30 s → "now", 5 min, 3 h, 2 d: short, for a table cell; None → "age unknown"."""
    if seconds is None:
        return "age unknown"
    if seconds < 60:
        return "just now"
    if seconds < 3600:
        return "%d min" % (seconds // 60)
    if seconds < 86400:
        return "%d h" % (seconds // 3600)
    return "%d d" % (seconds // 86400)


def render(data):
    """The text of `hp portfolio`: one line per project, then what waits."""
    lines = []
    rows = [(p["title"], p) for p in data["projects"]] + ([("(no project)", data["loose"])] if data["loose"] else [])
    if not rows:
        return "no projects and no open spaces"
    width = max(len(n) for n, _p in rows)
    for name, p in rows:
        c = p["counts"]
        oldest = age_words(p["oldest_wait_s"]) if p["oldest_wait_s"] is not None else "-"
        note = "  (%d space%s not read)" % (p["unknown_spaces"], "" if p["unknown_spaces"] == 1 else "s") if p["unknown_spaces"] else ""
        lines.append("%-*s  needs-you %d, ready %d, working %d, done this week %d, oldest wait %s%s"
                     % (width, name, c["needs_you"], c["ready"], c["working"], c["done_week"], oldest, note))
        for w in p["waiting"]:
            lines.append("    %-10s %-9s %-11s %s  (%s)" % (w["ref"], WORDS[w["status"]], age_words(w["age_s"]), w["title"], w["space"]))
    return "\n".join(lines)
