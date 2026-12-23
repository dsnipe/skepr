#!/usr/bin/env python3
"""The changelog's pending changes: one small file each in changes/, folded into CHANGELOG.md for a release
(stdlib only, Python 3.9+; format and rule: docs/develop.md, Changelog).

    python3 test/tools/changelog.py                    # check the files and show them as they will look
    python3 test/tools/changelog.py check              # only check
    python3 test/tools/changelog.py release 1.2.3      # fold into CHANGELOG.md under that version, and remove them

It never bumps a version, commits or tags. --root DIR works on a copy, --date YYYY-MM-DD sets the release's day.
"""
import argparse
import datetime
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# kind -> the heading it is listed under; also the order
KINDS = {"feature": "New", "faster": "Speed", "fix": "Fixes"}
SUMMARY = "first-release.md"
# upstream's history starts here in CHANGELOG.md; releases go above it
UPSTREAM = "# Shepherdr up to"
INTERNAL = re.compile(r"\b(?:SF|HP|SHEP|HERD)-\d+|[\w-]+\.(?:py|js|ts|tsx|json|sh|md)\b|\w/\w+/")


def entry(name, text):
    """(kind, words) of one change's file; ValueError says what is wrong with it."""
    lines = text.strip().splitlines()
    kind = lines[0].strip() if lines else ""
    if kind not in KINDS:
        raise ValueError("the first line is the kind: %s" % ", ".join(KINDS))
    body = [x.strip() for x in lines[1:] if x.strip()]
    if not body:
        raise ValueError("no words after the kind")
    if any(x.startswith(("#", "-", "*", "|", "`")) for x in body):
        raise ValueError("plain sentences only: no headings, lists, tables or code")
    words = " ".join(body)
    if not words.endswith((".", "!", "?")):
        raise ValueError("end with a full stop")
    if len(re.findall(r"[.!?](?= +[A-Z]|$)", words)) > 3:
        raise ValueError("at most three sentences")
    plain(words)
    return kind, words


def plain(words):
    found = INTERNAL.search(words)
    if found:
        raise ValueError("write for a user: no task ids, file names or paths (%r)" % found.group())


def summary(text):
    """(intro, [(heading, [bullet, …])]) of the first release's summary."""
    lines = text.strip().splitlines()
    if not lines or lines[0].strip() != "summary":
        raise ValueError("the first line is: summary")
    intro, areas = [], []
    for line in (x.rstrip() for x in lines[1:]):
        if not line:
            continue
        plain(line)
        if line.startswith("### "):
            areas.append((line[4:].strip(), []))
        elif not areas:
            intro.append(line)
        elif line.startswith("- "):
            areas[-1][1].append(line)
        else:
            raise ValueError("below a ### heading every line is a '- ' item: %r" % line)
    empty = [h for h, items in areas if not items]
    if not areas or empty:
        raise ValueError("every summary needs ### headings with items: %s" % ", ".join(empty))
    return " ".join(intro), areas


def order(name):
    return [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", name)]


def load(root):
    """(files, summary or None, [(kind, words)], problems) of root/changes."""
    folder = os.path.join(root, "changes")
    files, first, entries, problems = [], None, [], []
    for name in sorted(os.listdir(folder) if os.path.isdir(folder) else [], key=order):
        if name.startswith("."):
            continue
        path = os.path.join(folder, name)
        try:
            if not name.endswith(".md") or not os.path.isfile(path):
                raise ValueError("only .md files belong here")
            with open(path, encoding="utf-8") as f:
                text = f.read()
            if name == SUMMARY:
                first = summary(text)
            else:
                entries.append(entry(name, text))
            files.append(path)
        except (ValueError, OSError) as e:
            problems.append("changes/%s: %s" % (name, e))
    return files, first, entries, problems


def render(first, entries):
    """The pending changes as they will stand under a release's heading; "" when there are none."""
    intro, areas = first or ("", [])
    sections = {heading: list(items) for heading, items in areas}
    for kind, heading in KINDS.items():
        items = ["- " + words for k, words in entries if k == kind]
        if items:
            sections.setdefault(heading, []).extend(items)
    # the summary's areas first, then New, and Speed and Fixes last
    last = [KINDS["feature"], KINDS["faster"], KINDS["fix"]]
    sections = dict(sorted(sections.items(), key=lambda s: last.index(s[0]) + 1 if s[0] in last else 0))
    parts = [intro] if intro else []
    parts += ["### %s\n\n%s" % (heading, "\n".join(items)) for heading, items in sections.items()]
    return "\n\n".join(parts) + "\n" if parts else ""


def release(root, version, date):
    files, first, entries, problems = load(root)
    if problems:
        raise ValueError("\n".join(problems))
    body = render(first, entries)
    if not body:
        raise ValueError("nothing to release: changes/ is empty")
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("a version is like 1.2.3, not %r" % version)
    path = os.path.join(root, "CHANGELOG.md")
    with open(path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    # a release of this product above the upstream history (whose versions may be the same numbers)
    end = next((i for i, x in enumerate(lines) if x.startswith(UPSTREAM)), None)
    if end is None:
        raise ValueError("CHANGELOG.md has no '%s …' heading" % UPSTREAM)
    if any(re.match(r"## %s\b(?!\.)" % re.escape(version), x) for x in lines[:end]):
        raise ValueError("CHANGELOG.md already has %s" % version)
    at = next((i for i, x in enumerate(lines[:end]) if x.startswith("## ")), end)
    lines[at:at] = ["## %s (%s)" % (version, date), ""] + body.split("\n")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    for name in files:
        os.remove(name)
    return len(files)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", nargs="?", default="show", choices=("show", "check", "release"))
    p.add_argument("version", nargs="?")
    p.add_argument("--root", default=ROOT)
    p.add_argument("--date", default=datetime.date.today().isoformat())
    a = p.parse_args(argv)
    if (a.command == "release") != bool(a.version):
        p.error("release takes a version; show and check take none")
    try:
        if a.command == "release":
            print("Folded %d files into CHANGELOG.md under %s." % (release(a.root, a.version, a.date), a.version))
            return 0
        files, first, entries, problems = load(a.root)
        if problems:
            raise ValueError("\n".join(problems))
        if a.command == "show":
            print(render(first, entries) or "No pending changes.")
        else:
            print("%d files, all well formed." % len(files))
        return 0
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
