"""Starting agents: their argv, labels, brief, tab and coordinator.

The launch allow-list ("an agent's own herdr-task commands never ask": OWN, own_rules, own_argv,
cmd_allow) is the one place an agent's launch is given commands it may run without asking; allow
another command (herdr-secret's, say) there."""

import copy
import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager

from .base import APP_HOME, ASK_HOME, ENTRY, Fail, git, hc_json, keep, now, run, stop_note, WORKTREES, title_line, TimedOut, MaybeStarted, NotAsked
from .statusline import settings_statusline
from .settings import agent_key, ASSISTANT_TEMPLATES, cli_env, CLAUDE_PROFILE, REVIEW_TOOLS, artifact_rules, codex_too_old, codex_update_words, trust_roots, bare, BRANCH_PATTERN, branch_pattern_problem, keep_review, notes, notes_part, review_limits, settings_block, settings_for
from .templates import instructions
from .agents import detail, LINE_MAX, live_agents, SUMMARY_MAX
from .github import finish, remote_of
from .guard import codex_no_login, guard_argv
from . import clis, outsiders
from .browsers import browser_line, browser_path
from .ask import exclude


# ---- an agent's own herdr-task commands never ask -------------------------------------------
# As Skepr: at each launch the agent is allowed exactly this herdr-task's path, verb by verb,
# without touching the person's CLI settings: Claude Code in the --settings it gets at launch,
# Codex through a PermissionRequest hook given with -c (`herdr-task _allow` answers it, and hands
# anything else to the chat's card: ask_card).

# How long Codex waits on the permission hook: as the chat's card waits (ask-hook.sh).
ASK_TIMEOUT = 30000  # seconds: ask-hook.sh waits up to 8 hours (HERDR_ASK_WAIT) and ends itself first (SF-36)
OWN = ["ready", "reviewed", "status", "ask", "alert", "feedback", "show", "list", "where", "tell-assistant", "tell", "told", "help"]
# herdr-secret's agent commands (~/.config/herdr-app/bin/herdr-secret), written by its full path or
# its bare name. Reviewers get none (launch() skips own_argv for them; herdr-secret refuses them).
# A Claude worker's `run` (any command, outside the sandbox: SF-63) and `env` (a secret into a file)
# ask the person each time; a Codex worker's run without asking, as before.
SECRET = ["ask", "run", "env", "list"]
SECRET_ASKS = ["run", "env"]
# herdr-artifact's verbs a worker uses for its proof (#866): Codex's sandbox can't write its store,
# so they run escalated and never ask either. Never --custom (a panel installs code in the window).
ARTIFACT = ["guide", "new", "publish", "update", "show", "list", "link", "preview", "where"]
# Committing as it goes (#866): Codex keeps every .git read-only in its sandbox, a worktree's
# (the main checkout's .git) too, so a Codex worker's `git add`/`git commit` run escalated. Only
# these, as one plain command with no git options before the verb (-c, -C, --git-dir...).
GIT = ["add", "commit"]
# A Claude worker's own commands run outside Claude Code's sandbox (SF-63): the sandbox can't write Skepr's stores
# nor reach Herdr. excludedCommands only matches a command made of these alone, each written by the bare name or the
# unquoted full path, with no redirect to a file, `&`, $(…) or backticks (even inside single quotes), no VAR=x or env
# in front (real Claude Code 2.1.346): closing_line tells the worker so.
EXCLUDED = ["herdr-task", "herdr-artifact", "herdr-browser", "herdr-secret", "hc"]
# A path written as it is into a Claude rule or pattern: no spaces, quotes or globs.
LITERAL = re.compile(r"[\w@%+=:,./-]+")


def secret_path():
    """herdr-secret on PATH (~/.local/bin, here or on another machine), else None."""
    return shutil.which("herdr-secret")


def own_path():
    """This herdr-task as agents write it: the one on PATH when that is this file, else this file."""
    me = ENTRY
    found = shutil.which("herdr-task")
    return found if found and os.path.realpath(found) == me else me


def own_rules(path):
    """Claude's allow rules for this exact path; a path a rule can't state literally gets none."""
    if not LITERAL.fullmatch(path):
        return []
    rules = [f"Bash({path} {verb}:*)" for verb in OWN]
    rules += secret_rules([v for v in SECRET if v not in SECRET_ASKS])
    # The task's browser (HERD-57): every herdr-browser command, as the brief writes it.
    bp = browser_path()
    for p in [bp, "herdr-browser"] if bp and LITERAL.fullmatch(bp) else []:
        rules += [f"Bash({p}:*)"]
    return rules


def secret_rules(verbs, unseen=False):
    """Claude's rules for these herdr-secret verbs, by its full path and its bare name; none without it on PATH,
    except by the bare name with `unseen` (ask rules: `herdr-secret *` leaves the sandbox whatever PATH says)."""
    sp = secret_path()
    found = [sp, "herdr-secret"] if sp and LITERAL.fullmatch(sp) else ["herdr-secret"] if unseen else []
    return [f"Bash({p} {v}:*)" for p in found for v in verbs]


def excluded_commands(path):
    """Claude's sandbox.excludedCommands for a worker: EXCLUDED by their bare names, and by their full paths where
    they're found (`path` is this herdr-task's). The launch never depends on the person's own settings."""
    found = [path, artifact_path(), browser_path(), secret_path(), shutil.which("hc")]
    return [f"{c} *" for c in dict.fromkeys(EXCLUDED + [p for p in found if p and LITERAL.fullmatch(p)])]


def ask_command(path, sandboxed=False):
    """The PermissionRequest hook every task worker gets at launch (`herdr-task _allow`): its own
    commands allowed, anything else (a permission, its question tool, a plan) on the chat's card.
    sandboxed (Codex's): its proof and commits also run escalated, so they're its own too (#866)."""
    return f"{shlex.quote(sys.executable)} {shlex.quote(ENTRY)} _allow --command {shlex.quote(path)}" + (" --sandboxed" if sandboxed else "")


def own_statusline(cur, folder=None):
    """The statusLine a Claude worker starts with: the one it would have had (its --settings, the folder's settings,
    then the person's, as settings_mode ranks them) behind `herdr-task _statusline`. None: left as it is."""
    found = cur.get("statusLine")
    if found is None:
        found = settings_statusline(folder)
    mine = f"{shlex.quote(sys.executable)} {shlex.quote(ENTRY)} _statusline"
    if found is None:
        return {"type": "command", "command": mine}
    if not isinstance(found, dict) or found.get("type") != "command" or not isinstance(found.get("command"), str) \
            or " _statusline" in found["command"]:
        return None
    return {**found, "command": f"{mine} --then {shlex.quote(found['command'])}"}


def artifact_path():
    """herdr-artifact on PATH, else None."""
    return shutil.which("herdr-artifact")


def own_argv(argv, folder=None):
    """An agent's argv with its own herdr-task commands allowed and its asks on the chat's card
    (Claude Code and Codex). SHEP-139: a Claude worker gets the card's hook in its --settings too,
    so a machine whose ~/.claude/settings.json lacks Skepr's hook (one that only runs tasks)
    still asks on the card; ask-hook.sh's own copy steps aside for it."""
    path, out = own_path(), list(argv)
    k = agent_key(out)
    if k == "claude":
        if dont_ask_default(out, folder):
            out = out[:1] + ["--permission-mode", "default"] + out[1:]
        rules = own_rules(path)
        hook = {"hooks": [{"type": "command", "command": ask_command(path), "timeout": ASK_TIMEOUT}]}
        cur, i = {}, None
        if "--settings" in out[:-1]:
            i = out.index("--settings")
            try:
                cur = json.loads(out[i + 1])
            except ValueError:
                try:
                    with open(os.path.expanduser(out[i + 1])) as f:
                        cur = json.load(f)
                except (OSError, ValueError):
                    cur = None
            if not isinstance(cur, dict):
                # a settings file it can't read: left as it is, and these go in a --settings of their own
                cur, i = {}, None
        merged = dict(cur)
        # An ask rule, not only no allow rule: in auto mode Claude Code would otherwise decide by itself.
        for kind, add in (("allow", rules), ("ask", secret_rules(SECRET_ASKS, unseen=True))):
            if add:
                perms = dict(merged.get("permissions") or {})
                perms[kind] = list(perms.get(kind) or []) + [r for r in add if r not in (perms.get(kind) or [])]
                merged["permissions"] = perms
        hooks = dict(cur.get("hooks") or {}) if isinstance(cur.get("hooks"), dict) else {}
        asks = list(hooks.get("PermissionRequest") or [])
        if not any(" _allow --command " in str(h.get("command", "")) for e in asks if isinstance(e, dict)
                   for h in e.get("hooks") or [] if isinstance(h, dict)):
            asks.append(hook)
        hooks["PermissionRequest"] = asks
        merged["hooks"] = hooks
        # #1021: a Ready worker rests for hours; Claude Code's idle compaction would start a turn
        # nobody asked for about hourly, and each one flips the task back to Working.
        merged.setdefault("idleCompaction", False)
        line = own_statusline(cur, folder)
        if line:
            merged["statusLine"] = line
        sandbox = dict(cur["sandbox"]) if isinstance(cur.get("sandbox"), dict) else {}
        had = list(sandbox.get("excludedCommands") or [])
        sandbox["excludedCommands"] = had + [c for c in excluded_commands(path) if c not in had]
        merged["sandbox"] = sandbox
        if i is not None:
            out[i + 1] = json.dumps(merged)
            return out
        return out[:1] + ["--settings", json.dumps(merged)] + out[1:]
    if k == "codex":
        hook = ask_command(path, sandboxed=True)
        # Codex runs a new hook only once trusted. This one hook's trust comes with it, for this
        # launch only: Codex's own key and hash for a -c hook (codex-rs/hooks discovery.rs
        # hook_hash, config fingerprint.rs version_for_toml), so no other hook is trusted by it.
        ident = {"event_name": "permission_request", "hooks": [{"async": False, "command": hook, "timeout": ASK_TIMEOUT, "type": "command"}]}
        state = {"/<session-flags>/config.toml:permission_request:0:0": codex_hook_hash(ident)}
        # #977: Skepr's own hooks in ~/.codex/hooks.json (the chat's question card) trusted for
        # this launch too, else a new or updated one stops the worker at "Hooks need review" with
        # nobody at its keys. Only ours, exactly as written there: the person's own stay theirs.
        state.update(own_codex_hooks())
        # Its folder trusted for this run (#866: "Trust this folder?" would stop it before the brief, nobody at the
        # keys), its repository's root too: Codex asks for that one in a worktree. Skipped when argv says already.
        roots = [] if any(str(a).startswith("projects") for a in out) else trust_roots(folder)
        trust = ["-c", "projects={" + ",".join(f'{json.dumps(r)}={{trust_level="trusted"}}' for r in roots) + "}"] if roots else []
        return out[:1] + ["-c", f"hooks.PermissionRequest=[{{hooks=[{{type=\"command\",command={json.dumps(hook)},timeout={ASK_TIMEOUT}}}]}}]",
                          "-c", "hooks.state={" + ",".join(f'{json.dumps(k)}={{trusted_hash="sha256:{v}"}}' for k, v in state.items()) + "}",
                          *trust] + out[1:]
    return out


