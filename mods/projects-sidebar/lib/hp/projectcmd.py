"""hp project (docs/projects/09 section 3.8, PC-*): read, plan, validate and write projects.json by names; backup, log, undo, guard."""
import hashlib
import json
import os
import re
import shlex
import sys

from hp import identity, leads, schema, stale, undo, words
from hp.adapter import ExternalError
from hp.fsutil import atomic_write
from hp.projectops import (Asks, Change, Denied, Doc, NOBODY, Refused, Spaces, SETTINGS, diff_lines, dumps, norm, op_add, op_delete, op_lead, op_new,
                           op_remove, op_rename, op_repair, op_repair_as, op_set, op_status, describe_lead)
from hp.resolve import NO_NAME

BACKUPS_KEPT = 20
WRITES = ("new", "add", "remove", "rename", "delete", "lead", "set", "pause", "resume", "repair", "undo")
NEXT_KINDS = ("none", "space", "session", "tab")
NEXT = ("next_none", "next_space", "next_session", "next_tab")             # who leads next (PC-37), as lead_target reads them
NO_SPACES = ("pause", "resume")        # these name no space and change none, so they work without the window (PC-23)
BACKUP_RE = re.compile(r"^projects\.json\.\d{8}T\d{6}Z-\d+$")
ROLES_LINE = "The roles refresh on each terminal's next prompt: nothing needs a restart."
TAB_LINE = "The lead is a session of the person's: it hears that with its next prompt, and stays the lead wherever in its space it is put."


# ---- the guard (PC-17, PC-18) -------------------------------------------------------------------

def who_is(actor):
    if actor.kind == "person":
        return "person"
    if actor.unidentified:
        return "unknown"
    if actor.kind == "tab":
        return 'tab "%s" in %s' % (actor.tab, actor.space_name or actor.space)
    return "%s of %s" % (actor.kind, actor.space_name or actor.space)


def guard(ctx, cli, model, command):
    """The caller's description, or Denied: a member space's Assistant and a task worker of a project may not change projects
    (a soft check, not a lock: a plain tab is the person's own session and cannot be told apart from the person)."""
    resolver = cli.make_resolver(ctx, model)
    me = resolver.resolve(cli.caller_terminal(ctx), ctx.environ.get("HP_AS")).actor
    if me.unidentified:                        # PC-18: let through, and write it down
        ctx.log_unknown("project command by an unidentified caller", me.terminal, "project " + ctx.args.action,
                        [c.to_dict() for c in me.candidates])
        return "unknown"
    if me.kind in ("assistant", "worker") and model is not None and me.space:
        project = me.project if me.role in ("member", "lead") else model.leadless_project_of(me.space)
        title = model.projects[project].title if project else None
        member = project and (me.role == "member" or model.leadless_project_of(me.space))
        if me.kind == "worker" and project or me.kind == "assistant" and member:
            what = "the Assistant of" if me.kind == "assistant" else "a task worker of"
            raise Denied('you are %s %s, a space of project "%s"; project changes are the person\'s: ask the person to run this '
                         "(or to confirm it in their own session)" % (what, me.space_name or me.space, title))
    return who_is(me)


# ---- spaces by name -----------------------------------------------------------------------------

def space_index(resolver, doc):
    """The window's spaces; raises ExternalError (code 6) when Herdr does not answer at all."""
    rows = resolver.spaces()
    return Spaces(rows, doc.taken(), local=resolver.local_machine(), complete=resolver.spaces_complete(),
                  machines=resolver.machines_for(stale.recorded_ids(doc)))


def closed_spaces(ctx, loaded, resolver, slugs=None, with_unknown=False):
    """The entries of the usable projects.json that are not live now, as stale.Stale (reopened, closed, ambiguous; with `with_unknown`
    also the away ones, and the cannot-tell ones when the window's list is not whole): what hp project show, hp status and hp doctor
    say about a space that was closed (PC-24, PC-27, DOC-20, PJ-44)."""
    if loaded.status != "ok":
        return []
    try:
        raw = _read(ctx.projects_path)
        doc = Doc(json.loads(raw.decode("utf-8")), loaded.model.machine)
        spaces = Spaces(resolver.spaces(), (), local=resolver.local_machine(), complete=resolver.spaces_complete(),
                        machines=resolver.machines_for(stale.recorded_ids(doc)))
        return stale.find_stale(doc, spaces, slugs=slugs, with_unknown=with_unknown)
    except (ExternalError, ValueError, OSError, AttributeError):
        return []


def reopened_as(spaces, item):
    """The name of the open space a recorded id was reopened as (name and folder agree), or None (PC-27, PJ-44)."""
    return spaces.name(item.twin) if item.twin else None


def name_only_as(spaces, item):
    """The name of the one open space that has the recorded name when no folder was recorded (an offer, never an identity), or None."""
    return spaces.name(item.target) if item.target and item.basis == "name" else None


def identity_words(item):
    """The words after a name that is not open and not reopened: "closed", "ambiguous: 2 open spaces are called Docs", "away: ..."."""
    if item.state == "ambiguous":
        return "ambiguous: %s" % item.why
    if item.state == "unknown":
        return "away: another machine" if item.reason == "away" else "cannot tell"
    return "closed"


def find_tab_lead(resolver, spaces, text):
    """("tab", canonical space, tab name) for "<space name>#<tab name>"."""
    if "#" not in text:
        raise Refused('--tab wants "<space name>#<tab name>", for example "my-space#Main": got %r' % text)
    first_error = None
    for at in [i for i, ch in enumerate(text) if ch == "#"]:
        try:
            canonical = spaces.find(text[:at])
        except Refused as e:
            first_error = first_error or e
            continue
        tabs = resolver.tabs_of_space(canonical)
        if tabs is None:
            raise ExternalError("herdr-app ls is not answering, so the tab cannot be checked")
        name = spaces.find_tab(text[at + 1:], spaces.name(canonical) or canonical, [t for t, _terms in tabs])
        return ("tab", canonical, name)
    raise first_error


def find_session_lead(resolver, spaces, terminal):
    """("tab", canonical space, tab name) for a terminal that runs a session of the person's (PC-31)."""
    actor = resolver.resolve(terminal).actor
    if actor.unidentified or actor.kind != "tab" or actor.task or not actor.space:
        raise Refused("%s can't be a lead: it is not a session of the person's in a tab (an Assistant leads by its space)" % terminal)
    if not norm(actor.tab) or actor.tab == NO_NAME:
        raise Refused("the tab of %s has no name: name it in Herdr first" % terminal)
    space = actor.live_space or actor.space
    return ("tab", space, norm(actor.tab))


