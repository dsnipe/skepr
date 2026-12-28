"""The read-only commands: validate, resolve-caller, allowed, peers, status, note (docs/projects/09-spec.md section 3).

Split out of cli.py (M5.6). Only `hp` run as one of these commands imports this module, never a hook (HK-PERF-1)."""
import os
import re
import sys

from hp import schema
from hp.actor import endpoint_actor
from hp.adapter import ExternalError
from hp.cmdbase import (EXIT_DENIED, EXIT_FILE, EXIT_OK, EXIT_UNKNOWN_CALLER, TERMINAL_RE, UNKNOWN_CALLER_MSG, UsageError, caller_terminal, emit,
                        evaluate, lead_inbox, load_file, make_resolver, short, space_namer, usable_model)
from hp.engine import Engine
from hp.hookrole import role_output
from hp.inbox import Inbox
from hp.refusal import build as build_refusal


# ---- validate ----------------------------------------------------------------------------------

def cmd_validate(ctx):
    def machine():
        """validate only needs the structure: a failing hc must not hide the file (placeholder name)."""
        try:
            return ctx.local_machine()
        except ExternalError:
            return "this-machine"

    path = ctx.projects_path
    loaded = load_file(ctx, machine)
    problems = loaded.result.problems if loaded.result else []
    data = {"path": path, "status": loaded.status, "problems": [dict(p._asdict()) for p in problems],
            "message": loaded.result.message if loaded.result else loaded.message}
    lines = []
    if loaded.status == "missing":
        lines.append("no projects.json at %s: no projects, everything is allowed" % path)
        code = 1
    elif loaded.status in ("unsupported", "unreadable"):
        lines.append(loaded.error_message())
        code = loaded.exit_code()
    else:
        if loaded.status == "ok":
            problems = list(problems) + notes_dir_warnings(ctx, loaded.model)
            data["problems"] = [dict(p._asdict()) for p in problems]
        lines += ["%s %s %s %s" % (p.level, p.code, p.path, p.message) for p in problems]
        if loaded.exit_code():
            code = EXIT_FILE
        else:
            code = 1 if problems else 0
            lines.append("%s: valid%s" % (path, " (with warnings)" if problems else ""))
    emit(ctx.args, data, "\n".join(lines))
    return code


def notes_dir_warnings(ctx, model):
    """W-NOTES-DIR for a notes_dir inside the folder of one of the project's spaces (PJ-36). Needs Herdr's folders; when it
    does not answer there is simply no warning (validate only needs the structure)."""
    wanted = {slug: p for slug, p in model.projects.items() if p.notes_dir}
    if not wanted:
        return []
    try:
        resolver = make_resolver(ctx, model)
        resolver.local_machine()
    except ExternalError:
        return []
    found = []
    for slug, project in sorted(wanted.items()):
        notes = schema.expand_path(project.notes_dir, ctx.home)
        for space in ([project.lead] if project.lead else []) + list(project.members):
            for folder in resolver.folders_of(space):
                base = folder.rstrip("/")
                if notes == base or notes.startswith(base + "/"):
                    name = space_namer(model, resolver)(space)
                    found.append(schema.Problem("warning", "W-NOTES-DIR", "projects.%s.notes_dir" % slug,
                                                "%s is inside the folder of %s (%s): the person may choose that, but the advice is a "
                                                "place outside every member's repository" % (notes, name, folder)))
    return found


def actor_line(a):
    """One line, groups separated by two spaces (CLI-6)."""
    where = []
    if a.machine:
        where.append("machine=" + a.machine)
    if a.space:
        where.append("space=%s%s" % (short(a.machine, a.space), " (%s)" % a.space_name if a.space_name else ""))
        if a.live_space:                      # HP-40: the recorded id of a space that was closed and opened again; this is where it is now
            where.append("reopened-as=%s" % short(a.machine, a.live_space))
    if a.tab:
        where.append('tab="%s"' % a.tab)
    groups = ["%s  %s" % (a.terminal or "-", a.kind), " ".join(where), "project=%s role=%s" % (a.project or "-", a.role),
              "source=%s%s" % (a.source, "" if a.confidence == "high" else " confidence=" + a.confidence)]
    return "  ".join(g for g in groups if g) if a.kind != "person" else "-  person  role=%s" % a.role


