"""The sidebar contract (docs/projects/sidebar-contract.md): which space is a project's lead and which icon it gets.

`lead_icons(text, machine)` is the Python twin of the helper `leadIcons(jsonText, machine)` of our projects-sidebar mod (mods/projects-sidebar/lead-icons.js).
Both depend only on version, machine, projects.<slug>.lead and projects.<slug>.icon, validate minimally and, on
anything unusable, give {} (never raise, never write). The golden fixtures in test/projects/fixtures/sidebar hold both to it.
Nothing in this module opens a file: the caller reads the text. (`names` is read only to label the plan's text.)
"""
import json
import unicodedata
from collections import namedtuple

from hp import identity, leadinbox, stale
from hp.schema import DEFAULT_ICON      # the star (Q-6): one source

LIMIT = 1024 * 1024            # UTF-16 code units, what a JavaScript string's .length counts; a longer text is not read (SB-7 item 2)
SUPPORTED_VERSION = 1

Row = namedtuple("Row", "slug status lead icon name tab", defaults=(None,))   # tab: the lead tab's name for a tab lead (HP-17, SB-9)
Plan = namedtuple("Plan", "status machine rows")
# status: ok | empty | syntax | version | too-large  ("missing" and "unreadable" belong to whoever reads the file)


def _no_constant(name):
    """JSON.parse rejects NaN, Infinity and -Infinity; Python's json accepts them unless told not to."""
    raise ValueError(name)


def _text(value):
    return isinstance(value, str) and value != ""


def _canonical(ref, machine):
    if "/" in ref:
        return ref
    return "%s/%s" % (machine, ref) if _text(machine) else None


def _load(text):
    """(status, data): status "ok" with the parsed root object, else the plan status the text deserves and None."""
    if not isinstance(text, str):
        return "syntax", None
    if len(text.encode("utf-16-le", "surrogatepass")) > 2 * LIMIT:
        return "too-large", None
    if not text.strip():
        return "empty", None
    try:
        data = json.loads(text, parse_constant=_no_constant)
    except (ValueError, RecursionError):
        return "syntax", None
    if not isinstance(data, dict):
        return "syntax", None
    version = data.get("version")
    if isinstance(version, bool) or not isinstance(version, (int, float)) or version != SUPPORTED_VERSION:
        return "version", None
    return "ok", data


def _lead_of(ref, local):
    """(space, tab) of a project's `lead` value, or None when it is unusable. `local` gives the machine name for a bare id.

    A bare id is a space (tab None); 'tab:<space>#<tab name>' is a tab of that space (name trimmed, NFC; HP-17)."""
    if not _text(ref):
        return None
    tab = None
    if ref.startswith("tab:"):
        ref, hash_sep, tab = ref[4:].partition("#")
        tab = unicodedata.normalize("NFC", tab.strip())
        if not hash_sep or not tab or not ref:
            return None
    space = ref if "/" in ref else _canonical(ref, local())
    return None if space is None else (space, tab)


def _local_machine(data, machine):
    """A function giving the machine name that qualifies bare ids: the file's, else the argument (asked at most once)."""
    asked = []

    def local():
        file_machine = data.get("machine")
        if _text(file_machine):
            return file_machine
        if not asked:
            asked.append(machine() if callable(machine) else machine)
        return asked[0]
    local.asked = asked
    return local


def plan_text(text, machine):
    """Read a projects.json text. `machine` is a string or a function giving one (asked only when a bare id needs it)."""
    status, data = _load(text)
    if status != "ok":
        return Plan(status, None, [])
    local = _local_machine(data, machine)
    asked = local.asked
    rows = []
    projects = data.get("projects")
    if isinstance(projects, dict):
        for slug, project in projects.items():
            if not isinstance(project, dict):
                continue
            parsed = _lead_of(project.get("lead"), local)       # a project without a usable lead has no icon (PJ-37, SB-10)
            if parsed is None:
                continue
            lead, tab = parsed
            icon, status = project.get("icon"), project.get("status")
            rows.append(Row(slug, status if _text(status) else "active", lead, icon if _text(icon) else DEFAULT_ICON, None, tab))
    names = data.get("names")
    if rows and isinstance(names, dict):
        named = {}
        for ref, name in names.items():
            if _text(name) and _text(ref):
                try:
                    canon = ref if "/" in ref else _canonical(ref, local())
                except Exception:
                    canon = None
                if canon:
                    named[canon] = name
        rows = [r._replace(name=named.get(r.lead)) for r in rows]
    return Plan("ok", asked[0] if asked else data.get("machine") if _text(data.get("machine")) else None, rows)


def lead_icons(text, machine):
    """{canonical lead space id: icon} for every project with a lead (whatever its status), or {} when the text is unusable."""
    try:
        return {row.lead: row.icon for row in plan_text(text, machine).rows}
    except Exception:           # the contract: never throw
        return {}


def lead_marks(text, machine):
    """{canonical lead space id: {"tab": name or None, "icon": icon}}: what the window marks (docs/projects/sidebar-contract.md section 8).

    The Python twin of leadMarks. A bare lead marks its space row (tab None); a tab lead marks the row of that tab."""
    try:
        return {row.lead: {"tab": row.tab, "icon": row.icon} for row in plan_text(text, machine).rows}
    except Exception:
        return {}


