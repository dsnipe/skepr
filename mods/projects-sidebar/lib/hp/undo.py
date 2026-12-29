"""hp project undo (docs/projects/09-spec.md PC-15, PC-32..PC-35): what one change did, kept beside the backups, and taking it back in the
file as it is now, so that what was changed since stays.

A record is one file of DATA/backups/changes/: the projects a change touched as they were before and after it, the names and folders of
their spaces, and the session that led (projects.json does not have it: hp/leads.py). The pure half is on top; the files are below."""
import copy
import json
import os
import re

from hp import schema, stale
from hp.fsutil import atomic_write
from hp.projectops import Doc, Refused, norm

KEPT = 20                                                   # records kept of each project: its newest
RECORD_RE = re.compile(r"^\d{8}\.json$")
KEYS = {"about", "each", "folders", "leads", "machine", "name", "names", "order", "command", "action"}
FIELDS = {"icon": "its icon", "notes_dir": "its notes folder", "policy": "its news setting", "links": "its links"}
PICK_AGAIN = "pick a lead again (Choose a lead… in its menu)"


# ---- a record ----------------------------------------------------------------------------------

def name_of(action, title, key=None, space=None):
    """What an undo calls a change: "rename", "delete Project A", "add notes". `title`: the project's; `key`: the setting; `space`: its name."""
    if action == "set":
        return {"color": "colour", "notes_dir": "notes folder", "policy.news_nudge": "news setting"}.get(key, key)
    if action in ("add", "remove") and space:
        return "%s %s" % (action, space)
    return {"new": "new project", "delete": "delete %s" % title, "lead": "lead change"}.get(action, action)


def touched(before, after):
    """The ids of the projects that differ between two Docs, those of `before` first."""
    old, new = before.projects(), after.projects()
    return [s for s in list(old) + [s for s in new if s not in old] if old.get(s) != new.get(s)]


def make(before, after, command, action, name=None, also=(), about=None):
    """The record of a change from the Doc `before` to the Doc `after`. `also`: ids to keep though the file says the same of them (another
    session of the same tab leads now). `about`: the id of the project the command was for; `name` is what the change is called there
    (called: what it is in another one)."""
    old, new = before.projects(), after.projects()
    slugs = touched(before, after)
    slugs += [s for s in also if s not in slugs]
    ids = {c for doc, all_ in ((before, old), (after, new)) for s in slugs if s in all_ for c in stale.references(doc, s)}
    tables = {key: {ref: value for doc in (after, before) for ref, value in (doc.data.get(key) or {}).items() if doc.canon(ref) in ids}
              for key in ("names", "folders")}
    return {"version": 1, "command": command, "action": action, "name": name or command, "about": about if about in slugs else slugs[0] if slugs else None,
            "each": action == "repair", "order": list(old),
            "projects": {s: {"before": copy.deepcopy(old.get(s)), "after": copy.deepcopy(new.get(s))} for s in slugs},
            "leads": {}, "machine": before.machine, **tables}


def called(record, slug, title, name):
    """What the change is called in project `slug`: its name where the command was for it, and "move shop-api to Blog" in one that lost a
    space to it. `title`: an id to its title now; `name`: a space's canonical id to its name."""
    about, part = record["about"], record["projects"][slug]
    if slug == about or record["each"] or part["before"] is None or about not in record["projects"]:
        return record["name"]
    doc = Doc({"version": 1, "projects": {"b": part["before"], "a": part["after"] or {}}}, record["machine"])
    lost = [name(c) for c in doc.spaces("b") if c not in doc.spaces("a")]
    return "move %s to %s" % (and_(lost), title(about)) if lost else record["name"]


def identity(record):
    """What names one change: its record's file and time. None without a record of its own (an older copy of the whole file)."""
    return "%s %s" % (record["file"], record.get("ts")) if record.get("file") else None


def title_of(record, slug):
    part = record["projects"][slug]
    return (part["after"] or part["before"]).get("title", slug)


def deleted(doc, records):
    """{id: title} of the projects that are gone from the file and have a change to take back, the newest record's word."""
    found = {}
    for record in records:                                  # newest first
        for slug in record["projects"]:
            if slug not in doc.projects():
                found.setdefault(slug, title_of(record, slug))
    return found