def lead_target(args, resolver, spaces, dests):
    """The lead the options name, None when there is none of them; `dests`: where argparse keeps (none, space, session, tab)."""
    none, space, session, tab = [getattr(args, dest, None) for dest in dests]
    if none:
        return NOBODY
    if space:
        return ("space", spaces.find(space), None)
    if session:
        return find_session_lead(resolver, spaces, session)
    return find_tab_lead(resolver, spaces, tab) if tab else None


def keep_session(ctx, new, picked, terminal, before):
    """Once projects.json is written: herdr-task binds the choice to its session (PJ-46). `picked`: the ids of the projects whose lead the
    person picked (`hp project lead`, or who leads next, PC-37): to `terminal`, or to whoever is found in the tab. For the others: a lead
    whose space got its new id (repair, add) stays the session it was; `before` is the model from before the write. Returns why it could not
    be done, or None."""
    after = schema.load_text(dumps(new.data), ctx.local_machine).model
    todo = [(slug, terminal, None) for slug in picked] + [
        (p.slug, None, leads.key(p.lead, p.lead_tab)) for p in (before.projects.values() if before else ()) if p.bound
        and p.slug not in picked and p.slug in after.projects and after.projects[p.slug].lead_tab and after.projects[p.slug].lead != p.lead]
    try:
        for one, address, was in todo:
            ctx.adapter.choose_lead(new.data if new.data.get("machine") else dict(new.data, machine=new.machine), one, address, was, leads.path(ctx.adapter))
    except ExternalError as e:
        return str(e)
    return None


# ---- files: backup, log, atomic write ------------------------------------------------------------

def _sha(data):
    return hashlib.sha256(data).hexdigest() if data is not None else None


def _backup_names(data_dir):
    folder = os.path.join(data_dir, "backups")
    return sorted(n for n in os.listdir(folder) if BACKUP_RE.match(n)) if os.path.isdir(folder) else []


def commit(data_dir, path, before, after_text, command, who, ts, undid=None, record=None, then=None):
    """Write projects.json atomically (PC-16). `before` is the file as it was read (bytes, None when it did not exist): when it
    changed since, nothing is written. A backup of `before` is kept, the last 20 (PC-13), with `record`, what undo takes back (PC-32); for
    an undo (`undid`: the name of what it takes back) the replaced file goes to backups/undone/ instead. `then` belongs to the write: when
    it fails, the file is put back. One line goes to log/project.log (PC-14)."""
    try:
        with open(path, "rb") as f:
            now = f.read()
    except FileNotFoundError:
        now = None
    if now != before:
        raise Refused("projects.json changed while this was planned: nothing was written; run the command again")
    folder = os.path.join(data_dir, "backups")
    backup, made = None, []
    stamp = ts.replace("-", "").replace(":", "")
    try:
        if before is not None and undid is None:
            taken = [n for n in _backup_names(data_dir) if n.startswith("projects.json." + stamp)]
            backup = "projects.json.%s-%03d" % (stamp, max([int(n.rpartition("-")[2]) for n in taken] or [0]) + 1)
            made.append(os.path.join(folder, backup))
            atomic_write(made[-1], before, mode=0o600)
        if before is not None and undid is not None:
            undone = os.path.join(folder, "undone")
            seen = [n for n in (os.listdir(undone) if os.path.isdir(undone) else []) if n.startswith("projects.json." + stamp)]
            made.append(os.path.join(undone, "projects.json.%s-%03d" % (stamp, max([int(n.rpartition("-")[2]) for n in seen if n.rpartition("-")[2].isdigit()] or [0]) + 1)))
            atomic_write(made[-1], before, mode=0o600)
        mode = os.stat(path).st_mode & 0o777 if before is not None else 0o600
        after = after_text.encode("utf-8")
        if record is not None:
            made.append(undo.write(data_dir, dict(record, ts=ts, backup=backup, before_sha=_sha(before), after_sha=_sha(after))))
        atomic_write(path, after, mode=mode)
        if then is not None:
            try:
                then()
            except BaseException:
                if before is None:
                    os.unlink(path)
                else:
                    atomic_write(path, before, mode=mode)
                raise
    except BaseException:
        for leftover in made:                 # a write that failed leaves no stray backup that an undo would meet first (PC-16)
            try:
                os.unlink(leftover)
            except OSError:
                pass
        raise
    if before is not None and undid is not None:
        undone = os.path.join(folder, "undone")
        for old in sorted(os.listdir(undone))[:-BACKUPS_KEPT]:
            os.unlink(os.path.join(undone, old))
    if record is not None:
        undo.trim(data_dir)
    for old in _backup_names(data_dir)[:-BACKUPS_KEPT]:
        os.unlink(os.path.join(folder, old))
    line = {"ts": ts, "who": who, "command": command, "before": _sha(before), "after": _sha(after), "backup": backup,
            "undid": undid}
    log = os.path.join(data_dir, "log", "project.log")
    try:                          # the change is written: a log that cannot be written is a warning, never an undo (PC-14)
        os.makedirs(os.path.dirname(log), exist_ok=True)
        with open(log, "a", encoding="utf-8") as f:
            f.write(json.dumps(line) + "\n")
    except OSError as e:
        print("hp project: warning: the change is written but its line could not be added to %s: %s" % (log, e), file=sys.stderr)
    return backup


def _log_entry_of(data_dir, backup):
    """The log line of the write that made `backup`, or {}."""
    try:
        with open(os.path.join(data_dir, "log", "project.log"), encoding="utf-8") as f:
            for text in reversed(f.read().splitlines()):
                entry = json.loads(text)
                if entry.get("backup") == backup:
                    return entry
    except (OSError, ValueError, AttributeError):
        pass
    return {}


def _read(path):
    try:
        with open(path, "rb") as f:
            return f.read()
    except FileNotFoundError:
        return None


# ---- read-only commands ------------------------------------------------------------------------

def lead_words(doc, lead, spaces):
    if lead is None:
        return "no lead"
    name = spaces.name(lead[1]) or doc.ref(lead[1])
    return 'tab "%s" in %s' % (lead[2], name) if lead[0] == "tab" else "Assistant of %s" % name


