"""Telling a session something by its name (SF-201): herdr-task tell "the Designer in shop-site" "…" finds the session, works out the way the
Projects rules allow, sends the words and prints whom it told and how.

Finding: a link (session-link, "Copy link" in a session's menu, or picked from the chat's list) names one conversation; else its role, its
tab's name or its task, with or without its space. The nearest wins: the own space, then the own project, then the rest; two equally near
are named and nobody is told. The way comes from the add-on's own rules (hp route): straight, or through the Assistants, who hand the
very same words on with tell --pass <id>. Who got them answers with tell --answer <id>, straight back to the one who began it.

Who began a message, for whom it is and what the person wrote are never read from its text: they are in TOLD, which only this code writes,
and an id counts only for the sessions it was brought to. herdr-task told <id> prints it. TOLD holds what crosses to another machine
too: far.py hands the record over with the line.

The person's own words (--persons-words) are looked up in the caller's own session log: the exact words, in a message no other session
signed. What that can't see: a program that types into the chat as the person's keyboard does. docs/messages.md says so."""

import fcntl
import json
import os
import re
import secrets
import sys
import time
import unicodedata
from contextlib import contextmanager
from urllib.parse import quote, unquote

from . import directory as reach_map
from . import projects, revive, who
from .base import addon_off, Fail, hc_json, live_records, now, one_look, run, STORE, terminal, Unreachable
from .settings import bare, read_settings

TOLD = os.path.join(STORE, reach_map.TOLD_FILE)
KEEP_MS, MOST = 7 * 86400000, 300     # what TOLD remembers
ANSWER_MS = 3 * 3600000               # an answer goes straight back for this long (hp's reply_window_s when there is one)
PERSON_BACK_MS = 7 * 86400000         # how far back the person's words are looked for
THERE_S = 15                          # another machine's list of sessions
LINK = re.compile(r"\[[@#]?[^\]\n]*\]\((session|space|task):([^)\s]+)\)|\b(session):([^)\s]+)")
AGENTS = ("claude-code", "codex")
THE_ASSISTANT = "~assistant"          # a link's third part for a space's Assistant: it is that whatever its conversation


# What every session but a task's reviewer and helpers is told of all this, with its start note (assistant_settings.session_note).
NOTE = ('Other sessions: when the person asks you to pass on, tell or ask somebody something ("pass this to the designer", "ask the deployer"), run '
        '`herdr-task tell "<who, in their words, or the link they gave>" "<message>"` (`--via "<who>"` when they said through whom). It finds the '
        'session, takes the way the project allows and prints whom it told and how: say that to the person in one line, without addresses. When it '
        "refuses, do what it says would help, or say why in one line; don't try another way. A message with for=\"…\" is for somebody else: run its pass-on command, which sends "
        'the very words on, and neither do nor answer it. Answer a message only when you have something to say, with its answer command. When what '
        "you pass on needs the person's own word (a yes a session waits for, an order against somebody else's), add `--persons-words \"<their exact "
        'words to you>\"`: Skepr looks that message up and sends it along.')


def note_for(k):
    """NOTE, or "" for the ones who talk to nobody else: a task's reviewer and its helper agents."""
    base = who.built_in(k)
    return "" if base == who.REVIEWER or (not base and (k.get("labels") or {}).get("herdr.task")) else NOTE


# ---- the record -----------------------------------------------------------------------------------

