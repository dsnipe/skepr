"""hp project: the pure part (docs/projects/09 section 3.8, PC-*): finding spaces and tabs by name, and the edits of the projects.json
document. No I/O here; projectcmd.py reads, plans, validates and writes."""
import copy
import difflib
import json
import re
import unicodedata

from hp import schema, stale

SETTINGS = ("notes_dir", "icon", "status", "policy.news_nudge", "color")
FREE_LISTED = 8                                  # how many free spaces an error names


class Refused(Exception):
    """The request cannot be done as asked (usage error, code 2); the message says why and what to do."""


class Denied(Exception):
    """The caller may not change projects (the guard, code 1)."""


class Asks(Exception):
    """The lead's space leaves and nobody said who leads next (PC-37). `lost`: [Lost] of the projects it is asked for."""

    def __init__(self, headline, lost):
        Exception.__init__(self, headline)
        self.headline, self.lost = headline, lost


class Lost:
    """A project whose lead goes with a space that leaves it: its id, the lead it had, the spaces that leave and those that stay."""

    def __init__(self, slug, lead, leaving, rest):
        self.slug, self.lead, self.leaving, self.rest = slug, lead, leaving, rest


NOBODY = ("none", None, None)                    # the answer "no lead" to who leads next; None is no answer


def norm(text):
    return unicodedata.normalize("NFC", text.strip()) if text else ""


def check_name(title):
    """Refuse a name that is not one line with something to see in it (PC-4, PC-7)."""
    kinds = [unicodedata.category(c) for c in title]
    if any(k in ("Cc", "Cs", "Zl", "Zp") for k in kinds):
        raise Refused("A name is one line of text.")
    if not any(k[0] in "LNPS" or k in ("Co", "Cn") for k in kinds):   # spaces and invisible characters alone are no name; Cn: an emoji this Python does not know yet
        raise Refused("A project needs a name.")


def free_id(doc, title, held=()):
    """The id of a new project (PC-4): the name's Latin letters and digits, else "project"; then -2, -3, ... past every id that is
    taken and every title that reads like it, and `held` (the ids undo keeps for deleted projects). Nobody has to see or type it."""
    base = schema.slugify(title) or "project"
    taken = set(doc.projects()) | set(held) | {schema.fold_name(t) for t in doc.titles().values()}
    slug, n = base, 1
    while slug in taken:
        n += 1
        tail = "-%d" % n
        slug = base[:40 - len(tail)].rstrip("-") + tail
    return slug


def dumps(data):
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def diff_lines(before, after):
    """The short diff the plan prints: hunks with one line of context, no file headers."""
    out = difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=1)
    return [line for line in out if not line.startswith(("---", "+++"))]


def _close(text, names):
    return difflib.get_close_matches(text, names, n=3, cutoff=0.6) or difflib.get_close_matches(text.lower(), [n.lower() for n in names], n=3, cutoff=0.6)


def _title_list(names):
    names = sorted(set(names))
    more = len(names) - FREE_LISTED
    return ", ".join(names[:FREE_LISTED]) + (" and %d more" % more if more > 0 else "")


