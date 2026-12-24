"""SF-101: `herdr-task stats`: how this machine's tasks go (times, waits, review rounds, tokens), by project,
folder, model, agent or week, and the same as a weekly Insights artifact. It reads the task lists, projects.json and,
for the asks counts only, the usage log, and merge-run's check runs.

SF-109: the machines this one links to over herdr-core (never any other) are asked too, each for its own rows
(`stats --feed`, run there as herdr-task --on would), and merged here: rows, never medians. `machines` in the result
says who answered; with one missing, the totals are not complete. --here: this machine alone."""

import collections
import datetime
import functools
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

from . import tokens as counted
from .base import addon_off, beside_store, Fail, hc_json, HOME, now, STORE, title_line
from .machines import core_name
from .mergerun import RUNS
from .store import is_task_list, locate, read_list, read_whole, store_files

DAY = 86400000
TIMES = (("queue", "queue"), ("work", "work"), ("rework", "rework"), ("waits", "waits on you"), ("lead", "lead time"))
LEVELS = ("blocker", "major", "minor")
TOKENS = ("input", "cache_write", "cache_read", "output", "turns")
REVIEWED = ("report", "pass", "changes")  # commands.REVIEWED
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MARK = ".stats-artifact.json"  # beside the lists (not a task list, see is_task_list): the artifact's id
WEEKS = 8
PARTS = (("day", 8, 20), ("evening", 20, 23), ("night", 23, 8))  # [from, to) local hours, by when it said ready
HOURS = "day 08–20, evening 20–23, night 23–08"
RULE = ("Percentiles interpolate linearly between the ordered values at position (n-1)×q, counting from zero "
        "(9 in 10: q = 0.9, shown rounded up).")


# ---- the time zone ----------------------------------------------------------------------------

@functools.lru_cache(maxsize=None)
def _zone(env):
    """(name, tzinfo) for $TZ, else for /etc/localtime; (abbreviation, None: the system's local time) when neither
    names a zone."""
    name = env.lstrip(":") if env else os.path.realpath("/etc/localtime").partition("zoneinfo/")[2]
    try:
        import zoneinfo
        return name, zoneinfo.ZoneInfo(name)
    except (ImportError, ValueError, KeyError, OSError):
        return time.tzname[0], None


def zone():
    """This machine's zone: every date and hour in stats is in it."""
    return _zone(os.environ.get("TZ"))


def local(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, zone()[1])


def midnight(day):
    """The start of a date here, in ms."""
    return int(datetime.datetime.combine(day, datetime.time(), tzinfo=zone()[1]).timestamp() * 1000)


def part_of_day(ms):
    hour = local(ms).hour
    return next((name for name, a, b in PARTS if a <= hour < b), "night")
REMOTE_WAIT = 30  # seconds another machine has to answer
FEED = 1  # the shape of `stats --feed`'s answer


# ---- reading ----------------------------------------------------------------------------------

def projects_file():
    return os.environ.get("HP_PROJECTS") or os.path.join(HOME, ".config", "herdr-projects", "projects.json")


def read_projects():
    """[(title, slug, spaces, folders, ids)] from projects.json, as lib/project-load.js reads it: a project's spaces are
    its members and its lead's, its folders what the file recorded for those spaces, ids those spaces as written (with
    their machine, where they have one). [] without a usable file."""
    root = read_list(projects_file())
    if not isinstance(root, dict) or not isinstance(root.get("projects"), dict):
        return []
    folders = root.get("folders") if isinstance(root.get("folders"), dict) else {}
    out = []
    for slug, p in root["projects"].items():
        if not isinstance(p, dict):
            continue
        ids = [i for i in (p.get("members") or []) if isinstance(i, str)]
        lead = re.fullmatch(r"(?:(?:tab|space):)?([^#:]+)(?:#.*)?", str(p.get("lead") or ""))  # a bare id is a space
        if lead:
            ids.append(lead.group(1))
        places = {folders.get(i) or folders.get(i.split("/")[-1]) for i in ids}
        out.append((p.get("title") or slug, slug, {i.split("/")[-1] for i in ids}, {f for f in places if f}, set(ids)))
    return out


def project_of(projects, space, folder):
    space = str(space or "").split("/")[-1]
    for at, key in ((2, space), (3, folder)):
        for p in projects:
            if key and key in p[at]:
                return p
    return None


def pick(t, key, *flags):
    """The task's agent choice: its own field, else its first agent's command line."""
    if t.get(key):
        return t[key]
    argv = ((t.get("agents") or [{}])[0] or {}).get("argv") or []
    for i, a in enumerate(argv):
        if a in flags and i + 1 < len(argv):
            return argv[i + 1]
        if key == "effort" and str(a).startswith("model_reasoning_effort="):
            return a.split("=", 1)[1].strip("\"'")
    return None


def main_model(split):
    """The exact id of the model that wrote most of the main agent's output, or None."""
    wrote = collections.Counter()
    for r in split or []:
        if r.get("agent") == "main" and r.get("model"):
            wrote[r["model"]] += r.get("output") or 0
    return max(wrote, key=wrote.get) if wrote else None