@contextmanager
def _record():
    """TOLD under its lock, written back when it changed."""
    from .sent import write_json
    os.makedirs(STORE, exist_ok=True)
    with open(TOLD + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        d = _read()
        was = json.dumps(d, sort_keys=True)
        yield d
        if json.dumps(d, sort_keys=True) != was:
            fresh = sorted((x for x in d.items() if now() - x[1]["at"] < KEEP_MS), key=lambda x: x[1]["at"])[-MOST:]
            write_json(TOLD, dict(fresh))


def _read():
    d = reach_map.load(TOLD)
    good = lambda e: isinstance(e, dict) and isinstance(e.get("at"), (int, float)) and isinstance(e.get("to"), list) and \
        all(isinstance(e.get(x), dict) for x in ("origin", "goal"))
    return {i: e for i, e in d.items() if good(e)} if isinstance(d, dict) else {}


def arrived(entry, address):
    """far.py, on the machine a line for one of its agents came to: its record is kept here too, each end as hc names it from here."""
    from .far import _caller
    e = entry if isinstance(entry, dict) else {}
    if not (isinstance(e.get("id"), str) and re.fullmatch(r"[0-9a-f]{12}", e["id"]) and isinstance(e.get("at"), (int, float))
            and isinstance(e.get("text"), str) and all(isinstance(e.get(x), dict) for x in ("origin", "goal"))):
        return
    core = core_id()
    e = dict(e)
    for side in ("origin", "goal"):
        x = e[side] = dict(e[side])
        x["at"] = x.get("terminal") if x.get("core") == core or not x.get("terminal") else _caller(x)
    with _record() as d:
        had = d.get(e["id"]) or {}
        d[e["id"]] = {**e, "to": sorted({*had.get("to", []), address}), "passed": had.get("passed", {})}


def brought(id, me):
    """The record of this id when it was brought to this session, else a Fail."""
    e = _read().get(str(id))
    if not e or not me or at(me) not in e["to"]:
        raise Fail(f"No message {id} was brought to this session, so it can't be passed on or answered from here. Nothing was sent.")
    return e


def asker(id):
    """The address of who began a message, "" when no record here knows it."""
    return ((_read().get(str(id)) or {}).get("origin") or {}).get("at") or ""


# ---- the sessions ---------------------------------------------------------------------------------

def fold(text):
    return re.sub(r"[\W_]+", " ", unicodedata.normalize("NFKC", str(text or "")).casefold()).strip()


def core_id():
    from .far import _core
    return _core()


def is_agent(k):
    from .agents import agent_running
    app = (k.get("status") or {}).get("app") if isinstance(k.get("status"), dict) else None
    known = app in AGENTS or bool((k.get("labels") or {}).get("herdr.agent")) or who.built_in(k) == who.ASSISTANT
    return k.get("state") == "live" and known and agent_running(k)


def row_of(k, d, cfg):
    """What terminal k is, for finding and naming it. hidden: only by its link or address (a reviewer, a task's helper, one with no name)."""
    labels, place = k.get("labels") or {}, who.place_of(k, d, cfg)
    role, base, space = who.role_of(k, place["leads"]), who.built_in(k, place["leads"]), who.space_id(k, d, cfg)
    where, own = who.plain_where(labels), (cfg.get("spaces") or {}).get(space)
    raw = where.partition(" / ")[0] if " / " in where else who._names(d).get(space) or (own if isinstance(own, dict) else {}).get("name")
    return {"address": k["address"], "role": role, "tab": place["tab"], "space": place["space"], "space_id": space, "space_raw": raw or place["space"],
            "project": place["project"], "leads": bool(place["leads"]), "about": who.about_of(k), "ref": revive.task_ref(k), "task": labels.get("herdr.task"),
            "session": who.conversation(k), "kind": "assistant" if base and base.startswith(who.ASSISTANT) else "worker" if labels.get("herdr.task") else "tab",
            "hidden": base == who.REVIEWER or (not base and bool(labels.get("herdr.task"))) or not (role or place["tab"])}


def here():
    """Every agent session of this machine."""
    d, cfg = projects.read(), read_settings()
    with one_look():
        every = live_records() or [k for k in (hc_json("get", x["address"]) for x in (hc_json("ls") or {}).get("terminals") or []) if k]
        return [row_of(k, d, cfg) for k in every if is_agent(k)]


def _way_to(n):
    core = n["node"].get("core") or {}
    return {"machine": core.get("name"), "core": core.get("id"), "route": reach_map.route_text(n["route"]), "how": [x["how"] for x in n["route"]]}


def _project_of(canon, d, tab=None):
    """(its project's name, whether that tab, or with no tab its Assistant, leads it) of a space "<machine>/<id>", by the projects' file here."""
    for slug, p in ((d or {}).get("projects") or {}).items():
        if not isinstance(p, dict):
            continue
        full = lambda i: i if "/" in i else f"{d.get('machine')}/{i}"
        lead = p["lead"] if isinstance(p.get("lead"), str) else ""
        m = projects.LEAD.match(lead)
        home = full(f"{m.group(1) + '/' if m.group(1) else ''}{m.group(2)}") if m else full(lead) if lead else None
        if canon in [home, *[full(x) for x in p.get("members") or [] if isinstance(x, str)]]:
            return who._word(p.get("title")) or slug, canon == home and (projects._plain(m.group(3)) if m else None) == tab
    return None, False


def _assistants_of(n, d):
    """The Assistants of another machine, as the reach map has them."""
    way_, out = _way_to(n), []
    for a in n["node"].get("assistants") or []:
        project, leads = _project_of(f"{way_['machine']}/{a.get('space')}", d)
        out.append({"address": a["address"], "role": who.ASSISTANT + (who.BOTH + who.LEAD if leads else ""), "tab": None, "space": a.get("space_name"),
                    "space_id": a.get("space"), "space_raw": a.get("space_name"), "project": project, "leads": leads, "about": "", "ref": None, "task": None,
                    "session": None, "kind": "assistant", "hidden": False, **way_})
    return out


def reached():
    """The other machines the reach map knows: [{node, route, name}]."""
    from .machines import reach
    if addon_off("machines"):
        return []
    return [n for n in reach_map.nodes(reach()["graph"]) if n["route"]]


def there(n):
    """The sessions of another machine, asked of its own herdr-task; one that can't say (older, away) has its Assistants only."""
    from .far import hops
    d, way_ = projects.read(), _way_to(n)
    argv = hops([x["to"] for x in n["route"]], way_["how"], ["sh", "-c", 'exec "${0:-$HOME/.local/bin/herdr-task}" sessions --json',
                                                          os.environ.get("HERDR_TASK_REMOTE_BIN", "")], THERE_S)
    try:
        r = run(argv, timeout=THERE_S + 5)
        rows = json.loads(r.stdout) if r.returncode == 0 else None
    except Exception:  # noqa: BLE001 - its Assistants are known all the same
        rows = None
    if not isinstance(rows, list):
        return _assistants_of(n, d)
    out = []
    for x in rows:
        if isinstance(x, dict) and isinstance(x.get("address"), str) and "/" not in x["address"] and x.get("kind") in ("assistant", "worker", "tab"):
            project, leads = _project_of(f"{way_['machine']}/{x.get('space_id')}", d, x.get("tab") if x["kind"] == "tab" else None)
            out.append({**dict.fromkeys(("role", "tab", "space", "space_id", "space_raw", "project", "about", "ref", "task", "session", "leads", "hidden")), **x,
                        **({"project": project, "leads": leads and x["kind"] != "worker"} if d else {}), **way_})
    return out


def of_machine(wanted):
    """The sessions of the first machine wanted(node) says yes to, or None: none is reached."""
    n = next((n for n in reached() if wanted(n)), None)
    return there(n) if n else None


def named(machine):
    return lambda n: machine in (reach_map.route_text(n["route"]), (n["node"].get("core") or {}).get("name"))


def with_core(core):
    return lambda n: (n["node"].get("core") or {}).get("id") == core


def at(row):
    """Its address as hc takes it from here."""
    return f"{row['route']}/{row['address']}" if row.get("route") else row["address"]


def words(row):
    """A session as a sentence names it, with no address: "the Designer in shop-site"."""
    space, role = row.get("space"), row.get("role")
    within = f" in {space}" if space else ""
    if row.get("kind") == "assistant":
        return ("the Assistant" + (f" of {space}" if space else "")) + (", the project's lead" if row.get("leads") else "")
    if row.get("leads"):
        return "the project's lead" + within
    if row.get("ref"):
        return f"the {role or 'agent'} on {row['ref']}{within}"
    if role:
        return f"the {role}{within}"
    return f"the session \"{row['tab']}\"{within}" if row.get("tab") else f"a session{within}"


def cap(text):
    return text[:1].upper() + text[1:]


def title(row):
    """As a list and a link show it: "Designer · shop-site"."""
    name = row.get("role") or row.get("tab") or "Session"
    if row.get("ref"):
        name = f"{name} {row['ref']}"
    return re.sub(r"[\[\]()\n]", " ", f"{name} · {row['space']}" if row.get("space") else name)[:80].strip()


# ---- finding ----------------------------------------------------------------------------------------

ARTICLE = re.compile(r"^(?:the|a|an|my|our|your)\s+", re.I)
PLACE = re.compile(r"\s+(?:in|of|at|from|on|for)\s+|\s*[·/#@,]\s*", re.I)
PLACE_WORDS = re.compile(r"\s+(?:space|project)$|^(?:space|project)\s+", re.I)
WHAT_WORDS = re.compile(r"\s+(?:session|agent|chat|tab)$", re.I)
OWN_PLACE = ("this space", "my space", "our space", "here")
QUOTES = "\"'“”" + chr(96)


def forms(text):
    """[(name, place or None)]: the ways these words can be read, the whole first."""
    text = text.strip().strip(QUOTES).strip()
    out = [(text, None)] + [(text[:m.start()], text[m.end():]) for m in PLACE.finditer(text) if text[:m.start()].strip() and text[m.end():].strip()]
    m = re.match(r"^(.+?)['’]s\s+(.+)$", text)
    if m:
        out.append((m.group(2), m.group(1)))
    name_of = lambda name: WHAT_WORDS.sub("", ARTICLE.sub("", name.strip(QUOTES + "@# ")))
    place_of = lambda place: place.strip() if place.strip().casefold() in OWN_PLACE else PLACE_WORDS.sub("", ARTICLE.sub("", place.strip(QUOTES + "@# "))).strip()
    return [(name_of(n), place_of(p) if p else None) for n, p in out]


def ring(row, me):
    """How near a session is to the caller: 0 its own space, 1 its own project, 2 the rest."""
    if me and row.get("space_id") and row["space_id"] == me.get("space_id") and row.get("core") == me.get("core"):
        return 0
    return 1 if me and row.get("project") and row["project"] == me.get("project") else 2


def fits(row, name):
    """How well a session answers to this name: 0 its role or its task, 1 its tab's name, 2 all the words are in those; None: not."""
    n, role, tab, ref = fold(name), fold(row.get("role")), fold(row.get("tab")), fold(row.get("ref"))
    roles = {role} | ({"assistant", "coordinator"} if row["kind"] == "assistant" else set()) | \
        ({"lead", "project lead", "project s lead", "lead of the project"} if row.get("leads") else set())
    if n and (n in roles or n == ref):
        return 0
    if n and n == tab:
        return 1
    asked = set(n.split())
    return 2 if asked and asked <= set(f"{role} {tab} {ref}".split()) else None


def in_place(row, place, me):
    if place.casefold() in OWN_PLACE:
        return ring(row, me) == 0
    return bool(fold(place)) and fold(place) in [fold(row.get(x)) for x in ("space", "project", "ref", "machine", "space_id")]


def match(rows, text, me):
    """The sessions these words mean, all equally near."""
    best = {}
    for name, place in forms(text):
        for row in rows:
            if row.get("hidden") or (place is not None and not in_place(row, place, me)):
                continue
            how = fits(row, name)
            if how is None and place is None and row["kind"] == "assistant" and fold(name) and fold(name) == fold(row.get("space")):
                how = 1   # a space's name alone: its Assistant
            if how is not None:
                key = (how == 2, ring(row, me), how)
                best[at(row)] = min(best.get(at(row), key), key)
    top = min(best.values(), default=None)
    return [r for r in rows if best.get(at(r)) == top] if top else []


def near_words(rows, me):
    """Who is near, in words: the own space and project only (GOAL-2: nobody is told who else there is)."""
    near = [r for r in rows if not r.get("hidden") and ring(r, me) < 2 and at(r) != (at(me) if me else None)]
    said = [title(r) + (f" ({r['about']})" if r.get("about") else "") for r in sorted(near, key=lambda r: (ring(r, me), title(r)))]
    return ("Near you: " + "; ".join(said[:20]) + ". If one of them is clearly meant (in another language, say), run it again with that name.") \
        if said else "No other session is in your space or project."


def by_link(kind, target, rows):
    """(the one session a link means, what to add when it isn't the very same conversation)."""
    gone = lambda what: Fail(f"That session is gone: {what}. Nothing was sent.")
    away = Fail("That session is on a machine this one doesn't reach now. Nothing was sent.")
    if kind == "task":
        machine, _, ref = target.partition("?")[0].rpartition("/")
        rows = of_machine(named(machine)) if machine else rows
        if rows is None:
            raise away
        hit = next((r for r in rows if r.get("ref") == ref and not r.get("hidden")), None)
        if not hit:
            raise Fail(f"No agent works on {ref} now. Nothing was sent: tell the Assistant of its space instead.")
        return hit, None
    if kind == "space":
        machine, _, space = target.rpartition("/")
        tab, session = THE_ASSISTANT, None
        rows = of_machine(named(machine)) if machine else rows
    else:
        path, _, query = target.partition("?")
        parts = [unquote(x) for x in path.split("/")]
        if len(parts) != 3:
            raise Fail("That link is damaged: copy it again. Nothing was sent.")
        core, space, tab = parts
        session = next((unquote(x[2:]) for x in query.split("&") if x.startswith("c=")), None)
        rows = rows if core == core_id() else of_machine(with_core(core))
    if rows is None:
        raise away
    if tab == THE_ASSISTANT:
        hit = next((r for r in rows if r["kind"] == "assistant" and r["space_id"] == space), None)
        if not hit:
            raise gone("no Assistant runs in that space")
        return hit, None
    same = [r for r in rows if session and r.get("session") == session]
    hit = next((r for r in same if r["space_id"] == space and (r.get("tab") or "") == tab), None) or (same[0] if same else None)
    if hit:
        return hit, None
    left = [r for r in rows if tab and r["space_id"] == space and r["kind"] == "tab" and fold(r.get("tab")) == fold(tab)]
    if len(left) == 1:
        return left[0], "its tab holds another conversation now"
    raise gone("its conversation isn't open" + (f", and no agent is in its tab ({tab})" if tab else ""))


def find(text, me):
    """(the session, what to add in words or None) these words mean, else a Fail that says who fits, or who is there."""
    text = text.strip()
    if not text:
        raise Fail("Say whom: its role or name, with its space when you know it. Nothing was sent.")
    rows, link = here(), LINK.search(text)
    if link:
        hit = by_link(link.group(1) or link.group(3), link.group(2) or link.group(4), rows)
    elif re.fullmatch(r"(?:[\w.>-]+/)?t(?=[a-z]*\d)[0-9a-z]+", text):
        hit = by_address(text, rows), None
    else:
        hit = by_name(text, rows, me), None
    if me and at(hit[0]) == at(me):
        raise Fail("That is you. Nothing was sent.")
    return hit


def by_address(text, rows):
    machine, _, address = text.rpartition("/")
    row = next((r for r in (of_machine(named(machine)) or [] if machine else rows) if r["address"] == address), None)
    if not row:
        raise Fail("No agent session is there now. Name it by its role or its tab, or paste its link. Nothing was sent.")
    return row


def by_name(text, rows, me):
    others = [r for r in rows if not (me and at(r) == at(me))]
    hits = match(others, text, me)
    if not hits or ring(hits[0], me) == 2 or fits(hits[0], forms(text)[0][0]) == 2:
        # not here, or only far from the caller: the Assistants elsewhere are known at once; the other sessions of a machine are asked of it
        d, nodes, far = projects.read(), reached(), []
        for n in nodes:
            places = {fold(s.get("name")) for s in n["node"].get("spaces") or [] if isinstance(s, dict)} | {fold((n["node"].get("core") or {}).get("name"))}
            far += there(n) if any(p and fold(p) in places for _, p in forms(text)) else _assistants_of(n, d)
        hits = match(others + far, text, me)
        if not hits and nodes:
            far = [r for n in nodes for r in there(n)]
            hits = match(others + far, text, me)
        others = others + far
    if not hits:
        if me and match([me], text, me):
            raise Fail("That is you, and no other session fits. Nothing was sent.")
        raise Fail(f'No live session fits "{text}". Nothing was sent. {near_words(others, me)}')
    if len(hits) > 1 and me and me.get("project") and ring(hits[0], me) == 2:
        raise Fail(f'"{text}" fits no session in your space or project, only some outside it. Nothing was sent. {near_words(others, me)}')
    if len(hits) > 1:
        raise Fail(f'"{text}" fits {len(hits)} sessions equally: ' + "; ".join(_apart(r) for r in hits[:12]) + ". Nothing was sent: ask the person which one.")
    return hits[0]


def _apart(row):
    """A session told apart from another of the same name."""
    more = [f'tab "{row["tab"]}"' if row.get("tab") and fold(row["tab"]) != fold(row.get("role")) else None, row.get("about"),
            f"on {row['machine']}" if row.get("machine") else None, at(row)]
    return f"{words(row)} ({', '.join(x for x in more if x)})"


# ---- the way ------------------------------------------------------------------------------------------

def _party(row):
    """A session as hp names it."""
    if not row.get("route"):
        return row["address"]
    where = f"{row['machine']}/{row['space_id']}"
    return f"tab:{where}#{row['tab']}" if row["kind"] == "tab" and row.get("tab") else f"space:{where}"


def way(me, goal, relay=False):
    """Who gets the words of session me next and after, the last one goal. A Fail, before anything is sent, when the project rules allow none: whatever
    "enforcement" says, the command itself keeps to them. No add-on, no projects.json: straight. relay: these are somebody else's words, so me's own
    right to reply doesn't count."""
    if not me or not projects.here() or not os.path.exists(projects.projects_file()):
        return [goal]
    r = run([sys.executable, projects.hp_path(), "route", _party(me), _party(goal), "--json", *(["--relay"] if relay else [])], timeout=45)
    try:
        a = json.loads(r.stdout)
    except ValueError:
        a = None
    if not isinstance(a, dict) or "allowed" not in a:
        if ring(goal, me) == 0:
            return [goal]
        raise Fail(f"Who may write to whom can't be read now ({(r.stderr or r.stdout).strip()[-200:] or 'hp said nothing'}). Nothing was sent.")
    if a["allowed"]:
        return [*(_stop(x) for x in a["way"][:-1]), goal]
    if a.get("missing"):
        raise Fail(f"It would go through {' and '.join(a['missing'])}, which isn't running. Nothing was sent: ask the person to open it.")
    outside = me.get("project") and goal.get("project") != me["project"]
    raise Fail(("That session is outside your project, and only a link in the project's settings lets words out of it."
                if outside else f"The project rules don't let you write there: {a.get('why')}") +
               f" Nothing was sent. What would help: {a.get('hint') or 'ask the person'}. Tell the person so in one line; don't try another way.")


def _stop(x):
    """One of hp's stops as a session: here, or an Assistant on another machine."""
    row = {"address": bare(x["terminal"]), "role": who.ASSISTANT if x["kind"] == "assistant" else who.LEAD, "tab": x.get("tab"),
           "space": "Home" if x.get("space_name") == "~" else x.get("space_name"), "space_raw": x.get("space_name"), "space_id": bare(x["space"]),
           "project": None, "leads": x.get("lead"), "kind": x["kind"], "ref": None, "task": None, "session": None}
    if x.get("machine") in (None, (projects.read() or {}).get("machine")):
        return row
    n = next((n for n in reached() if (n["node"].get("core") or {}).get("name") == x["machine"]), None)
    if not n:
        raise Fail(f"It would go through {x['words']}, on a machine this one doesn't reach now. Nothing was sent.")
    return {**row, **_way_to(n)}


# ---- the message ----------------------------------------------------------------------------------------

def standing(o, to):
    """What the words of o are worth to session to: "assignment" down the line (the project's lead to anyone in it, a space's Assistant to the
    sessions of its own space), else "request"."""
    if o.get("leads"):
        return "assignment" if o.get("project") and o["project"] == to.get("project") else "request"
    down = o.get("kind") == "assistant" and ring(to, o) == 0 and to.get("kind") != "assistant" and not to.get("leads")
    return "assignment" if down else "request"


def esc(s):
    return re.sub(r"\s+", " ", str("" if s is None else s)).replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;").replace(">", "&gt;")


def inert(text):
    """A message's words with none of Skepr's own tags alive in them."""
    return re.sub(r"<(?=/?\s*(?:herdr-|hc\b|hp-))", "&lt;", text, flags=re.I)


def tag(attrs, text):
    return "<herdr-assistant " + " ".join(f'{x}="{esc(v)}"' for x, v in attrs.items()) + f">{text}</herdr-assistant>"


def message(entry, me, last, attrs):
    """The line as it is typed. Everything in its tag is from the record and the terminals, never from the text. attrs: signed()."""
    o, i = entry["origin"], entry["id"]
    more = {**attrs, "id": i}
    if o.get("at") != (at(me) if me else None):
        more["began"] = o["words"]
    if not last:
        more.update({"for": entry["goal"]["words"], "pass-on": f"herdr-task tell --pass {i}"})
    elif entry.get("answers"):
        more.update({"as": "answer", "to": entry["answers"], "answer": f"herdr-task tell --answer {i}"})
    else:
        more.update({"as": entry["as"], "answer": f"herdr-task tell --answer {i}"})
    p, said = entry.get("person"), ""
    if p:
        used = f' used-before="{len(p["used"])}"' if p.get("used") else ""
        said = f'\n<herdr-person-said at="{esc(p["when"])}" chat="{esc(p["chat"])}"{used}>\n{inert(p["words"])}\n</herdr-person-said>'
    return tag(more, inert(entry["text"]) + said)


def signed(me, to):
    """How the sender signs: from (its address as the receiver's machine names it), machine, space, can-reply, who."""
    from .machines import _path_back, core_name, reach
    who_ = {"space": (me or {}).get("space_raw") or "", "who": words(me) if me else "a shell of the person's"}
    if not to.get("route"):
        return {"from": at(me) if me else "", "machine": core_name(), "can-reply": "yes" if me else "no", **who_}
    graph = reach()["graph"]
    core = graph.get("core") or {}
    back = _path_back(graph, to["core"], core.get("id"))
    return {"from": f"{'>'.join(back) if back else core.get('name')}/{at(me) if me else ''}", "machine": core.get("name"),
            "can-reply": "yes" if back and me else "no", **who_}


def signature(me, to):
    """What tell-assistant's tag says of its sender besides: its space, who it is and what its words are worth there. {} when that isn't an agent's
    session (hp's news loop), or can't be said. to: a row of machines.directory()."""
    try:
        k = hc_json("get", me) if me else None
        if not k or not is_agent(k):
            return {}
        d = projects.read()
        row = row_of(k, d, read_settings())
        project, leads = _project_of(f"{to.get('machine')}/{to.get('space')}", d)
        goal = {"space_id": to.get("space"), "core": to.get("core") if to.get("route") else None, "project": project, "leads": leads, "kind": "assistant"}
        return {"space": row["space_raw"] or "", "who": words(row), "as": standing(row, goal)}
    except Exception:  # noqa: BLE001 - the message goes all the same
        return {}


def deliver(to, text, entry):
    """("sent" or "held", why it is held). A Fail when it can't go at all."""
    from .agents import status_word
    from .far import hand
    from .news import held_words, hold, send_or_hold
    if to.get("route"):
        got = hand(at(to), text, "news", hows=to["how"], told=entry)
    else:
        try:
            k = terminal(to["address"])
        except Unreachable as e:
            raise Fail(f"{e} Nothing was sent.") from None
        live = k and k.get("state") == "live"
        if live and status_word(k) == "blocked":
            hold(to["address"], text, "news")   # typed now, it would answer that question
            return "held", "it waits on a question or a permission; it goes once that is answered"
        got = send_or_hold(to["address"], text, "news") if live else None
    if not got:
        raise Fail(f"{cap(words(to))} has ended or didn't take it. Nothing was sent.")
    return got, held_words(at(to)) if got == "held" else None


def _side(row, core):
    """One end of a message, as the record keeps it."""
    return {"core": row.get("core") or core, "terminal": row["address"], "at": at(row), "words": words(row),
            **{x: row.get(x) for x in ("space", "space_id", "tab", "project", "leads", "kind", "session")}}


def bring(entry, me, stops, note=None, passed=False):
    """Sends the record's words to the first of stops, writes down that it did, and says so. passed: me passes them on, which counts once they went."""
    to, last = stops[0], len(stops) == 1
    before = _read().get(entry["id"])
    entry = {**entry, "to": sorted({*entry["to"], at(to)})}
    line = message(entry, me, last, signed(me, to))
    with _record() as d:   # before it is typed: the agent may act on it at once
        d[entry["id"]] = entry
    try:
        got, why = deliver(to, line, entry)
    except Fail:
        with _record() as d:   # it isn't there, so nobody may act on it
            d.pop(entry["id"], None)
            if before:
                d[entry["id"]] = before
        raise
    if passed:
        with _record() as d:
            if entry["id"] in d:
                d[entry["id"]]["passed"] = {**d[entry["id"]].get("passed", {}), at(me): words(to)}
    held = got == "held"
    if last:
        said = f"Held for {words(to)}: {why}." if held else f"Told {words(to)}, directly."
    else:
        said = (f"Held for {words(to)}: {why}. It goes on from there" if held else f"Sent through {words(to)}" +
                "".join(f", then {words(x)}" for x in stops[1:-1]) + ", on its way") + f" to {words(stops[-1])}, word for word."
    said += f" ({cap(note)}.)" if note else ""
    if entry.get("person"):
        said += f" The person's message went with it, checked: written {entry['person']['when']}."
    return {"id": entry["id"], "to": words(stops[-1]), "through": [words(x) for x in stops[:-1]], "held": held, "said": said}


# ---- the person's own words ------------------------------------------------------------------------------

# Blocks in a log's "user" line that aren't the person's typing: Skepr's own tags, and what the CLIs put there (core/chat-log.js INJECTED).
_BLOCK = (r"(?:herdr-[a-z-]+|hp-[a-z-]+|hc|system-reminder|task-notification|local-command-[a-z]+|command-[a-z]+|bash-[a-z]+|user-memory-input|"
          r"user-prompt-submit-hook|environment_context|user_instructions|user_shell_command|turn_aborted|subagent_notification|skill|INSTRUCTIONS)")
_ATTRS = r'(?:\s(?:"[^"]*"|[^>"])*)?'
FOREIGN = re.compile(rf"<({_BLOCK}){_ATTRS}(?<!/)>[\s\S]*?</\1\s*>|<{_BLOCK}{_ATTRS}/>", re.I)
OPEN_TAG = re.compile(rf"</?{_BLOCK}(?![\w-])|</?pasted_content|^\s*(?:Caveat: The messages below|Implement the following plan:|# AGENTS\.md instructions)", re.I)
PASTE = re.compile(r'<pasted_content\b(?:[^>]*?\bid="([^">]*)")?[^>]*>', re.I)
PASTE_END = re.compile(r'</pasted_content\b(?:[^>]*?\bid="([^">]*)")?[^>]*>', re.I)
LEFT_OUT = "[what was pasted in here is left out]"


def one_line(s):
    return " ".join(str(s).split())


def unpasted(text):
    """The words without what was pasted in. A paste ends at the last closing tag of its own id, or of all when none has it: what is pasted
    may hold such tags too. One without an end runs to the end of the message."""
    out, i = [], 0
    while True:
        m = PASTE.search(text, i)
        if not m:
            return "".join(out) + text[i:]
        ends = list(PASTE_END.finditer(text, m.end()))
        ends = [e for e in ends if m.group(1) and e.group(1) == m.group(1)] or ends
        out += [text[i:m.start()], f"\n{LEFT_OUT}\n"]
        if not ends:
            return "".join(out)
        i = ends[-1].end()


def typed(d):
    """A log line that may be the person's: its words, else None. One sent while the agent worked is an "attachment" in Claude Code's log."""
    from .ask import wrote
    a = d.get("attachment") if d.get("type") == "attachment" else None
    if isinstance(a, dict) and a.get("type") == "queued_command" and a.get("commandMode") in (None, "prompt"):
        if a.get("isMeta"):
            return None
        d = {**d, "type": "user", "origin": a.get("origin"), "message": {"content": a.get("prompt")}}
    origin = d.get("origin")
    if isinstance(origin, dict) and origin.get("kind") not in (None, "human"):
        return None
    return wrote(d)


def _starts(d):
    """What a log line says began there: "startup" or "resume" (the next message may be what the program was started with), "clear" (it ran
    already, so it isn't), else None."""
    if d.get("type") == "session_meta":   # Codex's: the conversation's first line
        return "startup"
    m = re.match(r"SessionStart:(startup|resume|fork|clear)", str((d.get("attachment") or {}).get("hookName") or "")) if isinstance(d.get("attachment"), dict) else None
    return m and {"fork": "resume"}.get(m.group(1), m.group(1))


def _given(k):
    """(whether another session or a task started this one, its command lines, whether the one now is known, whether that took up an earlier
    conversation). -c is that for Claude Code, but a setting for Codex, which has a word for it."""
    texts = lambda x: [str(y) for y in x] if isinstance(x, list) else []
    now_, first = texts((k.get("foreground") or {}).get("argv")), texts(k.get("argv"))
    kind = next(filter(None, map(revive.kind_of, now_[:3])), None)   # None: a shell in front hides it (fish -ic "codex …")
    codex = kind == "codex"
    back = any(x in ("resume", "fork") if codex else re.match(r"(--resume|-r|--continue|-c|--fork-session|--session|-s)(=|$)", x) for x in now_)
    return bool(k.get("parent") or (k.get("labels") or {}).get("herdr.task")), now_ + first, bool(kind), back


def _codex_log(log):
    """Whether a session's log is Codex's: by its first line."""
    try:
        with open(log, encoding="utf-8", errors="replace") as f:
            return json.loads(f.readline()).get("type") in ("session_meta", "event_msg", "response_item", "turn_context")
    except (OSError, ValueError, AttributeError):
        return False


def persons(k, quote_, log=None):
    """The person's message in this session's own log that holds exactly these words: {"words" (all of it but what was pasted in), "at" (ms)}. A
    Fail when there is none. Left out: what another session or Skepr sent, what was pasted in, the CLI's own lines, and the words a program was
    started with: the log shows those as typed, but whoever started it chose them."""
    from .agents import _ms, another_session, herdr_says, log_back
    from .sessions import session_of
    want = one_line(quote_)
    if not want:
        raise Fail("--persons-words needs the exact words the person wrote to you. Nothing was sent.")
    log = log or (revive.read_record(k) or {}).get("log") or session_of((k.get("foreground") or {}).get("pid") or "")[1]
    if not log or not os.path.exists(log):
        raise Fail("This session's own log can't be read, so the person's words can't be checked. Nothing was sent.")
    started, argv, known, resumed = _given(k)
    if started and _codex_log(log) and (resumed or not known):   # its log has no line where it was taken up again, so none tells what it was given then
        raise Fail("Another session or a task started this Codex, and it was resumed since, or may have been: its log doesn't tell the person's words from those it was "
                   "resumed with. Nothing was sent. Without --persons-words you can say it as your own words.")
    argv = [one_line(x) for x in argv]
    why, found, later = None, None, False   # later: the program was started again after the lines read now
    for d in log_back(log, 0):
        began = _starts(d)
        if began:
            if found:   # it is the first message since then: the person's when the command line of that very start is known, and it isn't on it
                if began == "clear" or (known and not started and not later and (began == "resume" or not resumed)):
                    return found
                why, found = "started", None
            later = later or began != "clear"
            continue
        text = typed(d)
        when = _ms(d.get("timestamp")) if d.get("timestamp") else None
        if text is None or when is None:
            continue
        if found:
            return found   # a message before it in the same run: it was no program's first
        if now() - when > PERSON_BACK_MS:
            break
        if want not in one_line(text):
            continue
        own = FOREIGN.sub(" ", unpasted(text))
        if another_session(text, []) or herdr_says(text) or OPEN_TAG.search(own):
            why = why or "others"
        elif not any(want in one_line(part) for part in own.split(LEFT_OUT)):
            why = why or ("pasted" if PASTE.search(text) else "others")
        elif any(words_ == x or (len(words_) >= 40 and words_ in x) for words_ in [one_line(text)] for x in argv):
            why = "started"
        else:
            found = {"words": own.strip(), "at": when}
    if found and known and not started and not resumed and not later:
        return found       # the first message of a chat that the person opened
    raise Fail({
        "started": "Those words are what this session was started with, and Skepr can't tell who chose them.",
        "others": "The person didn't write that in this chat: another session or a program put it there.",
        "pasted": "Those words are marked as pasted in, so they may be somebody else's. A long message of the person's can be marked so too: "
                  "ask them to say it in one short line."}.get("started" if found else why, "The person didn't write that in this chat in the last week, "
                                                              "or not in exactly these words.") +
               " Nothing was sent. Without --persons-words you can say it as your own words.")


def quoted(me, k, quote_):
    found = persons(k, quote_)
    used = [{"id": e["id"], "to": e["goal"]["words"], "at": e["at"]} for e in _read().values()
            if (e.get("person") or {}).get("at") == found["at"] and e["person"].get("words") == found["words"]]
    return {**found, "chat": words(me), "when": stamp(found["at"]), "used": used}


def stamp(ms):
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ms / 1000))