class Spaces:
    """The spaces Herdr lists now: rows of (canonical id, name, folder)."""

    def __init__(self, rows, taken=(), local=None, complete=True, machines=None):
        self.rows = [r for r in rows]
        self.taken = set(taken)
        self.by_id = {r[0]: r for r in self.rows}
        self.local = local              # this machine's name: only its spaces can be closed (PC-24)
        self.complete = complete        # False: `herdr-app ls` did not answer, so a missing space is not known to be closed
        self.machines = machines        # {machine: connected?} from `hc ls` when a project names a space of another machine, else None (HP-40)

    def name(self, canonical):
        row = self.by_id.get(canonical)
        return row[1] if row and row[1] else None

    def folder(self, canonical):
        """The folder of an open space ("" is the machine's home), None when the window does not give one."""
        row = self.by_id.get(canonical)
        return row[2] if self.complete and row and isinstance(row[2], str) else None      # a row of the Assistants directory alone is not recorded

    def called(self, canonical):
        """(what `find` takes for an open space, what to call it): its name, or its id and where it is when another space has that name."""
        name = self.name(canonical)
        if sum(1 for r in self.rows if r[1] and norm(r[1]) == norm(name)) == 1:
            return name, name
        machine, _, _id = canonical.rpartition("/")
        return canonical, "%s (%s)" % (name, machine if machine and machine != self.local else self.by_id[canonical][2] or "the machine's home")

    def find(self, text):
        """The canonical id of the one space called `text`; ambiguous or unknown is a Refused that lists the candidates."""
        wanted = norm(text)
        if not wanted:
            raise Refused("a space name is empty")
        for same in (lambda n: n == wanted, lambda n: n.casefold() == wanted.casefold()):
            hits = [r for r in self.rows if r[1] and same(norm(r[1]))]
            if len(hits) == 1:
                return hits[0][0]
            if hits:
                raise Refused('the name "%s" is ambiguous: %s. Rename one of the spaces in Herdr first'
                              % (wanted, "; ".join('%s (folder %s)' % (r[1], r[2] or "unknown") for r in hits)))
        for row in self.rows:                                         # an id is only a fallback
            if wanted in (row[0], row[0].rpartition("/")[2]):
                return row[0]
        free = [r[1] for r in self.rows if r[1] and r[0] not in self.taken]
        close = _close(wanted, [r[1] for r in self.rows if r[1]])
        raise Refused('No space called "%s".%s%s' % (
            wanted, " Did you mean %s?" % " or ".join(close) if close else "",
            " Spaces not in a project: %s." % _title_list(free) if free else ""))

    def find_tab(self, text, space_name, tabs):
        wanted = norm(text)
        names = [norm(t) for t in tabs]
        for same in (lambda n: n == wanted, lambda n: n.casefold() == wanted.casefold()):
            hits = [n for n in names if same(n)]
            if len(hits) > 1:
                raise Refused('the tab "%s" in %s is ambiguous: %d tabs are called %s. Rename one of them in Herdr first'
                              % (wanted, space_name, len(hits), ", ".join('"%s"' % h for h in sorted(set(hits)))))
            if hits:
                return hits[0]
        close = _close(wanted, names)
        raise Refused('No tab called "%s" in %s.%s Tabs of %s: %s.' % (
            wanted, space_name, " Did you mean %s?" % " or ".join(close) if close else "", space_name, _title_list(names) or "none"))


