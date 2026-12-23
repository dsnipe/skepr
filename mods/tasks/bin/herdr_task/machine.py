"""A machine's health (CPU, memory, disk) and what is left of its CLIs' plans, read on the machine
itself (HERD-40, as Shepherdr's health and plan-limits). Standalone, so it runs anywhere with
nothing installed: Herdr's sidebar sends it as `python3 -c <this file> [--limits]` through
`hc exec --on <machine>` and reads the JSON it prints, {"health": {...}, "limits": {...}}; and
herdr-task's tick imports it to hold new tasks while its machine is too busy (hold_reason).

Plan limits come only from what each CLI already left on the machine: Claude Code's status line
numbers (kept by `herdr-task _statusline`) and Codex's session logs. No sign-in is read (no Keychain,
no credentials file) and no request is made. Only percentages, reset times and the plan's name come
back; a CLI with no numbers yet says why."""

import json
import os
import re
import sys
import time

HOME = os.path.expanduser("~")
MAC = sys.platform == "darwin"

# New tasks wait while the 1-minute load is over this many times the cores, or memory or the
# fullest disk (home, /tmp) is over this share (%): Shepherdr's start limits, and its disk alert.
HOLD = {"start_load": 1.0, "start_memory": 80, "start_disk": 90}
# Past these the sidebar's meter turns red (Shepherdr's alert limits).
ALERT = {"load": 1.5, "memory": 90, "disk": 90}


# ---- health -------------------------------------------------------------------------------------

def _run(argv, timeout=10):
    import subprocess  # imported where used: the status line, which keeps the limits here, needs none (SF-134)
    try:
        return subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True,
                              timeout=timeout).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def _memory():
    """(total, in use) in bytes: in use is what isn't available."""
    if not MAC:
        with open("/proc/meminfo") as f:
            text = f.read()

        def kb(name):
            m = re.search(r"^%s:\s+(\d+)" % name, text, re.M)
            return int(m.group(1)) * 1024 if m else 0
        total = kb("MemTotal")
        return total, max(0, total - (kb("MemAvailable") or kb("MemFree")))
    total = int(_run(["sysctl", "-n", "hw.memsize"]).strip() or 0)
    # macOS's own free share (kern.memorystatus_level: the figure memory_pressure prints) counts the
    # cache it can take back as free, which a sum of vm_stat's pages doesn't (SHEP-199, #922).
    level = _run(["sysctl", "-n", "kern.memorystatus_level"]).strip()
    if total and level.isdigit():
        return total, total * (100 - min(100, int(level))) // 100
    vm = _run(["vm_stat"])
    page = int((re.search(r"page size of (\d+)", vm) or [0, 4096])[1])

    def pages(name):
        m = re.search(r"^%s:\s+(\d+)" % re.escape(name), vm, re.M)
        return int(m.group(1)) * page if m else 0
    free = pages("Pages free") + pages("Pages inactive") + pages("Pages speculative") + pages("Pages purgeable")
    return total, max(0, total - free) if total else 0


def _disks():
    """Home and /tmp, once each when they're one disk: % full as df counts it (used over what an
    ordinary user could have)."""
    out, seen = [], set()
    for path in (HOME, "/tmp"):
        try:
            st, dev = os.statvfs(path), os.stat(path).st_dev
        except OSError:
            continue
        if dev in seen:
            continue
        seen.add(dev)
        used = (st.f_blocks - st.f_bfree) * st.f_frsize
        avail = st.f_bavail * st.f_frsize
        if used + avail <= 0:
            continue
        out.append({"path": "home" if path == HOME else path, "pct": round(used * 100 / (used + avail)),
                    "free_gb": round(avail / 2 ** 30)})
    return out


def sample():
    """{at, cores, load, cpu, mem_total, mem_used, memory, disk, disks}: cpu is the 1-minute load
    over the cores (%), memory in use (%), disk the fullest (%)."""
    cores = os.cpu_count() or 1
    load = os.getloadavg()[0]
    total, used = _memory()
    disks = _disks()
    return {"at": int(time.time() * 1000), "cores": cores, "load": round(load, 2), "cpu": round(load * 100 / cores),
            "mem_total": total, "mem_used": used, "memory": round(used * 100 / total) if total else 0,
            "disk": max([d["pct"] for d in disks] or [0]), "disks": disks}


