"""projects.json v1: parsing, validation (docs/projects/09-spec.md section 2) and normalization.

`load_text` is pure: it takes the file text and a callable that returns this
machine's name (called only when a bare space id has to be qualified and the
file has no `machine` of its own).
"""
import json
import re
import unicodedata
from collections import namedtuple
from dataclasses import dataclass, field

SUPPORTED_VERSION = 1
# One constant for the id shape (PJ-4): an optional machine prefix, `sp` + hex.
SPACE_REF_RE = r"^([A-Za-z0-9._-]+/)?sp[0-9a-f]+$"
SLUG_RE = r"^[a-z0-9][a-z0-9-]{0,39}$"

CODES = (
    "E-EMPTY", "E-SYNTAX", "E-VERSION", "E-TYPE", "E-REQUIRED", "E-SLUG", "E-SPACEREF",
    "E-ENDPOINT", "E-DUP-MEMBER", "E-LINK-FROM", "E-ENUM", "E-RANGE", "E-PATH",
    "W-UNKNOWN-FIELD", "W-LINK-REDUNDANT", "W-NO-MEMBERS", "W-NAME-MISMATCH", "W-NOTES-DIR",
)

DEFAULT_POLICY = {
    "member_to_home": "deny", "unknown_caller": "allow", "worker_as_space": True,
    "news_interval_s": 60, "news_min_gap_s": 120, "reply_window_s": 10800,
}
_POLICY_ENUMS = {"member_to_home": ("deny", "allow"), "unknown_caller": ("allow", "deny")}
_POLICY_RANGES = {"news_interval_s": (15, 3600), "news_min_gap_s": (0, 3600), "reply_window_s": (0, 604800)}
_TOP = ("version", "machine", "projects", "home", "policy", "names", "folders", "enforcement")
ENFORCEMENT_MODES = ("observe", "block")      # PJ-41, HK-ENF-1
_PROJECT = ("title", "status", "lead", "members", "links", "icon", "notes_dir", "policy", "color")
_PROJECT_POLICY = ("news_nudge",)
_LINK = ("from", "to", "bidirectional", "note")
DEFAULT_ICON = "⭐"
# The project colours by name, in the index order of the sidebar's palette (mods/projects-sidebar/project-colour.js COLOURS; PJ-45).
COLORS = ("olive", "teal", "cyan", "blue", "indigo", "violet", "pink", "copper")

Problem = namedtuple("Problem", "level code path message")


@dataclass(frozen=True)
class Endpoint:
    kind: str                 # "space" or "tab"
    space: str                # canonical "<machine>/<space id>"
    name: str = None          # tab name (tab endpoints only)


@dataclass
class Link:
    project: str
    index: int                # 1-based position in the project's `links`
    src: Endpoint
    dst: Endpoint
    bidirectional: bool = False
    note: str = ""


@dataclass
class Project:
    slug: str
    title: str
    status: str
    lead: str                 # canonical id of the lead space (with a tab lead: the tab's space); None: no lead yet, any size (PJ-40)
    members: list
    links: list
    icon: str
    lead_tab: str = None      # the lead tab's name (NFC, trimmed) when the lead is a tab (PJ-32), else None
    notes_dir: str = None     # where the lead keeps CONTRACTS.md and DECISIONS.md, as written ("/abs" or "~/..."); None: nowhere (PJ-36)
    news_nudge: bool = True   # projects.<slug>.policy.news_nudge: the quiet nudge for an idle lead tab (NEWS-29)
    bound: bool = False       # the tab lead's choice has its session (hp.leads, PJ-46): that session leads, wherever in the space it is
    lead_at: str = None       # that session's terminal, as herdr-task last saw it
    color: str = None         # projects.<slug>.color: the colour picked by hand, one of COLORS; None: the automatic one, auto_color (PJ-45)