def counted_of(usage):
    """A row's token sums, with their split per model (none on tasks counted before SF-106)."""
    split = usage.get("by")
    return {**{k: usage.get(k) or 0 for k in TOKENS}, **({"models": split} if split is not None else {})}


def row_of(data, t, project, machine, slug=None):
    reviews = [r for r in t.get("reviews") or [] if r.get("result") in REVIEWED]
    found = [r["found"] for r in reviews if isinstance(r.get("found"), dict)]
    readies = t.get("readies") or []
    # tasks before SF-36 have only the last ready; one done at once (its pull request already merged) only readies
    first_ready = t.get("first_ready_at") or t.get("ready_at") or (readies[0].get("at") if readies else None)
    state = t.get("state")
    if state == "done" and not first_ready:
        state = "never ready"
    back = t.get("back") or {}
    usage = t.get("usage") if isinstance(t.get("usage"), dict) else None
    split = usage.get("by") if usage else None  # tasks counted before SF-106 have none
    reviewed = t.get("reviewer_usage") if isinstance(t.get("reviewer_usage"), dict) else {}
    return {
        "ref": f"{data.get('prefix') or data.get('slug') or '?'}-{t.get('id')}", "folder": data["folder"],
        "project": project, "slug": slug, "space": t.get("space"), "machine": machine,
        "agent": t.get("agent") or ((t.get("agents") or [{}])[0] or {}).get("agent") or None,
        "model": pick(t, "model", "--model", "-m"), "model_id": main_model(split), "effort": pick(t, "effort", "--effort"),
        "created": t.get("created") or t.get("created_at"), "queued_at": t.get("queued_at") or t.get("queued_from"),
        "started": t.get("started"), "first_ready_at": first_ready, "ready_at": t.get("ready_at"),
        "readies": len(readies) or (1 if t.get("ready_at") else 0),
        # a ready said after Accept (its work merged already) is not one the person waited from
        "last_ready_at": next((x.get("at") for x in reversed(readies)
                               if not t.get("accepted_at") or (x.get("at") or 0) <= t["accepted_at"]), None),
        "accepted_at": t.get("accepted_at"), "done_at": t.get("done_at") if t.get("state") == "done" else None,
        "state": state, "rounds": len(reviews), "rounds_added": int(t.get("review_rounds_added") or 0),
        "sent_back": t.get("sent_back") or (1 if back and not back.get("auto") else 0),
        "reopened": 1 if t.get("reopened_at") else 0,
        "attention": t.get("attentions") or (1 if t.get("attention_at") else 0),
        "findings": {k: sum(f.get(k) or 0 for f in found) for k in LEVELS} if found else None,
        "found_rounds": [{"round": r.get("round"), **r["found"]} for r in reviews if isinstance(r.get("found"), dict)],
        "tokens": counted_of(usage) if usage else None,
        # SF-107: apart from the task's own, and only when every reviewer of it is in it (tokens.keep_reviewers)
        "reviewer_tokens": counted_of(reviewed) if reviewed.get("counted") else None,
        "reviewers_counted": bool(reviewed.get("counted")),
        "title": title_line(t.get("title")),
    }


def read_rows(folder=None, project=None):
    """A row per task on this machine, the archived ones too."""
    projects = read_projects()
    machine = socket.gethostname().split(".")[0]
    want = locate(folder)["folder"] if folder else None
    out = []
    for path in store_files():
        data = read_whole(path)
        if not is_task_list(data) or (want and data["folder"] != want):
            continue
        for t in data["tasks"]:
            p = project_of(projects, t.get("space"), data["folder"])
            name = p[0] if p else (data.get("name") or os.path.basename(data["folder"]) or data["folder"])
            if project and project.lower() not in ((p[0].lower(), p[1].lower()) if p else ()):
                continue
            out.append(row_of(data, t, name, machine, p[1] if p else None))
    return out


def read_runs(folder=None, project=None):
    """The merge-check runs on this machine (mergerun.record_run), oldest first; a line that isn't one is skipped."""
    projects = read_projects()
    want = locate(folder)["folder"] if folder else None
    out = []
    try:
        with open(os.path.join(STORE, ".merge", RUNS), errors="replace") as f:
            lines = f.readlines()
    except OSError:
        return []
    for line in lines:
        try:
            r = json.loads(line)
            if r["end"] < r["start"] or r["on"] not in ("merge", "base") or (want and r["folder"] != want):
                continue
            p = project_of(projects, r.get("space"), r["folder"])
            if project and project.lower() not in ((p[0].lower(), p[1].lower()) if p else ()):
                continue
            out.append({**r, "project": p[0] if p else (os.path.basename(r["folder"]) or r["folder"]),
                        "slug": p[1] if p else None})
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return out


# ---- numbers ----------------------------------------------------------------------------------

def percentile(values, q):
    """The one percentile rule (the CLI, the artifact and, through --json, any view): linear between the two ordered
    values around position (n-1)*q from zero (RULE), so the median of 1, 2, 3, 4 is 2.5."""
    v = sorted(values)
    at = (len(v) - 1) * q
    lo = int(at)
    hi = min(lo + 1, len(v) - 1)
    return int(round(v[lo] + (v[hi] - v[lo]) * (at - lo)))