class Doc:
    """projects.json as a dict, edited in place on a copy; ids as written, canonical ids for comparing."""

    def __init__(self, data, machine):
        self.data, self.machine = data, machine

    @classmethod
    def new(cls, machine):
        return cls({"version": 1, "projects": {}}, machine)

    def copy(self):
        return Doc(copy.deepcopy(self.data), self.machine)

    def canon(self, ref):
        return ref if "/" in ref else "%s/%s" % (self.machine, ref)

    def ref(self, canonical):
        prefix = self.machine + "/"
        return canonical[len(prefix):] if canonical.startswith(prefix) else canonical

    def projects(self):
        return self.data.get("projects", {})

    def titles(self):
        return {s: str(p.get("title", s)) for s, p in self.projects().items()}

    def find_slug(self, text):
        wanted = norm(text)
        titles = self.titles()
        hits = schema.match_projects(wanted, titles)
        if not hits:
            raise Refused("no project %r (the projects: %s)" % (wanted, ", ".join(sorted(titles.values())) or "none"))
        if len(hits) > 1:
            alike = len({schema.fold_name(titles[s]) for s in hits}) < len(hits)          # two such titles: only by hand
            raise Refused('"%s" is ambiguous: %s. %s' % (wanted, "; ".join('%s (title "%s")' % (s, titles[s]) for s in hits),
                                                         "Use the id of the one you mean" if alike else "Type the title of the one you mean exactly"))
        return hits[0]

    def clash(self, name, own=None):
        """The title of another project that is `name`, in any case and Unicode form, else None (a name must find one project)."""
        wanted = schema.fold_name(name)
        for slug, title in self.titles().items():
            if slug != own and schema.fold_name(title) == wanted:
                return title
        return None

    def title(self, slug):
        return self.projects()[slug].get("title", slug)

    def lead(self, slug):
        """None, ("space", canonical, None) or ("tab", canonical space, tab name)."""
        raw = self.projects()[slug].get("lead")
        if not isinstance(raw, str):
            return None
        if raw.startswith("tab:"):
            _kind, ref, name = schema.parse_endpoint(raw)
            return ("tab", self.canon(ref), name)
        return ("space", self.canon(raw), None)

    def members(self, slug):
        return [self.canon(r) for r in self.projects()[slug].get("members", [])]

    def spaces(self, slug):
        """Every space of the project: the lead space first, then the members."""
        lead = self.lead(slug)
        found = [lead[1]] if lead else []
        return found + [m for m in self.members(slug) if m not in found]

    def owner(self, canonical):
        """(slug, "lead" | "member") of the project holding the space, ("", "home"), or None."""
        for slug in self.projects():
            lead = self.lead(slug)
            if lead and lead[1] == canonical:
                return slug, "lead"
            if canonical in self.members(slug):
                return slug, "member"
        if canonical in [self.canon(r) for r in self.data.get("home", [])]:
            return "", "home"
        return None

    def taken(self):
        return {c for slug in self.projects() for c in self.spaces(slug)}

    def set_lead(self, slug, lead):
        project = self.projects()[slug]
        if lead is None:
            project.pop("lead", None)
        else:
            value = "tab:%s#%s" % (self.ref(lead[1]), lead[2]) if lead[0] == "tab" else self.ref(lead[1])
            if "lead" in project:
                project["lead"] = value
            else:                                   # a new key goes after title and status, where a person would write it
                items, at = list(project.items()), 0
                for i, (key, _v) in enumerate(items):
                    if key in ("title", "status"):
                        at = i + 1
                items.insert(at, ("lead", value))
                project.clear()
                project.update(items)

    def add_member(self, slug, canonical):
        project = self.projects()[slug]
        project.setdefault("members", []).append(self.ref(canonical))

    def drop_member(self, slug, canonical):
        project = self.projects()[slug]
        project["members"] = [r for r in project.get("members", []) if self.canon(r) != canonical]

    def record(self, key, canonical, value):
        """Set `names`/`folders` of one space, under the key the file already uses for it (else the id without the machine)."""
        table = self.data.get(key)
        for old in [k for k in table if self.canon(k) == canonical] if isinstance(table, dict) else []:
            if table[old] != value:
                table[old] = value
            return
        self.data.setdefault(key, {})[self.ref(canonical)] = value

    def refresh_names(self, slug, spaces):
        """The current Herdr name and folder of every space of the project into `names` and `folders` (PC-21, PJ-43): what a
        reopened space is recognised by later. A folder the window does not give is not recorded."""
        if slug not in self.projects():
            return
        for canonical in self.spaces(slug):
            name, folder = spaces.name(canonical), spaces.folder(canonical)
            if name:
                self.record("names", canonical, name)
            if folder is not None and name:
                self.record("folders", canonical, folder)


class Change:
    """What an edit did: the plan's first line, notes under it, and whether the file changes at all. `called`: the names of the spaces it
    added or took out; `lost`: the projects whose lead left with a space (Lost), which got the next one the person picked."""

    def __init__(self, headline, notes=None, changed=True, roles=False, tab_lead=False, slug=None, called=(), lost=()):
        self.headline, self.notes, self.changed = headline, notes or [], changed
        self.roles, self.tab_lead, self.slug = roles, tab_lead, slug
        self.called, self.lost = list(called), list(lost)


