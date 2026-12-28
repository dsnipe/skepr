"""hp doctor, the checks of the running parts (DOC-LABELS, DOC-OFF, DOC-NEWS-SCOPE, DOC-PATH, DOC-NEWS, DOC-NUDGE, DOC-UNKNOWN, DOC-ENFORCE, DOC-SYNC):
this terminal, the news loop and its lead inbox, the nudge, unknown callers and enforcement. Read-only (DOC-3).
"""
import json
import os
import subprocess
from datetime import datetime, timedelta

from hp import enforce, news, schema
from hp.leadinbox import LeadInbox
from hp.adapter import ExternalError
from hp.inbox import parse_time
from hp.doctorbase import UNKNOWN_WINDOW, ok, info, warn, fail


AGENT_NAMES = ("hp", "herdr-projects")
INBOX_WARN_AGE_S = 24 * 3600        # a tab lead's oldest undelivered digest older than this: it is not being prompted (DOC-6)


def check_labels(env):
    terminal = env.ctx.environ.get("HC_TERMINAL_ID")
    if not terminal:
        return info("DOC-LABELS", "skipped: not run inside a Herdr terminal (HC_TERMINAL_ID is empty)")
    try:
        labels = env.ctx.adapter.hc_get(terminal).get("labels", {})
    except ExternalError as e:
        return warn("DOC-LABELS", "could not read this terminal's labels (%s). Run: hc get %s" % (str(e).splitlines()[0][:120], terminal))
    try:
        is_assistant = any(a.get("address") == terminal for a in env.ctx.adapter.assistants())
    except ExternalError:
        is_assistant = False
    if not labels:
        text = "this terminal has no labels at all: our rules cannot tell who it is. Run: hc get %s" % terminal
        return fail("DOC-LABELS", text) if is_assistant else info("DOC-LABELS", text)
    if "herdr.task" in labels and "herdr.space" not in labels:       # a task worker is not placed in a space (DOC-12)
        return info("DOC-LABELS", "this terminal is a task worker (it has herdr.task and no herdr.space): the place labels are not expected here")
    if "herdr.space" not in labels or "herdr.tab" not in labels:
        return warn("DOC-LABELS", "this terminal lacks the place labels herdr.space / herdr.tab. Run: hc get %s" % terminal)
    return ok("DOC-LABELS", "this terminal carries its place labels")


def check_off(env):
    from hp import note
    if note.switched_off(env.root):
        return ok("DOC-OFF", "disabled by the user (everywhere.off names projects): hooks and the news loop do nothing")
    return ok("DOC-OFF", "not disabled (everywhere.off does not name projects)")


def check_news_scope(env):
    return info("DOC-NEWS-SCOPE", "who receives <herdr-news> (the starting space's Assistant) is observed but unverified for other Assistants "
                "(open item O-8)")


def agent_path(environ):
    if environ.get("HP_AGENT_PATH"):
        return environ["HP_AGENT_PATH"]
    shell = environ.get("SHELL") or "/bin/sh"
    try:
        done = subprocess.run([shell, "-lc", 'printf %s "$PATH"'], capture_output=True, text=True, timeout=5)
        if done.returncode == 0 and done.stdout.strip():
            return done.stdout.strip().splitlines()[-1]
    except (OSError, subprocess.SubprocessError):
        pass
    return environ.get("PATH", "")


def check_path(env):
    ours = os.path.realpath(env.hp)
    found = []
    for name in AGENT_NAMES:
        for directory in agent_path(env.ctx.environ).split(":"):
            candidate = os.path.join(directory, name)
            if directory and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
                found.append((name, candidate))
                break
    foreign = [c for n, c in found if os.path.realpath(c) != ours]
    if foreign:
        return warn("DOC-PATH", "%s on the agents' PATH is not ours (%s): it may be the old herdr-projects board. We never remove it; "
                    "prompts use the absolute path %s" % (", ".join(a for a, _ in found), ", ".join(foreign), env.hp))
    if found:
        return ok("DOC-PATH", "hp on the agents' PATH is ours (%s)" % found[0][1])
    return info("DOC-PATH", "neither hp nor herdr-projects is on the agents' PATH: prompts use the absolute path %s" % env.hp)