def spread(values):
    if not values:
        return {"n": 0, "median": None, "p75": None, "p90": None}
    return {"n": len(values), "median": percentile(values, 0.5), "p75": percentile(values, 0.75), "p90": percentile(values, 0.9)}


def between(r, a, b):
    if r[a] and r[b] and r[b] >= r[a]:
        return r[b] - r[a]
    return None


def last_ready(r):
    """The last time it said ready: readies[] (SF-100), else ready_at (tasks from before)."""
    return r["last_ready_at"] or r["ready_at"]


def waits_of(rows):
    """[(last ready, ms from it to Accept)] for the rows that have both."""
    return [(last_ready(r), r["accepted_at"] - last_ready(r)) for r in rows
            if last_ready(r) and r["accepted_at"] and r["accepted_at"] >= last_ready(r)]


def check_times(runs, kept):
    """The merge checks: the runs before a merge (n of them, on `tasks` tasks), and apart from them the full checks
    run on the base after light merges. No runs: a note, never a number (`kept`: any run was ever recorded)."""
    before = [r for r in runs if r["on"] == "merge"]

    def times(of):
        return spread([r["end"] - r["start"] for r in of])

    out = {**times(before), "failed": sum(1 for r in before if not r.get("passed")),
           "tasks": len({t for r in before for t in r.get("tasks") or []}),
           **{k: times([r for r in before if r.get("kind") == k]) for k in ("light", "full")},
           "base": times([r for r in runs if r["on"] == "base"])}
    if not before:
        out["note"] = "no runs before a merge in this time" if kept else "no run times yet"
    return out


def by_model(used):
    """The splits of these tasks' tokens summed per agent kind, exact model id, speed, tier and region."""
    sums = {}
    for r in (r for u in used for r in u.get("models") or []):
        key = tuple(r.get(k) for k in counted.KEY)
        row = sums.setdefault(key, dict.fromkeys(counted.SPLIT + ("turns",), 0))
        for k in row:
            row[k] += r.get(k) or 0
    return [{**dict(zip(counted.KEY, key)), **sums[key]} for key in sorted(sums, key=lambda k: [x or "" for x in k])]


def measure(done, waited, weeks):
    """One group's numbers: `done` the tasks done in the window, `waited` those that said ready in it."""
    times = {"queue": [between(r, "queued_at", "started") for r in done],
             "work": [between(r, "started", "first_ready_at") for r in done],
             "rework": [between(r, "first_ready_at", "last_ready_at") for r in done],
             "waits": [ms for _, ms in waits_of(waited)],
             "lead": [between(r, "created", "done_at") for r in done]}
    rounds = collections.Counter(r["rounds"] for r in done)
    levels = {}
    for f in (f for r in done for f in r["found_rounds"]):
        row = levels.setdefault(str(f.get("round") or 0), {"rounds": 0, **dict.fromkeys(LEVELS, 0)})
        row["rounds"] += 1
        for k in LEVELS:
            row[k] += f.get(k) or 0
    def summed(key):
        used = [r[key] for r in done if r[key]]
        return {"n": len(used), **{k: sum(u[k] for u in used) for k in TOKENS},
                "split_n": sum(1 for u in used if "models" in u), "models": by_model(used)}

    by_part = {name: spread([ms for at, ms in waits_of(waited) if part_of_day(at) == name]) for name, _, _ in PARTS}
    return {"done": len(done), "per_week": round(len(done) / weeks, 1) if weeks else None,
            "time": {k: spread([x for x in v if x is not None]) for k, v in times.items()}, "waits_by_time": by_part,
            "rounds": {str(k): rounds[k] for k in sorted(rounds)},
            "rounds_added": sum(r["rounds_added"] for r in done), "sent_back": sum(r["sent_back"] for r in done),
            "reopened": sum(r["reopened"] for r in done), "attention": sum(r["attention"] for r in done),
            "never_ready": sum(1 for r in done if r["state"] == "never ready"),
            "findings": {k: levels[k] for k in sorted(levels)}, "tokens": summed("tokens"),
            "reviewer_tokens": summed("reviewer_tokens"), "reviewers_counted": all(r["reviewers_counted"] for r in done)}


def week_of(ms):
    d = local(ms).date()
    return (d - datetime.timedelta(days=d.weekday())).isoformat()


def family(model):
    """"claude-sonnet-5-5", "anthropic/claude-sonnet-5-5" and "sonnet" are one group; other names stay."""
    m = re.fullmatch(r"(?:anthropic/)?(?:claude-)?(opus|sonnet|haiku|fable)(?:-[0-9][0-9.-]*)?(?:\[1m\])?", model or "")
    return m.group(1) if m else model


def key_of(r, by, at):
    if by == "week":
        return week_of(at)
    if by == "model":
        return " · ".join(x for x in (family(r["model"]), r["effort"]) if x) or "—"
    if by == "agent":
        return r["agent"] or "—"
    return r["folder"] if by == "folder" else r["project"]