def _index_or_empty(resolver, doc):
    try:
        return Spaces(resolver.spaces(), doc.taken(), local=resolver.local_machine(), complete=resolver.spaces_complete(),
                      machines=resolver.machines_for(stale.recorded_ids(doc))), True
    except ExternalError:
        return Spaces([], doc.taken(), complete=False), False


def _named(doc, spaces, canonical):
    return spaces.name(canonical) or doc.data.get("names", {}).get(doc.ref(canonical)) or canonical.rpartition("/")[2]


def cmd_list(ctx, cli, doc, resolver):
    spaces, _known = _index_or_empty(resolver, doc)
    items = stale.find_stale(doc, spaces, with_unknown=True)
    rows = []
    for slug, project in doc.projects().items():
        lead = doc.lead(slug)
        count = {}
        for item in items:
            if item.project == slug and item.reason != "cannot-tell":
                word = item.word if item.state != "unknown" else "away"
                count[word] = count.get(word, 0) + 1
        rows.append({"slug": slug, "title": project.get("title", slug), "status": project.get("status", "active"),
                     "lead": None if not lead else {"kind": lead[0], "space": _named(doc, spaces, lead[1]), "tab": lead[2]},
                     "spaces": len(doc.spaces(slug)), "not_open": count})
    lines = ["  %-14s %-18s %-7s %-34s %d space%s%s" % (r["slug"] if schema.readable(r["slug"], r["title"]) else "-", r["title"], r["status"], lead_words(doc, doc.lead(r["slug"]), _Named(doc, spaces)),
                                                         r["spaces"], "" if r["spaces"] == 1 else "s",
                                                         " (%s)" % ", ".join("%d %s" % (n, w) for w, n in sorted(r["not_open"].items())) if r["not_open"] else "")
             for r in rows]
    text = "Projects in %s:\n%s" % (ctx.display_path(ctx.projects_path), "\n".join(lines)) if rows else \
        "no projects in %s (hp project new <name> --space <space name> makes one)" % ctx.display_path(ctx.projects_path)
    cli.emit(ctx.args, {"projects": rows}, text)
    return 0


class _Named:
    """A Spaces look-alike that also knows the file's names, for display."""

    def __init__(self, doc, spaces):
        self.doc, self.spaces = doc, spaces

    def name(self, canonical):
        return _named(self.doc, self.spaces, canonical)


def cmd_show(ctx, cli, doc, resolver):
    slug = doc.find_slug(ctx.args.project)
    project = doc.projects()[slug]
    spaces, _known = _index_or_empty(resolver, doc)
    named = _Named(doc, spaces)
    lead = doc.lead(slug)
    members = doc.members(slug)
    items = {s.space: s for s in stale.find_stale(doc, spaces, slugs=[slug], with_unknown=True)}
    cannot = any(s.reason == "cannot-tell" for s in items.values())
    gone = [named.name(c) for c in doc.spaces(slug) if c in items and items[c].state != "unknown"]
    reopened = {named.name(c): reopened_as(spaces, items[c]) for c in doc.spaces(slug) if c in items and reopened_as(spaces, items[c])}

    arg = schema.project_arg(project.get("title", slug), slug)

    def mark(c):
        item = items.get(c)
        if item is None or item.reason == "cannot-tell":
            return named.name(c)
        if item.state == "reopened":
            return "%s (reopened as %s; not written yet: hp project repair %s)" % (named.name(c), reopened_as(spaces, item), arg)
        if item.state == "closed" and name_only_as(spaces, item):
            return "%s (closed; a space of that name is open, but its folder was never recorded: hp project repair %s)" % (named.name(c), arg)
        return "%s (%s)" % (named.name(c), identity_words(item))
    lead_text = "none yet: the spaces are a group; hp project lead %s --tab/--space ..." % arg if lead is None else \
        ('your session, picked in the tab "%s" in %s' % (lead[2], mark(lead[1])) if lead[0] == "tab" else "the Assistant of %s" % mark(lead[1]))
    title = project.get("title", slug)
    lines = ["Project %s%s" % (title, " (%s)" % slug if schema.readable(slug, title) else ""),
             "  Status:  %s" % project.get("status", "active"),
             "  Lead:    %s" % lead_text,
             "  Members: %s" % (", ".join(mark(c) for c in members) or "none"),
             "  Icon:    %s" % project.get("icon", schema.DEFAULT_ICON)]
    picked = project.get("color") if project.get("color") in schema.COLORS else None        # PJ-45
    colour = picked or schema.auto_color(slug)
    lines.append("  Colour:  %s (%s)" % (colour, "picked" if picked else "automatic"))
    if project.get("notes_dir"):
        lines.append("  Notes:   %s" % project["notes_dir"])
    if cannot:
        lines.append("  Note:    Herdr did not answer, so nothing can be told about these spaces")
    if "policy" in project:
        lines.append("  Policy:  %s" % ", ".join("%s %s" % (k, "on" if v else "off") for k, v in project["policy"].items()))
    data = {"slug": slug, "title": project.get("title", slug), "status": project.get("status", "active"),
            "lead": None if not lead else {"kind": lead[0], "space": named.name(lead[1]), "tab": lead[2]},
            "members": [named.name(c) for c in members], "icon": project.get("icon", schema.DEFAULT_ICON),
            "notes_dir": project.get("notes_dir"), "policy": project.get("policy", {}), "gone": gone, "reopened": reopened,
            "color": colour, "color_picked": bool(picked)}
    cli.emit(ctx.args, {"project": data}, "\n".join(lines))
    return 0


# ---- writing commands --------------------------------------------------------------------------

