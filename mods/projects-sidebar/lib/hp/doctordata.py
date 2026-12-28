"""hp doctor, the checks of the person's data (DOC-PROJECTS, DOC-NAMES, DOC-STALE-SPACE, DOC-SPACE-FOLDERS, DOC-NOTES-DIR, DOC-LEADLESS, DOC-MEMBER-ASSISTANT,
DOC-LEAD-TAB, DOC-SIDEBAR, DOC-SIDEBAR-SETTINGS): projects.json, its names, spaces, folders and leads, and the sidebar's files. Read-only (DOC-3).

The order the rows come in is the CHECKS table of doctor.py, not this file.
"""
import json
import os

from hp import herdrapp, schema, sidebar
from hp.adapter import ExternalError
from hp.doctorbase import Check, ok, info, warn, fail


def check_projects(env):
    loaded = env.loaded
    path = env.show(env.ctx.projects_path)
    if loaded.status == "missing":
        return warn("DOC-PROJECTS", "no %s yet: no project rules apply (everything is allowed). Make one with: %s project new <name> --space <space name>" % (path, env.hp))
    if loaded.status in ("empty", "syntax", "invalid", "unsupported", "unreadable"):
        return fail("DOC-PROJECTS", "%s: %s. Restore it from projects.json.bak-<UTC> (cp) and run: %s validate" % (
            path, loaded.error_message(), env.hp))
    problems = loaded.result.problems
    if problems:
        return warn("DOC-PROJECTS", "%s is valid with warnings: %s. Run: %s validate" % (
            path, "; ".join("%s %s" % (p.code, p.path) for p in problems[:5]), env.hp))
    return ok("DOC-PROJECTS", "%s is valid (%d projects)" % (path, len(loaded.model.projects)))


def local_spaces(env, model):
    local = model.machine
    spaces = set()          # home spaces are left out on purpose: home is optional, nothing may depend on it (DOC-4)
    for project in model.projects.values():
        spaces |= ({project.lead} if project.lead else set()) | set(project.members)
    return {s for s in spaces if s.rpartition("/")[0] == local}


def check_names(env):
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return info("DOC-NAMES", "skipped: no usable projects.json")
    model = loaded.model
    try:
        assistants = env.ctx.adapter.assistants()
        spaces = {s["id"] for s in env.ctx.adapter.herdr_app_ls()["spaces"]}
    except ExternalError as e:
        return info("DOC-NAMES", "skipped: could not ask Herdr (%s)" % str(e).splitlines()[0][:120])
    from hp.resolve import Resolver
    resolver = Resolver(env.ctx.adapter, env.ctx.local_machine, model)
    resolver.with_assistants = True
    live = resolver.live_of                      # a space closed and opened again has a new id: judged where it is now (DOC-23, HP-40)
    actual = {"%s/%s" % (a.get("machine"), a.get("space")): a.get("space_name") for a in assistants if isinstance(a, dict)}
    wrong = ["%s is %r in projects.json but %r in Herdr" % (s, n, actual[live(s)]) for s, n in sorted(model.names.items())
             if live(s) in actual and actual[live(s)] != n]
    gone = sorted(s for s in local_spaces(env, model) if live(s).rpartition("/")[2] not in spaces)
    if wrong or gone:
        text = "; ".join(wrong + ["space %s is not in Herdr" % s.rpartition("/")[2] for s in gone])
        return warn("DOC-NAMES", "%s. Fix the id or the name in projects.json, then run: %s validate" % (text, env.hp))
    return ok("DOC-NAMES", "names and spaces agree with Herdr")