def done_in(rows, since, until):
    return [r for r in rows if r["done_at"] and since <= r["done_at"] < until]


def ready_in(rows, since, until):
    return [r for r in rows if last_ready(r) and since <= last_ready(r) < until]


def grouped(rows, by, since, until, runs=None, kept=None):
    """([{name, ...measure}], total). With `runs`, each has `checks` too, but by model or agent: a run has neither.
    kept: a run was ever recorded, where `runs` may not hold the older ones (another machine's)."""
    kept = bool(runs) if kept is None else kept
    weeks = (until - since) / (7 * DAY)
    done, waited = done_in(rows, since, until), ready_in(rows, since, until)
    keys = collections.OrderedDict()
    for kind, items, at in (("done", done, lambda r: r["done_at"]), ("waited", waited, last_ready)):
        for r in items:
            keys.setdefault(key_of(r, by, at(r)), {"done": [], "waited": []})[kind].append(r)
    total = measure(done, waited, weeks)
    ran = {}
    if runs is not None:
        within = [r for r in runs if since <= r["end"] < until]
        total["checks"] = check_times(within, kept)
        if by not in ("model", "agent"):
            for r in within:
                key = key_of(r, by, r["end"])
                keys.setdefault(key, {"done": [], "waited": []})
                ran.setdefault(key, []).append(r)
    groups = [{"name": k, **measure(v["done"], v["waited"], 1 if by == "week" else weeks),
               **({"checks": check_times(ran.get(k, []), kept)} if runs is not None and by not in ("model", "agent") else {})}
              for k, v in keys.items()]
    groups.sort(key=(lambda g: g["name"]) if by == "week" else (lambda g: (-g["done"], g["name"])))
    return groups, total


def since_of(text, at):
    m = re.fullmatch(r"(\d+)d", str(text))
    if m:
        return at - int(m.group(1)) * DAY
    try:
        return midnight(datetime.datetime.strptime(str(text), "%Y-%m-%d").date())
    except ValueError:
        raise Fail(f"--since takes 7d, 30d, 90d or a date (2026-12-01), not {text!r}.")


def ask_events(since, until):
    """[[at, type, ms]] of the usage log's `ask` events in the window: nothing else of a line is read. None with no
    log (Usage insights off, or deleted)."""
    folder = beside_store("service", "service")
    out, seen = [], False
    for name in ("usage.1.jsonl", "usage.jsonl"):
        try:
            f = open(os.path.join(folder, name), errors="replace")
        except OSError:
            continue
        seen = True
        with f:
            for line in f:
                if '"ask"' not in line:
                    continue
                try:
                    o = json.loads(line)
                    at, ms = o["at"], int(o.get("ms") or 0)
                    if o["kind"] == "ask" and since <= at < until:
                        out.append([at, str(o.get("type")), ms])
                except (ValueError, KeyError, TypeError, OverflowError):
                    continue
    return out if seen else None


def ask_tables(events):
    """The asks counted and their waits summed, by type, hour and weekday (zone()). {} for None."""
    if events is None:
        return {}
    by_type, by_hour, by_weekday = {}, {}, {}
    for at, kind, ms in events:
        try:
            when = local(at)
        except (ValueError, OSError, OverflowError, TypeError):
            continue
        for table, key in ((by_type, kind), (by_hour, str(when.hour)), (by_weekday, WEEKDAYS[when.weekday()])):
            row = table.setdefault(key, {"count": 0, "ms": 0})
            row["count"] += 1
            row["ms"] += ms
    return {"by_type": by_type, "by_hour": by_hour, "by_weekday": by_weekday}


def asks(since, until):
    return ask_tables(ask_events(since, until))


# ---- the machines -----------------------------------------------------------------------------

def feed(since):
    """This machine's own part, for another machine to merge: rows done or ready since, check runs, ask events.
    Titles, never a prompt or a message."""
    at = now()
    rows = [r for r in read_rows() if (r["done_at"] or 0) >= since or (r["ready_at"] or 0) >= since]
    runs = read_runs()
    return {"feed": FEED, "machine": socket.gethostname().split(".")[0], "core": core_name_or_none(), "rows": rows,
            "runs": [r for r in runs if r["end"] >= since], "checks_since": min((r["start"] for r in runs), default=None),
            "asks": ask_events(since, at + 1)}


def core_name_or_none():
    try:
        return core_name()
    except (Fail, OSError):
        return None


def ask_machine(name, since, wait=REMOTE_WAIT):
    """Another linked machine's feed(); raises Fail saying why there is none."""
    from .cli import remote_run
    r = remote_run(name, ["stats", "--feed", str(since), "--json"], timeout=wait)
    try:
        d = json.loads(r.stdout)
    except ValueError:
        d = None
    if isinstance(d, dict) and d.get("feed") == FEED:
        return d
    if "unrecognized arguments" in r.stderr or "invalid choice" in r.stderr:
        raise Fail("its herdr-task is older: update it")
    why = (d or {}).get("error") if isinstance(d, dict) else None
    raise Fail(why or ((r.stderr or r.stdout).strip().splitlines() or ["no answer"])[-1].replace("herdr-task: ", ""))