MADE = "make it a project"      # `new --from-space`: what undo calls it (SF-247)


def made_by(records, doc, slug):
    """The record of the "make it a project" that is still the last change of `slug` (nothing since), else None: the name typed right
    after it is part of the same step."""
    record = next((r for r in records if slug in r["projects"]), None)
    if record and record["name"] == MADE and record["projects"][slug]["after"] == doc.projects().get(slug):
        return record
    return None


def held_ids(gone, title):
    """{id: title} of the ids a new project called `title` may not get: a deleted project comes back under its own id (its colour hangs on
    it). A new one of the same name may have it: undo then goes back through both."""
    return {s: t for s, t in gone.items() if schema.fold_name(t) != schema.fold_name(title)}


def find(doc, records, text):
    """The id of the project `text` names, of those in the file and the deleted ones together, by the rule of every command (PC-1): a deleted
    title wins over an id nobody sees. Of several with one name: the one in the file, else the one deleted last."""
    gone, live = deleted(doc, records), doc.titles()
    titles = dict(gone, **live)
    hits = schema.match_projects(norm(text), titles)
    here = [s for s in hits if s in live]
    if len(here) > 1:
        return doc.find_slug(text)                          # refused there, with the ids
    if len({schema.fold_name(titles[s]) for s in hits}) > 1:
        raise Refused('"%s" is ambiguous: %s. Type the title of the one you mean exactly' % (
            norm(text), "; ".join(titles[s] + ("" if s in live else " (deleted)") for s in here + [s for s in hits if s in gone])))
    if hits:
        return (here or hits)[0]
    raise Refused("no project %r to undo a change of (the projects: %s%s)" % (
        norm(text), ", ".join(sorted(doc.titles().values())) or "none", "; deleted: %s" % ", ".join(sorted(gone.values())) if gone else ""))


# ---- taking a change back ------------------------------------------------------------------------

class Taken:
    """What taking a record back does: `doc` (the file as it will be), `slugs` (whose part goes), the plan's lines and the leads."""

    def __init__(self, doc, slugs):
        self.doc, self.slugs = doc, slugs
        self.back, self.gone, self.stays = {}, {}, []       # {id: words}, {id: words}, sentences without their full stop
        self.leads = []                                     # the ids whose lead is as before the change


def parts_of(record, slug):
    """Whose part an undo in project `slug` takes back: a space that moved goes back in both projects at once; a repair of every project
    changed each on its own."""
    return [slug] if slug and record["each"] else list(record["projects"])


def settled(doc, record, slugs):
    """True when everything the change changed already is as before it (put back by hand, or a write that never came to pass), whatever else
    was changed since."""
    def back(now, before, after):
        if now is None or before is None or after is None:
            return now == before
        return all(now.get(k) == before.get(k) for k in set(before) | set(after) if before.get(k) != after.get(k))
    return all(back(doc.projects().get(s), record["projects"][s]["before"], record["projects"][s]["after"]) for s in slugs)


def _place(items, item, order):
    """Put `item` where it stood in `order`, among those of its neighbours that are still in `items`."""
    before = order[:order.index(item)] if item in order else []
    at = max([items.index(x) + 1 for x in before if x in items] or [0 if before or item in order else len(items)])
    items.insert(at, item)


def _view(doc, data):
    """A Doc of one project, to read its lead and members with."""
    return Doc({"version": 1, "projects": {"it": data or {}}}, doc.machine)


def _held_by(doc, canonical, slug):
    """The other project ((its id, "")), or home (("", "home")), that has the space, or None."""
    other = next((s for s in doc.projects() if s != slug and canonical in doc.spaces(s)), None)
    return (other, "") if other else ("", "home") if canonical in [doc.canon(r) for r in doc.data.get("home", [])] else None


