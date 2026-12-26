"""Who a session is, told to it in one line (SF-186): its role or its name, its space, its project and who leads it; a task's
agent its task. The line comes with the start note of every session (the chat's SessionStart hook asks `herdr-task
_session-note`, assistant_settings.session_note).

The role is the one the window shows (core/roles.js; core/roles.cases.json holds both to one rule): Skepr's own from the labels and
the projects' file, else the one the person gave it in the window (Role… in its tab's menu, mods/menu-tasks/role.js), which is a
label on its terminal: OWN, with what the role is for in OWN_ABOUT. A label stays with its terminal through a restart of its agent,
Chat view and a restart of Herdr; mods/coordinator/restart.sh takes it to the terminal that takes over. A conversation resumed in
another terminal brings its role along by the ROLES file here.

A role given, changed or taken away while the session runs is told once by who_pass, as a setting that changed is."""

import hashlib
import json
import os
import re
import select
import sys
import unicodedata

from .base import addon_off, hc_json, HOME, now, run, STORE
from .settings import ASSISTANT_TEMPLATES, bare, read_settings
from .agents import agent_running
from .reactions import CARRY_ON
from . import leads, projects, revive

ASSISTANT, LEAD, WORKER, REVIEWER = "Assistant", "Lead", "Worker", "Reviewer"
BOTH = " · "
OWN, OWN_ABOUT = "herdr.own-role", "herdr.own-role.about"
MAX_ROLE, MAX_ABOUT, MAX_NAME = 40, 200, 80
# Which role of the person's it was told last, on its terminal: "<hash>:<role>", or "-" for none.
LABEL = "herdr.who"
# The conversation its last start note was for, on its terminal: a person's Codex session has no herdr.resume record to ask.
SESSION = "herdr.who.session"
# {session id: {"role", "about", "at" (its terminal), "seen" (ms)}}: the conversations with a role of the person's.
ROLES = os.path.join(STORE, ".roles.json")
KEEP = 200
JOINER = chr(0x200D)


# ---- the role (core/roles.js) -------------------------------------------------------------------

def clean(text, most):
    """One line, no control or invisible characters (a joiner inside an emoji stays), no < >, at most `most` characters."""
    kept = (c for c in str("" if text is None else text) if c == JOINER or unicodedata.category(c) != "Cf")
    plain = "".join(" " if c in "<>" or c.isspace() or unicodedata.category(c) == "Cc" else c for c in kept)
    return re.sub(" +", " ", plain).lstrip(" " + JOINER)[:most].rstrip(" " + JOINER)


def built_in(k, lead=False):
    """The role Skepr itself gives terminal k, or None. lead: it leads a project."""
    labels = k.get("labels") or {}
    role = labels.get("herdr.role")
    if role == "coordinator" or k.get("template") in ASSISTANT_TEMPLATES:
        return ASSISTANT + BOTH + LEAD if lead else ASSISTANT
    if role == "reviewer":
        return REVIEWER
    if lead:
        return LEAD
    return WORKER if not role and labels.get("herdr.task") else None


def own_role(k):
    """The role the person gave it, or None. A built-in role's word is none of theirs."""
    name = clean((k.get("labels") or {}).get(OWN), MAX_ROLE)
    words = {w.strip() for w in name.lower().split(BOTH.strip())}
    return None if not name or words & {r.lower() for r in (ASSISTANT, LEAD, WORKER, REVIEWER)} else name


def role_of(k, lead=False):
    return built_in(k, lead) or own_role(k)


def about_of(k):
    return clean((k.get("labels") or {}).get(OWN_ABOUT), MAX_ABOUT) if own_role(k) else ""


def mark(k):
    """What LABEL says once k knows its role of the person's."""
    role = own_role(k)
    return f"{hashlib.sha1(f'{role}{chr(10)}{about_of(k)}'.encode()).hexdigest()[:8]}:{role}" if role else "-"


# ---- its place ------------------------------------------------------------------------------------

