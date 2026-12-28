"""test/tools/leak_check.py on throwaway git repos: what it refuses, what it lets through, and that it never prints
what it found. The words a run must refuse are built here, so this file passes its own check."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("leak_check", os.path.join(ROOT, "test", "tools", "leak_check.py"))
leak = importlib.util.module_from_spec(spec)
spec.loader.exec_module(leak)

PERSON = "rea" + "lname"
HOME = "/Us" + "ers/" + PERSON + "/x"
MAIL = PERSON + "@" + "gmail.com"
HOST = "nas." + "tail9f9f" + ".ts.net"
ADDRESS = "100." + "90.3.4"
OK = "t@example.com"


class Lines(unittest.TestCase):
    def names(self, line, words=()):
        return [h[0] for h in leak.hits(line, list(words))]

    def test_the_rules(self):
        for line, rule in ((HOME, "home path with a user name"), ("-Us" + "ers-" + PERSON + "-code", "home path as a folder slug"),
                           (MAIL, "e-mail address"), (HOST, "tailnet host name"), (ADDRESS, "private IP address")):
            self.assertEqual(self.names(line), [rule], rule)

    def test_an_address_that_ends_a_sentence(self):
        for line in ("moved to " + ADDRESS + ".", "(" + ADDRESS + "), then", ADDRESS + ":22"):
            self.assertEqual(self.names(line), ["private IP address"], line)
        self.assertEqual(self.names("version " + ADDRESS + ".7"), [])   # five parts: not an address

    def test_invented_values_pass(self):
        for line in ("/Users/me/code /home/runner/work", "a@example.com noreply@anthropic.com 1+u@users.noreply.github.com",
                     "box.example.ts.net 100.64.0.7 10.0.0.1", "41898282+dependabot[bot]@users.noreply.github.com", "held-by-a-home-and-no-candidate", "icon@2x.png pkg@1.2.3"):
            self.assertEqual(self.names(line), [], line)

    def test_a_forbidden_word_in_any_case_is_named_by_number(self):
        self.assertEqual(self.names("on Big-Server today", ["zzz", "big-server"]), ["forbidden word #2"])


class Repo(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.git("init", "-q", "-b", "main")
        self.base = self.commit({"a.txt": "clean\n"}, "base")
        other = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, other, True)
        self.words = os.path.join(other, "words")
        with open(self.words, "w") as f:
            f.write("# mine\nbig-server\n")

    def git(self, *args, mail=OK):
        return subprocess.run(["git", "-C", self.dir, "-c", "user.name=T", "-c", "user.email=" + mail,
                               "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"] + list(args),
                              check=True, capture_output=True, text=True, env=self.env(mail)).stdout.strip()

    def env(self, mail):
        # home_guard names every commit's author and committer in the environment, which wins over -c
        return dict(os.environ, GIT_AUTHOR_EMAIL=mail, GIT_COMMITTER_EMAIL=mail)

    def commit(self, files, message, mail=OK):
        for name, text in files.items():
            path = os.path.join(self.dir, name)
            if text is None:
                os.remove(path)
                continue
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                f.write(text)
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", message, mail=mail)
        return self.git("rev-parse", "HEAD")

    def run_check(self, *args, stdin=""):
        out = io.StringIO()
        stand_in = unittest.mock.patch.object(leak, "gitleaks_run", return_value=[]) if "gl" in args \
            else contextlib.nullcontext()   # "gl" is no program: the tests that name it replace gitleaks
        with contextlib.redirect_stdout(out), stand_in, unittest.mock.patch.dict(os.environ, {"LEAK_WORDS": ""}), \
                unittest.mock.patch.object(leak, "push_flags", return_value=[]), \
                unittest.mock.patch("sys.stdin", io.StringIO(stdin)):
            code = leak.main(["--root", self.dir] + list(args))
        return code, out.getvalue()

    def assert_hidden(self, out):
        for value in (PERSON, "big-server", "tail9f9f", ADDRESS):
            self.assertNotIn(value, out.lower())

    def test_clean(self):
        code, out = self.run_check("--range", self.base)
        self.assertEqual(code, 0, out)

    def test_a_file_is_named_with_its_line_and_never_its_value(self):
        self.commit({"big-server/n.md": "ok\n" + HOME + "\n"}, "add")
        code, out = self.run_check("--words", self.words)
        self.assertEqual(code, 1)
        self.assertIn("**********/n.md:2: home path with a user name", out)
        self.assertIn("file name: forbidden word #1", out)
        self.assert_hidden(out)

    def test_what_was_added_and_removed_again_is_still_refused(self):
        self.commit({"b.txt": HOST + "\n"}, "add")
        self.commit({"b.txt": None}, "remove")
        self.assertEqual(self.run_check()[0], 0)  # the files alone are clean
        code, out = self.run_check("--range", self.base + "..HEAD")
        self.assertEqual(code, 1)
        self.assertIn("b.txt (in history):1: tailnet host name", out)
        self.assert_hidden(out)

    def test_a_licence_text_keeps_its_authors_address(self):
        """SF-149: a third party's notice can't be edited; only its addresses pass, and only in those files."""
        self.commit({"THIRD-PARTY-NOTICES": MAIL + "\n", "licenses/x.txt": MAIL + "\n"}, "notices")
        self.assertEqual(self.run_check()[0], 0)
        self.commit({"THIRD-PARTY-NOTICES": HOME + " big-server\n", "lib/licenses/x.txt": MAIL + "\n"}, "more")
        code, out = self.run_check("--words", self.words)
        self.assertEqual(code, 1)
        for line in ("THIRD-PARTY-NOTICES:1: home path", "THIRD-PARTY-NOTICES:1: forbidden word", "lib/licenses/x.txt:1: e-mail"):
            self.assertIn(line, out)

    def figcraft(self, name, members, comment=b""):
        """A .figcraft is a zip: {member: str or bytes}, committed."""
        path = os.path.join(self.dir, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
            z.comment = comment
            for member, data in members.items():
                z.writestr(member, data)
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "design")

    def test_a_design_file_is_looked_into(self):
        """SF-258: a .figcraft is a zip with NUL bytes, which the text scan passes over."""
        document = json.dumps({"nodes": [{"characters": "run\n" + HOME, "name": "on big-server"}]})
        self.figcraft("d/a.figcraft", {"document.json": document, "thumbnail.png": b"\x89PNG\0big-server",
                                       MAIL: "x"}, comment=HOST.encode())
        code, out = self.run_check("--words", self.words)
        self.assertEqual(code, 1, out)
        for found in ("d/a.figcraft!document.json:", "home path with a user name", "forbidden word #1",
                      "tailnet host name", "e-mail address"):
            self.assertIn(found, out)
        self.assertNotIn("thumbnail", out)
        self.assert_hidden(out)

    def test_a_clean_design_file_passes(self):
        self.figcraft("a.figcraft", {"document.json": json.dumps({"nodes": [{"characters": "~/dev/shop-site"}]})})
        self.assertEqual(self.run_check("--words", self.words)[0], 0)

    def test_a_design_file_removed_again_is_still_looked_into(self):
        self.figcraft("a.figcraft", {"document.json": json.dumps({"name": ADDRESS})})
        self.commit({"a.figcraft": None}, "remove")
        code, out = self.run_check("--range", self.base + "..HEAD")
        self.assertEqual(code, 1, out)
        self.assertIn("a.figcraft (in history)!document.json:", out)

    def test_a_design_file_that_cant_be_opened_is_never_clean(self):
        with open(os.path.join(self.dir, "a.figcraft"), "wb") as f:
            f.write(b"PK\x03\x04\0 not a zip")
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "design")
        code, out = self.run_check()
        self.assertEqual(code, 2, out)
        self.assertIn("a.figcraft", out)

    @unittest.skipUnless(shutil.which("gitleaks"), "needs gitleaks")
    def test_gitleaks_reads_inside_a_design_file(self):
        key = "AK" + "IAQ3EGRTZ7MN5PLK2X"   # a rule that needs a word boundary, so "\\n" before it hides it
        self.figcraft("a.figcraft", {"document.json": json.dumps({"characters": "a line\n" + key})})
        code, out = self.run_check("--gitleaks", shutil.which("gitleaks"))
        self.assertEqual(code, 1, out)
        self.assertRegex(out, r"a\.figcraft!document\.json:\d+: secret \(")
        self.assertNotIn(key, out)

    def test_commit_author_and_message(self):
        self.commit({"c.txt": "c\n"}, "moved to " + ADDRESS, mail=MAIL)
        code, out = self.run_check("--range", self.base + "..HEAD")
        self.assertEqual(code, 1)
        self.assertIn("author e-mail is not a noreply address", out)
        self.assertIn("committer e-mail is not a noreply address", out)
        self.assertIn("message line:1: private IP address", out)
        self.assert_hidden(out)

    def test_pull_request_text_from_the_event_file(self):
        event = os.path.join(os.path.dirname(self.words), "event.json")
        with open(event, "w") as f:
            json.dump({"pull_request": {"title": "ok", "body": "see " + HOME}}, f)
        code, out = self.run_check("--event", event)
        self.assertEqual(code, 1)
        self.assertIn("pull request body:1: home path with a user name", out)
        self.assert_hidden(out)
        with open(event, "w") as f:
            json.dump({"before": self.base}, f)   # a push: no pull request
        self.assertEqual(self.run_check("--event", event)[0], 0)

    def test_a_name_a_file_had_only_in_history(self):
        start = self.commit({"e.txt": "same\n"}, "add")
        self.git("mv", "e.txt", "big-server.txt")
        self.commit({}, "there")
        self.git("mv", "big-server.txt", "e.txt")
        self.commit({}, "and back")
        code, out = self.run_check("--words", self.words, "--range", start + "..HEAD")
        self.assertEqual(code, 1)
        self.assertIn("file name: forbidden word #1", out)
        self.assert_hidden(out)

    def test_pre_push_refuses_without_its_list_or_gitleaks_and_checks_what_is_sent(self):
        head = self.commit({"d.txt": "on big-server\n"}, "add")
        line = "refs/heads/main %s refs/heads/main %s\n" % (head, self.base)
        with unittest.mock.patch.object(leak.shutil, "which", return_value=None):
            code, out = self.run_check("--pre-push", "origin", "--words", self.words, stdin=line)
        self.assertEqual((code, "gitleaks isn't on PATH" in out), (2, True), out)
        with unittest.mock.patch.object(leak, "gitleaks") as ran:
            code, out = self.run_check("--pre-push", "origin", "--words", "/no/such/list", "--gitleaks", "gl", stdin=line)
            self.assertEqual(code, 2, out)
            code, out = self.run_check("--pre-push", "origin", "--words", self.words, "--gitleaks", "gl", stdin=line)
        self.assertEqual(code, 1, out)
        self.assertIn("d.txt:1: forbidden word #1", out)
        self.assertEqual(ran.call_count, 1)
        self.assert_hidden(out)

    def test_a_deleted_branch_sends_nothing(self):
        self.assertEqual(leak.pushed(self.dir, "origin", ["(delete) %s refs/heads/x %s" % ("0" * 40, self.base)]), [])

    def test_a_new_ref_is_checked_with_its_history_whatever_tracking_refs_say(self):
        self.commit({"f.txt": "on big-server\n"}, "add")
        head = self.commit({"f.txt": None}, "remove")
        self.git("update-ref", "refs/remotes/origin/main", head)   # left over from another repository named origin
        line = "refs/heads/main %s refs/heads/main %s\n" % (head, "0" * 40)
        with unittest.mock.patch.object(leak, "gitleaks"):
            code, out = self.run_check("--pre-push", "origin", "--words", self.words, "--gitleaks", "gl", stdin=line)
        self.assertEqual(code, 1, out)
        self.assertIn("f.txt (in history):1: forbidden word #1", out)

    def test_a_new_branch_is_not_held_to_what_the_remote_already_has(self):
        self.commit({"g.txt": "on big-server\n"}, "published long ago")
        published = self.commit({"g.txt": None}, "cleaned")
        there = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, there, True)
        self.git("init", "-q", "--bare", there)
        self.git("push", "-q", there, "main")
        head = self.commit({"h.txt": "clean\n"}, "new work")
        line = "refs/heads/task %s refs/heads/task %s\n" % (head, "0" * 40)
        with unittest.mock.patch.object(leak, "gitleaks"):
            code, out = self.run_check("--pre-push", "o", "--url", there, "--words", self.words, "--gitleaks", "gl",
                                       stdin=line)
        self.assertEqual(code, 0, out)
        self.assertEqual(leak.pushed(self.dir, there, [line])[0][1], [head, "^" + published])

    def test_a_branch_name_is_checked(self):
        line = "refs/heads/x %s refs/heads/fix-big-server %s\n" % (self.base, "0" * 40)
        with unittest.mock.patch.object(leak, "gitleaks"):
            code, out = self.run_check("--pre-push", "origin", "--words", self.words, "--gitleaks", "gl", stdin=line)
        self.assertEqual(code, 1, out)
        self.assertIn("ref name: forbidden word #1", out)
        self.assert_hidden(out)

    def test_upstream_is_the_release_commit_not_the_forks_first(self):
        found = subprocess.run(["git", "-C", ROOT, "log", "-1", "--format=%s", leak.UPSTREAM], capture_output=True, text=True)
        if found.returncode:
            self.skipTest("this checkout has no upstream history (a shallow clone)")
        self.assertIn("Release Shepherdr 3.1.46", found.stdout)

    @unittest.skipUnless(shutil.which("gitleaks"), "needs gitleaks")
    def test_gitleaks_that_could_not_read_the_history_is_never_clean(self):
        report = set()
        with self.assertRaises(leak.Broken):
            leak.gitleaks(self.dir, shutil.which("gitleaks"), "HEAD", ["nosuchrev..HEAD"], [], report)

    @unittest.skipUnless(shutil.which("gitleaks"), "needs gitleaks")
    def test_gitleaks_finds_a_removed_key_without_printing_it(self):
        key = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"
        self.commit({"k.env": "TOKEN=" + key + "\n"}, "add")
        self.commit({"k.env": None}, "remove")
        code, out = self.run_check("--range", self.base + "..HEAD", "--gitleaks", shutil.which("gitleaks"))
        self.assertEqual(code, 1, out)
        self.assertIn("k.env:1: secret (", out)
        self.assertNotIn(key, out)


class Flags(unittest.TestCase):
    def test_mirror_and_all_in_any_spelling_git_takes(self):
        for args, found in ((["push", "--all"], ["--all"]), (["push", "--al", "o"], ["--all"]),
                            (["push", "--branches"], ["--branches"]), (["push", "--mirr"], ["--mirror"]),
                            (["push", "--atomic", "--tags", "o", "main"], []), (["push", "o", "--", "--all"], [])):
            self.assertEqual(leak.wide_flags(["git"] + args), found, args)


GITLEAKS = shutil.which("gitleaks")
KEY = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"


@unittest.skipUnless(GITLEAKS, "needs gitleaks")
class Push(unittest.TestCase):
    """Real pushes to a bare repository on disk, through the installed hook. The repository stands for the working one:
    "upstream" is published, "private" is the old history that must never leave."""

    def setUp(self):
        top = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, top, True)
        self.top = top
        self.home = os.path.join(top, "home")
        self.dir = os.path.join(top, "work")
        self.remote = os.path.join(top, "remote.git")
        os.makedirs(self.dir)
        self.private_dir = os.path.join(self.home, ".config", "shepherdr-private")
        os.makedirs(self.private_dir)
        self.words = os.path.join(self.private_dir, "forbidden.txt")
        with open(self.words, "w") as f:
            f.write("big-server\n")
        self.git("init", "-q", "--bare", self.remote)
        self.git("init", "-q", "-b", "main")
        self.upstream = self.commit({"a.txt": "clean\n"}, "upstream", mail=MAIL)
        self.private = self.commit({"p.txt": "p\n"}, "local edits")
        self.git("branch", "private")
        self.git("reset", "-q", "--hard", self.upstream)
        self.git("remote", "add", "origin", self.remote)
        self.install()

    def env(self, mail=OK, **more):
        env = dict(os.environ, HOME=self.home, LEAK_WORDS="", GIT_CONFIG_NOSYSTEM="1",
                   GIT_AUTHOR_NAME="T", GIT_COMMITTER_NAME="T", GIT_AUTHOR_EMAIL=mail, GIT_COMMITTER_EMAIL=mail)
        env.pop("XDG_CONFIG_HOME", None)
        env.update(more)
        return env

    def git(self, *args, mail=OK, cwd=None, env=None, check=True):
        p = subprocess.run(["git", "-C", cwd or self.dir, "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"]
                           + list(args), capture_output=True, text=True, env=env or self.env(mail))
        if check and p.returncode:
            raise AssertionError("git %s: %s" % (args[0], p.stderr))
        return p.stdout.strip() if check else (p.returncode, p.stdout + p.stderr)

    def commit(self, files, message, mail=OK, cwd=None):
        for name, text in files.items():
            path = os.path.join(cwd or self.dir, name)
            if text is None:
                os.remove(path)
                continue
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                f.write(text)
        self.git("add", "-A", cwd=cwd)
        self.git("commit", "-q", "--no-verify", "--allow-empty", "-m", message, mail=mail, cwd=cwd)
        return self.git("rev-parse", "HEAD", cwd=cwd)

    def install(self):
        p = subprocess.run([sys.executable, os.path.join(ROOT, "test", "tools", "leak_check.py"), "--root", self.dir,
                            "--install"], capture_output=True, text=True, env=self.env())
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        # this repository's own commits in place of the real ones
        copy = os.path.join(self.dir, ".git", "hooks", "leak_check.py")
        with open(copy) as f:
            text = f.read()
        text = text.replace(leak.UPSTREAM, self.upstream)
        for n, sha in enumerate(leak.PRIVATE):
            text = text.replace(sha, self.private if n == 0 else "0" * 39 + "1")
        with open(copy, "w") as f:
            f.write(text)

    def push(self, *args, **kw):
        return self.git("push", *args, check=False, **kw)

    def sent(self):
        return self.git("for-each-ref", "--format=%(refname)", cwd=self.remote)

    def refused(self, args, *said, **kw):
        code, out = self.push(*args, **kw)
        self.assertNotEqual(code, 0, out)
        for part in said:
            self.assertIn(part, out)
        for value in (PERSON, "big-server", "tail9f9f", ADDRESS, KEY):
            self.assertNotIn(value, out.replace(self.top, ""))
        self.assertEqual(self.sent(), "", out)
        return out

    def test_a_clean_push_passes(self):
        self.commit({"b.txt": "more\n"}, "clean work")
        self.git("tag", "-a", "v1", "-m", "first")
        code, out = self.push("origin", "main", "v1")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.sent().split(), ["refs/heads/main", "refs/tags/v1"])

    def test_upstreams_own_commits_go_as_they_are(self):
        code, out = self.push("origin", "main")
        self.assertEqual(code, 0, out)

    def test_an_earlier_commit_not_only_the_last(self):
        self.commit({"k.env": "TOKEN=" + KEY + "\n"}, "add")
        self.commit({"k.env": None}, "remove")
        self.refused(["origin", "main"], "k.env:1: secret (")

    def test_each_kind_on_a_new_branch(self):
        self.git("checkout", "-q", "-b", "new")
        self.commit({"big-server.md": "ok\n" + HOME + "\n", "h.txt": HOST + "\n"}, "moved to " + ADDRESS, mail=MAIL)
        self.refused(["origin", "new"], ".md: file name: forbidden word #1", ".md:2: home path", "h.txt:1: tailnet",
                     "message line:1: private IP", "author e-mail", "committer e-mail")

    def test_a_key_in_a_message_or_a_name(self):
        self.commit({"b.txt": "b\n"}, "token " + KEY)
        self.refused(["origin", "main"], "message:1: secret (")
        self.git("reset", "-q", "--hard", self.upstream)
        self.git("tag", "-a", "v1", "-m", "token " + KEY)
        self.refused(["origin", "v1"], ":", "secret (")
        self.refused(["origin", "main:refs/heads/" + KEY], "a ref name", "secret (")
        self.commit({KEY + ".txt": "clean\n"}, "named")
        self.refused(["origin", "main"], "a file name", "secret (")
        self.commit({KEY + ".txt": HOME + "\n"}, "named, with a finding of its own")
        self.refused(["origin", "main"], "a file name", "home path")

    def test_a_key_in_a_file_git_would_not_show(self):
        self.commit({".gitattributes": "k.env -diff\n", "k.env": "TOKEN=" + KEY + "\n"}, "add")
        self.commit({"k.env": None}, "remove")
        self.git("config", "color.ui", "always")
        self.refused(["origin", "main"], "k.env:1: secret (")

    def test_signature_settings_do_not_reach_the_report(self):
        self.git("config", "log.showSignature", "true")
        raw = self.git("cat-file", "commit", self.commit({"b.txt": "b\n"}, "signed"))
        above, below = raw.split("\n\n", 1)
        path = os.path.join(self.top, "commit")
        with open(path, "w") as f:
            f.write(above + "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abcd\n -----END PGP SIGNATURE-----\n\n" + below + "\n")
        self.git("update-ref", "refs/heads/main", self.git("hash-object", "-t", "commit", "-w", path))
        fake = os.path.join(self.top, "gpg")
        with open(fake, "w") as f:
            f.write("#!/bin/sh\necho 'gpg: Good signature from big-server' >&2\n"
                    "echo '[GNUPG:] GOODSIG 0 big-server'\n")
        os.chmod(fake, 0o755)
        self.git("config", "gpg.program", fake)
        code, out = self.push("origin", "main")
        self.assertEqual(code, 0, out)

    def test_a_tagger_needs_a_noreply_address_too(self):
        self.git("tag", "-a", "v1", "-m", "first", mail="sam@work-laptop")
        self.refused(["origin", "v1"], "tagger e-mail is not a noreply address")

    def test_a_tag_message(self):
        self.git("tag", "-a", "v1", "-m", "on big-server")
        self.refused(["origin", "v1"], "forbidden word #1")

    def test_a_tag_of_a_tag(self):
        self.git("tag", "-a", "in", "-m", "on big-server")
        self.git("tag", "-a", "out", "-m", "fine", "in")
        self.refused(["origin", "out"], "forbidden word #1")

    def test_the_private_history_never_leaves(self):
        self.git("tag", "light", "private")
        self.git("tag", "-a", "heavy", "-m", "h", "private")
        self.git("checkout", "-q", "-b", "onward", "private")
        self.commit({"c.txt": "c\n"}, "on top")
        for ref in ("private", "onward", "light", "heavy", "private:refs/heads/main", self.private + ":refs/heads/x"):
            self.refused(["origin", ref], "private history")

    def test_a_replace_ref_does_not_hide_it(self):
        tree = self.git("rev-parse", "private^{tree}")
        stand_in = self.git("commit-tree", tree, "-m", "x")
        self.git("replace", "private", stand_in)
        self.refused(["origin", "private"], "private history")

    def test_mirror_and_all(self):
        self.commit({"b.txt": "more\n"}, "clean work")
        self.git("branch", "-D", "private")
        for flag in ("--all", "--mirror", "--branches"):
            self.refused([flag, "origin"], flag)
        self.git("config", "remote.origin.mirror", "true")
        self.refused(["origin"], "--mirror")

    def test_no_word_list_refuses_in_the_persons_checkout(self):
        os.remove(self.words)
        self.refused(["origin", "main"], "forbidden words is missing")
        with open(self.words, "w") as f:
            f.write("# nothing\n")
        self.refused(["origin", "main"], "forbidden words is empty")

    def test_the_marks_of_the_persons_checkout_each_count(self):
        """No private folder (another HOME, a lost folder): the recorded setting or the private commits still ask for it."""
        shutil.rmtree(self.private_dir)
        self.refused(["origin", "main"], "forbidden words is missing")   # the setting and the private commits
        self.git("config", "--unset", "leakcheck.private")
        self.refused(["origin", "main"], "forbidden words is missing")   # the private commits
        self.git("config", "leakcheck.private", "true")
        self.git("branch", "-D", "private")
        self.git("reflog", "expire", "--expire=now", "--all")
        self.git("gc", "-q", "--prune=now")
        self.refused(["origin", "main"], "forbidden words is missing")   # the setting

    def test_no_gitleaks_refuses(self):
        tools = os.path.join(self.top, "bin")
        os.mkdir(tools)
        os.symlink(sys.executable, os.path.join(tools, "python3"))
        path = os.pathsep.join([tools, "/usr/bin", "/bin"])
        if shutil.which("gitleaks", path=path):
            self.skipTest("gitleaks sits beside git here")
        self.refused(["origin", "main"], "gitleaks isn't on PATH", env=self.env(PATH=path))

    def test_a_strangers_clone_gets_the_general_check(self):
        clone = os.path.join(self.top, "clone")
        self.git("push", "-q", "--no-verify", self.remote, self.upstream + ":refs/heads/main")
        self.git("clone", "-q", "-b", "main", self.remote, clone, cwd=self.top)
        self.home = os.path.join(self.top, "stranger")
        hooks = os.path.join(clone, ".git", "hooks")
        for name in ("pre-push", "leak_check.py"):
            shutil.copy(os.path.join(self.dir, ".git", "hooks", name), os.path.join(hooks, name))
        self.commit({"w.txt": "on big-server\n"}, "their words are not mine", cwd=clone)
        code, out = self.push("origin", "main", cwd=clone)
        self.assertEqual(code, 0, out)
        self.assertIn("general check only", out)
        self.commit({"h.txt": HOME + "\n"}, "a path", cwd=clone)
        code, out = self.push("origin", "main", cwd=clone)
        self.assertNotEqual(code, 0, out)
        self.assertIn("h.txt:1: home path", out)

    def test_every_worktree_uses_the_installed_copy(self):
        tree = os.path.join(self.top, "tree")
        self.git("worktree", "add", "-q", "-b", "side", tree, "main")
        self.commit({"h.txt": HOME + "\n"}, "a path", cwd=tree)
        self.refused(["origin", "side"], "h.txt:1: home path", cwd=tree)   # this checkout has no test/tools at all

    def test_a_source_or_name_with_a_space_in_it_is_not_skipped(self):
        for source in ("private@{1 minute ago}:refs/heads/x", "private:refs/heads/a\N{NO-BREAK SPACE}b"):
            self.refused(["origin", source], "private history")

    def test_a_hook_line_that_cant_be_read_refuses(self):
        self.assertRaises(leak.Broken, leak.ref_lines, ["only three parts\n"])
        self.assertRaises(leak.Broken, leak.ref_lines, ["a b c d\n"])

    def test_without_the_push_url_nothing_counts_as_already_there(self):
        line = "r %s refs/heads/x %s\n" % (self.upstream, "0" * 40)
        self.assertEqual(leak.pushed(self.dir, None, [line])[0][1], [self.upstream])

    def test_the_hook_shipped_before_is_replaced(self):
        hook = os.path.join(self.dir, ".git", "hooks", "pre-push")
        os.remove(os.path.join(self.dir, ".git", "hooks", "pre-push.installed"))
        old = subprocess.run(["git", "-C", ROOT, "show", "e4c46e32:test/tools/pre-push"], capture_output=True)
        if old.returncode:
            self.skipTest("this checkout has no such commit")
        with open(hook, "wb") as f:
            f.write(old.stdout)
        self.install()

    def test_a_separate_push_url_is_the_one_asked_what_it_holds(self):
        self.commit({"g.txt": "on big-server\n"}, "add")
        self.commit({"g.txt": None}, "remove")
        fetched = os.path.join(self.top, "fetched.git")
        self.git("init", "-q", "--bare", fetched)
        self.git("push", "-q", "--no-verify", fetched, "main")   # the fetch side already holds it all
        self.git("remote", "set-url", "origin", fetched)
        self.git("remote", "set-url", "--push", "origin", self.remote)
        self.refused(["origin", "main"], "g.txt (in history):1: forbidden word #1")

    def test_a_shallow_clone_is_refused_whoever_owns_it(self):
        self.git("push", "-q", "--no-verify", self.remote, self.upstream + ":refs/heads/main")
        self.commit({"b.txt": "b\n"}, "more")
        clone = os.path.join(self.top, "shallow")
        self.git("clone", "-q", "--depth", "1", "-b", "main", "file://" + self.dir, clone, cwd=self.top)
        self.home = os.path.join(self.top, "stranger")
        for name in ("pre-push", "leak_check.py"):
            shutil.copy(os.path.join(self.dir, ".git", "hooks", name), os.path.join(clone, ".git", "hooks", name))
        code, out = self.push(self.remote, "main", cwd=clone)
        self.assertNotEqual(code, 0, out)
        self.assertIn("shallow", out)

    def test_a_refused_refs_own_name_is_masked(self):
        self.refused(["origin", "private:refs/heads/fix-big-server"], "private history", "fix-**********")
        os.remove(self.words)
        self.refused(["origin", "private:refs/heads/fix-big-server"], "private history", "ref 1 of this push")

    def test_a_merged_tag_is_read_in_the_merge_commit(self):
        # git writes this header for a merged signed tag; written by hand, so no key is needed
        self.git("checkout", "-q", "-b", "side")
        self.commit({"s.txt": "s\n"}, "side work")
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--no-ff", "--no-edit", "-m", "merge", "side")
        head = self.git("rev-parse", "HEAD")
        raw = self.git("cat-file", "commit", head)
        tag = "object %s\ntype commit\ntag t\ntagger T <%s> 0 +0000\n\non big-server" % (self.upstream, OK)
        above, below = raw.split("\n\n", 1)
        path = os.path.join(self.top, "commit")
        with open(path, "w") as f:
            f.write(above + "\nmergetag " + tag.replace("\n", "\n ") + "\n\n" + below + "\n")
        self.git("update-ref", "refs/heads/main", self.git("hash-object", "-t", "commit", "-w", path))
        self.refused(["origin", "main"], "merged tag:", "forbidden word #1")

    def test_no_verify_gets_through(self):
        code, out = self.push("--no-verify", "origin", "private")
        self.assertEqual(code, 0, out)

    def test_install_leaves_other_peoples_hooks_alone(self):
        hook = os.path.join(self.dir, ".git", "hooks", "pre-push")
        run = lambda: subprocess.run([sys.executable, os.path.join(ROOT, "test", "tools", "leak_check.py"), "--root",
                                      self.dir, "--install"], capture_output=True, text=True, env=self.env())
        self.assertEqual(run().returncode, 0)   # again: ours, replaced
        with open(hook, "w") as f:
            f.write("#!/bin/sh\nexit 0\n")
        p = run()
        self.assertEqual(p.returncode, 2, p.stdout)
        with open(hook) as f:
            self.assertIn("exit 0", f.read())
        with open(os.path.join(ROOT, "test", "tools", "pre-push")) as f:
            merged = f.read().replace("here=", "./my-own-step || exit 1\nhere=")
        with open(hook, "w") as f:
            f.write(merged)
        p = run()
        self.assertEqual(p.returncode, 2, p.stdout)
        with open(hook) as f:
            self.assertEqual(f.read(), merged)
        os.remove(hook)
        self.git("config", "core.hooksPath", "elsewhere")
        p = run()
        self.assertEqual(p.returncode, 2, p.stdout)
        self.assertIn("core.hooksPath", p.stdout)


if __name__ == "__main__":
    unittest.main()
