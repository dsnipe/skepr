"""Stale space ids (HP-32, PC-24, PC-25): a project keeps the ids of its spaces, and Herdr gives a space that was closed and
opened again a NEW id. This module finds the ids of a project that are no longer a space of the window, the open space that
took their place (the same recorded name, and the same folder when it is known), and swaps an id for its twin everywhere
the file mentions it. Pure: no I/O, nothing guessed (no match or several matches is a report, never a change)."""
import unicodedata
from dataclasses import dataclass, field

from hp import identity, schema

ROLES = ("lead", "member", "link")        # what a project uses an id for, in this order


@dataclass
class Stale:
    project: str                  # the project's id (slug)
    space: str                    # the recorded space, canonical "<machine>/<id>"
    name: str                     # the name recorded for it in `names`, None when there is none
    roles: list                   # "lead", "member" and/or "link", in that order
    state: str = "closed"         # what identity.resolve says: reopened, closed, ambiguous (unknown only when asked for)
    candidates: list = field(default_factory=list)      # the open spaces that match (name and folder; or the name-only offer)
    target: str = None            # the one open space to put in its place, None when nothing may be changed
    basis: str = None             # "folder": name and folder agree; "name": the folder was never recorded (labelled in the plan)
    reason: str = None            # identity's reason code when not reopened
    why: str = None               # why `target` is None (one sentence), None when it is not
    folder: str = None            # the folder recorded for it, None when none

    @property
    def twin(self):
        """The open space it was reopened as (state "reopened": name and folder agree), else None. A name-only offer is no twin."""
        return self.target if self.state == "reopened" else None

    @property
    def word(self):
        return identity.word(self.state, self.reason)


def norm(text):
    return unicodedata.normalize("NFC", text.strip()) if isinstance(text, str) else ""


def _ends(item):
    """The two endpoint texts of a link: [(side, text)] for the ones that are strings."""
    return [(side, item[side]) for side in ("from", "to") if isinstance(item, dict) and isinstance(item.get(side), str)]


def _ref_of(endpoint):
    """The space id written in an endpoint text ("space:<id>" or "tab:<id>#<tab>"), or None."""
    kind, _sep, rest = endpoint.partition(":")
    if kind not in ("space", "tab"):
        return None
    return rest.partition("#")[0] if kind == "tab" else rest


def references(doc, slug):
    """{canonical id: [roles]} of the spaces a project uses: its lead, its members and the ends of its links."""
    project = doc.projects()[slug]
    found = {}

    def add(canonical, role):
        roles = found.setdefault(canonical, [])
        if role not in roles:
            roles.append(role)

    lead = doc.lead(slug)
    if lead:
        add(lead[1], "lead")
    for canonical in doc.members(slug):
        add(canonical, "member")
    links = project.get("links")
    for item in links if isinstance(links, list) else []:
        for _side, text in _ends(item):
            ref = _ref_of(text)
            if ref:
                add(doc.canon(ref), "link")
    return found


def _recorded(doc, key="names"):
    raw = doc.data.get(key)
    return {doc.canon(k): v for k, v in raw.items() if isinstance(v, str)} if isinstance(raw, dict) else {}


def recorded_folders(doc):
    return _recorded(doc, "folders")


def recorded_ids(doc):
    """{canonical id: projects naming it} (what identity.resolve is asked about)."""
    return _inputs(doc)[0]


def _inputs(doc):
    """What identity.resolve needs from the file: {id: projects naming it} and {id: projects holding it as lead or member (home: "")}."""
    recorded, holders = {}, {}
    for slug in doc.projects():
        for canonical, roles in references(doc, slug).items():
            recorded.setdefault(canonical, set()).add(slug)
            if set(roles) & {"lead", "member"}:
                holders.setdefault(canonical, set()).add(slug)
    for ref in doc.data.get("home", []):
        if isinstance(ref, str):
            recorded.setdefault(doc.canon(ref), set()).add("")        # a home space can be reopened too (HP-40); find_stale only reports project entries
            holders.setdefault(doc.canon(ref), set()).add("")
    return recorded, holders


def resolutions(doc, spaces):
    """{recorded id: identity.Resolution} for every space id the projects name (HP-39). `spaces` is a projectops.Spaces: its rows are
    the window, `complete` says whether `herdr-app ls` answered."""
    recorded, holders = _inputs(doc)
    return identity.resolve(recorded, _recorded(doc), recorded_folders(doc), spaces.rows, spaces.local or doc.machine, spaces.complete, holders,
                            getattr(spaces, "machines", None))


