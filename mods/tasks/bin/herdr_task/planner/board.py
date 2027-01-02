"""A person's move on the board is a request (SF-66): Skepr carries it out, then the link keeps driving the card.

The column is Skepr's to set. A move is read by the columns' stateType (never their names) against the task's
state: a start and a send-back are done at once; accept, cancel, reopen and stop are only asked, on the task, for the
person to confirm in Skepr; anything else is moved back. The agent member's own moves are never requests. A planner
that can't say who moved a card (no "history" or no "member" ability) has every step asked, a start and a send-back
too. So has a move by an outsider, who may close or reopen the card they wrote: it is a question at most, their
comment never what to change, and a card they closed isn't opened again by itself.

Where the link only reads (Planner.writes), the column is the people's: nothing puts a card back, and only a move that
is a step by itself asks for one (noticed)."""

from . import card, column_for, PlannerError, tasks
from ..base import now
from ..outsiders import clean_name

HANDS_OFF = "skepr: hands off"  # the label that stops the link for a card; taking it off resumes
HANDS_OFF_TOO = (HANDS_OFF, "shepherdr: hands off")  # a board that has the label's name from before keeps it
# the task states each question still fits; a task changed to another in Skepr drops it
FITS = {"start": ("todo", "scheduled"), "accept": ("ready",), "sendback": ("ready",), "stop": ("queued", "running"), "reopen": ("done",),
        "cancel": ("todo", "scheduled", "queued", "running", "ready")}
SAY_MS = 120000   # a send-back waits this long for its comment before asking what to change
CONFIRM = ("accept", "cancel", "reopen", "stop")   # asked even when the link knows who moved the card
WAITING = "Waiting for confirmation in Skepr."
NOT_A_STEP = "Skepr sets this column: use Accept in Skepr, or move it to In Progress to start."
ASKS = {"start": "Start it from the planner?", "accept": "Accept from the planner?", "cancel": "Cancel from the planner?", "reopen": "Reopen from the planner?",
        "stop": "Stop it and put it back to To do?", "sendback": "Sent back from the planner: say what to change."}


def state_of(row):
    """The task's state as the card's rules read it: its agent's own turn after Ready is still Ready."""
    state = row.get("state")
    return "ready" if state == "running" and row.get("auto_back") else state


def rule(state, to, review):
    """What a move to a column of stateType `to` asks of a task in `state`; review: it is the review column (and that
    is not also the working one). "adopt": nothing to do, the card stays there; "back": not a step, moved back."""
    if state == "done":
        return "adopt" if to == "completed" else "reopen"
    if to == "canceled":
        return "cancel"
    if state in ("todo", "scheduled"):
        if to in ("backlog", "unstarted"):
            return "adopt"  # planning
        if to == "started" and not review:
            return "start"
    elif state in ("queued", "running"):
        if to in ("backlog", "unstarted"):
            return "stop"
    elif state == "ready":
        if to == "started" and not review:
            return "sendback"
        if to == "completed":
            return "accept"
    return "back"


def knows_who(l):
    """Whether a move can be told to be a person's and not the link's own: else nothing is done by itself."""
    return {"history", "member"} <= l.can


def review_of(l, entry):
    m = next((x for x in l.maps if x["project"] == entry["project"] and x["folder"] == entry["folder"]), {})
    return m


def home(info, m, state, was, phases):
    """The column the link keeps a task's card in; `was`: the one it was in (a task not started keeps its planning one)."""
    types = {c["id"]: c["type"] for c in info["columns"]}
    phase = phases.get(state)
    if phase == "done" and types.get(was) == "completed":
        return was
    if phase:
        return column_for(info, phase, m.get("review_column"))
    return was if types.get(was) in ("backlog", "unstarted") else column_for(info, "new")