def _take_out(doc, spaces, leaving, following, headline, notes, name):
    """Take spaces out of their projects: the one rule of add, remove and new (PC-36, PC-37). `leaving`: {project id: [canonical ids]};
    `following`: who leads next where the lead's space leaves, ("space" | "tab", canonical, tab) of a space that stays there, NOBODY, or None
    when nobody said. A project left without a space goes. Returns [Lost]."""
    lost, gone = [], []
    for slug, those in leaving.items():
        lead, rest = doc.lead(slug), [c for c in doc.spaces(slug) if c not in those]
        if not rest:
            gone.append(slug)
        elif lead and lead[1] in those:
            lost.append(Lost(slug, lead, list(those), rest))
    titles = " and ".join(doc.title(one.slug) for one in lost)
    if following is not None and not lost:
        raise Refused("%s, so nobody has to lead next" % ("%s goes with its last space" % doc.title(gone[0]) if gone else "no lead leaves with this change"))
    if lost and following is None:
        raise Asks(headline, lost)
    if len(lost) > 1 and following != NOBODY:
        raise Refused("%s both lose their lead: change one of them at a time, or let both go on without a lead" % titles if len(lost) == 2 else
                      "%s all lose their lead: change one of them at a time, or let all go on without a lead" % titles)
    for one in lost if following != NOBODY else []:
        if following[1] in one.leaving:
            raise Refused("%s leaves %s too, so it cannot lead it next" % (name(following[1]), titles))
        if following[1] not in one.rest:
            raise Refused("%s is not in %s, so it cannot lead it next" % (name(following[1]), titles))
    for slug, those in leaving.items():
        for canonical in those:
            doc.drop_member(slug, canonical)
    for one in lost:
        if following == NOBODY:
            doc.set_lead(one.slug, None)
            notes.append("%s goes on without a lead" % doc.title(one.slug))
        else:
            doc.drop_member(one.slug, following[1])
            doc.set_lead(one.slug, following)
            notes.append("the lead of %s becomes %s" % (doc.title(one.slug), describe_lead(doc, following, spaces)))
    for slug in gone:
        notes.append("%s has no other space: the project goes with %s" % (doc.title(slug), "it" if len(leaving[slug]) == 1 else "them"))
        del doc.projects()[slug]
    return lost


def _claim(doc, canonicals, slug, spaces, notes, following=None, headline=""):
    """Take spaces for project `slug`: one that sits in another project moves (PC-5), its lead's space too (PC-37); a home space is refused.
    Returns [Lost]."""
    leaving = {}
    for canonical in canonicals:
        name = spaces.name(canonical) or canonical
        owner = doc.owner(canonical)
        if owner is None or owner[0] == slug and owner[1] != "home":
            continue
        if owner[1] == "home":
            raise Refused("%s is a home space: it cannot be in a project" % name)
        leaving.setdefault(owner[0], []).append(canonical)
        notes.append("moves %s out of %s" % (name, doc.title(owner[0])))
    return _take_out(doc, spaces, leaving, following, headline, notes, lambda c: spaces.name(c) or c)


def _once_each(canonicals):
    if len(set(canonicals)) != len(canonicals):
        raise Refused("a space is named twice")


def _old_ids(doc, spaces, canonicals):
    """Notes for a space that is the reopened one of a closed entry another project still names (HP-39: new agrees with show): the
    old id stays there until `hp project repair` moves it, and the space is in the new project meanwhile."""
    notes = []
    for item in stale.find_stale(doc, spaces):
        if item.target in canonicals and item.state == "reopened":
            notes.append("%s is the space %s was closed and opened again as: project %s still names its old id (Repair… in its menu)"
                         % (spaces.name(item.target), _plan_label(item), doc.title(item.project)))
    return notes


