"""SF-305: the card about a newer release. "skepr release" asks with the update's own steps, at most once a day and never
while the switch is off, keeps quiet when it can't, and runs an update that outlives the service that started it. Every
remote, clone and home here is a throwaway one; launchd and systemd are stand-ins."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import fcntl
import json
import os
import re
import signal
import subprocess
import sys
import time
import unittest

import test_channels as C

SHARE = ".local/share/skepr"
SETTINGS = ".config/skepr/settings.json"
ESC, RLO = chr(0x1B), chr(0x202E)
NASTY = f"""# Changelog

## 0.2.0 (2027-01-02)

### A heading

- See [the guide](javascript:alert(1)) <img src=x onerror=alert(2)> now
- **Bold** {ESC}[31mred and {RLO}gnirts
""" + "".join(f"- line {n}\n" for n in range(20)) + """
## 0.1.0 (2026-12-30)

- the old one
"""


class ReleaseCard(C.Channels):
    def setUp(self):
        super().setUp()
        self.release("0.1.0")
        self.user()
        # a web page "built" already, so no update here needs Bun
        page = os.path.join(self.clone, "web", "dist", "index.html")
        os.makedirs(os.path.dirname(page))
        with open(page, "w") as f:
            f.write("<title>Skepr</title>")
        os.utime(page, (time.time() + 3600,) * 2)
        self.install("--web", "--force")
        self.bin = os.path.join(self.root, SHARE, "bin", "skepr")

    def newer(self, notes=NASTY, doctor=None):
        if doctor:   # what the newer release's doctor finds, as a stand-in
            path = os.path.join(self.dev, "bin", "skepr")
            with open(path, encoding="utf-8") as f:
                text = f.read()
            head = "def cmd_doctor(a):\n"
            self.assertIn(head, text)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text.replace(head, f"{head}    say({('  ✗ ' + doctor)!r})\n    return 1\n"))
            C.git(self.dev, "add", "bin/skepr")
        with open(os.path.join(self.dev, "CHANGELOG.md"), "w", encoding="utf-8") as f:
            f.write(notes)
        C.git(self.dev, "add", "CHANGELOG.md")
        return self.release("0.2.0")

    def read(self, rel):
        try:
            with open(os.path.join(self.root, rel), encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            return None

    def state(self):
        return self.read(f"{SHARE}/release.json")

    def job(self):
        return self.read(f"{SHARE}/update.json")

    def put_state(self, name, value):
        with open(os.path.join(self.root, SHARE, name), "w") as f:
            json.dump(value, f)

    def put_state_at(self, rel, value):
        p = os.path.join(self.root, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            json.dump(value, f)

    def settings(self, **updates):
        p = os.path.join(self.root, SETTINGS)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            json.dump({"version": 1, "everywhere": {"agents": {"reactions": False}, "updates": updates}}, f)

    def ended(self):
        for _ in range(600):
            now = self.job()
            if now and now["state"] != "running":
                return now
            time.sleep(0.1)
        self.fail(f"the update never ended: {self.job()}")

    def check(self, *args):
        return self.skepr("release", "check", *args)

    def shim(self, **programs):
        """Stand-ins on the PATH, by name (_ for -): their shell body."""
        where = os.path.join(self.tmp, "shim")
        os.makedirs(where, exist_ok=True)
        for name, body in programs.items():
            path = os.path.join(where, name.replace("_", "-"))
            with open(path, "w") as f:
                f.write("#!/bin/sh\n" + body + "\n")
            os.chmod(path, 0o755)
        return where + os.pathsep + os.environ["PATH"]

    def ask(self, *args, **env):
        return subprocess.run([sys.executable, self.bin, "release", *args, "--root", self.root], capture_output=True, text=True,
                              stdin=subprocess.DEVNULL, env=self.env(**env))

    # -- the question
    def test_a_newer_release_with_what_is_new_as_plain_words(self):
        self.check("--if-due")
        self.assertEqual((self.state()["current"], self.state()["newer"]), ("0.1.0", None))
        self.newer()
        self.check()
        newer = self.state()["newer"]
        self.assertEqual(newer["version"], "0.2.0")
        self.assertEqual(newer["notes"][0], "A heading")
        self.assertTrue(newer["notes"][1].startswith("• See the guide"), newer["notes"][1])
        said = "\n".join(newer["notes"])
        for bad in ("<", "](", ESC, RLO, "**", "the old one"):
            self.assertNotIn(bad, said)
        self.assertEqual((len(newer["notes"]), newer["notes"][-1]), (9, "…"))

    def test_at_most_one_question_a_day(self):
        self.check("--if-due")
        first = self.state()["at"]
        self.newer()
        self.check("--if-due")
        self.assertEqual((self.state()["at"], self.state()["newer"]), (first, None))
        self.put_state("release.json", dict(self.state(), at=first - 25 * 3600 * 1000))
        self.check("--if-due")
        self.assertEqual(self.state()["newer"]["version"], "0.2.0")

    def test_off_means_no_request(self):
        self.newer()
        self.settings(notify=False)
        asked = os.path.join(self.tmp, "asked")
        p = self.ask("check", "--if-due", PATH=self.shim(git=f'echo "$@" >> "{asked}"; exit 1'))
        self.assertEqual((p.returncode, os.path.exists(asked), self.state()), (0, False, None), p.stderr)

    def test_a_failure_says_nothing_and_waits_for_the_next_day(self):
        self.newer()
        self.check()
        os.rename(self.origin, self.origin + ".gone")
        self.put_state("release.json", dict(self.state(), at=0))
        self.assertEqual(self.check("--if-due"), "")
        self.assertEqual(self.state()["newer"]["version"], "0.2.0", "what was known stays")
        self.assertGreater(self.state()["at"], 0)

    def test_no_card_on_channel_main_or_in_somebodys_checkout(self):
        self.newer()
        self.check()
        self.skepr("channel", "main")
        self.assertIsNone(self.state()["newer"], "gone at once")
        self.check()
        self.assertIsNone(self.state()["newer"])
        self.skepr("channel", "releases")
        C.git(self.clone, "branch", "mine")
        C.git(self.clone, "checkout", "-q", "mine")
        self.check()
        self.assertIsNone(self.state()["newer"])

    def test_later_is_kept_per_version_beside_everything_else(self):
        self.settings()
        self.skepr("release", "later", "0.2.0")
        kept = self.read(SETTINGS)["everywhere"]
        self.assertEqual((kept["updates"], kept["agents"]), ({"later": "0.2.0"}, {"reactions": False}))
        self.assertIn("not a version", self.skepr("release", "later", "1;rm", ok=False))

    def test_no_card_when_the_update_would_refuse_for_another_install_on_main(self):
        self.newer()
        # the window's install on releases, and a web-only one beside it from the same clone, on main
        web = self.rec(C.WEB_RECORD)
        self.put_state_at(".config/herdr-app/data/skepr/installed.json", web)
        self.put_state_at(C.WEB_RECORD, dict(web, channel="main"))
        self.check()
        self.assertIsNone(self.state()["newer"])

    # -- the update
    def test_an_update_outlives_the_service_that_started_it(self):
        new = self.newer()
        self.check()
        # a stand-in for the service: it asks for the update, then its whole process group is killed, as a restart does
        service = subprocess.Popen(["/bin/sh", "-c", f'"{sys.executable}" "{self.bin}" release update --root "{self.root}" && echo asked; sleep 60'],
                                   env=self.env(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
        self.assertEqual(service.stdout.readline().strip(), "asked")
        self.assertEqual((self.job()["state"], self.job()["version"]), ("running", "0.2.0"))
        os.killpg(service.pid, signal.SIGKILL)
        service.wait()
        service.stdout.close()
        end = self.ended()
        self.assertEqual((end["state"], end["version"]), ("done", "0.2.0"), end)
        self.assertEqual((self.rec(C.WEB_RECORD)["release"], self.rec(C.WEB_RECORD)["commit"]), ("0.2.0", new))
        self.assertIsNone(self.state()["newer"])
        with open(os.path.join(self.root, SHARE, "update.log")) as f:
            self.assertIn("whole", f.read(), "skepr doctor ran")
        self.assertEqual(end["why"], "")
        self.skepr("release", "close")
        self.assertIsNone(self.job())

    def test_a_second_press_starts_nothing(self):
        self.newer()
        self.check()
        running = {"state": "running", "version": "0.2.0", "beat": 0}
        with open(os.path.join(self.root, SHARE, "update.lock"), "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)   # a job is at work
            self.put_state("update.json", running)
            self.skepr("release", "update")
            self.skepr("release", "close")
            self.assertEqual(self.job(), running)
        os.remove(os.path.join(self.root, SHARE, "update.json"))
        # two devices at once: one job
        cmd = [sys.executable, self.bin, "release", "update", "--root", self.root]
        both = [subprocess.Popen(cmd, env=self.env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) for _ in range(2)]
        self.assertEqual([p.wait() for p in both], [0, 0])
        self.assertEqual(self.ended()["state"], "done")
        with open(os.path.join(self.root, SHARE, "update.log")) as f:
            self.assertEqual(f.read().count("web-only update from"), 1)

    def test_an_update_that_fails_says_why(self):
        self.newer()
        self.check()
        os.rename(self.origin, self.origin + ".gone")
        self.skepr("release", "update")
        end = self.ended()
        self.assertEqual(end["state"], "failed", end)
        self.assertIn("couldn't ask which release", end["why"])
        self.assertEqual(self.rec(C.WEB_RECORD)["release"], "0.1.0")

    def test_an_install_that_is_not_whole_is_never_just_updated(self):
        self.newer(doctor="the service doesn't answer")
        self.check()
        self.skepr("release", "update")
        end = self.ended()
        self.assertEqual((end["state"], end["why"]), ("done", "the service doesn't answer"), end)

    def test_the_job_finds_the_tools_from_a_window_with_only_the_system_folders(self):
        self.newer()
        self.check()
        said = os.path.join(self.tmp, "said")
        shim = self.shim(launchctl=f'[ "$1" = print ] && exit 1; exit 0').split(os.pathsep)[0]
        p = self.ask("update", PATH=f"{shim}{os.pathsep}/usr/bin:/bin", SKEPR_UPDATE_LAUNCH="launchd")
        self.assertEqual(p.returncode, 0, p.stderr)
        with open(os.path.join(self.root, SHARE, "update.plist")) as f:
            path = re.search(r"<key>PATH</key><string>([^<]*)</string>", f.read()).group(1).split(":")
        for d in (os.path.join(os.path.realpath(self.root), ".local/bin"), "/usr/local/bin", "/opt/homebrew/bin"):
            self.assertIn(d, path)

    def test_an_update_that_installs_no_newer_release_says_so(self):
        # a card for a release that is gone again (or written by hand to try the button)
        self.put_state("release.json", {"at": 0, "current": "0.1.0", "newer": {"version": "0.1.1", "notes": []}})
        self.skepr("release", "update")
        end = self.ended()
        self.assertEqual((end["state"], end["why"]), ("failed", "skepr update ran, but installed no release 0.1.1"), end)

    def test_launchd_and_systemd_get_a_job_of_its_own(self):
        self.newer()
        self.check()
        said = os.path.join(self.tmp, "said")
        # print: "not loaded"; everything else works
        body = f'echo "$0 $@" >> "{said}"; [ "$1" = print ] && exit 1; exit 0'
        path = self.shim(launchctl=body, systemd_run=body)
        for how, words in (("systemd", ["systemd-run --user --collect --quiet --unit=skepr-update", "release run --root"]),
                           ("launchd", ["launchctl bootout", "launchctl bootstrap", "update.plist"])):
            with self.subTest(how):
                if os.path.exists(os.path.join(self.root, SHARE, "update.json")):
                    os.remove(os.path.join(self.root, SHARE, "update.json"))
                open(said, "w").close()
                p = self.ask("update", PATH=path, SKEPR_UPDATE_LAUNCH=how)
                self.assertEqual(p.returncode, 0, p.stderr)
                with open(said) as f:
                    got = f.read()
                for w in words:
                    self.assertIn(w, got)
                self.assertEqual(self.job()["state"], "running")
        with open(os.path.join(self.root, SHARE, "update.plist")) as f:
            plist = f.read()
        self.assertIn("<string>dev.skepr.update</string>", plist)
        self.assertNotIn("KeepAlive", plist)


# only this file's tests: the channels' own run in test_channels.py
for name in dir(C.Channels):
    if name.startswith("test_"):
        setattr(ReleaseCard, name, None)


if __name__ == "__main__":
    unittest.main()