# ---- the commands -------------------------------------------------------------------------------------------

def caller():
    """(the caller's session, its hc record), or (None, None): a shell outside Herdr."""
    address = os.environ.get("HC_TERMINAL_ID")
    k = hc_json("get", address) if address else None
    return (row_of(k, projects.read(), read_settings()), k) if k else (None, None)


def new(text, me, goal, **more):
    if not text.strip():
        raise Fail("There is nothing to say. Nothing was sent.")
    core = core_id()
    began = _side(me, core) if me else {"core": core, "terminal": None, "at": None, "words": "a shell of the person's"}
    return {"id": secrets.token_hex(6), "at": now(), "text": text, "origin": began, "goal": _side(goal, core),
            "as": standing(me, goal) if me else "request", "to": [], "passed": {}, **more}


def tell(name, text, persons_words=None, via=None):
    me, k = caller()
    if persons_words is not None and not me:
        raise Fail("--persons-words is for a session: it is checked in that session's own chat. Nothing was sent.")
    goal, note = find(name, me)
    entry = new(text, me, goal)
    if via:
        middle, _ = find(via, me)
        stops = [*way(me, middle), *way(middle, goal, relay=True)] if at(middle) != at(goal) else way(me, goal)
    else:
        stops = way(me, goal)
    if persons_words is not None:
        entry["person"] = quoted(me, k, persons_words)
    return bring(entry, me, stops, note)


