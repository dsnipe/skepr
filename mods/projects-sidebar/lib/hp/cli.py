"""Command line of `hp` (docs/projects/09-spec.md section 3): the parser, the command table and `main`.

The commands themselves live in modules by family (M5.6): cmdbase (what every command needs), cmdread (validate, resolve-caller, allowed,
peers, status, note), cmdnews (the news loop), cmdproject (project, sidebar, enforcement, doctor), and the hooks' own hookcmd and hookrole.
HK-PERF-1: a hook run imports only the hook modules; the table below loads a command's module when the command runs, and a name that
moved is found by `__getattr__` below without importing anything at the top."""
import argparse
import importlib
import json
import os
import sys
import time

_T0 = time.monotonic()      # before our own imports: the line of a slow hook run says how long they took (HK-TO-4)

from hp import hooklimits
from hp import note as notes
from hp.adapter import ExternalError
from hp.cmdbase import (EXIT_DENIED, EXIT_ENV, EXIT_FILE, EXIT_OK, EXIT_UNKNOWN_CALLER, EXIT_USAGE, EXIT_VERSION, FAIL_OPEN,   # noqa: F401
                        HOOK_TIMEOUT_S, READS_REACH_MAP, TERMINAL_RE, UNKNOWN_CALLER_MSG, Context, Loaded, UsageError)

SOURCES = ("startup", "resume", "clear", "compact", "fork")


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise UsageError(message)