def op_new(doc, spaces, title, canonicals, slug=None, held=None, following=None):
    """`held`: {id: title} of deleted projects that can still come back; the new one does not get their ids. `following`: _take_out."""
    held = held or {}
    title = norm(title)
    check_name(title)
    if slug is not None and not re.fullmatch(schema.SLUG_RE, slug):
        raise Refused("--id %r is not an id: lower case letters, digits and - only, at most 40, starting with a letter or digit" % slug)
    other = doc.clash(title)
    if other:
        raise Refused("There is already a %s. Pick another name, or add the spaces to it." % other)
    if slug is None:
        slug = free_id(doc, title, held)
    elif slug in doc.projects():
        raise Refused("--id %s is taken by %s: pick another id" % (slug, doc.title(slug)))
    elif slug in held:
        raise Refused("--id %s is kept for %s, which was deleted and can still come back: pick another id" % (slug, held[slug]))
    _once_each(canonicals)
    notes = []
    names = ", ".join(spaces.name(c) or c for c in canonicals)
    headline = 'new project "%s": spaces %s; no lead' % (title, names)
    lost = _claim(doc, canonicals, slug, spaces, notes, following, headline)
    notes += _old_ids(doc, spaces, canonicals)
    project = {"title": title, "members": [doc.ref(c) for c in canonicals]}
    doc.data.setdefault("projects", {})[slug] = project
    return Change(headline, notes, roles=True, tab_lead=_tab_next(lost, following), slug=slug, lost=lost)


def _tab_next(lost, following):
    return bool(lost and following and following[0] == "tab")


def _closed_called(doc, spaces, slug, name):
    """The closed lead or member entries of project `slug` whose recorded name is `name` (PC-26)."""
    wanted = norm(name)
    return [s for s in stale.find_stale(doc, spaces, slugs=[slug]) if s.name == wanted and set(s.roles) & {"lead", "member"}]


def op_add(doc, spaces, slug, canonicals, following=None):
    """Spaces into project `slug`; those of another project move (PC-5), all or none. `following`: _take_out."""
    _once_each(canonicals)
    title, named = doc.title(slug), lambda c: spaces.name(c) or c
    headline = "add %s to %s" % (", ".join(named(c) for c in canonicals), title)
    # what stands in the project under a closed space's old id is looked up before anything moves (PC-26)
    closed = {c: _closed_called(doc, spaces, slug, named(c)) if spaces.name(c) else [] for c in canonicals}
    here = {c for c in canonicals if doc.owner(c) and doc.owner(c)[0] == slug}
    notes, done, tab_lead, replaced = [], [], False, set()
    lost = _claim(doc, canonicals, slug, spaces, notes, following, headline)
    for canonical in canonicals:
        name, old = named(canonical), [item for item in closed[canonical] if item.space not in replaced]      # two spaces of one name: one place
        if len(old) == 1:                      # the space was closed and opened again: it takes the old entry's place (PC-26)
            stale.replace(doc, slug, old[0].space, canonical, name)
            replaced.add(old[0].space)
            notes.append("replaces the closed entry %s of %s (the space was closed and opened again; it has a new id)" % (name, title))
            was = old[0].folder
            if was is not None and spaces.folder(canonical) is not None and spaces.folder(canonical) != was:
                notes.append("note: its folder was %s, this space's is %s: only the name was checked, because you named the space"
                             % (was or "the machine's home", spaces.folder(canonical) or "the machine's home"))
            lead = doc.lead(slug)
            tab_lead = tab_lead or bool(lead and lead[0] == "tab" and lead[1] == canonical)
        elif canonical in here:
            notes.append("%s is already in %s" % (name, title))
            continue
        else:
            doc.add_member(slug, canonical)
            if len(old) > 1:
                notes.append("%d closed entries of %s are also called %s and stay: they cannot be told apart (Take out in Project settings takes one out only when it is the only one)"
                             % (len(old), title, name))
        done.append(name)
    return Change(headline, notes, changed=bool(done), roles=bool(done), tab_lead=tab_lead or _tab_next(lost, following), slug=slug, called=done, lost=lost)


