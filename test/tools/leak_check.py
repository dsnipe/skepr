#!/usr/bin/env python3
"""Refuses secrets and personal data before they are published (stdlib only, Python 3.9+; gitleaks for the secrets).

    python3 test/tools/leak_check.py                        # the tracked files as they are at HEAD
    python3 test/tools/leak_check.py --range A..B           # plus every file version, commit message and author of A..B
    python3 test/tools/leak_check.py --install              # make it this clone's pre-push hook, for every worktree
    python3 test/tools/leak_check.py --pre-push <remote>    # as that hook (test/tools/pre-push): ref lines on stdin

* It never prints what it found, only where and which rule: its output is read in public logs.
* Built-in rules are safe to publish (home paths, e-mail addresses, tailnet names, private IP addresses, commit
  e-mails). Invented values the tests use are allowed below; add one only when it is invented.
* --words FILE (or $LEAK_WORDS): your own forbidden words, one a line, any case. The list is personal: keep it outside
  the repository.
* --pre-push always needs gitleaks. It also needs the words (default ~/.config/shepherdr-private/forbidden.txt) in the
  owner's clone, told by any one of: a words file named, the folder ~/.config/shepherdr-private, git config
  leakcheck.private=true, a commit of the private history. None of them: a contributor's clone, general rules only.
* --pre-push refuses --mirror, --all, --branches, and anything holding the private history (PRIVATE below).
* A .figcraft design file is a zip: its text is looked into. One that can't be opened is refused.
* Pictures, video and other binary files are not looked into: only their names.
* Exit: 0 clean, 1 something found, 2 it could not check (never read as clean).
"""
import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

# The last commit of the upstream project's public history (its tag v3.1.46): published before by its authors, never
# looked at again here. The fork's own commits begin right after it.
UPSTREAM = "ce88c51f4c386a770778639e0ab432388e554f94"   # in full: a ref may be named like a short id
# Where the private history begins: the first commit after UPSTREAM, and the first of the separate history merged in
# later. Whatever descends from one is never pushed. An id says nothing about what a commit holds.
PRIVATE = ("f0f0c8e3422c6ec283be589b8fef37d5bc55f40c", "707a0c2e50cafa3d21dc2eaae0a3fc3b6fbdb965")
DEFAULT_WORDS = "~/.config/shepherdr-private/forbidden.txt"
PRIVATE_DIR = os.path.dirname(DEFAULT_WORDS)
OURS = "leak_check.py"
PLAIN = ["--text", "--no-textconv", "--no-ext-diff", "--no-color", "--no-show-signature"]
# the hook as the docs once said to copy it by hand (SF-147), by digest: ours, so --install replaces it
OLD_HOOKS = ("197f9b0fbfa6aaefb1f06ab4b5aad4287dab9b7e2ea37f56c5af28301a158eb3",)
SHOWN = 200

NAMES = {"me", "you", "x", "p", "z", "u", "demo", "someone", "jane", "zed", "user", "users", "name", "runner", "shared",
         "linuxbrew", "robin", "exedev"}
