#!/usr/bin/env python3
"""Cheap-win experiments for the hook hot path (HP-25). Stdlib only; not part of the unittest suite.

Builds variants of the repository in a temp directory (the transformations are in this file, so the experiment can be repeated),
then times them INTERLEAVED (one run of every variant per round), so a loaded machine hits every variant alike. Prints wall and
CPU time (user+sys) medians per variant and the difference to the base. Nothing in the repository is changed.

  python3 test/projects/tools/bench_wins.py --python /usr/bin/python3 --rounds 50 --base-ref <git ref before the kept change>

The ref must already have the fork's layout (mods/projects-sidebar, test/projects): a tree from before the move is not read.
Without --base-ref the working tree is the base; once the lazy imports are in it, the "lazy imports" rows read about 0.
"""
import argparse
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bench_hooks as bh  # noqa: E402

LAZY = {"doctor": "doctor", "news": "news", "newsloop": "newsloop", "nudge": "nudge", "status_view": "status as status_view",
        "members_view": "members as members_view", "herdrapp": "herdrapp", "shepherdr": "shepherdr", "sidebar": "sidebar",
        "projectcmd": "projectcmd"}
FORKS_OLD = 'HERE=$(cd "$(dirname "$0")" 2>/dev/null && pwd) || exit 0'
FORKS_NEW = "HERE=$" "{0%/*}"       # no subshell and no dirname process (the hook is always started by its full path)
PY_OLD = 'python3 "$HP" hook "$1"'


def copy_tree(repo, dest, ref=None):
    """The parts of the repository a hook needs. With ref, the tree of that git ref (git archive), so the base is the code BEFORE a change
    that is already in the working tree; without it, the working tree."""
    if ref:
        os.makedirs(dest)
        archive = subprocess.run(["git", "-C", repo, "archive", ref], capture_output=True, check=True).stdout
        subprocess.run(["tar", "-x", "-C", dest], input=archive, check=True)
        return
    for part in (os.path.join("mods", "projects-sidebar"), os.path.join("test", "projects")):
        shutil.copytree(os.path.join(repo, part), os.path.join(dest, part), ignore=shutil.ignore_patterns("__pycache__", "node_modules", "*.pyc"))


