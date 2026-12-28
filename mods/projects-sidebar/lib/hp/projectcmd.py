"""hp project (docs/projects/09 section 3.8, PC-*): read, plan, validate and write projects.json by names; backup, log, undo, guard."""
import hashlib
import json
import os
import re
import sys

from hp import leads, schema, stale, words
from hp.adapter import ExternalError
from hp.fsutil import atomic_write
from hp.projectops import (Change, Denied, Doc, Refused, Spaces, SETTINGS, diff_lines, dumps, norm, op_add, op_delete, op_lead, op_new,
                           op_remove, op_remove_named, op_rename, op_repair, op_repair_as, op_set, op_status, describe_lead)
from hp.resolve import NO_NAME

BACKUPS_KEPT = 20
WRITES = ("new", "add", "remove", "rename", "delete", "lead", "set", "pause", "resume", "repair", "undo")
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


def keep_session(ctx, new, slug, terminal, before):
    """Once projects.json is written: herdr-task binds the choice to its session (PJ-46). For `hp project lead` (`slug`): to `terminal`, or
    to whoever is found in the tab. For any other write: a lead whose space got its new id (repair, add) stays the session it was; `before`
    is the model from before the write. Returns why it could not be done, or None."""
    after = schema.load_text(dumps(new.data), ctx.local_machine).model
    todo = [(slug, terminal, None)] if slug else [
        (p.slug, None, leads.key(p.lead, p.lead_tab)) for p in (before.projects.values() if before else ()) if p.bound
        and p.slug in after.projects and after.projects[p.slug].lead_tab and after.projects[p.slug].lead != p.lead]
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


def commit(data_dir, path, before, after_text, command, who, ts, consume=None):
    """Write projects.json atomically (PC-16). `before` is the file as it was read (bytes, None when it did not exist): when it
    changed since, nothing is written. A backup of `before` is kept, the last 20 (PC-13); for an undo `consume` (a backup's name) is
    removed instead and the replaced file goes to backups/undone/. One line goes to log/project.log (PC-14)."""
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
        if before is not None and consume is None:
            taken = [n for n in _backup_names(data_dir) if n.startswith("projects.json." + stamp)]
            backup = "projects.json.%s-%03d" % (stamp, max([int(n.rpartition("-")[2]) for n in taken] or [0]) + 1)
            made.append(os.path.join(folder, backup))
            atomic_write(made[-1], before, mode=0o600)
        if before is not None and consume is not None:
            undone = os.path.join(folder, "undone")
            seen = [n for n in (os.listdir(undone) if os.path.isdir(undone) else []) if n.startswith("projects.json." + stamp)]
            made.append(os.path.join(undone, "projects.json.%s-%03d" % (stamp, max([int(n.rpartition("-")[2]) for n in seen if n.rpartition("-")[2].isdigit()] or [0]) + 1)))
            atomic_write(made[-1], before, mode=0o600)
        mode = os.stat(path).st_mode & 0o777 if before is not None else 0o600
        after = after_text.encode("utf-8")
        atomic_write(path, after, mode=mode)
    except BaseException:
        for leftover in made:                 # a write that failed leaves no stray backup that an undo would meet first (PC-16)
            try:
                os.unlink(leftover)
            except OSError:
                pass
        raise
    if consume is not None:
        undone = os.path.join(folder, "undone")
        for old in sorted(os.listdir(undone))[:-BACKUPS_KEPT]:
            os.unlink(os.path.join(undone, old))
        os.unlink(os.path.join(folder, consume))
    for old in _backup_names(data_dir)[:-BACKUPS_KEPT]:
        os.unlink(os.path.join(folder, old))
    line = {"ts": ts, "who": who, "command": command, "before": _sha(before), "after": _sha(after), "backup": backup,
            "undid": consume}
    log = os.path.join(data_dir, "log", "project.log")
    try:                          # the change is written: a log that cannot be written is a warning, never an undo (PC-14)
        os.makedirs(os.path.dirname(log), exist_ok=True)
        with open(log, "a", encoding="utf-8") as f:
            f.write(json.dumps(line) + "\n")
    except OSError as e:
        print("hp project: warning: the change is written but its line could not be added to %s: %s" % (log, e), file=sys.stderr)
    return backup


