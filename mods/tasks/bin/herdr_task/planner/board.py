"""A person's move on the board is a request (SF-66): Skepr carries it out, then the link keeps driving the card.

The column is Skepr's to set. A move is read by the columns' stateType (never their names) against the task's
state: a start and a send-back are done at once; accept, cancel, reopen and stop are only asked, on the task, for the
person to confirm in Skepr; anything else is moved back. The agent member's own moves are never requests. A planner
that can't say who moved a card (no "history" or no "member" ability) has every step asked, a start and a send-back
too. So has a move by an outsider, who may close or reopen the card they wrote: it is a question at most, their
comment never what to change, and a card they closed isn't opened again by itself.

Where the link only reads (writing.reads), the column is the people's: nothing puts a card back, and only a move that
is a step by itself asks for one (noticed).

On a code host (Planner.code_host, GitHub) every move is asked about (hosted), for nobody there says who made it, save
those the host itself makes with the task's own pull request (by_itself). A closed card is never opened without the
person's yes, and how it was closed is asked of the host: by the task's own pull request it is no question."""

from . import card, column_for, config, PlannerError, tasks, writing
from ..base import now
from ..outsiders import clean_name

HANDS_OFF = "skepr: hands off"  # the label that stops the link for a card; taking it off resumes
HANDS_OFF_TOO = (HANDS_OFF, "shepherdr: hands off")  # a board that has the label's name from before keeps it
# the task states each question still fits; a task changed to another in Skepr drops it
FITS = {"start": ("todo", "scheduled"), "accept": ("ready",), "sendback": ("ready",), "stop": ("queued", "running"), "reopen": ("done",),
        "cancel": ("todo", "scheduled", "queued", "running", "ready")}
FITS.update({k: FITS["cancel"] for k in ("closed", "opened", "moved")})
SHUT = ("completed", "canceled")
SLACK_MS = 120000  # a pull request's event this long before the card was last looked at may still be what moved it: clocks differ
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


def shut(info, column):
    """Whether a column holds closed cards."""
    return next((c["type"] for c in info["columns"] if c["id"] == column), None) in SHUT


def opened(entry):
    """The card is open: what was said of it while it was closed is over."""
    entry.pop("stay", None)
    entry.pop("merged", None)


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
    words = req.get("text") or f"{ASKS[req['kind']]} {entry['key']} was moved on the board" + by_words(req)
    data = {"kind": req["kind"], "key": entry["key"], "text": words, "at": now(), "to": req.get("to"), **({"choices": req["choices"]} if req.get("choices") else {})}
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


def own_pull(row):
    """(address, (its code's repository or None when not known, its branch)) of the task's pull request. Its agent may have opened it before Ready: seen on a look every few
    minutes, and until then only the branch tells."""
    return row.get("pr") or row.get("pr_seen"), (row.get("repo"), row["branch"]) if row.get("branch") else None


def by_itself(l, entry, row, column):
    """Whether the code host put the card there for the task's own pull request: opened, ready or opened again, In review;
    a draft again or closed unmerged, In progress. Each such event explains one move, and only one since the last look."""
    pull = own_pull(row) != (None, None) and l.client.pull(*own_pull(row), entry["issue"])
    if not pull or pull["column"] != column or pull["at"] <= entry.get("pull_at", 0) or pull["at"] < entry.get("seen_at", 0) - SLACK_MS:
        return False
    entry["pull_at"] = pull["at"]
    return True


def closing(entry, who, site):
    """How a card was closed, in words."""
    by = f"by pull request {who['pull']}" if who["pull"] else f"by {clean_name(who['by'])}{' (an outsider)' if who.get('outside') else ''}" if who["by"] else "by hand"
    return f"{entry['key']} was closed on {site} {by}"


def ask_closed(l, entry, row, said, was, to, outside=False):
    """A card closed while its task isn't finished: the work goes on, and the person says what becomes of the two."""
    state = state_of(row)
    going = {"ready": ("accept", "Accept"), "todo": ("go", "Keep the task"), "scheduled": ("go", "Keep the task")}.get(state, ("go", "Keep working"))
    stays = "" if going[0] == "accept" else f" {going[1]} leaves it closed."
    req = entry["request"] = {"kind": "closed", "back": was, "to": to, "at": now(), "since": now(), "by": "", "state": state, "said": said,
                              "text": f"{said}, and {entry['ref']} isn't {'accepted' if state == 'ready' else 'finished'}. What now?{stays}",
                              "choices": [{"id": i, "label": x} for i, x in (going, ("open", "Open the issue again"), ("cancel", "Cancel task"))],
                              **({"outside": True} if outside else {})}
    ask(l, entry, req)


def still_closed(l, entry, op):
    """The task is at work and its card is closed: opening it is the person's. Said once, and not where its own pull request
    closed it or the person left it closed."""
    row = row_of(l, entry)
    if not row or entry.get("request") or not op.get("again") and (entry.get("stay") or entry.get("merged")):
        return
    info = l.st["projects"][f"{l.service}:{entry['project']}"]
    to = next(c["type"] for c in info["columns"] if c["id"] == entry["column"])
    if not op.get("again"):
        return ask_closed(l, entry, row, f"{entry['key']} is closed on {config.label(l.service)}", entry["column"], to)
    req = entry["request"] = {"kind": "opened", "back": entry["column"], "to": to, "at": now(), "since": now(), "by": "", "text":
                              f"{entry['ref']} is open again, and {entry['key']} is still closed on {config.label(l.service)}. Open the issue too?"}
    ask(l, entry, req)