def lazy_imports(cli_path):
    """Move the imports of the modules only the other commands use into the functions that use them."""
    with open(cli_path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    needed = {}
    start = next(i for i, l in enumerate(lines) if l.startswith("from hp.actor"))
    for i in range(start, len(lines)):
        for name in LAZY:
            if re.search(r"(^|[^\w.])%s\." % name, lines[i]) and not lines[i].lstrip().startswith("#"):
                j = i
                while not lines[j].startswith("def "):
                    j -= 1
                needed.setdefault(j, set()).add(name)
    for j in sorted(needed, reverse=True):
        k = j
        while not lines[k].rstrip().endswith(":"):
            k += 1
        k += 1
        if lines[k].lstrip().startswith('"""'):
            if lines[k].count('"""') < 2:
                k += 1
                while '"""' not in lines[k]:
                    k += 1
            k += 1
        lines[k:k] = ["    from hp import %s" % ", ".join(LAZY[n] for n in sorted(needed[j]))]
    drop = set(["from hp import " + v for v in LAZY.values()] + ["from hp import herdrapp, shepherdr, sidebar",
                                                                  "from hp import herdrapp, projectcmd, shepherdr, sidebar"])
    head = [l for l in lines[:start] if l not in drop]
    with open(cli_path, "w", encoding="utf-8") as f:
        f.write("\n".join(head + lines[start:]))


def lazy_tempfile(fsutil_path):
    """atomic_write is the only user of tempfile (and of its random, shutil, bisect imports); a hook that writes nothing never loads them."""
    with open(fsutil_path, encoding="utf-8") as f:
        text = f.read()
    assert "import tempfile\n" in text
    text = text.replace("import tempfile\n", "", 1)
    marker = '"""Write text (str) or bytes. `mode` sets the permission bits of the result; without it the file is 0600."""\n'
    assert marker in text
    text = text.replace(marker, marker + "    import tempfile\n", 1)
    with open(fsutil_path, "w", encoding="utf-8") as f:
        f.write(text)


def edit_wrapper(path, subs):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    for old, new in subs:
        assert old in text, old
        text = text.replace(old, new)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def build(repo, root, base_ref=None):
    base = os.path.join(root, "base")
    copy_tree(repo, base, base_ref)
    with open(bh.mod(base, "lib", "hp", "cli.py"), encoding="utf-8") as f:
        if "    from hp import doctor" in f.read():
            sys.stderr.write("warning: the base already has the lazy imports; the 'lazy imports' rows will show about 0 (use --base-ref)\n")
    variants = {"base": base}

    def derive(name):
        dest = os.path.join(root, name)
        shutil.copytree(base, dest)
        variants[name] = dest
        return dest

    lazy_imports(bh.mod(derive("lazy imports"), "lib", "hp", "cli.py"))
    d = derive("lazy imports + lazy tempfile")
    lazy_imports(bh.mod(d, "lib", "hp", "cli.py"))
    lazy_tempfile(bh.mod(d, "lib", "hp", "fsutil.py"))
    for name, flags in [("python -S", "-S"), ("python -I -S", "-I -S"), ("python -E", "-E"), ("python -S -E", "-S -E"),
                        ("python -X frozen_modules=on", "-X frozen_modules=on")]:
        edit_wrapper(bh.mod(derive(name), "hooks", "hp-hook.sh"), [(PY_OLD, PY_OLD.replace("python3", "python3 " + flags))])
    edit_wrapper(bh.mod(derive("wrapper without forks"), "hooks", "hp-hook.sh"), [(FORKS_OLD, FORKS_NEW)])
    d = derive("lazy + lazy tempfile + -S + no forks")
    lazy_imports(bh.mod(d, "lib", "hp", "cli.py"))
    lazy_tempfile(bh.mod(d, "lib", "hp", "fsutil.py"))
    edit_wrapper(bh.mod(d, "hooks", "hp-hook.sh"), [(PY_OLD, PY_OLD.replace("python3", "python3 -S")), (FORKS_OLD, FORKS_NEW)])
    return variants


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--python", default=sys.executable)
    ap.add_argument("--repo", default=bh.REPO)
    ap.add_argument("--base-ref", default=None, help="git ref of the tree to use as the unchanged base (the commit before the kept change); default: the working tree")
    ap.add_argument("--rounds", type=int, default=50)
    ap.add_argument("--warmup", type=int, default=5)
    ap.add_argument("--json")
    ap.add_argument("--check", action="store_true", help="only build the variants and run each once (no timing)")
    args = ap.parse_args()
    root = tempfile.mkdtemp(prefix="hp-wins-")
    try:
        variants = build(args.repo, root, args.base_ref)
        ups = bh.hook_input(args.repo, "claude-UserPromptSubmit.input.json", prompt="what is going on?")
        harmless = bh.pretool_input(args.repo, "ls -la")
        cases = [("pre-tool-use, harmless command", "pre-tool-use", harmless, bh.MEMBER, {}),
                 ("user-prompt-submit, plain", "user-prompt-submit", ups, bh.MEMBER, {"HP_ROLE_REFRESH": "0"})]
        result = {"python": bh.python_version(args.python)}
        for title, event, stdin, term, extra in cases:
            boxes = {n: bh.Box(p, args.python) for n, p in variants.items()}
            wall = {n: [] for n in variants}
            cpu = {n: [] for n in variants}
            try:
                for i in range(1 if args.check else args.warmup + args.rounds):
                    for n, box in boxes.items():
                        w, done, c = box.run(box.wrapper(event), stdin, box.env(term, **extra))
                        if done.returncode != 0:
                            raise SystemExit("%s failed: %s" % (n, done.stderr[-300:]))
                        if i >= args.warmup or args.check:
                            wall[n].append(w)
                            cpu[n].append(c)
                    time.sleep(0.02)
            finally:
                for b in boxes.values():
                    b.close()
            base_w, base_c = statistics.median(wall["base"]), statistics.median(cpu["base"])
            rows = []
            for n in variants:
                w, c = statistics.median(wall[n]), statistics.median(cpu[n])
                rows.append([n, bh.fmt(min(wall[n])), bh.fmt(w), "%+.1f" % (w - base_w), bh.fmt(c), "%+.1f" % (c - base_c)])
            print("\n### %s, %s, %d interleaved rounds\n" % (title, result["python"], len(wall["base"])))
            print(bh.md_table(["variant", "wall min", "wall median", "wall vs base", "cpu median", "cpu vs base"], rows))
            result[title] = {n: {"wall": bh.stats(wall[n]), "cpu_median": statistics.median(cpu[n])} for n in variants}
        if args.json:
            with open(args.json, "w", encoding="utf-8") as f:
                json.dump(result, f, indent=1)
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    main()