def codex_hook_hash(ident):
    """Codex's trusted_hash for one hook group (codex-rs/hooks discovery.rs hook_hash)."""
    return hashlib.sha256(json.dumps(ident, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


# Skepr's own chat hooks as the installer writes them in Codex's hooks.json (bin/skepr).
OWN_HOOK = re.compile(r"sh '[^'\n]*/mods/chat/(session-note|ask-hook)\.sh'")
# Codex's event names in hooks.state keys, from hooks.json's.
CODEX_EVENTS = {"SessionStart": "session_start", "PermissionRequest": "permission_request"}


def own_codex_hooks():
    """{hooks.state key: hash} for Skepr's own hooks in Codex's hooks.json (the installer's
    session-note.sh and ask-hook.sh), as Codex keys and hashes them; {} when there are none or
    one has a shape whose hash we can't be sure of (it then asks, as before)."""
    path = os.path.join(os.environ.get("CODEX_HOME") or os.path.expanduser("~/.codex"), "hooks.json")
    try:
        with open(path) as f:
            hooks = json.load(f).get("hooks") or {}
    except (OSError, ValueError, AttributeError):
        return {}
    out = {}
    for event, name in CODEX_EVENTS.items():
        groups = hooks.get(event) if isinstance(hooks, dict) else None
        for g, group in enumerate(groups if isinstance(groups, list) else []):
            entries = group.get("hooks") if isinstance(group, dict) else None
            if not isinstance(entries, list) or len(entries) != 1 or set(group) - {"hooks", "matcher"}:
                continue
            h = entries[0]
            cmd = h.get("command") if isinstance(h, dict) else None
            # exactly the installer's `sh '<app>/mods/chat/<hook>.sh'` (#1108): never a longer command that ends so
            if (not isinstance(cmd, str) or not OWN_HOOK.fullmatch(cmd)
                    or set(h) - {"type", "command", "timeout", "async"} or not isinstance(h.get("timeout"), int)):
                continue
            ident = {"event_name": name, "hooks": [{"async": bool(h.get("async", False)), "command": cmd,
                                                    "timeout": h["timeout"], "type": h.get("type", "command")}]}
            if group.get("matcher") is not None:
                ident["matcher"] = group["matcher"]
            out[f"{path}:{name}:{g}:0"] = codex_hook_hash(ident)
    return out


# One plain word: no expansion, redirect, separator or line break outside quotes, nor $ or ` inside.
WORD = re.compile(r"""(?:[\w@%+=:,./-]+|'[^']*'|"(?:[^"\\$`]|\\["\\])*")+""")
UNQUOTE = re.compile(r"""'([^']*)'|"((?:[^"\\]|\\.)*)\"""")


def own_command(path, text, sandboxed=False):
    """Whether a shell command is exactly one of this herdr-task's own verbs: one simple command,
    nothing that expands, redirects or chains (as Skepr's ownCommand). sandboxed (a Codex
    worker's): herdr-artifact's proof verbs and git add/commit too."""
    if not isinstance(text, str):
        return False
    task = os.environ.get("HERDR_BROWSER_TASK") or ""
    if sandboxed and re.fullmatch(r"[\w#.@-]+", task):
        # the reviewer's label as the brief writes it, its one variable: this worker's own task
        text = text.replace('"herdr.task=$HERDR_BROWSER_TASK"', f'"herdr.task={task}"')
    if sandboxed and "$" in text:
        # #1228: the reviewer's PATH as the brief writes it (its CLI's own folders, then $PATH), only exactly that;
        # #1131: a Claude reviewer's the worker's own CLAUDE_CONFIG_DIR too (CLAUDE_PROFILE)
        for who in REVIEWERS:
            pre = cli_env(who)
            for env in ((pre or "env ") + CLAUDE_PROFILE,) if who == "claude" else (pre,):
                if env and f"-- {env}{who} " in text:
                    text = text.replace(f"-- {env}{who} ", f"-- env PATH=@herdr-reviewer {who} ", 1)
    words, at, text = [], 0, text.strip()
    while at < len(text):
        if text[at] in " \t":
            at += 1
            continue
        m = WORD.match(text, at)
        if not m:
            return False
        words.append(UNQUOTE.sub(lambda g: g.group(1) if g.group(1) is not None else re.sub(r"\\(.)", r"\1", g.group(2)), m.group(0)))
        at = m.end()
    if words:
        # #1098: a tool written by its full path (or the bare name of the one on PATH) is the same tool
        words[0] = tool_name(words[0], path)
    if len(words) >= 2 and words[0] == "@herdr-task" and words[1] in OWN:
        return True
    if len(words) >= 2 and words[0] == "@herdr-browser" and browser_path():
        return True
    if sandboxed and len(words) >= 2 and words[0] == "@herdr-artifact" and words[1] in ARTIFACT and "--custom" not in words:
        return True
    if sandboxed and len(words) >= 2 and words[0] == "git" and words[1] in GIT:
        return True
    if sandboxed and words and words[0] == "@hc" and helper_hc(words):
        return True
    return (bool(secret_path()) and len(words) >= 2 and words[0] == "@herdr-secret" and words[1] in SECRET
            and (sandboxed or words[1] not in SECRET_ASKS))


def tool_name(word, path):
    """The tool a command's first word runs, as "@<name>" when it is one own_command knows: this herdr-task (its path, or the bare
    name when PATH's is this one), herdr-browser, herdr-artifact, herdr-secret or hc by their path on PATH or their
    bare name (#1098: a Codex worker's full-path `/…/hc read` asked and hung, the bare one didn't); else the word."""
    real = lambda p: os.path.realpath(os.path.expanduser(p)) if p else None  # noqa: E731
    if word == path or (word == "herdr-task" and real(shutil.which("herdr-task")) == real(path)):
        return "@herdr-task"
    if word in ("herdr-browser", "herdr-artifact", "herdr-secret", "hc"):
        return "@" + word
    if os.sep not in word:
        return word
    for name, at in (("herdr-browser", browser_path()), ("herdr-artifact", artifact_path()),
                     ("herdr-secret", secret_path()), ("hc", shutil.which("hc"))):
        if at and (word == at or real(word) == real(at)):
            return "@" + name
    return word


# A Codex worker's review (#866): its sandbox can't reach hc, so starting, waiting on, reading and
# ending its reviewer run escalated. Only a read-only reviewer as the brief's Reviewer line gives it,
# and only its own helpers (<task>-review, -helper) to wait on, read or end.
REVIEWERS = {"codex": (["codex", "--no-daemon", "--sandbox", "read-only", "--ask-for-approval", "never"],
                       {"--disable": re.compile(r"hooks"), "-m": re.compile(r"[\w.:-]+"),
                        "-c": re.compile(r'projects=\{.*\}|model_reasoning_effort="?\w+"?', re.S)}),
             "claude": (["claude", "--permission-mode", "dontAsk", "--tools=" + REVIEW_TOOLS],
                        {"--model": re.compile(r"[\w.:\[\]-]+"), "--effort": re.compile(r"\w+")}),
             # SF-125: pi limited to its reading tools (opencode has no such limit and never reviews)
             "pi": (["pi", *clis.PI_REVIEW_FLAGS],
                    {"--model": re.compile(r"[\w.:/-]+"), "--thinking": re.compile(r"\w+")})}
HELPER = re.compile(r"[\w.-]+-(?:review|helper)(?:-[\w.-]+)?")


def helper_hc(words):
    """Whether `hc ...` is a worker's own reviewer: run as the brief says, or waited on, read, looked up (#1136), ended."""
    if len(words) >= 3 and words[1] in ("wait", "read", "kill", "get"):
        return bool(HELPER.fullmatch(words[2])) and all(w.startswith("--") or re.fullmatch(r"\d+", w) for w in words[3:])
    if len(words) >= 4 and words[1] == "keys":
        # #1191: answering its startup dialog (enter, down enter, 1): plain key names only, never typed text
        return bool(HELPER.fullmatch(words[2])) and all(re.fullmatch(r"[a-z0-9]{1,9}", w) for w in words[3:])
    if len(words) < 4 or words[1] != "run" or "--" not in words:
        return False
    i = words.index("--")
    opts, cmd = words[2:i], words[i + 1:]
    if cmd[:2] == ["env", "PATH=@herdr-reviewer"]:
        cmd = cmd[2:]
    j = 0
    while j < len(opts):
        if opts[j] == "--bg":
            j += 1
        elif opts[j] == "--name" and j + 1 < len(opts) and HELPER.fullmatch(opts[j + 1]):
            j += 2
        elif opts[j] == "--label" and j + 1 < len(opts) and re.fullmatch(r"herdr\.(?:task=[\w#.@-]+|role=(?:reviewer|helper)|agent=(?:codex|claude|pi))", opts[j + 1]):
            j += 2
        else:
            return False
    for base, flags in REVIEWERS.values():
        if cmd[:len(base)] != base:
            continue
        rest = cmd[len(base):]
        # a Claude reviewer's read rules, exactly the Reviewer line's (the artifacts' files): no other
        rules = artifact_rules() if base[0] == "claude" else []
        if rules and rest[:len(rules)] == rules:
            rest = rest[len(rules):]
        k = 0
        while k < len(rest) - 1 and rest[k] in flags:
            if not flags[rest[k]].fullmatch(rest[k + 1]):
                return False
            k += 2
        return len(rest) - k <= 1 and not (rest[k:] and rest[k].startswith("-"))
    return False


def ask_hook():
    """The chat's question-card hook (mods/chat/ask-hook.sh): Herdr's app home's, else the copy a
    sync left on a machine that only runs tasks (ASK_HOME); None when there's neither."""
    app = os.environ.get("HERDR_APP_HOME") or os.path.join(os.path.expanduser("~"), ".config", "herdr-app")
    for p in (os.path.join(app, "mods", "chat", "ask-hook.sh"), os.path.join(os.path.expanduser("~"), ASK_HOME, "ask-hook.sh")):
        if os.path.isfile(p):
            return p
    return None


def ask_card(raw):
    """What the chat's card answers for a request (SHEP-91: a Codex worker's permission is answerable
    in its chat, on the web too), or "" (no decision: Codex asks in its terminal). Codex runs every
    hook it has and waits for all, so ask-hook.sh's own copy (~/.codex/hooks.json) steps aside for
    an agent with this hook, and this one runs it, marked HERDR_ASK_CHAINED."""
    hook = ask_hook()
    if not hook:
        return ""
    try:
        r = subprocess.run(["sh", hook], input=raw, capture_output=True, timeout=ASK_TIMEOUT - 10,
                           env={**os.environ, "HERDR_ASK_CHAINED": "1"})
    except (OSError, subprocess.SubprocessError):
        return ""
    out = r.stdout.decode("utf-8", "replace").strip()
    try:
        json.loads(out)
    except ValueError:
        return ""
    return out


def cmd_allow(args):
    """The PermissionRequest hook of a task worker (Claude Code and Codex, own_argv): allows this
    launch's own herdr-task commands; anything else goes to the chat's card (ask_card), and without
    one's answer the agent asks the person in its terminal as usual."""
    raw = sys.stdin.buffer.read(1 << 20)
    try:
        data = json.loads(raw or b"{}")
    except ValueError:
        return
    if os.environ.get("HERDR_TASK_HOOK_LOG"):
        with open(os.environ["HERDR_TASK_HOOK_LOG"], "a") as f:
            f.write(json.dumps(data) + "\n")
    cmd = (data.get("tool_input") or {}).get("command") if isinstance(data.get("tool_input"), dict) else None
    if isinstance(cmd, list):
        # ["bash", "-lc", "<command>"] as some tools pass it.
        cmd = cmd[2] if len(cmd) == 3 and cmd[1] in ("-c", "-lc") else shlex.join(cmd)
    if own_command(args.command, cmd, getattr(args, "sandboxed", False)):
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow"}}}))
        return
    out = ask_card(raw)
    if out:
        print(out)


# ---- starting agents ------------------------------------------------------------------------


def claude_mode(argv, folder=None):
    """The permission mode a new Claude Code session would start in (#1056): argv's own flag, else the defaultMode of
    its --settings, the folder's .claude/settings.local.json and .claude/settings.json, then the person's
    (CLAUDE_CONFIG_DIR or ~/.claude), as Claude Code ranks them; "default" when none says. A task worker never takes
    a settings default of dontAsk (#1110: refused every edit and command, its question card too, with nobody to
    answer): "default" instead, which asks on the chat's card."""
    for i, a in enumerate(argv):
        if a == "--dangerously-skip-permissions":
            return None
        if a == "--permission-mode" and i + 1 < len(argv):
            return argv[i + 1]
        if a.startswith("--permission-mode="):
            return a.split("=", 1)[1]
    mode = settings_mode(argv, folder)
    return "default" if mode == DONT_ASK else mode


DONT_ASK = "dontAsk"


def dont_ask_default(argv, folder=None):
    """Whether this Claude worker would start in don't-ask mode from the person's settings alone (#1110), argv saying
    no mode of its own: own_argv then starts it in the default mode, and its start says so."""
    if agent_key(argv) != "claude":
        return False
    if any(a in ("--dangerously-skip-permissions", "--permission-mode") or str(a).startswith("--permission-mode=") for a in argv):
        return False
    return settings_mode(argv, folder) == DONT_ASK


def settings_mode(argv, folder=None):
    """The defaultMode Claude Code takes from its settings (claude_mode's order), "default" when none says."""
    found = []
    for i, a in enumerate(argv[:-1]):
        if a == "--settings":
            found.append(argv[i + 1])
    home = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude")
    files = ([os.path.join(folder, ".claude", "settings.local.json"), os.path.join(folder, ".claude", "settings.json")] if folder else []) \
        + [os.path.join(home, "settings.json")]
    for src in found + files:
        try:
            if src.lstrip().startswith("{"):
                d = json.loads(src)
            else:
                with open(os.path.expanduser(src)) as f:
                    d = json.load(f)
        except (OSError, ValueError):
            continue
        mode = ((d.get("permissions") or {}) if isinstance(d, dict) else {}).get("defaultMode")
        if isinstance(mode, str) and mode:
            return mode
    return "default"


def resume_argv(argv, session, folder=None):
    """argv resuming `session`. Claude Code brings a resumed session back in the permission mode it ended in (#1056: a
    switch replacing a stuck agent came up in plan or ask mode, not the person's auto): the mode a new one would get
    is said, unless argv already says one."""
    k = agent_key(argv)
    if k in clis.OTHERS:
        return clis.resume_argv(argv, session)
    if k == "claude":
        mode = claude_mode(argv, folder)
        has = mode is None or any(a == "--permission-mode" or a.startswith("--permission-mode=") for a in argv)
        return argv + ([] if has else ["--permission-mode", mode]) + ["--resume", session]
    if k == "codex":
        # SF-104: an agent taken over without --no-daemon comes back with it
        return [argv[0], "resume"] + ([] if "--no-daemon" in argv else ["--no-daemon"]) + argv[1:] + [session]
    return None


# ---- agents never inherit a parent Claude Code session (SHEP-86) ------------------------------
# herdr-core's holder keeps the environment of whatever started it, and every terminal gets it: a
# holder started from inside Claude Code hands each agent CLAUDECODE, CLAUDE_PID and
# CLAUDE_CODE_CHILD_SESSION, SESSION_ID, MESSAGING_*... Claude Code then saves no transcript (the
# web Chat can't find the conversation) and skips the folder-trust prompt. hc can only add
# variables, so the launch unsets them first: CLAUDECODE, CLAUDE_PID and CLAUDE_CODE_*, keeping the
# person's own Claude Code config (_USE_*, _SKIP_*, _DISABLE_*, _OAUTH_*..., CLAUDE_CONFIG_DIR).
# The same line is core/clean-env.js CLEAN_ENV and mods/coordinator/restart.sh's (test_repo keeps
# them equal).
CLEAN_ENV = ("for v in $(env | sed -nE 's/^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_[A-Za-z0-9_]+)=.*/\\1/p' | "
             "grep -vE '^CLAUDE_CODE_(USE|SKIP|DISABLE|ENABLE|MAX|OAUTH|CLIENT|API)_'); do unset \"$v\"; done;")


def clean_env(argv):
    """argv run without a parent Claude Code session's markers (CLEAN_ENV)."""
    return ["sh", "-c", CLEAN_ENV + ' exec "$@"', "herdr-clean", *argv]


def in_shell(argv):
    """Runs the agent in the person's interactive shell, as Herdr does: their functions and
    aliases apply (claude() adding flags), and the shell stays when the agent exits."""
    sh = os.environ.get("SHELL") or "/bin/sh"
    name = os.path.basename(sh)
    flag = "-lic" if sys.platform == "darwin" else "-ic"
    if name in ("bash", "zsh", "sh", "ksh", "dash"):
        return [sh, flag, '"$@"; exec "$0" -i', sh] + argv
    if name == "fish":
        return [sh, flag, " ".join(shlex.quote(a) for a in argv) + "; exec fish -i"]
    return argv


# ---- workers run at low priority (HERD-61) ---------------------------------------------------
# So agents never take the machine down: a task's worker and reviewer start below everything else
# (Settings > Machines "Workers run at low priority", on unless turned off): CPU nice 10, IO
# best-effort 7, and an OOM score of +500, so under memory pressure the kernel ends a worker
# first, never herdr-core's holder or an Assistant. Where systemd's user manager runs, each worker
# also gets its own scope (with the optional per-worker memory cap as MemoryHigh), so oomd, which
# ends whole cgroups, ends that worker rather than the holder that keeps every terminal. On a Mac:
# nice 10 alone. #1109: never the utility QoS clamp (taskpolicy -c utility): on a busy Mac it made a
# worker's lane echo keys 20 to 100 times slower for the person typing in it. Anything missing is
# skipped, never fatal.

LOW = ('{ echo 500 > /proc/self/oom_score_adj; } 2>/dev/null; '
       'command -v ionice >/dev/null 2>&1 && ionice -c2 -n7 -p $$ >/dev/null 2>&1; '
       'exec nice -n 10 "$@"')
_scope = {}


def scope_argv():
    """systemd-run's words for a scope of its own under the user manager, or None where there's
    none. systemd 254+ expands $ in the command unless told not to: checked once, by running."""
    if "argv" in _scope:
        return _scope["argv"]
    _scope["argv"] = None
    if sys.platform.startswith("linux") and shutil.which("systemd-run"):
        for extra in (["--expand-environment=no"], []):
            argv = ["systemd-run", "--user", "--scope", "--quiet", "--collect", *extra]
            try:
                r = subprocess.run(argv + ["--", "sh", "-c", 'echo "$0"', "herdr-ok"], stdout=subprocess.PIPE,
                                   stderr=subprocess.DEVNULL, universal_newlines=True, timeout=10)
            except (OSError, subprocess.SubprocessError):
                break
            if r.returncode == 0 and r.stdout.strip() == "herdr-ok":
                _scope["argv"] = argv
                break
    return _scope["argv"]


def low_priority(argv, name):
    """argv started low (LOW), in a scope of its own where there is one; as is when the person
    turned it off."""
    from .settings import machine_option
    if machine_option("low_priority", True) is False or sys.platform.startswith("win"):
        return argv
    out = ["sh", "-c", LOW, "herdr-low", *argv]
    scope = scope_argv()
    if scope:
        cap = machine_option("worker_memory")
        unit = re.sub(r"[^A-Za-z0-9_.-]+", "-", f"herdr-{name}-{secrets.token_hex(3)}")
        out = [*scope, f"--unit={unit}", *([f"--property=MemoryHigh={int(cap)}G"] if isinstance(cap, (int, float)) and cap > 0 else []),
               "--", *out]
    return out


def caller_labels():
    me = os.environ.get("HC_TERMINAL_ID")
    k = hc_json("get", me) if me else None
    return (k or {}).get("labels") or {}


def caller_who(labels=None):
    """Who is adding a task, for its "added_by": "person" (no Herdr terminal around this command: the window, the web
    app, a shell), "assistant" (a space's coordinator), "task" (a task's agent), else None (not said)."""
    if not os.environ.get("HC_TERMINAL_ID"):
        return "person"
    labels = caller_labels() if labels is None else labels
    if labels.get("herdr.role") == "coordinator":
        return "assistant"
    return "task" if labels.get("herdr.task") else None


def adder():
    """Who is adding a task that goes to another machine (SF-292): no terminal is around herdr-task there, so it would
    read as the person's. Carried over in HERDR_TASK_ADDED_BY, which an older copy there ignores; "-": not known."""
    return os.environ.get("HERDR_TASK_ADDED_BY") or caller_who() or "-"


def caller_space():
    """The caller's own space from its labels (a pane's, a coordinator's behind a chat, a task
    agent's), or None."""
    labels = caller_labels()
    return labels.get("herdr.space") or labels.get("herdr.coordinator.space") or labels.get("herdr.task.space") or None


def default_space():
    """The caller's space: its pane's, a coordinator's behind a chat, or a pane-less task agent's."""
    labels = caller_labels()
    sp = labels.get("herdr.space") or labels.get("herdr.coordinator.space") or labels.get("herdr.task.space")
    if sp:
        return sp
    if shutil.which("herdr-app"):
        r = run(["herdr-app", "status"])
        try:
            sp = json.loads(r.stdout).get("space")
        except ValueError:
            sp = None
        if sp and "/" not in sp:
            return sp
    raise Fail("Which space? Pass --space <space id>.")


def _inside(path, top):
    p, t = os.path.realpath(os.path.expanduser(path)), os.path.realpath(os.path.expanduser(top))
    return p == t or p.startswith(t.rstrip("/") + "/")


def space_for_folder(folder, caller=None):
    """The space a task in `folder` (its repo) belongs to when no --space says (GitHub #1209): the caller's when its
    folder is in that repo, else the one space on this machine whose folder is, so its news goes to that space's
    Assistant, not to the Assistant that happened to start it. None: the window can't say, or no single space."""
    if not folder or not shutil.which("herdr-app"):
        return None
    try:
        spaces = [x for x in json.loads(run(["herdr-app", "ls"]).stdout).get("spaces") or []
                  if x.get("id") and "/" not in x["id"] and not x.get("machine") and x.get("folder")]
    except (Fail, ValueError, OSError, AttributeError):
        return None
    if caller and any(x["id"] == bare(caller) and _inside(x["folder"], folder) for x in spaces):
        return bare(caller)
    own = [x["id"] for x in spaces if _inside(x["folder"], folder)]
    return own[0] if len(own) == 1 else None


def open_space(space):
    """A task's own space while this window still has it (a closed one starts nothing), else None. A window that can't
    say: the space, as it was given."""
    if not space or not shutil.which("herdr-app"):
        return space
    try:
        ids = {x.get("id") for x in json.loads(run(["herdr-app", "ls"]).stdout).get("spaces") or []}
    except (Fail, ValueError, OSError, AttributeError):
        return space
    return space if bare(space) in ids else None


def tab_title(s, task):
    return f"{s.ref(task)} {title_line(task['title'], 80)}"


def name_tab(tab, title):
    """Names a tab once Herdr has seen it (it appears when the agent's labels are read)."""
    if not shutil.which("herdr-app"):
        return False
    for _ in range(60):
        try:
            if run(["herdr-app", "do", "tab.rename", "--id", tab, "--name", title]).returncode == 0:
                return True
        except TimedOut:
            break  # the window doesn't answer: the start itself stands
        time.sleep(0.1)
    return False


def name_tabs(pairs):
    """Names tabs [(tab, name)]; returns the ones left for the machine with the window (a call
    through --on names them from there)."""
    return [{"tab": tab, "name": name} for tab, name in pairs if tab and not name_tab(tab, name)]


def task_tabs(s, task):
    """The tabs its live agents are in (hc ls leaves labels out: hc get has them)."""
    return sorted({(detail(k).get("labels") or {}).get("herdr.tab") for k in live_agents(s.key(task))} - {None})


def retag_tabs(s):
    """After the prefix changes: each running task's tab starts with its new id. A name someone
    gave the tab is kept, only its old id ("#4", "HAT-4") swapped; elsewhere the id goes in front."""
    names = {}
    if shutil.which("herdr-app"):
        try:
            for sp in json.loads(run(["herdr-app", "ls"]).stdout).get("spaces", []):
                for tb in sp.get("tabs", []):
                    names[bare(tb["id"])] = tb.get("name") or ""
        except ValueError:
            pass
    pairs = []
    for t in s.data["tasks"]:
        for tab in task_tabs(s, t):
            old = names.get(tab)
            if old is None or re.fullmatch(r"\d+", old):
                pairs.append((tab, tab_title(s, t)))
                continue
            rest = re.sub(r"^(#\d+|[A-Z]+\d*-\d+)\s*", "", old)
            pairs.append((tab, f"{s.ref(t)} {rest}".strip()))
    return name_tabs(pairs)


def closing_line(s, task, parent=None, argv=None):
    """How the worker finishes: every task, worktree or in the folder, says ready with a summary.
    It names this herdr-task by its full path: only that form runs without asking (own_argv)."""
    done = "finished and committed" if task.get("mode") == "worktree" else "finished"
    ht = own_path()
    text = (f"When the work is {done}, run `{ht} ready {s.ref(task)} --folder {shlex.quote(s.loc['folder'])} "
            f"--summary \"<what the person now sees or can do, plain words, at most {SUMMARY_MAX} characters>\"` (optionally "
            f"`--details \"<a few short bullets in plain words, one per line: what changed for the person first, then how it was checked>\"`; with `--agents-md \"<one line>\"` when you learned something "
            f"about setting up or testing this repo that its AGENTS.md lacks). The person accepts it from there; never mark it done yourself.")
    on, rounds = review_limits(s, task)
    if on:
        text += (f" Review is on: after each review round, record it on the commit it reviewed with `{ht} reviewed {s.ref(task)} "
                 f"--folder {shlex.quote(s.loc['folder'])} --report \"<its findings in a line>\" --blockers <n> --majors <n> --minors <n>` (add `--commit <sha>` if you committed fixes since; at most {rounds} rounds); "
                 f"ready refuses a final commit no round was recorded on.")
    text += (f" At the start, at each natural step and at least every 5 minutes while you work, say how it's going: `{ht} status {s.ref(task)} --folder {shlex.quote(s.loc['folder'])} "
             f"\"<what you're doing now, at most {LINE_MAX} characters>\" --done <% of the whole task> --left <your best guess of how long is left, like 20m>`: "
             f"always give `--left`, from your very first status on, and revise it honestly each time from how the work is really going; "
             f"a rough guess beats none.")
    text += (f" Only for what truly can't wait, `{ht} alert \"<what, a few words>\" --body \"<why>\"` reaches the person at once "
             f"(a toast and a sound); a question waits in your chat instead.")
    text += (f" A question your CLI's question tool can't carry, or one your Assistant must act on: `{ht} ask {s.ref(task)} --folder "
             f"{shlex.quote(s.loc['folder'])} \"<the question>\" --suggest \"<your recommendation>\"` (`--to assistant` asks your Assistant first; "
             f"`--want review-more` once your review rounds are used). Never `hc send` your Assistant.")
    from .feedback import feedback_on
    if feedback_on(task.get("space")):
        text += (f" A problem in Skepr itself, not this task's code: `{ht} feedback \"<one line>\" --details \"<goal, what was "
                 f"tried, what went wrong, expected, suggested fix>\"` returns at once and your Assistant offers the person to file "
                 f"it; carry on.")
    text += (f" Your herdr-task command is {ht}: write that full path each time (never the bare name), as one plain command; "
             f"then its {', '.join(OWN)} commands run without asking.")
    text += (" Run each herdr-task, hc, herdr-artifact and git commit command as one plain command, never after cd or in a chain, "
             "and never quote the herdr-task path; herdr-browser and herdr-secret too. No redirect to a file and no $(…) or backticks "
             "in it, even in quotes. A reviewer's prompt goes in a file in your folder, passed as \"Read ./<file>\". Else your "
             "sandbox may hold it back.")
    if not argv or agent_key(argv) == "claude":
        # Claude's alone: a Codex worker's permission hook takes the reviewer line only exactly as its brief writes it
        text += " A Codex reviewer's line has $VARs beside braces {…}: write their values out, or your sandbox holds it."
    app, folder = os.path.realpath(APP_HOME), os.path.realpath(s.loc["folder"])
    if os.path.commonpath([app, folder]) in (app, folder):  # in the running app's folder, or around it (a task in ~)
        text += f" Before you change a mod in ~/.config/herdr-app, run `{ht} help mods` and do what it says."
    text += browser_line()
    if secret_path():
        asks = ("these run without asking too." if argv and agent_key(argv) == "codex" else
                "`ask` and `list` run without asking; `run` and `env` ask the person each time.")
        text += (" Secrets (keys, tokens, passwords) are used by name, never seen: `herdr-secret ask NAME --why \"…\"` "
                 f"(then end your turn), `herdr-secret run NAME -- <command>`, `herdr-secret list`; {asks}")
    if argv and agent_key(argv) == "codex":
        # #1136 #1142: run in the sandbox, hc can't open Herdr's core and the browser's socket folder is read-only
        verbs = "/".join(v for v in OWN if v not in ("show", "list", "where", "help"))
        text += (f" Codex's sandbox can't reach Herdr nor write git's data, so give those commands, herdr-task's {verbs}, "
                 "herdr-browser's (your task's browser), herdr-artifact's (your proof), `git add`/`git commit` and your review's `hc run`/`hc wait`/`hc read`/"
                 "`hc get`/`hc kill` (its prompt in single quotes) "
                 "sandbox_permissions \"require_escalated\" from the first try, each as one plain command (no && chains, no $(…), "
                 "no git options before the verb): then they run without asking.")
    # No "report to your coordinator": Herdr tells the Assistant itself (news_pass).
    return text


def where_line(task):
    if not task.get("worktree"):
        return ""
    base = f", from {task['base']}, which it merges into" if task.get("base") else ""
    line = f"You work in {task['worktree']} on branch {task['branch']}{base}."
    pr = task.get("pr") or {}
    if pr.get("taken"):
        # --pr (#1155): never a second pull request; its agent should know where its work goes.
        on = f" (branch {pr['branch']})" if pr.get("branch") else ""
        line += (f" This task took pull request #{pr['number']}{on}, {pr.get('url') or ''}: ready pushes your commits there "
                 "and its checks and review come to you; don't open another.")
    return line


def brief(s, task, parent=None, space=None, argv=None):
    instructions("reviewer")  # the file its review's reviewer gets (WORKER_MD)
    keep_review(s, task, space)
    start = notes_part("Before you start", notes(s, task, "start", space))
    if start and task.get("worktree"):
        start += f"\n(The main folder is {s.loc['folder']}.)"
    body = "Your task, " + s.ref(task) + ":\n" + (outsiders.body(task) or task["title"])
    finish = notes_part("Before you say ready", notes(s, task, "finish", space))
    return "\n\n".join(x for x in [instructions("worker"), start, body, where_line(task), finish, closing_line(s, task, parent, argv),
                                    settings_block(s, task, space, argv, live=True)] if x)


def handoff(s, task, prev, parent=None, argv=None):
    lines = [f"You are taking over task {s.ref(task)} \"{title_line(task['title'])}\" from another agent.", instructions("worker")]
    lines.append(where_line(task))
    lines.append("The task:\n" + (outsiders.body(task) or task["title"]))
    if prev and prev.get("log"):
        lines.append(f"The previous agent ({prev.get('agent') or 'agent'}) kept its session log at {prev['log']}: read the recent part to pick up where it left off.")
    elif prev:
        lines.append(f"The previous agent ({prev.get('agent') or 'agent'}) left no session log; check the folder's state (git status, git log) before you continue.")
    lines.append(notes_part("Before you continue, if it isn't done yet", notes(s, task, "start")))
    lines.append(notes_part("Before you say ready", notes(s, task, "finish")))
    lines.append(closing_line(s, task, parent, argv))
    lines.append(settings_block(s, task, None, argv, live=True))
    return "\n\n".join(x for x in lines if x)


def current_base(main):
    """The folder's base: the branch checked out in it (else its commit)."""
    ok, base, _ = git(main, "symbolic-ref", "--short", "HEAD")
    return base if ok else git(main, "rev-parse", "HEAD")[1]


def base_ref(main, base):
    """A task's own base branch (--base), ready to branch from: the local branch, else the remote's
    (fetched; a local branch is made to track it). Fails when neither has it."""
    if not re.fullmatch(r"[\w./@+-]+", base) or base.startswith("-"):
        raise Fail(f"{base!r} isn't a branch name.")
    if git(main, "show-ref", "--verify", "--quiet", f"refs/heads/{base}")[0]:
        return base
    names = git(main, "remote")[1].split()
    remote = remote_of(main)
    if remote in names:
        git(main, "fetch", remote, base)
        if git(main, "show-ref", "--verify", "--quiet", f"refs/remotes/{remote}/{base}")[0]:
            ok, _, err = git(main, "branch", "--track", base, f"{remote}/{base}")
            if not ok:
                raise Fail(err or f"Couldn't make a local {base}.")
            return base
        raise Fail(f"There is no branch {base} here or on {remote}.")
    raise Fail(f"There is no branch {base} here.")


def git_quick(cwd, *args, timeout=15):
    """git that may reach the network (fetch, ls-remote): never asks for a password and gives up
    after `timeout` seconds, so an offline or slow remote costs a moment, not a hang."""
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_SSH_COMMAND": os.environ.get("GIT_SSH_COMMAND") or "ssh -o BatchMode=yes"}
    try:
        r = subprocess.run(["git", "-C", cwd, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           universal_newlines=True, env=env, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return False, "", "timed out"
    return r.returncode == 0, r.stdout.strip(), r.stderr.strip()


def fresh_start(main, base):
    """Where a new worktree on `base` starts (#574): the base fetched from the remote first, so a
    task branches from the latest even when others merge on GitHub. The remote's when it holds
    everything the local branch has (the local one is only behind); else the local branch (it has
    work of its own, or the fetch failed: offline, no remote, no such branch there). The folder's
    own checkout is never moved."""
    remote = remote_of(main)
    if remote not in git(main, "remote")[1].split() or not git(main, "show-ref", "--verify", "--quiet", f"refs/heads/{base}")[0]:
        return base
    git_quick(main, "fetch", "--quiet", "--no-tags", remote, f"+refs/heads/{base}:refs/remotes/{remote}/{base}")
    theirs = f"refs/remotes/{remote}/{base}"
    if git(main, "show-ref", "--verify", "--quiet", theirs)[0] and git(main, "merge-base", "--is-ancestor", f"refs/heads/{base}", theirs)[0]:
        return f"{remote}/{base}"
    return base


def branch_problem(main, name):
    """Why `name` can't be a branch (git check-ref-format's rules), or None."""
    if not name or name.startswith("-") or not git(main, "check-ref-format", "--branch", name)[0]:
        return f"{name!r} isn't a valid branch name."
    return None


def branch_taken(s, t, name):
    """Who has branch `name` already: another task here, this repo, or its remote (asked now when
    it answers within seconds, else as git last fetched it). None: it's free."""
    for o in s.everyone():
        if o is not t and o.get("branch") == name:
            return f"{s.ref(o)} already uses it"
    main = s.loc["folder"]
    if git(main, "show-ref", "--verify", "--quiet", f"refs/heads/{name}")[0]:
        return "a branch by that name is already here"
    remote = remote_of(main)
    if remote in git(main, "remote")[1].split():
        ok, out, _ = git_quick(main, "ls-remote", "--heads", remote, f"refs/heads/{name}", timeout=10)
        if (ok and out) or (not ok and git(main, "show-ref", "--verify", "--quiet", f"refs/remotes/{remote}/{name}")[0]):
            return f"{remote} already has a branch by that name"
    return None


def set_branch(s, t, name):
    """--branch: the task's exact branch name (#570), e.g. a ticket's ABC-2137, instead of its
    folder's pattern. Checked as git does, and refused when that branch exists already (here, on
    the remote, or another task's): never a silent suffix. "" goes back to the pattern."""
    if name is None:
        return
    name = name.strip()
    if t.get("worktree"):
        if name == t.get("branch"):
            return
        raise Fail(f"{s.ref(t)} already has its worktree on {t.get('branch')}; its branch can't change now.")
    if not name:
        t.pop("branch", None)
        return
    if t.get("mode") != "worktree":
        raise Fail("--branch is for tasks in a worktree; this one works in the folder itself.")
    if name == t.get("branch"):
        return
    problem = branch_problem(s.loc["folder"], name)
    if problem:
        raise Fail(problem)
    taken = branch_taken(s, t, name)
    if taken:
        raise Fail(f"Branch {name}: {taken}. Pick another name.")
    t["branch"] = name


def branch_for(s, task):
    """A task's branch: its own (--branch), else its folder's pattern (Skepr settings > Tasks >
    Branch names: {n} its number, {key} its id, {slug} its title's words), else task/{n}-{slug}."""
    if task.get("branch"):
        return task["branch"]
    words = re.sub(r"[^a-z0-9]+", "-", outsiders.name_words(task).lower()).strip("-")[:40].strip("-") or "task"
    pattern = str(settings_for(s, task.get("space"))["tasks"].get("branch") or "").strip()
    if not pattern or branch_pattern_problem(pattern):
        pattern = BRANCH_PATTERN
    name = pattern.replace("{n}", str(task["id"])).replace("{key}", s.ref(task)).replace("{slug}", words)
    if branch_problem(s.loc["folder"], name):
        name = BRANCH_PATTERN.replace("{n}", str(task["id"])).replace("{slug}", words)
    return name


def folder_for(s, task):
    if task.get("mode") != "worktree":
        return s.loc["folder"]
    if task.get("worktree") and os.path.isdir(task["worktree"]):
        return task["worktree"]
    if s.loc["kind"] != "repo":
        raise Fail("Worktrees need a git repo. Use --here.")
    main = s.loc["folder"]
    unmake(s, task)
    branch = branch_for(s, task)
    # New worktrees under Skepr's data (Settings > Tasks > Worktree folder: another root, a bigger disk);
    # a task that has one keeps it wherever it is (git keeps its absolute path).
    root = os.path.expanduser(str(settings_for(s, task.get("space"))["tasks"].get("worktree_root") or "").strip()) or WORKTREES
    path = os.path.join(root, os.path.basename(main), re.sub(r"[^A-Za-z0-9._-]+", "-", branch).strip("-"))
    # #1108: branches such as feature/a and feature-a make the same folder name: one another task has is never taken
    # over (#1023's reuse is for this task's own), this one gets its own beside it.
    if any(o is not task and o.get("worktree") and os.path.realpath(o["worktree"]) == os.path.realpath(path)
           for o in s.everyone()):
        path = f"{path}-{task['id']}"
    fence_node(root)
    # Its own base (--base) branches from that branch; else from what the folder has checked out.
    own = task.get("base") if task.get("base_set") else None
    base = base_ref(main, own) if own else current_base(main)
    have = registered_worktree(main, path)
    if have:
        # #1023: its worktree is still there, registered with this repo, though the task no longer
        # names it (its agent may have switched it to another branch): it goes on there, on the branch
        # checked out now, never a failed "already exists".
        br = have.get("branch") or branch
        base = task.get("base") or base
        start = task.get("start") or git(main, "merge-base", base, have.get("head") or br)[1] or have.get("head")
        task.update(worktree=path, branch=br, base=base, start=start, setup_due=True)
        exclude(path)
        return path
    exists = git(main, "show-ref", "--verify", "--quiet", f"refs/heads/{branch}")[0]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    taken = (task.get("pr") or {}).get("branch") if (task.get("pr") or {}).get("taken") else None
    if exists:
        add = ["worktree", "add", path, branch]
    elif taken:
        # --pr (#1155): a pull request already open: its worktree starts from that pull request's branch.
        remote = remote_of(main)
        ok, _, err = git(main, "fetch", "--quiet", "--no-tags", remote, f"+refs/heads/{taken}:refs/remotes/{remote}/{taken}")
        if not ok:
            raise Fail(f"Couldn't fetch {taken}, pull request #{task['pr']['number']}'s branch: {err}")
        add = ["worktree", "add", "--no-track", "-b", branch, path, f"refs/remotes/{remote}/{taken}"]
    else:
        # From the base's latest (fetched first); a detached folder (base is a commit) from HEAD.
        branchy = git(main, "show-ref", "--verify", "--quiet", f"refs/heads/{base}")[0]
        add = ["worktree", "add", "--no-track", "-b", branch, path, fresh_start(main, base) if branchy else (own or "HEAD")]
    if os.path.isdir(path) and os.listdir(path):
        raise Fail(f"{path} already exists and is no worktree of this repo.")  # never taken for a half-made one of ours
    # Written down first: a `git worktree add` cut short (its limit, a killed tick) leaves a folder git lists as whole
    # with half its files, or before its post-checkout hook ran (SF-138). unmake() clears it away.
    tries = (task.get("making") or {}).get("tries", 0) + 1
    task["making"] = {"path": path, "branch": None if exists else branch, "tries": tries,
                      "start": git(main, "rev-parse", "--verify", "--quiet", f"{add[-1]}^{{commit}}")[1]}
    keep(s)
    ok, _, err = git(main, *add)
    if not ok:
        # git is through with it: what it left (a whole worktree whose hook failed) is the next start's, never cleared away
        task.pop("making")
        keep(s)
        raise Fail(err or "git worktree add failed")
    # Where the branch starts: work past it that turns up in the base branch means merged.
    start = git(path, "rev-parse", "HEAD")[1] if not exists else task.get("start")
    if taken and not exists:
        # Its pull request's commits are its own work (ready, Accept): it starts where they leave its base.
        start = git(main, "merge-base", fresh_start(main, base), start)[1] or start
    # setup_due: "Before the agent starts" is still to run there, until an agent started after it (started())
    task.update(worktree=path, branch=branch, base=task.get("base") or base, start=start, setup_due=True)
    exclude(path)  # .herdr/: what a sandboxed agent leaves for the scheduler (ask.leave)
    task.pop("making")
    keep(s)
    return path


MAKING_TRIES = 3


def worked_in(main, path, start):
    """Whether a half-made worktree holds files that git didn't put there: new ones, or changed since `start` (what is
    missing is only not there yet). True when git can't say. An index of its own: the half-made one says nothing."""
    ok, repo, _ = git(main, "rev-parse", "--absolute-git-dir")
    if not ok or not start:
        return True
    with tempfile.TemporaryDirectory() as d:
        env = {**os.environ, "GIT_INDEX_FILE": os.path.join(d, "index")}
        here = ["git", "-C", path, f"--git-dir={repo}", f"--work-tree={path}"]
        if run([*here, "read-tree", start], env=env).returncode != 0:
            return True
        r = run([*here, "ls-files", "-z", "-t", "--modified", "--deleted", "--others", "--directory", "--exclude-standard"], env=env)
        i = run([*here, "ls-files", "-z", "--others", "--ignored", "--directory", "--exclude-standard"], env=env)
    if r.returncode != 0 or i.returncode != 0:
        return True
    files = [x.split(" ", 1) for x in r.stdout.split("\0") if " " in x]
    gone = {f for tag, f in files if tag == "R"}
    # an ignored file may be someone's (.env); a whole ignored folder is what a hook installed (node_modules)
    return any(f not in gone for _, f in files) or any(f and not f.endswith("/") for f in i.stdout.split("\0"))


def unmake(s, task):
    """Clears away the worktree (and the branch made with it) that a start cut short left half made. No agent ever worked
    in it, but someone else may have: a folder that holds more than git put there is moved aside, and a branch with commits
    stays and is what the task goes on with. After MAKING_TRIES the person is told instead."""
    x = task.get("making")
    if not x:
        return
    main, path = s.loc["folder"], x["path"]
    if os.path.isdir(path) and worked_in(main, path, x["start"]):
        n = 1
        while os.path.lexists(aside := path + ".unfinished" + (f"-{n}" if n > 1 else "")):
            n += 1
        os.rename(path, aside)
        stop_note("moved-aside", task=s.ref(task), folder=aside)
    git(main, "worktree", "remove", "--force", "--force", path)
    if os.path.isdir(path):
        shutil.rmtree(path, ignore_errors=True)
    git(main, "worktree", "prune")
    if x.get("branch"):
        ok, tip, _ = git(main, "rev-parse", "--verify", "--quiet", f"refs/heads/{x['branch']}")
        if ok and tip == x["start"]:
            git(main, "branch", "-D", x["branch"])
        elif ok:
            task["start"] = x["start"]
            x["branch"] = None  # no longer one a start made
    if x["tries"] >= MAKING_TRIES:
        task.pop("making")
        keep(s)
        raise Fail(f"its worktree {path} wasn't finished in {x['tries']} tries (a slow disk, or a post-checkout hook that takes "
                   "minutes). Start it again once that is fixed.")


NODE_FENCE = b'{"private": true, "description": "Skepr: keeps task worktrees off the package.json of a folder above"}\n'


def fence_node(root):
    """GitHub #1132: Node takes a script's module type (and a hook's require()) from the nearest package.json above
    it, and Skepr's own (type: module) sits above its default worktrees folder: a repo with none of its own
    would run as ESM in a worktree. A plain one at the worktrees root stops that search there. Only written when a
    package.json above the root would otherwise be found; a person's own file there stays as it is."""
    here = os.path.join(root, "package.json")
    if os.path.lexists(here):
        return
    up = os.path.dirname(os.path.abspath(root))
    while True:
        if os.path.isfile(os.path.join(up, "package.json")):
            break
        nxt = os.path.dirname(up)
        if nxt == up:
            return
        up = nxt
    try:
        os.makedirs(root, exist_ok=True)
        with open(here, "xb") as f:
            f.write(NODE_FENCE)
    except OSError:
        pass


def registered_worktree(main, path):
    """The worktree git has registered at path for the repo at main ({path, head, branch}: branch
    None when detached), when its folder is there; else None."""
    if not os.path.isdir(path):
        return None
    ok, out, _ = git(main, "worktree", "list", "--porcelain")
    want = os.path.realpath(path)
    for block in out.split("\n\n") if ok else []:
        rows = dict((ln.split(" ", 1) + [""])[:2] for ln in block.splitlines() if ln.strip())
        if rows.get("worktree") and os.path.realpath(rows["worktree"]) == want and "prunable" not in rows:
            ref = rows.get("branch") or ""
            return {"path": path, "head": rows.get("HEAD"),
                    "branch": ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else None}
    return None


# ---- Before the agent starts (#1197, SHEP-272) -------------------------------------------------
# Settings > Tasks > "Before the agent starts" (tasks.setup, Everywhere's or a space's): a shell command run in
# each new worktree before its agent, e.g. linking or installing dependencies an agent loads at startup. It runs
# in the agent's own terminal, ahead of the agent (never under the task list's lock: an install can take
# minutes), its output shown there and kept in a log. It fails: the agent doesn't start, and _setup-failed holds
# the task with why (Needs you); starting it again runs the setup again.

SETUP_SH = (
    'setup=$1 log=$2 ht=$3 ref=$4 folder=$5; shift 5; '
    'mkdir -p "${log%/*}" 2>/dev/null; rcf="$log.rc"; rm -f "$rcf"; '
    'printf \'%s\\n%s\\n\\n\' "Before the agent starts, this space runs:" "  $setup"; '
    '{ sh -c "$setup" </dev/null; echo $? > "$rcf"; } 2>&1 | tee "$log"; '
    'rc=$(cat "$rcf" 2>/dev/null); rm -f "$rcf"; [ -n "$rc" ] || rc=1; '
    'if [ "$rc" = 0 ]; then printf \'\\n%s\\n\\n\' "Setup done. Starting the agent."; exec "$@"; fi; '
    'printf \'\\n%s\\n%s\\n\' "Setup failed (exit $rc), so the agent was not started." "Its output: $log"; '
    '"$ht" _setup-failed "$ref" --folder "$folder" --code "$rc" --log "$log" >/dev/null 2>&1; '
    'exit "$rc"')


def setup_log(s, task):
    """Where a task's setup output is kept: beside the task lists, one file per task."""
    from .base import STORE
    return os.path.join(STORE, ".setup", f"{s.slug}-{task['id']}.log")


def setup_for(s, task, space):
    """The setup command to run before this start's agent, or None: only in a worktree, when the space sets
    one, and no agent started in the worktree yet (setup_due) or its last setup failed."""
    if task.get("mode") != "worktree" or not task.get("worktree"):
        return None
    cmd = str(settings_for(s, space)["tasks"].get("setup") or "").strip()
    return cmd if cmd and (task.get("setup_due") or task.get("setup_failed")) else None


def setup_argv(s, task, setup, cmd):
    """cmd run after the setup command, only when it succeeds (SETUP_SH)."""
    return ["sh", "-c", SETUP_SH, "herdr-setup", setup, setup_log(s, task), own_path(), s.ref(task), s.loc["folder"], *cmd]


# ---- an agent started once (SF-138) --------------------------------------------------------------
# `hc run` may be cut short: no answer in time, or this process killed. The agent may then run, or start when the core
# wakes, with nobody knowing. So the start is written down first, task["starting"] = {id, at, space, role, a (its record to
# be), undo}, and the terminal carries the id as a label: settle_start() asks hc for it before anything else is done with
# the task, and either takes the agent up or knows that none started. What the start changed of the task by then (it is
# Working, its merge is asked for) is kept as undo, and put back when no agent came of it: attempt().

# What stays though no agent came of a start: its worktree, and what this file and settle_start() keep themselves.
KEPT = {"starting", "making", "worktree", "branch", "base", "start", "setup_due", "setup_failed", "agents", "reviewers", "ending"}


def changed(was, task):
    """What to put back to have the task as it was: {key: its value then, None for none}."""
    out = {k: was.get(k) for k in {**was, **task} if k not in KEPT and was.get(k) != task.get(k)}
    if "back" in out:  # and what the list's save counts by it
        out.update({k: was.get(k) for k in ("back_seen", "sent_back")})
    return out


@contextmanager
def attempt(s, task, was=None):
    """Around a start, all its changes of the task included: when it fails the task is as it was, saved. Never a Working
    task with no agent. Its agent may yet turn up (MaybeStarted): then settle_start() makes the changes again.
    was: the task before them (a copy), when some were made earlier in the same command."""
    was = copy.deepcopy(task) if was is None else was
    try:
        yield was
    except Fail:
        undo = changed(was, task)
        if task.get("starting"):
            task["starting"].update(undo=undo, then={k: task.get(k) for k in undo})
        put_back(task, undo)
        keep(s)
        raise


def settle_start(s, task):
    """What became of a start that was cut short: the agent's record (it is the task's now), or None: there was no such
    start, or nothing came of it and the task is as it was before. TimedOut: hc can't say yet."""
    x = task.get("starting")
    if not x:
        return None
    for wait in (0, 2, 3, 5):  # a core just woken, or a Mac this busy, may still be at it
        time.sleep(wait)
        r = hc_json("ls", "--label", f"herdr.start={x['id']}")
        if r is None:
            raise TimedOut("hc couldn't say whether the agent started. Try again in a minute.")
        if r.get("terminals"):
            if x.get("then") and task.get("state") == x["undo"].get("state", task.get("state")):
                failed = setup_failed_since(task, x)  # and said so: that stays
                put_back(task, {k: v for k, v in x["then"].items() if not (failed and k in ("attention", "attention_at"))})
            task.pop("maybe_started", None)
            return started(s, task, r["terminals"][0]["address"])
    task.pop("starting")
    task.pop("maybe_started", None)
    # The process that started it was killed: the task goes back, unless someone moved it on since.
    if x.get("undo") and "then" not in x and ("state" not in x["undo"] or task.get("state") == "running"):
        put_back(task, x["undo"])
    keep(s)
    return None


def put_back(task, undo):
    """undo: {key: its value before, None for none}."""
    for k, v in undo.items():
        if v is None:
            task.pop(k, None)
        else:
            task[k] = v


def setup_failed_since(task, x):
    """Whether the agent of this start never ran: the setup before it failed (cmd_setup_failed) while nobody knew of it."""
    return (task.get("setup_failed") or {}).get("at", 0) >= x["at"]


def started(s, task, address):
    """The start written in task["starting"] is this terminal: the task's agent (or reviewer) from now on. Its record."""
    x = task.pop("starting")
    a = {"address": address, **x["a"], "at": now()}
    if x.get("role"):
        task.setdefault("reviewers", []).append(a)
        keep(s)
        return a
    task.setdefault("agents", []).append(a)
    if setup_failed_since(task, x):
        a["ended"] = now()
    else:
        task.pop("setup_failed", None)
    task.pop("setup_due", None)
    # A tab from before tasks had none stays with its old agent, not the task.
    task["space"] = x["space"]
    task.pop("tab", None)
    if (task.get("backup") or {}).get("state") == "starting":
        task["backup"].update(state="started", address=address)
    rest, why = [k for k in x.get("retire") or [] if k != address], x.get("why")
    if rest:
        task["ending"] = [*(task.get("ending") or []), *rest]
        for old in rest:
            stop_note(why or "retire", task=s.ref(task), terminal=old)
    keep(s)  # the agent runs: recorded before anything else can fail
    try:
        track(s, task, address)
        end_rest(s, task)
    except TimedOut:
        pass  # its session is looked up again, and what is left to end goes, at the next tick
    return a


def end_rest(s, task):
    """Ends the terminals the task's present agent took over from. Written down first (task["ending"]), so one hc didn't
    end now goes at the next tick. TimedOut: hc can't yet."""
    for address in list(task.get("ending") or []):
        if (hc_json("get", address) or {}).get("state") == "live":
            run(["hc", "kill", address])
        task["ending"].remove(address)
        if not task["ending"]:
            task.pop("ending")
        keep(s)


def launch(s, task, argv, space, message=None, parent=None, resume=None, role=None, setup=None, undo=None, retire=None,
           why=""):
    """Starts one agent for the task with no tab or pane of its own (a space can hold thousands
    of tasks): an hc child of `parent`, which parent_for() makes the space's coordinator, reached
    through the Tasks panel. Labels: herdr.task (its task), herdr.task.space (its space; never
    herdr.space, which Herdr gives a pane), herdr.agent, herdr.coordinator (its coordinator's tab,
    which keeps it under a restarted coordinator) and herdr.role=reviewer for a reviewer, kept
    apart from the task's agents. Returns its record. undo: put_back()'s, what this start changed of the task (changed()):
    should this process be killed before it knows, settle_start() puts it back; when it fails, attempt() does. retire: terminals this agent takes over from,
    ended once it runs (why: for the stop note)."""
    outsiders.guard(s, task)  # behind every way to start one, a takeover and a reviewer too
    key = s.key(task)
    cmd = list(resume or argv)
    if agent_key(argv) == "codex" and "--no-daemon" in cmd:
        # #1190: an old Codex exits 2 on --no-daemon in a shell nobody watches: say so here instead
        old = codex_too_old()
        if old:
            raise Fail(codex_update_words(old))
    if not role:
        cmd = own_argv(cmd, folder_for(s, task))
    session = None
    if agent_key(argv) == clis.PI and not role:
        cmd, session = clis.with_session(cmd)  # pi's own session id, so a stopped worker resumes on it
    if message:
        cmd = clis.with_message(cmd, message)  # opencode only takes it as --prompt
    if setup and not role:
        cmd = setup_argv(s, task, setup, cmd)
    nonce = secrets.token_hex(6)
    labels = ["--label", f"herdr.task={key}", "--label", f"herdr.task.space={bare(space)}",
              "--label", f"herdr.agent={agent_key(argv)}", "--label", f"herdr.start={nonce}"]
    ctab = coordinator_tab(parent)
    if ctab:
        labels += ["--label", f"herdr.coordinator={ctab}"]
    if role:
        labels += ["--label", f"herdr.role={role}"]
    rel = ["--parent", parent, "--outlive-parent"] if parent else ["--no-parent"]
    name = agent_name(s, task, "review" if role else None)
    # HERDR_BROWSER_TASK: which task's browser herdr-browser drives (HERD-57), for it and its children.
    # guard_argv: nothing it runs can take down the live session (guard.py).
    words = ["hc", "run", "--bg", "--json", "--keep", "--cwd", folder_for(s, task), "--name", name,
             *labels, *rel, "--", *low_priority(clean_env(["env", f"HERDR_BROWSER_TASK={key}",
                                                         *in_shell(guard_argv(codex_no_login(cmd)))]), name)]
    a = {"agent": agent_key(argv), "argv": argv, "at": now()}
    if session:
        a["session"], a["log"] = session, clis.pi_log(session)
    if parent:
        a["parent"] = parent
    task["starting"] = {"id": nonce, "at": now(), "space": bare(space), "a": a, **({"role": role} if role else {}),
                        **({"undo": undo} if undo else {}),
                        **({"retire": retire, "why": why} if retire else {})}
    keep(s)
    try:
        r = run(words)
    except NotAsked:
        task.pop("starting")
        raise
    except TimedOut as e:
        raise MaybeStarted(f"{e} If its agent started anyway, Herdr takes it up within a minute: look before you start it again.")
    try:
        out = json.loads(r.stdout)
    except ValueError:
        out = {}
    if r.returncode != 0 or not out.get("address"):
        task.pop("starting")
        s.dirty = True
        raise Fail((r.stderr or r.stdout).strip() or "hc run failed")
    return started(s, task, out["address"])


def is_coordinator(k):
    return (k.get("labels") or {}).get("herdr.role") == "coordinator" or k.get("template") in ASSISTANT_TEMPLATES


def coordinator_tab(addr):
    """The tab a coordinator lives in (a pane's herdr.tab, or behind a chat herdr.coordinator.tab),
    or None when addr isn't a coordinator."""
    k = hc_json("get", addr) if addr else None
    if not k or not is_coordinator(k):
        return None
    labels = k.get("labels") or {}
    return labels.get("herdr.tab") or labels.get("herdr.coordinator.tab")


def coordinators():
    """The live coordinators' addresses on this machine (without labels: hc get each)."""
    # Only coordinators get an hc get (labels): there can be thousands of terminals.
    found = [k for k in (hc_json("ls") or {}).get("terminals", []) if k.get("template") in ASSISTANT_TEMPLATES]
    found += (hc_json("ls", "--label", "herdr.role=coordinator") or {}).get("terminals", [])
    return list(dict.fromkeys(k["address"] for k in found if k.get("state") == "live" and "/" not in k["address"]))


def coordinator_in(space):
    """The space's live coordinator on this machine, or None."""
    if not space:
        return None
    for addr in coordinators():
        k = hc_json("get", addr) or {}
        labels = k.get("labels") or {}
        if k.get("state") == "live" and bare(space) in (labels.get("herdr.space"), labels.get("herdr.coordinator.space")):
            return addr
    return None


def parent_for(parent, space):
    """A task agent's parent: `parent` while it's live, else the space's coordinator."""
    return live_parent(parent) or coordinator_in(space)


def agent_name(s, task, suffix=None):
    """The agent's hc name: its id and title as hc allows names (hat-4-fix-login, at most 32),
    with -2, -3 while another live terminal has it (an agent taking over beside the old one)."""
    base = re.sub(r"[^a-z0-9]+", "-", f"{s.ref(task)} {outsiders.name_words(task)}".lower()).strip("-")[:32 - (len(suffix) + 1 if suffix else 0)].rstrip("-")
    if suffix:
        base += f"-{suffix}"
    for n in range(1, 20):
        name = base if n == 1 else f"{base[:32 - len(str(n)) - 1].rstrip('-')}-{n}"
        k = hc_json("get", name)
        if not k or k.get("state") != "live":
            return name
    return f"{base[:24].rstrip('-')}-{secrets.token_hex(3)}"


def track(s, task, address):
    """Watches the agent in the background and records its session as it changes, so a stopped
    task can be resumed later."""
    me = ENTRY
    subprocess.Popen([sys.executable, me, "_track", str(task["id"]), address, "--folder", s.loc["folder"]],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


def live_parent(addr):
    """A coordinator to report to, if it's still there (one that restarted has a new address)."""
    k = hc_json("get", addr) if addr else None
    return addr if k and k.get("state") == "live" else None