def biggest(path, n=3, timeout=120):
    """What fills `path`'s disk under it: its n biggest folders, biggest first, each [folder, bytes,
    its biggest folder or None when none holds most of it]. du on that disk only (-x), two levels
    deep; None when du fails or takes longer than timeout seconds (a slow disk: no detail)."""
    import subprocess
    try:
        r = subprocess.run(["du", "-x", "-k", "-d", "2", path], capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return None
    root = os.path.normpath(path)
    sizes = {}
    for ln in r.stdout.splitlines():
        size, _, p = ln.partition("\t")
        if size.strip().isdigit() and p:
            sizes[os.path.normpath(p)] = int(size) * 1024
    if not sizes:
        return None
    top = sorted((p for p in sizes if os.path.dirname(p) == root), key=lambda p: -sizes[p])[:n]
    top = [p for p in top if sizes[p] * 20 >= sizes[top[0]]]  # a folder far smaller than the biggest says nothing
    out = []
    for p in top:
        kids = sorted((k for k in sizes if os.path.dirname(k) == p), key=lambda k: -sizes[k])
        out.append([p, sizes[p], kids[0] if kids and sizes[kids[0]] * 2 > sizes[p] else None])
    return out


def size_words(n):
    return f"{n / 2 ** 30:.0f} GB" if n >= 10 * 2 ** 30 else f"{n / 2 ** 30:.1f} GB" if n >= 2 ** 30 else f"{n // 2 ** 20} MB"


def biggest_words(top):
    """[[folder, bytes, child]] in a few words: "~/dev 120 GB (mostly ~/dev/app), ~/.cache 20 GB"."""
    home = lambda p: "~" + p[len(HOME):] if p == HOME or p.startswith(HOME + os.sep) else p
    return ", ".join(f"{home(p)} {size_words(n)}" + (f" (mostly {home(k)})" if k else "") for p, n, k in top or [])


def hold_limits(given=None):
    """The start limits, from `given` (Settings' for this machine) over Shepherdr's defaults. A
    limit set to None is off."""
    out = dict(HOLD)
    for k, v in (given or {}).items():
        if k in out:
            out[k] = v
    return out


def hold_reason(h, limits=None):
    """Why new tasks wait on this machine, in plain words ("memory is 92% full"), or None when
    there's room."""
    lim = hold_limits(limits)
    if lim["start_memory"] is not None and h["memory"] > lim["start_memory"]:
        return "memory is %d%% full" % h["memory"]
    if lim["start_load"] is not None and h["load"] > lim["start_load"] * h["cores"]:
        return "CPU is %d%% busy" % h["cpu"]
    if lim["start_disk"] is not None and h["disk"] > lim["start_disk"]:
        return "disk is %d%% full" % h["disk"]
    return None


# ---- plan limits --------------------------------------------------------------------------------
# A read is {"state": "ok", "windows": [{name, used, resets_at?}], "plan"?, "at"?} or
# {"state": "unknown", "why"}. A CLI not here is left out. `at` is when the numbers were true (ms).
#
# Both CLIs are read from what they already left on this machine, never from their sign-in: no
# Keychain, no credentials file, no request of our own (SF-54). Claude Code hands its rate limits
# to its status line on every turn; `herdr-task _statusline` (launch.own_argv puts it in front of
# the person's own status line) keeps them in LIMITS_FILE. Codex writes its own into the session
# logs under $CODEX_HOME/sessions.

LIMITS_FILE = os.environ.get("SHEPHERDR_LIMITS_CACHE") or os.path.join(
    os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache"), "shepherdr", "claude-limits.json")
CLAUDE_WINDOWS = (("five_hour", "5-hour"), ("seven_day", "Weekly"))
NO_CLAUDE_YET = "No numbers yet: they come with the next turn of a Claude Code task agent here"
NO_CODEX_YET = "No numbers yet: they come with the next turn of Codex here"
PATHS = [os.path.join(HOME, ".local", "bin"), "/usr/local/bin", "/opt/homebrew/bin", os.path.join(HOME, ".npm-global", "bin"),
         os.path.join(HOME, ".bun", "bin"), os.path.join(HOME, ".claude", "local")]

# Past this share of the 5-hour window, new tasks on that CLI wait and running ones stop between steps.
PAUSE_AT = 90


def now_ms():
    return int(time.time() * 1000)


def which(name):
    import shutil
    path = os.pathsep.join([os.environ.get("PATH", "")] + PATHS)
    return shutil.which(name, path=path)


def _json_file(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and x == x and abs(x) != float("inf")


SESSIONS = 50


def save_claude(payload, path=None, at=None):
    """Keeps the rate limits of one status line call (Claude Code's JSON). Several sessions write here,
    and an idle one repeats old numbers, so per window: a later reset replaces, the same reset keeps the
    higher use (within a window use only grows), an earlier reset is ignored. A window's "at" is when
    its number was last true (SF-116): the same number again renews it only from a session that has had
    a new API answer since its last call (a redraw of an idle one does not). True when it wrote."""
    path, at = path or LIMITS_FILE, at or now_ms()
    got = payload.get("rate_limits") if isinstance(payload, dict) else None
    if not isinstance(got, dict):
        return False
    kept = _json_file(path)
    kept = kept if isinstance(kept, dict) else {}
    out, changed = dict(kept), False
    # each session's API time so far, the latest SESSIONS: it grows with each answer, not with a redraw
    seen = dict(kept["sessions"]) if isinstance(kept.get("sessions"), dict) else {}
    sid, cost = payload.get("session_id"), payload.get("cost")
    spent = cost.get("total_api_duration_ms") if isinstance(cost, dict) else None
    known = isinstance(sid, str) and _number(spent)
    answered = known and sid in seen and spent != seen[sid]  # unseen: it may have been idle for hours
    if known and spent != seen.get(sid):
        seen.pop(sid, None)
        seen[sid] = spent
        out["sessions"] = dict(list(seen.items())[-SESSIONS:])
        changed = True
    for key, _name in CLAUDE_WINDOWS:
        w = got.get(key)
        if not isinstance(w, dict) or not _number(w.get("used_percentage")) or not _number(w.get("resets_at")):
            continue
        new = {"used": float(w["used_percentage"]), "resets_at": int(w["resets_at"] * 1000), "at": at}
        if new["resets_at"] <= at:
            continue
        old = kept.get(key)
        if isinstance(old, dict) and _number(old.get("resets_at")) and _number(old.get("used")):
            # the same window: its reset time may wobble by seconds between answers
            same = abs(old["resets_at"] - new["resets_at"]) < 120000
            if not same and new["resets_at"] < old["resets_at"]:
                continue
            if same and (new["used"] < old["used"] or (new["used"] == old["used"] and not answered)):
                continue
        out[key] = new
        changed = True
    if not changed:
        return False
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        # not tempfile: it brings shutil and random into every status line that keeps a new number (SF-134)
        tmp = os.path.join(os.path.dirname(path), f".limits-{os.getpid()}")
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
            json.dump(out, f)
        os.replace(tmp, path)
    except OSError:
        return False
    return True


def claude(path=None, now=None):
    """Each window with its own "at"; the read's is the oldest of the windows not refilled yet, so a fresh
    5-hour number never covers an old weekly one (SF-116)."""
    now = now or now_ms()
    kept = _json_file(path or LIMITS_FILE)
    windows = []
    for key, name in CLAUDE_WINDOWS:
        w = (kept or {}).get(key) if isinstance(kept, dict) else None
        if isinstance(w, dict) and _number(w.get("used")) and _number(w.get("resets_at")):
            windows.append({"name": name, "used": w["used"], "resets_at": int(w["resets_at"]),
                            "at": int(w["at"]) if _number(w.get("at")) else 0})
    if windows:
        ages = [w["at"] for w in windows if w["resets_at"] > now] or [w["at"] for w in windows]
        return {"state": "ok", "windows": windows, "at": min(ages)}
    if not which("claude"):
        return None
    return {"state": "unknown", "why": NO_CLAUDE_YET}


def _window_name(minutes):
    if minutes == 300:
        return "5-hour"
    if minutes == 10080:
        return "Weekly"
    if not _number(minutes) or minutes <= 0:
        return "Limit"
    if minutes % 1440 == 0:
        return "%d-day" % (minutes // 1440)
    if minutes % 60 == 0:
        return "%d-hour" % (minutes // 60)
    return "%d-minute" % minutes


def parse_codex(rate_limits, at):
    """The rate_limits of one token_count line of a Codex session log, written at `at` (ms)."""
    r = rate_limits if isinstance(rate_limits, dict) else {}
    windows = []
    for w in (r.get("primary"), r.get("secondary")):
        if not isinstance(w, dict) or not _number(w.get("used_percent")):
            continue
        x = {"name": _window_name(w.get("window_minutes")), "used": w["used_percent"]}
        if _number(w.get("resets_at")):
            x["resets_at"] = int(w["resets_at"] * 1000)
        elif _number(w.get("resets_in_seconds")):
            x["resets_at"] = int(at + w["resets_in_seconds"] * 1000)
        windows.append(x)
    if not windows:
        return None
    out = {"state": "ok", "windows": windows, "at": at}
    if isinstance(r.get("plan_type"), str) and r["plan_type"] != "unknown":
        out["plan"] = r["plan_type"][:30]
    return out


CODEX_TAIL = 512 * 1024   # bytes read off the end of a session log
CODEX_LOGS = 8            # the newest logs looked into
CODEX_DAYS = 60           # day folders looked through: a session stays in the folder of the day it began


def _codex_logs(home):
    """The most lately written session logs, newest first, from the last CODEX_DAYS days' folders that hold any
    (SF-116: a session begun days ago and still working is in that day's folder)."""
    found = []
    days = 0
    root = os.path.join(home, "sessions")

    def down(path):
        try:
            return sorted(os.listdir(path), reverse=True)
        except OSError:
            return []
    for y in down(root):
        for mo in down(os.path.join(root, y)):
            for d in down(os.path.join(root, y, mo)):
                folder = os.path.join(root, y, mo, d)
                logs = [os.path.join(folder, n) for n in down(folder) if n.endswith(".jsonl")]
                for p in logs:
                    try:
                        found.append((os.stat(p).st_mtime, p))
                    except OSError:
                        pass
                days += bool(logs)
                if days >= CODEX_DAYS:
                    return [p for _t, p in sorted(found, reverse=True)[:CODEX_LOGS]]
    return [p for _t, p in sorted(found, reverse=True)[:CODEX_LOGS]]


def _codex_read(path):
    """The last rate limits in one session log, or None."""
    import calendar
    try:
        with open(path, "rb") as f:
            size = f.seek(0, 2)
            f.seek(max(0, size - CODEX_TAIL))
            lines = f.read().split(b"\n")
        mtime = int(os.stat(path).st_mtime * 1000)
    except OSError:
        return None
    for line in reversed(lines):
        if b'"used_percent"' not in line:
            continue
        try:
            d = json.loads(line)
            p = d["payload"]
            if p.get("type") != "token_count":
                continue
            r = p.get("rate_limits") or (p.get("info") or {}).get("rate_limits")
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
        try:
            at = calendar.timegm(time.strptime(str(d.get("timestamp"))[:19], "%Y-%m-%dT%H:%M:%S")) * 1000
        except ValueError:
            at = mtime
        got = parse_codex(r, at)
        if got:
            return got
    return None


def codex(home=None):
    home = home or os.environ.get("CODEX_HOME") or os.path.join(HOME, ".codex")
    best = None
    for path in _codex_logs(home):
        got = _codex_read(path)
        if got and (best is None or got["at"] > best["at"]):
            best = got
    if best:
        return best
    if not which("codex"):
        return None
    return {"state": "unknown", "why": NO_CODEX_YET}


def limits():
    """{claude?, codex?}: each CLI here."""
    out = {}
    for key, read in (("claude", claude), ("codex", codex)):
        try:
            got = read()
        except Exception:
            got = {"state": "unknown", "why": "Couldn't read its numbers"}
        if got is not None:
            out[key] = {"at": now_ms(), **got}
    return out


def pause_until(read, at=None):
    """When the CLI's 5-hour window resets (ms), if that window is PAUSE_AT percent used or more now; else None."""
    at = at or now_ms()
    for w in (read or {}).get("windows") or []:
        if w.get("name") == "5-hour" and w["used"] >= PAUSE_AT and (w.get("resets_at") or 0) > at:
            return w["resets_at"], w["used"]
    return None


def main(argv):
    out = {"health": sample()}
    if "--limits" in argv:
        out["limits"] = limits()
    sys.stdout.write(json.dumps(out) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