@dataclass
class Model:
    machine: str
    projects: dict
    home: list
    policy: dict
    names: dict
    enforcement: str = "observe"     # PJ-41: "observe" (default: the blocking hooks only log) or "block" (HK-ENF-1)
    folders: dict = field(default_factory=dict)     # PJ-43: canonical space id -> the folder recorded for it ("" = the machine's home)

    def directed_links(self):
        """Yield (link, src, dst) for every direction a link applies in."""
        for project in self.projects.values():
            for link in project.links:
                yield link, link.src, link.dst
                if link.bidirectional:
                    yield link, link.dst, link.src

    def role_of(self, space):
        """(role, project slug) of a canonical space: lead|member|home|none.

        The lead space of a project whose lead is a tab is an implicit member (PJ-33): its Assistant is a
        member and the lead is the tab, see `role_of_tab`."""
        for project in self.projects.values():
            if project.lead is None:       # a project without a lead is a group and nothing more: its spaces are outside every project (PJ-38, PJ-40)
                continue
            if space == project.lead:
                return ("member" if project.lead_tab else "lead"), project.slug
            if space in project.members:
                return "member", project.slug
        if space in self.home:
            return "home", None
        return "none", None

    def leadless_project_of(self, space):
        """The slug of the project without a lead that lists `space` in its members, else None (PJ-40; a one-space project is the same case)."""
        for project in self.projects.values():
            if project.lead is None and space in project.members:
                return project.slug
        return None

    def role_of_tab(self, space, tab, terminal=None, labels=None):
        """`role_of` for a session in tab `tab` of `space` (WHO-16): `lead` only for the project's lead. Once the choice is bound (PJ-46)
        that is the session with its mark, whatever tab it is in (`labels`: the terminal's, None when they were not read: the terminal
        herdr-task noted); until then, and for a tab named by an endpoint (no `terminal`), the tab of that name. Any other tab of the lead's
        space is a member's, since the lead is the Assistant or that session, never the whole space."""
        name = unicodedata.normalize("NFC", tab.strip()) if tab else None
        for project in self.projects.values():
            if not project.lead_tab or project.lead != space:
                continue
            if project.bound and terminal:
                leads = labels.get("herdr.lead") == project.slug if labels else terminal == project.lead_at
            else:
                leads = project.lead_tab == name
            if leads:
                return "lead", project.slug
        role, slug = self.role_of(space)
        return ("member" if role == "lead" else role), slug

    def in_endpoint(self, actor, endpoint):
        """Whether a tab's session is what a `tab:` endpoint names. The words of a bound lead mean the lead, wherever it is now, and nobody who
        sits in that tab instead (PJ-47)."""
        if actor.kind != "tab" or actor.space != endpoint.space:
            return False
        if any(p.bound and p.lead == endpoint.space and p.lead_tab == endpoint.name for p in self.projects.values()):
            return actor.role == "lead"
        return bool(actor.tab) and unicodedata.normalize("NFC", actor.tab.strip()) == endpoint.name


@dataclass
class LoadResult:
    status: str               # ok | empty | syntax | invalid | unsupported
    problems: list
    model: Model = None
    message: str = ""


def _err(code, path, message):
    return Problem("error", code, path, message)


def _warn(code, path, message):
    return Problem("warning", code, path, message)


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def fold_name(text):
    """A project's name as it is compared (PC-1): one case and one Unicode form (NFKC), so a name typed in another case, or with a
    letter spelled as two code points, is the same name."""
    def form(t):
        return unicodedata.normalize("NFKC", t)
    return form(form(text.strip()).casefold())


def match_projects(wanted, titles):
    """The ids of the projects that answer to `wanted`, of {id: title} (PC-1): the title as written; else the id as written or the title
    in any case and form; else the id in any case. So a title wins over an id that nobody sees, and two answers are never guessed
    between."""
    name = fold_name(wanted)
    typed = unicodedata.normalize("NFC", wanted.strip())
    for hit in (lambda s, t: unicodedata.normalize("NFC", t.strip()) == typed,
                lambda s, t: s == typed or fold_name(t) == name,
                lambda s, t: fold_name(s) == name):
        found = [s for s, t in titles.items() if hit(s, t)]
        if found:
            return found
    return []


def slugify(title):
    """The id a name's Latin letters and digits give, "" when it has none (PC-4)."""
    text = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:40].strip("-")


def said_name(slug, title):
    """How a text names a project for a person or an agent (PC-1): the short id when it reads like the name ("shop" for "Shop"), else
    the name itself, so a made id ("project-2") never stands in for it."""
    one_line = " ".join(str(title).split())
    return slug if not one_line or slugify(one_line) == slug else one_line