def ask_linked(since, wait=REMOTE_WAIT):
    """([(name, feed or Exception)], problem). Only the machines this one links to over herdr-core; one whose link is
    down is not contacted. problem: why the linked machines could not be listed, else None. Nothing is asked with
    the Other machines add-on off."""
    if addon_off("machines"):
        return [], None
    try:
        # not connected_machines(): a list that can't be read is no empty list here
        listed = hc_json("machine", "ls")
    except (Fail, OSError) as e:
        return [], str(e)
    if not isinstance(listed, dict):
        return [], "hc machine ls failed"
    links = [m for m in listed.get("machines") or [] if not m.get("temporary")]

    def one(m):
        if m.get("state") != "connected":
            return m["name"], Fail(f"its link is {m.get('state') or 'down'}")
        try:
            return m["name"], ask_machine(m["name"], since, wait)
        except Exception as e:  # one machine never stops the rest
            return m["name"], e
    if not links:
        return [], None
    with ThreadPoolExecutor(max_workers=min(8, len(links))) as pool:
        return list(pool.map(one, links)), None


def placed(projects, machine, core, r):
    """Another machine's row or run under this machine's projects.json: by its space there (ids written with that
    machine), else by its folder; neither: what that machine said."""
    space = str(r.get("space") or "").split("/")[-1]
    named = {f"{m}/{space}" for m in (machine, core) if m} if space else set()
    p = next((p for p in projects if named & p[4]), None) or \
        next((p for p in projects if r.get("folder") in p[3]), None)
    return {**r, "machine": machine, **({"project": p[0], "slug": p[1]} if p else {})}


def gather(since, folder=None, project=None, here_only=False, wait=REMOTE_WAIT):
    """{rows, runs, asks, checks_since, machines, complete, note} of this machine and, unless here_only or a
    --folder (a folder here), of every linked one that answers. A task or run on two machines counts once."""
    local = socket.gethostname().split(".")[0]
    rows, runs = read_rows(folder, project), read_runs(folder, project)
    events = ask_events(since, now() + 1)
    started = [r["start"] for r in runs]
    machines = [{"name": local, "here": True, "answered": True}]
    note, answers = None, []
    if not (here_only or folder):
        if addon_off("machines"):
            note = "Other machines is off (Settings): this machine only."
        answers, problem = ask_linked(since, wait)
        if problem:
            note = f"Couldn't list the linked machines ({problem}): this machine only."
            machines.append({"name": "linked machines", "here": False, "answered": False, "error": problem})
    projects = read_projects()

    def key(r):
        return (r["ref"], r["created"]) if r["created"] else (r["machine"], r["folder"], r["ref"])

    def wanted(r):
        return not project or project.lower() in {str(r.get("project")).lower(), str(r.get("slug")).lower()} \
            and r.get("slug") is not None

    seen = {key(r) for r in rows}
    ran = {(r["folder"], r["start"], r["end"]) for r in runs}
    asked = {tuple(e) for e in events or []}
    for name, d in answers:
        entry = {"name": name, "here": False, "answered": not isinstance(d, Exception)}
        machines.append(entry)
        if not entry["answered"]:
            entry["error"] = str(d) or "no answer"
            continue
        try:
            theirs = [placed(projects, name, d.get("core"), r) for r in d["rows"]]
            new = [r for r in theirs if wanted(r) and key(r) not in seen]
            their_runs = [placed(projects, name, d.get("core"), r) for r in d["runs"]]
            more = [r for r in their_runs if wanted(r) and (r["folder"], r["start"], r["end"]) not in ran]
            asking = None if d["asks"] is None else [e for e in d["asks"] if tuple(e) not in asked]
        except (KeyError, TypeError, AttributeError, ValueError):
            entry.update(answered=False, error="unreadable answer")
            continue
        rows += new
        runs += more
        seen |= {key(r) for r in new}
        ran |= {(r["folder"], r["start"], r["end"]) for r in more}
        if asking is not None:
            events = (events or []) + asking
            asked |= {tuple(e) for e in asking}
        if d.get("checks_since") is not None:
            started.append(d["checks_since"])
    runs.sort(key=lambda r: r["start"])
    return {"rows": rows, "runs": runs, "asks": ask_tables(events), "checks_since": min(started, default=None),
            "machines": machines, "complete": all(m["answered"] for m in machines), "note": note}


def covered(got, since, until):
    """got["machines"] with each answering one's tasks in the window (done or ready), and how many of the done
    ones have token counts."""
    out = []
    for m in got["machines"]:
        if m["answered"]:
            theirs = [r for r in got["rows"] if r["machine"] == m["name"]]
            done = done_in(theirs, since, until)
            m = {**m, "tasks": len({id(r) for r in done + ready_in(theirs, since, until)}),
                 "done": len(done), "tokens": sum(1 for r in done if r["tokens"])}
        out.append(m)
    return out