def now_at(side):
    """(where one end of a message is now, what to add): its terminal, else its conversation or its tab (a restart gives it another address)."""
    rows = here() if side.get("core") == core_id() else of_machine(with_core(side.get("core"))) or []
    row = next((r for r in rows if r["address"] == side.get("terminal") and r["space_id"] == side.get("space_id")
                and (not side.get("session") or not r.get("session") or r["session"] == side["session"])), None)
    if row:
        return row, None
    if side.get("leads") and side.get("kind") == "tab" and not any(side.get("session") and r.get("session") == side["session"] for r in rows):
        # a new conversation (/clear): whoever leads the project now, in whatever tab, and never a stranger in the lead's old one
        row = next((r for r in rows if r.get("leads") and r["kind"] == "tab" and (r["space_id"], r.get("project")) == (side.get("space_id"), side.get("project"))), None)
        if not row:
            raise Fail(f"{cap(side['words'])} is gone. Nothing was sent.")
        return row, "it is in another conversation now"
    try:
        return by_link("session", target_of(side), rows)
    except Fail:
        raise Fail(f"{cap(side['words'])} is gone. Nothing was sent.") from None


def pass_on(id):
    """The very words of a message brought here for somebody else, sent on under the name of who began it."""
    me, _ = caller()
    e = brought(id, me)
    if e["goal"]["at"] == at(me):
        raise Fail("That message is for you: do it or answer it. Nothing was sent.")
    if at(me) in e["passed"]:
        raise Fail(f"You passed it on already, to {e['passed'][at(me)]}. Nothing was sent again.")
    goal, note = now_at(e["goal"])
    return bring({**e, "goal": _side(goal, core_id())}, me, way(me, goal, relay=True), note, passed=True)