def apply_edit(ctx, cli, doc, spaces, resolver):
    """Run the requested edit on a copy of `doc`: (new Doc, Change)."""
    args, action = ctx.args, ctx.args.action
    new = doc.copy()
    following = lead_target(args, resolver, spaces, NEXT) if action in ("new", "add", "remove") else None
    if action == "new":
        held = undo.held_ids(undo.deleted(doc, undo.read(ctx.data)), args.name)
        wanted = [spaces.find(s) for s in args.spaces]
        for slug in doc.projects() if args.from_space else ():
            held = [c for c in wanted if c in doc.spaces(slug)]     # the window offers it by a list that may be old: no silent move
            if held:
                raise Refused("%s is in %s already" % (" and ".join(spaces.name(c) for c in held), doc.title(slug)))
        change = op_new(new, spaces, args.name, wanted, args.id, held, following)
    elif action == "repair":
        if not spaces.complete or not spaces.rows:
            raise ExternalError("herdr-app ls is not answering or lists no space, so no space can be called closed: nothing was changed")
        slugs = [new.find_slug(args.project)] if args.project else None
        if bool(args.space) != bool(args.as_space):
            raise Refused("--space and --as go together: hp project repair <project> --space <the recorded name> --as <the open space's name>")
        if args.space:
            if not slugs:
                raise Refused("--space and --as need the project: hp project repair <project> --space <name> --as <name>")
            change = op_repair_as(new, spaces, slugs[0], args.space, args.as_space)
        else:
            change = op_repair(new, spaces, stale.find_stale(new, spaces, slugs=slugs), new.title(slugs[0]) if slugs else None, slugs)
    else:
        slug = new.find_slug(args.project)
        if action == "add":
            change = op_add(new, spaces, slug, [spaces.find(s) for s in args.spaces], following)
        elif action == "remove":
            change = op_remove(new, spaces, slug, args.spaces, following)
        elif action == "rename":
            change = op_rename(new, slug, args.title)
        elif action == "delete":
            change = op_delete(new, slug)
        elif action == "set":
            change = op_set(new, slug, args.key, args.value, args.unset)
        elif action in NO_SPACES:
            change = op_status(new, slug, action)
        else:                                                                          # lead
            target = lead_target(args, resolver, spaces, ("none", "lead_space", "session", "tab"))
            change = op_lead(new, spaces, slug, None if target == NOBODY else target)
    if change.changed and action != "repair":
        if spaces is not None:
            new.refresh_names(change.slug, spaces)
        stale.prune(new)                        # PJ-43: names and folders nothing names any more go
    return new, change


def validated(ctx, text):
    result = schema.load_text(text, ctx.local_machine)
    if result.status != "ok":
        first = next((p for p in result.problems if p.level == "error"), None)
        why = "%s %s %s" % (first.code, first.path, first.message) if first else result.message
        raise Refused("this change would make projects.json invalid (%s): nothing was written" % why)


def run_write(ctx, cli, loaded, model, doc, before_bytes, resolver, who):
    action = ctx.args.action
    ts = ctx.now.strftime("%Y-%m-%dT%H:%M:%SZ")
    command = " ".join(a for a in _command_words(ctx))
    spaces = None if action in NO_SPACES else space_index(resolver, doc)
    try:
        new, change = apply_edit(ctx, cli, doc, spaces, resolver)
    except Asks as question:
        return ask_next(ctx, cli, doc, spaces, question, command)
    after_text, before_text = dumps(new.data), dumps(doc.data)
    if change.changed:
        validated(ctx, after_text)
    plan = ["Plan: " + change.headline] + ["  " + n for n in change.notes]
    if change.changed and spaces is not None and change.slug and change.slug in new.projects():
        plan.append("  %s will have: lead: %s; members: %s" % (new.title(change.slug), describe_lead(new, new.lead(change.slug), spaces),
                                                              ", ".join(_named(new, spaces, c) for c in new.members(change.slug)) or "none"))
    changed = change.changed and after_text != before_text
    again = not changed and action == "lead" and picks_again(ctx, model, resolver, change.slug)      # the same words, another session
    if again:
        change.notes[:] = []
        change.roles = change.tab_lead = True
        plan = ["Plan: " + change.headline, "  projects.json stays as it is; which session leads changes"]
    diff = diff_lines(before_text, after_text) if changed else []
    card = None
    if changed or again:
        card = words.card(action, doc, new, change, spaces)
        plan += words.lines(card)
    data = {"command": command, "id": change.slug or next(iter(undo.touched(doc, new)), None), "plan": plan, "diff": diff, "card": card, "changed": changed or again, "written": False, "backup": None, "notes": [],
            "ask": bool(changed or again) and asks_first(action, doc, new, change)}
    if change.lost:
        data["next_lead"] = words.next_lead(doc, change.lost, spaces, {key: getattr(ctx.args, dest, None) for key, dest in zip(NEXT_KINDS, NEXT)})
    if not changed and not again:
        text = "\n".join(plan + ["Nothing to do: the file is already like that."])
        cli.emit(ctx.args, data, text)
        return 0
    lines = plan + (["Changes to projects.json:"] + ["  " + d for d in diff] if changed else [])
    confirmed, shown = confirm(ctx, cli, data, lines, '"hp project undo" takes it back')
    if not confirmed:
        return 0
    release = None
    picked = [change.slug] if action == "lead" else [one.slug for one in change.lost]
    if (picked or any(p.bound for p in (model.projects.values() if model else ()))):
        try:
            release = ctx.adapter.hold_leads(leads.path(ctx.adapter))        # herdr-task sees both files change at once (PJ-46)
        except ExternalError:
            pass                                                             # keep_session says so below, when it matters
    try:
        record = record_of(ctx, doc, new, change, command, spaces)
        made = undo.made_by(undo.read(ctx.data), doc, change.slug) if changed and action == "rename" and ctx.args.naming else None
        then = None
        if made:                                        # no record of its own: the make's now ends with this name
            record, then = None, name_in_record(ctx.data, made, new, change.slug, before_bytes, after_text)
        backup = commit(ctx.data, ctx.projects_path, before_bytes, after_text, command, who, ts, record=record, then=then) if changed else None
        noted = undo.write(ctx.data, dict(record, ts=ts, backup=None, before_sha=None, after_sha=None)) if again else None
        if made or record:                               # what a toast's Undo takes back: this change and no later one
            data["change"] = undo.identity(made or undo.read(ctx.data)[0])
        failed = keep_session(ctx, new, picked, getattr(ctx.args, "session", None) or getattr(ctx.args, "next_session", None), model)
        if noted and failed:
            os.unlink(noted)                             # nothing changed, so there is nothing to undo
    finally:
        if release:
            release()
    data["written"] = True
    data["backup"] = os.path.join(ctx.data, "backups", backup) if backup else None
    tail = ["Written: %s%s." % (ctx.display_path(ctx.projects_path),
                               " (backup: %s)" % ctx.display_path(data["backup"]) if backup else "")] if changed else []
    if failed:
        data["notes"].append("The session that leads could not be noted: %s. %s" % (failed, "The agent in that tab is taken for the lead once it is the only one there."
                                                                                   if picked else "It stays the lead while it runs; hp doctor says who leads."))
    if change.roles:
        data["notes"].append(ROLES_LINE)
    if change.tab_lead:
        data["notes"].append(TAB_LINE)
    cli.emit(ctx.args, data, "\n".join((tail if shown else lines + tail) + data["notes"]))
    return 0


