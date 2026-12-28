"""hp status (docs/projects/09b CLI-26): a compact, read-only picture of a project's spaces and their tasks.

Cheap by design (Q-30): one `list --folder` read per folder of a project's spaces (never `--all`: `commands.list_groups([folder])`, imported
from herdr_task, M5.5), the folders asked in parallel, each call with its own short limit (a thread given up on at the limit: an import
cannot be killed as a subprocess was). A call that fails or is too slow makes that space "unknown", never the command. Nothing here writes
a file or sends anything.
"""
from concurrent.futures import ThreadPoolExecutor

from hp import schema
from hp.adapter import ExternalError

COUNTED = ("needs", "ready", "working", "failed")          # the statuses of `herdr-task list` the picture counts
WORDS = {"needs": "needs-you", "ready": "ready", "working": "working", "failed": "failed"}
SHOWN_FIRST = ("needs", "failed", "ready", "working")      # the order the listed tasks come in
MAX_TASKS = 3                                              # tasks listed under a space
TITLE_MAX = 50
WORKERS = 8


def _title(task):
    text = " ".join(str(task.get("title") or "").split())
    return text if len(text) <= TITLE_MAX else text[:TITLE_MAX - 1].rstrip() + "…"


def _row(task):
    if isinstance(task, dict) and task.get("status") in COUNTED:
        return {"ref": str(task.get("ref") or task.get("id") or "?"), "status": task["status"], "title": _title(task)}
    return None


def read_folder(adapter, folder, reduce=_row):
    """(tasks, None) or (None, reason): the answer of one folder, reduced to what the picture shows. `reduce(task)` makes one row or None
    (`hp portfolio` brings its own: the same read, other fields)."""
    try:
        data = adapter.task_list_folder(folder)
    except ExternalError as e:
        return None, "timed out" if "timed out" in str(e) else "not answered"
    tasks = data.get("tasks") if isinstance(data, dict) else None
    if not isinstance(tasks, list):
        return None, "unexpected answer"
    rows = []
    for task in tasks:
        row = reduce(task)
        if row is not None:
            rows.append(row)
    return rows, None


def read_folders(adapter, folders, reduce=_row):
    """{folder: (rows, reason)} for every folder, asked at the same time."""
    folders = sorted(set(folders))
    if not folders:
        return {}
    with ThreadPoolExecutor(max_workers=min(WORKERS, len(folders))) as pool:
        return dict(zip(folders, pool.map(lambda f: read_folder(adapter, f, reduce), folders)))


def space_entry(space, name, role, local, resolver, answers, closed=None):
    """The data of one space: counts and a few tasks, or why they are unknown. `closed`: {space: (state, reopened_as, note)} of the
    project's spaces that are not open now (PC-27, PJ-44): state reopened (reopened_as is its name now), closed (note: the name-only
    offer, if any), ambiguous (note says why), away or unknown (cannot tell)."""
    entry = {"space": space, "name": name, "role": role, "state": "ok", "reason": None, "reopened_as": None,
             "counts": {k: 0 for k in COUNTED}, "tasks": []}
    if closed and space in closed:
        state, twin, note = closed[space]
        entry.update(state=state, reopened_as=twin, reason=note)
        return entry
    if local is None:
        entry.update(state="unknown", reason="not answered")
        return entry
    if space.rpartition("/")[0] != local:
        entry.update(state="away", reason="another machine")
        return entry
    folders = answers["folders_of"](space)
    if not folders:
        entry.update(state="unknown", reason="no folder known")
        return entry
    rows = []
    for folder in folders:
        got, reason = answers["tasks"].get(folder, (None, "not asked"))
        if got is None:
            entry.update(state="unknown", reason=reason)
            return entry
        rows += got
    for row in rows:
        entry["counts"][row["status"]] += 1
    rows.sort(key=lambda r: SHOWN_FIRST.index(r["status"]))
    entry["tasks"] = rows[:MAX_TASKS]
    return entry


def lead_entry(project, namer, tab_text):
    if project.lead is None:
        return None
    return {"kind": "tab" if project.lead_tab else "space", "space": project.lead, "name": namer(project.lead), "tab": project.lead_tab}