def file_inputs(data, local):
    """(recorded, holders, names, folders) for identity.resolve from a parsed projects.json: the Python twin of fileInputs of
    space-identity.js, and what stale.py reads from a good file; a broken part is skipped. `local` gives the machine that qualifies a
    bare id."""
    def canon(ref):
        return _canonical(ref, local()) if _text(ref) else None
    recorded, holders = {}, {}

    def add(ident, project, holds):
        if ident:
            recorded.setdefault(ident, set()).add(project)
            if holds:
                holders.setdefault(ident, set()).add(project)
    projects = data.get("projects")
    for slug, project in (projects.items() if isinstance(projects, dict) else ()):
        if not isinstance(project, dict):
            continue
        lead = _lead_of(project.get("lead"), local)
        if lead:
            add(lead[0], slug, True)
        refs = project.get("members")
        for ref in refs if isinstance(refs, list) else []:
            if _text(ref) and not ref.startswith("tab:"):
                add(canon(ref), slug, True)
        links = project.get("links")
        for item in links if isinstance(links, list) else []:
            for _side, end in stale._ends(item):
                add(canon(stale._ref_of(end)), slug, False)
    home = data.get("home")
    for ref in home if isinstance(home, list) else []:
        add(canon(ref), "", True)

    def table(raw):
        out = {}
        for ref, value in (raw.items() if isinstance(raw, dict) else ()):
            ident = canon(ref) if isinstance(value, str) else None
            if ident:
                out[ident] = value
        return out
    return recorded, holders, table(data.get("names")), table(data.get("folders"))


def _window(window):
    """(rows, complete, machines) of the open spaces as the view knows them ({"rows": [[canonical id, name, folder]], "complete",
    "machines"?}), or None when there is nothing usable."""
    if not isinstance(window, dict) or not isinstance(window.get("rows"), list):
        return None
    rows = []
    for row in window["rows"]:
        if isinstance(row, list) and row and _text(row[0]):
            name, folder = (list(row) + ["", ""])[1:3]
            rows.append((row[0], name if isinstance(name, str) else "", folder if isinstance(folder, str) else ""))
    machines = window.get("machines")
    return rows, window.get("complete") is True, machines if isinstance(machines, dict) else None


def _machine_of(ident):
    return ident.rpartition("/")[0]


def project_groups(text, machine, ids, window=None):
    """The project structure of stage 2 (docs/projects/sidebar-contract.md section 8): the Python twin of projectGroups.

    `ids` are the canonical ids of the window's space rows in drawing order. Returns {"groups", "ungrouped", "layout"}.
    A project's spaces are its lead space (when it has a lead) and its members, in that order, as far as the window has them
    and an earlier project has not taken them. Every project with at least one such space is a group, of one space too
    (SB-65). groups: [{project, title, icon, lead: {space, tab} or None, members}]; lead is None when the lead space is
    not in the window or the project has no usable lead. ungrouped: the other ids in their order; layout: the order to draw
    ({"id": x} or {"group": slug}; a group stands where its first space stood). Anything unusable gives no groups.
    With `window` (see _window; contract section 18) a project stands on its RECORDED spaces (those of the machines the ids are
    on), at least one of them open. A reopened space is its open row, listed in "reopened" ({open id: recorded id});
    a closed, ambiguous or unknown one is listed in "dead" ([{id, name or None, state, role}]); both keys are absent when empty.
    Never raises, never opens a file."""
    listed = [i for i in ids if _text(i)] if isinstance(ids, list) else []

    def plain():
        return {"groups": [], "ungrouped": list(listed), "layout": [{"id": i} for i in listed]}
    try:
        status, data = _load(text)
        projects = data.get("projects") if status == "ok" else None
        if not isinstance(projects, dict):
            return plain()
        local = _local_machine(data, machine)
        in_window = set(listed)
        states, names = {}, {}
        open_spaces = _window(window)
        if open_spaces:
            recorded_ids, holders, names, folders = file_inputs(data, local)
            states = identity.resolve(recorded_ids, names, folders, open_spaces[0], machine() if callable(machine) else machine,
                                      open_spaces[1], holders, open_spaces[2])
        here = {_machine_of(i) for i in listed}
        claimed = {}
        groups = []
        for slug, project in projects.items():
            if not isinstance(project, dict):
                continue
            lead = _lead_of(project.get("lead"), local)
            refs = project.get("members")
            spaces = [(lead[0], "lead")] if lead else []
            for ref in refs if isinstance(refs, list) else []:
                if not _text(ref) or ref.startswith("tab:"):
                    continue
                ident = _canonical(ref, local())
                if ident:
                    spaces.append((ident, "member"))
            opened, dead, reopened = {}, {}, {}
            for ref, role in spaces:
                found = states.get(ref)
                if found is None or found.state in ("live", "reopened"):
                    ident = found.live if found is not None and found.state == "reopened" else ref
                    if ident not in in_window or ident in claimed:
                        continue
                    if ident != ref:
                        reopened[ident] = ref
                    opened.setdefault(ident, role)
                elif _machine_of(ref) in here and ref not in claimed:
                    dead.setdefault(ref, {"id": ref, "name": identity.norm(names.get(ref)) or None, "state": found.state, "role": role})
            if not opened:                  # nothing of it is in these rows: nothing to head
                continue
            for ident in list(opened) + list(dead):
                claimed[ident] = slug
            lead_space = next((i for i, role in opened.items() if role == "lead"), None)
            title, icon = project.get("title"), project.get("icon")
            group = {"project": slug, "title": title if _text(title) else slug,
                     "icon": icon if _text(icon) else DEFAULT_ICON,
                     "lead": {"space": lead_space, "tab": lead[1]} if lead_space else None,
                     "members": [i for i in opened if i != lead_space]}
            if dead:
                group["dead"] = list(dead.values())
            if reopened:
                group["reopened"] = reopened
            groups.append(group)
        placed, layout, ungrouped = set(), [], []
        for ident in listed:
            slug = claimed.get(ident)
            if slug is None:
                ungrouped.append(ident)
                layout.append({"id": ident})
            elif slug not in placed:
                placed.add(slug)
                layout.append({"group": slug})
        return {"groups": groups, "ungrouped": ungrouped, "layout": layout}
    except Exception:           # the contract: never throw
        return plain()