def find_stale(doc, spaces, slugs=None, with_unknown=False):
    """The recorded spaces of the projects `slugs` (all when None) that are not live, as a list of Stale: reopened, closed and
    ambiguous (and unknown, "away" or "cannot tell", with `with_unknown`; never called closed). `spaces` is a projectops.Spaces (the
    window). The rule is identity.resolve; this adds the project, the roles and the sentence that says why nothing is changed."""
    found = resolutions(doc, spaces)
    names, folders = _recorded(doc), recorded_folders(doc)
    out = []
    for slug in doc.projects():
        if slugs is not None and slug not in slugs:
            continue
        for canonical, roles in references(doc, slug).items():
            res = found[canonical]
            if res.state == "live" or res.state == "unknown" and not with_unknown:
                continue
            name = names.get(canonical)
            item = Stale(slug, canonical, name and norm(name) or None, [r for r in ROLES if r in roles], state=res.state,
                         candidates=res.candidates or ([res.target] if res.target else []), target=res.target, basis=res.basis,
                         reason=res.reason, folder=folders.get(canonical))
            item.why = _why(doc, item, res)
            if res.state != "reopened" and res.basis != "name":
                item.target = None
            out.append(item)
    return out


def _why(doc, item, res):
    """The sentence that says why nothing is changed for this entry, None when something is."""
    if res.target:
        return None
    wanted = item.name
    if res.reason == "away":
        return "it is on another machine, which this window does not show"
    if res.reason == "cannot-tell":
        return "Herdr did not give the list of spaces, so nothing can be told"
    if res.reason == "no-name":
        return "no name is recorded for it, so no open space can be matched to it"
    if res.reason == "none":
        where = ' with the folder %s' % (item.folder or "(the machine's home)") if item.folder is not None else ""
        return 'no open space is called "%s"%s' % (wanted, where)
    if res.reason == "several":
        return '%d open spaces are called "%s", so they cannot be told apart' % (len(res.candidates), wanted)
    if res.reason == "shared":
        return 'another closed entry called "%s" wants the same open space' % wanted
    if res.reason == "held":
        return 'the open space "%s" is a home space' % wanted if res.holder == "" else \
            'the open space "%s" is in project %s already' % (wanted, doc.title(res.holder))
    return None


# ---- the swap ----------------------------------------------------------------------------------

def _swap_endpoint(doc, text, old, new):
    kind, sep, rest = text.partition(":")
    if kind not in ("space", "tab") or not sep:
        return text
    ref, hash_sep, tab = rest.partition("#")
    if doc.canon(ref) != old:
        return text
    return "%s:%s%s%s" % (kind, doc.ref(new), hash_sep, tab)


def replace(doc, slug, old, new, new_name=None):    # the new space's folder is recorded by Doc.refresh_names, which every write runs
    """Put the open space `new` where the closed `old` stood in project `slug`: its lead, its place among the members (a twin
    that is already there makes the entry just go; a lead space is not also a member), the ends of its links; then `names`.
    The roles replaced, in the order of ROLES. Edits `doc` in place."""
    project = doc.projects()[slug]
    done = []
    lead = doc.lead(slug)
    if lead and lead[1] == old:
        project["lead"] = "tab:%s#%s" % (doc.ref(new), lead[2]) if lead[0] == "tab" else doc.ref(new)
        done.append("lead")
    lead = doc.lead(slug)
    members = project.get("members")
    if isinstance(members, list):
        out, seen = [], {lead[1]} if lead else set()
        for ref in members:
            canonical = doc.canon(ref)
            if canonical == old:
                if "member" not in done:
                    done.append("member")
                canonical, ref = new, doc.ref(new)
            if canonical in seen:
                continue
            seen.add(canonical)
            out.append(ref)
        project["members"] = out
    links = project.get("links")
    for item in links if isinstance(links, list) else []:
        for side, text in _ends(item):
            swapped = _swap_endpoint(doc, text, old, new)
            if swapped != text:
                item[side] = swapped
                if "link" not in done:
                    done.append("link")
    move_name(doc, old, new, new_name)
    return [r for r in ROLES if r in done]


def used(doc, canonical):
    """True when any project's lead, members or links, or the home list, still names the space."""
    if canonical in [doc.canon(r) for r in doc.data.get("home", []) if isinstance(r, str)]:
        return True
    return any(canonical in references(doc, slug) for slug in doc.projects())


def forget_name(doc, canonical):
    """Drop the `names` entry of a space nothing uses any more (in either spelling of its id)."""
    for table in ("names", "folders"):
        names = doc.data.get(table)
        if isinstance(names, dict) and not used(doc, canonical):
            for key in [k for k in names if doc.canon(k) == canonical]:
                del names[key]


def prune(doc):
    """The garbage rule (PJ-43): `names` and `folders` entries of ids no project, lead, link or home names any more go, and an empty
    table with them."""
    for key in ("names", "folders"):
        table = doc.data.get(key)
        if isinstance(table, dict):
            for ref in [k for k in table if not used(doc, doc.canon(k))]:
                del table[ref]
            if not table:
                del doc.data[key]


def move_name(doc, old, new, new_name):
    names = doc.data.get("names")
    if isinstance(names, dict) or new_name:
        forget_name(doc, old)
        if new_name:
            doc.data.setdefault("names", {})[doc.ref(new)] = new_name
