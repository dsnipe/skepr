"""SF-110: `herdr-task stats --insights DAYS`: what the Insights tab draws, as JSON. Sums and counts per project for
the last DAYS local days and the DAYS before them, the changes worth a look, and (SF-111) the period's tasks for the
drill-downs. Every percentile is stats' own (percentile, spread). The only text of a task in the answer is its title,
in `tasks`: never a prompt or a message."""

import datetime

from . import stats

PERIODS = (7, 30, 90)
WAIT = 15               # seconds another machine has: the window stops a command at 30
MIN_TASKS = 10          # a change needs this many on both sides
MIN_SHIFT = 0.10        # rounds and times: a change of this much of the earlier value
MIN_TIME = 120000       # times: and of at least this, in ms
MIN_SHARE = 0.05        # shares: percentage points
RUN_KINDS = ("light", "full")   # merge-run's
MODELS = 6              # the models with the most ended tasks that can be compared
NIGHT_UNDER = 600000    # a daytime wait under 10 minutes: the first bar of Waits


def periods(days, at):
    """(before_since, since): local calendar days, today the last one; the period before is as long and ends where
    this one starts."""
    first = stats.local(at).date() - datetime.timedelta(days=days - 1)
    return stats.midnight(first - datetime.timedelta(days=days)), stats.midnight(first)


USED = ("input", "output", "cache_write", "cache_read")


def spent(r):
    """The task's token sums, or None where they are not recorded. One that never started spent nothing; one that
    ran and counted nothing had no session log found (tokens.count)."""
    if r["tokens"] and any(r["tokens"][k] for k in USED):
        return r["tokens"]
    return None if r["started"] else dict.fromkeys(USED, 0)


