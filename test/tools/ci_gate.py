#!/usr/bin/env python3
"""The decision of the workflow's "check" job (.github/workflows/check.yml): pass only when every job it needs
succeeded. NEEDS is GitHub's toJSON(needs). Only "success" passes: a macOS job that got no runner is shown as
cancelled on the run's page, yet the list of bad results "check" used before (failure, cancelled, skipped) matched
nothing, and it passed. A list of bad results lets through what it doesn't name."""
import json
import os
import sys


def main():
    try:
        needs = json.loads(os.environ.get("NEEDS", ""))
    except ValueError:
        needs = None
    if not isinstance(needs, dict) or not needs:
        print("no job results in NEEDS")
        return 1
    failed = 0
    for name, job in sorted(needs.items()):
        result = job.get("result") if isinstance(job, dict) else None
        if result == "success":
            print("%s: success" % name)
        else:
            print("%s: %s, not success" % (name, json.dumps(result)))
            failed = 1
    return failed


if __name__ == "__main__":
    sys.exit(main())