def build_parser():
    common = _Parser(add_help=False)
    common.add_argument("--json", action="store_true", help="machine output (schema 1) on stdout")
    common.add_argument("--projects", metavar="PATH", help="projects.json (default: $HP_PROJECTS or CONF)")
    common.add_argument("--home", metavar="DIR", help="replaces $HOME for every path (same as HP_HOME)")
    common.add_argument("--terminal", metavar="ID", help="act as this terminal (default: $HC_TERMINAL_ID)")
    common.add_argument("--no-cache", action="store_true", help="do not use the 10 s cache of hc ls / assistants")
    parser = _Parser(prog="hp", description="herdr-projects: projects, who may write to whom.")
    sub = parser.add_subparsers(dest="command", required=True, parser_class=_Parser)
    sub.add_parser("validate", parents=[common], help="check projects.json (codes 0/1/4/5)")
    sub.add_parser("resolve-caller", parents=[common], help="who is calling (code 3: not determined)")
    allowed = sub.add_parser("allowed", parents=[common], help="may FROM write to TO (code 1: forbidden)")
    allowed.add_argument("sender", metavar="FROM", help="space:<id>, tab:<id>#<name>, a terminal address, or - for the caller")
    allowed.add_argument("recipient", metavar="TO", help="same forms as FROM")
    allowed.add_argument("--strict", action="store_true", help="exit 3 when the sender is unknown")
    allowed.add_argument("--explain", action="store_true", help="print the rules checked")
    way = sub.add_parser("route", parents=[common], help="the way a message from FROM to TO may go, and through whom (code 1: none)")
    way.add_argument("sender", metavar="FROM", help="same forms as for `allowed`")
    way.add_argument("recipient", metavar="TO", help="same forms as FROM")
    way.add_argument("--relay", action="store_true", help="for somebody else's words, handed on: FROM's own right to reply doesn't count")
    sub.add_parser("peers", parents=[common], help="whom may I talk to")
    note = sub.add_parser("note", parents=[common], help="the role block for a terminal (always code 0)")
    note.add_argument("target", nargs="?", metavar="TERMINAL", help="default: the caller")
    note.add_argument("--source", choices=SOURCES, default="startup", help="what started the session (same block for all)")
    note.add_argument("--format", choices=("text", "claude", "codex"), default="text")
    hook = sub.add_parser("hook", parents=[common], help="a hook entry point; input JSON on stdin (always code 0)")
    hook.add_argument("event", metavar="EVENT", help="session-start | pre-tool-use | user-prompt-submit")
    stat = sub.add_parser("status", parents=[common], help="where a project's tasks stand, per space (read-only; all projects without a name)")
    stat.add_argument("project", nargs="?", metavar="PROJECT", help="a project id or title (default: every project)")
    port = sub.add_parser("portfolio", parents=[common], help="what waits on you, per project (read-only; --publish makes it the artifact 'Portfolio')")
    port.add_argument("--publish", action="store_true", help="publish the picture as the artifact 'Portfolio' (a new version each run)")
    port.add_argument("--folder", metavar="DIR", help="with --publish: the folder the artifact belongs to (default: where hp runs)")
    port.add_argument("--id", metavar="ARTIFACT", help="with --publish: the artifact to add a version to (default: the one titled Portfolio)")
    port.add_argument("--out", metavar="DIR", help="write recipe.json into DIR and publish nothing")
    doc = sub.add_parser("doctor", parents=[common], help="check the installation (codes 0 ok, 1 warnings, 7 failures)")
    doc.add_argument("--machine", metavar="NAME", help="also check this linked machine (hp sync, step 8)")
    doc.add_argument("--all", action="store_true", help="also print the OK and INFO rows (the default prints FAIL and WARN only; --json always has all)")
    newsp = sub.add_parser("news", parents=[common], help="the news loop for leads (docs/projects/09a section 6)")
    mode = newsp.add_mutually_exclusive_group(required=True)
    mode.add_argument("--once", action="store_true", help="one tick, for tests and manual checks")
    mode.add_argument("--loop", action="store_true", help="the loop itself (ends on SIGTERM)")
    mode.add_argument("--ensure", action="store_true", help="start the loop unless one runs")
    enf = sub.add_parser("enforcement", parents=[common], help="what the send check and the receive filter refused or would have refused (read-only)")
    enf.add_argument("--since", metavar="DATE", help="only events from this day (YYYY-MM-DD) or time (UTC) on")
    sidebar_p = sub.add_parser("sidebar", help="the lead icon in the sidebar (docs/projects/sidebar-contract.md)")
    sidebar_sub = sidebar_p.add_subparsers(dest="action", required=True, parser_class=_Parser)
    sidebar_sub.add_parser("plan", parents=[common], help="the lead icons as data and the one-time menu instruction (read-only)")

    proj = sub.add_parser("project", help="create and change projects by names (read: list, show; write: new, add, remove, rename, delete, lead, set, pause, resume, repair, undo)")
    psub = proj.add_subparsers(dest="action", required=True, parser_class=_Parser)
    writing = _Parser(add_help=False)
    writing.add_argument("--yes", action="store_true", help="write the change (without it: print the plan and stop; an interactive y also writes)")
    writing.add_argument("--dry-run", action="store_true", help="print the plan, write nothing even with --yes")
    following = _Parser(add_help=False)          # who leads next, when the space the lead lives in leaves its project (PC-37)
    nextg = following.add_mutually_exclusive_group()
    nextg.add_argument("--next-space", metavar="SPACE NAME", help="when the lead's space leaves its project: the Assistant of this space leads it next")
    nextg.add_argument("--next-tab", metavar="SPACE#TAB", help="the same: the person's own session, a tab by names")
    nextg.add_argument("--next-session", metavar="TERMINAL", help="the same: the person's own session, by its terminal")
    nextg.add_argument("--next-none", action="store_true", help="the same: that project goes on without a lead")
    psub.add_parser("list", parents=[common], help="the projects (read-only)")
    p = psub.add_parser("show", parents=[common], help="one project: lead, members, settings (read-only)")
    p.add_argument("project", metavar="PROJECT", help="its id or title")
    p = psub.add_parser("new", parents=[common, writing, following], help="a new project from spaces, with no lead")
    p.add_argument("name", metavar="NAME", help="the title; the id is made from it")
    p.add_argument("--space", dest="spaces", action="append", required=True, metavar="SPACE NAME", help="a space by name (repeat for more)")
    p.add_argument("--id", metavar="ID", help="the project's id (default: made from the name; nobody has to give one)")
    p.add_argument("--from-space", action="store_true", help=argparse.SUPPRESS)      # the window's "Make it a project": what undo calls it
    p = psub.add_parser("add", parents=[common, writing, following], help="add spaces, all or none (one that is in another project moves; a project left without a space goes)")
    p.add_argument("project", metavar="PROJECT")
    p.add_argument("spaces", nargs="+", metavar="SPACE NAME")
    p = psub.add_parser("remove", parents=[common, writing, following], help="take spaces out of a project, all or none (with its last space the project goes)")
    p.add_argument("project", metavar="PROJECT")
    p.add_argument("spaces", nargs="+", metavar="SPACE NAME")
    p = psub.add_parser("rename", parents=[common, writing], help="change the title (the id stays)")
    p.add_argument("project", metavar="PROJECT")
    p.add_argument("title", metavar="NEW TITLE")
    p.add_argument("--naming", action="store_true", help=argparse.SUPPRESS)          # the name typed right after "Make it a project"
    p = psub.add_parser("delete", parents=[common, writing], help="delete the project entry only (spaces are never touched)")
    p.add_argument("project", metavar="PROJECT")
    p = psub.add_parser("lead", parents=[common, writing], help="set or remove the lead")
    p.add_argument("project", metavar="PROJECT")
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument("--tab", metavar="SPACE#TAB", help="the person's own session: a tab, by names")
    group.add_argument("--session", metavar="TERMINAL", help="the person's own session, by its terminal: one of several in a tab")
    group.add_argument("--space", dest="lead_space", metavar="SPACE NAME", help="the Assistant of this space")
    group.add_argument("--none", action="store_true", help="no lead: the spaces stay a group")
    p = psub.add_parser("set", parents=[common, writing], help="set notes_dir, icon, status, policy.news_nudge or color")
    p.add_argument("project", metavar="PROJECT")
    p.add_argument("key", metavar="KEY")
    p.add_argument("value", nargs="?", metavar="VALUE")
    p.add_argument("--unset", action="store_true", help="remove the setting (back to its default)")
    for action, words in (("pause", "stop the news to the lead (status paused); the rules stay"), ("resume", "start them again (status active)")):
        p = psub.add_parser(action, parents=[common, writing], help=words)
        p.add_argument("project", metavar="PROJECT")
    p = psub.add_parser("repair", parents=[common, writing], help="put the reopened space where a closed one stood (a space closed and opened again has a new id)")
    p.add_argument("project", nargs="?", metavar="PROJECT", help="its id or title (default: every project)")
    p.add_argument("--space", metavar="NAME", help="the closed entry to replace, by the name recorded for it (with --as: a space that was renamed, moved or is ambiguous)")
    p.add_argument("--as", dest="as_space", metavar="NAME", help="the open space that takes its place")
    p = psub.add_parser("undo", parents=[common, writing], help="take back the last change of a project (without one: the last change of any); what was changed since stays")
    p.add_argument("project", nargs="?", metavar="PROJECT", help="its id or title, a deleted project's too (default: the project that was changed last)")
    p.add_argument("--id", dest="by_id", action="store_true", help="the project is given by its id, not its name: the window's menus and toasts")
    p.add_argument("--next", action="store_true", help="only say what the next undo of each project would take back (read-only)")
    return parser