def readable(slug, title):
    """True when the id reads like the name, so a text may show the id (PC-1)."""
    return said_name(slug, title) == slug


def said_in(model, slug):
    """said_name of the project `slug` of a model; the id when the model has no such project."""
    project = model.projects.get(slug)
    return said_name(slug, project.title) if project else slug


def project_arg(title, slug):
    """A project's title as a command we print takes it: titles are unique, and an id may read like another project's title (PC-1).
    A title that starts with "-" would be read as an option: then the id."""
    import shlex
    return slug if str(title).startswith("-") else shlex.quote(str(title))


def auto_color(slug):
    """The automatic colour of a project (PJ-45, SB-51): COLORS[FNV-1a 32 bit of the slug's UTF-8 bytes % 8], as project-colour.js
    computes it (lone surrogates count as U+FFFD there; a slug is ASCII)."""
    value = 0x811c9dc5
    for byte in str(slug).encode("utf-8", "replace"):
        value = ((value ^ byte) * 0x01000193) & 0xffffffff
    return COLORS[value % len(COLORS)]


def color_of(project):
    """(name, picked): the colour picked by hand, else the automatic one (PJ-45)."""
    return (project.color, True) if project.color else (auto_color(project.slug), False)


def expand_path(raw, home):
    """`notes_dir` with a leading `~` replaced by `home` and a trailing slash dropped (PJ-36); `raw` was validated."""
    path = home.rstrip("/") + raw[1:] if raw.startswith("~") else raw
    return path.rstrip("/") or "/"


def parse_endpoint(text):
    """('space', ref, None) / ('tab', ref, name); raises ValueError(code, message)."""
    kind, sep, rest = text.partition(":")
    if not sep or kind not in ("space", "tab"):
        raise ValueError("E-ENDPOINT", "endpoint must start with 'space:' or 'tab:', got %r" % text)
    if kind == "space":
        return "space", rest, None
    ref, hash_sep, name = rest.partition("#")
    name = unicodedata.normalize("NFC", name.strip())
    if not hash_sep or not name:
        raise ValueError("E-ENDPOINT", "a tab endpoint is 'tab:<space>#<tab name>' with a non-empty name, got %r" % text)
    return "tab", ref, name