HOME = re.compile(r"(?<![\w.])/(?:Users|home)/([\w][\w.-]*)")
SLUG = re.compile(r"(?<![A-Za-z0-9])-(?:Users|home)-([A-Za-z0-9_]+)-")
MAIL = re.compile(r"(?:[A-Za-z0-9._%+-]|\[bot\])+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
MAIL_DOMAINS = re.compile(r"(?:^|\.)(?:example\.(?:com|org|net|test|invalid)|example|invalid|users\.noreply\.github\.com)$")
MAILS = {"noreply@anthropic.com", "noreply@github.com", "git@github.com", "a@b.co", "a@b.com", "c@d.com", "me@box.local"}
NOT_MAIL = {"png", "jpg", "jpeg", "svg", "gif", "webp", "js", "ts", "py", "sh", "md", "json", "css", "html"}
TSNET = re.compile(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.ts\.net\b")
TSNET_OK = (".example.ts.net", ".tail.ts.net", ".tail1.ts.net")
IP = re.compile(r"(?<![\w.])(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}"
                r"|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})(?!\w|\.\d)")
IPS = {"10.0.0.1", "10.0.0.2", "10.0.0.5", "10.0.0.7", "10.1.1.1", "10.255.255.1", "100.64.0.1", "100.64.0.7",
       "100.64.0.9", "100.89.1.2", "100.100.100.100", "100.101.1.2"}


class Broken(Exception):
    pass


def mail_ok(mail):
    mail = mail.lower()
    return mail in MAILS or bool(MAIL_DOMAINS.search(mail.split("@", 1)[1])) or mail.rsplit(".", 1)[1] in NOT_MAIL


RULES = [
    ("home path with a user name", HOME, lambda m: m.group(1).rstrip(".").lower() in NAMES),
    ("home path as a folder slug", SLUG, lambda m: m.group(1).lower() in NAMES),
    ("e-mail address", MAIL, lambda m: mail_ok(m.group(0))),
    ("tailnet host name", TSNET, lambda m: ("." + m.group(0).lower()).endswith(TSNET_OK)),
    ("private IP address", IP, lambda m: m.group(0) in IPS),
]


def hits(line, words):
    """[(rule name, start, end)] in one line of text."""
    found = [(name, m.start(), m.end()) for name, rx, ok in RULES for m in rx.finditer(line) if not ok(m)]
    low = line.lower()
    for n, word in enumerate(words, 1):
        at = low.find(word)
        while at >= 0:
            found.append(("forbidden word #%d" % n, at, at + len(word)))
            at = low.find(word, at + 1)
    return found


def masked(text, words):
    """`text` (a path, printed in the report) with whatever any rule finds in it starred out."""
    for _, a, b in hits(text, words):
        text = text[:a] + "*" * (b - a) + text[b:]
    return text


# Other people's licence texts name them by address and may not be edited: there, and only there, addresses pass.
NOTICES = re.compile(r"THIRD-PARTY-NOTICES$|licenses/[^/]+\.txt$")


def scan(where, text, words, report, passes=()):
    for i, line in enumerate(text.splitlines(), 1):
        for name in sorted({h[0] for h in hits(line, words)} - set(passes)):
            report.add("%s:%d: %s" % (where, i, name))


def git(root, *args, **kw):
    p = subprocess.run(["git", "-C", root] + list(args), stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kw)
    if p.returncode:
        raise Broken("git %s failed (exit %d)" % (args[0], p.returncode))
    return p.stdout


def blobs(root, objects):
    """(path, bytes) for the blobs among [(sha, path)]."""
    if not objects:
        return
    out = git(root, "cat-file", "--batch", input="".join(s + "\n" for s, _ in objects).encode())
    at = 0
    for _, path in objects:
        end = out.index(b"\n", at)
        head = out[at:end].split()
        if len(head) != 3:
            raise Broken("git cat-file could not read an object")
        size = int(head[2])
        if head[1] == b"blob":
            yield path, out[end + 1:end + 1 + size]
        at = end + 1 + size + 1


def tree_objects(root, ref):
    out = git(root, "ls-tree", "-r", "-z", "--full-tree", ref).decode("utf-8", "replace")
    pairs = (e.split("\t", 1) for e in out.split("\0") if e)
    return [(meta.split()[2], path) for meta, path in pairs if meta.split()[1] == "blob"]


def range_objects(root, revs):
    out = git(root, "rev-list", "--objects", *revs).decode("utf-8", "replace")
    return [tuple(l.split(" ", 1)) for l in out.split("\n") if " " in l and l.split(" ", 1)[1]]


def figcraft_parts(data, shown):
    """(name, bytes) of what a .figcraft (a zip) holds, and of its comments, under the name ""."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            yield "", z.comment + b"".join(b"\n" + i.comment for i in z.infolist())
            for info in z.infolist():
                yield info.filename, z.read(info)
    except Exception as e:   # bad zip, bad stream, encrypted, a method this Python lacks
        raise Broken("%s: not a zip that can be read (%s), so it can't be looked into" % (shown, type(e).__name__))


def json_strings(text):
    """Every key and string of a JSON text, one a line, with its escapes undone: "\\n/Users/..." would hide the path.
    Not JSON: the text as it is."""
    out, todo = [], []
    try:
        todo.append(json.loads(text))
    except (ValueError, RecursionError):
        return text
    while todo:
        value = todo.pop()
        if isinstance(value, str):
            out.append(value)
        elif isinstance(value, dict):
            for key, item in reversed(list(value.items())):
                todo += [item, key]
        elif isinstance(value, list):
            todo += reversed(value)
    return "\n".join(out)


def scan_figcraft(shown, data, words, report, texts):
    """A design file's members, as `file!member`; a line there counts the JSON's strings. Its pictures (the thumbnail)
    are only named: look at them."""
    for name, inner in figcraft_parts(data, shown):
        where = "%s!%s" % (shown, masked(name, words) or "comment")
        for rule in sorted({h[0] for h in hits(name, words)}):
            report.add("%s: file name: %s" % (where, rule))
        if b"\0" in inner[:8192]:
            continue
        text = inner.decode("utf-8", "replace")
        strings = json_strings(text)
        scan(where, strings, words, report)
        # for gitleaks, which doesn't open zips: as written (a key beside its value) and unescaped (a key after "\n")
        texts.append((where, text, False))
        if strings != text:
            texts.append((where, strings, False))


def scan_objects(root, objects, words, report, texts, label=""):
    for path, data in blobs(root, objects):
        shown = masked(path, words) + label
        if hits(path, words):
            report.add("%s: file name: %s" % (shown, ", ".join(sorted({h[0] for h in hits(path, words)}))))
        if path.lower().endswith(".figcraft"):
            scan_figcraft(shown, data, words, report, texts)
        elif b"\0" not in data[:8192]:
            scan(shown, data.decode("utf-8", "replace"), words, report,
                 ("e-mail address",) if NOTICES.match(path) else ())


def scan_names(root, revs, words, report, texts):
    """Every path a commit of `revs` touched: rev-list --objects names a blob only once, so a rename back and forth, or a
    name given to a file that was already there, would slip past."""
    out = git(root, "log", "-m", "--no-show-signature", "--no-renames", "--format=", "--name-only", "-z", *revs).decode("utf-8", "replace")
    for path in {p.strip("\n") for p in out.split("\0")}:
        texts.append(("a file name", path, True))
        for rule in sorted({h[0] for h in hits(path, words)}):
            report.add("%s (in history): file name: %s" % (masked(path, words), rule))


def scan_ref(ref, words, report):
    """A branch's or tag's name is public too."""
    for rule in sorted({h[0] for h in hits(ref, words)}):
        report.add("%s: ref name: %s" % (masked(ref, words), rule))


TAGGER = re.compile(r"^tagger .*<([^<>]*)> \d+", re.M)


def scan_tag(where, text, words, report, texts):
    """A tag object's text. Its tagger is held to the same address as a commit's author."""
    scan(where, text, words, report)
    texts.append((where, text, False))
    for mail in TAGGER.findall(text.split("\n\n", 1)[0]):
        if not MAIL.fullmatch(mail) or not mail_ok(mail):
            report.add("%s: tagger e-mail is not a noreply address" % where)


def secrets_in(program, texts, report):
    """gitleaks over what no diff and no file holds: messages, tag texts, ref and file names, as [(where, text, is a
    name)]. A name that holds a secret is struck out of every line already said."""
    if not (program and texts):
        return
    with tempfile.TemporaryDirectory(prefix="leak-check-") as tmp:
        folder = os.path.join(tmp, "texts")
        os.mkdir(folder)
        for n, (_, text, _) in enumerate(texts):
            with open(os.path.join(folder, "%d.txt" % n), "w", encoding="utf-8", errors="replace") as f:
                f.write(text + "\n")
        for x in gitleaks_run(program, ["dir", "."], folder, os.path.join(tmp, "found.json")):
            where, text, name = texts[int(os.path.basename(x["File"]).split(".")[0])]
            if name:
                for line in [l for l in report if text in l]:
                    report.remove(line)
                    report.add(line.replace(text, "<name holding a secret>"))
                report.add("%s: secret (%s)" % (where, x["RuleID"]))
            else:
                report.add("%s:%s: secret (%s)" % (where, x["StartLine"], x["RuleID"]))


def gitleaks_run(program, args, cwd, out):
    """What one gitleaks run found. Its own output (which has authors) is dropped."""
    p = subprocess.run([program, args[0], "--redact=100", "--no-banner", "--log-level=error", "--report-format=json",
                        "--report-path=" + out] + args[1:], cwd=cwd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    # gitleaks 8.30 exits 0 with an empty report when its `git log` fails: what it said on stderr is the only sign
    if p.returncode not in (0, 1) or b"ERR" in p.stderr or not os.path.isfile(out):
        raise Broken("gitleaks failed (exit %d)" % p.returncode)
    with open(out) as f:
        return json.load(f) or []


def scan_event(path, words, report):
    """The pull request's title and body from GitHub's event file: read from the file, since a step's env: values are
    printed in the job's public log."""
    with open(path, encoding="utf-8") as f:
        pr = json.load(f).get("pull_request") or {}
    for name in ("title", "body"):
        scan("pull request " + name, pr.get(name) or "", words, report)
    scan_ref((pr.get("head") or {}).get("ref") or "", words, report)


def scan_commits(root, revs, words, report, texts):
    out = git(root, "log", "--no-show-signature", "--format=%h%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00", *revs).decode("utf-8", "replace")
    fields = out.split("\0")
    for i in range(0, len(fields) - 5, 6):
        sha, an, ae, cn, ce, body = fields[i:i + 6]
        where = "commit " + sha.strip()
        for who, mail, name in (("author", ae, an), ("committer", ce, cn)):
            if not MAIL.fullmatch(mail) or not mail_ok(mail):
                report.add("%s: %s e-mail is not a noreply address" % (where, who))
            for rule in sorted({h[0] for h in hits(name, words)}):
                report.add("%s: %s name: %s" % (where, who, rule))
        scan(where + " message line", body, words, report)
        texts.append((where + " message", body, False))
    for sha in git(root, "rev-list", "--merges", *revs).decode().split():
        # a merged annotated tag travels whole in the merge commit's header, which %B leaves out
        header = git(root, "cat-file", "commit", sha).decode("utf-8", "replace").split("\n\n", 1)[0]
        tag, inside = [], False
        for line in header.split("\n"):
            inside = line.startswith("mergetag ") or (inside and line.startswith(" "))
            if inside:
                tag.append(line[1:] if line.startswith(" ") else line[len("mergetag "):])
        scan_tag("commit %s merged tag" % sha[:9], "\n".join(tag), words, report, texts)


def gitleaks(root, program, ref, revs, words, report):
    """gitleaks over the files of `ref` and, with `revs`, the commits."""
    with tempfile.TemporaryDirectory(prefix="leak-check-") as tmp:
        tree = os.path.join(tmp, "tree")
        os.mkdir(tree)
        tar = os.path.join(tmp, "tree.tar")
        git(root, "archive", "-o", tar, ref)
        subprocess.run(["tar", "-x", "-f", tar, "-C", tree], check=True)
        runs = [["dir", "."]]
        if revs:
            # -m: what only a merge added; the rest: the diffs as they are, whatever .gitattributes or the settings say
            runs.append(["git", "--log-opts=" + " ".join(["-m"] + PLAIN + revs), root])
        for n, args in enumerate(runs):
            out = os.path.join(tmp, "%d.json" % n)
            for x in gitleaks_run(program, args, tree if args[0] == "dir" else root, out):
                where = masked(os.path.relpath(os.path.join(tree, x["File"]), tree) if args[0] == "dir" else x["File"], words)
                at = " in commit %s" % x["Commit"][:9] if x.get("Commit") else ""
                report.add("%s:%s: secret (%s)%s" % (where, x["StartLine"], x["RuleID"], at))


def has_commit(root, sha):
    return not subprocess.run(["git", "-C", root, "cat-file", "-e", sha + "^{commit}"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode


def check(root, ref, revs, words, program, report, texts):
    """`revs`: arguments for git rev-list naming the new commits, [] for the files of `ref` alone."""
    tree = tree_objects(root, ref)
    texts.extend(("a file name", path, True) for _, path in tree)
    scan_objects(root, tree, words, report, texts)
    if revs:
        if has_commit(root, UPSTREAM):
            revs = revs + ["^" + UPSTREAM]
        scan_objects(root, range_objects(root, revs), words, report, texts, " (in history)")
        scan_names(root, revs, words, report, texts)
        scan_commits(root, revs, words, report, texts)
    if program:
        gitleaks(root, program, ref, revs, words, report)


def held(root, remote):
    """The commits the remote itself says it holds now, of those here: published already, so a new branch need not be
    held to them again. Asked of the remote, never read from refs/remotes/, which may belong to another repository that
    once had the remote's name. It can't say: none, so everything is checked."""
    p = subprocess.run(["git", "-C", root, "ls-remote", remote], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    if p.returncode:
        return []
    shas = {l.split()[0] for l in p.stdout.decode("utf-8", "replace").splitlines() if l.strip()}
    return sorted(s for s in shas if has_commit(root, s))


OID = re.compile(r"[0-9a-f]{40}([0-9a-f]{24})?")


def ref_lines(lines):
    """[local ref, local sha, their ref, their sha] of each ref git sends (deletions left out). Split from the right
    on the plain space only: what was typed as the source may hold spaces ("main@{1 day ago}"), and a ref name may
    hold other kinds of space. A line that can't be read refuses the push: skipping it would let its commits out."""
    out = []
    for line in lines:
        f = line.rstrip("\n").rsplit(" ", 3)
        if len(f) != 4 or not OID.fullmatch(f[1]) or not OID.fullmatch(f[3]):
            raise Broken("a line of what git is pushing can't be read")
        if f[1].strip("0"):
            out.append(f)
    return out


def pushed(root, remote, lines):
    """[(sha, revs, the ref's name there)] for what a pre-push hook's stdin says will be sent; a deleted ref sends
    nothing. A ref new on the other side is checked for what the remote doesn't already hold (held())."""
    there = None
    out = []
    for f in ref_lines(lines):
        sha, theirs = f[1], f[3]
        if theirs.strip("0") and has_commit(root, theirs):
            old = [theirs]
        else:
            # no URL (a hand-written hook): nothing is taken to be there already
            there = (held(root, remote) if remote else []) if there is None else there
            old = there
        out.append((sha, [sha] + ["^" + s for s in old], f[2]))
    return out


def is_ancestor(root, old, new):
    p = subprocess.run(["git", "-C", root, "merge-base", "--is-ancestor", old, new],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if p.returncode not in (0, 1):
        raise Broken("git merge-base failed (exit %d)" % p.returncode)
    return not p.returncode


def private_history(root, sha):
    """`sha` (a commit, or a tag of one) holds a commit of the private history."""
    return any(has_commit(root, p) and is_ancestor(root, p, sha + "^{commit}") for p in PRIVATE)


def tags(root, sha):
    """(sha, text) of each tag object from `sha` down to what it names: a tag may name a tag."""
    while git(root, "cat-file", "-t", sha).strip() == b"tag":
        text = git(root, "cat-file", "tag", sha).decode("utf-8", "replace")
        yield sha, text
        sha = text.split(None, 2)[1]


def git_argv():
    """The command line of the git that runs this hook, None when it can't be read."""
    pid = os.getppid()
    try:
        with open("/proc/%d/cmdline" % pid, "rb") as f:
            argv = f.read().decode("utf-8", "replace").split("\0")[:-1]
    except OSError:
        try:
            p = subprocess.run(["ps", "-ww", "-o", "args=", "-p", str(pid)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        except OSError:
            return None
        argv = [] if p.returncode else p.stdout.decode("utf-8", "replace").split()
    return argv if argv and os.path.basename(argv[0]).startswith("git") else None


def wide_flags(argv):
    """The flags of `argv` that push everything, in any short form git takes for them."""
    found = []
    for arg in argv[1:]:
        if arg == "--":
            break
        for name, shortest in (("all", 2), ("branches", 1), ("mirror", 1)):
            if arg.startswith("--") and len(arg) - 2 >= shortest and name.startswith(arg[2:]):
                found.append("--" + name)
    return found


def push_flags():
    argv = git_argv()
    return None if argv is None else wide_flags(argv)


def config(root, key):
    p = subprocess.run(["git", "-C", root, "config", "--type=bool", "--get", key],
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    return p.stdout.strip() == b"true"


def owners_clone(root, words_file):
    """Any one mark is enough: a wrong "yes" only asks for the word list, a wrong "no" would push names."""
    return bool(words_file or os.path.isdir(os.path.expanduser(PRIVATE_DIR)) or config(root, "leakcheck.private")
                or any(has_commit(root, p) for p in PRIVATE))


def pre_push(root, remote, url, words_file, program, lines, report):
    """(words, gitleaks) used. Refuses (into `report`, or Broken) before it looks into anything."""
    os.environ["GIT_NO_REPLACE_OBJECTS"] = "1"   # a push sends the real objects, whatever a replace ref shows
    owner = owners_clone(root, words_file)
    flags = push_flags()
    if flags is None:
        if owner:
            raise Broken("git's command line can't be read, so --mirror and --all can't be ruled out")
        print("leak check: git's command line can't be read, so --mirror and --all go unseen; each ref is still checked")
        flags = []
    if config(root, "remote.%s.mirror" % remote):
        flags.append("--mirror")
    for flag in sorted(set(flags)):
        report.add("%s pushes everything: never: name the branch to push" % flag)
    if git(root, "rev-parse", "--is-shallow-repository").strip() == b"true":
        # whoever owns it: a shallow copy of the working repository has none of the marks above, nor the private commits
        raise Broken("this clone is shallow, so the private history can't be told apart: git fetch --unshallow")
    words = []
    if owner:
        try:
            words = read_words(words_file or DEFAULT_WORDS)
        except OSError:
            words = None   # said below; a refused ref's name is not printed meanwhile
    refs = ref_lines(lines)
    for n, f in enumerate(refs, 1):
        # a tag of a file or a folder has no history: its ^{commit} fails, and the push with it
        if private_history(root, f[1]):
            name = masked(f[2], words) if words else "ref %d of this push" % n
            report.add("%s: holds commits of the private history: never pushed" % name)
    if report:
        return [], None
    program = program or shutil.which("gitleaks")
    if not program:
        raise Broken("gitleaks isn't on PATH: install it (brew install gitleaks)")
    if owner:
        if words is None:
            raise Broken("the list of forbidden words is missing (%s)" % ("the file named" if words_file else DEFAULT_WORDS))
        if not words:
            raise Broken("the list of forbidden words is empty")
    else:
        print("leak check: no private word list in this clone: general check only")
    texts = []
    for n, (sha, revs, ref) in enumerate(pushed(root, url, lines), 1):
        scan_ref(ref, words, report)
        texts.append(("the name of ref %d of this push (a ref name)" % n, ref, True))
        for tag, text in tags(root, sha):
            scan_tag("tag " + tag[:9], text, words, report, texts)
        # upstream's own commits were published by their authors: allowed by their ids
        if not (has_commit(root, UPSTREAM) and is_ancestor(root, sha + "^{commit}", UPSTREAM)):
            check(root, sha, revs, words, program, report, texts)
    secrets_in(program, texts, report)
    return words, program


def install(root):
    """Copies the check into the clone's hooks folder, so a checked-out branch can't weaken it."""
    p = subprocess.run(["git", "-C", root, "config", "--get", "core.hooksPath"], stdout=subprocess.PIPE)
    if p.returncode == 0:
        raise Broken("core.hooksPath is set: git would not read this clone's hooks folder. Unset it, or call "
                     'test/tools/leak_check.py --pre-push "$1" --url "$2" from your own pre-push hook')
    common = git(root, "rev-parse", "--git-common-dir").decode().strip()
    hooks = os.path.join(root, common, "hooks")
    hook = os.path.join(hooks, "pre-push")
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "pre-push"), "rb") as f:
        ours = f.read()
    record = os.path.join(hooks, "pre-push.installed")   # the digest of what was written here last
    if os.path.exists(hook):
        with open(hook, "rb") as f:
            there = f.read()
        written = ""
        if os.path.exists(record):
            with open(record) as f:
                written = f.read().strip()
        # only an untouched hook of ours is replaced: one that someone added steps to is theirs
        if there != ours and hashlib.sha256(there).hexdigest() not in (written,) + OLD_HOOKS:
            raise Broken("this clone already has a pre-push hook of its own (or a changed one of ours): it is left "
                         'alone. Remove it, or call leak_check.py --pre-push "$1" --url "$2" from it by hand')
    os.makedirs(hooks, exist_ok=True)
    shutil.copy(os.path.join(here, OURS), os.path.join(hooks, OURS))
    with open(hook, "wb") as f:
        f.write(ours)
    os.chmod(hook, 0o755)
    with open(record, "w") as f:
        f.write(hashlib.sha256(ours).hexdigest() + "\n")
    owner = owners_clone(root, None)
    if owner:
        git(root, "config", "leakcheck.private", "true")
    print("pre-push check installed in %s, for every worktree of this clone" % os.path.join(common, "hooks"))
    print("kind of clone: %s" % ("the owner's (needs %s)" % DEFAULT_WORDS if owner else "a contributor's (general rules)"))
    for missing in ([] if shutil.which("gitleaks") else ["gitleaks"]) + \
            (["the word list"] if owner and not os.path.isfile(os.path.expanduser(DEFAULT_WORDS)) else []):
        print("still missing, every push is refused until it is there: " + missing)


def note_stale(root):
    """Says so when the installed copy is no longer the checkout's."""
    theirs = os.path.join(root, "test", "tools", OURS)
    try:
        with open(theirs, "rb") as a, open(os.path.abspath(__file__), "rb") as b:
            if a.read() != b.read():
                print("leak check: the copy that runs differs from this checkout's: run --install again, or copy it over by hand")
    except OSError:
        pass


def read_words(path):
    with open(os.path.expanduser(path), encoding="utf-8") as f:
        return [w.lower() for w in (l.strip() for l in f) if w and not w.startswith("#")]


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    ap.add_argument("--range", dest="span", help="A..B: also every file version and commit in it")
    ap.add_argument("--pre-push", metavar="REMOTE", help="read git's pre-push lines from stdin")
    ap.add_argument("--install", action="store_true", help="make this the clone's pre-push hook")
    ap.add_argument("--url", help="with --pre-push: where git is really pushing to (the hook's second argument)")
    ap.add_argument("--words", help="a file of forbidden words (default $LEAK_WORDS)")
    ap.add_argument("--gitleaks", metavar="PROGRAM", help="also run this gitleaks")
    ap.add_argument("--event", metavar="FILE", help="also scan the pull request's title and body in this GitHub event file")
    a = ap.parse_args(argv)
    report = set()
    try:
        if a.install:
            install(a.root)
            return 0
        words_file = a.words or os.environ.get("LEAK_WORDS")
        program = a.gitleaks
        if a.pre_push:
            note_stale(a.root)
            words, program = pre_push(a.root, a.pre_push, a.url, words_file, program, sys.stdin.readlines(), report)
        else:
            words = read_words(words_file) if words_file else []
            texts = []
            check(a.root, "HEAD", [a.span] if a.span else [], words, program, report, texts)
            secrets_in(program, texts, report)
        if a.event:
            scan_event(a.event, words, report)
    except (Broken, OSError, ValueError, subprocess.SubprocessError) as e:
        # an OSError's text names files (the person's words list): only its kind is said
        print("leak check could not run: %s" % (e if isinstance(e, Broken) else type(e).__name__))
        return 2
    for line in sorted(report)[:SHOWN]:
        print(line)
    if len(report) > SHOWN:
        print("and %d more" % (len(report) - SHOWN))
    print("leak check: %d found%s" % (len(report), "" if report else " (%d forbidden words, %s gitleaks)"
                                     % (len(words), "with" if program else "without")))
    return 1 if report else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
