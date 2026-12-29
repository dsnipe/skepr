"""hp doctor, the checks of the hooks and of Python (DOC-CODEX-EVENTS, DOC-CODEX-TRUST, DOC-HOOK-TIMEOUT, DOC-HOOK-SLOW, DOC-HOOK-PYTHON): the hook
timeouts, the slow runs, the python3 a hook runs on and Codex's trust of our hook entries. Read-only (DOC-3).
"""
import json
import os
import re
import shutil
import subprocess
from datetime import timedelta

from hp import hookevents, hooklimits
from hp.inbox import parse_time
from hp.doctorbase import UNKNOWN_WINDOW, ok, info, warn


def check_codex_events(env):
    if not env.codex_half():
        return info("DOC-CODEX-EVENTS", "the Codex half is not installed")
    return info("DOC-CODEX-EVENTS", "Codex: the events are registered, but their run-time behavior is not yet proven in a live Codex run "
                "(open item O-1); Claude Code is the tested agent")


def trusted_keys(toml_text):
    """Keys of the [hooks.state."<key>"] tables that have a trusted_hash (a line scan: no tomllib on Python 3.9)."""
    keys, current = set(), None
    for line in toml_text.splitlines():
        header = re.match(r'^\s*\[hooks\.state\."(.+)"\]\s*$', line)
        if header:
            current = header.group(1)
        elif line.lstrip().startswith("["):
            current = None
        elif current and re.match(r'^\s*trusted_hash\s*=\s*"[^"]+"', line):
            keys.add(current)
    return keys


def check_codex_trust(env):
    if not env.codex_half():
        return info("DOC-CODEX-TRUST", "the Codex half is not installed")
    toml = env.home_path(".codex/config.toml")
    try:
        with open(toml, encoding="utf-8") as f:
            keys = trusted_keys(f.read())
    except (OSError, UnicodeDecodeError):
        return info("DOC-CODEX-TRUST", "%s is missing or unreadable: cannot tell whether Codex trusts our hook. Open Codex's Hooks "
                    "screen and trust the hook" % env.show(toml))
    data, problem = env.read_config("codex")
    hooks_path = env.home_path(hookevents.AGENTS["codex"][1])
    untrusted = []
    for event, found in hookevents.ours(data or {}).items():
        for g, h in found:
            if "%s:%s:%d:%d" % (hooks_path, hookevents.snake(event), g, h) not in keys:
                untrusted.append(hookevents.snake(event))
    if untrusted:
        return warn("DOC-CODEX-TRUST", "Codex has not been told to trust our hook (%s): open Codex's Hooks screen and trust the hook "
                    "(skepr cannot do this for you)" % ", ".join(sorted(untrusted)))
    return ok("DOC-CODEX-TRUST", "Codex trusts our hook entries")


def check_hook_timeout(env):
    """DOC-18 (HP-30, Q-45): the timeouts of our hook entries in each agent config (Claude, Codex) are the ones this version expects, so
    that an old install does not keep cutting hooks at 5 s. One row; the fix is `skepr update`, which replaces them in place
    (INS-36, bin/skepr add_hooks). Another tool's entries are never judged; nothing of ours in a config is nothing to judge."""
    differing, judged = [], 0
    for agent, path, shown in env.config_files():
        data, problem = env.read_config(agent)
        if problem:
            continue
        found, parts = hookevents.ours(data), []
        judged += bool(found)
        for event, matcher, arg, want in hookevents.events_of(agent):
            groups = hookevents.groups_of(data, event)
            for g, h in found.get(event, []):
                hook = groups[g]["hooks"][h]
                if str(hook["command"]).endswith(" " + arg) and hook.get("timeout") != want:
                    have = hook.get("timeout")
                    parts.append("%s %s (expected %s s)" % (event, "%s s" % have if have is not None else "no timeout", want))
                    break
        if parts:
            differing.append("%s: %s" % (shown, ", ".join(parts)))
    if differing:
        return warn("DOC-HOOK-TIMEOUT", "our hook timeouts are not the expected ones, so the host may cut a hook early: %s. Run: skepr update"
                    % "; ".join(differing))
    if not judged:
        return info("DOC-HOOK-TIMEOUT", "no hook entry of ours was found in a readable Claude or Codex config, so there is no timeout to judge "
                    "(skepr doctor says what is missing)")
    return ok("DOC-HOOK-TIMEOUT", "the hook timeouts are the expected ones (%s)" % ", ".join(
        "%s %s s" % (e, t) for e, t in (("session start", hooklimits.TIMEOUT_S["session-start"]), ("send check", hooklimits.TIMEOUT_S["pre-tool-use"]),
                                         ("prompt", hooklimits.TIMEOUT_S["user-prompt-submit"]))))


SLOW_WARN_ABOVE = 5