def news_entry(project, store, inbox):
    """The news state of a project with a lead: what waits, not what was said (NEWS-8, NEWS-20)."""
    if project.lead is None:
        return None
    if project.status != "active":
        return {"paused": True, "events_waiting": 0, "digests_in_inbox": 0}
    state = store.load(project.slug)
    return {"paused": False, "events_waiting": len(state.pending) if state else 0,
            "digests_in_inbox": len(inbox.load(project.slug)) if project.lead_tab else 0}


def collect(ctx, model, resolver, slugs, namer, store, inbox, closed=None):
    """The whole picture as data: [{slug, title, status, lead, news, spaces}] for `slugs` (a failure of one space is its own)."""
    try:
        local = ctx.local_machine()
    except ExternalError:          # which spaces are ours is unknown: every space is "unknown", the command still answers
        local = None
    chosen = [model.projects[s] for s in slugs]
    plan = []                  # (project, [(space, role)])
    for p in chosen:
        spaces = []
        if p.lead is not None:
            spaces.append((p.lead, "lead" if not p.lead_tab else "member"))
        spaces += [(m, "member" if p.lead is not None else "space") for m in p.members if m != p.lead]
        plan.append((p, spaces))
    try:
        folders_of = resolver.folders_of
        wanted = {f for _p, spaces in plan for s, _r in spaces if local and s.rpartition("/")[0] == local for f in folders_of(s)}
    except ExternalError:
        folders_of, wanted = (lambda _s: []), set()
    answers = {"folders_of": folders_of, "tasks": read_folders(ctx.adapter, wanted)}
    out = []
    for p, spaces in plan:
        out.append({"slug": p.slug, "title": p.title, "status": p.status, "lead": lead_entry(p, namer, None),
                    "news": news_entry(p, store, inbox),
                    "spaces": [space_entry(s, namer(s), r, local, resolver, answers, closed) for s, r in spaces]})
    return out


def _counts(entry):
    if entry["state"] == "reopened":
        return "reopened as %s (not written yet: hp project repair)" % entry["reopened_as"]
    if entry["state"] == "closed":
        return "closed (%s)" % entry["reason"] if entry["reason"] else "closed"
    if entry["state"] in ("ambiguous", "away"):
        return "%s (%s)" % (entry["state"], entry["reason"])
    if entry["state"] != "ok":
        return "unknown (%s)" % entry["reason"]
    c = entry["counts"]
    return ", ".join("%s %d" % (WORDS[k], c[k]) for k in COUNTED)


def render(projects):
    lines = []
    for p in projects:
        if schema.readable(p["slug"], p["title"]):
            name = p["slug"] if p["title"] == p["slug"] else '%s "%s"' % (p["slug"], p["title"])
        else:
            name = '"%s"' % schema.said_name(p["slug"], p["title"])
        lines.append('Project %s (%s)' % (name, p["status"]))
        lead = p["lead"]
        if lead is None:
            lines.append("  Lead: none yet (the project is only a group; nothing is restricted and no news is sent)")
        else:
            lines.append("  Lead: %s" % ('the person\'s own session in %s, picked in the tab "%s"' % (lead["name"], lead["tab"]) if lead["tab"] else "the Assistant of %s" % lead["name"]))
            news = p["news"]
            if news["paused"]:
                lines.append("  News: paused with the project")
            else:
                waiting = []
                if news["events_waiting"]:
                    waiting.append("%d event%s not sent yet" % (news["events_waiting"], "" if news["events_waiting"] == 1 else "s"))
                if news["digests_in_inbox"]:
                    waiting.append("%d digest%s in the lead tab's inbox" % (news["digests_in_inbox"], "" if news["digests_in_inbox"] == 1 else "s"))
                lines.append("  News: %s" % ("; ".join(waiting) or "nothing waiting"))
        if not p["spaces"]:
            lines.append("  (no spaces)")
        width = max([len(s["name"]) for s in p["spaces"]] + [1])
        for s in p["spaces"]:
            lines.append("  %-*s  %s%s" % (width, s["name"], _counts(s), "  (lead)" if s["role"] == "lead" else ""))
            for t in s["tasks"]:
                lines.append("      %-10s %-9s %s" % (t["ref"], WORDS[t["status"]], t["title"]))
    return "\n".join(lines)