def check_news(env):
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return ok("DOC-NEWS", "no usable projects.json: nothing to deliver")
    active = [p for p in loaded.model.projects.values() if p.status == "active" and p.lead]     # a one-space project has no loop (NEWS-25)
    if not active:
        return ok("DOC-NEWS", "no active project: no news loop needed")
    store = news.Store(os.path.join(env.ctx.data, "state", "news"), lambda message: None)
    report = news.health(store, [p.slug for p in active], env.ctx.now, env.interval)
    if report["loop"] == "missing":
        return fail("DOC-NEWS", "a project has a lead but no news loop is running (no heartbeat). Run: %s news --ensure" % env.hp)
    if report["loop"] == "dead":
        return fail("DOC-NEWS", "the news loop is dead (last tick %d s ago, pid %s). Run: %s news --ensure" % (
            report["age_s"], report["pid"], env.hp))
    said = {p.slug: schema.said_name(p.slug, p.title) for p in active}
    stuck = ["%s (%d failed deliveries in a row)" % (said[s], r["attempts"]) for s, r in sorted(report["projects"].items()) if r["warn"]]
    nostate = [said[s] for s, r in sorted(report["projects"].items()) if r["state"] == "missing"]
    if stuck or nostate:
        parts = (["digests cannot be delivered for " + ", ".join(stuck)] if stuck else []) + (
            ["no state yet for " + ", ".join(nostate)] if nostate else [])
        return warn("DOC-NEWS", "the news loop is alive but %s. Run: %s news --once" % ("; ".join(parts), env.hp))
    held = sum(r["held_24h"] for r in report["projects"].values())
    inbox_level, inbox_text = inbox_part(env, active)
    if inbox_level == "WARN":
        return warn("DOC-NEWS", "the news loop is alive (last tick %d s ago), but %s" % (report["age_s"], inbox_text))
    parts = []
    if held:
        parts.append("%d digest(s) in the last 24 h were accepted as held by Skepr, and one can be lost if Skepr restarts before "
                     "it delivers it" % held)
    if inbox_text:
        parts.append(inbox_text)
    if parts:
        return info("DOC-NEWS", "the news loop is alive (last tick %d s ago); %s" % (report["age_s"], "; ".join(parts)))
    return ok("DOC-NEWS", "the news loop is alive (last tick %d s ago) and every active project has a state" % report["age_s"])


def inbox_part(env, active):
    """(level, text) for the digests waiting for a tab lead's next prompt (DOC-6): INFO with the number and the age of the
    oldest, WARN when the oldest is over 24 h; (None, "") when nothing waits."""
    slugs = [p.slug for p in active if p.lead_tab]
    if not slugs:
        return None, ""
    report = LeadInbox(os.path.join(env.ctx.data, "state", "news", "lead-inbox")).health(slugs, env.ctx.now)
    waiting = {s: r for s, r in report.items() if r["count"]}
    if not waiting:
        return None, ""
    text = "; ".join("%d undelivered digest%s for the lead tab of %s (oldest %s%s)" % (
        r["count"], "" if r["count"] == 1 else "s", schema.said_in(env.loaded.model, s), age_text(r["oldest_age_s"]), nudge_text(r))
        for s, r in sorted(waiting.items()))
    if any(r["oldest_age_s"] > INBOX_WARN_AGE_S for r in waiting.values()):
        return "WARN", "the lead tab has not been prompted for 24 h: " + text
    return "INFO", text