def row_of(l, entry, fresh=False):
    """The task an entry links, or None when its list can't be read. fresh: another machine's list read now, since a
    move is judged by what the task is now, not a minute ago."""
    for i, m in enumerate(l.maps):
        if m["folder"] != entry["folder"] or l.machine(m) != entry["machine"]:
            continue
        if fresh and entry["machine"]:
            try:
                l.rows[i] = tasks.rows(entry["machine"], entry["folder"])
            except PlannerError as e:
                raise PlannerError(str(e), "machine")  # only this task waits, not the whole pass
        return next((r for r in l.rows.get(i, []) if r["ref"] == entry["ref"]), None)
    return None


def stale(l, entry):
    """Its list was just written: another machine's cached rows are read again."""
    l.st["rows"].pop(f"{entry['machine'] or 'local'}:{entry['folder']}", None)


def outside(l, entry, h):
    """Whether a move or a comment in the card's history is by somebody with no right to the project."""
    from .passes import place_known
    return card.by_outsider(place_known(l, entry["project"]), h)


def who(l, entry, column):
    """Who moved the card to `column`: (kind, name, when in ms, whether an outsider). Where the history can't say, a person (as before
    SF-66, any column the link did not set was one's)."""
    try:
        history = l.client.history(entry["issue"])
    except PlannerError as e:
        if e.kind == "offline" or lost(l, entry, e):
            raise
        history = []
    hit = next((h for h in history if h["type"] == "move" and h["to"] == column), None)
    if not hit:
        return "person", "", now(), outside(l, entry, None)
    name, at = hit["name"], hit["at"] or now()
    if hit["user"] and hit["user"] == l.st["agents"].get(l.service):
        return "agent", name, at, False
    return ("automation" if hit["automation"] or not hit["user"] else "person"), name, at, outside(l, entry, hit)


def lost(l, entry, e):
    """A 404 that means the whole board can't be read, not that this card is gone or that it keeps no history."""
    from .passes import board_lost
    return e.kind == "missing" and board_lost(l, entry["project"])


def comment_since(l, entry, since):
    """The newest words a person wrote on the card since `since`, else None."""
    mine = l.st["agents"].get(l.service)
    for h in l.client.history(entry["issue"]):
        if h["type"] == "comment" and h["user"] and h["user"] != mine and not h["automation"] and h["at"] >= since and h["body"].strip() \
                and not outside(l, entry, h):
            return h
    return None


def clear_request(l, entry):
    """Takes back what was asked (the card moved on, or it was answered)."""
    req = entry.get("request")
    if req and req.get("asked"):  # forgotten only once the task no longer says it
        tasks.change(entry["machine"], entry["folder"], entry["ref"], {"ask": None})
        stale(l, entry)
    entry.pop("request", None)


def by_words(req):
    if req.get("outside"):
        return f" by {clean_name(req['by'])} (an outsider)." if req.get("by") else ", and Skepr can't tell by whom."
    return f" by {req['by']}." if req.get("by") else "."


def closed_outside(l, entry, row, phase):
    """Whether an outsider closed the card and the person hasn't said yet what to do: the card stays closed while its task
    goes on, and "keep" will put it where the task is by then."""
    req = entry.get("request") or {}
    info = l.st["projects"].get(f"{l.service}:{entry['project']}")
    if not (req.get("outside") and req["kind"] == "cancel" and info) or ((row.get("planner") or {}).get("ask") or {}).get("answer"):
        return False
    entry["phase"], req["back"] = phase, column_for(info, phase, review_of(l, entry).get("review_column"))
    return True


def ask(l, entry, req):
    """Puts the request on its task, where it needs the person."""
    words = f"{ASKS[req['kind']]} {entry['key']} was moved on the board" + by_words(req)
    data = {"kind": req["kind"], "key": entry["key"], "text": words, "at": now(), "to": req.get("to")}
    tasks.change(entry["machine"], entry["folder"], entry["ref"], {"ask": data})
    req["asked"] = True
    row = row_of(l, entry)
    if row:
        row.setdefault("planner", {})["ask"] = data
    stale(l, entry)