def check_stale_space(env):
    """One row per project that names a space that is not open (DOC-20, PC-24, PJ-44): WARN for a reopened space (it has a new id; the
    fix is named), a closed or an ambiguous one; INFO for one that is away (another machine) and for a list Herdr did not give."""
    from hp import projectcmd
    from hp.resolve import Resolver
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return info("DOC-STALE-SPACE", "skipped: no usable projects.json")
    resolver = Resolver(env.ctx.adapter, env.ctx.local_machine, loaded.model)
    try:
        resolver.spaces()
    except ExternalError as e:
        return info("DOC-STALE-SPACE", "skipped: could not ask Herdr (%s)" % str(e).splitlines()[0][:120])
    if not resolver.spaces_complete():
        return info("DOC-STALE-SPACE", "skipped: herdr-app ls is not answering or lists no space, so nothing can be told about the spaces (cannot tell, not closed)")
    by_project = {}
    for item in projectcmd.closed_spaces(env.ctx, loaded, resolver, with_unknown=True):
        by_project.setdefault(item.project, []).append(item)
    rows = []
    for slug in sorted(by_project):
        items = by_project[slug]
        title = loaded.model.projects[slug].title
        said = schema.said_name(slug, title)
        away = [i for i in items if i.state == "unknown" and i.reason == "away"]
        shut = [i for i in items if i.state != "unknown"]
        if shut:
            words = []
            for item in shut:
                label = item.name or item.space.rpartition("/")[2]
                if item.state == "reopened":
                    words.append("%s (reopened as %s)" % (label, resolver.space_name_of(item.twin) or item.twin))
                elif item.state == "ambiguous":
                    words.append("%s (ambiguous: %s)" % (label, item.why))
                elif item.target:
                    words.append("%s (closed; a space of that name is open, folder not recorded)" % label)
                else:
                    words.append("%s (closed: %s)" % (label, item.why))
            arg = schema.project_arg(title, slug)
            fix = ("Fix: %s project repair %s" % (env.hp, arg) if any(i.target for i in shut)
                   else "No open space matches: pick one with %s project repair %s --space <name> --as <open space>, take the entry out with %s project remove %s <name>, or open the space again"
                   % (env.hp, arg, env.hp, arg))
            rows.append(warn("DOC-STALE-SPACE", "project %s names %d space%s that %s not open under that id: %s. They have new ids now. %s" % (
                said, len(shut), "" if len(shut) == 1 else "s", "is" if len(shut) == 1 else "are", ", ".join(words), fix)))
        if away:
            rows.append(info("DOC-STALE-SPACE", "project %s: %s on another machine, which this window does not show: cannot tell (away), not closed" % (
                said, ", ".join(i.name or i.space.rpartition("/")[2] for i in away))))
    return rows or ok("DOC-STALE-SPACE", "every space a project names is open")


def check_space_folders(env):
    """INFO: projects with a space whose folder is not recorded, so a space closed and opened again cannot be recognised (DOC-21, PJ-43)."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return info("DOC-SPACE-FOLDERS", "skipped: no usable projects.json")
    model = loaded.model
    rows = []
    for slug in sorted(model.projects):
        project = model.projects[slug]
        spaces = ([project.lead] if project.lead else []) + [m for m in project.members if m != project.lead]
        missing = [s for s in spaces if s.rpartition("/")[0] == model.machine and s not in model.folders]
        if missing:
            rows.append(info("DOC-SPACE-FOLDERS", "project %s: %d space%s with no recorded folder, so %s closed and opened again cannot be recognised: %s project repair %s records %s" % (
                schema.said_name(slug, project.title), len(missing), "" if len(missing) == 1 else "s", "one" if len(missing) == 1 else "a space", env.hp, schema.project_arg(project.title, slug),
                "it" if len(missing) == 1 else "them")))
    return rows or ok("DOC-SPACE-FOLDERS", "every space of a project has its folder recorded")


def check_notes_dir(env):
    """Where a project's lead keeps its notes (DOC-7, PJ-36): INFO when the folder is not there yet (the lead creates it)."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return ok("DOC-NOTES-DIR", "no usable projects.json: no notes folder to look for")
    wanted = sorted((p.slug, schema.expand_path(p.notes_dir, env.ctx.home)) for p in loaded.model.projects.values() if p.notes_dir)
    said = lambda slug: schema.said_in(loaded.model, slug)
    if not wanted:
        return ok("DOC-NOTES-DIR", "no project sets notes_dir: the lead keeps no notes files")
    missing = [(s, d) for s, d in wanted if not os.path.isdir(d)]
    if missing:
        return info("DOC-NOTES-DIR", "; ".join("the notes folder %s of project %s does not exist yet (the lead creates it with the first note)" % (d, said(s))
                                                  for s, d in missing))
    return ok("DOC-NOTES-DIR", "the notes folder exists: " + "; ".join("%s (%s)" % (d, said(s)) for s, d in wanted))