def slowest_words(rows):
    """DOC-22 (HP-38): "; slowest phase ..., slowest call ... (N of M slow runs have a breakdown)" from the lines that carry
    HK-TO-4's breakdown, or "" when none does. The slowest is the name with the most milliseconds over those runs."""
    phases, calls, timeouts, with_breakdown = {}, {}, {}, 0
    for row in rows:
        ph, cl = row.get("phases"), row.get("calls")
        if not isinstance(ph, dict) or not isinstance(cl, list):
            continue
        used = False
        for name, ms in ph.items():
            if isinstance(name, str) and isinstance(ms, (int, float)) and not isinstance(ms, bool):
                phases[name] = phases.get(name, 0) + ms
                used = True
        for c in cl:
            if isinstance(c, dict) and isinstance(c.get("c"), str) and isinstance(c.get("ms"), (int, float)):
                calls[c["c"]] = calls.get(c["c"], 0) + c["ms"]
                if c.get("r") in ("timeout", "deadline"):
                    timeouts[c["c"]] = timeouts.get(c["c"], 0) + 1
                used = True
        with_breakdown += 1 if used else 0
    if not with_breakdown:
        return ""
    out = "; %d of %d have a breakdown" % (with_breakdown, len(rows))
    if phases:
        name = max(phases, key=phases.get)
        out += ", slowest phase: %s (%.1f s in all)" % (name, phases[name] / 1000.0)
    if calls:
        name = max(calls, key=calls.get)
        out += ", slowest call: %s (%.1f s in all%s)" % (
            name, calls[name] / 1000.0, ", %d timed out" % timeouts[name] if timeouts.get(name) else "")
    return out


def check_hook_slow(env):
    """DOC-19 (HP-30, Q-46): hook runs of the last 24 hours that took longer than hooklimits.SLOW_S or hit their own deadline
    (DATA/log/hook-timing.jsonl, written by the hook, HK-TO-3). INFO with the count, WARN above SLOW_WARN_ABOVE."""
    path = os.path.join(env.ctx.data, "log", "hook-timing.jsonl")
    count = hit = 0
    rows = []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    row = json.loads(line)
                    when = parse_time(row["ts"])
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue
                if timedelta(0) <= env.ctx.now - when <= UNKNOWN_WINDOW:
                    count += 1
                    hit += 1 if isinstance(row, dict) and row.get("deadline") is True else 0
                    rows.append(row)
    except OSError:
        pass
    if not count:
        return info("DOC-HOOK-SLOW", "no slow hook runs in the last 24 h")
    text = "%d hook run%s took over %g s or hit the run's own deadline in the last 24 h (%d hit the deadline); see %s" % (
        count, "" if count == 1 else "s", hooklimits.SLOW_S, hit, env.show(path)) + slowest_words(rows)
    return warn("DOC-HOOK-SLOW", text + ": the machine is busy, or a tool is slow") if count > SLOW_WARN_ABOVE else info("DOC-HOOK-SLOW", text)


MINIMAL_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"
FIX_PYTHON = "put a newer python3 first on PATH, e.g. /opt/homebrew/bin"


def python_version(path):
    """'3.15.2' of the python3 at path, or None."""
    try:
        done = subprocess.run([path, "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"], stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return None
    text = done.stdout.strip()
    return text if done.returncode == 0 and re.match(r"^\d+\.\d+(\.\d+)?$", text) else None


def check_hook_python(env):
    """DOC-16: the python3 a hook runs on, found as hp-hook.sh finds it (command -v python3), on this process's PATH and on
    a short one."""
    environ = env.ctx.environ
    found = shutil.which("python3", path=environ.get("PATH", ""))
    short = shutil.which("python3", path=environ.get("HP_MINIMAL_PATH") or MINIMAL_PATH)
    if not found:
        return warn("DOC-HOOK-PYTHON", "no python3 on PATH: hooks find none and do nothing; %s" % FIX_PYTHON)
    version = python_version(found)
    system = os.path.realpath(found) == os.path.realpath("/usr/bin/python3") if os.path.exists("/usr/bin/python3") else False
    where = "%s (%s)" % (found, version or "version unknown")
    extra = ""
    if short != found:
        extra = ("; hooks started with a short PATH would run on %s (%s)" % (short, python_version(short) or "version unknown")
                 if short else "; hooks started with a short PATH would find no python3 and do nothing")
    if version is None:
        return warn("DOC-HOOK-PYTHON", "hooks run on %s: could not read its version; %s%s" % (found, FIX_PYTHON, extra))
    if tuple(int(x) for x in version.split(".")[:2]) < (3, 10):   # macOS's own is 3.9; a Linux's own is mostly newer
        return warn("DOC-HOOK-PYTHON", "hooks run on %s, %s: about 3x slower per call than 3.10+; %s%s"
                    % (where, "the system python" if system else "a python older than 3.10", FIX_PYTHON, extra))
    return info("DOC-HOOK-PYTHON", "hooks run on %s%s" % (where, extra))