def held_closed(l, entry, phase):
    """Whether the card is closed and the person is asked what to do: its task goes on, and nothing is written till they say."""
    if (entry.get("request") or {}).get("kind") not in ("closed", "opened"):
        return False
    entry["phase"] = phase
    return True


def hosted(l, info, key, entry, item, was, row, phases):
    """A card of a code host is in a column Skepr did not set."""
    from .passes import drop
    m, state, column, req = review_of(l, entry), state_of(row), item["column"], entry.get("request")
    types, names = {c["id"]: c["type"] for c in info["columns"]}, {c["id"]: c["name"] for c in info["columns"]}
    site = config.label(l.service)
    if shut(info, column):
        if shut(info, was):
            return  # closed either way, and whatever was asked still is
        who = None if state == "done" else l.client.closed_by(entry["issue"], *own_pull(row))  # before anything is dropped: it may not answer
        drop(l, key, "move", "return")
        clear_request(l, entry)
        if not who or who["mine"]:
            entry["merged"] = True
            return
        stranger = not who["pull"] and bool(who["by"]) and outside(l, entry, who)
        return ask_closed(l, entry, row, closing(entry, {**who, "outside": stranger}, site), was, types.get(column), stranger)
    if shut(info, was):  # opened again
        drop(l, key, "move", "return")
        back = (req or {}).get("back")
        clear_request(l, entry)
        if state == "done":
            req = entry["request"] = {"kind": "reopen", "back": None, "to": "started", "at": now(), "since": now(), "by": "",
                                      "text": f"{entry['key']} was opened again on {site}. Reopen {entry['ref']}? Keep done leaves the issue open."}
            return ask(l, entry, req)
        goes = home(info, m, state, back or column, phases)
        if state not in ("todo", "scheduled") and column != goes:
            move_back(l, key, entry, goes)
        return
    goes = home(info, m, state, req["back"] if req else was, phases)
    if column == goes or req and column == req["back"]:
        drop(l, key, "move", "return")
        return clear_request(l, entry)
    planning = ("backlog", "unstarted")
    if not req and types.get(was) in planning and types.get(column) in planning:
        return  # planned there before the task started, and only seen now: what its start writes still goes
    own = by_itself(l, entry, row, column)
    drop(l, key, "move", "return")
    clear_request(l, entry)
    if own:
        if state == "ready":
            move_back(l, key, entry, goes)
        return
    if m.get("board") == "readonly":
        return move_back(l, key, entry, goes)
    reviewing = column_for(info, "review", m.get("review_column"))
    verdict = rule(state, types.get(column), column == reviewing != column_for(info, "working"))
    if verdict == "adopt":
        return
    req = entry["request"] = {"kind": "moved" if verdict == "back" else verdict, "back": goes, "to": types.get(column), "at": now(), "since": now(), "by": ""}
    if verdict == "back":
        req["text"] = f"{entry['key']} was moved to {names[column]} on {site}, and {entry['ref']} isn't there. Put it back to {names[goes]}?"
    ask(l, entry, req)


def answered(l, key, entry, row, answer, phases):
    """The person's answer to a question about a code host's card."""
    req, info = entry["request"], l.st["projects"][f"{l.service}:{entry['project']}"]
    clear_request(l, entry)
    from .passes import enqueue
    goes = home(info, review_of(l, entry), state_of(row), req["back"], phases)
    if req["kind"] in ("closed", "opened"):
        if answer == "open":
            enqueue(l, key, entry, "return", column=goes, reopen=True)
        else:
            entry["stay"] = True
    elif req["kind"] == "moved":
        if answer == "back":
            move_back(l, key, entry, goes)
    elif req["kind"] != "reopen" and not writing.reads(l, entry["project"]):  # not wanted: back to where the task is
        move_back(l, key, entry, goes)


def noticed(l, info, entry, item, was, row):
    """A move on a board the link only reads. The card isn't where the task is, so only where it went from and to counts: a
    card moved from Backlog to Todo beside a running task is no "stop it". Each step is asked, as a question by nobody."""
    m, state, column, req = review_of(l, entry), state_of(row), item["column"], entry.get("request")
    if req and column == req["back"]:  # put back by hand
        return clear_request(l, entry)
    types = {c["id"]: c["type"] for c in info["columns"]}
    reviewing = column_for(info, "review", m.get("review_column"))
    left, to, stranger = types.get(was), types.get(column), outside(l, entry, None)
    if l.code_host and state != "done":  # what its own pull request did is no question here either
        if to in SHUT and left not in SHUT and own_pull(row) != (None, None) and l.client.closed_by(entry["issue"], *own_pull(row))["mine"] or to not in SHUT and by_itself(l, entry, row, column):
            return clear_request(l, entry)
    verdict = rule(state, to, column == reviewing != column_for(info, "working"))
    if to in ("completed", "canceled"):  # closed before the work here is ready: is it still wanted?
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
    if writing.reads(l, entry["project"]):
        return noticed(l, info, entry, item, was, row)
    if l.code_host:
        return hosted(l, info, key, entry, item, was, row, phases)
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
            elif unanswered and req["kind"] == "closed" and req["state"] != state_of(row):
                ask_closed(l, entry, row, req["said"], req["back"], req["to"], bool(req.get("outside")))  # what can be answered changed
            elif l.code_host and req.get("asked") and (pending or {}).get("answer"):
                answered(l, key, entry, row, pending["answer"], phases)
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