def take_back(doc, record, slugs, name, asked=None):
    """The change `record` taken back in `doc` (the file as it is now) for the projects `slugs`. A field, a space or a lead that is no longer
    as the change left it stays as it is and is said in `stays`. `name`: a space's canonical id to its name. `asked`: the project the person
    named. Refused when it cannot be."""
    new = doc.copy()
    out = Taken(new, slugs)
    projects = new.data.setdefault("projects", {})
    parts = {s: record["projects"][s] for s in slugs}
    moved = {}                                              # {id: (the spaces it had before, the spaces it got)}
    for slug, part in parts.items():
        b, a = _view(new, part["before"]), _view(new, part["after"])
        had, got = b.spaces("it"), a.spaces("it")
        moved[slug] = ([c for c in had if c not in got], [c for c in got if c not in had])
    # what the change brought leaves first, so that a space that moved between two of them is free for the other
    for slug, part in parts.items():
        cur = projects.get(slug)
        if part["before"] is None and cur is None:
            continue
        if part["before"] is None and (cur == part["after"] or asked in (None, slug)):
            if cur != part["after"]:
                raise Refused("%s was changed after it was made, and undo would lose that: delete it yourself (Delete project… in its menu)" % new.title(slug))
            del projects[slug]
            out.gone[slug] = ["the project %s; its spaces stay open" % title_of(record, slug)]
        elif cur is not None:
            lead, before, after, leaving = new.lead(slug), part["before"], part["after"] or {}, []
            old_lead = _view(new, before).lead("it")
            lead_goes = before is not None and cur.get("lead") == after.get("lead") != before.get("lead") and not (old_lead and _held_by(new, old_lead[1], slug))
            # a new project that was changed since stays, and gives back only what it took from the project the person named
            for c in moved[slug][1] if before is not None else [c for s in slugs if s != slug for c in moved[s][0]]:
                if c not in new.spaces(slug):
                    continue
                if lead and lead[1] == c and not lead_goes:
                    out.stays.append("%s in %s: it leads the project" % (name(c), new.title(slug)))
                    continue
                new.drop_member(slug, c)
                leaving.append(name(c))
            if leaving:
                out.gone[slug] = ["%s from %s" % (and_(leaving), new.title(slug))]
    for slug, part in parts.items():
        if part["before"] is None:
            continue
        if part["after"] is None:
            _bring_back(out, record, slug, part["before"], name)
        elif slug in projects:
            _change_back(out, slug, part, moved[slug][0], name, doc.projects()[slug])
        else:
            out.stays.append("%s: it was deleted since" % title_of(record, slug))
    for slug in out.back:
        if slug in projects:
            other = new.clash(new.title(slug), own=slug)
            if other:
                raise Refused("Another project is called %s now: rename that one first, then undo." % other)
    if not out.back and not out.gone:
        out.doc = doc.copy()                                # nothing goes back, the spaces' names neither
        return out
    for key in ("names", "folders"):
        have = {new.canon(ref) for ref in new.data.get(key) or {}}
        for ref, value in record[key].items():
            if new.canon(ref) not in have:
                new.data.setdefault(key, {})[ref] = value
    stale.prune(new)
    return out


def _elsewhere(new, canonical, slug, name, since):
    owner = _held_by(new, canonical, slug)
    if not owner:
        return None
    if owner[1] == "home":
        return "%s: it is a home space now" % name(canonical)
    if since == "since" and new.lead(owner[0]) and new.lead(owner[0])[1] == canonical:
        return "%s in %s: it leads the project" % (name(canonical), new.title(owner[0]))
    return "%s in %s: it was put there %s" % (name(canonical), new.title(owner[0]), since)


def _bring_back(out, record, slug, before, name):
    new, projects = out.doc, out.doc.projects()
    title = before.get("title", slug)
    if slug in projects:
        raise Refused("the id of %s is taken by %s now: it cannot come back" % (title, new.title(slug)))
    had = _view(new, before).spaces("it")
    away = [_elsewhere(new, c, slug, name, "after %s was deleted" % title) for c in had]
    if had and all(away):                                   # a project without a space is drawn nowhere (PC-36): it does not come back alone
        out.stays += away
        return
    projects[slug] = copy.deepcopy(before)
    items = [s for s in projects if s != slug]
    _place(items, slug, record["order"])
    new.data["projects"] = projects = {s: projects[s] for s in items}
    words, lead = ["its name", "its colour"], new.lead(slug)
    for c in new.spaces(slug):
        stays = _elsewhere(new, c, slug, name, "after %s was deleted" % title)
        if stays:
            leave(new, slug, c)
            out.stays.append(stays)
        elif not lead or lead[1] != c or lead[0] == "tab":
            words.append(name(c))
    if new.lead(slug):
        words.append("its lead, %s" % who_leads(lead, name))
        out.leads.append(slug)
    elif lead:
        out.stays.append("%s without a lead: %s" % (title, PICK_AGAIN))
    out.back[slug] = words