class _Validator:
    def __init__(self, data, default_machine):
        self.data = data
        self.default_machine = default_machine
        self.problems = []
        self.folders = {}
        self._machine = None

    def machine(self):
        if self._machine is None:
            file_machine = self.data.get("machine")
            self._machine = file_machine if isinstance(file_machine, str) and file_machine else self.default_machine()
        return self._machine

    def canon(self, ref):
        return ref if "/" in ref else "%s/%s" % (self.machine(), ref)

    def unknown_fields(self, obj, known, path):
        for key in obj:
            if key not in known:
                self.problems.append(_warn("W-UNKNOWN-FIELD", "%s.%s" % (path, key) if path else key,
                                           "unknown field %r (kept, ignored)" % key))

    def space_ref(self, value, path):
        """Return the canonical ref, or None after recording a problem."""
        if not isinstance(value, str):
            self.problems.append(_err("E-TYPE", path, "a space id must be a string"))
        elif not re.match(SPACE_REF_RE, value):
            self.problems.append(_err("E-SPACEREF", path, "%r is not a space id ([<machine>/]sp<hex>)" % value))
        else:
            return self.canon(value)
        return None

    def endpoint(self, value, path):
        if not isinstance(value, str):
            self.problems.append(_err("E-TYPE", path, "an endpoint must be a string"))
            return None
        try:
            kind, ref, name = parse_endpoint(value)
        except ValueError as e:
            self.problems.append(_err(e.args[0], path, e.args[1]))
            return None
        space = self.space_ref(ref, path)
        return Endpoint(kind, space, name) if space else None

    def run(self):
        d = self.data
        self.unknown_fields(d, _TOP, "")
        version = d.get("version")
        if not _is_int(version) or version < 1:
            self.problems.append(_err("E-VERSION", "version", "'version' is required and must be an integer >= 1"))
        if "machine" in d and not (isinstance(d["machine"], str) and d["machine"]):
            self.problems.append(_err("E-TYPE", "machine", "'machine' must be a non-empty string"))
        projects = self.projects(d)
        home = self.home(d)
        self.dup_roles(projects, home)
        policy = self.policy(d)
        names = self.names(d)
        self.folders = self.recorded(d, "folders", "a folder")
        self.enforcement(d)
        return projects, home, policy, names

    def projects(self, d):
        if "projects" not in d:
            self.problems.append(_err("E-REQUIRED", "projects", "'projects' is required (may be {})"))
            return {}
        if not isinstance(d["projects"], dict):
            self.problems.append(_err("E-TYPE", "projects", "'projects' must be an object"))
            return {}
        out = {}
        for slug, raw in d["projects"].items():
            path = "projects." + slug
            if not re.match(SLUG_RE, slug):
                self.problems.append(_err("E-SLUG", path, "project key %r must match %s" % (slug, SLUG_RE)))
                continue
            if not isinstance(raw, dict):
                self.problems.append(_err("E-TYPE", path, "a project must be an object"))
                continue
            out[slug] = self.project(slug, raw, path)
        return out

    def project(self, slug, raw, path):
        self.unknown_fields(raw, _PROJECT, path)
        title = raw.get("title", slug)
        if not isinstance(title, str):
            self.problems.append(_err("E-TYPE", path + ".title", "'title' must be a string"))
        status = raw.get("status", "active")
        if not isinstance(status, str):
            self.problems.append(_err("E-TYPE", path + ".status", "'status' must be a string"))
        elif status not in ("active", "paused"):
            self.problems.append(_err("E-ENUM", path + ".status", "'status' must be \"active\" or \"paused\""))
        icon = raw.get("icon", DEFAULT_ICON)
        if not isinstance(icon, str) or not icon:
            self.problems.append(_err("E-TYPE", path + ".icon", "'icon' must be a non-empty string"))
        lead, lead_tab = None, None
        if "lead" in raw:
            lead, lead_tab = self.lead(raw["lead"], path + ".lead")
        members = self.members(raw, path)
        if raw.get("members", []) == []:
            self.problems.append(_warn("W-NO-MEMBERS", path + ".members", "the project has no members"))
        links = self.links(slug, raw, path, lead, members, lead_tab)
        return Project(slug, title, status, lead, members, links, icon, lead_tab, self.notes_dir(raw, path),
                       self.project_policy(raw, path), color=self.color(raw, path))

    def color(self, raw, path):
        """The optional `color` (PJ-45): one of the eight names of COLORS, as written (lower case); anything else is an error."""
        if "color" not in raw:
            return None
        value = raw["color"]
        if not isinstance(value, str):
            self.problems.append(_err("E-TYPE", path + ".color", "'color' must be a string"))
            return None
        if value not in COLORS:
            self.problems.append(_err("E-ENUM", path + ".color", "'color' must be one of %s, got %r" % (", ".join(COLORS), value)))
            return None
        return value

    def project_policy(self, raw, path):
        """`projects.<slug>.policy` (NEWS-29): only `news_nudge`, a boolean, true by default."""
        if "policy" not in raw:
            return True
        value = raw["policy"]
        if not isinstance(value, dict):
            self.problems.append(_err("E-TYPE", path + ".policy", "'policy' must be an object"))
            return True
        self.unknown_fields(value, _PROJECT_POLICY, path + ".policy")
        nudge = value.get("news_nudge", True)
        if not isinstance(nudge, bool):
            self.problems.append(_err("E-TYPE", path + ".policy.news_nudge", "must be a boolean"))
            return True
        return nudge

    def notes_dir(self, raw, path):
        """The optional absolute `notes_dir` (PJ-36): "/abs", "~" or "~/..." (not `~user`); anything else is an error."""
        if "notes_dir" not in raw:
            return None
        value = raw["notes_dir"]
        if not isinstance(value, str):
            self.problems.append(_err("E-TYPE", path + ".notes_dir", "'notes_dir' must be a string"))
            return None
        value = value.strip()
        if not (value.startswith("/") or value == "~" or value.startswith("~/")):
            self.problems.append(_err("E-PATH", path + ".notes_dir",
                                      "'notes_dir' must be an absolute path (/... or ~/...), got %r" % raw["notes_dir"]))
            return None
        return value

    def lead(self, value, path):
        """(canonical lead space, tab name or None): a bare space id, or 'tab:<space>#<tab name>' (PJ-32)."""
        if isinstance(value, str) and value.startswith("tab:"):
            endpoint = self.endpoint(value, path)
            return (endpoint.space, endpoint.name) if endpoint else (None, None)
        return self.space_ref(value, path), None

    def members(self, raw, path):
        value = raw.get("members", [])
        if not isinstance(value, list):
            self.problems.append(_err("E-TYPE", path + ".members", "'members' must be an array"))
            return []
        out = []
        for i, ref in enumerate(value):
            canon = self.space_ref(ref, "%s.members[%d]" % (path, i))
            if canon:
                out.append(canon)
        return out

    def links(self, slug, raw, path, lead, members, lead_tab=None):
        value = raw.get("links", [])
        if not isinstance(value, list):
            self.problems.append(_err("E-TYPE", path + ".links", "'links' must be an array"))
            return []
        inside = set(members) | ({lead} if lead else set())
        out, seen = [], set()
        for i, item in enumerate(value):
            lpath = "%s.links[%d]" % (path, i)
            if not isinstance(item, dict):
                self.problems.append(_err("E-TYPE", lpath, "a link must be an object"))
                continue
            self.unknown_fields(item, _LINK, lpath)
            ends = {}
            for side in ("from", "to"):
                if side not in item:
                    self.problems.append(_err("E-REQUIRED", "%s.%s" % (lpath, side), "'%s' is required" % side))
                else:
                    ends[side] = self.endpoint(item[side], "%s.%s" % (lpath, side))
            bidirectional = item.get("bidirectional", False)
            if not isinstance(bidirectional, bool):
                self.problems.append(_err("E-TYPE", lpath + ".bidirectional", "'bidirectional' must be a boolean"))
                bidirectional = False
            note = item.get("note", "")
            if not isinstance(note, str):
                self.problems.append(_err("E-TYPE", lpath + ".note", "'note' must be a string"))
                note = ""
            src, dst = ends.get("from"), ends.get("to")
            if not (src and dst):
                continue
            if src.space not in inside:
                self.problems.append(_err("E-LINK-FROM", lpath + ".from",
                                          "the space in 'from' must belong to project %r (lead or member)" % slug))
            link = Link(slug, i + 1, src, dst, bidirectional, note)
            out.append(link)
            self.link_warnings(link, lpath, lead, members, seen, lead_tab)
        return out

    def link_warnings(self, link, lpath, lead, members, seen, lead_tab=None):
        key = (link.src, link.dst)
        builtin = (link.src.kind == link.dst.kind == "space" and lead is not None and not lead_tab and (
            (link.src.space == lead and link.dst.space in members)
            or (link.dst.space == lead and link.src.space in members)))
        if lead_tab and lead is not None:       # the builtin rule between the lead tab and the members' Assistants (PJ-33)
            tab_end = Endpoint("tab", lead, lead_tab)
            builtin = (link.src == tab_end and link.dst.kind == "space" and link.dst.space in members) or (
                link.dst == tab_end and link.src.kind == "space" and link.src.space in members)
        if key in seen:
            self.problems.append(_warn("W-LINK-REDUNDANT", lpath, "duplicate of an earlier link"))
        elif link.src == link.dst:
            self.problems.append(_warn("W-LINK-REDUNDANT", lpath, "'from' and 'to' are the same endpoint"))
        elif builtin:
            self.problems.append(_warn("W-LINK-REDUNDANT", lpath, "repeats the built-in member <-> lead rule"))
        seen.add(key)

    def home(self, d):
        value = d.get("home", [])
        if not isinstance(value, list):
            self.problems.append(_err("E-TYPE", "home", "'home' must be an array"))
            return []
        return [c for c in (self.space_ref(ref, "home[%d]" % i) for i, ref in enumerate(value)) if c]

    def dup_roles(self, projects, home):
        taken = {}
        for slug, project in projects.items():
            for path, space in [("projects.%s.lead" % slug, project.lead)] + [
                    ("projects.%s.members[%d]" % (slug, i), m) for i, m in enumerate(project.members)]:
                self.claim(taken, path, space)
        for i, space in enumerate(home):
            self.claim(taken, "home[%d]" % i, space)

    def claim(self, taken, path, space):
        if space is None:
            return
        if space in taken:
            self.problems.append(_err("E-DUP-MEMBER", path, "%s is already used at %s (a space has one role in one project)"
                                      % (space, taken[space])))
        else:
            taken[space] = path

    def policy(self, d):
        raw = d.get("policy", {})
        policy = dict(DEFAULT_POLICY)
        if not isinstance(raw, dict):
            self.problems.append(_err("E-TYPE", "policy", "'policy' must be an object"))
            return policy
        self.unknown_fields(raw, DEFAULT_POLICY, "policy")
        for key, value in raw.items():
            path = "policy." + key
            if key in _POLICY_ENUMS:
                if not isinstance(value, str):
                    self.problems.append(_err("E-TYPE", path, "must be a string"))
                elif value not in _POLICY_ENUMS[key]:
                    self.problems.append(_err("E-ENUM", path, "must be one of %s" % ", ".join(_POLICY_ENUMS[key])))
                else:
                    policy[key] = value
            elif key in _POLICY_RANGES:
                lo, hi = _POLICY_RANGES[key]
                if not _is_int(value):
                    self.problems.append(_err("E-TYPE", path, "must be an integer"))
                elif not lo <= value <= hi:
                    self.problems.append(_err("E-RANGE", path, "must be between %d and %d" % (lo, hi)))
                else:
                    policy[key] = value
            elif key == "worker_as_space":
                if not isinstance(value, bool):
                    self.problems.append(_err("E-TYPE", path, "must be a boolean"))
                else:
                    policy[key] = value
        return policy

    def enforcement(self, d):
        value = d.get("enforcement", "observe")
        if not isinstance(value, str):
            self.problems.append(_err("E-TYPE", "enforcement", "'enforcement' must be a string"))
        elif value not in ENFORCEMENT_MODES:
            self.problems.append(_err("E-ENUM", "enforcement", "'enforcement' must be one of %s" % ", ".join(ENFORCEMENT_MODES)))
        else:
            return value
        return "observe"

    def names(self, d):
        return self.recorded(d, "names", "a name")

    def recorded(self, d, key, what):
        """names and folders (PJ-43): an object of space id -> string, the ids as everywhere else."""
        raw = d.get(key, {})
        if not isinstance(raw, dict):
            self.problems.append(_err("E-TYPE", key, "'%s' must be an object" % key))
            return {}
        out = {}
        for ref, value in raw.items():
            path = "%s.%s" % (key, ref)
            canon = self.space_ref(ref, path)
            if not isinstance(value, str):
                self.problems.append(_err("E-TYPE", path, "%s must be a string" % what))
            elif canon:
                out[canon] = value
        return out