def day_buckets(waited, p90):
    """The daytime waits under 10 minutes, from there to the p90 (rounded up to a minute), and above it. A p90 of
    10 minutes or less leaves two: under 10 and not."""
    waits = [ms for at, ms in stats.waits_of(waited) if stats.part_of_day(at) == "day"]
    if p90 is None:
        return None
    edge = -(-p90 // 60000) * 60000
    under = sum(1 for ms in waits if ms < NIGHT_UNDER)
    if edge <= NIGHT_UNDER:
        return {"edge": NIGHT_UNDER, "counts": [under, len(waits) - under]}
    over = sum(1 for ms in waits if ms > edge)
    return {"edge": edge, "counts": [under, len(waits) - under - over, over]}


def between(rows, a, b):
    return [x for x in (stats.between(r, a, b) for r in rows) if x is not None]


def median(values):
    return stats.percentile(values, 0.5) if values else None


def tasks_of(rows, since, until, here):
    """The period's ended tasks, newest first, and the ones that said ready at night: what the drill-downs list and
    what Show in Tasks picks. machine: None for this one (the Tasks panel's way), else the link's name."""
    def ref(r):
        return {"ref": r["ref"], "folder": r.get("folder"), "machine": None if r["machine"] == here else r["machine"]}
    ended = sorted(stats.done_in(rows, since, until), key=lambda r: (-r["done_at"], r["ref"]))
    night = [r for r in stats.ready_in(rows, since, until)
             if r["accepted_at"] and r["accepted_at"] >= stats.last_ready(r) and stats.part_of_day(stats.last_ready(r)) == "night"]
    return ([{**ref(r), "project": r["project"], "title": r["title"], "model": r.get("model_id") or r.get("model"),
              "exact": r.get("model_id"), "accepted": bool(r["accepted_at"]),
              "done": stats.local(r["done_at"]).date().isoformat(),
              "rounds": r["rounds"], "missed": r["state"] == "never ready"} for r in ended],
            [{**ref(r), "project": r["project"]} for r in night])


def figures(rows, since, until):
    """One group's numbers in [since, until)."""
    done = stats.done_in(rows, since, until)
    waited = stats.ready_in(rows, since, until)
    m = stats.measure(done, waited, None)
    used = [u for u in map(spent, done) if u]
    sums = {k: sum(u[k] for u in used) for k in USED}
    day = m["waits_by_time"]["day"]
    rounds = [0] * 5  # 0, 1, 2, 3, 4 and more
    for r in done:
        rounds[min(r["rounds"], 4)] += 1
    return {"ended": len(done), "accepted": sum(1 for r in done if r["accepted_at"]), "never_ready": m["never_ready"],
            "lead": m["time"]["lead"]["median"], "lead_n": m["time"]["lead"]["n"],
            "work": m["time"]["work"]["median"], "work_n": m["time"]["work"]["n"],
            "day_p90": day["p90"], "day_n": day["n"], "night_n": m["waits_by_time"]["night"]["n"],
            "rounds": sum(r["rounds"] for r in done), "bins": rounds,
            "waits": {name: {"n": s["n"], "median": s["median"]} for name, s in m["waits_by_time"].items()},
            "day_buckets": day_buckets(waited, day["p90"]),
            "usage_n": len(used), "fresh": sums["input"] + sums["output"] + sums["cache_write"], **sums}


def shifted(before, after, least_time=0):
    """Whether after differs from before enough to be said (times: by 2 minutes too)."""
    return bool(before) and abs(after - before) >= MIN_SHIFT * before and abs(after - before) >= least_time


def changes(name, slug, now, before, runs_now, runs_before):
    """This project's changes worth a look. worse: the number got worse."""
    out = []

    def say(kind, a, b, n_a, n_b, worse, size, **more):
        out.append({"kind": kind, "project": name, "slug": slug, "before": a, "after": b, "n_before": n_a,
                    "n_after": n_b, "worse": worse, "size": round(size, 4), **more})

    n0, n1 = before["ended"], now["ended"]
    if n0 >= MIN_TASKS and n1 >= MIN_TASKS:
        a, b = before["rounds"] / n0, now["rounds"] / n1
        if shifted(a, b):
            say("rounds", round(a, 2), round(b, 2), n0, n1, b > a, abs(b - a) / a)
        a, b = before["never_ready"] / n0, now["never_ready"] / n1
        if abs(b - a) >= MIN_SHARE:
            say("never_ready", round(a, 4), round(b, 4), n0, n1, b > a, abs(b - a))
    if before["day_n"] >= MIN_TASKS and now["day_n"] >= MIN_TASKS:
        a, b = before["day_p90"], now["day_p90"]
        if shifted(a, b, MIN_TIME):
            say("day_wait", a, b, before["day_n"], now["day_n"], b > a, abs(b - a) / a)
    # the same kind of run only: the usual one now, as Pipeline shows it
    kind = kind_of(runs_now)
    if kind:
        a, b = times_of(runs_before, kind), times_of(runs_now, kind)
        if len(a) >= MIN_TASKS and len(b) >= MIN_TASKS:
            x, y = stats.percentile(a, 0.5), stats.percentile(b, 0.5)
            if shifted(x, y, MIN_TIME):
                say("checks", x, y, len(a), len(b), y > x, abs(y - x) / x, run_kind=kind)
    return out


def group(done):
    """One model's ended tasks: medians over those that have the figure, shares with the count behind them."""
    used = [u for u in map(spent, done) if u]
    waited = [ms for _, ms in stats.waits_of(done)]
    projects = {}
    for r in done:
        p = projects.setdefault(r["project"], {"name": r["project"], "slug": r.get("slug"), "ended": 0, "ready": 0})
        p["ended"] += 1
        p["ready"] += r["state"] != "never ready"
    return {"ended": len(done), "ready": sum(1 for r in done if r["state"] != "never ready"),
            "sent_back": sum(1 for r in done if r["sent_back"]), "rounds": sum(r["rounds"] for r in done),
            "usage_n": len(used), "fresh": median([u["input"] + u["output"] + u["cache_write"] for u in used]),
            "lead": median(between(done, "created", "done_at")), "work": median(between(done, "started", "first_ready_at")),
            "wait": median(waited), "projects": sorted(projects.values(), key=lambda p: (-p["ended"], p["name"]))}


def compared(done):
    """The models to compare among these ended tasks, by the exact id that wrote most of the main agent's output,
    and every pair of them: on the projects both worked in, and on all of them. A task whose model wasn't recorded
    is counted as unknown, never put with a neighbour's."""
    of = {}
    for r in done:
        of.setdefault(r.get("model_id"), []).append(r)
    unknown = len(of.pop(None, []))
    ids = sorted(of, key=lambda m: (-len(of[m]), m))[:MODELS]
    pairs = []
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            shared = {r["project"] for r in of[a]} & {r["project"] for r in of[b]}
            left = [p for p in sorted({r["project"] for r in of[a] + of[b]}) if p not in shared]
            pairs.append({"a": a, "b": b, "shared_projects": sorted(shared),
                          "excluded": [{"name": p, "a": sum(1 for r in of[a] if r["project"] == p),
                                        "b": sum(1 for r in of[b] if r["project"] == p)} for p in left],
                          "shared": [group([r for r in of[m] if r["project"] in shared]) for m in (a, b)] if shared else None,
                          "all": [group(of[a]), group(of[b])]})
    return {"ids": [{"id": m, "ended": len(of[m])} for m in ids], "unknown": unknown, "pairs": pairs}


def buckets(first, last, days):
    """[(from, to)] dates covering first..last: a day each for 7 days, else 7-day runs ending at last (the first
    one may be short)."""
    size = 1 if days <= 7 else 7
    out = []
    end = last
    while end >= first:
        start = end - datetime.timedelta(days=size - 1)
        out.append((max(start, first), end, start < first))
        end = start - datetime.timedelta(days=1)
    return out[::-1]


def kind_of(runs):
    """The kind of merge check most of these runs are, None with no run."""
    merges = [r for r in runs if r["on"] == "merge" and r.get("kind") in RUN_KINDS]
    return max(RUN_KINDS, key=lambda k: sum(1 for r in merges if r["kind"] == k)) if merges else None


def times_of(runs, kind):
    return [r["end"] - r["start"] for r in runs if r["on"] == "merge" and r.get("kind") == kind]


def pipeline(done, runs_now, runs_before, days, since, at):
    """The run times behind Pipeline, None where no merge check ran in the period: the usual kind's median by day or
    week, the period before's, and each stage's own median (a run is not a task)."""
    kind = kind_of(runs_now)
    if not kind:
        return None
    cut = buckets(stats.local(since).date(), stats.local(at).date(), days)
    series = []
    for start, end, partial in cut:
        values = times_of([r for r in runs_now if start <= stats.local(r["end"]).date() <= end], kind)
        series.append({"from": start.isoformat(), "to": end.isoformat(), "partial": partial, "n": len(values),
                       "median": median(values)})
    slots = between(done, "queued_at", "started")
    stages = [{"id": "slot", "n": len(slots), "median": median(slots)}]
    for k in RUN_KINDS:
        values = times_of(runs_now, k)
        stages.append({"id": k, "n": len(values), "median": median(values)})
    values = [r["end"] - r["start"] for r in runs_now if r["on"] == "base"]
    stages.append({"id": "base", "n": len(values), "median": median(values)})
    now, before = times_of(runs_now, kind), times_of(runs_before, kind)
    a, b = median(before), median(now)
    moved = len(before) >= MIN_TASKS and len(now) >= MIN_TASKS and shifted(a, b, MIN_TIME)
    return {"kind": kind, "n": len(now), "median": b, "before": a, "n_before": len(before),
            "moved": ("worse" if b > a else "better") if moved else None, "buckets": series,
            "stages": [s for s in stages if s["n"]]}


def side(rows, runs, since, until):
    """One half of Before & after."""
    done = stats.done_in(rows, since, until)
    ran = [r for r in runs if since <= r["end"] < until]
    n = len(done)
    used = [u for u in map(spent, done) if u]
    out = {"ended": {"n": n, "value": n}}

    def put(name, value, count):
        out[name] = {"value": value, "n": count}
    slots, lead = between(done, "queued_at", "started"), between(done, "created", "done_at")
    put("slot", median(slots), len(slots))
    for kind in RUN_KINDS:
        values = times_of(ran, kind)
        put(kind, median(values), len(values))
    put("ready", sum(1 for r in done if r["state"] != "never ready") / n if n else None, n)
    put("lead", median(lead), len(lead))
    put("rounds", sum(r["rounds"] for r in done) / n if n else None, n)
    put("fresh", sum(u["input"] + u["output"] + u["cache_write"] for u in used) / n if n and len(used) == n else None, n)
    out["unused"] = n - len(used)
    return out


# what Before & after shows, in order: (id, how it is judged). Volume and spend are never better or worse.
CHANGED = (("ended", None), ("slot", "time"), ("light", "time"), ("full", "time"), ("ready", "share"),
           ("lead", "time"), ("rounds", "rounds"), ("fresh", None))


def judged(how, a, b):
    """"better", "worse" or None, for a before-to-after step big enough to colour."""
    if how == "share":
        moved = abs(b - a) >= MIN_SHARE
    else:
        moved = how is not None and shifted(a, b, MIN_TIME if how == "time" else 0)
    if not moved or b == a:
        return None
    return "better" if (b > a) == (how == "share") else "worse"


def change(got, days, at, date, of=None):
    """Two equal runs of whole days inside the period, before `date` and from it on (the day itself is after). len 0:
    one side has no day. of: one project's name. It says what differs, never what caused it."""
    since = periods(days, at)[1]
    first, last, split = stats.local(since).date(), stats.local(at).date(), datetime.date.fromisoformat(date)
    length = max(0, min((split - first).days, (last - split).days + 1))
    out = {"date": date, "of": of, "days": days, "len": length, "complete": got["complete"], "rows": []}
    if not length:
        return out
    rows = [r for r in got["rows"] if not of or r["project"] == of]
    runs = [r for r in got["runs"] if not of or r["project"] == of]
    start, end = split - datetime.timedelta(days=length), split + datetime.timedelta(days=length)
    halves = []
    for key, a, b in (("before", start, split), ("after", split, end)):
        out[key] = {"from": a.isoformat(), "to": (b - datetime.timedelta(days=1)).isoformat()}
        halves.append(side(rows, runs, stats.midnight(a), min(stats.midnight(b), at + 1)))
    before, after = halves
    out["partial"] = end > last  # the after days end today, which is not over
    out["unused"] = before["unused"] + after["unused"]
    for name, how in CHANGED:
        a, b = before[name], after[name]
        if name in RUN_KINDS and not a["n"] and not b["n"]:
            continue
        enough = a["n"] >= MIN_TASKS and b["n"] >= MIN_TASKS and a["value"] is not None and b["value"] is not None
        out["rows"].append({"id": name, "before": a["value"], "after": b["value"], "n_before": a["n"], "n_after": b["n"],
                            "tone": judged(how, a["value"], b["value"]) if enough else None})
    return out


def build(got, order, days, at):
    """The answer from stats.gather's rows and runs. order: {title: slug} of projects.json, in its order."""
    before_since, since = periods(days, at)
    until = at + 1
    rows, runs = got["rows"], got["runs"]
    names = [r["project"] for r in rows]
    names = list(order) + sorted({n for n in names if n not in order},
                                        key=lambda n: (-sum(1 for r in stats.done_in(rows, since, until)
                                                            if r["project"] == n), n))
    projects, findings, lines, pairs = [], [], {}, {}
    done = stats.done_in(rows, since, until)
    within = [r for r in runs if since <= r["end"] < until]
    earlier = [r for r in runs if before_since <= r["end"] < since]
    for key, mine, ran, was in [("", done, within, earlier)] + [
            (n, [r for r in done if r["project"] == n], [r for r in within if r["project"] == n],
             [r for r in earlier if r["project"] == n]) for n in names]:
        line = pipeline(mine, ran, was, days, since, at)
        if line:
            lines[key] = line
        found = compared(mine)
        if found["pairs"]:
            pairs[key] = found
    pairs.setdefault("", compared(done))
    for name in names:
        mine = [r for r in rows if r["project"] == name]
        slug = order.get(name) or next((r["slug"] for r in mine if r.get("slug")), None)
        now, before = figures(mine, since, until), figures(mine, before_since, since)
        if name not in order and not now["ended"] and not before["ended"]:
            continue
        projects.append({"name": name, "slug": slug, "now": now, "before": before})
        ran = [r for r in runs if r["project"] == name]
        findings += changes(name, slug, now, before, [r for r in ran if since <= r["end"] < until],
                            [r for r in ran if before_since <= r["end"] < since])
    # worse first, then the larger change
    findings.sort(key=lambda f: (not f["worse"], -f["size"], f["project"], f["kind"]))
    machines = [{k: m[k] for k in ("name", "here", "answered", "error") if k in m} for m in got["machines"]]
    here = next((m["name"] for m in got["machines"] if m.get("here")), None)
    checks = stats.spread([r["end"] - r["start"] for r in runs if r["on"] == "merge" and since <= r["end"] < until])
    tasks, night = tasks_of(rows, since, until, here)
    return {"tasks": tasks, "night": night, "checks": {"n": checks["n"], "median": checks["median"]},
            "days": days, "since": since, "until": at, "at": at,
            "from": stats.local(since).date().isoformat(), "to": stats.local(at).date().isoformat(),
            "tz": stats.zone()[0], "machines": machines, "complete": got["complete"], "note": got["note"],
            "total": {"now": figures(rows, since, until), "before": figures(rows, before_since, since)},
            "projects": projects, "findings": findings, "models": pairs, "pipeline": lines}


def insights(days, here_only=False, split=None, of=None):
    at = stats.now()
    got = stats.gather(periods(days, at)[0], here_only=here_only, wait=WAIT)
    if split:
        return change(got, days, at, split, of)
    order = {}
    for title, slug, *_ in stats.read_projects():
        order.setdefault(title, slug)
    return build(got, order, days, at)