def asks_first(action, before, after, change):
    """Whether the window asks before it writes this change of what projects hold (SB-76): a lead is concerned (in a project it touches, before
    or after), or a project goes with its last space. Without either the change is made at once, with Undo. Other changes: True."""
    if action not in ("add", "remove"):
        return True
    slugs = undo.touched(before, after)
    return bool(change.lost) or any(s not in after.projects() for s in slugs) or any(
        doc.lead(s) for doc in (before, after) for s in slugs if s in doc.projects())


def ask_next(ctx, cli, doc, spaces, question, command):
    """The lead's space leaves and nobody said who leads next (PC-37): the plan is the question with its answers, and nothing is written.
    With --yes there is no one to ask: refused."""
    asked = words.next_lead(doc, question.lost, spaces)
    says = words.who_led(doc, question.lost, spaces)
    if ctx.args.yes and not ctx.args.dry_run:
        raise Refused("%s Nothing was written: say who leads next (%s)" % (says, "; ".join(c["label"] for c in asked["choices"])))
    plan = ["Plan: " + question.headline, "  " + says]
    data = {"command": command, "plan": plan, "diff": [], "card": None, "changed": True, "written": False, "backup": None, "notes": [], "next_lead": asked, "ask": True}
    how = ["  %s  %s" % ("--next-none" if c["kind"] == "none" else "--next-space %s" % shlex.quote(c["space"]), c["label"]) for c in asked["choices"]]
    if len(question.lost) == 1:
        how.append("  --next-tab <space>#<tab>  a session of yours in a tab of a space that stays")
    cli.emit(ctx.args, data, "\n".join(plan + how + ["Nothing written. Run it again with one of these."]))
    return 0


def confirm(ctx, cli, data, lines, kept):
    """(whether to write, whether the plan was shown): the plan is on the screen before anyone is asked (PC-11). Without a yes it prints
    what there is to say; `kept`: how the change is got back."""
    shown = False
    if ctx.args.dry_run:
        confirmed = False
    elif ctx.args.yes:
        confirmed = True
    elif sys.stdin.isatty():
        out = sys.stderr if ctx.args.json else sys.stdout            # --json keeps stdout for the one JSON document
        print("\n".join(lines), file=out)
        out.write("Write this change? [y/N] ")
        out.flush()
        confirmed, shown = sys.stdin.readline().strip().lower() in ("y", "yes"), True
    else:
        confirmed = False
    if not confirmed:
        tail = ["Nothing written."] if shown else ["Nothing written. Run it again with --yes to write it (%s)." % kept]
        cli.emit(ctx.args, data, "\n".join(tail if shown else lines + tail))
    return confirmed, shown


def name_in_record(data_dir, record, new, slug, before_bytes, after_text):
    """What `commit` runs with the write of a name typed right after "Make it a project": the make's record, ending with the file as
    it is now. Another change in between keeps its place: then undo takes back the project alone, never the whole copy."""
    kept = {k: v for k, v in record.items() if k != "file"}
    kept["projects"] = dict(kept["projects"], **{slug: dict(kept["projects"][slug], after=new.projects()[slug])})
    if record["after_sha"] != _sha(before_bytes):          # something else was written since the make: no whole copy goes back
        kept["before_sha"] = None
    kept["after_sha"] = _sha(after_text.encode("utf-8"))
    path = os.path.join(undo.folder(data_dir), record["file"])
    return lambda: atomic_write(path, json.dumps(kept, ensure_ascii=False, indent=1) + "\n", mode=0o600)


def record_of(ctx, doc, new, change, command, spaces):
    """What undo needs of this change (PC-32), or None when it changes no project. The session that leads is kept with it when the change
    ends its lead: once projects.json says otherwise, herdr-task forgets it."""
    args, action = ctx.args, ctx.args.action
    rebinds = [change.slug] if action == "lead" else []
    slugs = undo.touched(doc, new) or rebinds
    if not slugs:
        return None
    title = new.title(change.slug) if action == "new" else doc.title(slugs[0])
    name = undo.MADE if action == "new" and args.from_space else undo.name_of(action, title, getattr(args, "key", None), undo.and_(change.called) if change.called else None)
    record = undo.make(doc, new, command, action, name, also=rebinds,
                       about=change.slug)
    seen = {c for slug in record["projects"] if slug in doc.projects() for c in doc.spaces(slug)} if spaces is not None else ()
    for key, value_of in (("names", spaces.name), ("folders", spaces.folder)) if seen else ():
        have = {doc.canon(ref) for ref in record[key]}           # what a space is known by once its id is another (PJ-44)
        record[key].update({doc.ref(c): value_of(c) for c in sorted(seen) if c not in have and spaces.name(c) and value_of(c) is not None})
    kept = leads.read(leads.path(ctx.adapter))
    for slug in record["projects"]:
        was = doc.lead(slug) if slug in doc.projects() else None
        now = new.lead(slug) if slug in new.projects() else None
        if was == now and slug not in rebinds:
            continue
        entry = kept.get(slug)
        bound = entry and was and was[0] == "tab" and entry.get("lead") == leads.key(was[1], was[2])
        record["leads"][slug] = {"was": entry if bound else None, "follows": action == "repair" or action == "add" and slug == change.slug}
    return record


# ---- undo (PC-15, PC-32..PC-35) ------------------------------------------------------------------

def older_copy(ctx, doc, before_bytes, records):
    """A backup of before the records (an older hp made it) as a record, when nothing was written since: its log line says the file it left
    is the file as it is now. Else None: such a copy holds every project, so putting it back would take later changes away."""
    now, known = _sha(before_bytes), {r.get("backup") for r in records}
    if any(r.get("after_sha") == now for r in records):
        return None
    for name in reversed(_backup_names(ctx.data)):
        entry = _log_entry_of(ctx.data, name) if name not in known else {}
        if not entry or entry.get("after") != now:
            continue
        try:
            content = _read(os.path.join(ctx.data, "backups", name))
            old = Doc(json.loads(content.decode("utf-8")), doc.machine)
            command = str(entry.get("command"))
            action, _sep, rest = command.partition(" ")
            about = [(len(t), s, t) for s in undo.touched(old, doc)
                     for t in (s, (doc.projects().get(s) or old.projects()[s]).get("title", s), old.projects().get(s, {}).get("title", s))
                     if rest == t or rest.startswith(t + " ")]
            _len, slug, title = max(about) if about else (0, None, None)
            words_, called = rest[len(title) + 1:] if about else "", None                              # what the change is called, from its command
            if about and (words_ or action not in ("add", "remove", "set")):
                called = undo.name_of(action, title, words_.partition(" ")[0], re.split(r" ?--(?:as|space|id) ", words_)[0])
            record = undo.make(old, doc, command, action, called, about=slug)
        except (ValueError, AttributeError, KeyError, TypeError):
            return None
        return dict(record, file=None, backup=name, before_sha=_sha(content), after_sha=now) if record["projects"] else None
    return None