def _word(text, most=MAX_NAME):
    return clean(text, most).replace('"', "'")


def space_of(k, cfg):
    """The space it works for: its terminal's label, its task's, else the one whose folder holds its folder."""
    from .reactions import space_of as by_label
    labels = k.get("labels") or {}
    if labels.get("herdr.task") and not any(labels.get(x) for x in ("herdr.space", "herdr.coordinator.space", "herdr.task.space")):
        t = revive.task_of(k)  # a reviewer: its task knows
        if t and t.get("space"):
            return bare(t["space"])
    return by_label(k, cfg)


def _names(d):
    return d["names"] if isinstance((d or {}).get("names"), dict) else {}


def space_at(where, d):
    """The space here that `where` ("<space> / <tab>") names, or None when none or several have that name. A session behind a chat
    has no herdr.space."""
    machine, found = (d or {}).get("machine"), {}
    for i, name in _names(d).items():
        own = i.rpartition("/")[0] in ("", machine)
        if own and isinstance(name, str) and projects._plain(name) and where.startswith(f"{projects._plain(name)} / "):
            found.setdefault(len(projects._plain(name)), set()).add(bare(i))
    best = found[max(found)] if found else ()
    return next(iter(best)) if len(best) == 1 else None


def plain_where(labels):
    return projects._plain(labels.get("where") or "")


def space_id(k, d, cfg):
    """The space terminal k is in."""
    labels = k.get("labels") or {}
    said = any(labels.get(x) for x in ("herdr.space", "herdr.coordinator.space", "herdr.task.space", "herdr.task"))
    return bare((None if said else space_at(plain_where(labels), d)) or space_of(k, cfg))


def space_name(space, d, cfg, machine=None):
    """What the screens call it, or None: never "~" (core/spaces.js spaceName)."""
    names = _names(d)
    own = (cfg.get("spaces") or {}).get(space)
    own = own if isinstance(own, dict) else {}
    name = _word(names.get(space) or names.get(f"{machine}/{bare(space)}") or own.get("name")) if space else ""
    return "Home" if name == "~" else name or None


def place_of(k, d, cfg):
    """Where it is: {"space", "tab" (the name given to its tab), "project", "lead" (who leads it, in words), "leads" (it does)}.
    d: projects.json (projects.read()) or None; cfg: Skepr's settings."""
    labels, machine = k.get("labels") or {}, (d or {}).get("machine")
    space = space_id(k, d, cfg)
    name = space_name(space, d, cfg, machine)
    # herdr-app keeps `where` ("<space> / <tab>") on the terminals it shows, as it calls them now.
    where = _word(labels.get("where"), 2 * MAX_NAME)
    if " / " in where:
        head = name if name and where.startswith(f"{name} / ") else where.partition(" / ")[0]
        name, tab = "Home" if head == "~" else head, where[len(head) + 3:]
    else:
        tab = ""
    if re.match(r"^tb(?=[a-f]*\d)[0-9a-f]+$", tab) or tab in ("Claude Code", "Codex"):
        tab = ""  # nobody's name for it (core/tab-names.js givenName)
    out = {"space": name, "tab": clean(tab, MAX_NAME) or None, "project": None, "lead": None, "leads": False}
    full = lambda i: i if "/" in i else f"{machine}/{i}"
    for slug, p in ((d or {}).get("projects") or {}).items() if space else ():
        if not isinstance(p, dict):
            continue
        lead = p["lead"] if isinstance(p.get("lead"), str) else ""
        m = projects.LEAD.match(lead)
        at = full(f"{m.group(1) + '/' if m.group(1) else ''}{m.group(2)}") if m else full(lead) if lead else None
        members = [full(x) for x in p.get("members") or [] if isinstance(x, str)] if isinstance(p.get("members"), list) else []
        if full(bare(space)) not in [at, *members]:
            continue
        home = space_name(at.split("/")[-1] if at.startswith(f"{machine}/") else at, d, cfg, at.split("/")[0]) if at else None
        if m:
            tabs, kept = [t for t in projects.lead_tabs(d, every=True) if t["slug"] == slug], leads.read()
            # once a session is the lead it may sit in any tab, so the tab it was picked in says nothing
            its = any(leads.bound(t, kept) for t in tabs)
            out["lead"] = ("its own session" if its else f'the tab "{_word(m.group(3))}"') + (f" in {home}" if home else "")
            out["leads"] = at == full(bare(space)) and leads.is_lead(k, tabs, kept)
        elif at:
            out["lead"] = f"the Assistant of {home}" if home else "its Assistant"
            out["leads"] = at == full(bare(space)) and built_in(k) == ASSISTANT
        out["project"] = _word(p.get("title")) or slug
        break
    return out


