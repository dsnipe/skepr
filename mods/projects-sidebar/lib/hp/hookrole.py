"""The role block a hook hands a terminal, and the role refresh (docs/projects/09a 5.5, HK-RR-*): SessionStart and UserPromptSubmit.

Split out of cli.py (M5.6). Hook code: a hook run imports it, so it imports nothing only the other commands use (HK-PERF-1)."""
import os
import re
import subprocess
import sys
import time
from collections import namedtuple

from hp import leads
from hp import note as notes
from hp import roles
from hp import schema
from hp.cmdbase import HP_SCRIPT, PROMPTS_DIR, hp_name, load_file, make_resolver, space_namer


# status: block | none | never | unknown (HK-RR-5); recheck: a block built while the window did not answer (HK-RR-15); said: the
# block's project as texts name it, for the withdrawal
Role = namedtuple("Role", "block kind status recheck said", defaults=(False, None))


def role_block(ctx, terminal, strict=False):
    """The role block `terminal` should have now, as a `Role`. `status` is `block` (`block` and `kind` are set), `none` (an
    identified Assistant or tab with no role: a role it had is withdrawn), `never` (an identified worker or person: never
    a block) or `unknown` (no file, a broken file, an unidentified terminal, an error: nothing changes). Any own error is
    logged and gives `unknown` (GEN-6). `strict` (the role refresh): a `block` or `none` built while a call was cut (timed out or past the run's
    deadline) or the Assistants directory could not be read (no reach map, WHO-22) is a guess, an Assistant read as a tab, and gives `unknown`
    too (HK-RR-13)."""
    log = lambda message: notes.log_line(ctx.data, message, ctx.now.timetuple())
    unknown = Role("", None, "unknown")
    if not terminal or notes.switched_off(ctx.home):                       # GEN-8
        return unknown
    try:
        loaded = load_file(ctx)
        if loaded.status == "missing":                                      # PJ-26: no projects, no roles
            return unknown
        if loaded.exit_code():
            log("note %s: %s" % (terminal, loaded.error_message()))
            return unknown
        model = loaded.model
        resolver = make_resolver(ctx, model)
        actor = resolver.resolve(terminal, tabs=notes.role_tabs(model)).actor
        kind = notes.select(actor, model)
        if kind is None:
            problem = notes.inconsistency(actor, model)
            if problem:
                log("note %s: no role emitted, inconsistent: %s" % (terminal, problem))
                return unknown
            if actor.unidentified:
                return unknown
            if strict and resolver.unsure() and actor.kind in ("assistant", "tab"):
                return unknown
            return Role("", None, "none" if actor.kind in ("assistant", "tab") else "never")

        prompts = ctx.environ.get("HP_PROMPTS") or PROMPTS_DIR
        block = notes.build_block(prompts, kind, model, actor, hp_name(ctx.environ), space_namer(model, resolver), home=ctx.home, live_of=resolver.live_of)
        if strict and resolver.unsure():
            return unknown
        return Role(block, kind, "block", resolver.window_failed(), schema.said_in(model, role_project(block)))
    except Exception as e:      # ExternalError, NoteError, RenderError, anything: the hook stays silent
        log("note %s: %s: %s" % (terminal, type(e).__name__, e))
        return unknown


def role_output(ctx, terminal, fmt):
    """`(text, kind)`: the role block for `terminal` in `fmt` and its kind (lead|member|tab|...), or ("", None) when
    there is none."""
    role = role_block(ctx, terminal)
    return (notes.format_output(role.block, fmt), role.kind) if role.block else ("", None)


REFRESH_BUDGET_S = 2.0       # HK-RR-10: no new judging once the hook has used this much of its time (HP_REFRESH_BUDGET overrides) ...
REFRESH_RETRY_S = 60         # HK-RR-13: how long an undecided judging is not repeated
Refresh = namedtuple("Refresh", "text commit ensure")      # ensure: a lead block was handed out, so the news loop is made sure of (HK-RR-9)


def role_states(ctx):
    return roles.RoleState(os.path.join(ctx.data, "state", "roles"))


def current_key(ctx):
    """The key a terminal is judged against now (roles.state_key), or None."""
    return roles.state_key(ctx.projects_path, ctx.environ.get("HP_PROMPTS") or PROMPTS_DIR, leads.state(leads.path(ctx.adapter)))