def age_text(seconds):
    return "%d h" % (seconds // 3600) if seconds >= 3600 else "%d min" % (seconds // 60)


def nudge_text(report):
    """", 2 nudges sent for them, the last 3 min ago" (NEWS-30), or nothing while none was sent for the digests that wait."""
    if not report["nudges"]:
        return ""
    return ", %d nudge%s sent for them, the last %s ago" % (report["nudges"], "" if report["nudges"] == 1 else "s",
                                                               age_text(report["last_nudge_age_s"] or 0))


def check_nudge(env):
    """The quiet nudge for an idle lead tab (NEWS-30, DOC-8): INFO, never worse: without it the news waits for the next prompt."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return info("DOC-NUDGE", "no usable projects.json: no nudge to send")
    tabbed = [p for p in loaded.model.projects.values() if p.lead_tab and p.status == "active"]
    if not tabbed:
        return info("DOC-NUDGE", "no active project has a tab lead: no nudge to send")
    on = [p for p in tabbed if p.news_nudge]
    if not on:
        return info("DOC-NUDGE", "the news nudge is switched off (policy.news_nudge is false) for %s" % ", ".join(sorted(schema.said_name(p.slug, p.title) for p in tabbed)))
    return info("DOC-NUDGE", "an idle lead tab (%s) gets one quiet nudge when digests wait: sent through Skepr's own delivery (herdr_task.news.send_or_hold, imported by the loop), which holds it while the person types"
                % ", ".join(sorted(schema.said_name(p.slug, p.title) for p in on)))


def installed_since(env):
    """When Skepr was last installed or updated here: the `at` of its record (bin/skepr, `.config/herdr-app/data/skepr/installed.json`,
    local time as `YYYYMMDD-HHMMSS`), or None (DOC-11). Every run of install or update writes it, a run that changes nothing too."""
    path = env.home_path(".config/herdr-app/data/skepr/installed.json")
    try:
        with open(path, encoding="utf-8") as f:
            return datetime.strptime(json.load(f)["at"], "%Y%m%d-%H%M%S").astimezone()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def loop_terminals(env):
    """The terminals that carry the news loop's label, or an empty set when Herdr cannot be asked (DOC-11: its sends never count)."""
    try:
        return {t.get("address") for t in env.ctx.adapter.loop_terminals()}
    except (ExternalError, AttributeError, TypeError):
        return set()


def check_unknown(env):
    """Unknown-caller entries since the last install or update (DOC-11): older ones belong to code that is gone, and the
    news loop's own terminal is never a caller we should have identified."""
    path = os.path.join(env.ctx.data, "log", "unknown-caller.jsonl")
    since, entries = installed_since(env), []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    row = json.loads(line)
                    when = parse_time(row["ts"])
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue
                if timedelta(0) <= env.ctx.now - when <= UNKNOWN_WINDOW and (since is None or when >= since):
                    entries.append(row)
    except OSError:
        pass
    if entries:
        loop = loop_terminals(env)
        entries = [r for r in entries if not (isinstance(r, dict) and r.get("terminal") in loop)]
    if entries:
        return warn("DOC-UNKNOWN", "%d unknown-caller %s since the last install or update (24 hours at most): some terminals could not be identified. See %s" % (
            len(entries), "entry" if len(entries) == 1 else "entries", env.show(path)))
    return ok("DOC-UNKNOWN", "no unknown callers since the last install or update")


def check_enforce(env):
    """The blocking hooks' mode and what the log holds (DOC-14, HK-ENF-6): WARN while observing and something would have been refused."""
    loaded = env.loaded
    if loaded.status == "missing" or loaded.exit_code():
        return info("DOC-ENFORCE", "no usable projects.json: no rules to enforce or to observe")
    events = enforce.read_events(env.ctx.data)
    since = enforce.read_since(env.ctx.data)
    if loaded.model.enforcement == "block":
        blocks, drops = enforce.counts(events, "block")
        return info("DOC-ENFORCE", "blocking (enforcement is block): %d sends refused and %d incoming messages dropped are logged; see: %s enforcement"
                    % (blocks, drops, env.hp))
    blocks, drops = enforce.counts(events, "observe")
    if blocks + drops:
        return warn("DOC-ENFORCE", "%d messages would have been blocked (%d sends, %d incoming): look at them: %s enforcement"
                    % (blocks + drops, blocks, drops, env.hp))
    return info("DOC-ENFORCE", "observing%s: 0 would-be blocks, 0 would-be drops (see: %s enforcement)"
                % (" since " + since if since else " (nothing has been judged yet)", env.hp))


def check_sync(env):
    return info("DOC-SYNC", "no sync record: copying the rules to other machines (hp sync) arrives in step 8")
