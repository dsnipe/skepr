#!/usr/bin/env python3
"""Spec <-> test plan traceability check (docs/projects/10-test-plan.md section 9).

Collects every [XXX-n] requirement id from docs/projects/09*.md, reads the "Req." column of
the tables in sections 5 and 7 of docs/projects/10-test-plan.md, and reports requirements
without a test case and references to ids that do not exist. The sidebar's ids (SB-*) are plain labels: the check
leaves them out on both sides.

  check_trace.py            check; exit 1 on any problem or if the table of section 10 is stale
  check_trace.py --write    rewrite the table of section 10 between the TRACE markers
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))      # the checkout
DOCS = os.path.join(ROOT, "docs", "projects")
ID_RE = re.compile(r"\[([A-Z]+(?:-[A-Z]+)*-\d+[a-z]?)\]")
# Ids that are not traced (docs/projects/10-test-plan.md section 9).
UNTRACED = ("SB-",)
TOKEN_RE = re.compile(r"^([A-Z]+(?:-[A-Z]+)*-)(\d+)([a-z]?)(?:\.\.(\d+)([a-z]?))?$")


def spec_ids():
    found = []
    for path in sorted(glob.glob(os.path.join(DOCS, "09*.md"))):
        with open(path, encoding="utf-8") as f:
            for m in ID_RE.finditer(f.read()):
                if m.group(1) not in found:
                    found.append(m.group(1))
    return found


def expand(token):
    m = TOKEN_RE.match(token)
    if not m:
        return []
    prefix, first, letter, last, _ = m.groups()
    if last is None:
        return [prefix + first + letter]
    return ["%s%d" % (prefix, n) for n in range(int(first), int(last) + 1)]


def sections(plan):
    """The text of sections 5 and 7 (the tables with test cases)."""
    parts = re.split(r"^## ", plan, flags=re.M)
    return [p for p in parts if p.startswith(("5. ", "7. "))]


def coverage(plan):
    cases = {}
    for part in sections(plan):
        for line in part.splitlines():
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if not line.startswith("| ") or len(cells) < 5 or not re.match(r"^(T|L)-", cells[0]):
                continue
            for token in re.split(r"[,\s]+", cells[-1]):
                for rid in expand(token.strip("`")):
                    cases.setdefault(rid, [])
                    if cells[0] not in cases[rid]:
                        cases[rid].append(cells[0])
    return cases


def table(ids, cases):
    rows = ["| Requirement | Test cases |", "|---|---|"]
    natural = lambda rid: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", rid)]
    rows += ["| %s | %s |" % (rid, ", ".join(cases[rid])) for rid in sorted(ids, key=natural) if rid in cases]
    return "\n".join(rows)


def main(argv):
    plan_path = os.path.join(DOCS, "10-test-plan.md")
    with open(plan_path, encoding="utf-8") as f:
        plan = f.read()
    ids = [i for i in spec_ids() if not i.startswith(UNTRACED)]
    cases = {rid: found for rid, found in coverage(plan).items() if not rid.startswith(UNTRACED)}
    missing = [i for i in ids if i not in cases]
    dangling = sorted(set(cases) - set(ids))
    block = re.compile(r"(<!-- TRACE:BEGIN -->\n)(.*?)(\n<!-- TRACE:END -->)", re.S)
    fresh = table(ids, cases)
    if "--write" in argv:
        with open(plan_path, "w", encoding="utf-8") as f:
            f.write(block.sub(lambda m: m.group(1) + fresh + m.group(3), plan))
        print("table rewritten")
        stale = False
    else:
        current = block.search(plan)
        stale = not current or current.group(2).strip() != fresh.strip()
    print("%d spec requirements, %d uncovered, %d references to non-existent ids%s"
          % (len(ids), len(missing), len(dangling), ", table of section 10 is stale (run --write)" if stale else ""))
    for rid in missing:
        print("  uncovered:", rid)
    for rid in dangling:
        print("  dangling:", rid)
    return 1 if (missing or dangling or stale) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
