"""What every `hp` command needs: the exit codes, the context built from flags and environment, projects.json loaded, the resolver, `emit`.

Split out of cli.py. The hooks import this module, so it holds nothing only the other commands use (HK-PERF-1)."""
import json
import math
import os
import time
from datetime import datetime, timezone

from hp import hooklimits
from hp import hooktrace
from hp import leads
from hp import schema
from hp.adapter import (Adapter, ExternalError, ASSISTANTS_TIMEOUT_S, DEFAULT_TIMEOUT_S, TASK_LIST_TIMEOUT_S, SEND_TIMEOUT_S,
                        STATUS_TASK_TIMEOUT_S)
from hp.inbox import parse_time
from hp.leadinbox import LeadInbox
from hp.resolve import Resolver

EXIT_OK, EXIT_DENIED, EXIT_USAGE, EXIT_UNKNOWN_CALLER, EXIT_FILE, EXIT_VERSION, EXIT_ENV = 0, 1, 2, 3, 4, 5, 6
TERMINAL_RE = r"^([A-Za-z0-9._-]+/)?t[0-9a-z]+$"
HOOK_TIMEOUT_S = hooklimits.CALL_S
FAIL_OPEN = ("note", "hook")        # GEN-6: these never fail loudly
UNKNOWN_CALLER_MSG = "cannot tell who you are; ask the person"


class UsageError(Exception):
    pass


class Context:
    """Everything a command needs, derived from flags and environment (GEN-4: HP_HOME replaces $HOME)."""

    def __init__(self, args, environ):
        self.args, self.environ = args, environ
        self.started = time.monotonic()      # the hook's own clock (HK-RR-10)
        self.trace = None                    # set for a hook run (HK-TO-4)
        self.home = args.home or environ.get("HP_HOME") or os.path.expanduser("~")
        self.data = os.path.join(self.home, ".local", "share", "herdr-projects")
        self.projects_path = (args.projects or environ.get("HP_PROJECTS")
                              or os.path.join(self.home, ".config", "herdr-projects", "projects.json"))
        try:
            self.now = parse_time(environ["HP_NOW"]) if environ.get("HP_NOW") else datetime.now(timezone.utc)
            # hooks have 10-15 s in total (HK-1, HK-TO-1) and a deadline of their own (HK-TO-2): 3 s per external call unless HP_TIMEOUT says otherwise
            hook = args.command in FAIL_OPEN
            timeout = float(environ.get("HP_TIMEOUT", HOOK_TIMEOUT_S if hook else DEFAULT_TIMEOUT_S))
            assistants_timeout = float(environ.get("HP_TIMEOUT", HOOK_TIMEOUT_S if hook else ASSISTANTS_TIMEOUT_S))
            send_timeout = float(environ.get("HP_TIMEOUT", SEND_TIMEOUT_S))
            task_list_timeout = float(environ.get("HP_TIMEOUT", TASK_LIST_TIMEOUT_S))
            status_timeout = float(environ.get("HP_TIMEOUT", STATUS_TASK_TIMEOUT_S))
            if not all(math.isfinite(t) for t in (timeout, assistants_timeout, send_timeout, task_list_timeout, status_timeout)):
                raise ValueError("timeout must be a finite number")
        except ValueError as e:
            raise ExternalError("bad value in HP_NOW or HP_TIMEOUT: %s" % e)
        self.adapter = Adapter(
            {"hc": environ.get("HP_HC", "hc"), "herdr-app": environ.get("HP_HERDR_APP", "herdr-app")},
            timeout=timeout, assistants_timeout=assistants_timeout, send_timeout=send_timeout,
            task_list_timeout=task_list_timeout, status_timeout=status_timeout,
            cache_dir=os.path.join(self.data, "state", "cache"), now=self.now.timestamp if environ.get("HP_NOW") else time.time,
            use_cache=not args.no_cache, **self.directory_place(args, environ))
        if hook:
            self.adapter.window_timeout = hooklimits.WINDOW_S        # HK-TO-5
        if args.command == "hook":
            try:        # HK-TO-2: a hook run stops asking others at a share of the host's limit (HP_HOOK_DEADLINE, seconds, for tests)
                limit = float(environ.get("HP_HOOK_DEADLINE", hooklimits.deadline_s(args.event)))
            except ValueError:
                limit = hooklimits.deadline_s(args.event)
            self.adapter.deadline = self.started + limit
            self.trace = self.adapter.trace = hooktrace.Trace(self.started)       # HK-TO-4

    def directory_place(self, args, environ):
        """Where a hook reads the Assistants directory's reach map: this account's own folders, or under a scratch home (HP_HOME, --home)
        only HERDR_TASK_STORE counts, as the fork installer's scratch roots ignore XDG_* and SKEPR_HOME."""
        if not (args.home or environ.get("HP_HOME")):
            return {"directory_env": environ}
        return {"directory_home": self.home, "directory_env": {k: environ[k] for k in ("HERDR_TASK_STORE",) if environ.get(k)}}

    def local_machine(self):
        """Which machine am I (WHO-3): HP_MACHINE, else the core name."""
        return self.environ.get("HP_MACHINE") or self.adapter.core_name()

    def display_path(self, path):
        prefix = self.home.rstrip("/") + "/"
        return "~/" + path[len(prefix):] if path.startswith(prefix) else path

    def log_unknown(self, reason, terminal, command, candidates):
        """Append to DATA/log/unknown-caller.jsonl (WHO-11); a log failure never blocks the command."""
        try:
            path = os.path.join(self.data, "log", "unknown-caller.jsonl")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            line = {"ts": self.now.strftime("%Y-%m-%dT%H:%M:%SZ"), "terminal": terminal, "command": command,
                    "reason": reason, "candidates": candidates}
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps(line) + "\n")
        except OSError:
            pass