def line_of(k, at, ref=None):
    """The line, for terminal k at its place (place_of); ref: a task agent's task. "" when there is nothing to say of it."""
    role, base = role_of(k, at["leads"]), built_in(k, at["leads"])
    within = f" in {at['space']}" if at["space"] else ""
    project = f" (project {at['project']}" + (f"; its lead: {at['lead']}" if at["lead"] else "") + ")" if at["project"] else ""
    if base and base.startswith(ASSISTANT):
        head = "You are the Assistant" + (f" of {at['space']}" if at["space"] else "")
        return f"{head}, the lead of project {at['project']}." if at["leads"] else f"{head}{project}."
    if base == LEAD:
        return f"You are the Lead of project {at['project']}" + (f", in {at['space']}." if at["space"] else ".")
    helper = not base and bool((k.get("labels") or {}).get("herdr.task"))
    if base or (helper and not role):
        # the brief of a task's agent says the rest; who leads the project is its Assistant's to know
        project = f" (project {at['project']})" if at["project"] else ""
        return f"You are a {base or 'helper'}{within}{project}" + (f", on {ref}." if ref else ".")
    if role:
        about = about_of(k)
        return f"You are the {role}{within}{project}" + (f": {about}" + ("" if about[-1] in ".!?…" else ".") if about else ".")
    if at["tab"]:
        return f'You are the session "{at["tab"]}"{within}{project}.'
    return f"You are a session{within}{project}." if within or project else ""


# ---- the start note -------------------------------------------------------------------------------

def read_roles():
    try:
        with open(ROLES) as f:
            d = json.load(f)
    except (OSError, ValueError):
        return {}
    return {s: r for s, r in d.items() if isinstance(r, dict)} if isinstance(d, dict) else {}


def hook_session():
    """The conversation the SessionStart hook is for: Claude Code and Codex write it to the hook's stdin. Never waits long: run by
    hand, or by something that writes nothing, there is none."""
    try:
        fd = sys.stdin.fileno()
        if os.isatty(fd) or not select.select([fd], [], [], 0.2)[0]:
            return None
        sid = json.loads(os.read(fd, 65536)).get("session_id")
    except Exception:
        return None
    return sid if isinstance(sid, str) and re.match(r"^[\w-]{8,64}$", sid) else None


def start_note(terminal, k, session=None):
    """The line for a session that starts in terminal k, which is marked as told. A conversation new to this terminal gets the role it
    had in another, unless this terminal has one of its own. One already here doesn't (its context was compacted): the person may
    have taken its role away."""
    labels = k["labels"] = dict(k.get("labels") or {})
    had = read_roles().get(session) if session and not labels.get(OWN) and labels.get(SESSION) != session else None
    if had and had.get("at") != terminal and not built_in(k) and own_role({"labels": {OWN: had.get("role")}}):
        role, about = clean(had["role"], MAX_ROLE), clean(had.get("about"), MAX_ABOUT)
        if run(["hc", "label", terminal, f"{OWN}={role}", f"{OWN_ABOUT}={about}"]).returncode == 0:
            labels.update({OWN: role, OWN_ABOUT: about})
    leads.resumed(terminal, k, session)
    at = place_of(k, projects.read(), read_settings())
    run(["hc", "label", terminal, f"{LABEL}={'-' if built_in(k, at['leads']) else mark(k)}", f"{SESSION}={session or ''}"])
    return line_of(k, at, revive.task_ref(k))