def move_back(l, key, entry, column, words=None):
    """The card put back by the outbox, with one short comment."""
    from .passes import drop, enqueue
    drop(l, key, "move", "return")
    if column is not None:
        enqueue(l, key, entry, "return", column=column)
    if words:
        enqueue(l, key, entry, "comment", text=words)


def noticed(l, info, entry, item, was, row):
    """A move on a board the link only reads. The card isn't where the task is, so only where it went from and to counts: a
    card moved from Backlog to Todo beside a running task is no "stop it". Each step is asked, as a question by nobody."""
    m, state, column, req = review_of(l, entry), state_of(row), item["column"], entry.get("request")
    if req and column == req["back"]:  # put back by hand
        return clear_request(l, entry)
    types = {c["id"]: c["type"] for c in info["columns"]}
    reviewing = column_for(info, "review", m.get("review_column"))
    left, to, stranger = types.get(was), types.get(column), outside(l, entry, None)
    verdict = rule(state, to, column == reviewing != column_for(info, "working"))
    if stranger and to in ("completed", "canceled"):  # its author may have closed it: a wish at most
        verdict = "adopt" if state == "done" else verdict if verdict == "accept" else "cancel"
    if (verdict == "start" and left == "started" or verdict == "stop" and left != "started" or verdict == "sendback" and was != reviewing
            or verdict == "reopen" and left not in ("completed", "canceled")):
        verdict = "adopt"
    clear_request(l, entry)
    if verdict in ("adopt", "back") or m.get("board") == "readonly":
        return
    req = entry["request"] = {"kind": verdict, "back": (req or {}).get("back") or was, "to": to, "at": now(), "since": now(), "by": "",
                              **({"outside": True} if stranger else {})}
    ask(l, entry, req)


def moved(l, info, key, entry, item, was, phases):
    """The card is in a column the link did not set. Only the column it is in now counts, however often it moved."""
    from .passes import drop
    row = row_of(l, entry, fresh=True)
    if not row:
        raise PlannerError(f"{entry['ref']}: its task can't be read now.", "machine")
    if not l.writes:
        return noticed(l, info, entry, item, was, row)
    m, state, column = review_of(l, entry), state_of(row), item["column"]
    req = entry.get("request")
    goes = home(info, m, state, req["back"] if req else was, phases)
    if (req and column == req["back"]) or column == goes:
        drop(l, key, "move", "return")
        clear_request(l, entry)
        return
    knows = knows_who(l)
    by, name, at, stranger = who(l, entry, column) if knows else ("person", "", now(), outside(l, entry, None))
    # only now: a read that failed above leaves what waits to be sent as it was
    drop(l, key, "move", "return")  # the person's wins over the link's own pending move
    if by == "agent":
        clear_request(l, entry)
        return move_back(l, key, entry, goes)
    types = {c["id"]: c["type"] for c in info["columns"]}
    closing = stranger and types.get(column) in ("completed", "canceled")
    if by == "automation" and not closing:
        clear_request(l, entry)
        return move_back(l, key, entry, goes, f"Moved back: {name or 'a planner automation'} is an automation, and "
                                              "Skepr sets this column.")
    if m.get("board") == "readonly" and not closing:
        clear_request(l, entry)
        return move_back(l, key, entry, goes, NOT_A_STEP)
    reviewing = column_for(info, "review", m.get("review_column"))
    verdict = rule(state, types.get(column), column == reviewing != column_for(info, "working"))
    if closing:  # never opened again, or taken as more than a wish, by itself
        verdict = "adopt" if state == "done" else verdict if verdict == "accept" and not knows else "cancel"
    sure = knows and not stranger
    clear_request(l, entry)
    if verdict == "back":
        move_back(l, key, entry, goes, NOT_A_STEP)
    elif verdict == "start" and sure:
        start(l, key, entry, row, goes)
    elif verdict != "adopt":
        req = entry["request"] = {"kind": verdict, "back": goes, "to": types.get(column), "at": now(), "since": at, "by": name, **({"outside": True} if stranger else {})}
        # a send-back with no comments to wait for asks at once: nothing else would
        if verdict in CONFIRM or not sure or (verdict == "sendback" and "comments" not in l.can):
            from .passes import enqueue
            ask(l, entry, req)
            enqueue(l, key, entry, "comment", text=WAITING)


