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


def tasks_of(rows, since, until, here):
    """The period's ended tasks, newest first, and the ones that said ready at night: what the drill-downs list and
    what Show in Tasks picks. machine: None for this one (the Tasks panel's way), else the link's name."""
    def ref(r):
        return {"ref": r["ref"], "folder": r.get("folder"), "machine": None if r["machine"] == here else r["machine"]}
    ended = sorted(stats.done_in(rows, since, until), key=lambda r: (-r["done_at"], r["ref"]))
    night = [r for r in stats.ready_in(rows, since, until)
             if r["accepted_at"] and r["accepted_at"] >= stats.last_ready(r) and stats.part_of_day(stats.last_ready(r)) == "night"]
    return ([{**ref(r), "project": r["project"], "title": r["title"], "model": r.get("model_id") or r.get("model"),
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
    # the same kind of run only: the one with the most runs now
    kinds = sorted(RUN_KINDS, key=lambda k: -sum(1 for r in runs_now if r.get("kind") == k))
    for kind in kinds[:1]:
        a, b = ([r["end"] - r["start"] for r in of if r["on"] == "merge" and r.get("kind") == kind]
                for of in (runs_before, runs_now))
        if len(a) >= MIN_TASKS and len(b) >= MIN_TASKS:
            x, y = stats.percentile(a, 0.5), stats.percentile(b, 0.5)
            if shifted(x, y, MIN_TIME):
                say("checks", x, y, len(a), len(b), y > x, abs(y - x) / x, run_kind=kind)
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
    projects, findings = [], []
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
            "projects": projects, "findings": findings}


def insights(days, here_only=False):
    at = stats.now()
    got = stats.gather(periods(days, at)[0], here_only=here_only, wait=WAIT)
    order = {}
    for title, slug, *_ in stats.read_projects():
        order.setdefault(title, slug)
    return build(got, order, days, at)
