#!/usr/bin/env python3
"""The decision of the workflow's "check" job (.github/workflows/check.yml): pass only when every job it needs
succeeded. NEEDS is GitHub's toJSON(needs), EVENT its github.event_name. On a pull request the macos job doesn't run,
and there it must be exactly "skipped"; on a push, by hand and for an event not named here it must succeed like the rest.
Otherwise only "success" passes: a macOS job that got no runner is shown as
cancelled on the run's page, yet the list of bad results "check" used before (failure, cancelled, skipped) matched
nothing, and it passed. A list of bad results lets through what it doesn't name.

A job GitHub found no machine for never started: it is "abandoned" here (seen 2026-12-30), "cancelled" on the run's page.
"cancelled" here can be that too, or a job over its time limit or stopped by a person: NEEDS can't tell them apart. The
words only say what happened and what to do; the run stays red."""
import json
import os
import sys

NOT_ON_PULL_REQUESTS = "macos"  # the workflow's job with `if: github.event_name != 'pull_request'`
WHY = {
    "abandoned": ". GitHub gave it no machine: run it again",
    "cancelled": ". If a job of it shows no step, GitHub gave that one no machine: run it again. Else it ran out of time or was stopped",
}


def main():
    try:
        needs = json.loads(os.environ.get("NEEDS", ""))
    except ValueError:
        needs = None
    if not isinstance(needs, dict) or not needs:
        print("no job results in NEEDS")
        return 1
    skipped = NOT_ON_PULL_REQUESTS if os.environ.get("EVENT") == "pull_request" else None
    failed = 0
    for name in sorted(set(needs) | ({skipped} - {None})):
        job = needs.get(name)
        result = job.get("result") if isinstance(job, dict) else None
        want = "skipped" if name == skipped else "success"
        if result != want:
            print("%s: %s, not %s%s" % (name, json.dumps(result), want, WHY.get(str(result), "")))
            failed = 1
        elif name == skipped:
            print("%s: skipped, as it should be on a pull request" % name)
        else:
            print("%s: success" % name)
    return failed


if __name__ == "__main__":
    sys.exit(main())