def _lazy(module, name):
    """A command that imports its module when it runs: the table lists them all and loads none."""
    def run(ctx):
        return getattr(importlib.import_module(module), name)(ctx)
    run.__name__ = name
    return run


COMMANDS = {"validate": _lazy("hp.cmdread", "cmd_validate"), "resolve-caller": _lazy("hp.cmdread", "cmd_resolve"),
            "allowed": _lazy("hp.cmdread", "cmd_allowed"), "route": _lazy("hp.cmdread", "cmd_route"), "peers": _lazy("hp.cmdread", "cmd_peers"),
            "note": _lazy("hp.cmdread", "cmd_note"), "hook": _lazy("hp.hookcmd", "cmd_hook"),
            "enforcement": _lazy("hp.cmdproject", "cmd_enforcement"), "news": _lazy("hp.cmdnews", "cmd_news"),
            "doctor": _lazy("hp.cmdproject", "cmd_doctor"), "sidebar": _lazy("hp.cmdproject", "cmd_sidebar"),
            "status": _lazy("hp.cmdread", "cmd_status"), "portfolio": _lazy("hp.cmdportfolio", "cmd_portfolio"), "project": _lazy("hp.cmdproject", "cmd_project")}

_MOVED = {"cmd_validate": "hp.cmdread", "notes_dir_warnings": "hp.cmdread", "actor_line": "hp.cmdread", "cmd_resolve": "hp.cmdread",
         "parse_party": "hp.cmdread", "role_word": "hp.cmdread", "cmd_allowed": "hp.cmdread", "you_are": "hp.cmdread",
         "peer_row": "hp.cmdread", "cmd_peers": "hp.cmdread", "cmd_status": "hp.cmdread", "cmd_note": "hp.cmdread", "Role": "hp.hookrole",
         "role_block": "hp.hookrole", "role_output": "hp.hookrole", "REFRESH_BUDGET_S": "hp.hookrole", "REFRESH_RETRY_S": "hp.hookrole",
         "Refresh": "hp.hookrole", "role_states": "hp.hookrole", "current_key": "hp.hookrole", "record_role": "hp.hookrole",
         "role_project": "hp.hookrole", "role_refresh": "hp.hookrole", "refresh_from": "hp.hookrole",
         "ensure_news_in_background": "hp.hookrole", "read_hook_input": "hp.hookcmd", "pretool_recipient": "hp.hookcmd",
         "pretool_refusals": "hp.hookcmd", "note_observing": "hp.hookcmd", "judged": "hp.hookcmd", "receive_machines": "hp.hookcmd",
         "receive_block": "hp.hookcmd", "LeadNews": "hp.hookcmd", "lead_news_context": "hp.hookcmd", "cmd_hook": "hp.hookcmd",
         "offer_news": "hp.hookcmd", "leadinbox_max": "hp.hookcmd", "news_log": "hp.cmdnews", "news_store": "hp.cmdnews",
         "news_interval": "hp.cmdnews", "member_folders": "hp.cmdnews", "lead_reach": "hp.cmdnews", "nudge_lead": "hp.cmdnews",
         "news_tick": "hp.cmdnews", "run_news_loop": "hp.cmdnews", "cmd_news": "hp.cmdnews", "SWITCH_TO_BLOCK": "hp.cmdproject",
         "SWITCH_TO_OBSERVE": "hp.cmdproject", "event_party": "hp.cmdproject", "cmd_enforcement": "hp.cmdproject",
         "cmd_doctor": "hp.cmdproject", "SIDEBAR_WHY": "hp.cmdproject", "cmd_sidebar": "hp.cmdproject", "sidebar_spaces": "hp.cmdproject",
         "cmd_sidebar_plan": "hp.cmdproject", "cmd_project": "hp.cmdproject", "load_file": "hp.cmdbase", "usable_model": "hp.cmdbase",
         "emit": "hp.cmdbase", "short": "hp.cmdbase", "caller_terminal": "hp.cmdbase", "make_resolver": "hp.cmdbase",
         "evaluate": "hp.cmdbase", "PROMPTS_DIR": "hp.cmdbase", "HP_SCRIPT": "hp.cmdbase", "hp_name": "hp.cmdbase",
         "space_namer": "hp.cmdbase", "lead_inbox": "hp.cmdbase"}