def _only_copies(ctx, records):
    """A sentence about backups no record goes with, or ""."""
    known = {r.get("backup") for r in records}
    known |= {n for n in _backup_names(ctx.data) if "--naming" in str(_log_entry_of(ctx.data, n).get("command"))}    # part of a make
    return " Copies of the whole file that an older version made stay in %s: they hold every project, so undo does not put them back." % (
        ctx.display_path(os.path.join(ctx.data, "backups"))) if set(_backup_names(ctx.data)) - known else ""


def find_change(ctx, doc, before_bytes, kept):
    """(the record to take back, the ids of its projects to take back, the records to drop, the named project's id or None): the newest change
    of the project the person named, or of any project without a name. One the file already is without is passed over."""
    records = undo.read(ctx.data)
    older = older_copy(ctx, doc, before_bytes, records)
    every = ([older] if older else []) + records
    slug = None
    if ctx.args.project and ctx.args.by_id:                    # the window's own calls: a name may be another project's by now
        slug = ctx.args.project
        if slug not in doc.projects() and slug not in undo.deleted(doc, every):
            raise Refused("no project with the id %r to undo a change of" % slug)
    elif ctx.args.project:
        slug = undo.find(doc, every, ctx.args.project)
    record, slugs, dropped = newest_change(doc, every, kept, slug)
    if record:
        return record, slugs, dropped, slug
    raise Refused("nothing to undo%s: no change is kept.%s" % (" in %s" % doc.title(slug) if slug in doc.projects() else "", _only_copies(ctx, records)))


def newest_change(doc, every, kept, slug):
    """(the newest record of `every` with something to take back in project `slug` (None: in any), the ids of its projects, the passed over);
    (None, None, passed over) when there is none."""
    dropped = []
    for record in every:
        if slug and slug not in record["projects"]:
            continue
        slugs = undo.parts_of(record, slug)
        other_lead = any(record["projects"][s]["before"] == record["projects"][s]["after"] and (kept.get(s) or {}).get("at") != (info["was"] or {}).get("at")
                         for s, info in record["leads"].items() if s in slugs)
        if not undo.settled(doc, record, slugs) or other_lead:
            return record, slugs, dropped
        dropped.append((record, slugs))
    return None, None, dropped


def next_undos(ctx, cli, loaded, before_bytes):
    """`hp project undo --next`: what the next undo of each project would take back, for the window's menus (SB-72). It reads and writes
    nothing, asks no window and no guard: {"next": {id: words}, "changes": {id: the change's identity}, "deleted": {"id", "title", "name",
    "at"} or null}."""
    found, deleted, changes = {}, None, {}
    if loaded.status == "ok":
        doc = Doc(json.loads(before_bytes.decode("utf-8")), loaded.model.machine)
        kept = leads.read(leads.path(ctx.adapter))
        records = undo.read(ctx.data)
        older = older_copy(ctx, doc, before_bytes, records)
        every = ([older] if older else []) + records

        def said(record, slug):
            recorded = {doc.canon(ref): value for ref, value in record["names"].items()}

            def name(canonical):
                return recorded.get(canonical) or doc.data.get("names", {}).get(doc.ref(canonical)) or canonical.rpartition("/")[2]

            def title(s):
                return doc.title(s) if s in doc.projects() else undo.title_of(record, s)
            return words.undo_name(record, slug, undo.called(record, slug, title, name), name, doc.machine)

        for slug in doc.projects():
            record = newest_change(doc, every, kept, slug)[0]
            if record:
                found[slug], changes[slug] = said(record, slug), undo.identity(record)
        for slug, title in undo.deleted(doc, every).items():        # newest first
            record, slugs, _dropped = newest_change(doc, every, kept, slug)
            if record and record["projects"][slug]["after"] is None:
                try:                                        # one whose name another project has by now can't come back yet
                    out = undo.take_back(doc, record, slugs, lambda c: c, asked=slug)
                except Refused:
                    continue
                if slug not in out.doc.projects():          # nor one whose spaces are all in other projects (PC-36)
                    continue
                changes[slug] = undo.identity(record)
                if deleted:
                    continue

                def name(canonical):
                    return {doc.canon(ref): value for ref, value in record["names"].items()}.get(canonical) or doc.data.get("names", {}).get(doc.ref(canonical)) or canonical.rpartition("/")[2]

                def titled(s):
                    return doc.title(s) if s in doc.projects() else undo.title_of(record, s)
                deleted = {"id": slug, "title": title, "name": words.deleted_name(record, slug, title, undo.called(record, slug, titled, name)), "at": record.get("ts")}
    data = {"next": found, "changes": changes, "deleted": deleted}
    lines = ["%s: %s" % (s, w) for s, w in found.items()] + (["deleted: %s" % deleted["title"]] if deleted else [])
    cli.emit(ctx.args, data, "\n".join(lines) or "nothing to undo")
    return 0


def use_up(ctx, record, slugs):
    """The record and its backup go: the next undo goes one more change back (PC-15)."""
    whole = set(slugs) == set(record["projects"]) if record["file"] is None else undo.use_up(ctx.data, record, slugs)
    if whole and record.get("backup"):
        try:
            os.unlink(os.path.join(ctx.data, "backups", record["backup"]))
        except OSError:
            pass


def lead_plan(ctx, known, record, slugs):
    """What an undo does about who leads: ({id: the entry that session had}, [ids whose lead is found anew], [ids whose session goes along
    with the space's id], sentences for the card, {id: "back" | "closed" | "unknown"})."""
    entries, anew, follow, lines, states = {}, [], [], [], {}
    for slug in slugs:
        info, project = record["leads"].get(slug), known["projects"].get(slug)
        if not info or project is None:
            continue
        title, tab = project.get("title", slug), str(project.get("lead") or "").startswith("tab:")
        if info["follows"] and tab:
            follow.append(slug)
        elif not info["was"] or not tab:
            anew.append(slug)
            if tab:
                lines.append("Which session led %s was not kept: the agent in that tab is taken for the lead once it is the only one there." % title)
        else:
            entries[slug] = info["was"]
            try:
                states[slug] = "back" if ctx.adapter.lead_again(known, slug, info["was"]) else "closed"
            except ExternalError:
                states[slug] = "unknown"
    return entries, anew, follow, lines, states