def cmd_resolve(ctx):
    loaded = load_file(ctx)
    model = usable_model(ctx, loaded) if loaded.status in ("ok", "missing") else None
    actor = make_resolver(ctx, model).resolve(caller_terminal(ctx), ctx.environ.get("HP_AS")).actor
    if model is None and actor.kind != "person":
        actor.role, actor.project = "unknown", None     # the file could not be applied (codes 4/5)
    lines = [actor_line(actor)] + ["  candidate: " + actor_line(c) for c in actor.candidates]
    emit(ctx.args, actor.to_dict(), "\n".join(lines))
    if loaded.exit_code():
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    return EXIT_UNKNOWN_CALLER if actor.kind == "unknown" else EXIT_OK


# ---- allowed -----------------------------------------------------------------------------------

def parse_party(ctx, resolver, model, text):
    if text == "-":
        return resolver.resolve(caller_terminal(ctx), ctx.environ.get("HP_AS")).actor
    if text.startswith(("space:", "tab:")):
        try:
            kind, ref, name = schema.parse_endpoint(text)
        except ValueError as e:
            raise UsageError("%s: %s" % (text, e.args[1]))
        if not re.match(schema.SPACE_REF_RE, ref):
            raise UsageError("%s: %r is not a space id ([<machine>/]sp<hex>)" % (text, ref))
        canonical = ref if "/" in ref else "%s/%s" % (model.machine, ref)
        return endpoint_actor(schema.Endpoint(kind, canonical, name), model)
    if re.match(TERMINAL_RE, text):
        return resolver.resolve(text).actor
    raise UsageError("%r is not an endpoint (space:..., tab:...#name), a terminal address or '-'" % text)


def role_word(a):
    if a.kind == "tab" and a.role == "lead":           # the lead tab of a tab-led project (WHO-16)
        return "lead"
    return a.role if a.role not in ("none", "unknown") and a.kind != "tab" else a.kind


def cmd_allowed(ctx):
    args = ctx.args
    loaded = load_file(ctx)
    if loaded.exit_code():
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    model = usable_model(ctx, loaded)
    resolver = make_resolver(ctx, model)
    sender = parse_party(ctx, resolver, model, args.sender)
    recipient = parse_party(ctx, resolver, model, args.recipient)
    if args.strict and sender.unidentified:
        print("herdr-projects: " + UNKNOWN_CALLER_MSG, file=sys.stderr)
        return EXIT_UNKNOWN_CALLER
    inbox = Inbox(os.path.join(ctx.data, "state", "inbox"), ctx.now, model.policy["reply_window_s"])
    engine = Engine(ctx.adapter, model, resolver, inbox)
    decision, decided_for = evaluate(engine, sender, recipient)
    command = "hp allowed %s %s" % (args.sender, args.recipient)
    if decision.rule == "unknown-caller":
        ctx.log_unknown("unknown-caller", sender.terminal, command, [c.to_dict() for c in sender.candidates])
        print("herdr-projects: %s (terminal %s)" % (UNKNOWN_CALLER_MSG, sender.terminal), file=sys.stderr)
    elif decision.rule == "unknown-target":
        ctx.log_unknown("unknown-target", sender.terminal, command, [])
    data = {"allowed": decision.allowed, "rule": decision.rule, "project": decision.project,
            "from": sender.to_dict(), "to": recipient.to_dict(), "reason": "", "hint": ""}
    if decision.allowed:
        where = ", project %s" % schema.said_in(engine.model, decision.project) if decision.project else ""
        text = "allowed: %s→%s (rule: %s%s)" % (role_word(sender), role_word(recipient), decision.rule, where)
        data["reason"] = "rule %s" % decision.rule
    else:
        refusal = build_refusal(engine, decision, decided_for, recipient, ctx.display_path(ctx.projects_path))
        text, data["reason"], data["hint"] = refusal.text, refusal.why, refusal.hint
        if refusal.hidden:
            data["to"].update(space_name=None, tab=None, project=None, role="unknown")
    if args.explain:
        data["trace"] = [list(t) for t in decision.trace]
        text += "\n" + "\n".join("%s %s: %s" % (n, name, "yes" if hit else "no") for n, name, hit in decision.trace)
    emit(args, data, text)
    return EXIT_OK if decision.allowed else EXIT_DENIED