def __getattr__(name):
    """A name that moved to a command module (M5.6): found there when it is asked for, so that tests and other code can still say hp.cli.NAME. Reading only: a test patches a moved name in the module that holds it (as test_hookkill does), not here."""
    if name in _MOVED:
        return getattr(importlib.import_module(_MOVED[name]), name)
    raise AttributeError("module %r has no attribute %r" % (__name__, name))


def main(argv, environ=None):
    environ = os.environ if environ is None else environ
    try:
        args = build_parser().parse_args(argv)
    except UsageError as e:
        print("hp: %s" % e, file=sys.stderr)
        return EXIT_USAGE
    except SystemExit as e:           # --help
        return e.code or 0
    ctx = None
    try:
        if args.command == "hook":
            from hp import hookcmd      # noqa: F401  (before the context's clock starts, as when cli.py imported it at the top: import_ms counts it)
        ctx = Context(args, environ)
        return COMMANDS[args.command](ctx)
    except UsageError as e:
        print("hp: %s" % e, file=sys.stderr)
        return EXIT_USAGE
    except Exception as e:
        if args.command in FAIL_OPEN:
            home = args.home or environ.get("HP_HOME") or os.path.expanduser("~")
            notes.log_line(os.path.join(home, ".local", "share", "herdr-projects"),
                           "%s: %s: %s" % (args.command, type(e).__name__, e))
            return EXIT_OK
        if isinstance(e, ExternalError):
            print("herdr-projects: %s" % e, file=sys.stderr)
        else:     # never a traceback and never exit 1 (that means "forbidden")
            print("herdr-projects: unexpected %s: %s" % (type(e).__name__, e), file=sys.stderr)
        return EXIT_ENV
    finally:
        if ctx is not None and args.command == "hook":
            record_timing(ctx)


def record_timing(ctx):
    """HK-TO-3: a hook run that took more than SLOW_S, or that hit its deadline, leaves one line in DATA/log/hook-timing.jsonl, for
    `hp doctor`. The clock starts when `hp` has loaded (the interpreter's own start is not in it). Never raises."""
    try:
        try:
            slow_after = float(ctx.environ.get("HP_HOOK_SLOW_S", hooklimits.SLOW_S))
        except ValueError:
            slow_after = hooklimits.SLOW_S
        elapsed = time.monotonic() - ctx.started
        hit = bool(ctx.adapter.deadline_hit)
        if elapsed <= slow_after and not hit:
            return
        path = os.path.join(ctx.data, "log", "hook-timing.jsonl")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        line = {"ts": ctx.now.strftime("%Y-%m-%dT%H:%M:%SZ"), "event": ctx.args.event, "elapsed_s": round(elapsed, 2), "deadline": hit,
                "import_ms": int(round((ctx.started - _T0) * 1000))}
        line.update(ctx.trace.as_dict())                  # HK-TO-4: where the time went; old lines have none of it
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(line) + "\n")
        if os.path.getsize(path) > hooklimits.MAX_LOG_BYTES:        # no growth without bound: keep the newest lines
            from hp.fsutil import atomic_write
            with open(path, encoding="utf-8") as f:
                kept = f.read().splitlines()[-hooklimits.KEEP_LINES:]
            while len(kept) > 1 and sum(len(x) + 1 for x in kept) > hooklimits.MAX_LOG_BYTES // 2:       # lines with a breakdown are long: cut by size too, so that the next append does not cut again
                kept.pop(0)
            atomic_write(path, "\n".join(kept) + "\n")
    except Exception:
        pass