def lead_goes(out, doc, kept, entries, anew, name):
    """Says under Goes who stops leading where the file reads the same before and after: another session of the same tab."""
    for slug in list(entries) + anew:
        lead, now, was = out.doc.lead(slug), kept.get(slug) or {}, entries.get(slug)
        if not lead or lead[0] != "tab" or slug not in doc.projects() or doc.lead(slug) != lead or not now.get("at") or now.get("lead") != leads.key(lead[1], lead[2]):
            continue                                        # the lead is another one in the file, which undo.take_back said, or no session had it
        if was and (was.get("at") == now["at"] or was.get("session") and was.get("session") == now.get("session")):
            continue
        out.gone.setdefault(slug, []).insert(0, "%s in %s as the lead of %s" % ("the session picked since" if was else "the pick of one session", undo.who_leads(lead, name), out.doc.title(slug)))


def run_undo(ctx, cli, loaded, before_bytes, resolver, who):
    ts = ctx.now.strftime("%Y-%m-%dT%H:%M:%SZ")
    command = " ".join(_command_words(ctx))
    if loaded.status != "ok":
        if ctx.args.project:
            raise Refused("no project %r: there is no projects.json" % ctx.args.project)
        return whole_copy(ctx, cli, before_bytes, command, who, ts)
    doc = Doc(json.loads(before_bytes.decode("utf-8")), loaded.model.machine)
    where = leads.path(ctx.adapter)
    kept = leads.read(where)
    record, slugs, dropped, slug = find_change(ctx, doc, before_bytes, kept)
    if ctx.args.by_id and slug:                             # the log says the name, as for a command a person typed
        command = "undo " + (doc.title(slug) if slug in doc.projects() else undo.title_of(record, slug))
    spaces, _known = _index_or_empty(resolver, doc)
    recorded = {doc.canon(ref): value for ref, value in record["names"].items()}

    def name(canonical):
        known = spaces.name(canonical) or recorded.get(canonical) or _named(doc, spaces, canonical)
        if record["action"] not in ("add", "remove", "repair"):
            return known
        state = identity.resolve({canonical: set()}, {}, {}, spaces.rows, spaces.local or doc.machine, spaces.complete, machines=resolver.machines_for([canonical]))[canonical].state
        return "the closed %s" % known if state == "closed" else known           # else it and its twin read the same; one that is away is not closed (PC-24)
    out = undo.take_back(doc, record, slugs, name, asked=slug)
    if out.back:
        undo.drop_reopened(out, _index_or_empty(resolver, out.doc)[0], doc)
    known = dict(out.doc.data) if out.doc.data.get("machine") else dict(out.doc.data, machine=doc.machine)
    entries, anew, follow, lines, states = lead_plan(ctx, known, record, out.leads)
    changed = bool(out.back or out.gone)
    lead_goes(out, doc, kept, entries, anew, name)
    one = slug or (record["about"] if record["about"] in slugs else slugs[0])
    title = undo.title_of(record, one)
    called = undo.called(record, one, lambda s: doc.title(s) if s in doc.projects() else undo.title_of(record, s), name)
    if not changed and not entries and not anew:
        raise Refused("the last change%s (%s) cannot be taken back: %s" % (" of %s" % title if slug else "", called, "; ".join(out.stays) or "nothing of it is left"))
    before_text, after_text = before_bytes.decode("utf-8"), dumps(out.doc.data)
    copy = _read(os.path.join(ctx.data, "backups", record["backup"])) if record.get("backup") else None
    if copy is not None and not out.stays and set(slugs) == set(record["projects"]) and (_sha(copy), _sha(before_bytes)) == (record["before_sha"], record["after_sha"]):
        after_text = copy.decode("utf-8")                 # nothing was written since: the very bytes
    if not changed:
        after_text = before_text
    validated(ctx, after_text)
    gone = slug and record["projects"][slug]["after"] is None
    headline = "undo the last change (%s)" % record["command"] if not slug else "undo the last change: %s" % called if gone else \
        "undo the last change of %s: %s" % (doc.title(slug) if slug in doc.projects() else title, called)
    card = words.undo(record, one, doc.title(one) if one in doc.projects() else title, called, out, states, lines)
    plan = ["Plan: " + headline] + words.lines(card) + (["  " + card["note"]] if card["note"] else [])
    diff = diff_lines(before_text, after_text)
    data = {"command": command, "plan": plan, "diff": diff, "card": card, "changed": True, "written": False, "backup": None, "notes": [],
            "undo": {"name": called, "action": record["action"], "project": title, "stays": out.stays, "leads": {undo.title_of(record, s): v for s, v in states.items()}}}
    shown_lines = plan + (["Changes to projects.json:"] + ["  " + d for d in diff] if diff else [])
    confirmed, shown = confirm(ctx, cli, data, shown_lines, "what it replaces is kept in %s" % ctx.display_path(os.path.join(ctx.data, "backups", "undone")))
    if not confirmed:
        return 0
    failed, release = None, None
    if entries or anew or follow:
        try:
            release = ctx.adapter.hold_leads(where)
        except ExternalError:
            if entries:
                raise                                       # the lead could not come back: nothing is written

    def bring_leads():
        if entries:
            ctx.adapter.restore_leads(known, entries, where)
    try:
        if changed:
            commit(ctx.data, ctx.projects_path, before_bytes, after_text, command, who, ts, undid=record.get("backup") or "changes/%s" % record["file"], then=bring_leads)
        else:
            bring_leads()
        try:
            for one in anew:
                ctx.adapter.choose_lead(known, one, None, None, where)
            for one in follow:
                was = doc.lead(one)
                ctx.adapter.choose_lead(known, one, None, leads.key(was[1], was[2]), where)
        except ExternalError as e:
            failed = str(e)
    finally:
        if release:
            release()
    for one, its in [(record, slugs)] + dropped:
        use_up(ctx, one, its)
    data["written"] = True
    if failed:
        data["notes"].append("The session that leads could not be noted: %s. hp doctor says who leads." % failed)
    data["notes"].append(ROLES_LINE)
    tail = ["Written: %s (what it replaced is in %s)." % (ctx.display_path(ctx.projects_path), ctx.display_path(os.path.join(ctx.data, "backups", "undone")))] if changed else []
    cli.emit(ctx.args, data, "\n".join((tail if shown else shown_lines + tail) + data["notes"]))
    return 0


