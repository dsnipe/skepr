"""The project commands: `hp project ...`, `hp sidebar plan`, `hp enforcement` and `hp doctor`'s entry (docs/projects/09-spec.md section 3).

Split out of cli.py (M5.6). Only `hp` run as one of these commands imports this module, never a hook (HK-PERF-1)."""
import json
import os

from hp import enforce
from hp import schema
from hp.adapter import ExternalError
from hp.cmdbase import EXIT_FILE, EXIT_OK, EXIT_VERSION, UsageError, emit, load_file, make_resolver


# ---- hp enforcement ----------------------------------------------------------------------------

SWITCH_TO_BLOCK = 'To switch to blocking, set "enforcement": "block" at the top level of %s.'
SWITCH_TO_OBSERVE = 'It is blocking now; to go back to observing, set "enforcement": "observe" (or remove the line) in %s.'


def event_party(p, model=None):
    """A sender or target of a logged event as one readable phrase; `model` names its project."""
    if not isinstance(p, dict):
        return "?"
    if "given" in p:
        return p["given"]
    name = p.get("name") or p.get("id") or p.get("terminal") or "?"
    if p.get("tab"):
        name = 'tab "%s" in %s' % (p["tab"], name)
    extra = ", ".join(x for x in (p.get("terminal"), (p.get("role") + (" of " + (schema.said_in(model, p["project"]) if model else p["project"]) if p.get("project") else "")) if p.get("role") not in (None, "none") else None) if x)
    return "%s (%s)" % (name, extra) if extra else name


def cmd_enforcement(ctx):
    """`hp enforcement [--since DATE]`: what the blocking hooks refused, or would have refused, newest first (CLI-29). Read-only."""
    args = ctx.args
    if args.since:
        try:
            enforce.parse_since(args.since)
        except ValueError:
            raise UsageError("--since takes a day like 2026-12-06 or a time like 2026-12-06T10:00:00Z, not %r" % args.since)
    loaded = load_file(ctx)
    mode = loaded.model.enforcement if loaded.model else (enforce.DEFAULT_MODE if loaded.status == "missing" else None)
    events = enforce.read_events(ctx.data, args.since)
    blocks, drops = enforce.counts(events)
    path = ctx.display_path(ctx.projects_path)
    switch = SWITCH_TO_OBSERVE if mode == "block" else SWITCH_TO_BLOCK
    since = enforce.read_since(ctx.data)
    if args.json:
        print(json.dumps({"schema": 1, "enforcement": mode, "observing_since": since, "since": args.since,
                          "counts": {"blocks": blocks, "drops": drops}, "events": events, "switch": switch % path}, ensure_ascii=False))
        return EXIT_OK
    lines = ["Enforcement: %s." % {"observe": "observe (the send check and the receive filter log what they would refuse and block nothing)",
                                    "block": "block (they refuse and drop, and log each one)",
                                    None: "unknown (%s is not usable: fix it, then look again)" % path}[mode]]
    if mode == "observe" and since:
        lines.append("Observing since %s." % since)
    window = " since %s" % args.since if args.since else ""
    if not events:
        lines.append("Nothing was refused or would have been refused%s." % window)
    else:
        lines.append("%d send%s and %d incoming message%s%s, newest first:" % (blocks, "" if blocks == 1 else "s", drops, "" if drops == 1 else "s", window))
        for event in events:
            word = "would block" if event.get("mode") == "observe" else "blocked"
            kind = "send" if event.get("hook") == enforce.HOOK_SEND else "incoming"
            lines.append("  %s  %-11s %-8s %s -> %s  [%s]" % (event.get("ts", "?"), word, kind, event_party(event.get("sender"), loaded.model),
                                                           event_party(event.get("target"), loaded.model), event.get("rule", "?")))
            for reason in [r for r in str(event.get("reason", "")).splitlines() if r.strip()][:2]:
                lines.append("      " + reason)
    lines.append(switch % path)
    print("\n".join(lines))
    return EXIT_OK


# ---- doctor ------------------------------------------------------------------------------------

def cmd_doctor(ctx):
    """Read-only checks of the installation (docs/projects/09b 7.8). Never writes: not even the 10 s cache of hc / assistants."""
    from hp import doctor
    ctx.adapter.use_cache = False

    def machine():
        try:
            return ctx.local_machine()
        except ExternalError:
            return "this-machine"

    loaded = load_file(ctx, machine)
    usable = loaded.status != "missing" and not loaded.exit_code()
    interval = (loaded.model.policy if usable else schema.DEFAULT_POLICY)["news_interval_s"]
    checks = doctor.run(ctx, loaded, interval)
    if ctx.args.json:
        print(json.dumps([c._asdict() for c in checks], ensure_ascii=False))
    else:
        print(doctor.render(checks, getattr(ctx.args, "all", False)))
    return doctor.exit_code(checks)


# ---- sidebar ----------------------------------------------------------------------------------

SIDEBAR_WHY = {"empty": "the file is empty", "syntax": "it is not a JSON object", "version": "its version is not 1",
               "too-large": "it is larger than 1 MiB", "unreadable": "it cannot be read"}


def cmd_sidebar(ctx):
    return cmd_sidebar_plan(ctx)