def answer(id, text):
    """Straight back to who began it: the record says that its words were brought here."""
    me, _ = caller()
    e = brought(id, me)
    if not e["origin"].get("terminal"):
        raise Fail("That came from a shell of the person's: answer in your own chat. Nothing was sent.")
    goal, note = now_at(e["origin"])
    window = ((projects.read() or {}).get("policy") or {}).get("reply_window_s")
    window = window * 1000 if isinstance(window, int) and not isinstance(window, bool) else ANSWER_MS
    stops = [goal] if now() - e["at"] <= window else way(me, goal)
    return bring(new(text, me, goal, answers=one_line(e["text"])[:80]), me, stops, note)


def cmd_tell(args):
    from .far import waiting_from_here
    from .machines import _timed, sandbox_blocks_hc, Slow, TELL_WAIT
    from .output import say
    parts = [x for x in (args.who, args.text) if x is not None]
    if (args.persons_words is not None or args.via) and (args.pass_on or args.answer):
        raise Fail("--persons-words and --via go with a message of your own. Nothing was sent.")
    if args.pass_on:
        if parts:
            raise Fail("--pass sends the words as they are, so it takes none. Nothing was sent.")
        go = lambda: pass_on(args.pass_on)
    elif args.answer:
        if len(parts) != 1:
            raise Fail('--answer takes your answer: herdr-task tell --answer <id> "…". Nothing was sent.')
        go = lambda: answer(args.answer, parts[0])
    else:
        if len(parts) != 2:
            raise Fail('Say whom and what: herdr-task tell "the Designer in shop-site" "…". Nothing was sent.')
        go = lambda: tell(parts[0], parts[1], args.persons_words, args.via)
    why = sandbox_blocks_hc()
    if why:
        raise Fail(f"Nothing was sent: {why}.")
    try:
        r = _timed(go, TELL_WAIT)
    except Slow:
        if waiting_from_here():
            return say(args, {"held": True}, "Held: no answer from that machine yet. It goes by itself once it answers, so don't send it again.")
        raise
    say(args, r, r["said"])