def record_role(ctx, terminal, role):
    """SessionStart is the authority on what a session was handed (HK-RR-1): the block's sha, or no state at all (a session
    that got nothing is judged again by its first prompt). Never raises."""
    try:
        states = role_states(ctx)
        key = current_key(ctx)
        if role.block and key:
            states.put(terminal, key, roles.block_sha(role.block), role_project(role.block),
                       time.time() + REFRESH_RETRY_S if role.recheck else None, said=role.said)
        else:
            states.drop(terminal)
    except (OSError, ValueError) as e:
        notes.log_line(ctx.data, "session-start %s: the role state cannot be written: %s" % (terminal, e), ctx.now.timetuple())


def role_project(block):
    m = re.search(r'^<hp-role [^>]*\bproject="([^"]*)"', block)
    return roles.unescape(m.group(1)) if m else None


def role_refresh(ctx):
    """What a prompt adds about the terminal's role (HK-RR-2..13): `Refresh(text, commit)` or None. `text` is the new role
    block, the explicit withdrawal, or None when nothing is to be said; `commit` writes the state after the text is out.
    A terminal whose state names the projects.json it was judged against costs one state lookup and a hash of that file."""
    terminal = ctx.args.terminal or ctx.environ.get("HC_TERMINAL_ID")
    if not terminal or ctx.environ.get("HP_HOOK_RUN") or notes.switched_off(ctx.home):           # HK-SS-11, GEN-8
        return None
    if ctx.environ.get("HP_ROLE_REFRESH") == "0":                # HK-RR-11: for tests and diagnosis, not a setting
        return None
    current = current_key(ctx)
    if current is None:
        return None                                              # no file: nothing changes (HK-RR-5)
    states = role_states(ctx)
    prev = states.get(terminal)
    now = time.time()
    retry = prev.get("retry_after") if prev else None
    undecided_due = retry is not None and (now >= retry or retry > now + REFRESH_RETRY_S)      # a clock set back counts as due
    if prev and prev["key"] == current and not undecided_due:
        states.touch(terminal)                                   # judged against this key (or undecided and not due yet: HK-RR-13)
        return None
    try:
        budget = float(ctx.environ.get("HP_REFRESH_BUDGET", REFRESH_BUDGET_S))
    except ValueError:
        budget = REFRESH_BUDGET_S
    if time.monotonic() - ctx.started > budget:                 # HK-RR-10: the next prompt tries again
        notes.log_line(ctx.data, "user-prompt-submit %s: role refresh skipped, the hook is out of time" % terminal, ctx.now.timetuple())
        return None
    role = role_block(ctx, terminal, strict=True)
    return refresh_from(ctx, states, terminal, current, prev, now, role)


def refresh_from(ctx, states, terminal, current, prev, now, role):
    """What a judged role adds to the prompt: the tail of role_refresh."""
    if role.status == "unknown":
        # HK-RR-13: undecided (an unidentified terminal, a broken file, a hung hc): the old state stays, and the same key is not judged again for a minute
        return Refresh(None, lambda: states.put(terminal, current, prev["sha"] if prev else None, prev["project"] if prev else None,
                                                now + REFRESH_RETRY_S, said=prev.get("said") if prev else None), False)
    if role.status == "block":
        sha = roles.block_sha(role.block)
        project = role_project(role.block)
        text = None if prev and prev["sha"] == sha else role.block
        again = now + REFRESH_RETRY_S if role.recheck else None          # HK-RR-15
        return Refresh(text, lambda: states.put(terminal, current, sha, project, again, said=role.said), bool(text) and role.kind in ("lead", "lead-tab"))
    text = roles.none_block(prev["project"], prev.get("said")) if role.status == "none" and prev and prev["sha"] else None
    return Refresh(text, lambda: states.put(terminal, current, None, None), False)


def ensure_news_in_background(ctx):
    """HK-SS-12: start `hp news --ensure` without waiting for it: its own session, no pipes to the hook, so the hook
    returns at once and Claude Code never waits for a slow `hc`. Its failures are its own (logged), never the hook's."""
    try:
        subprocess.Popen([sys.executable, HP_SCRIPT, "news", "--ensure"], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError as e:
        notes.log_line(ctx.data, "session-start: cannot start hp news --ensure: %s" % e, ctx.now.timetuple())