def sidebar_spaces(ctx):
    """{recorded id: {"state", "live"}}: what every id the file names means now, by hp's own rule (PJ-44) on the window list, so that
    a person can compare it with what the mod draws (docs/projects/sidebar-contract.md section 18). {} when hp refuses the file or this
    machine's name is unknown; a window that does not answer makes the states "unknown". Reads only."""
    loaded = load_file(ctx)
    if loaded.status == "missing" or loaded.exit_code():
        return {}
    try:
        found = make_resolver(ctx, loaded.model).identity()
    except ExternalError:
        return {}
    return {rid: {"state": res.state, "live": res.live} for rid, res in found.items()}


def cmd_sidebar_plan(ctx):
    """hp sidebar plan: the lead icons as data and the one-time menu instruction. Read-only (SB-1, SB-6)."""
    from hp import sidebar
    path = ctx.projects_path
    try:
        with open(path, "rb") as f:
            raw = f.read(4 * sidebar.LIMIT + 1)       # at most 4 bytes a character
    except FileNotFoundError:
        raw = None
    except OSError as e:
        raw = e
    if raw is None:
        plan = sidebar.Plan("missing", None, [])
    elif isinstance(raw, OSError):
        plan = sidebar.Plan("unreadable", None, [])
    elif len(raw) > 4 * sidebar.LIMIT:          # more than a million characters whatever they are
        plan = sidebar.Plan("too-large", None, [])
    else:
        try:
            text = raw.decode("utf-8")
            plan = sidebar.plan_text(text, ctx.local_machine)
        except UnicodeDecodeError:
            plan = sidebar.Plan("syntax", None, [])
    leads = {r.lead: r.icon for r in plan.rows}
    projects = [{"slug": r.slug, "status": r.status,
                 "lead": {"space": r.lead, "tab": r.tab, "icon": r.icon} if r.tab else r.lead,      # SB-9: a tab lead is an object
                 "icon": r.icon, "space_name": r.name or r.lead.rpartition("/")[2]} for r in plan.rows]
    # The project structure the window draws (stage 2, T-SB-03). The CLI cannot see the window, so every space the file
    # names is taken as present, in file order; the mod does the same with the spaces that really are there.
    structure = sidebar.project_groups(text, ctx.local_machine, sidebar.named_ids(text, ctx.local_machine)) if plan.status == "ok" \
        else {"groups": [], "ungrouped": [], "layout": []}
    instructions = ["set the icon of space %s to %s in the sidebar menu; the Herdr window draws it from projects.json"
                    % (p["space_name"], p["icon"]) for p in projects]
    marks = sidebar.lead_marks(text, ctx.local_machine) if plan.status == "ok" else {}
    spaces = sidebar_spaces(ctx) if ctx.args.json and plan.status == "ok" else {}
    # The digests that wait in each tab lead's inbox: the sidebar reads the same files for the header's warning mark (docs/projects/sidebar-contract.md section 9).
    news = {}
    for slug in sidebar.inbox_slugs(text, ctx.local_machine) if plan.status == "ok" else []:
        try:
            with open(os.path.join(ctx.data, "state", "news", "lead-inbox", slug + ".json"), encoding="utf-8") as f:
                count = sidebar.inbox_count(f.read(sidebar.LIMIT + 1))
        except (OSError, ValueError):
            count = 0
        if count:
            news[slug] = count
    data = {"path": path, "status": plan.status, "machine": plan.machine, "leads": leads, "projects": projects,
            "marks": marks, "structure": structure, "news": news, "spaces": spaces, "instructions": instructions}
    shown = ctx.display_path(path)
    if plan.status == "missing":
        lines = ["no projects.json at %s: no project, so no lead icon to draw" % shown]
    elif plan.status != "ok":
        lines = ["%s cannot be used for the sidebar (%s): the window draws nothing extra" % (shown, SIDEBAR_WHY[plan.status])]
    elif not projects:
        lines = ["%s has no project with a lead: no lead icon to draw" % shown]
    else:
        lines = ["lead icons from %s (nothing is written):" % shown]
        model = load_file(ctx).model
        said = lambda slug: schema.said_in(model, slug) if model else slug
        lines += ["  %s  lead %s  icon %s  status %s" % (
            said(p["slug"]), 'tab "%s" in space %s' % (p["lead"]["tab"], p["lead"]["space"]) if isinstance(p["lead"], dict) else p["lead"],
            p["icon"], p["status"]) for p in projects]
        for g in structure["groups"]:
            named = said(g["project"])
            lines.append("  group %s: lead %s, members %s" % ("%s (%s)" % (named, g["title"]) if named == g["project"] else named, (('tab "%s" in space %s' % (g["lead"]["tab"], g["lead"]["space"])) if g["lead"]["tab"] else g["lead"]["space"]) if g["lead"] else "none", ", ".join(g["members"]) or "none"))
        lines += ["", "The Herdr window draws these from projects.json when its layout names projects-sidebar (docs/projects/sidebar-contract.md; Skepr's layout does while the Projects add-on is on).",
                  "The web app and the stock sidebar read spaces-chat.icons instead; no command can set it. Once, in the sidebar menu:"]
        lines += ["  " + text for text in instructions]
    emit(ctx.args, data, "\n".join(lines))
    return {"version": EXIT_VERSION, "ok": EXIT_OK, "missing": EXIT_OK}.get(plan.status, EXIT_FILE)


def cmd_project(ctx):
    from hp import projectcmd
    return projectcmd.run(ctx)