def cmd_told(args):
    """herdr-task told <id>: what Skepr itself wrote down of a message brought here, or begun here."""
    from .output import say
    me, e = os.environ.get("HC_TERMINAL_ID"), _read().get(args.id)
    if not e or (me and me not in e["to"] and me != e["origin"].get("at")):
        raise Fail(f"Skepr has no message {args.id} for this session: what a text says of itself is only a claim.")
    p = e.get("person")
    out = [f"{args.id}, {stamp(e['at'])}: begun by {e['origin']['words']}, for {e['goal']['words']} ({'answer' if e.get('answers') else e['as']})."]
    if p:
        out.append(f"The person wrote this to {p['chat']} at {p['when']}; it was found in that chat's log:")
        out += [f"  | {x}" for x in p["words"].split("\n")]
        out += [f"The same message of the person's went to {u['to']} before, {stamp(u['at'])}." for u in p.get("used") or []]
    else:
        out.append("It carries no words of the person's.")
    say(args, {**{x: e.get(x) for x in ("id", "at", "text", "as", "person")}, "origin": e["origin"]["words"], "goal": e["goal"]["words"]}, "\n".join(out))


# ---- links and lists ------------------------------------------------------------------------------------------

def target_of(side):
    third = THE_ASSISTANT if side.get("kind") == "assistant" else quote(side.get("tab") or "", safe="")
    return f"{side['core']}/{side.get('space_id') or '-'}/{third}" + (f"?c={quote(side['session'], safe='')}" if side.get("session") else "")