def _log_command_of(data_dir, backup):
    """The command that made `backup` (the log line that names it), or None."""
    try:
        with open(os.path.join(data_dir, "log", "project.log"), encoding="utf-8") as f:
            for text in reversed(f.read().splitlines()):
                entry = json.loads(text)
                if entry.get("backup") == backup:
                    return entry.get("command")
    except (OSError, ValueError):
        pass
    return None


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
    if action == "new":
        change = op_new(new, spaces, args.name, [spaces.find(s) for s in args.spaces], args.id)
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
            change = op_add(new, spaces, slug, spaces.find(args.space))
        elif action == "remove":
            change = op_remove_named(new, spaces, slug, args.space)
        elif action == "rename":
            change = op_rename(new, slug, args.title)
        elif action == "delete":
            change = op_delete(new, slug)
        elif action == "set":
            change = op_set(new, slug, args.key, args.value, args.unset)
        elif action in NO_SPACES:
            change = op_status(new, slug, action)
        else:                                                                          # lead
            if args.none:
                target = None
            elif args.lead_space:
                target = ("space", spaces.find(args.lead_space), None)
            elif args.session:
                target = find_session_lead(resolver, spaces, args.session)
            else:
                target = find_tab_lead(resolver, spaces, args.tab)
            change = op_lead(new, spaces, slug, target)
    if change.changed and action not in ("repair", "undo"):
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
    consume, backup_name, spaces, skipped = None, None, None, []
    if action == "undo":
        backup_name = after_bytes = None
        for name in reversed(_backup_names(ctx.data)):        # the newest backup that differs from the file (PC-15)
            with open(os.path.join(ctx.data, "backups", name), "rb") as f:
                content = f.read()
            if content != before_bytes:
                backup_name, after_bytes = name, content
                break
            skipped.append(name)
        if backup_name is None:
            raise Refused("nothing to undo: there is no backup of projects.json that differs from it in %s"
                          % ctx.display_path(os.path.join(ctx.data, "backups")))
        consume = backup_name
        after_text = after_bytes.decode("utf-8", "replace")
        before_text = before_bytes.decode("utf-8", "replace") if before_bytes is not None else ""
        made = _log_command_of(ctx.data, backup_name)
        change = Change("undo the last change (%s)" % made if made else "undo: restore the backup %s" % backup_name.replace("projects.json.", ""),
                        roles=True)
    else:
        spaces = None if action in NO_SPACES else space_index(resolver, doc)
        new, change = apply_edit(ctx, cli, doc, spaces, resolver)
        after_text = dumps(new.data)
        before_text = dumps(doc.data)
        if change.changed:
            validated(ctx, after_text)
    try:
        now = Doc(json.loads(before_text), doc.machine) if before_text else Doc.new(doc.machine)
        then = Doc(json.loads(after_text), doc.machine)
    except ValueError:                                          # an undo of a file nobody can read: hp's own lines alone
        now = then = None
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
    if (changed or again) and now is not None:
        card = words.card(action, now, then, change, spaces, undoable=before_bytes is not None)
        plan += words.lines(card)
    data = {"command": command, "plan": plan, "diff": diff, "card": card, "changed": changed or again, "written": False, "backup": None, "notes": []}
    if not changed and not again:
        text = "\n".join(plan + ["Nothing to do: the file is already like that."])
        cli.emit(ctx.args, data, text)
        return 0
    lines = plan + (["Changes to projects.json:"] + ["  " + d for d in diff] if changed else [])
    shown = False                      # the plan is on the screen before anyone is asked (PC-11)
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
        tail = ["Nothing written."] if shown else [
            'Nothing written. Run it again with --yes to write it (a backup is kept; "hp project undo" puts it back).']
        cli.emit(ctx.args, data, "\n".join(tail if shown else lines + tail))
        return 0
    release = None
    if action != "undo" and (action == "lead" or any(p.bound for p in (model.projects.values() if model else ()))):
        try:
            release = ctx.adapter.hold_leads(leads.path(ctx.adapter))        # herdr-task sees both files change at once (PJ-46)
        except ExternalError:
            pass                                                             # keep_session says so below, when it matters
    try:
        backup = commit(ctx.data, ctx.projects_path, before_bytes, after_text, command, who, ts, consume=consume) if changed else None
        failed = None if action == "undo" else keep_session(ctx, new, change.slug if action == "lead" else None, getattr(ctx.args, "session", None), model)
    finally:
        if release:
            release()
    for name in skipped:                                  # an undo's skipped backups equal the file it replaced: dropped, so the next undo goes one more change back
        try:
            os.unlink(os.path.join(ctx.data, "backups", name))
        except OSError:
            pass
    data["written"] = True
    data["backup"] = os.path.join(ctx.data, "backups", backup) if backup else None
    tail = ["Written: %s%s." % (ctx.display_path(ctx.projects_path),
                               " (backup: %s)" % ctx.display_path(data["backup"]) if backup else
                               " (the backup was used up; what it replaced is in %s)" % ctx.display_path(os.path.join(ctx.data, "backups", "undone")) if consume else "")] if changed else []
    if failed:
        data["notes"].append("The session that leads could not be noted: %s. %s" % (failed, "The agent in that tab is taken for the lead once it is the only one there."
                                                                                   if action == "lead" else "It stays the lead while it runs; hp doctor says who leads."))
    if change.roles:
        data["notes"].append(ROLES_LINE)
    if change.tab_lead:
        data["notes"].append(TAB_LINE)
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
    words += ["--space " + s for s in getattr(a, "spaces", None) or []]
    if getattr(a, "id", None):
        words.append("--id " + a.id)
    for flag, key in (("--tab", "tab"), ("--session", "session"), ("--space", "lead_space")):
        if getattr(a, key, None):
            words.append("%s %s" % (flag, getattr(a, key)))
    for flag, key in (("--none", "none"), ("--unset", "unset")):
        if getattr(a, key, False):
            words.append(flag)
    return words


def run(ctx):
    from hp import cmdbase as cli      # the helpers it asks for moved out of cli.py (M5.6)
    action = ctx.args.action
    loaded = cli.load_file(ctx)
    if loaded.exit_code() and action != "undo":
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    model = cli.usable_model(ctx, loaded) if loaded.status in ("ok", "missing") else None
    before_bytes = _read(ctx.projects_path)
    try:
        who = guard(ctx, cli, model, action) if action in WRITES else None
        resolver = cli.make_resolver(ctx, model)
        if action == "undo":
            doc = Doc({}, "")                                   # an undo needs no names and works on a broken file
        elif loaded.status == "ok":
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
        if before_bytes is None and action not in ("new", "undo"):
            raise Refused("no project %r: there is no projects.json yet (hp project new <name> --space <space name> makes it)" % ctx.args.project)
        return run_write(ctx, cli, loaded, model, doc, before_bytes, resolver, who)
    except Denied as e:
        print("hp project: refused: %s" % e, file=sys.stderr)
        return cli.EXIT_DENIED
    except Refused as e:
        print("hp project: %s" % e, file=sys.stderr)
        return cli.EXIT_USAGE