def leave(doc, slug, canonical):
    """Take a space out of a project that is coming back: from its members, or as its lead."""
    doc.drop_member(slug, canonical)
    if doc.lead(slug) and doc.lead(slug)[1] == canonical:
        doc.set_lead(slug, None)
    if doc.projects()[slug].get("members") is None:
        doc.projects()[slug]["members"] = []


def _change_back(out, slug, part, returning, name, was):
    """`was`: the project before the undo. The order of its members and keys goes back only where nobody ordered them since."""
    new, before, after = out.doc, part["before"], part["after"]
    cur, title = new.projects()[slug], new.title(slug)
    words = []
    old_lead = _view(new, before).lead("it")
    if before.get("lead") != after.get("lead"):
        if cur.get("lead") != after.get("lead"):
            out.stays.append("the lead of %s: it was changed since" % title)
        elif old_lead and _held_by(new, old_lead[1], slug):
            out.stays.append(_elsewhere(new, old_lead[1], slug, name, "since") + ", so the lead of %s stays" % title)
        else:
            if old_lead:
                new.drop_member(slug, old_lead[1])
            leads_now = new.lead(slug)
            new.set_lead(slug, old_lead)
            if old_lead:
                cur["lead"] = before["lead"]
                words.append("its lead, %s" % who_leads(old_lead, name))
            if leads_now and leads_now != old_lead:
                out.gone.setdefault(slug, []).insert(0, "%s as the lead of %s" % (who_leads(leads_now, name), title))
            out.leads.append(slug)
    elif cur.get("lead") == before.get("lead"):
        out.leads.append(slug)
    lead_now, order = new.lead(slug), _view(new, before).members("it")
    # the members of before: those the change took out, and a space that led since the change and was a member before it
    for c in order:
        if c in new.spaces(slug) or c not in returning and c in _view(new, after).members("it"):
            continue
        stays = _elsewhere(new, c, slug, name, "since")
        if stays:
            if stays not in out.stays:
                out.stays.append(stays)
            continue
        members = new.members(slug)
        _place(members, c, order)
        written = {new.canon(r): r for r in before.get("members", []) + cur.get("members", [])}          # an id stays spelled as it is
        cur["members"] = [written[m] for m in members]
        if c in returning:
            words.append(name(c))
    if lead_now and old_lead and lead_now == old_lead:
        new.drop_member(slug, lead_now[1])
    if set(new.members(slug)) == set(order) and was.get("members") == after.get("members"):
        cur["members"] = list(before["members"]) if "members" in before else cur.get("members", [])
        if "members" not in before and not cur["members"]:
            cur.pop("members", None)
    for key in list(dict.fromkeys(list(before) + list(after))):
        if key in ("lead", "members") or before.get(key) == after.get(key) and (key in before) == (key in after):
            continue
        if cur.get(key) == before.get(key) and (key in cur) == (key in before):
            continue
        if cur.get(key) != after.get(key):
            out.stays.append("%s of %s: it was changed since" % (FIELDS.get(key, "the %s" % {"title": "name", "color": "colour"}.get(key, key)), title))
            continue
        if key in before:
            cur[key] = copy.deepcopy(before[key])
        else:
            cur.pop(key, None)
        words.append(_field(key, before.get(key), new.lead(slug)))
    if list(was) == list(after) and list(cur) != list(before) and set(cur) == set(before):          # the keys in the order they were in
        new.projects()[slug] = {k: cur[k] for k in before}
    if words:
        out.back[slug] = words