def _syntax_problem(e):
    return _err("E-SYNTAX", "$", "not valid JSON: %s (line %d, column %d)" % (e.msg, e.lineno, e.colno))


def d_enforcement(data):
    value = data.get("enforcement", "observe")
    return value if value in ENFORCEMENT_MODES else "observe"


def load_text(text, default_machine):
    if not text.strip():
        return LoadResult("empty", [_err("E-EMPTY", "$", "the file is empty")])
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        return LoadResult("syntax", [_syntax_problem(e)])
    except RecursionError:
        return LoadResult("syntax", [_err("E-SYNTAX", "$", "not valid JSON: nested too deeply")])
    if not isinstance(data, dict):
        return LoadResult("syntax", [_err("E-SYNTAX", "$", "the root must be a JSON object")])
    version = data.get("version")
    if _is_int(version) and version > SUPPORTED_VERSION:
        message = ("projects.json is version %d, this herdr-projects understands %d. "
                   "Update Skepr (skepr update)" % (version, SUPPORTED_VERSION))
        return LoadResult("unsupported", [], None, message)
    v = _Validator(data, default_machine)
    projects, home, policy, names = v.run()
    errors = [p for p in v.problems if p.level == "error"]
    if errors:
        return LoadResult("invalid", v.problems)
    model = Model(v.machine(), projects, home, policy, names, d_enforcement(data), v.folders)
    return LoadResult("ok", v.problems, model)