def named_ids(text, machine):
    """Every canonical space id a usable file names, project by project (lead space, then members), first mention only.

    What `hp sidebar plan` feeds project_groups, since the CLI cannot see the window: the structure with every space present."""
    try:
        status, data = _load(text)
        projects = data.get("projects") if status == "ok" else None
        if not isinstance(projects, dict):
            return []
        local = _local_machine(data, machine)
        out = []
        for project in projects.values():
            if not isinstance(project, dict):
                continue
            lead = _lead_of(project.get("lead"), local)
            refs = project.get("members")
            spaces = [lead[0]] if lead else []
            for ref in refs if isinstance(refs, list) else []:
                if _text(ref) and not ref.startswith("tab:"):
                    ident = _canonical(ref, local())
                    if ident:
                        spaces.append(ident)
            for ident in spaces:
                if ident not in out:
                    out.append(ident)
        return out
    except Exception:
        return []


def inbox_slugs(text, machine):
    """The projects whose lead is a tab, as far as the slug is a safe file name: the ones that can have a lead inbox.

    The Python twin of inboxSlugs (docs/projects/sidebar-contract.md section 9). Never raises."""
    try:
        status, data = _load(text)
        projects = data.get("projects") if status == "ok" else None
        if not isinstance(projects, dict):
            return []
        local = _local_machine(data, machine)
        out = []
        for slug, project in projects.items():
            lead = _lead_of(project.get("lead"), local) if isinstance(project, dict) and leadinbox._SLUG.fullmatch(slug) else None
            if lead and lead[1]:
                out.append(slug)
        return out
    except Exception:
        return []


def inbox_count(text):
    """How many digests wait in a lead inbox file's text (None: no file), 0 when it cannot be used: what the lead's hook would
    deliver (LeadInbox.load). The Python twin of inboxCount. Never raises."""
    try:
        if not isinstance(text, str) or len(text.encode("utf-16-le", "surrogatepass")) > 2 * LIMIT:
            return 0
        return len(leadinbox.parse(text)[0])
    except Exception:
        return 0


# ---- sidebar.json: the sidebar's settings (docs/projects/sidebar-contract.md section 10, SB-19) -------------------------------

SETTINGS = {"combined": True, "machine_tags": False, "project_scope": False}  # every setting is true or false (settings.js DEFAULTS)
RETIRED = ("flat_projects", "show_lead_tab_in_space")  # of the look before SF-196: a file that still has one is fine (settings.js RETIRED)


def _merge(given, problems):
    result = dict(SETTINGS)
    for key, value in given.items():
        if key in RETIRED:
            continue
        if key not in SETTINGS:
            problems.append("%s is not a setting" % key)
        elif isinstance(value, bool):
            result[key] = value
        else:
            problems.append("%s must be true or false" % key)
    return result


def read_settings(text):
    """(settings, problems) of the text of sidebar.json; None (no file) is the defaults and no problem. A value that does not fit
    keeps its default and is named. The Python twin of readSettings (settings.js of the mod). Never raises."""
    def nothing(*problems):
        return dict(SETTINGS), list(problems)
    if text is None:
        return nothing()
    if not isinstance(text, str):
        return nothing("it is not JSON")
    if len(text.encode("utf-16-le", "surrogatepass")) > 2 * LIMIT:
        return nothing("it is over 1 MiB")
    if not text.strip():
        return nothing("the file is empty")
    try:
        given = json.loads(text, parse_constant=_no_constant)
    except (ValueError, RecursionError):
        return nothing("it is not JSON")
    if not isinstance(given, dict):
        return nothing("it is not a JSON object")
    problems = []
    return _merge(given, problems), problems


def changed_settings(settings):
    """The names of the settings that differ from the defaults, sorted."""
    return sorted(k for k, v in settings.items() if v != SETTINGS[k])