def who_leads(lead, name):
    """As the confirm card says it (hp/words.py)."""
    return "tab %s in %s" % (lead[2], name(lead[1])) if lead[0] == "tab" else "%s's Assistant" % name(lead[1])


def _field(key, value, lead):
    if key == "title":
        return 'the name "%s"' % value
    if key == "color":
        return "the colour %s" % value if value else "the automatic colour"
    if key == "status":
        return "its pause" if value == "paused" else "the news of its tasks" if lead else "its active state"
    return FIELDS.get(key, "its %s" % key)


def drop_reopened(out, spaces, was):
    """A space that was closed and opened again since has a new id. When that space is in another project now, the old id does not come back
    either: it is the same space (PJ-44). `spaces`: a projectops.Spaces of the window; `was`: the Doc before the undo, whose own old ids stay
    (an undo takes back its change and nothing else)."""
    doc = out.doc
    for item in stale.find_stale(doc, spaces, slugs=[s for s in out.back if s in doc.projects()]):
        if item.reason != "held" or item.folder is None or not set(item.roles) & {"lead", "member"}:
            continue
        if item.project in was.projects() and item.space in was.spaces(item.project):
            continue
        lead = doc.lead(item.project)
        leave(doc, item.project, item.space)
        out.stays.append("%s, which was closed and opened again: it is in another project now" % (item.name or item.space))
        if lead and lead[1] == item.space:
            out.stays.append("%s without a lead: %s" % (doc.title(item.project), PICK_AGAIN))
            out.leads = [s for s in out.leads if s != item.project]
        words = out.back[item.project]
        out.back[item.project] = [w for w in words if w not in (item.name, "the closed %s" % item.name) and not (lead and lead[1] == item.space and w.startswith("its lead"))]
    out.back = {s: words for s, words in out.back.items() if words}          # nothing of it came back
    stale.prune(doc)


def and_(words):
    return words[0] if len(words) == 1 else "%s and %s" % (", ".join(words[:-1]), words[-1])


# ---- the files -----------------------------------------------------------------------------------

def folder(data_dir):
    return os.path.join(data_dir, "backups", "changes")


def read(data_dir):
    """The records, newest first, each with its file as "file". One that cannot be read is skipped."""
    where, found = folder(data_dir), []
    for name in sorted(os.listdir(where), reverse=True) if os.path.isdir(where) else []:
        if not RECORD_RE.match(name):
            continue
        try:
            with open(os.path.join(where, name), encoding="utf-8") as f:
                record = json.load(f)
            if record["version"] == 1 and isinstance(record["projects"], dict) and record["projects"] and KEYS <= set(record):
                found.append(dict(record, file=name))
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return found


def write(data_dir, record):
    """A new record's path. Numbered, not dated: the order of the changes, whatever the clock says."""
    where = folder(data_dir)
    taken = [int(n[:8]) for n in os.listdir(where) if RECORD_RE.match(n)] if os.path.isdir(where) else []
    path = os.path.join(where, "%08d.json" % (max(taken or [0]) + 1))
    atomic_write(path, json.dumps(record, ensure_ascii=False, indent=1) + "\n", mode=0o600)
    return path


def use_up(data_dir, record, slugs):
    """The part of `record` that was taken back goes; with the last one its file. What is left is no longer the whole write, so the bytes of
    its backup never come back for it."""
    path = os.path.join(folder(data_dir), record["file"])
    left = {s: p for s, p in record["projects"].items() if s not in slugs}
    if left:
        atomic_write(path, json.dumps({k: v for k, v in dict(record, projects=left, before_sha=None, after_sha=None).items() if k != "file"}, ensure_ascii=False, indent=1) + "\n", mode=0o600)
        return False
    _unlink(path)
    return True


def trim(data_dir):
    """Keep the newest KEPT records of each project: many changes of one never take away another's last."""
    count = {}
    for record in read(data_dir):
        keep = False
        for slug in record["projects"]:
            count[slug] = count.get(slug, 0) + 1
            keep = keep or count[slug] <= KEPT
        if not keep:
            _unlink(os.path.join(folder(data_dir), record["file"]))


def _unlink(path):
    try:
        os.unlink(path)
    except OSError:
        pass