def cmd_route(ctx):
    """hp route FROM TO: the way a message may go, through whom, or why there is none (CLI-32)."""
    from hp import route
    args = ctx.args
    loaded = load_file(ctx)
    if loaded.exit_code():
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    model = usable_model(ctx, loaded)
    resolver = make_resolver(ctx, model)
    resolver.cached_directory = True
    sender, recipient = parse_party(ctx, resolver, model, args.sender), parse_party(ctx, resolver, model, args.recipient)
    inbox = Inbox(os.path.join(ctx.data, "state", "inbox"), ctx.now, model.policy["reply_window_s"])
    data = route.find(Engine(ctx.adapter, model, resolver, None if args.relay else inbox), sender, recipient, ctx.display_path(ctx.projects_path))
    data["reply_window_s"] = model.policy["reply_window_s"]
    if data["allowed"]:
        text = "straight" if len(data["way"]) == 1 else "through " + ", then ".join(x["words"] for x in data["way"][:-1])
    elif data["missing"]:
        text = "no way now: %s isn't running" % " and ".join(data["missing"])
    else:
        text = "no way: %s\nTo open one: %s" % (data["why"], data["hint"])
    emit(args, data, text)
    return EXIT_OK if data["allowed"] else EXIT_DENIED


# ---- peers -------------------------------------------------------------------------------------

def you_are(model, me):
    name = me.space_name or model.names.get(me.space) or "?"
    if me.kind == "person":
        return "You are: a person outside Herdr (no terminal)"
    leadless = model.leadless_project_of(me.space) if me.space else None
    if leadless and me.role == "none" and me.kind != "tab":        # a project without a lead (PJ-40): a group, no rules; a tab says what it is
        return 'You are: space %s of project "%s": this project has no lead yet; nothing is restricted' % (name, schema.said_in(model, leadless))
    if me.kind == "tab":
        return 'You are: tab "%s" in %s' % (me.tab, name) + (' (%s of project "%s")' % (me.role, schema.said_in(model, me.project)) if me.project else "")
    if me.project:
        return 'You are: %s of project "%s" (space %s)' % (me.role, schema.said_in(model, me.project), name)
    if me.role == "home":
        return "You are: home (space %s)" % name
    return "You are: outside any project (space %s)" % name


def peer_row(p, suffix):
    if p.kind == "tab":
        return '  %-6s tab "%s" in %s  (%s)' % (p.address, p.tab, p.space_name, suffix)
    return "  %-6s %-14s %-10s (%s)" % (p.address, p.space_name, p.role or p.kind, suffix)


LEAD_WHY = {
    "no-window": "Herdr's window did not answer (herdr-app ls), so it cannot be found now: try again; if it stays, run hp doctor",
    "no-space": "its space is not open here: open it, then run hp doctor",
    "no-tab": "the space has no tab of that name: open it, or run hp doctor",
    "no-agent": "the tab is open but no agent session runs in it (only a shell%s): start the agent there, then run hp doctor",
}


def unreachable_lead_line(model, resolver, me, peers):
    """The line that says why a project's lead is missing from `peers` while the file names it (SF-126): a lead with no live agent terminal is
    never a silent "(nobody)". Only for the caller's own project, and only when no lead is listed."""
    project = model.projects.get(me.project) if me.project and me.kind != "person" else None
    if not project or not project.lead_tab or me.role == "lead" or any(p.kind == "tab" and p.role == "lead" for p in peers):
        return None
    try:
        state, shells = resolver.lead_state(project)
    except ExternalError:
        state, shells = "no-window", []
    if state == "ok":
        return None                                       # an agent is there: the rules, not the lookup, kept it out
    space = resolver.space_name_of(project.lead) or project.lead
    if state == "closed":
        return 'Project "%s" has no lead now: its session in %s is closed. Only the person picks another (the Lead button, or hp project lead).' % (schema.said_name(project.slug, project.title), space)
    why = LEAD_WHY[state]
    if state == "no-agent":
        why = why % ": %s" % ", ".join(shells) if shells else "the tab is open but holds no agent session: start the agent there, then run hp doctor"
    who = "a session" if project.bound else 'tab "%s"' % project.lead_tab
    return 'The lead of project "%s" is %s in %s, but no live terminal was found: %s.' % (schema.said_name(project.slug, project.title), who, space, why)