def check_leadless(env):
    """One INFO per project of two or more spaces without a lead (DOC-9, Q-30): it is only a group until a lead is added."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return ok("DOC-LEADLESS", "no usable projects.json: no project to look at")
    rows = []
    for p in sorted(loaded.model.projects.values(), key=lambda p: p.slug):
        spaces = len(set(p.members))
        if p.lead is None and spaces >= 2:
            rows.append(info("DOC-LEADLESS", "project %s has %d spaces and no lead yet: add one (lead in projects.json)" % (schema.said_name(p.slug, p.title), spaces)))
    return rows or ok("DOC-LEADLESS", "every project of two or more spaces has a lead")


def check_member_assistant(env):
    """Every space of a project has an Assistant running (DOC-13, Q-31): WARN for a project with a lead, INFO for one without."""
    from hp import members
    from hp.resolve import Resolver
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return ok("DOC-MEMBER-ASSISTANT", "no usable projects.json: no member to look at")
    resolver = Resolver(env.ctx.adapter, env.ctx.local_machine, loaded.model)
    try:
        gone = members.missing(loaded.model, resolver)
    except ExternalError as e:
        return info("DOC-MEMBER-ASSISTANT", "skipped: could not list the Assistants (%s)" % str(e).splitlines()[0][:120])
    namer = lambda s: loaded.model.names.get(s) or resolver.space_name_of(s) or s.rpartition("/")[2]
    rows = [(warn if m["led"] else info)("DOC-MEMBER-ASSISTANT", members.sentence(namer(m["space"]), m["shows"], m["is_lead"])) for m in gone]
    return rows or ok("DOC-MEMBER-ASSISTANT", "every space of a project has an Assistant running")


def check_lead_tab(env):
    """A lead that is a session of its own is there, and is one session (DOC-5, WHO-16, PJ-46): else the project has no lead until the person
    picks one, or nobody can say which of the agents in the tab it is."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return ok("DOC-LEAD-TAB", "no usable projects.json: no lead to look for")
    tabbed = [p for p in loaded.model.projects.values() if p.lead_tab and p.status == "active"]
    if not tabbed:
        return ok("DOC-LEAD-TAB", "no project's lead is a session of its own")
    from hp.resolve import Resolver
    adapter = env.ctx.adapter
    resolver = Resolver(adapter, env.ctx.local_machine, loaded.model)
    try:
        adapter.herdr_app_ls()
    except ExternalError as e:
        return info("DOC-LEAD-TAB", "could not ask Herdr whether the lead is there (%s)" % str(e).splitlines()[0][:120])
    problems, found, idle = [], [], []
    for p in sorted(tabbed, key=lambda p: p.slug):
        name = loaded.model.names.get(p.lead) or resolver.space_name_of(p.lead) or p.lead.rpartition("/")[2]
        leads = resolver.lead_terminals(p)
        state = resolver.lead_state(p)[0]
        if len(leads) > 1:
            problems.append("%s: %d agents sit in the tab %s of %s (%s), so nobody can tell which one leads and each of them counts as the lead. "
                            "Pick one: the Lead button, or hp project lead %s --session %s"
                            % (schema.said_name(p.slug, p.title), len(leads), p.lead_tab, name, ", ".join(a for _t, a in leads), schema.project_arg(p.title, p.slug), leads[0][1]))
        elif leads:
            found.append("%s: tab %s in %s (%s)" % (schema.said_name(p.slug, p.title), leads[0][0], name, leads[0][1]))
        elif state == "closed":
            problems.append("the project %s has no lead: its session in %s is closed, and nobody takes its place by itself. "
                            "Pick one: the Lead button, or hp project lead %s" % (schema.said_name(p.slug, p.title), name, schema.project_arg(p.title, p.slug)))
        elif state == "no-agent":
            idle.append("the lead of project %s in %s has no agent running (a plain shell only)" % (schema.said_name(p.slug, p.title), name))
        else:
            problems.append("the project %s has no lead until a tab named %s exists in space %s. Create or rename the tab, or pick another lead"
                            % (schema.said_name(p.slug, p.title), p.lead_tab, name))
    if problems:
        return warn("DOC-LEAD-TAB", "; ".join(problems))
    if idle:
        return info("DOC-LEAD-TAB", "; ".join(idle + found) + ". Start Claude there: it gets the role at its start, or with its first prompt")
    return ok("DOC-LEAD-TAB", "the lead is there: " + "; ".join(found))