def coverage_line(machines):
    def one(m):
        name = "this machine" if m["here"] else m["name"]
        return f"{name} {m['tasks']} task{'s' if m['tasks'] != 1 else ''}" if m["answered"] \
            else f"{name} didn't answer ({m['error']})"
    out = "Machines: " + " · ".join(one(m) for m in machines) + "."
    missing = [m["name"] for m in machines if not m["answered"]]
    return out + (f" Incomplete: the numbers leave out {', '.join(missing)}." if missing else "")


# ---- words ------------------------------------------------------------------------------------

def dur(ms, up=False):
    """A time in words; `up` rounds it up (9 in 10 are within what is shown)."""
    if ms is None:
        return "—"
    for below, step, digits, unit in ((90, 1000, 0, "s"), (5400, 60000, 0, "m"), (36 * 3600, 360000, 1, "h"),
                                      (float("inf"), 8640000, 1, "d")):
        if ms < below * 1000:
            steps = -(-ms // step) if up else ms / step
            return f"{steps / 10 ** digits:.{digits}f} {unit}"


def count(n):
    if n >= 1000000:
        return f"{n / 1000000:.1f}M"
    return f"{n / 1000:.0f}k" if n >= 1000 else str(n)


def context(tokens):
    return tokens["input"] + tokens["cache_write"] + tokens["cache_read"]


def counts_line(g):
    rounds = " ".join(f"{k}:{n}" for k, n in g["rounds"].items()) or "—"
    return (f"review rounds {rounds} · added {g['rounds_added']} · sent back {g['sent_back']} · reopened {g['reopened']}"
            f" · needed attention {g['attention']} · never ready {g['never_ready']}")


def found_line(g):
    return " · ".join(f"round {k} (n={v['rounds']}): " + ", ".join(f"{v[x]} {x}" for x in LEVELS)
                      for k, v in g["findings"].items()) or "—"


def tokens_line(g):
    t = g["tokens"]
    if not t["n"]:
        return "—"
    return (f"{t['n']} task{'s' if t['n'] > 1 else ''}: output {count(t['output'])} ({count(t['output'] // t['n'])} a task), "
            f"context {count(context(t))} ({count(context(t) // t['n'])} a task)")


def reviewers_line(g):
    """Their tokens, apart from the task's own; tasks whose reviewers aren't all known are said, never summed."""
    t, missing = g["reviewer_tokens"], g["done"] - g["reviewer_tokens"]["n"]
    if not g["done"]:
        return "—"
    out = (f"output {count(t['output'])}, context {count(context(t))}, on {t['n']} task{'s' if t['n'] > 1 else ''}"
           if t["n"] else "—")
    return out + (f" (not counted for {missing} of {g['done']} done)" if missing else "")


def reviewers_note(total):
    missing = total["done"] - total["reviewer_tokens"]["n"]
    return (f"Reviewer tokens are not counted for {missing} of {total['done']} done tasks: no record of every "
            "reviewer's session.")


def checks_line(c):
    if not c["n"]:
        return c["note"]
    return (f"{c['n']} run{'s' if c['n'] > 1 else ''}, median {dur(c['median'])}, {c['failed']} failed, "
            f"on {c['tasks']} task{'s' if c['tasks'] != 1 else ''}")


def block(name, g):
    out = [f"{name}: {g['done']} done" + (f" ({g['per_week']}/week)" if g["per_week"] is not None else ""),
           f"  {'':<13}{'n':>5}{'median':>9}{'3 in 4':>9}{'9 in 10':>9}"]
    rows = []
    for key, label in TIMES:
        rows.append((label, g["time"][key]))
        if key == "waits":
            rows += [(f"  · {name}", g["waits_by_time"][name]) for name, _, _ in PARTS]
    for label, s in rows:
        out.append(f"  {label:<13}{s['n']:>5}{dur(s['median']):>9}{dur(s['p75']):>9}{dur(s['p90'], up=True):>9}")
    if "checks" in g:
        out.append(f"  merge checks: {checks_line(g['checks'])}")
    return "\n".join(out + [f"  {counts_line(g)}", f"  findings: {found_line(g)}", f"  tokens: {tokens_line(g)}",
                            f"  reviewer tokens: {reviewers_line(g)}"])


# ---- the artifact -----------------------------------------------------------------------------

def what_changed(rows, at):
    """A line per project: the last 7 days against the 4 weeks before."""
    out = []
    now_week = {g["name"]: g for g in grouped(rows, "project", at - 7 * DAY, at + 1)[0]}
    before = {g["name"]: g for g in grouped(rows, "project", at - 35 * DAY, at - 7 * DAY)[0]}
    for name in sorted(set(now_week) | set(before)):
        g, b = now_week.get(name), before.get(name)
        usual = round(b["done"] / 4, 1) if b else 0
        done = g["done"] if g else 0
        if not done and usual < 1:
            continue  # an old folder, quiet then and now
        bits = [f"{done} done (usually {usual:g} a week)"]
        for key, label in (("lead", "lead time"), ("waits", "waits on you")):
            a, z = g and g["time"][key]["median"], b and b["time"][key]["median"]
            if a is not None and z and abs(a - z) > 0.25 * z:
                bits.append(f"{label} {'slower' if a > z else 'faster'}: {dur(a)}, was {dur(z)}")
        rounds = [sum(int(k) * n for k, n in x["rounds"].items()) / x["done"] if x and x["done"] else None for x in (g, b)]
        if None not in rounds and abs(rounds[0] - rounds[1]) >= 0.5:
            bits.append(f"{'more' if rounds[0] > rounds[1] else 'fewer'} review rounds: {rounds[0]:.1f}, was {rounds[1]:.1f}")
        out.append(f"**{name}**: " + "; ".join(bits))
    return out


def parts_words(by_part):
    """The waits' 9 in 10 by when the task said ready; a part with none is left out."""
    said = [f"{name} ({a:02d}–{b:02d}) {dur(by_part[name]['p90'], up=True)} (n={by_part[name]['n']})"
            for name, a, b in PARTS if by_part[name]["n"]]
    return f" 9 in 10 by when it said ready, {zone()[0]}: {', '.join(said)}." if said else ""


def recipe(rows, since, at, coverage="This machine only."):
    days = max(1, round((at - since) / DAY))
    groups, total = grouped(rows, "project", since, at + 1)
    monday = local(at).date()
    monday -= datetime.timedelta(days=monday.weekday())
    starts = [monday - datetime.timedelta(weeks=n) for n in range(WEEKS - 1, -1, -1)]
    edges = [midnight(d) for d in starts] + [at + 1]
    labels = [d.strftime("%m-%d") for d in starts]
    weeks = [(done_in(rows, a, b), ready_in(rows, a, b)) for a, b in zip(edges, edges[1:])]
    while len(weeks) > 1 and not any(weeks[0]):  # before the first task: no zeros drawn as if measured
        del weeks[0], labels[0]
    names = [n for n, _ in collections.Counter(r["project"] for d, _ in weeks for r in d).most_common()]
    top, rest = names[:5], set(names[5:])
    series = [{"name": n, "values": [sum(1 for r in d if r["project"] == n) for d, _ in weeks]} for n in top]
    if rest:
        series.append({"name": "other", "values": [sum(1 for r in d if r["project"] in rest) for d, _ in weeks]})
    waits = [spread([ms for _, ms in waits_of(w)]) for _, w in weeks]
    rounds = collections.Counter(min(r["rounds"], 4) for d, _ in weeks for r in d)

    def chart(title, kind, labs, data):
        return [{"type": "heading", "level": 2, "text": title},
                {"type": "chart", "kind": kind, "labels": labs, "series": data}]

    out = [{"type": "text", "md": f"{coverage} Last {days} days: **{total['done']} done**, lead time "
                                  f"{dur(total['time']['lead']['median'])} (median), waits on you "
                                  f"{dur(total['time']['waits']['median'])} (median), "
                                  f"{dur(total['time']['waits']['p90'], up=True)} for 9 in 10."
                                  + parts_words(total["waits_by_time"])},
           {"type": "heading", "level": 2, "text": "What changed, last 7 days against the 4 weeks before"},
           {"type": "text", "md": "\n".join("- " + x for x in what_changed(rows, at)) or "Nothing done yet."}]
    out += chart("Done per week, by project", "bar", labels, series or [{"name": "done", "values": [0] * len(labels)}])
    measured = [(d, w) for d, w in zip(labels, waits) if w["n"]]  # a week nobody accepted in is no 0 h wait
    if measured:
        out += chart("Waits on you per week, hours", "line", [d for d, _ in measured],
                     [{"name": "median", "values": [round(w["median"] / 3600000, 1) for _, w in measured]},
                      {"name": "9 in 10", "values": [-(-w["p90"] // 360000) / 10 for _, w in measured]}])
    out += chart(f"Review rounds per task, last {WEEKS} weeks", "bar", ["0", "1", "2", "3", "4+"],
                 [{"name": "tasks", "values": [rounds[i] for i in range(5)]}])
    week = grouped(rows, "project", at - 7 * DAY, at + 1)[0]
    used = [g for g in week if g["tokens"]["n"]]
    if used:
        out += chart("Tokens this week, by project (thousands of output tokens)", "bar", [g["name"] for g in used],
                     [{"name": "output", "values": [round(g["tokens"]["output"] / 1000) for g in used]}])
    else:
        out += [{"type": "heading", "level": 2, "text": "Tokens this week"},
                {"type": "text", "md": "No token counts yet: they are kept from a task's next ready."}]
    if groups:
        out += [{"type": "heading", "level": 2, "text": f"Projects, last {days} days (median)"},
                {"type": "table", "columns": ["Project (done)"] + [{"label": x, "align": "right"} for x in ("Work", "Waits", "Lead")],
                 "rows": [[f"{g['name']} ({g['done']})"] + [dur(g["time"][k]["median"]).replace(" ", "") for k in ("work", "waits", "lead")]
                          for g in groups]}]
        md = [f"**{g['name']}**: {counts_line(g)}. Findings: {found_line(g)}. Tokens: {tokens_line(g)}. "
              f"Reviewer tokens: {reviewers_line(g)}."
              for g in groups]
        out += [{"type": "text", "md": "\n\n".join(md)}]
    slow = sorted((r for r in done_in(rows, since, at + 1) if between(r, "created", "done_at") is not None),
                  key=lambda r: -between(r, "created", "done_at"))[:5]
    if slow:
        out += [{"type": "heading", "level": 2, "text": "Slowest tasks"},
                {"type": "text", "md": "\n".join(f"- {r['ref']} {dur(between(r, 'created', 'done_at'))}: "
                                                 + re.sub(r"([\\`*_\[\]<>])", r"\\\1", r["title"]) for r in slow)}]
    out.append({"type": "text", "md": f"Times are in {zone()[0]}. {RULE}"})
    return {"recipe": 1, "blocks": out}


def publish(doc, artifact=None):
    """Publishes the recipe as one artifact, updated in place from then on: its id (--id, else the one kept)."""
    tool = shutil.which("herdr-artifact")
    if not tool:
        raise Fail("herdr-artifact isn't on PATH: it publishes the artifact.")
    mark = os.path.join(STORE, MARK)
    kept = artifact or (read_list(mark) or {}).get("id")
    with tempfile.TemporaryDirectory(prefix="herdr-stats-") as d:
        with open(os.path.join(d, "recipe.json"), "w") as f:
            json.dump(doc, f)

        def run(*argv):
            return subprocess.run([tool, *argv, "--json"], capture_output=True, text=True)

        r = run("update", kept, d, "--note", "new numbers") if kept else None
        # A kept one the person removed: a new one. One named with --id that fails is said.
        if r is None or (r.returncode and not artifact):
            r = run("publish", d, "--title", "Insights")
    if r.returncode:
        raise Fail(f"herdr-artifact failed: {(r.stderr or r.stdout).strip()}")
    out = json.loads(r.stdout)
    os.makedirs(STORE, exist_ok=True)
    with open(mark, "w") as f:
        json.dump({"id": out["id"]}, f)
    return out


def cmd_stats(args):
    if getattr(args, "feed", None) is not None:
        print(json.dumps(feed(args.feed)))
        return
    if getattr(args, "insights", None):
        from .insights import insights
        split = getattr(args, "split", None)
        if split:
            try:
                datetime.date.fromisoformat(split)
            except ValueError:
                raise Fail(f"--split takes a date (2026-12-01), not {split!r}.")
        print(json.dumps(insights(args.insights, here_only=getattr(args, "here", False), split=split,
                                  of=getattr(args, "of", None))))
        return
    if args.artifact and (args.folder or args.project):
        raise Fail("The Insights artifact covers all your work: leave out --folder and --project with --artifact.")
    at = now()
    since = since_of(args.since, at)
    here = getattr(args, "here", False)
    if args.artifact:
        got = gather(min(since, at - (WEEKS + 1) * 7 * DAY), here_only=here)  # the charts go further back
        machines = covered(got, since, at + 1)
        words = coverage_line(machines) + (f" {got['note']}" if got["note"] else "")
        out = publish(recipe(got["rows"], since, at, words), args.artifact_id)
        print(json.dumps(out) if args.json else f"Insights artifact: {out['id']} v{out.get('version')}. {words}")
        return
    got = gather(since, args.folder, args.project, here)
    rows, runs = got["rows"], got["runs"]
    machines = covered(got, since, at + 1)
    groups, total = grouped(rows, args.by, since, at + 1, runs, got["checks_since"] is not None)
    if args.json:
        out = {"machine": socket.gethostname().split(".")[0], "since": since, "until": at, "by": args.by,
               "tz": zone()[0], "percentiles": RULE,
               "machines": machines, "complete": got["complete"], "groups": groups, "total": total,
               "asks": got["asks"], "reviewers_counted": total["reviewers_counted"], "checks_since": got["checks_since"]}
        if not total["reviewers_counted"]:
            out["reviewers_note"] = reviewers_note(total)
        if got["note"]:
            out["note"] = got["note"]
        if args.rows:
            out["check_runs"] = [{k: v for k, v in r.items() if k != "slug"} for r in runs if since <= r["end"] <= at]
            seen = done_in(rows, since, at + 1) + ready_in(rows, since, at + 1)
            out["rows"] = [{k: v for k, v in r.items() if k not in ("found_rounds", "slug", "space")}
                           for r in {id(r): r for r in seen}.values()]
        print(json.dumps(out))
        return
    names = " + ".join("this machine" if m["here"] else m["name"] for m in machines if m["answered"])
    print(f"{names[0].upper()}{names[1:]}, since {local(since).date()}, by {args.by}. Times in {zone()[0]}; {HOURS} "
          "(by when the task said ready).")
    if len(machines) > 1:
        print(coverage_line(machines))
    if got["note"]:
        print(got["note"])
    everything = "All" if got["complete"] else "All (incomplete)"
    for g in groups:
        print("\n" + block(g["name"], g))
    if len(groups) != 1:
        print("\n" + block(everything, total))
    elif "checks" not in groups[0]:  # by model or agent: only the total has them
        print(f"  merge checks: {checks_line(total['checks'])}")
    if not total["done"] and not total["time"]["waits"]["n"] and not total["checks"]["n"]:
        print("No tasks done or ready in that time.")
    print("\n" + RULE)