def cmd_peers(ctx):
    from hp import members as members_view
    loaded = load_file(ctx)
    if loaded.exit_code():
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    model = usable_model(ctx, loaded)
    resolver = make_resolver(ctx, model)
    me = resolver.resolve(caller_terminal(ctx), ctx.environ.get("HP_AS")).actor
    if me.unidentified:
        emit(ctx.args, {"you": me.to_dict(), "peers": [], "replies": [], "no_assistant": []}, UNKNOWN_CALLER_MSG + ".")
        return EXIT_UNKNOWN_CALLER
    inbox = Inbox(os.path.join(ctx.data, "state", "inbox"), ctx.now, model.policy["reply_window_s"])
    found = Engine(ctx.adapter, model, resolver, inbox).peers(me)
    hours = model.policy["reply_window_s"] // 3600
    lines = [you_are(model, me), "You may message:"]
    lines += [peer_row(p, p.rule) for p in found.peers] or ["  (nobody)"]
    if any(p.kind == "tab" and p.role == "lead" for p in found.peers) and me.kind != "tab":
        # the lead is a session of its own (CLI-24): say how to reach it
        lines.append('The lead is the person\'s own session: message it with herdr-task tell "the lead" "...".')
    lead_line = unreachable_lead_line(model, resolver, me, found.peers)
    if lead_line:
        lines.append(lead_line)
    gone = []
    if me.project and me.kind != "person":
        try:
            gone = members_view.missing(model, resolver, {me.project})
        except ExternalError:
            gone = []                                    # the line is a hint, never a failure
    if gone:
        namer = space_namer(model, resolver)
        lines.append("No Assistant running for: %s" % ", ".join(namer(g["space"]) for g in gone))
    if found.replies:
        lines.append("You may reply to:")
        lines += [peer_row(p, "reply, for %d h after its message" % hours) for p in found.replies]
    lines.append("Replies are allowed to anyone who wrote to you recently and may be answered.")
    emit(ctx.args, {"you": me.to_dict(), "peers": [p.to_dict() for p in found.peers],
                    "replies": [p.to_dict() for p in found.replies],
                    "no_assistant": [space_namer(model, resolver)(g["space"]) for g in gone]}, "\n".join(lines))
    return EXIT_OK


# ---- status ------------------------------------------------------------------------------------

def closed_map(ctx, loaded, resolver, slugs):
    """{space: (state, reopened_as, note)} of the project spaces that are not open now, as `hp status` and `hp portfolio` say them (PC-27, PJ-44)."""
    from hp import projectcmd
    closed = {}
    for s in projectcmd.closed_spaces(ctx, loaded, resolver, slugs, with_unknown=True):
        if s.reason == "cannot-tell":
            continue                                    # Herdr did not answer: the space is "unknown (not answered)" as before, never closed
        twin = resolver.space_name_of(s.twin) if s.twin else None
        offer = resolver.space_name_of(s.target) if s.basis == "name" and s.target else None
        note = {"reopened": None, "ambiguous": s.why, "unknown": "another machine"}.get(s.state) or (
            "a space of that name is open, but its folder was never recorded" if offer else None)
        closed[s.space] = ("away" if s.state == "unknown" else s.state, twin, note)
    return closed


def cmd_status(ctx):
    """hp status [project]: where the project's tasks stand, per space (CLI-26). Read-only, cheap, never fails for a slow space."""
    from hp import news, status as status_view
    loaded = load_file(ctx)
    if loaded.exit_code():
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    model = usable_model(ctx, loaded)
    wanted = ctx.args.project
    if wanted:
        titles = {s: str(p.title) for s, p in model.projects.items()}
        slugs = schema.match_projects(wanted, titles)
        if not slugs:
            raise UsageError("no project %r (the projects: %s)" % (wanted, ", ".join(sorted(titles.values())) or "none"))
    else:
        slugs = sorted(model.projects)
    resolver = make_resolver(ctx, model)
    store = news.Store(os.path.join(ctx.data, "state", "news"), lambda _m: None)
    closed = closed_map(ctx, loaded, resolver, slugs)
    projects = status_view.collect(ctx, model, resolver, slugs, space_namer(model, resolver), store, lead_inbox(ctx), closed)
    emit(ctx.args, {"projects": projects}, status_view.render(projects) if projects else "no projects in %s" % ctx.display_path(ctx.projects_path))
    return EXIT_OK


def cmd_note(ctx):
    args = ctx.args
    out, _kind = role_output(ctx, args.target or caller_terminal(ctx), args.format)
    if out:
        print(out)
    return EXIT_OK