class Loaded:
    """The state of projects.json: missing, or a LoadResult."""

    def __init__(self, status, result=None, message=""):
        self.status, self.result, self.message = status, result, message

    @property
    def model(self):
        return self.result.model if self.result else None

    def exit_code(self):
        return {"empty": EXIT_FILE, "syntax": EXIT_FILE, "invalid": EXIT_FILE, "unreadable": EXIT_FILE,
                "unsupported": EXIT_VERSION}.get(self.status, EXIT_OK)

    def error_message(self):
        if self.status == "unsupported":
            return self.result.message
        if self.status == "unreadable":
            return self.message
        first = next(p for p in self.result.problems if p.level == "error")
        return "projects.json is broken: %s %s %s. Rules are NOT applied until it is fixed" % (
            first.code, first.path, first.message)


def load_file(ctx, machine=None):
    """`machine` (default: this machine's name) qualifies bare space ids when the file names none."""
    try:
        with open(ctx.projects_path, "rb") as f:
            raw = f.read()
    except FileNotFoundError:
        return Loaded("missing")
    except OSError as e:
        return Loaded("unreadable", message="projects.json cannot be read: %s. Rules are NOT applied until it is fixed" % e)
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        return Loaded("syntax", schema.LoadResult("syntax", [schema.Problem("error", "E-SYNTAX", "$", "not UTF-8: %s" % e)]))
    result = schema.load_text(text, machine or ctx.local_machine)
    if result.model and any(p.lead_tab for p in result.model.projects.values()):
        leads.bind(result.model, leads.read(leads.path(ctx.adapter)))
    return Loaded(result.status, result)


def usable_model(ctx, loaded):
    """The model to decide with: the file's, or an empty one when there is no file."""
    if loaded.status == "missing":
        return schema.Model(ctx.local_machine(), {}, [], dict(schema.DEFAULT_POLICY), {})
    return loaded.model


def emit(args, data, text):
    if args.json:
        print(json.dumps({"schema": 1, **data}, ensure_ascii=False))
    else:
        print(text)


def short(machine, canonical):
    prefix = machine + "/"
    return canonical[len(prefix):] if canonical.startswith(prefix) else canonical


def caller_terminal(ctx):
    """--terminal, then HP_AS (no terminal), then $HC_TERMINAL_ID (WHO-2)."""
    if ctx.args.terminal:
        return ctx.args.terminal
    return None if ctx.environ.get("HP_AS") else ctx.environ.get("HC_TERMINAL_ID")


READS_REACH_MAP = FAIL_OPEN      # the hooks: the Assistants directory from the cached reach map, never a subprocess


def make_resolver(ctx, model):
    resolver = Resolver(ctx.adapter, ctx.local_machine, model, pwd=ctx.environ.get("PWD"))
    resolver.cached_directory = resolver.sparing = ctx.args.command in READS_REACH_MAP
    return resolver


def evaluate(engine, sender, recipient):
    """(decision, the sender it was made for). A sender with several candidates is decided only when
    they all agree (WHO-10); the first candidate then stands in for the refusal text."""
    if sender.ambiguous and sender.candidates:
        decisions = [engine.decide(c, recipient) for c in sender.candidates]
        if len({d.allowed for d in decisions}) == 1:
            return decisions[0], sender.candidates[0]
    return engine.decide(sender, recipient), sender


PROMPTS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "prompts")
# Where this hp is installed (CLI-1): the one name of itself in role blocks, the news loop's start command and the background starts. Found from
# the code, never from PATH and never DATA/bin/hp, which the old uninstall deletes.
HP_SCRIPT = os.path.join(os.path.dirname(PROMPTS_DIR), "bin", "hp")


def hp_name(environ):
    """The path the texts hp writes (role blocks, the loop's start command) name it by: HP_BIN (the tests' stand-in of a path of a known length,
    like HP_PROMPTS) or where this code is installed."""
    return environ.get("HP_BIN") or HP_SCRIPT


def space_namer(model, resolver):
    """A function: canonical space id -> its display name (the file's `names`, then Skepr's, then the bare id)."""
    return lambda space: model.names.get(space) or resolver.space_name_of(space) or space.rpartition("/")[2]


def lead_inbox(ctx):
    return LeadInbox(os.path.join(ctx.data, "state", "news", "lead-inbox"))