def op_remove(doc, spaces, slug, texts, following=None):
    """Spaces out of project `slug`, all or none (PC-6). Each text names an open space of the project, or else a closed entry by the name
    recorded for it (PC-26). `following`: _take_out."""
    title = doc.title(slug)
    found = [_entry_named(doc, spaces, slug, text) for text in texts]
    _once_each([canonical for canonical, _name, _closed in found])
    names = {canonical: name for canonical, name, _closed in found}
    headline = "remove %s from %s" % (", ".join(name + (" (a closed space)" if closed else "") for _c, name, closed in found), title)
    notes = ["%s is a closed space: no space of the window has its id now" % name for _c, name, closed in found if closed]
    lost = _take_out(doc, spaces, {slug: list(names)}, following, headline, notes, lambda c: names.get(c) or spaces.name(c) or c)
    for canonical, _name, closed in found:
        if closed:
            stale.forget_name(doc, canonical)
    return Change(headline, notes, roles=True, tab_lead=_tab_next(lost, following), slug=slug, called=names.values(), lost=lost)


def _entry_named(doc, spaces, slug, text):
    """(canonical id, its name, whether it is a closed space) of the lead or member entry of project `slug` that `text` names."""
    title, wanted = doc.title(slug), norm(text)
    try:
        canonical, refused = spaces.find(text), None
    except Refused as e:
        canonical, refused = None, e
    if canonical is not None and doc.owner(canonical) and doc.owner(canonical)[0] == slug:
        return canonical, spaces.name(canonical) or canonical, False
    closed = [s for s in stale.find_stale(doc, spaces, slugs=[slug]) if set(s.roles) & {"lead", "member"}]
    for same in (lambda s: s.name == wanted, lambda s: s.name and s.name.casefold() == wanted.casefold(),
                 lambda s: wanted in (s.space, s.space.rpartition("/")[2])):
        hits = [s for s in closed if same(s)]
        if hits:
            break
    if len(hits) > 1:
        raise Refused('%d closed entries of %s are called "%s": they cannot be told apart. Use Repair… in its menu, or remove the others by hand'
                      % (len(hits), title, wanted))
    if not hits:
        raise refused or Refused("%s is not in %s" % (spaces.name(canonical) or canonical, title))
    return hits[0].space, _plan_label(hits[0]), True


def _plan_label(item):
    return item.name or item.space.rpartition("/")[2]


def op_repair(doc, spaces, found, scope, slugs=None):
    """repair (PC-25): the closed entries `found` (stale.find_stale) that have exactly one open twin are swapped for it; the others stay
    and the plan says why. A twin found by the recorded folder is "reopened"; one found by the name alone (no folder was recorded) is
    labelled so, for the person to confirm with the plan (Q-53). The folders (and names) of every open space of the projects looked at
    are recorded too (PJ-43). `scope`: the project's title, or None for every project; `slugs`: those projects' ids (None: all)."""
    headline = "repair %s" % (scope or "every project")
    before = copy.deepcopy(doc.data)
    notes, done, tab, count = [], [], False, 0
    for item in found:
        title = doc.title(item.project)
        where = "%s in %s" % (_plan_label(item), title) if scope is None else _plan_label(item)
        if item.target is None:
            notes.append('%s (closed) stays as it is: %s' % (where, item.why))
            continue
        lead = doc.lead(item.project)
        tab = tab or bool(lead and lead[0] == "tab" and lead[1] == item.space)
        roles = stale.replace(doc, item.project, item.space, item.target, spaces.name(item.target))
        folder = spaces.by_id[item.target][2] if item.target in spaces.by_id else None
        how = "" if item.basis == "folder" else "; same name, folder not recorded"
        notes.append("%s: the closed %s becomes the open space of that name%s" % (
            where, " and ".join(roles), " (folder %s%s)" % (folder, how) if folder else " (%s)" % how[2:] if how else ""))
        count += 1
        if item.project not in done:
            done.append(item.project)
    for slug in (slugs if slugs is not None else list(doc.projects())):
        doc.refresh_names(slug, spaces)
    stale.prune(doc)
    if doc.data == before:
        return Change(headline, notes or ["no closed space in %s" % (scope or "any project")], changed=False)
    if not count:
        notes.append("records the folder of each open space, so a space closed and opened again can be recognised later")
        return Change("%s: record the names and folders of the open spaces" % headline, notes, roles=False)
    return Change("%s: %d closed %s replaced by %s reopened" % (headline, count, "entry" if count == 1 else "entries", "the space" if count == 1 else "the spaces"),
                  notes, roles=True, tab_lead=tab, slug=done[0] if len(done) == 1 and scope else None)