def link_of(row, core):
    """What a chat shows as a name and an agent reads as a target."""
    return f"[@{title(row)}](session:{target_of({**row, 'core': row.get('core') or core})})"


def cmd_link(args):
    print(link_of(by_address(args.terminal, here()), core_id()))


def cmd_sessions(args):
    """Every named session here: what one machine tells another. --list: what the chat's list offers, with the Assistants elsewhere."""
    rows = [r for r in here() if not r.get("hidden")]
    if args.list:
        core, d = core_id(), projects.read()
        rows += [a for n in reached() for a in _assistants_of(n, d)]
        names = [title(r) for r in rows]
        # two of one name are told apart: the box knows a picked session by it
        more = lambda r: re.sub(r"[\[\]()\n]", " ", r["tab"] if r.get("tab") and fold(r["tab"]) != fold(r.get("role")) else r.get("machine") or "")
        names = [f"{n[:50]}, {more(r)[:24]}" if names.count(n) > 1 and more(r) else n for n, r in zip(names, rows)]
        names = [f"{n}, {at(r)}" if names.count(n) > 1 else n for n, r in zip(names, rows)]
        rows = [{"title": n, "target": target_of({**r, "core": r.get("core") or core}),
                 **{x: r.get(x) for x in ("role", "tab", "space", "space_id", "project", "about", "ref", "kind", "machine")}, "address": at(r)} for n, r in zip(names, rows)]
    if args.json or args.list:
        print(json.dumps(rows))
        return
    for r in rows:
        print(title(r) + (f": {r['about']}" if r.get("about") else ""))