RANK = {"OK": 0, "INFO": 1, "WARN": 2}


def sidebar_layout(env):
    return herdrapp.active_layout(env.ctx.environ)


def app_home(env):
    """The Herdr app folder: HERDR_APP_HOME when set, else under the root. Read-only."""
    return herdrapp.app_home(env.ctx.environ, env.root)


def web_icons_missing(env, app):
    """The projects whose lead has no (or another) icon in spaces-chat.icons, or None when there is nothing to compare."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return None
    try:
        with open(os.path.join(app, "shared.json"), encoding="utf-8") as f:
            icons = json.load(f).get("spaces-chat", {}).get("icons", {})
    except (OSError, ValueError, AttributeError):
        icons = {}
    if not isinstance(icons, dict):
        icons = {}
    return [schema.said_name(p.slug, p.title) for p in loaded.model.projects.values()
            if p.lead and (icons.get(p.lead) or icons.get(p.lead.rpartition("/")[2])) != p.icon]


def layout_mods(text):
    """Which of our sidebar mods and spaces-chat a layout file names (a quoted name, as a block's "mod" has it)."""
    return [m for m in ("projects-sidebar", "my-sidebar", "spaces-chat") if '"%s"' % m in text]


def check_sidebar(env):
    app = app_home(env)
    parts = []        # (level, message): the worst level speaks, the messages go together
    layout = sidebar_layout(env)
    if layout is None:
        return info("DOC-SIDEBAR", "the active layout is unknown (herdr-app status did not answer): the lead icon was not checked")
    try:
        with open(os.path.join(app, "layouts", layout + ".json"), encoding="utf-8") as f:
            uses = layout_mods(f.read())
    except (OSError, ValueError):
        uses = []
    if uses:
        wrong = web_icons_missing(env, app)
        if wrong:
            how = "set it once in the sidebar menu (run: %s sidebar plan)" % env.hp
            if "spaces-chat" in uses:
                parts.append(("WARN", "the web and stock sidebar do not show the lead icon for %s: %s" % (", ".join(wrong), how)))
            else:
                parts.append(("INFO", "layout %s does not draw spaces-chat.icons, but the web and stock sidebar show no lead icon for %s: %s"
                              % (layout, ", ".join(wrong), how)))
        elif wrong is not None and "spaces-chat" in uses:
            parts.append(("OK", "the lead icons in the sidebar match projects.json"))
    if not uses or not parts:
        parts.append(("INFO", "layout %s: %s" % (layout, "nothing to compare" if uses else "its file in %s was not found or draws none of projects-sidebar, my-sidebar and spaces-chat: nothing to compare" % os.path.join(app, "layouts"))))
    return Check("DOC-SIDEBAR", max((p[0] for p in parts), key=RANK.get), "; ".join(p[1] for p in parts))


def check_sidebar_settings(env):
    """The person's sidebar.json (DOC-17, SB-19): what the sidebar cannot use is one WARN row; the file is only read."""
    path = os.path.join(env.conf, "sidebar.json")
    shown = env.show(path)
    text = None
    try:
        with open(path, "rb") as f:
            text = f.read().decode("utf-8")
    except FileNotFoundError:
        return ok("DOC-SIDEBAR-SETTINGS", "no %s: the sidebar uses its defaults" % shown)
    except UnicodeDecodeError:
        problems = ["it is not UTF-8"]
    except OSError as e:
        problems = ["it cannot be read (%s)" % (e.strerror or e)]
    if text is not None:
        settings, problems = sidebar.read_settings(text)
    if problems:
        named = "; ".join(problems[:5]) + ("; and %d more" % (len(problems) - 5) if len(problems) > 5 else "")
        named = " ".join(named.split())[:400]                    # a key of the file may hold anything: one line, not endless
        return warn("DOC-SIDEBAR-SETTINGS", "%s: %s. The sidebar uses its defaults instead. Fix the file or delete it" % (shown, named))
    changed = sidebar.changed_settings(settings)
    return ok("DOC-SIDEBAR-SETTINGS", "%s: %s" % (shown, "set differently from the defaults: " + ", ".join(changed) if changed else "nothing differs from the defaults"))