def op_repair_as(doc, spaces, slug, recorded, live_text):
    """repair <project> --space <recorded name> --as <open space name> (HP-39): the explicit form for a space that was renamed, moved
    or is ambiguous: the person names the closed entry and the open space; the same swap, the same plan."""
    title, wanted = doc.title(slug), norm(recorded)
    entries = stale.find_stale(doc, spaces, slugs=[slug], with_unknown=True)
    hits = []
    for same in (lambda s: s.name == wanted, lambda s: s.name and s.name.casefold() == wanted.casefold(),
                 lambda s: wanted in (s.space, s.space.rpartition("/")[2])):
        hits = [s for s in entries if same(s)]
        if hits:
            break
    if not hits:
        listed = ", ".join(_plan_label(s) for s in entries if s.state != "unknown") or "none"
        raise Refused('"%s" is not a closed space of %s (closed: %s)' % (wanted, title, listed))
    if len(hits) > 1:
        raise Refused('%d closed entries of %s are called "%s": they cannot be told apart by name; give the id of the one you mean'
                      % (len(hits), title, wanted))
    item = hits[0]
    if item.state == "unknown":
        raise Refused("%s is on another machine, which this window does not show: it cannot be repaired from here" % _plan_label(item))
    target = spaces.find(live_text)
    if target.rpartition("/")[0] != item.space.rpartition("/")[0]:
        raise Refused("%s is on another machine than %s: a space is only replaced by one of its own machine" % (spaces.name(target) or target, _plan_label(item)))
    owner = doc.owner(target)
    if owner and owner[1] == "home":
        raise Refused("%s is a home space: it cannot take a project's place" % (spaces.name(target) or target))
    if owner and owner[0] != slug:
        raise Refused("%s is in %s already: repair never moves a space between projects (hp project add moves it)" % (spaces.name(target) or target, doc.title(owner[0])))
    lead = doc.lead(slug)
    tab = bool(lead and lead[0] == "tab" and lead[1] == item.space)
    roles = stale.replace(doc, slug, item.space, target, spaces.name(target))
    doc.refresh_names(slug, spaces)
    stale.prune(doc)
    notes = ["%s: the closed %s becomes %s%s (chosen by you)" % (
        _plan_label(item), " and ".join(roles), spaces.name(target) or target,
        " (folder %s)" % spaces.folder(target) if spaces.folder(target) else "")]
    if item.name and norm(spaces.name(target) or "") != item.name:
        notes.append('its name was "%s", it is called "%s" now' % (item.name, spaces.name(target)))
    if item.folder is not None and spaces.folder(target) is not None and spaces.folder(target) != item.folder:
        notes.append("its folder was %s, it is %s now" % (item.folder or "the machine's home", spaces.folder(target) or "the machine's home"))
    return Change("repair %s: %s becomes the open space %s" % (title, _plan_label(item), spaces.name(target) or target), notes, roles=True, tab_lead=tab, slug=slug)


def op_rename(doc, slug, new_title):
    new_title = norm(new_title)
    old = doc.title(slug)
    check_name(new_title)
    if new_title == old:
        return Change("rename %s to %r" % (old, new_title), ["the title is already that"], changed=False, slug=slug)
    other = doc.clash(new_title, own=slug)
    if other:
        raise Refused("There is already a %s. Pick another name." % other)
    doc.projects()[slug]["title"] = new_title
    return Change('rename %s to "%s"' % (old, new_title), slug=slug)


def op_delete(doc, slug):
    title, count = doc.title(slug), len(doc.spaces(slug))
    del doc.projects()[slug]
    return Change("delete project %s (its %d space%s leave the project; nothing in the spaces changes)" % (title, count, "" if count == 1 else "s"),
                  roles=True, slug=None)