# ---- while it runs --------------------------------------------------------------------------------

def notice(k, was, line):
    """The message for a running session whose role of the person's changed from `was` (LABEL's words) to what it is now."""
    role, old = own_role(k), was.partition(":")[2]
    if not role:
        words = f"The person took your role{f' ({old})' if old else ''} away: do your work without it."
    elif not old:
        words = "The person gave you a role."
    else:
        words = "What your role is for changed." if old == role else f"The person changed your role: you are no longer the {old}."
    value = role.replace("&", "&amp;").replace('"', "&quot;") if role else "none"
    return f'<herdr-setting name="role" value="{value}" scope="session">{words}{" " + line if line else ""} {CARRY_ON}</herdr-setting>'


def conversation(k):
    """The one in k: its herdr.resume record names it, else its start note's hook did."""
    return (revive.read_record(k) or {}).get("session") or (k.get("labels") or {}).get(SESSION)


def remember(roles, k, elsewhere=()):
    """Keeps the role of the conversation in k for a resume in another terminal. elsewhere: the other terminals it is open in."""
    session = conversation(k)
    if not session:
        return False
    have, role = roles.get(session), own_role(k)
    if not role:
        # taken away here; one it has elsewhere is that terminal's
        return bool(have and have.get("at") == k["address"] and roles.pop(session))
    want = {"role": role, "about": about_of(k), "at": k["address"]}
    if have and have.get("at") in elsewhere:
        want["at"] = have["at"]  # open in two tabs: the first keeps it, or each tick would write it anew
    if have and {x: have.get(x) for x in want} == want:
        return False
    roles[session] = {**want, "seen": now()}
    return True


def who_pass(report, quiet, every):
    """Tells each live Claude Code and Codex session here once that the person gave it a role, changed it or took it away since it was
    last told. every: the terminals' records revive_pass read in this tick, so nothing is asked again unless something changed.
    quiet: news_pass's {address: {turn, at}}, so a no-reply leaves a read chat read."""
    if addon_off("chat"):
        return
    from .news import news_send, READ
    from .sent import write_json
    roles, dirty, open_in = read_roles(), False, {}
    for k in every:
        if k.get("state") == "live" and own_role(k):
            open_in.setdefault(conversation(k), set()).add(k["address"])
    for k in every:
        app = (k.get("status") or {}).get("app") if isinstance(k.get("status"), dict) else None
        if k.get("state") != "live" or app not in ("claude-code", "codex") or built_in(k) or not agent_running(k):
            continue
        dirty = remember(roles, k, open_in.get(conversation(k), set()) - {k["address"]}) or dirty
        if ((k.get("labels") or {}).get(LABEL) or "-") == mark(k):
            continue
        k = hc_json("get", k["address"]) or {}
        labels = k.get("labels") or {}
        was, want = labels.get(LABEL), mark(k)
        if k.get("state") != "live" or (was or "-") == want or (was is None and not k.get("turn")):
            continue  # just started: its hook is about to tell it
        d, cfg = projects.read(), read_settings()
        at = place_of(k, d, cfg)
        if at["leads"]:
            continue  # it is the Lead, whatever its label says
        if not news_send(k["address"], notice(k, was or "-", line_of(k, at)), how="own", labels={LABEL: want}):
            continue  # busy with the person: next time
        report.setdefault("roles", []).append({"to": k["address"], "now": own_role(k)})
        if str(labels.get(READ)) == str(k.get("turn")) and k["address"] not in quiet:
            quiet[k["address"]] = {"turn": k.get("turn"), "at": now()}
    if dirty:
        last = sorted(roles.items(), key=lambda x: x[1].get("seen") or 0)[-KEEP:]
        write_json(ROLES, dict(last))