def start(l, key, entry, row, goes):
    """herdr-task start: it queues what has to wait, and the card stays in the started column either way."""
    try:
        space = [f"--space={row['space']}"] if row.get("space") else []  # else the repo's own space, as `start` finds it
        said = tasks.act(entry["machine"], entry["folder"], ["start", entry["ref"], *space])
    except PlannerError as e:
        if e.kind != "running":  # "running": a slow machine is still at it, so nothing is taken back
            move_back(l, key, entry, goes)
            tasks.change(entry["machine"], entry["folder"], entry["ref"], {"note": f"Couldn't start it from the plan: {e}"})
            l.error(entry["key"], e)
            return
        said = {}
    row["state"] = "queued" if said.get("queued") else "running"
    stale(l, entry)
    l.said.setdefault("started", []).append(entry["ref"])


def back_to_new(l, key, entry):
    """A task that is To do again takes its card out of a started or finished column."""
    info = l.st["projects"].get(f"{l.service}:{entry['project']}")
    types = {c["id"]: c["type"] for c in (info or {}).get("columns", [])}
    if info and types.get(entry["column"]) not in ("backlog", "unstarted"):
        move_back(l, key, entry, column_for(info, "new"))


def settle(l, phases):
    """What became of the requests that wait: a send-back's comment arrived, or the person answered in Skepr."""
    for key, entry in list(l.st["issues"].items()):
        req = entry.get("request")
        if not req or not l.mine(key) or entry.get("off") or entry["project"] in l.lost:
            continue
        try:
            row = row_of(l, entry)
            if not row:
                continue
            pending = (row.get("planner") or {}).get("ask")
            unanswered = not req.get("asked") or (pending and not pending.get("answer"))
            if unanswered and state_of(row) not in FITS[req["kind"]]:
                clear_request(l, entry)  # it moved on here: push() never says To do or Scheduled
                if state_of(row) in ("todo", "scheduled"):
                    back_to_new(l, key, entry)
            elif req.get("asked") and (pending or {}).get("answer") == "keep":
                clear_request(l, entry)
                move_back(l, key, entry, req["back"])
            elif req.get("asked") and not pending:
                # answered by doing it: a task put back to To do takes its card with it
                entry.pop("request")
                if req["kind"] in ("reopen", "stop") and state_of(row) == "todo":
                    back_to_new(l, key, entry)
            elif req["kind"] == "sendback" and knows_who(l) and "comments" in l.can:
                try:
                    said = comment_since(l, entry, req["since"])
                except PlannerError as e:
                    if e.kind == "offline" or lost(l, entry, e):
                        raise
                    said = None  # its history can't be read: ask for the words here
                if said:
                    send_back(l, key, entry, said)
                elif not req.get("asked") and now() - req["at"] >= SAY_MS:
                    ask(l, entry, req)
        except PlannerError as e:
            l.error(entry["key"], e)


def send_back(l, key, entry, said):
    """The card's newest comment is what to change: the task goes back to its agent with it."""
    by = said["name"] or "someone"
    words = f"{entry['key']} was sent back from the plan. {by} wrote there:\n\n{said['body'].strip()}"
    try:
        tasks.act(entry["machine"], entry["folder"], ["plan", entry["ref"], "--confirm", "--from-link", f"--note={words}"])
    except PlannerError as e:
        if e.kind == "running":  # the words are on their way there: never asked for again
            entry.pop("request", None)
            stale(l, entry)
            return
        req = entry["request"]
        req["since"] = said["at"] + 1  # that comment was tried: the person says it again, or answers on the task
        if not req.get("asked"):
            ask(l, entry, req)
        l.error(entry["key"], e)
        return
    entry.pop("request", None)
    stale(l, entry)