def describe_lead(doc, lead, spaces):
    if lead is None:
        return "none"
    name = spaces.name(lead[1]) or lead[1].rpartition("/")[2]
    return 'the tab "%s" in %s' % (lead[2], name) if lead[0] == "tab" else "the Assistant of %s" % name


def op_lead(doc, spaces, slug, new):
    """new: None, ("space", canonical, None) or ("tab", canonical, tab name)."""
    title, old = doc.title(slug), doc.lead(slug)
    headline = "%s: the lead becomes %s" % (title, describe_lead(doc, new, spaces))
    if old == new:
        return Change(headline, ["that is already the lead"], changed=False, slug=slug)
    notes = []
    if new:
        owner = doc.owner(new[1])
        name = spaces.name(new[1]) or new[1]
        if owner and owner[1] == "home":
            raise Refused("%s is a home space: it cannot lead a project" % name)
        if owner and owner[0] != slug:
            raise Refused("%s is in %s: add it to %s first (Add a space… in its menu moves it)" % (name, doc.title(owner[0]), title))
        if owner and owner[1] == "member":
            doc.drop_member(slug, new[1])
    if old and (new is None or old[1] != new[1]) and old[1] not in doc.members(slug):
        doc.add_member(slug, old[1])
        notes.append("%s stays in the project as a member" % (spaces.name(old[1]) or old[1]))
    if new and not old:
        notes.append("your other tabs in its spaces write only inside their own space, unless linked")
    doc.set_lead(slug, new)
    return Change(headline, notes, roles=True, tab_lead=bool(new and new[0] == "tab"), slug=slug)


def op_status(doc, slug, action):
    """pause / resume (PC-23): the status field (PJ-14), by its own words."""
    project, title = doc.projects()[slug], doc.title(slug)
    wanted = "paused" if action == "pause" else "active"
    headline = "%s %s" % (action, title)
    if project.get("status", "active") == wanted:
        return Change(headline, ["%s is already %s" % (title, wanted)], changed=False, slug=slug)
    if doc.lead(slug) is None:
        note = "the project has no lead, so there is no news to %s" % ("stop" if action == "pause" else "start")
    else:
        note = ("the lead gets no news until it is resumed, and news that waits now is dropped; the rules and the roles stay as they are"
                if action == "pause" else "the lead gets news again, of what changes from now on")      # NEWS-13
    project["status"] = wanted
    return Change(headline, [note], slug=slug)


_TRUE, _FALSE = ("true", "yes", "on", "1"), ("false", "no", "off", "0")


def op_set(doc, slug, key, value, unset):
    project, title = doc.projects()[slug], doc.title(slug)
    if key not in SETTINGS:
        raise Refused("unknown setting %r: hp project set changes %s" % (key, ", ".join(SETTINGS)))
    if not unset and value is None:
        raise Refused("%s needs a value (or --unset)" % key)
    shown = value.strip().lower() if key == "color" and not unset else value       # the name that is written
    headline = "set %s of %s to %s" % (key, title, ("the automatic colour" if key == "color" else "its default") if unset else shown)
    if key == "status" and not unset and value not in ("active", "paused"):
        raise Refused("status must be active or paused, got %r" % value)
    if key == "color" and not unset:
        name = value.strip().lower()
        if name not in schema.COLORS:
            raise Refused("color must be one of %s (or --unset for the automatic one), got %r" % (", ".join(schema.COLORS), value))
        project["color"] = name
    elif key == "policy.news_nudge":
        if unset:
            policy = project.get("policy", {})
            policy.pop("news_nudge", None)
            if not policy:
                project.pop("policy", None)
        else:
            if value.lower() not in _TRUE + _FALSE:
                raise Refused("policy.news_nudge must be true or false (on, off, yes, no), got %r" % value)
            project.setdefault("policy", {})["news_nudge"] = value.lower() in _TRUE
    elif unset:
        project.pop(key, None)
    else:
        project[key] = value.strip() if key != "icon" else value
    return Change(headline, slug=slug)
