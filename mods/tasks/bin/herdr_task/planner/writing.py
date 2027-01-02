"""Whether Skepr may write to a code host's repository now (SF-327), and the question when that changed.

A link there is written to once the person said so (config.board_of), and never where they said never. Who can read the
repository is looked at again right before each write and whenever the project is read: what was agreed to is the
visibility as it was when the person turned writing on. When it became public, or nobody can tell, nothing is sent, what
waits is kept in order, and one of its tasks asks. All of it is in the pass's state, under "places":
"<service>:<project>" -> {"at", "agreed", "never", "ask": {"machine", "folder", "ref", "at", "vis"}}."""

from . import card, config, PlannerError, tasks
from ..base import now

HOLDS = ("todo", "scheduled", "queued", "running", "ready")   # a finished task's row is not where a question is seen


def key_of(l, project):
    return f"{l.service}:{project}"


def mapping(l, project):
    return next((m for m in l.maps if m["project"] == project), {})


def place(l, project):
    return card.place_of(l.service, project, l.st["projects"].get(key_of(l, project)))


def record(l, project):
    """What the person agreed to for a repository. Turning writing on again by command starts it anew."""
    rec, told = l.st["places"].setdefault(key_of(l, project), {}), mapping(l, project).get("told") or {}
    if told and told.get("at", 0) > rec.get("at", 0):
        ask = rec.get("ask")
        rec.clear()
        rec.update(at=told["at"], agreed=told.get("as"), **({"ask": ask} if ask else {}))
    return rec


def never(l, project):
    """Whether nothing at all is written for a project: its cards are the people's then."""
    if not l.writes:
        return True
    return l.code_host and (mapping(l, project).get("board") == "never" or bool(record(l, project).get("never")))


def no_right(l, project):
    """Why this sign-in can't write there, in the planner's own words, or None."""
    info = l.st["projects"].get(key_of(l, project)) or {}
    return info.get("why_not") or "This sign-in may not write there." if l.code_host and info.get("may_write") is False else None


def forget(l, project):
    """Nothing is written there any more, so nothing waits to be."""
    l.st["outbox"] = [o for o in l.st["outbox"] if (o["service"], o["project"]) != (l.service, project)]


def reads(l, project):
    """Whether the link only looks at a project's cards now: a question whose answer would be a write is no use."""
    return never(l, project) or bool(no_right(l, project))


def exposed(l, project):
    """The visibility nobody agreed to ("public" or "unknown"), or None when writing may go on."""
    if not l.code_host or never(l, project) or not l.st["projects"].get(key_of(l, project)):
        return None
    rec, vis = record(l, project), place(l, project)["visibility"]
    if vis == "private" or not rec.get("agreed") and vis == "public":  # linked from where nobody could look: as it is found
        rec["agreed"] = vis
    return None if rec.get("agreed") == vis else vis


def words(l, project, vis):
    name = place(l, project)["name"]
    return (f"The repository {name} is public now: anyone can read it." if vis == "public" else f"{config.label(l.service)} doesn't say who can read {name} any more.")


def stopped(l, project):
    """Why nothing is sent to a project now, for the Plan and `planner status`, or None."""
    why = no_right(l, project)
    if why and not never(l, project):
        return f"{why} Nothing is written there."
    vis = exposed(l, project)
    if not vis:
        return None
    ask, host = record(l, project).get("ask"), config.label(l.service)
    return (f"Nothing is written to {place(l, project)['name']} until you answer{f' on ' + ask['ref'] if ask else ''}: " +
            ("it is public now, anyone can read it." if vis == "public" else f"{host} doesn't say who can read it any more."))


def row_at(l, ask):
    """(whether its list was read, the task a question was put on, finished or not)."""
    for i, m in enumerate(l.maps):
        if (l.machine(m), m["folder"]) == (ask["machine"], ask["folder"]):
            return i in l.rows, next((r for r in l.rows.get(i, []) if r["ref"] == ask["ref"]), None)
    return True, None


def settle(l, infos):
    """Reads the person's answer, puts the question where it is seen, and takes it back once it no longer counts."""
    if not l.code_host:
        return
    for project in infos:
        if project in l.lost:
            continue
        rec, vis = record(l, project), exposed(l, project)
        try:
            one(l, project, rec, vis)
        except PlannerError as e:
            l.error(key_of(l, project), e)
        why = stopped(l, project)
        info = l.st["projects"][key_of(l, project)]
        info.pop("stopped", None)
        if why:
            info["stopped"] = why


def one(l, project, rec, vis):
    ask = rec.get("ask")
    if ask:
        known, row = row_at(l, ask)
        if not known:
            return
        said = ((row or {}).get("planner") or {}).get("ask") or {}
        if said.get("kind") != "public" or said.get("at") != ask["at"]:
            rec.pop("ask")  # its task is gone, or asks something else now
            ask = None
        elif row["state"] not in HOLDS and not said.get("answer"):
            put(l, ask, None)  # finished: asked on another one
            rec.pop("ask")
        else:
            answer = said.get("answer") if ask["vis"] == vis else None
            if vis and not answer:
                return
            put(l, ask, None)
            rec.pop("ask")
            if answer == "write":
                rec["agreed"] = vis
                return
            if answer:
                rec["never"] = True
                forget(l, project)
                return
    if not vis:
        return
    at = where(l, project)
    if not at:
        return  # `planner status` and the Plan say it
    waits = sum(o["project"] == project and o["service"] == l.service for o in l.st["outbox"])
    text = (f"{words(l, project, vis)} Skepr stopped writing there" + (f", and {waits} change{'s wait' if waits > 1 else ' waits'}" if waits else "") +
            ". Go on setting the status of its issues? Only the status is ever written.")
    asked = {**at, "at": now(), "vis": vis}
    put(l, asked, {"kind": "public", "key": place(l, project)["name"], "text": text, "at": asked["at"]})
    rec["ask"] = asked


def where(l, project):
    """A task of the project's that asks nothing else: first one a write waits for, then one at work."""
    waiting, best = {o["ref"] for o in l.st["outbox"] if o["project"] == project}, None
    for e in l.st["issues"].values():
        if e["project"] != project or e.get("request") or not e.get("key"):
            continue
        at = {k: e[k] for k in ("machine", "folder", "ref")}
        row = row_at(l, at)[1]
        if not row or row["state"] not in HOLDS or (row.get("planner") or {}).get("ask"):
            continue
        rank = (e["ref"] not in waiting, -HOLDS.index(row["state"]))
        if best is None or rank < best[0]:
            best = (rank, at)
    return best and best[1]


def put(l, at, data):
    tasks.change(at["machine"], at["folder"], at["ref"], {"ask": data})
    row = row_at(l, at)[1]
    if row:
        planner = row.setdefault("planner", {})
        planner.pop("ask", None)
        if data:
            planner["ask"] = data
    l.st["rows"].pop(f"{at['machine'] or 'local'}:{at['folder']}", None)