def whole_copy(ctx, cli, before_bytes, command, who, ts):
    """projects.json cannot be read, or is gone: no project of it can be told from another, so undo puts the newest backup back whole
    (PC-35). The plan says so."""
    skipped, content = [], None
    for name in reversed(_backup_names(ctx.data)):
        content = _read(os.path.join(ctx.data, "backups", name))
        if content != before_bytes:
            break
        skipped.append(name)
        content = None
    if content is None:
        raise Refused("nothing to undo: there is no backup of projects.json that differs from it in %s" % ctx.display_path(os.path.join(ctx.data, "backups")))
    made = _log_entry_of(ctx.data, name).get("command")
    after_text = content.decode("utf-8", "replace")
    plan = ["Plan: " + ("undo the last change (%s)" % made if made else "undo: restore the backup %s" % name.replace("projects.json.", "")),
            "  The file cannot be read now, so the whole copy from before that change comes back, with every project as it was then."
            if before_bytes is not None else "  There is no file now, so the whole copy from before that change comes back, with every project as it was then."]
    diff = diff_lines(before_bytes.decode("utf-8", "replace") if before_bytes is not None else "", after_text)
    card = words.undo_whole()
    plan += words.lines(card)
    data = {"command": command, "plan": plan, "diff": diff, "card": card, "changed": True, "written": False, "backup": None, "notes": []}
    lines = plan + ["Changes to projects.json:"] + ["  " + d for d in diff]
    confirmed, shown = confirm(ctx, cli, data, lines, "what it replaces is kept in %s" % ctx.display_path(os.path.join(ctx.data, "backups", "undone")))
    if not confirmed:
        return 0
    commit(ctx.data, ctx.projects_path, before_bytes, after_text, command, who, ts, undid=name)
    for record in undo.read(ctx.data):
        if record.get("backup") in skipped + [name]:
            undo.use_up(ctx.data, record, list(record["projects"]))
    for one in skipped + [name]:
        os.unlink(os.path.join(ctx.data, "backups", one))
    data["written"] = True
    data["notes"].append(ROLES_LINE)
    tail = ["Written: %s (what it replaced is in %s)." % (ctx.display_path(ctx.projects_path), ctx.display_path(os.path.join(ctx.data, "backups", "undone")))]
    cli.emit(ctx.args, data, "\n".join((tail if shown else lines + tail) + data["notes"]))
    return 0


def picks_again(ctx, model, resolver, slug):
    """Whether `hp project lead` with the words projects.json already has still changes who leads: another session, or the tab again after the
    lead's session was closed or put elsewhere."""
    project = model.projects.get(slug) if model else None
    if not project or not project.lead_tab:
        return False
    if ctx.args.session:
        return not project.bound or project.lead_at != ctx.args.session
    leads_now = resolver.lead_terminals(project)
    return project.bound and (not leads_now or norm(leads_now[0][0]) != project.lead_tab)      # closed, or put in another tab since


def _command_words(ctx):
    a = ctx.args
    words = [a.action]
    for key in ("name", "project", "space", "title", "key", "value"):
        value = getattr(a, key, None)
        if value:
            words.append(value if a.action != "repair" or key != "space" else "--space " + value)
    if getattr(a, "as_space", None):
        words.append("--as " + a.as_space)
    words += [flag for flag, key in (("--from-space", "from_space"), ("--naming", "naming")) if getattr(a, key, False)]
    words += [("--space " if a.action == "new" else "") + s for s in getattr(a, "spaces", None) or []]
    if getattr(a, "id", None):
        words.append("--id " + a.id)
    for flag, key in (("--tab", "tab"), ("--session", "session"), ("--space", "lead_space"),
                      ("--next-space", "next_space"), ("--next-session", "next_session"), ("--next-tab", "next_tab")):
        if getattr(a, key, None):
            words.append("%s %s" % (flag, getattr(a, key)))
    for flag, key in (("--none", "none"), ("--unset", "unset"), ("--next-none", "next_none")):
        if getattr(a, key, False):
            words.append(flag)
    return words


def run(ctx):
    from hp import cmdbase as cli      # the helpers it asks for moved out of cli.py (M5.6)
    action = ctx.args.action
    loaded = cli.load_file(ctx)
    if action == "undo" and ctx.args.next:
        return next_undos(ctx, cli, loaded, _read(ctx.projects_path))
    if loaded.exit_code() and (action != "undo" or ctx.args.project):
        print(loaded.error_message() + ("\nhp project undo without a name puts the newest copy of the whole file back." if action == "undo" else ""), file=sys.stderr)
        return loaded.exit_code()
    model = cli.usable_model(ctx, loaded) if loaded.status in ("ok", "missing") else None
    before_bytes = _read(ctx.projects_path)
    try:
        who = guard(ctx, cli, model, action) if action in WRITES else None
        resolver = cli.make_resolver(ctx, model)
        if action == "undo":                                    # it works on a broken file too
            return run_undo(ctx, cli, loaded, before_bytes, resolver, who)
        if loaded.status == "ok":
            doc = Doc(json.loads(before_bytes.decode("utf-8")), loaded.model.machine)
        else:
            doc = Doc.new(ctx.local_machine())
        if action == "list":
            return cmd_list(ctx, cli, doc, resolver)
        if action == "show":
            return cmd_show(ctx, cli, doc, resolver)
        if before_bytes is None and action == "repair":
            cli.emit(ctx.args, {"command": "repair", "plan": [], "diff": [], "changed": False, "written": False, "backup": None, "notes": []},
                     "no projects.json at %s: no projects, nothing to repair" % ctx.display_path(ctx.projects_path))
            return 0
        if before_bytes is None and action != "new":
            raise Refused("no project %r: there is no projects.json yet (hp project new <name> --space <space name> makes it)" % ctx.args.project)
        return run_write(ctx, cli, loaded, model, doc, before_bytes, resolver, who)
    except Denied as e:
        print("hp project: refused: %s" % e, file=sys.stderr)
        return cli.EXIT_DENIED
    except Refused as e:
        print("hp project: %s" % e, file=sys.stderr)
        return cli.EXIT_USAGE
