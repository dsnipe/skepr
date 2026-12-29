"""The installer against scratch roots (--root): install, run again, update with a changed file,
clashes, --adopt, uninstall. Never touches the real home."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import re
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKEPR = os.path.join(ROOT, "bin", "skepr")
APP = ".config/herdr-app"
CI = os.environ.get("CI") == "true"


def run(*args, ok=True, build=False):
    # the web app is built by its own test (a fresh clone); the others install this checkout's as it is
    if args and args[0] in ("install", "update") and not build:
        args = (*args, "--no-build")
    p = subprocess.run([sys.executable, SKEPR, *args], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if ok and p.returncode != 0:
        raise AssertionError(f"skepr {' '.join(args)} failed:\n{p.stdout}\n{p.stderr}")
    return p


def tree(top):
    out = {}
    for d, dirs, files in os.walk(top):
        dirs[:] = [x for x in dirs if x != ".skepr-backup"]
        for f in files + [x for x in dirs if os.path.islink(os.path.join(d, x))]:
            p = os.path.join(d, f)
            if os.path.islink(p):
                out[os.path.relpath(p, top)] = b"-> " + os.readlink(p).encode()
                continue
            with open(p, "rb") as fh:
                out[os.path.relpath(p, top)] = fh.read()
    return out


# Skepr's own data (layout.py): an install makes its folders and the old paths' links; uninstall leaves the data.
DATA_PLACES = (".config/skepr/", ".local/share/skepr/", ".local/state/skepr/", ".cache/skepr/", "Library/Caches/skepr/", ".herdr/")


class Install(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP, "mods", "changes"))
        with open(os.path.join(self.root, APP, "mods", "changes", "main.js"), "w") as f:
            f.write("// Herdr's own mod\n")
        with open(os.path.join(self.root, APP, "keys.json"), "w") as f:
            json.dump({"global": {"ctrl-k": "mine.open", "alt-1": "space.select:1"}}, f)
        os.makedirs(os.path.join(self.root, ".claude"))
        with open(os.path.join(self.root, ".claude", "settings.json"), "w") as f:
            json.dump({"model": "x"}, f)
        self.before = tree(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def p(self, *rel):
        return os.path.join(self.root, *rel)

    def test_the_persons_own_insights_mod_does_not_block_the_install(self):
        # SF-117: the person already has a mod called insights, so Skepr's is skepr-insights.
        os.makedirs(self.p(APP, "mods", "insights"))
        for name, text in (("main.js", "// my usage dashboard\n"), ("mod.json", '{"place": "none", "title": "Insights"}\n')):
            with open(self.p(APP, "mods", "insights", name), "w") as f:
                f.write(text)
        mine = tree(self.p(APP, "mods", "insights"))
        run("install", "--root", self.root, "--yes")
        self.assertEqual(tree(self.p(APP, "mods", "insights")), mine)
        self.assertTrue(os.path.isfile(self.p(APP, "mods", "skepr-insights", "main.js")))
        run("uninstall", "--root", self.root)
        self.assertEqual(tree(self.p(APP, "mods", "insights")), mine)

    def test_install_again_update_uninstall(self):
        os.makedirs(self.p(".codex"))
        out = run("install", "--root", self.root, "--yes").stdout
        self.assertRegex(out, r"files: \d+ new\n")
        rec = json.load(open(self.p(APP, "data/skepr/installed.json")))
        self.assertEqual(rec["version"], "3.1.46")
        self.assertTrue(os.path.isfile(self.p(APP, "mods/tasks/bin/herdr-task")))
        self.assertTrue(os.path.isfile(self.p(APP, "layouts/skepr.json")))
        self.assertEqual(os.path.realpath(self.p(".local/bin/herdr-task")), os.path.realpath(self.p(APP, "mods/tasks/bin/herdr-task")))
        # A key the person uses is kept (no terminal to ask in); free ones are added.
        keys = json.load(open(self.p(APP, "keys.json")))
        self.assertEqual(keys["global"]["ctrl-k"], "mine.open")
        self.assertEqual(keys["global"]["alt-1"], "space.select:1")
        self.assertEqual(keys["layout:skepr"]["f2"], "tabs-tasks.rename-tab")
        hooks = json.load(open(self.p(".claude/settings.json")))
        self.assertEqual(hooks["model"], "x")
        self.assertIn("ask-hook.sh", json.dumps(hooks["hooks"]["PermissionRequest"]))
        # Codex's approvals come to the chat's card too (SHEP-91)
        codex = json.load(open(self.p(".codex/hooks.json")))
        self.assertIn("ask-hook.sh", json.dumps(codex["hooks"]["PermissionRequest"]))
        # Helpers changed: the sync to other machines is held until doctor passes.
        self.assertTrue(os.path.exists(self.p(".herdr/sync-hold")))
        d = run("doctor", "--root", self.root)
        self.assertIn("whole", d.stdout)
        self.assertFalse(os.path.exists(self.p(".herdr/sync-hold")))

        # Again: nothing changes, no hold.
        again = run("install", "--root", self.root, "--yes").stdout
        self.assertRegex(again, r"files: \d+ same\n", "a second run changes nothing")
        self.assertFalse(os.path.exists(self.p(".herdr/sync-hold")))

        # A file the person changed: a template is kept with the new one beside it; a mod file Skepr didn't
        # change is kept as it is; one Skepr changed too is replaced (theirs could break the new mod, #766), theirs
        # to the backup folder, said.
        mine = self.p(APP, "mods/toasts/main.js")
        with open(mine, "a") as f:
            f.write("// mine\n")
        same = self.p(APP, "mods/toasts/ui.js")
        with open(same, "a") as f:
            f.write("// mine too\n")
        tpl = self.p(".config/herdr-core/templates/worker.md")
        with open(tpl, "a") as f:
            f.write("mine\n")
        src = tempfile.mkdtemp(prefix="skepr-src-")
        try:
            shutil.copytree(ROOT, os.path.join(src, "s"), ignore=shutil.ignore_patterns(".git"))
            s = os.path.join(src, "s")
            for f_ in ("mods/toasts/main.js", "mods/jump/main.js"):
                with open(os.path.join(s, f_), "a") as f:
                    f.write("// release\n")
            with open(os.path.join(s, "templates/worker.md"), "a") as f:
                f.write("release\n")
            up = run("update", "--root", self.root, "--source", s).stdout
            self.assertIn("1 replace", up)
            self.assertTrue(open(mine).read().endswith("// release\n"), "Skepr's changed mod file goes in")
            self.assertFalse(os.path.exists(mine + ".new"))
            backup = re.search(r"yours is kept as (\S+)", up).group(1)
            self.assertTrue(open(backup).read().endswith("// mine\n"), "the person's copy is in the backup")
            self.assertIn("Skepr changed .config/herdr-app/mods/toasts/main.js since you edited it", up)
            self.assertTrue(open(same).read().endswith("// mine too\n"), "a mod file Skepr didn't change stays the person's")
            self.assertFalse(os.path.exists(same + ".new"))
            self.assertTrue(open(tpl).read().endswith("mine\n"))
            self.assertTrue(open(tpl + ".new").read().endswith("release\n"))
            self.assertTrue(open(self.p(APP, "mods/jump/main.js")).read().endswith("// release\n"))
            d = run("doctor", "--root", self.root, ok=False).stdout
            self.assertIn("worker.md.new: merge it in", d)
        finally:
            shutil.rmtree(src)

        # Uninstall: everything back as it was, except the mod and the template the person changed.
        with open(self.p(APP, "data/skepr/restart.json"), "w") as f:   # an update's under an open window (SF-282)
            f.write('{"at": 1}')
        run("uninstall", "--root", self.root)
        after = tree(self.root)
        left = sorted(set(after) - set(self.before))
        self.assertTrue(all(x.startswith((f"{APP}/mods/toasts/", ".config/herdr-core/templates/worker.md")) or x.startswith(DATA_PLACES) for x in left), left)
        for k, v in self.before.items():
            if k.endswith(".json"):
                self.assertEqual(json.loads(after[k]), json.loads(v), k)
            else:
                self.assertEqual(after[k], v, k)
        self.assertFalse(os.path.lexists(self.p(".local/bin/herdr-task")))

    def test_install_moves_the_data_into_skeprs_own_folders(self):
        """SHEP-141: an install over a 3.1.26 home moves ~/.herdr's Skepr data into its own folders in one go, says
        so in one line, leaves links at the old paths, and doctor and where say where it all is. Again: nothing more."""
        h = self.p(".herdr")
        os.makedirs(os.path.join(h, "tasks"))
        with open(os.path.join(h, "tasks", "dev-shop.json"), "w") as f:
            json.dump({"folder": "/x", "tasks": [], "prefix": "SHOP"}, f)
        with open(os.path.join(h, "shepherdr.json"), "w") as f:
            json.dump({"version": 1, "everywhere": {}}, f)
        os.makedirs(os.path.join(h, "worktrees", "shop", "task-1"))
        dry = run("install", "--root", self.root, "--yes", "--dry-run").stdout
        self.assertIn("data: would move", dry)
        self.assertFalse(os.path.exists(self.p(".local/share/skepr/tasks")))
        out = run("install", "--root", self.root, "--yes").stdout
        self.assertIn("Skepr's data is in its own folders", out)
        self.assertIn("link there; nothing to do", out)
        self.assertTrue(os.path.isfile(self.p(".local/share/skepr/tasks/dev-shop.json")))
        self.assertTrue(os.path.isfile(self.p(".config/skepr/settings.json")))
        self.assertTrue(os.path.islink(os.path.join(h, "tasks")))
        self.assertTrue(os.path.isdir(os.path.join(h, "worktrees", "shop", "task-1")), "worktrees stay")
        where = run("where", "--root", self.root).stdout
        self.assertIn("layout 3", where)
        self.assertIn(self.p(".local/share/skepr/tasks"), where)
        doc = run("doctor", "--root", self.root, ok=False).stdout
        self.assertIn("data: Skepr's own folders (layout 3)", doc)
        self.assertIn("worktrees: 1 still in", doc)
        self.assertNotIn("Skepr's data is in", run("update", "--root", self.root, "--yes").stdout)
        # rollback, then the next update leaves it on ~/.herdr until `skepr migrate`
        back = run("migrate", "--root", self.root, "--rollback").stdout
        self.assertRegex(back, r"back in \S*/\.herdr:")
        self.assertFalse(os.path.islink(os.path.join(h, "tasks")))
        self.assertIn("rolled back", run("doctor", "--root", self.root, ok=False).stdout)
        self.assertTrue(os.path.isdir(os.path.join(h, "tasks")) and not os.path.islink(os.path.join(h, "tasks")))
        run("migrate", "--root", self.root)
        self.assertTrue(os.path.islink(os.path.join(h, "tasks")))

    def test_service_unit_and_files(self):
        """The service and the shared core land in .local/share/skepr; a scratch root gets the unit file only
        (nothing is started), and uninstall takes both away."""
        out = run("install", "--root", self.root, "--yes").stdout
        if "needs bun" in out:
            self.skipTest("bun isn't installed here")
        self.assertTrue(os.path.isfile(self.p(".local/share/skepr/service/main.ts")))
        self.assertFalse(any(f.endswith(".test.ts") for f in os.listdir(self.p(".local/share/skepr/service"))))
        # every relative import the installed service runs resolves inside what was installed (bun can start it)
        share = self.p(".local/share/skepr")
        for d, _, files in os.walk(share):
            # the built page, and the helpers' files kept beside it (herdr-artifact's, run by Herdr, never by bun)
            if "/web/dist" in d or "/mods/" in d:
                continue
            for f in files:
                if not f.endswith((".ts", ".js")):
                    continue
                for m in re.finditer(r'^import (?!type )[^;]*?from ["\'](\.{1,2}/[^"\']+)["\']', open(os.path.join(d, f)).read(), re.M):
                    self.assertTrue(os.path.isfile(os.path.normpath(os.path.join(d, m.group(1)))), f"{os.path.relpath(os.path.join(d, f), share)} imports {m.group(1)}, not installed")
        unit = self.p("Library/LaunchAgents/dev.skepr.service.plist") if sys.platform == "darwin" else self.p(".config/systemd/user/skepr.service")
        text = open(unit).read()
        self.assertIn(self.p(".local/share/skepr/service/main.ts"), text)
        self.assertNotIn("funnel", text)
        run("uninstall", "--root", self.root)
        self.assertFalse(os.path.exists(unit))
        self.assertFalse(os.path.exists(self.p(".local/share/skepr/service/main.ts")))

    def test_port(self):
        """install --port (GitHub #635): the unit starts the service on it, the record keeps it for updates, 7788 puts the
        default back; a port out of range is refused."""
        unit = self.p("Library/LaunchAgents/dev.skepr.service.plist") if sys.platform == "darwin" else self.p(".config/systemd/user/skepr.service")
        out = run("install", "--root", self.root, "--yes", "--port", "7795").stdout
        if "needs bun" in out:
            self.skipTest("bun isn't installed here")
        self.assertIn("7795", open(unit).read())
        self.assertIn("SKEPR_PORT", open(unit).read())
        run("update", "--root", self.root, "--yes", "--source", ROOT)
        self.assertIn("7795", open(unit).read(), "an update keeps the port")
        run("install", "--root", self.root, "--yes", "--port", "7788")
        self.assertNotIn("SKEPR_PORT", open(unit).read())
        p = run("install", "--root", self.root, "--yes", "--port", "80", ok=False)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("1024", p.stdout + p.stderr)

    def test_https_port(self):
        """install --https-port (GitHub #778): kept in the service's folder, which updates leave alone; 443 puts the
        default back; a port out of range is refused."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        self.assertEqual(sh.https_port(self.root), 443, "an install that never set one stays on 443")
        out = run("install", "--root", self.root, "--yes", "--https-port", "8443").stdout
        if "needs bun" in out:
            self.skipTest("bun isn't installed here")
        f = sh.service_file(self.root, "https-port")
        self.assertEqual(open(f).read().strip(), "8443")
        self.assertEqual(sh.https_port(self.root), 8443)
        run("update", "--root", self.root, "--yes", "--source", ROOT)
        self.assertEqual(sh.https_port(self.root), 8443, "an update keeps the HTTPS port")
        run("install", "--root", self.root, "--yes", "--https-port", "443")
        self.assertFalse(os.path.exists(f))
        p = run("install", "--root", self.root, "--yes", "--https-port", "70000", ok=False)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("65535", p.stdout + p.stderr)

    def test_update_retires_what_skepr_no_longer_ships(self):
        """#895: an older release shipped a mod and a helper that the next one drops. The update removes the mod's folder
        (its shared copy of lib/ui.js too, which doctor rejects) and the helper; what the person changed in them is in
        the backup, and said. Doctor passes and the record forgets them."""
        src = tempfile.mkdtemp(prefix="skepr-src-")
        try:
            old = os.path.join(src, "old")
            shutil.copytree(ROOT, old, ignore=shutil.ignore_patterns(".git", "node_modules"))
            os.makedirs(os.path.join(old, "mods", "retired-tool"))
            with open(os.path.join(old, "mods", "retired-tool", "main.js"), "w") as f:
                f.write("// retired\n")
            with open(os.path.join(old, "mods", "retired-tool", "mod.json"), "w") as f:
                f.write('{"name": "retired-tool"}\n')
            shutil.copy(os.path.join(old, "lib", "ui.js"), os.path.join(old, "mods", "retired-tool", "ui.js"))
            with open(os.path.join(old, "bin", "old-tool"), "w") as f:
                f.write("#!/bin/sh\necho old\n")
            os.chmod(os.path.join(old, "bin", "old-tool"), 0o755)
            with open(os.path.join(old, "lib", "COPIES"), "a") as f:
                f.write("ui.js: retired-tool\n")
            with open(os.path.join(old, "lib", "addons.json")) as f:
                manifest = json.load(f)
            manifest["core"]["mods"].append("retired-tool")
            with open(os.path.join(old, "lib", "addons.json"), "w") as f:
                json.dump(manifest, f, indent=2)
            run("install", "--root", self.root, "--source", old, "--yes")
            self.assertTrue(os.path.isfile(self.p(APP, "mods/retired-tool/ui.js")))
            self.assertTrue(os.path.isfile(self.p(APP, "bin/old-tool")))
            with open(self.p(APP, "mods/retired-tool/main.js"), "a") as f:
                f.write("// mine\n")
            with open(self.p(APP, "bin/old-tool"), "a") as f:
                f.write("echo mine\n")
            # the next release: ROOT (this checkout) no longer ships either of them
            up = run("update", "--root", self.root, "--yes").stdout
            self.assertFalse(os.path.exists(self.p(APP, "mods/retired-tool")), "the retired mod's folder is gone")
            self.assertFalse(os.path.exists(self.p(APP, "bin/old-tool")), "the retired helper is gone")
            self.assertFalse(os.path.exists(self.p(".local/share/skepr/bin/old-tool")), "and its copy under the app's own folder")
            self.assertIn("removed mod retired-tool: Skepr no longer ships it", up)
            self.assertIn("removed .config/herdr-app/bin/old-tool: Skepr no longer ships it", up)
            backup = re.search(r"removed \.config/herdr-app/mods/retired-tool/main\.js: .*your changed copy is in (\S+)", up).group(1)
            with open(backup) as f:
                self.assertTrue(f.read().endswith("// mine\n"), "the person's change is in the backup")
            self.assertFalse(os.path.exists(os.path.join(os.path.dirname(backup), "ui.js")), "Skepr's unchanged copy isn't backed up")
            backup_tool = re.search(r"your changed copy is in (\S+)", re.search(r"removed \.config/herdr-app/bin/old-tool:.*", up).group(0)).group(1)
            with open(backup_tool) as f:
                self.assertTrue(f.read().endswith("echo mine\n"))
            rec = json.load(open(self.p(APP, "data/skepr/installed.json")))
            self.assertFalse([k for k in rec["files"] if "retired-tool" in k or k.endswith("old-tool")], "the record forgets them")
            self.assertNotIn("retired-tool", rec["mods"])
            d = run("doctor", "--root", self.root).stdout
            self.assertNotIn("✗", d)
            self.assertNotIn("changed since install", d)
        finally:
            shutil.rmtree(src, ignore_errors=True)

    def test_update_replaces_an_old_helper_copy_doctor_rejects(self):
        """#905: an older helper without the SHEP block that doctor rejects is an old copy, not the person's edit: it is
        backed up and Skepr's goes in, so doctor passes (and later updates aren't stuck on it)."""
        helpers = {"bin/herdr-secret": f"{APP}/bin/herdr-secret", "mods/artifacts/bin/herdr-artifact": f"{APP}/mods/artifacts/bin/herdr-artifact"}
        run("install", "--root", self.root, "--yes")
        for src_rel, dst in helpers.items():
            with open(self.p(dst), "rb") as f:
                text = f.read().decode()
            a = text.index("# ---- SHEP:")
            b = text.index("# ---- end SHEP ----")
            b = text.index("\n", b) + 1
            with open(self.p(dst), "w") as f:       # the older copy: no SHEP block
                f.write(text[:a] + text[b:])
        self.assertIn("has no SHEP block", run("doctor", "--root", self.root, ok=False).stdout)
        up = run("update", "--root", self.root, "--yes").stdout
        for src_rel, dst in helpers.items():
            with open(self.p(dst), "rb") as f, open(os.path.join(ROOT, src_rel), "rb") as g:
                self.assertEqual(f.read(), g.read(), dst)
            self.assertIn(f"replaced {dst}: an older Skepr's copy", up)
        backup = re.search(r"replaced .*?kept as (\S+?)\.?$", up, re.M).group(1)
        self.assertTrue(os.path.isfile(backup))
        d = run("doctor", "--root", self.root).stdout
        self.assertNotIn("✗", d)

    def test_update_says_loudly_when_the_install_is_not_whole(self):
        """An update that goes in but leaves doctor failing says so at its end, with the ✗ lines and no 'done'."""
        run("install", "--root", self.root, "--yes")
        with open(self.p(APP, "mods/toasts/ui.js"), "a") as f:
            f.write("// hand copy\n")
        up = run("update", "--root", self.root, "--yes").stdout
        self.assertIn("✗ shared lib copies differ", up)
        self.assertIn("NOT DONE: the install isn't whole", up)
        self.assertNotIn("  done. Next:", up)
        run("doctor", "--root", self.root, ok=False)

    def test_doctor_says_why_not_shared(self):
        """doctor (GitHub #754): when tailscale serve refused the share, it's broken (not a note), in tailscale's own
        words with another port to use; a custom port is named."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        web = sh.service_file(self.root, "web.json")
        os.makedirs(os.path.dirname(web), exist_ok=True)
        why = "Port 443 on this machine's tailnet name is taken (a TCP forward to 127.0.0.1:9000). Pick another port: `skepr web https-port 8443`."
        with open(web, "w") as f:
            json.dump({"on": True, "link": "https://box.tailnet.example/skepr/", "why": why, "share_error": why, "https_port": 443,
                       "serve": {"host": None, "reachable": True}}, f)
        bad, notes = sh.serve_check(self.root)
        self.assertEqual(len(bad), 1)
        self.assertIn("TCP forward to 127.0.0.1:9000", bad[0])
        self.assertIn("skepr web https-port 8443", bad[0])
        self.assertFalse(any("taken" in n for n in notes), "said once, as broken")
        with open(web, "w") as f:
            json.dump({"on": True, "link": "https://box.tailnet.example:8443/skepr/", "why": None, "share_error": None, "https_port": 8443,
                       "serve": {"host": None, "reachable": True}}, f)
        bad, notes = sh.serve_check(self.root)
        self.assertEqual(bad, [])
        self.assertIn("https://box.tailnet.example:8443/skepr/", " ".join(notes))
        self.assertIn("port 8443", " ".join(notes))

    def test_doctor_warns_when_github_checks_cant_be_read(self):
        """SHEP-179: a repo with tasks whose checks this machine's GitHub token can't read gets a warning naming the
        permissions to add; one it can read, or a list without tasks, gets none."""
        from importlib.machinery import SourceFileLoader
        from unittest import mock
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        folder = sh.where_for(self.root).path("tasks")
        os.makedirs(folder, exist_ok=True)
        for slug, repo, tasks in (("a", "o/locked", [{"id": 1}]), ("b", "o/open", [{"id": 1}]), ("c", "o/empty", [])):
            with open(os.path.join(folder, f"{slug}.json"), "w") as f:
                json.dump({"github": {"repo": repo, "at": 1}, "tasks": tasks}, f)
        gh = os.path.join(self.root, "fake-gh")
        with open(gh, "w") as f:
            f.write("#!/bin/sh\ncase \"$2\" in\n  repos/o/locked/*check-runs*) echo 'gh: Resource not accessible by personal access token (HTTP 403)' >&2; exit 1;;\n"
                    "  *) echo '{}';;\nesac\n")
        os.chmod(gh, 0o755)
        with mock.patch.dict(os.environ, {"HERDR_TASK_GH": gh}):
            out = sh.github_checks_check(self.root)
        self.assertEqual(len(out), 1, out)
        self.assertIn("o/locked", out[0])
        self.assertIn("Checks: read", out[0])
        self.assertNotIn("Commit statuses", out[0])

    def test_worktrees_folder_gets_a_plain_package_json(self):
        """#1132: our package.json (type: module) sits above the task worktrees: an install puts a plain one in that
        folder so a worktree's repo with none of its own runs as CommonJS, as in its main checkout."""
        wt = self.p(".local/share/skepr/worktrees")
        os.makedirs(os.path.join(wt, "repo", "task-1"))
        run("install", "--root", self.root, "--yes")
        if not os.path.isfile(self.p(".local/share/skepr/package.json")):
            self.skipTest("no service installed here")
        with open(os.path.join(wt, "package.json")) as f:
            self.assertNotIn("type", json.load(f))
        with open(os.path.join(wt, "package.json"), "w") as f:
            f.write('{"mine": 1}')
        run("update", "--root", self.root, "--yes")
        with open(os.path.join(wt, "package.json")) as f:
            self.assertEqual(json.load(f), {"mine": 1})

    def test_service_answers(self):
        """doctor and install trust only Skepr's own service on its port: the id it wrote in service.json, not
        another app answering health there (GitHub #635)."""
        import threading
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()

        def server(body):
            class H(BaseHTTPRequestHandler):
                def do_GET(self):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(json.dumps(body).encode())

                def log_message(self, *a):
                    pass
            s = ThreadingHTTPServer(("127.0.0.1", 0), H)
            threading.Thread(target=s.serve_forever, daemon=True).start()
            return s
        ours, other = server({"ok": True, "id": "id-1"}), server({"ok": True})
        try:
            data = self.p(".herdr", "shepherdr")
            os.makedirs(data)
            ok, why = sh.service_answers(self.root)
            self.assertFalse(ok)
            self.assertIn("hasn't started", why)
            for port, want in ((ours.server_port, True), (other.server_port, False)):
                with open(os.path.join(data, "service.json"), "w") as f:
                    json.dump({"port": port, "id": "id-1"}, f)
                ok, why = sh.service_answers(self.root)
                self.assertEqual(ok, want, why)
                self.assertEqual(sh.our_port(self.root), port)
            self.assertIn("another app", why)
        finally:
            for s in (ours, other):
                s.shutdown()
                s.server_close()

    def test_the_artifact_viewer_goes_with_the_artifacts_mod(self):
        """GitHub #1214: herdr-artifact preview looks beside itself first; the built viewer is installed there with the
        artifacts mod, so a machine without the Web add-on (or a sync) still previews. Not built: nothing to ship."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        src = tempfile.mkdtemp(prefix="skepr-src-")
        try:
            for top in ("lib", "mods", "core", "templates", "bin"):
                shutil.copytree(os.path.join(ROOT, top), os.path.join(src, top), ignore=shutil.ignore_patterns("node_modules", "__pycache__"))
            shutil.copy(os.path.join(ROOT, "package.json"), src)
            want = (".config/herdr-app/mods/artifacts/viewer.html")
            self.assertNotIn(want, [rel for _, rel, _ in sh.source_items(src)[2]])
            os.makedirs(os.path.join(src, "web", "dist"))
            page = os.path.join(src, "web", "dist", "artifact-viewer.html")
            with open(page, "w") as f:
                f.write("<!doctype html><title>viewer</title>")
            got = [(g, path) for g, rel, path in sh.source_items(src)[2] if rel == want]
            self.assertEqual(got, [("artifacts", page)])
            # where herdr-artifact looks first: beside its bin/
            art = open(os.path.join(ROOT, "mods/artifacts/bin/herdr-artifact"), encoding="utf-8").read()
            self.assertIn('os.path.join(HERE, "..", "viewer.html")', art)
        finally:
            shutil.rmtree(src, ignore_errors=True)

    def test_the_diagram_program_goes_with_the_chat(self):
        """The window's chat draws mermaid blocks with one built file beside it (web/diagram), on every machine with a
        window. Not built: nothing to ship, and those blocks stay code."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        src = tempfile.mkdtemp(prefix="skepr-src-")
        try:
            for top in ("lib", "mods", "core", "templates", "bin"):
                shutil.copytree(os.path.join(ROOT, top), os.path.join(src, top), ignore=shutil.ignore_patterns("node_modules", "__pycache__"))
            shutil.copy(os.path.join(ROOT, "package.json"), src)
            want = ".config/herdr-app/mods/chat/mermaid-svg.js"
            self.assertNotIn(want, [rel for _, rel, _ in sh.source_items(src)[2]])
            os.makedirs(os.path.join(src, "web", "dist"))
            built = os.path.join(src, "web", "dist", "mermaid-svg.js")
            with open(built, "w") as f:
                f.write("// built")
            self.assertEqual([(g, path) for g, rel, path in sh.source_items(src)[2] if rel == want], [("chat", built)])
            # where the chat looks for it, and the build that makes it
            self.assertIn("mods/chat/mermaid-svg.js", open(os.path.join(ROOT, "mods/chat/diagrams.js"), encoding="utf-8").read())
            self.assertIn("web/vite.diagram.config.ts", open(os.path.join(ROOT, "package.json"), encoding="utf-8").read())
        finally:
            shutil.rmtree(src, ignore_errors=True)

    def test_web_only(self):
        """install --web: the service, the web app, herdr-task and the helpers under .local/share/skepr, linked from
        .local/bin; nothing in herdr-app; herdr-task runs from there; uninstall takes it all back out."""
        root = tempfile.mkdtemp(prefix="skepr-web-")
        try:
            run("install", "--web", "--root", root, "--yes", "--force")
            share = os.path.join(root, ".local/share/skepr")
            self.assertFalse(os.path.exists(os.path.join(root, APP)))
            self.assertTrue(os.path.isfile(os.path.join(share, "service/main.ts")))
            self.assertEqual(os.path.realpath(os.path.join(root, ".local/bin/herdr-task")), os.path.realpath(os.path.join(share, "mods/tasks/bin/herdr-task")))
            self.assertTrue(os.path.isfile(os.path.join(share, "mods/artifacts/recipe-view.js")))
            # SHEP-181: restarting an Assistant from the web needs no window layout
            self.assertTrue(os.path.isfile(os.path.join(share, "mods/coordinator/restart.sh")))
            p = subprocess.run([sys.executable, os.path.join(share, "mods/tasks/bin/herdr-task"), "--help"], capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, p.stderr)
            # #735: the artifact guide comes along (agents on the machine serving the web app read it too)
            p = subprocess.run([sys.executable, os.path.join(share, "mods/artifacts/bin/herdr-artifact"), "guide"], capture_output=True, text=True,
                               env={**os.environ, "HOME": root})
            self.assertEqual(p.returncode, 0, p.stderr)
            self.assertIn("recipe", p.stdout)
            run("uninstall", "--root", root)
            self.assertFalse(os.path.exists(os.path.join(share, "service/main.ts")))
            self.assertFalse(os.path.lexists(os.path.join(root, ".local/bin/herdr-task")))
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_web_pack_installs_another_machine(self):
        """Serve from: what `skepr web install-on` sends (pack) installs web-only from itself, the installed folder
        is a whole source to send on again, and uninstall puts back the helper it replaced."""
        if not os.path.isfile(os.path.join(ROOT, "web", "dist", "index.html")):
            self.skipTest("the web app isn't built in this checkout")
        import io
        import tarfile
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        root, src = tempfile.mkdtemp(prefix="skepr-there-"), tempfile.mkdtemp(prefix="skepr-src-")
        try:
            tarfile.open(fileobj=io.BytesIO(sh.pack(ROOT))).extractall(src)
            os.makedirs(os.path.join(root, ".local/bin"))
            with open(os.path.join(root, ".local/bin/herdr-task"), "w") as f:
                f.write("#!/bin/sh\necho the old one\n")
            run("install", "--web", "--root", root, "--source", src, "--yes", "--force")
            share = os.path.join(root, ".local/share/skepr")
            for f in ("install.sh", "bin/skepr", "templates/worker.md", "web/dist/index.html", "service/serve-from.ts", "core/host.js",
                      "mods/artifacts/ARTIFACTS.md"):
                self.assertTrue(os.path.isfile(os.path.join(share, f)), f)
            names = lambda b: sorted(tarfile.open(fileobj=io.BytesIO(b)).getnames())
            self.assertEqual(names(sh.pack(share)), names(sh.pack(ROOT)))
            run("uninstall", "--root", root)
            self.assertEqual(open(os.path.join(root, ".local/bin/herdr-task")).read(), "#!/bin/sh\necho the old one\n")
        finally:
            shutil.rmtree(root, ignore_errors=True)
            shutil.rmtree(src, ignore_errors=True)

    def test_update_waits_for_a_voice_call(self):
        """SHEP-173: ElevenLabs' records showed calls cut (1006) a minute after each release: the update restarted the
        service under them. A call on: the unit stays, nothing restarts, and the service is told to start again once
        the call ends (restart-when-free). No call: it restarts as before."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        root = tempfile.mkdtemp(prefix="skepr-call-")
        ran = []
        saved = (sh.bun_path, sh.has_unit, sh.calls_on, sh.subprocess.run, sh.service_answers)
        try:
            sh.bun_path = lambda: "/usr/bin/bun"
            sh.has_unit = lambda r: True
            sh.service_answers = lambda r: (True, 7788)
            sh.subprocess.run = lambda argv, **k: ran.append(argv) or subprocess.CompletedProcess(argv, 0, b"", b"")
            r = sh.Run(root, False)
            rel, text = sh.unit_text(root, "/usr/bin/bun", None)
            os.makedirs(os.path.dirname(r.p(rel)), exist_ok=True)
            with open(r.p(rel), "w") as f:
                f.write(text)
            marker = sh.service_file(root, "restart-when-free")
            sh.calls_on = lambda r: 1
            sh.install_service(r, {}, True)
            self.assertEqual(ran, [])
            self.assertTrue(os.path.isfile(marker))
            self.assertTrue(any("voice call" in n for n in r.notes))
            os.remove(marker)
            sh.calls_on = lambda r: 0
            sh.install_service(sh.Run(root, False), {}, True)
            self.assertTrue(ran)
            self.assertFalse(os.path.exists(marker))
        finally:
            sh.bun_path, sh.has_unit, sh.calls_on, sh.subprocess.run, sh.service_answers = saved
            shutil.rmtree(root, ignore_errors=True)

    def test_linked_unit_is_left_alone(self):
        """GitHub #1048: a Nix home-manager unit is a link into /nix/store. An update leaves it a link (no file written,
        none recorded, so uninstall never takes it), restarts the service without enabling it, and says so."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        if sys.platform == "darwin":
            self.skipTest("a systemd unit")
        root = tempfile.mkdtemp(prefix="skepr-nix-")
        ran = []
        saved = (sh.bun_path, sh.calls_on, sh.subprocess.run, sh.service_answers)
        try:
            sh.bun_path = lambda: "/usr/bin/bun"
            sh.calls_on = lambda r: 0
            sh.service_answers = lambda r: (True, 7788)
            sh.subprocess.run = lambda argv, **k: ran.append(argv) or subprocess.CompletedProcess(argv, 0, b"", b"")
            store = os.path.join(root, "store-unit.service")   # stands in for /nix/store/<hash>-skepr.service
            with open(store, "w") as f:
                f.write("[Service]\nExecStart=nix's own\n")
            unit = os.path.join(root, sh.UNIT)
            os.makedirs(os.path.dirname(unit))
            os.symlink(store, unit)
            r, rec = sh.Run(root, False), {"files": {sh.UNIT: "an older sha"}}
            sh.install_service(r, rec, True)
            self.assertTrue(os.path.islink(unit))
            self.assertEqual(open(store).read(), "[Service]\nExecStart=nix's own\n")
            self.assertNotIn(sh.UNIT, rec["files"])
            self.assertTrue(any("links to " + store in n and "left as it is" in n for n in r.notes), r.notes)
            self.assertIn(["systemctl", "--user", "restart", "skepr.service"], ran)
            self.assertNotIn(["systemctl", "--user", "enable", "skepr.service"], ran)
            # a plain unit (ours) is still written and recorded as before
            os.remove(unit)
            r, rec, ran[:] = sh.Run(root, False), {}, []
            sh.install_service(r, rec, True)
            self.assertFalse(os.path.islink(unit))
            self.assertIn(sh.UNIT, rec["files"])
            self.assertIn(["systemctl", "--user", "enable", "skepr.service"], ran)
        finally:
            sh.bun_path, sh.calls_on, sh.subprocess.run, sh.service_answers = saved
            shutil.rmtree(root, ignore_errors=True)

    def test_no_systemd_finishes_and_says_how_to_start_it(self):
        """SF-266: on a Linux without systemd (a container) the install died on the missing systemctl with a traceback,
        before its record was written: doctor and uninstall then said Skepr isn't installed."""
        from importlib.machinery import SourceFileLoader
        if sys.platform == "darwin":
            self.skipTest("a systemd unit")
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        root = tempfile.mkdtemp(prefix="skepr-nosystemd-")
        saved = (sh.bun_path, sh.subprocess.run, sh.service_answers)

        def none(argv, **k):
            if argv[0] == "systemctl":
                raise FileNotFoundError(2, "No such file or directory", "systemctl")
            return subprocess.CompletedProcess(argv, 0, b"", b"")
        try:
            sh.bun_path = lambda: "/usr/bin/bun"
            sh.subprocess.run = none
            sh.service_answers = lambda r: (False, "not started")
            r = sh.Run(root, False)
            self.assertIsNone(sh.install_service(r, {"port": 7799}, True))
            self.assertIn("systemd doesn't run for your user here", r.notes[-1])
            self.assertIn(f"`SKEPR_PORT=7799 /usr/bin/bun {root}/.local/share/skepr/service/main.ts`", r.notes[-1])
            # one the person started: an update can't restart it
            sh.service_answers = lambda r: (True, 7799)
            r = sh.Run(root, False)
            self.assertIsNone(sh.install_service(r, {"port": 7799}, True))
            self.assertIn("stop it and start it again", r.notes[-1])
        finally:
            sh.bun_path, sh.subprocess.run, sh.service_answers = saved
            shutil.rmtree(root, ignore_errors=True)

    def test_bun_failing_says_why(self):
        """SF-266: Bun's installer needs unzip, which a plain Ubuntu lacks; the install only said "Bun isn't installed"."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        saved = (sh.bun_path, sh.subprocess.run, sh.web_stale)
        try:
            sh.bun_path, sh.web_stale = (lambda: None), (lambda src: "isn't built")
            sh.subprocess.run = lambda argv, **k: subprocess.CompletedProcess(
                argv, 1, "", "\x1b[0;31merror\x1b[0m: unzip is required to install bun\n")
            with self.assertRaises(sh.Stop) as e:
                sh.build_web(sh.Run(self.root, False), ROOT, True, sh.argparse.Namespace(force=False))
            self.assertIn("its installer stopped: unzip is required to install bun", str(e.exception))
        finally:
            sh.bun_path, sh.subprocess.run, sh.web_stale = saved

    def test_unit_path_has_hc(self):
        """GitHub #1048: the unit's PATH holds the folder hc was found in, wherever that is (a Nix profile, not
        ~/.local/bin); a tool linked into the Nix store goes on by its profile's folder, which outlives an upgrade."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        tmp = tempfile.mkdtemp(prefix="skepr-path-")
        old = os.environ["PATH"]
        try:
            prof = os.path.join(tmp, "profile", "bin")
            os.makedirs(prof)
            with open(os.path.join(prof, "hc"), "w") as f:
                f.write("#!/bin/sh\n")
            os.chmod(os.path.join(prof, "hc"), 0o755)
            os.environ["PATH"] = prof + os.pathsep + old
            rel, text = sh.unit_text(tmp, "/usr/bin/bun", None)
            path = next(l for l in text.splitlines() if "PATH" in l)
            self.assertIn(prof, path)
            self.assertEqual(sh.tool_dir("hc", "/home/u/.nix-profile/bin/hc"), "/home/u/.nix-profile/bin")
        finally:
            os.environ["PATH"] = old
            shutil.rmtree(tmp, ignore_errors=True)

    def test_update_web_only(self):
        """A web-only install updates web only (the record says so), and doctor says how; one whose source is gone says
        that instead of updating from itself."""
        import io
        import tarfile
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        root, src = tempfile.mkdtemp(prefix="skepr-web-"), tempfile.mkdtemp(prefix="skepr-src-")
        try:
            run("install", "--web", "--root", root, "--yes", "--force")
            share = os.path.join(root, ".local/share/skepr")
            os.remove(os.path.join(share, "service/main.ts"))
            out = run("update", "--root", root, "--yes", "--force").stdout
            self.assertIn("web-only update", out)
            self.assertTrue(os.path.isfile(os.path.join(share, "service/main.ts")))
            self.assertFalse(os.path.exists(os.path.join(root, APP)), "a web-only update doesn't install the layout")
            self.assertIn("to update:", run("doctor", "--root", root).stdout)
            self.assertIn("skepr update", run("doctor", "--root", root).stdout)
            # installed from a copy that's gone since: no update from the installed folder itself
            tarfile.open(fileobj=io.BytesIO(sh.pack(ROOT))).extractall(src)
            run("install", "--web", "--root", root, "--source", src, "--yes", "--force")
            shutil.rmtree(src)
            p = run("update", "--root", root, "--yes", "--force", ok=False)
            self.assertEqual(p.returncode, 1)
            self.assertIn("is gone", p.stderr)
            self.assertIn("is gone", run("doctor", "--root", root).stdout)
        finally:
            shutil.rmtree(root, ignore_errors=True)
            shutil.rmtree(src, ignore_errors=True)

    def test_web_only_update_retires_what_it_no_longer_ships(self):
        """The web-only install retires its files the same way: a template an older release shipped goes, and a changed
        one is backed up and said; the record forgets it."""
        src = tempfile.mkdtemp(prefix="skepr-src-")
        root = tempfile.mkdtemp(prefix="skepr-web-")
        try:
            old = os.path.join(src, "old")
            shutil.copytree(ROOT, old, ignore=shutil.ignore_patterns(".git", "node_modules"))
            with open(os.path.join(old, "templates", "retired.md"), "w") as f:
                f.write("# retired\n")
            run("install", "--web", "--root", root, "--source", old, "--yes", "--force")
            tpl = os.path.join(root, ".config/herdr-core/templates/retired.md")
            self.assertTrue(os.path.isfile(tpl))
            with open(tpl, "a") as f:
                f.write("mine\n")
            up = run("update", "--web", "--root", root, "--yes", "--force", "--source", ROOT).stdout
            self.assertFalse(os.path.exists(tpl))
            backup = re.search(r"templates/retired\.md: Skepr no longer ships it; your changed copy is in (\S+)", up).group(1)
            with open(backup) as f:
                self.assertTrue(f.read().endswith("mine\n"))
            rec = json.load(open(os.path.join(root, ".local/share/skepr/installed.json")))
            self.assertNotIn(".config/herdr-core/templates/retired.md", rec["files"])
            self.assertIn("service/main.ts", " ".join(rec["files"]))
        finally:
            shutil.rmtree(src, ignore_errors=True)
            shutil.rmtree(root, ignore_errors=True)

    def in_step(self, *web):
        """SF-231: a person's edited role instruction is kept with Skepr's beside it (.new); once they take that one over,
        or their own already says the same, it is Skepr's again: the next release updates it and leaves no .new."""
        src, root = tempfile.mkdtemp(prefix="skepr-src-"), self.root
        self.addCleanup(shutil.rmtree, src, True)
        s = os.path.join(src, "s")
        shutil.copytree(ROOT, s, ignore=shutil.ignore_patterns(".git", "node_modules"))
        tpl = os.path.join(root, ".config/herdr-core/templates")
        texts = {}

        def release(n):
            for f in ("worker.md", "reviewer.md"):
                with open(os.path.join(s, "templates", f), "a") as fh:
                    fh.write(f"release {n}\n")
                with open(os.path.join(s, "templates", f)) as fh:
                    texts[f] = fh.read()
            return run("update", *web, "--root", root, "--source", s, "--yes", "--force").stdout

        def got(f):
            with open(os.path.join(tpl, f)) as fh:
                return fh.read()

        def put(f, text):
            with open(os.path.join(tpl, f), "w") as fh:
                fh.write(text)
        run("install", *web, "--root", root, "--source", s, "--yes", "--force")
        mine = {f: got(f) + "my own rule\n" for f in ("worker.md", "reviewer.md")}
        for f in mine:
            put(f, mine[f])
        out = release(1)
        for f in mine:
            self.assertEqual(got(f), mine[f], "the person's stays")
            self.assertEqual(got(f + ".new"), texts[f])
            self.assertIn(f"kept your .config/herdr-core/templates/{f}; Skepr's is beside it", out)
            self.assertIn(f"{f}.new: merge it in", run("doctor", "--root", root, ok=False).stdout)
        # worker.md: they move the .new over theirs. reviewer.md: they copy it, and the .new stays.
        os.replace(os.path.join(tpl, "worker.md.new"), os.path.join(tpl, "worker.md"))
        put("reviewer.md", got("reviewer.md.new"))
        self.assertNotIn("changed since install", run("doctor", "--root", root, ok=False).stdout)
        out = release(2)
        for f in mine:
            self.assertEqual(got(f), texts[f], "taken over: the next release updates it")
            self.assertFalse(os.path.exists(os.path.join(tpl, f + ".new")))
        self.assertNotIn("kept your .config", out)
        self.assertIn("reviewer.md.new beside it is removed", out)
        # Edited again, then the release says the very same: nothing to merge. The person wrote in the other's .new:
        # that one is kept in the backup folder.
        for f in mine:
            put(f, texts[f] + "release 4\n")
        release(3)
        self.assertTrue(os.path.exists(os.path.join(tpl, "worker.md.new")))
        with open(os.path.join(tpl, "reviewer.md.new"), "a") as fh:
            fh.write("my notes\n")
        for f in mine:
            put(f, texts[f] + "release 4\n")
        out = release(4)
        for f in mine:
            self.assertEqual(got(f), texts[f])
            self.assertFalse(os.path.exists(os.path.join(tpl, f + ".new")))
        with open(re.search(r"reviewer\.md\.new beside it is moved to (\S+)", out).group(1)) as fh:
            self.assertTrue(fh.read().endswith("my notes\n"))
        release(5)
        for f in mine:
            self.assertEqual(got(f), texts[f], "in step from then on")
        # An edit after that is the person's again.
        put("worker.md", "mine\n")
        release(6)
        self.assertEqual(got("worker.md"), "mine\n")
        self.assertEqual(got("worker.md.new"), texts["worker.md"])
        self.assertEqual(got("reviewer.md"), texts["reviewer.md"])
        # Uninstall: what they took over goes as Skepr's, their own stays.
        put("reviewer.md", "mine\n")
        release(7)
        os.replace(os.path.join(tpl, "reviewer.md.new"), os.path.join(tpl, "reviewer.md"))
        run("uninstall", "--root", root)
        self.assertFalse(os.path.exists(os.path.join(tpl, "reviewer.md")))
        self.assertEqual(got("worker.md"), "mine\n")

    def test_a_template_taken_over_is_in_step(self):
        self.in_step()

    def test_a_template_taken_over_is_in_step_web_only(self):
        self.in_step("--web")

    def test_update_runs_the_new_installer(self):
        """`skepr update` is the installed (old) copy: after a release it hands over to the source's installer, so
        one run records the new version (SHEP-28 had to run it twice)."""
        src = tempfile.mkdtemp(prefix="skepr-src-")
        try:
            s = os.path.join(src, "s")
            shutil.copytree(ROOT, s, ignore=shutil.ignore_patterns(".git", "node_modules"))
            run("install", "--root", self.root, "--source", s, "--yes")
            installed = self.p(APP, "bin/skepr")
            self.assertTrue(os.path.isfile(installed))
            # the release: a new version in the source, the installed copy still the old one
            new = os.path.join(s, "bin/skepr")
            with open(new) as f:
                text = f.read()
            with open(new, "w") as f:
                f.write(re.sub(r'^VERSION = "[^"]*"', 'VERSION = "9.9.9"', text, count=1, flags=re.M))
            p = subprocess.run([sys.executable, installed, "update", "--root", self.root, "--yes", "--no-build"],
                               capture_output=True, text=True, stdin=subprocess.DEVNULL)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertIn("Skepr 9.9.9 update", p.stdout)
            self.assertEqual(json.load(open(self.p(APP, "data/skepr/installed.json")))["version"], "9.9.9")
            # now the same installer: it runs itself
            p = subprocess.run([sys.executable, installed, "update", "--root", self.root, "--yes", "--no-build"],
                               capture_output=True, text=True, stdin=subprocess.DEVNULL)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertNotIn("runs it", p.stdout)
        finally:
            shutil.rmtree(src, ignore_errors=True)

    def test_update_needs_an_install(self):
        p = run("update", "--root", self.root, "--yes", ok=False)
        self.assertEqual(p.returncode, 1)
        self.assertIn("isn't installed", p.stderr)

    def test_web_stale(self):
        """When the installer builds the web app: missing, or older than anything it's built from (not its outputs);
        a source without web/src (an installed folder) never."""
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        src = tempfile.mkdtemp(prefix="skepr-stale-")
        try:
            def put(rel, t):
                os.makedirs(os.path.dirname(os.path.join(src, rel)), exist_ok=True)
                open(os.path.join(src, rel), "w").close()
                os.utime(os.path.join(src, rel), (t, t))
            self.assertIsNone(sh.web_stale(src))
            put("web/src/App.tsx", 100)
            put("core/host.js", 100)
            put("package.json", 100)
            self.assertEqual(sh.web_stale(src), "isn't built")
            put("web/dist/index.html", 200)
            put("web/generated/client-plugins.ts", 300)
            put("web/node_modules/x.js", 300)
            self.assertIsNone(sh.web_stale(src))
            put("core/host.js", 300)
            self.assertEqual(sh.web_stale(src), "is older than core/host.js")
            put("core/host.js", 100)
            put("package.json", 300)
            self.assertEqual(sh.web_stale(src), "is older than package.json")
        finally:
            shutil.rmtree(src, ignore_errors=True)

    @unittest.skipUnless(CI or os.environ.get("SKEPR_FRESH_CLONE") == "1",
                         "on CI (or SKEPR_FRESH_CLONE=1): it downloads the web app's packages and builds it")
    def test_fresh_clone_builds_the_web_app(self):
        """A fresh clone (what git has, no web/dist, no node_modules) installs into a scratch root with a working page:
        the installer builds the web app, and every file the page loads is there."""
        import threading
        import urllib.request
        from functools import partial
        from html.parser import HTMLParser
        from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
        clone, root = tempfile.mkdtemp(prefix="skepr-clone-"), tempfile.mkdtemp(prefix="skepr-root-")
        try:
            # a clone's files: what git tracks, and what it would (new files not committed yet), never what it ignores
            names = subprocess.run(["git", "-C", ROOT, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                                   capture_output=True, text=True, check=True).stdout.split("\0")
            for n in filter(None, names):
                if os.path.isfile(os.path.join(ROOT, n)):
                    os.makedirs(os.path.dirname(os.path.join(clone, n)), exist_ok=True)
                    shutil.copy2(os.path.join(ROOT, n), os.path.join(clone, n))
            self.assertFalse(os.path.exists(os.path.join(clone, "web/dist")))
            p = subprocess.run(["sh", os.path.join(clone, "install.sh"), "--root", root, "--yes"],
                               capture_output=True, text=True, stdin=subprocess.DEVNULL)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertIn("the web app isn't built: building it", p.stdout)
            self.assertNotIn("serves no page", p.stdout)
            dist = os.path.join(root, ".local/share/skepr/web/dist")

            class Refs(HTMLParser):
                found = []

                def handle_starttag(self, tag, attrs):
                    a = dict(attrs)
                    for k in ("src", "href"):
                        if a.get(k) and not a[k].startswith(("http:", "https:", "data:", "#")):
                            self.found.append(a[k])
            # served as the service serves it, under a path (relative base): the page and every file it loads
            srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=dist))
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                base = f"http://127.0.0.1:{srv.server_port}/"
                page = urllib.request.urlopen(base).read().decode()
                self.assertIn('id="root"', page)
                refs = Refs()
                refs.feed(page)
                self.assertTrue(any(r.endswith(".js") for r in refs.found), refs.found)
                for ref in refs.found:
                    with urllib.request.urlopen(base + ref.lstrip("./")) as r:
                        self.assertEqual(r.status, 200, ref)
                        self.assertTrue(r.read(), ref)
            finally:
                srv.shutdown()
                srv.server_close()
            # and again: nothing to build now
            p = subprocess.run(["sh", os.path.join(clone, "install.sh"), "--root", root, "--yes"],
                               capture_output=True, text=True, stdin=subprocess.DEVNULL)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertNotIn("building it", p.stdout)
        finally:
            shutil.rmtree(clone, ignore_errors=True)
            shutil.rmtree(root, ignore_errors=True)

    def test_clash_refuses_then_adopt(self):
        own = self.p(APP, "mods/jump")
        os.makedirs(own)
        with open(os.path.join(own, "main.js"), "w") as f:
            f.write("// someone's own jump\n")
        p = run("install", "--root", self.root, "--yes", ok=False)
        self.assertEqual(p.returncode, 1)
        self.assertIn("mods/jump/main.js", p.stderr)
        self.assertFalse(os.path.exists(self.p(APP, "mods/tasks")), "nothing is written on a clash")
        run("install", "--root", self.root, "--yes", "--adopt")
        backups = os.listdir(self.p(APP, ".skepr-backup"))
        self.assertEqual(len(backups), 1)
        saved = self.p(APP, ".skepr-backup", backups[0], APP, "mods/jump/main.js")
        self.assertEqual(open(saved).read(), "// someone's own jump\n")
        run("uninstall", "--root", self.root)
        self.assertEqual(open(self.p(APP, "mods/jump/main.js")).read(), "// someone's own jump\n")

    def test_a_layout_an_uninstall_kept_goes_on_as_yours(self):
        """SF-266: a layout the person changed stays at an uninstall; the next install then refused it as someone else's."""
        rel = self.p(APP, "layouts/skepr.json")
        run("install", "--root", self.root, "--yes")
        with open(rel) as f:
            d = json.load(f)

        def wide(n):
            if isinstance(n, dict):
                if n.get("id") == "sidebar":
                    n["size"] = 333
                if n.get("id") == "status":
                    n["hidden"] = False   # shown again, after the look hid it
                n = list(n.values())
            for x in n if isinstance(n, list) else []:
                wide(x)
        wide(d)
        with open(rel, "w") as f:
            json.dump(d, f)
        self.assertIn("layouts/skepr.json", run("uninstall", "--root", self.root).stdout)
        # refused over another file: --adopt, which it names, would take the layout too
        other = self.p(APP, "mods/chat/main.js")
        os.makedirs(os.path.dirname(other), exist_ok=True)
        with open(other, "w") as f:
            f.write("mine\n")
        self.assertIn("--adopt also replaces your changed .config/herdr-app/layouts/skepr.json",
                      run("install", "--root", self.root, "--yes", ok=False).stderr)
        shutil.rmtree(os.path.dirname(other))
        run("install", "--root", self.root, "--yes")
        with open(rel) as f:
            now = json.load(f)
        self.assertEqual(now, d, "every value they set stays, those the look once changed too")
        self.assertFalse(os.path.exists(rel + ".new"))
        self.assertIn("whole", run("doctor", "--root", self.root).stdout)
        self.assertIn("kept (changed or yours): .config/herdr-app/layouts/skepr.json", run("uninstall", "--root", self.root).stdout)
        # --adopt takes Skepr's instead, theirs in the backup folder
        run("install", "--root", self.root, "--yes", "--adopt")
        with open(rel) as f:
            self.assertNotIn('"size": 333', f.read())
        run("uninstall", "--root", self.root)
        # one of the person's own by that name is still theirs: refused
        with open(rel, "w") as f:
            f.write('{"name": "Skepr", "root": {"id": "mine", "type": "block", "content": {"mod": "mine"}}}')
        self.assertIn("layouts/skepr.json", run("install", "--root", self.root, "--yes", ok=False).stderr)

    def test_fresh_root(self):
        # A brand-new home: no Herdr folder, no mods/, no .local/bin yet.
        root = tempfile.mkdtemp(prefix="skepr-fresh-")
        try:
            self.assertNotIn("would move", run("install", "--root", root, "--yes", "--dry-run").stdout, "nothing to move on a new machine")
            run("install", "--root", root, "--yes")
            self.assertTrue(os.path.isfile(os.path.join(root, APP, "mods/tasks/mod.json")))
            self.assertTrue(os.path.islink(os.path.join(root, ".local/bin/skepr")))
            self.assertIn("whole", run("doctor", "--root", root).stdout)
            run("uninstall", "--root", root)
            self.assertFalse(os.path.exists(os.path.join(root, APP, "mods/tasks")))
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_dry_run_writes_nothing(self):
        run("install", "--root", self.root, "--dry-run")
        self.assertEqual(tree(self.root), self.before)


class LayoutBrandRow(unittest.TestCase):
    """#1032: the sidebar's top row (layout block "brand") is Skepr's own, with the voice call button beside Search.
    A layout from before, which the person's sizes made their own (kept on update), gets only that block changed."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP))
        self.src = tempfile.mkdtemp(prefix="skepr-src-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.rmtree(self.src, ignore_errors=True)

    @staticmethod
    def brand(d):
        return next(c for c in d["children"][0]["children"] if c["id"] == "brand")

    def test_the_shipped_layout_uses_skeprs_brand_row(self):
        d = json.load(open(os.path.join(ROOT, "layouts", "skepr.json")))
        self.assertEqual(self.brand(d)["content"]["mod"], "workspace-chrome-skepr")

    def test_an_older_layout_the_person_resized_gets_only_its_brand_row_moved(self):
        old = os.path.join(self.src, "s")
        shutil.copytree(ROOT, old, ignore=shutil.ignore_patterns(".git", "node_modules"))
        lay = os.path.join(old, "layouts", "skepr.json")
        d = json.load(open(lay))
        self.brand(d)["content"]["mod"] = "workspace-chrome"
        with open(lay, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        run("install", "--root", self.root, "--yes", "--source", old)
        mine = os.path.join(self.root, APP, "layouts", "skepr.json")
        d = json.load(open(mine))
        d["children"][0]["size"] = {"px": 312}
        with open(mine, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        up = run("update", "--root", self.root, "--source", ROOT).stdout
        d = json.load(open(mine))
        self.assertEqual(self.brand(d)["content"]["mod"], "workspace-chrome-skepr")
        self.assertEqual(d["children"][0]["size"], {"px": 312}, "the person's sidebar width stays")
        self.assertIn("the voice call button beside Search", up)
        self.assertFalse(os.path.exists(mine + ".new"), "nothing left to merge")
        # Again: nothing more to move.
        again = run("update", "--root", self.root, "--source", ROOT).stdout
        self.assertNotIn("the voice call button beside Search", again)


class CloseAndNewSpaceKeysGlobal(unittest.TestCase):
    """B7 (SF-22, cause 2): Ctrl+Shift+W and Ctrl+Shift+N moved from the layout sections to
    global. An update adds them to global when free and keeps the person's own key there; the installer has no moved-key
    mechanism, so the old layout entries stay (harmless: the same command) and uninstall still takes every one of ours out."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP))
        self.keys = os.path.join(self.root, APP, "keys.json")
        self.rec = os.path.join(self.root, APP, "data/skepr/installed.json")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def as_before_the_move(self):
        """Turns a fresh install into one made before SF-22: the two keys under the layout's section, not in global."""
        keys, rec = json.load(open(self.keys)), json.load(open(self.rec))
        for k in ("ctrl-shift-w", "ctrl-shift-n"):
            value = keys["global"].pop(k)
            del rec["keys"][f"global {k}"]
            keys["layout:skepr"][k] = value
            rec["keys"][f"layout:skepr {k}"] = {"value": value, "was": None, "added": True}
        for path, d in ((self.keys, keys), (self.rec, rec)):
            with open(path, "w") as f:
                json.dump(d, f, indent=2)

    def test_update_adds_them_to_global_keeps_the_old_layout_entries_and_uninstall_takes_all_out(self):
        run("install", "--root", self.root, "--yes")
        self.as_before_the_move()
        run("update", "--root", self.root, "--source", ROOT, "--yes")
        keys = json.load(open(self.keys))
        self.assertEqual((keys["global"]["ctrl-shift-w"], keys["global"]["ctrl-shift-n"]), ("tabs-tasks.close", "tabs-tasks.newspace"))
        self.assertEqual(keys["layout:skepr"]["ctrl-shift-w"], "tabs-tasks.close", "an old entry stays")
        self.assertEqual(keys["layout:skepr"]["f2"], "tabs-tasks.rename-tab", "F2 stays in the layout section")
        run("uninstall", "--root", self.root)
        left = json.load(open(self.keys)) if os.path.exists(self.keys) else {}
        for ctx in ("global", "layout:skepr"):
            self.assertNotIn("ctrl-shift-w", left.get(ctx, {}), ctx)
            self.assertNotIn("ctrl-shift-n", left.get(ctx, {}), ctx)

    def test_a_global_key_the_person_set_is_kept(self):
        with open(self.keys, "w") as f:
            json.dump({"global": {"ctrl-shift-n": "mine.new"}}, f)
        out = run("install", "--root", self.root, "--yes").stdout
        keys = json.load(open(self.keys))
        self.assertEqual(keys["global"]["ctrl-shift-n"], "mine.new", "the person's key stays (no terminal to ask in)")
        self.assertEqual(keys["global"]["ctrl-shift-w"], "tabs-tasks.close", "a free one is added")
        self.assertIn("kept your key global ctrl-shift-n", out)
        run("uninstall", "--root", self.root)
        self.assertEqual(json.load(open(self.keys))["global"]["ctrl-shift-n"], "mine.new")


class ProjectsLayout(unittest.TestCase):
    """The layout with the projects panel (M3.4; the only one since SF-232) is installed with its keys, and a copy the person
    changed stays on update. The two layouts becoming one: test_one_layout.py."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP))

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_installed_with_its_f_keys_the_two_global_keys_and_a_changed_copy_is_kept(self):
        run("install", "--root", self.root, "--yes")
        mine = os.path.join(self.root, APP, "layouts", "skepr.json")
        d = json.load(open(mine))
        sidebar = d["children"][0]["children"][1]["children"][0]
        self.assertEqual((sidebar["id"], sidebar["content"]["mod"]), ("spaces", "projects-sidebar"))
        keys = json.load(open(os.path.join(self.root, APP, "keys.json")))
        # Ctrl+Alt+0..9 (SF-31, the project scope, SB-52) and Alt+0 (SF-223, the project's lead) beside the F keys
        scope = {"alt-0": "tabs-tasks.lead", **{f"ctrl-alt-{n}": f"projects-sidebar.scope-{n}" for n in range(10)}}
        # Alt+Down and Alt+Up go by the list as the sidebar draws it (SF-241); Herdr's own stay the global ones, for other layouts
        walk = {"alt-down": "tabs-tasks.space-next", "alt-up": "tabs-tasks.space-prev"}
        self.assertEqual(keys["layout:skepr"], {"f2": "tabs-tasks.rename-tab", "shift-f2": "tabs-tasks.rename-space", **walk, **scope})
        self.assertEqual((keys["global"]["alt-down"], keys["global"]["alt-up"]), ("space.next", "space.prev"))
        # B7 (SF-22): Ctrl+Shift+W and Ctrl+Shift+N are global, as a layout: Ctrl+Shift+letter key isn't applied.
        self.assertEqual((keys["global"]["ctrl-shift-w"], keys["global"]["ctrl-shift-n"]), ("tabs-tasks.close", "tabs-tasks.newspace"))
        d["children"][0]["size"] = {"px": 333}
        with open(mine, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        run("update", "--root", self.root, "--source", ROOT)
        self.assertEqual(json.load(open(mine))["children"][0]["size"], {"px": 333}, "the person's size stays")
        run("uninstall", "--root", self.root)
        keys = json.load(open(os.path.join(self.root, APP, "keys.json"))) if os.path.exists(os.path.join(self.root, APP, "keys.json")) else {}
        self.assertNotIn("layout:skepr", keys)


class NextSpaceKeys(unittest.TestCase):
    """SF-241: the skepr layout's Alt+Down and Alt+Up, which would hide a key of the person's own set in "global".
    SF-279: Alt+Shift+Down and Up are "global" ourselves, so the person's own there is kept."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP))

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_a_key_the_person_bound_otherwise_is_not_hidden_by_the_layout_s(self):
        with open(os.path.join(self.root, APP, "keys.json"), "w") as f:
            json.dump({"global": {"alt-down": "mine.down"}}, f)
        run("install", "--root", self.root, "--yes")
        keys = json.load(open(os.path.join(self.root, APP, "keys.json")))
        self.assertEqual(keys["global"]["alt-down"], "mine.down")
        self.assertNotIn("alt-down", keys["layout:skepr"])
        self.assertEqual(keys["layout:skepr"]["alt-up"], "tabs-tasks.space-prev")

    def test_an_alt_shift_key_of_the_person_s_own_is_neither_replaced_nor_hidden(self):
        path = os.path.join(self.root, APP, "keys.json")
        with open(path, "w") as f:
            json.dump({"global": {"alt-shift-up": "mine.up"}}, f)
        run("install", "--root", self.root, "--yes")
        keys = json.load(open(path))
        self.assertEqual((keys["global"]["alt-shift-up"], keys["global"]["alt-shift-down"]), ("mine.up", "tabs-tasks.session-next"))
        self.assertNotIn("alt-shift-up", keys["layout:skepr"])

    def test_an_update_takes_ours_out_once_the_person_binds_the_key_in_global(self):
        path = os.path.join(self.root, APP, "keys.json")
        run("install", "--root", self.root, "--yes")
        keys = json.load(open(path))
        keys["global"]["alt-down"] = "mine.down"
        with open(path, "w") as f:
            json.dump(keys, f)
        run("install", "--root", self.root, "--yes")
        keys = json.load(open(path))
        self.assertEqual(keys["global"]["alt-down"], "mine.down")
        self.assertNotIn("alt-down", keys["layout:skepr"])
        self.assertEqual(keys["layout:skepr"]["alt-up"], "tabs-tasks.space-prev")


class ProjectsLayoutLists(unittest.TestCase):
    """SF-19: the layout draws projects-sidebar's lists view. A copy installed before, which the person's sizes made
    their own (kept on update), gets "view": "lists" on its spaces block, and only that; a view of their own stays."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP))
        self.src = tempfile.mkdtemp(prefix="skepr-src-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.rmtree(self.src, ignore_errors=True)

    @staticmethod
    def spaces(d):
        return d["children"][0]["children"][1]["children"][0]

    def kept_copy(self, props):
        """Install from a source whose layout has the given spaces props (None: none, as before SF-19), then resize it."""
        old = os.path.join(self.src, "s")
        shutil.copytree(ROOT, old, ignore=shutil.ignore_patterns(".git", "node_modules"))
        lay = os.path.join(old, "layouts", "skepr.json")
        d = json.load(open(lay))
        if props is None:
            self.spaces(d)["content"].pop("props", None)
        else:
            self.spaces(d)["content"]["props"] = props
        with open(lay, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        run("install", "--root", self.root, "--yes", "--source", old)
        mine = os.path.join(self.root, APP, "layouts", "skepr.json")
        d = json.load(open(mine))
        d["children"][0]["size"] = {"px": 321}
        with open(mine, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        return mine, d

    def test_the_shipped_layout_names_the_lists_view(self):
        d = json.load(open(os.path.join(ROOT, "layouts", "skepr.json")))
        self.assertEqual(self.spaces(d)["content"], {"mod": "projects-sidebar", "props": {"view": "lists"}})

    def test_a_kept_copy_without_a_view_gets_lists_and_nothing_else(self):
        mine, before = self.kept_copy(None)
        up = run("update", "--root", self.root, "--source", ROOT).stdout
        after = json.load(open(mine))
        self.assertEqual(self.spaces(after)["content"], {"mod": "projects-sidebar", "props": {"view": "lists"}})
        self.spaces(before)["content"]["props"] = {"view": "lists"}
        self.assertEqual(after, before, "only the spaces block changed; the person's sidebar width stays")
        self.assertIn("the sidebar shows each space's sessions under it", up)
        self.assertFalse(os.path.exists(mine + ".new"), "nothing left to merge")
        again = run("update", "--root", self.root, "--source", ROOT).stdout
        self.assertNotIn("the sidebar shows each space's sessions under it", again)
        self.assertEqual(json.load(open(mine)), after)

    def test_a_view_the_person_picked_stays(self):
        mine, before = self.kept_copy({"view": "agents"})
        up = run("update", "--root", self.root, "--source", ROOT).stdout
        self.assertEqual(json.load(open(mine)), before)
        self.assertNotIn("the sidebar shows each space's sessions under it", up)

    def test_only_that_block_of_that_layout_and_mod(self):
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        block = lambda mod, **c: json.dumps({"children": [{"id": "spaces", "content": dict(mod=mod, **c)}]})
        self.assertEqual(sh.move_layout_blocks(block("spaces-chat"), "skepr"), (None, []))
        self.assertEqual(sh.move_layout_blocks(block("projects-sidebar"), "main"), (None, []))
        moved, said = sh.move_layout_blocks(block("projects-sidebar", props={"other": 1}), "skepr")
        self.assertEqual(json.loads(moved)["children"][0]["content"]["props"], {"other": 1, "view": "lists"})
        self.assertEqual(len(said), 1)


class ProjectsLayoutFooter(unittest.TestCase):
    """SF-29: the sidebar's footer is one 36 px row. A copy installed before, which the person's sizes
    made their own (kept on update), gets what it lacks and what still has the old shipped value (97 px); a value the
    person picked stays, and another layout is left alone. (The panes' look: test_look_carry.py.)"""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-test-")
        os.makedirs(os.path.join(self.root, APP))
        self.src = tempfile.mkdtemp(prefix="skepr-src-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.rmtree(self.src, ignore_errors=True)

    @staticmethod
    def footer(d):
        return d["children"][0]["children"][2]

    @classmethod
    def before(cls, d):
        """The shipped layout as it was before SF-29."""
        f = cls.footer(d)
        f["size"] = {"px": 97}
        f["content"]["props"].pop("row", None)
        return d

    def kept_copy(self, change=lambda d: d):
        """Install from a source whose layout is the one from before SF-29, then resize it (and change it)."""
        old = os.path.join(self.src, "s")
        shutil.copytree(ROOT, old, ignore=shutil.ignore_patterns(".git", "node_modules"))
        lay = os.path.join(old, "layouts", "skepr.json")
        d = self.before(json.load(open(lay)))
        with open(lay, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        run("install", "--root", self.root, "--yes", "--source", old)
        mine = os.path.join(self.root, APP, "layouts", "skepr.json")
        d = json.load(open(mine))
        d["children"][0]["size"] = {"px": 321}
        change(d)
        with open(mine, "w") as f:
            f.write(json.dumps(d, indent=2) + "\n")
        return mine, d

    def test_the_shipped_layout(self):
        d = json.load(open(os.path.join(ROOT, "layouts", "skepr.json")))
        self.assertEqual(self.footer(d)["size"], {"px": 36})
        self.assertEqual(self.footer(d)["content"], {"mod": "workspace-chrome-skepr", "props": {"footer": True, "row": True}})

    def test_a_kept_copy_gets_the_new_footer_and_nothing_else(self):
        mine, before = self.kept_copy()
        up = run("update", "--root", self.root, "--source", ROOT).stdout
        after = json.load(open(mine))
        self.assertEqual(self.footer(after)["size"], {"px": 36})
        self.assertIs(self.footer(after)["content"]["props"]["row"], True)
        self.footer(before)["size"] = {"px": 36}
        self.footer(before)["content"]["props"]["row"] = True
        self.assertEqual(after, before, "only those settings changed; the person's sidebar width stays")
        self.assertEqual(up.count("the sidebar's footer is one row"), 1, "said once for its two settings")
        again = run("update", "--root", self.root, "--source", ROOT).stdout
        self.assertNotIn("the sidebar's footer is one row", again)
        self.assertEqual(json.load(open(mine)), after)

    def test_values_the_person_picked_stay(self):
        def mine(d):
            self.footer(d)["size"] = {"px": 60}
            self.footer(d)["content"]["props"]["row"] = False
        path, before = self.kept_copy(mine)
        up = run("update", "--root", self.root, "--source", ROOT).stdout
        self.assertEqual(json.load(open(path)), before)
        self.assertNotIn("the sidebar's footer is one row", up)

    def test_moves_only_those_blocks_of_that_layout(self):
        from importlib.machinery import SourceFileLoader
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        foot = {"id": "sidebar-footer", "content": {"mod": "workspace-chrome-skepr", "props": {"footer": True}}, "size": {"px": 97}}
        text = json.dumps({"children": [foot]})
        self.assertEqual(sh.move_layout_blocks(text, "main"), (None, []), "another layout is not touched")
        moved, said = sh.move_layout_blocks(text, "skepr")
        f = json.loads(moved)["children"][0]
        self.assertEqual(f, {"id": "sidebar-footer", "content": {"mod": "workspace-chrome-skepr", "props": {"footer": True, "row": True}},
                             "size": {"px": 36}})
        # A value saved as a float is still the old shipped one.
        fl = json.dumps({"children": [dict(foot, size={"px": 97.0})]})
        self.assertEqual(json.loads(sh.move_layout_blocks(fl, "skepr")[0])["children"][0]["size"]["px"], 36)
        # A footer the person turned back to three rows keeps its height.
        three = json.dumps({"children": [dict(foot, content={"mod": "workspace-chrome-skepr", "props": {"footer": True, "row": False}})]})
        self.assertEqual(sh.move_layout_blocks(three, "skepr"), (None, []))


class AudioTools(unittest.TestCase):
    def test_doctor_names_the_mic_and_speaker_tools_per_platform(self):
        """Linux names pw-record and pw-play; a Mac names Apple's command line tools (swiftc) instead."""
        from importlib.machinery import SourceFileLoader
        from unittest import mock
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        for platform, want, not_want in (("linux", ["pw-record", "pw-play"], "swiftc"), ("darwin", ["swiftc"], "pw-record")):
            with mock.patch.object(sh.sys, "platform", platform), mock.patch.object(sh.shutil, "which", lambda n: None):
                notes = "\n".join(sh.check_tools(False)[1])
            for name in want:
                self.assertIn(f"optional: {name} isn't on the PATH", notes)
            self.assertNotIn(not_want, notes)
            self.assertIn("neither Claude Code nor Codex is on the PATH", notes)
        with mock.patch.object(sh.shutil, "which", lambda n: "/usr/bin/codex" if n == "codex" else None):
            self.assertNotIn("neither Claude Code", "\n".join(sh.check_tools(False)[1]))

    def test_doctor_says_chrome_is_missing(self):
        """SF-266: agent-browser is here and Chrome's download failed: doctor's line said only that it is here."""
        from importlib.machinery import SourceFileLoader
        from unittest import mock
        sh = SourceFileLoader("skepr_cli", SKEPR).load_module()
        said = {"ok": True, "from": "skepr", "version": "0.41.1", "failed": "no Chrome for this machine", "fix": "herdr-browser --install"}
        with mock.patch.object(sh, "browser_helper", lambda root: "hb"), mock.patch.object(sh, "browser_off", lambda root: False), \
                mock.patch.object(sh.subprocess, "run", lambda *a, **k: mock.Mock(stdout=json.dumps(said))):
            self.assertEqual(sh.agent_browser_state("/nowhere"), "agent-browser 0.41.1 for the task browser (Skepr's own copy), but no Chrome "
                             "when last tried: no Chrome for this machine. Then run: herdr-browser --install")


# A stand-in for agent-browser's release binary: says its version, has Chrome once `install` ran (unless told it fails)
FAKE_RELEASE = """#!/bin/sh
case "$1" in
  --version) echo "agent-browser 0.41.1" ;;
  doctor) if [ -f "$HOME/chrome" ]; then s=pass; else s=fail; fi; echo "{\\"checks\\":[{\\"id\\":\\"chrome.installed\\",\\"status\\":\\"$s\\"}]}" ;;
  install) if [ -n "$FAKE_CHROME_FAILS" ]; then echo "Chrome CDN unreachable" >&2; exit 1; fi; : > "$HOME/chrome" ;;
  *) echo "mine $*" ;;
esac
"""
PLATFORMS = ("darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "linux-musl-arm64", "linux-musl-x64")


class AgentBrowser(unittest.TestCase):
    """herdr-browser finds a usable agent-browser (0.41.1 up to 0.41.x) or installs Skepr's own (SHEP-156): the
    release's binary, checked against the pin's checksum, from a local folder standing in for GitHub."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="skepr-ab-")
        self.home = os.path.join(self.tmp, "home")
        self.rel = os.path.join(self.tmp, "release")
        os.makedirs(self.home)
        os.makedirs(self.rel)
        for plat in PLATFORMS:
            with open(os.path.join(self.rel, f"agent-browser-{plat}"), "w") as f:
                f.write(FAKE_RELEASE)
        import hashlib
        self.sha = hashlib.sha256(FAKE_RELEASE.encode()).hexdigest()
        self.mine = os.path.join(self.home, ".local/share/skepr/agent-browser/0.41.1/agent-browser")
        self.hb = os.path.join(ROOT, "bin", "herdr-browser")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def on_path(self, version):
        """A folder with an agent-browser of that version (None: none), for the PATH."""
        d = os.path.join(self.tmp, f"path-{version}")
        os.makedirs(d, exist_ok=True)
        if version:
            with open(os.path.join(d, "agent-browser"), "w") as f:
                f.write(f'#!/bin/sh\n[ "$1" = --version ] && {{ echo "agent-browser {version}"; exit 0; }}\necho "path $*"\n')
            os.chmod(os.path.join(d, "agent-browser"), 0o755)
        return d

    def hbr(self, *args, path=None, url=None, sha=None, **extra):
        env = {"HOME": self.home, "PATH": f"{path or self.on_path(None)}:/usr/bin:/bin",
               "HERDR_BROWSER_URL": url or "file://" + self.rel, "HERDR_BROWSER_SHA256": sha or self.sha, **extra}
        return subprocess.run(["sh", self.hb, *args], capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL)

    def status(self, **kw):
        return json.loads(self.hbr("--status", **kw).stdout)

    def test_missing_installs_its_own_on_first_use(self):
        p = self.hbr("--task", "a#1", "open", "x")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("installing agent-browser 0.41.1", p.stderr)
        self.assertIn("mine --session herdr-a-1", p.stdout)
        self.assertTrue(os.access(self.mine, os.X_OK))
        self.assertTrue(os.path.exists(os.path.join(self.home, "chrome")), "Chrome: agent-browser install ran")
        st = self.status()
        self.assertEqual((st["ok"], st["from"], st["version"]), (True, "skepr", "0.41.1"))
        # next time: no install
        p = self.hbr("--task", "a#1", "snapshot")
        self.assertNotIn("installing", p.stderr)

    def test_help_answers_at_once_without_installing(self):
        # GitHub #1173: --help with an off-pin agent-browser waited on a download, saying nothing
        old = self.on_path("0.31.1")
        for args in (("--help",), ("-h",), ("help",), ("--task", "a#1", "--help")):
            p = self.hbr(*args, path=old)
            self.assertEqual(p.returncode, 0, (args, p.stderr))
            self.assertIn("this task's own browser", p.stdout)
            self.assertIn("this machine has 0.31.1", p.stdout)
            self.assertNotIn("installing", p.stderr)
            self.assertFalse(os.path.exists(self.mine), args)
        # with a usable one, agent-browser's own help follows
        p = self.hbr("--help", path=self.on_path("0.41.1"))
        self.assertIn("path --help", p.stdout)

    def test_a_slow_download_says_how_far_it_got(self):
        # GitHub #1173: a slow network took minutes with no word; now it says the MB so far as it goes
        slow = os.path.join(self.tmp, "slowbin")
        os.makedirs(slow)
        with open(os.path.join(slow, "curl"), "w") as f:
            f.write('#!/bin/sh\nout=; while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done\n'
                    'head -c 2097152 /dev/zero > "$out"; sleep 3; cp "%s" "$out"\n' % os.path.join(self.rel, "agent-browser-linux-x64"))
        os.chmod(os.path.join(slow, "curl"), 0o755)
        p = self.hbr("--install", path=slow, HERDR_BROWSER_PROGRESS_EVERY="1")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("downloading agent-browser 0.41.1: 2.0 MB after", p.stderr)
        self.assertIn("is ready", p.stdout)

    def test_herdrs_own_views_never_install(self):
        p = self.hbr("--own", "--task", "a#1", "session", "list")
        self.assertEqual(p.returncode, 127)
        self.assertIn("agent-browser isn't installed here", p.stderr)
        self.assertIn("Fix it: ", p.stderr)
        self.assertTrue(p.stderr.strip().endswith("--install"), p.stderr)
        self.assertFalse(os.path.exists(self.mine))

    def test_too_old_is_replaced_by_its_own(self):
        old = self.on_path("0.34.0")
        st = self.status(path=old)
        self.assertFalse(st["ok"])
        self.assertIn("this machine has 0.34.0", st["problem"])
        p = self.hbr("--task", "a#1", "open", "x", path=old)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("mine ", p.stdout)
        self.assertEqual(self.status(path=old)["from"], "skepr")

    def test_compatible_newer_is_used_as_it_is(self):
        for v, ok in (("0.41.1", True), ("0.41.2", True), ("0.41.12", True), ("0.41.3-beta.1", True), ("0.41.0", False),
                      ("0.42.0", False), ("1.41.1", False), ("0.4.1", False), ("0.41", False)):
            self.assertEqual(self.status(path=self.on_path(v))["ok"], ok, v)
        newer = self.on_path("0.41.2")
        p = self.hbr("--task", "a#1", "open", "x", path=newer)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("path --session herdr-a-1", p.stdout)
        self.assertNotIn("installing", p.stderr)
        self.assertFalse(os.path.exists(self.mine))
        self.assertEqual(self.hbr("--bin", path=newer).stdout.strip(), os.path.join(newer, "agent-browser"))

    def test_install_failing_says_why_and_the_fix(self):
        # offline: nothing to download
        p = self.hbr("--task", "a#1", "open", "x", url="file://" + os.path.join(self.tmp, "nowhere"))
        self.assertEqual(p.returncode, 127)
        self.assertIn("couldn't install it: couldn't download it", p.stderr)
        self.assertIn("Fix it: ", p.stderr)
        # not tried again for a while: the same message at once
        p = self.hbr("--task", "a#1", "open", "x")
        self.assertEqual(p.returncode, 127)
        self.assertNotIn("installing", p.stderr)
        self.assertIn("couldn't download it", p.stderr)
        self.assertIn("couldn't download it", self.status()["failed"])
        # a download that isn't the pinned release is never kept
        p = self.hbr("--install", sha="0" * 64)
        self.assertEqual(p.returncode, 1)
        self.assertIn("its checksum differs", p.stderr)
        self.assertFalse(os.path.exists(self.mine))
        # --install tries again whenever asked, and clears the failure
        p = self.hbr("--install")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("is ready", p.stdout)
        self.assertEqual(self.status()["failed"], "")

    def test_chrome_failing_says_so(self):
        p = self.hbr("--install", FAKE_CHROME_FAILS="1")
        self.assertEqual(p.returncode, 1)
        self.assertIn("couldn't download Chrome (Chrome CDN unreachable)", p.stderr)

    def test_chrome_failing_says_all_of_it(self):
        """SF-266: Linux on arm64 has no Chrome for Testing: agent-browser says so and what to install instead over
        several lines, and only the last ("Then use: ...") was shown, beside "this machine has 0.41.1"."""
        said = ("✗ Chrome for Testing does not provide Linux ARM64 builds.\\n  Install Chromium from your system package manager "
                "instead:\\n    sudo apt install chromium-browser\\n  Then use: agent-browser --executable-path /usr/bin/chromium")
        d = self.on_path("0.41.1")
        with open(os.path.join(d, "agent-browser"), "w") as f:
            f.write(f"#!/bin/sh\ncase \"$1\" in --version) echo 'agent-browser 0.41.1' ;; install) printf '{said}\\n' >&2; exit 1 ;; *) echo '{{}}' ;; esac\n")
        p = self.hbr("--install", path=d)
        self.assertEqual(p.returncode, 1)
        self.assertIn("agent-browser 0.41.1 is here, but not Chrome: agent-browser couldn't download Chrome (Chrome for Testing does not "
                      "provide Linux ARM64 builds. Install Chromium from your system package manager instead: sudo apt install", p.stderr)
        self.assertNotIn("this machine has", p.stderr)
        self.assertIn("ARM64", self.status(path=d)["failed"])

    def test_a_new_pin_replaces_the_old_copy(self):
        old = os.path.join(self.home, ".local/share/skepr/agent-browser/0.40.9")
        os.makedirs(old)
        with open(os.path.join(old, "agent-browser"), "w") as f:
            f.write("#!/bin/sh\necho agent-browser 0.40.9\n")
        self.assertEqual(self.hbr("--install").returncode, 0)
        self.assertTrue(os.path.exists(self.mine))
        self.assertFalse(os.path.exists(old))

    def test_install_and_doctor(self):
        """The installer makes sure of it (only on the real home, or when asked for a scratch root); doctor says how
        it stands, with the fix when it can't."""
        root = os.path.join(self.tmp, "root")
        os.makedirs(os.path.join(root, APP))
        # the PATH without this machine's own agent-browser
        path = ":".join(d for d in os.environ["PATH"].split(":") if not os.path.exists(os.path.join(d, "agent-browser")))
        env = {**os.environ, "PATH": path, "HERDR_BROWSER_URL": "file://" + self.rel,
               "HERDR_BROWSER_SHA256": self.sha}
        env.pop("SKEPR_AGENT_BROWSER", None)
        sh = lambda *a, **e: subprocess.run([sys.executable, SKEPR, *a], capture_output=True, text=True,
                                            stdin=subprocess.DEVNULL, env={**env, **e})
        p = sh("install", "--root", root, "--yes", "--no-build")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        mine = os.path.join(root, ".local/share/skepr/agent-browser/0.41.1/agent-browser")
        self.assertFalse(os.path.exists(mine), "a scratch root downloads nothing unless asked")
        self.assertIn("the task browser: agent-browser isn't installed here. Fix it: ", sh("doctor", "--root", root).stdout)
        p = sh("update", "--root", root, "--yes", "--no-build", SKEPR_AGENT_BROWSER="1")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertIn("agent-browser 0.41.1 is ready", p.stdout)
        self.assertTrue(os.path.exists(mine))
        self.assertIn("agent-browser 0.41.1 for the task browser (Skepr's own copy)", sh("doctor", "--root", root).stdout)
        self.assertEqual(sh("uninstall", "--root", root).returncode, 0)
        self.assertFalse(os.path.exists(os.path.dirname(mine)), "uninstall takes Skepr's agent-browser away")


# Our hooks beside Skepr's (SF-3; INS-17..20, INS-36, HK-4, HK-5)
SESSION_NOTE = "sh '%s/mods/chat/session-note.sh'"
HP_HOOK = "sh '%s/mods/projects-sidebar/hooks/hp-hook.sh' "
FOREIGN = [{"matcher": "Bash", "hooks": [{"type": "command", "command": "sh /home/me/guard.sh", "timeout": 3, "mine": True}]}]


def hooks_of(path):
    return json.load(open(path))["hooks"]


def cmds(path, event):
    return [h["command"] for g in hooks_of(path)[event] for h in g["hooks"]]


class ProjectsHooks(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-hp-")
        self.app = os.path.join(os.path.realpath(self.root), APP)
        os.makedirs(os.path.join(self.root, APP))
        self.claude, self.codex = self.p(".claude/settings.json"), self.p(".codex/hooks.json")
        self.start = {
            ".claude/settings.json": {"model": "x", "hooks": {"PreToolUse": [dict(g, hooks=[dict(h) for h in g["hooks"]]) for g in FOREIGN],
                                                              "Stop": [{"hooks": [{"type": "command", "command": "echo done"}]}]}},
            ".codex/hooks.json": {"hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": "sh /home/me/codex-start.sh"}]}]}}}
        self.write_configs(self.start)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def p(self, *rel):
        return os.path.join(self.root, *rel)

    def write_configs(self, configs):
        for rel, d in configs.items():
            os.makedirs(os.path.dirname(self.p(rel)), exist_ok=True)
            with open(self.p(rel), "w") as f:
                json.dump(d, f, indent=2)
                f.write("\n")

    def ours(self, path):
        return [(e, h["command"], h.get("timeout")) for e, gs in hooks_of(path).items() for g in gs for h in g["hooks"] if "hp-hook.sh" in h["command"]]

    def install(self, *more):
        return run("install", "--root", self.root, "--yes", *more)

    def test_limits_are_read_from_hooklimits(self):
        """INS-20: the six rows, their matchers and the timeouts of hooklimits.py (answer 12), no copy of them in bin/skepr."""
        ns = {}
        exec(open(os.path.join(ROOT, "mods/projects-sidebar/lib/hp/hooklimits.py")).read(), ns)
        self.assertEqual(ns["TIMEOUT_S"], {"session-start": 15, "pre-tool-use": 10, "user-prompt-submit": 15})
        self.install()
        rows = {"Claude": json.load(open(self.claude))["hooks"], "Codex": json.load(open(self.codex))["hooks"]}
        want = (("SessionStart", "session-start", 15), ("PreToolUse", "pre-tool-use", 10), ("UserPromptSubmit", "user-prompt-submit", 15))
        matcher = {"Claude": {"SessionStart": "^(startup|resume|clear|compact)$", "PreToolUse": "Bash"}, "Codex": {}}
        for agent, hooks in rows.items():
            for event, arg, timeout in want:
                [g] = [g for g in hooks[event] if any("hp-hook.sh" in h["command"] for h in g["hooks"])]
                self.assertEqual(g["hooks"], [{"type": "command", "command": (HP_HOOK % self.app) + arg, "timeout": timeout}], (agent, event))
                self.assertEqual(g.get("matcher"), matcher[agent].get(event), (agent, event))

    def test_install_twice_adds_ours_once_and_leaves_the_rest(self):
        """INS-17, INS-19: both configs, a second install and an update change nothing; foreign entries stay as they were."""
        self.install()
        first = {f: open(f).read() for f in (self.claude, self.codex)}
        self.assertEqual(len(self.ours(self.claude)), 3)
        self.assertEqual(len(self.ours(self.codex)), 3)
        self.assertEqual(json.load(open(self.claude))["hooks"]["PreToolUse"][0], self.start[".claude/settings.json"]["hooks"]["PreToolUse"][0])
        self.assertEqual(json.load(open(self.claude))["hooks"]["Stop"], self.start[".claude/settings.json"]["hooks"]["Stop"])
        self.install()
        run("update", "--root", self.root, "--yes")
        self.assertEqual({f: open(f).read() for f in (self.claude, self.codex)}, first)

    def test_ours_come_after_skeprs_on_a_fresh_install(self):
        """HK-5: HOOKS is appended in order, so on a config without ours session-note.sh stands before hp-hook.sh (3.2 item 5)."""
        self.install()
        for path in (self.claude, self.codex):
            c = cmds(path, "SessionStart")
            note = [i for i, x in enumerate(c) if "session-note.sh" in x]
            hp = [i for i, x in enumerate(c) if "hp-hook.sh" in x]
            self.assertEqual((len(note), len(hp)), (1, 1), c)
            self.assertLess(note[0], hp[0], c)
        self.assertEqual(cmds(self.codex, "SessionStart")[0], "sh /home/me/codex-start.sh", "the person's own stays first")

    def test_an_existing_order_is_kept(self):
        """HK-5: an install never moves an entry it finds, ours standing before Skepr's included (3.2 item 5)."""
        ours = {"hooks": [{"type": "command", "command": (HP_HOOK % self.app) + "session-start", "timeout": 15}]}
        cfg = {"hooks": {"SessionStart": [ours]}}
        self.write_configs({".codex/hooks.json": cfg})
        self.install()
        c = cmds(self.codex, "SessionStart")
        self.assertEqual([("hp-hook" in x) for x in c], [True, False], c)
        self.assertIn("session-note.sh", c[1])

    def test_a_stale_timeout_is_fixed_in_place_ours_and_skeprs(self):
        """INS-36, 3.2 item 4: only the timeout changes, in the entry it stands in; nothing else, nobody else's."""
        self.install()
        for path in (self.claude, self.codex):
            d = json.load(open(path))
            for gs in d["hooks"].values():
                for g in gs:
                    for h in g["hooks"]:
                        if "hp-hook.sh' pre-tool-use" in h["command"]:
                            h["timeout"] = 99
                            h["extra"] = "kept"
                        elif "session-note.sh" in h["command"]:
                            h["timeout"] = 1
                        elif "hp-hook.sh' session-start" in h["command"]:
                            del h["timeout"]
            with open(path, "w") as f:
                json.dump(d, f, indent=2)
        stale = {f: json.load(open(f)) for f in (self.claude, self.codex)}
        self.install()
        for path, before in stale.items():
            after = json.load(open(path))
            for gs in before["hooks"].values():
                for g in gs:
                    for h in g["hooks"]:
                        if "hp-hook.sh' pre-tool-use" in h["command"]:
                            h["timeout"] = 10
                        elif "session-note.sh" in h["command"]:
                            h["timeout"] = 10
                        elif "hp-hook.sh' session-start" in h["command"]:
                            h["timeout"] = 15
            self.assertEqual(after, before, path)
        self.assertEqual([h for g in hooks_of(self.claude)["PreToolUse"] for h in g["hooks"] if h.get("extra")][0]["extra"], "kept")

    def test_the_question_card_hook_waits_hours_and_an_old_30_minute_one_is_raised_in_place(self):
        """SF-36 T6: the PermissionRequest hook's timeout is 30000 s (ask-hook.sh itself waits 8 hours and ends first), where
        it was 1800 and closed a question's card while the agent still waited; an install on top of the old value fixes only that."""
        self.install()
        asks = lambda path: [h for g in hooks_of(path)["PermissionRequest"] for h in g["hooks"] if "ask-hook.sh" in h["command"]]
        for path in (self.claude, self.codex):
            self.assertEqual([h["timeout"] for h in asks(path)], [30000], path)
            d = json.load(open(path))
            for g in d["hooks"]["PermissionRequest"]:
                for h in g["hooks"]:
                    if "ask-hook.sh" in h["command"]:
                        h["timeout"] = 1800
                        h["extra"] = "kept"
            with open(path, "w") as f:
                json.dump(d, f, indent=2)
        self.install()
        for path in (self.claude, self.codex):
            (h,) = asks(path)
            self.assertEqual((h["timeout"], h["extra"]), (30000, "kept"), path)

    def test_a_stale_timeout_leaves_a_foreign_entry_alone(self):
        """3.2 item 4: a foreign command, even in Skepr's folder or with ours' script name elsewhere, keeps its timeout."""
        self.install()
        d = json.load(open(self.claude))
        foreign = {"hooks": [{"type": "command", "command": "sh '/elsewhere/mods/projects-sidebar/hooks/hp-hook.sh' pre-tool-use", "timeout": 77},
                             {"type": "command", "command": "sh '/elsewhere/mods/chat/session-note.sh'", "timeout": 77}]}
        d["hooks"]["PreToolUse"].append(foreign)
        with open(self.claude, "w") as f:
            json.dump(d, f, indent=2)
        self.install()
        self.assertEqual(hooks_of(self.claude)["PreToolUse"][-1], foreign)

    def test_install_doctor_uninstall_is_clean(self):
        """As CI's install job does it: whole, then everything of ours gone and everything foreign as it was (INS-17..19; the
        fork rewrites with json.dumps, so compare parsed, and the bytes of what is left)."""
        self.install()
        d = run("doctor", "--root", self.root).stdout
        self.assertIn("whole", d)
        self.assertNotIn("hook missing", d)
        # a hook of the person's in the same group as one of ours, and a group of ours that only they added a field to
        d1 = json.load(open(self.claude))
        d1["hooks"]["SessionStart"][-1]["hooks"].append({"type": "command", "command": "echo mine"})
        with open(self.claude, "w") as f:
            json.dump(d1, f, indent=2)
        run("uninstall", "--root", self.root)
        want = json.loads(json.dumps(self.start[".claude/settings.json"]))
        want["hooks"]["SessionStart"] = [{"matcher": "^(startup|resume|clear|compact)$", "hooks": [{"type": "command", "command": "echo mine"}]}]
        self.assertEqual(json.load(open(self.claude)), want)
        self.assertEqual(open(self.claude).read(), json.dumps(want, indent=2) + "\n")
        self.assertEqual(json.load(open(self.codex)), self.start[".codex/hooks.json"])
        self.assertEqual(self.ours(self.claude) + self.ours(self.codex), [])

    def test_uninstall_without_a_foreign_hook_restores_both_configs(self):
        self.install()
        run("uninstall", "--root", self.root)
        for rel, d in self.start.items():
            self.assertEqual(json.load(open(self.p(rel))), d, rel)

    def test_uninstall_takes_only_what_the_install_recorded(self):
        """3.2 item 3: a hp-hook.sh entry of the person's from another place, or one the record doesn't name, stays."""
        self.install()
        d = json.load(open(self.codex))
        mine = {"hooks": [{"type": "command", "command": "sh '/home/me/mods/projects-sidebar/hooks/hp-hook.sh' session-start", "timeout": 5}]}
        d["hooks"]["SessionStart"].append(mine)
        with open(self.codex, "w") as f:
            json.dump(d, f, indent=2)
        run("uninstall", "--root", self.root)
        self.assertEqual(hooks_of(self.codex)["SessionStart"], self.start[".codex/hooks.json"]["hooks"]["SessionStart"] + [mine])

    def test_doctor_says_when_one_of_ours_is_gone(self):
        self.install()
        d = json.load(open(self.claude))
        d["hooks"]["UserPromptSubmit"] = []
        with open(self.claude, "w") as f:
            json.dump(d, f)
        out = run("doctor", "--root", self.root).stdout
        self.assertIn("hook missing in .claude/settings.json (UserPromptSubmit)", out)

    def test_a_config_is_backed_up_first_and_a_broken_or_absent_one_is_left_alone(self):
        """INS-18, INS-19: the first write keeps the original in the backup folder; no agent directory, no config made; JSON that
        isn't JSON is left as it is, said, and the other config still gets ours."""
        shutil.rmtree(self.p(".codex"))
        orig = open(self.claude, "rb").read()
        out = self.install().stdout
        self.assertFalse(os.path.exists(self.p(".codex")), "an agent that isn't installed gets no config")
        [stamp] = os.listdir(self.p(APP, ".skepr-backup"))
        self.assertEqual(open(self.p(APP, ".skepr-backup", stamp, ".claude/settings.json"), "rb").read(), orig)
        run("uninstall", "--root", self.root)
        os.makedirs(self.p(".codex"))
        with open(self.p(".codex/hooks.json"), "w") as f:
            f.write("{ not json")
        out = self.install().stdout
        self.assertEqual(open(self.p(".codex/hooks.json")).read(), "{ not json")
        self.assertIn("isn't valid JSON, left alone", out)
        self.assertEqual(len(self.ours(self.claude)), 3)

    def test_the_hp_link(self):
        """3.2 item 1: ~/.local/bin/hp is made, an existing file there is backed up, doctor checks it, uninstall removes it
        and puts the person's file back."""
        os.makedirs(self.p(".local/bin"))
        with open(self.p(".local/bin/hp"), "w") as f:
            f.write("#!/bin/sh\necho mine\n")
        self.install()
        link, dest = self.p(".local/bin/hp"), os.path.join(self.root, APP, "mods/projects-sidebar/bin/hp")
        self.assertTrue(os.path.islink(link))
        self.assertEqual(os.path.realpath(link), os.path.realpath(dest))
        self.assertTrue(os.path.isfile(dest))
        rec = json.load(open(self.p(APP, "data/skepr/installed.json")))
        self.assertEqual(os.path.realpath(rec["links"]["hp"]), os.path.realpath(dest))
        backup = rec["replaced"][".local/bin/hp"]
        self.assertEqual(open(backup).read(), "#!/bin/sh\necho mine\n")
        self.assertIn("whole", run("doctor", "--root", self.root).stdout)
        os.remove(link)
        d = run("doctor", "--root", self.root, ok=False)
        self.assertEqual(d.returncode, 1)
        self.assertIn("link .local/bin/hp doesn't lead to", d.stdout)
        run("install", "--root", self.root, "--yes")
        self.assertTrue(os.path.islink(link))
        run("uninstall", "--root", self.root)
        self.assertEqual(open(link).read(), "#!/bin/sh\necho mine\n")
        self.assertFalse(os.path.islink(link))

    def test_hp_is_not_linked_in_a_web_only_install(self):
        """hp is a file of the window's mod: a web-only install has none, so no link that leads nowhere."""
        run("install", "--web", "--root", self.root, "--yes")
        self.assertFalse(os.path.lexists(self.p(".local/bin/hp")))
        self.assertTrue(os.path.islink(self.p(".local/bin/herdr-task")))


class DoctorProjectsNote(unittest.TestCase):
    """M3.5 (DOC-24): `skepr doctor` asks the installed `hp doctor --json` when the
    Projects add-on is installed and on, and says one "-" note, "projects: N FAIL, N WARN". hp's rows never make a ✗ line, never
    change the exit code and never decide "whole". An hp that can't answer is a note too. A scratch root, a fake hp in it."""

    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp(prefix="skepr-note-")
        os.makedirs(os.path.join(cls.root, ".claude"))
        with open(os.path.join(cls.root, ".claude", "settings.json"), "w") as f:
            json.dump({"model": "x"}, f)
        run("install", "--root", cls.root, "--yes")
        cls.hp = os.path.join(cls.root, APP, "mods/projects-sidebar/bin/hp")
        with open(cls.hp, "rb") as f:
            cls.real_hp = f.read()
        cls.fakes = tempfile.mkdtemp(prefix="skepr-note-fakes-")
        for name in ("hc", "herdr-app"):      # the real hp's own outside calls: quick refusals, never the real ones
            with open(os.path.join(cls.fakes, name), "w") as f:
                f.write("#!/bin/sh\nexit 1\n")
            os.chmod(os.path.join(cls.fakes, name), 0o755)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.root, ignore_errors=True)
        shutil.rmtree(cls.fakes, ignore_errors=True)

    def setUp(self):
        self.log = os.path.join(self.fakes, "calls.log")
        for p in (self.log, self.p(".config/skepr/settings.json"), self.p(".config/herdr-projects/projects.json")):
            if os.path.exists(p):
                os.remove(p)
        self.put_hp(self.real_hp)

    def p(self, *rel):
        return os.path.join(self.root, *rel)

    def put_hp(self, content, mode=0o755):
        if os.path.exists(self.hp):
            os.remove(self.hp)
        with open(self.hp, "wb") as f:
            f.write(content if isinstance(content, bytes) else content.encode())
        os.chmod(self.hp, mode)

    def fake(self, body, **kw):
        """A hp that records its call (and what it was given) in $LOG, then does `body`."""
        self.put_hp("#!/bin/sh\necho \"$* HOME=$HOME HP_HOME=$HP_HOME APP=${HERDR_APP_HOME-unset}\" >> \"$LOG\"\n" + body, **kw)

    def rows(self, **levels):
        rows = [{"code": "DOC-%s-%d" % (lvl, i), "level": lvl, "message": "m"} for lvl, n in levels.items() for i in range(n)]
        return "echo '%s'\n" % json.dumps(rows)

    def doctor(self, **env):
        e = {**os.environ, "LOG": self.log, "HP_HC": os.path.join(self.fakes, "hc"), "HP_HERDR_APP": os.path.join(self.fakes, "herdr-app"), **env}
        e.pop("HC_TERMINAL_ID", None)
        return subprocess.run([sys.executable, SKEPR, "doctor", "--root", self.root], capture_output=True, text=True,
                              stdin=subprocess.DEVNULL, env=e)

    def calls(self):
        if not os.path.exists(self.log):
            return []
        with open(self.log) as f:
            return f.read().splitlines()

    def test_counts_come_from_the_rows(self):
        """The numbers are counted from hp's rows (FAIL and WARN only, INFO and OK never), and a FAIL makes hp exit 7: still whole."""
        self.fake(self.rows(FAIL=2, WARN=3, INFO=4, OK=5) + "exit 7\n")
        d = self.doctor()
        self.assertEqual(d.returncode, 0, d.stdout)
        self.assertIn("\n  - projects: 2 FAIL, 3 WARN\n", d.stdout)
        self.assertNotIn("✗", d.stdout)
        self.assertIn("✓ whole", d.stdout)
        self.assertEqual(sum("projects:" in x for x in d.stdout.splitlines()), 1, "one note")
        self.assertEqual([c.split(" HOME=")[0] for c in self.calls()], ["doctor --json"])

    def test_a_clean_hp_says_so_in_the_same_note(self):
        self.fake(self.rows(OK=3, INFO=1))
        d = self.doctor()
        self.assertIn("  - projects: 0 FAIL, 0 WARN\n", d.stdout)
        self.assertIn("✓ whole", d.stdout)

    def test_a_broken_projects_json_is_a_note_and_the_install_stays_whole(self):
        """The real hp on the same root (its outside calls refused): a projects.json that isn't JSON adds a FAIL to the note and
        changes nothing else: no ✗ line, exit 0, whole, as without the file."""
        count = lambda out: [int(x) for x in re.search(r"projects: (\d+) FAIL, (\d+) WARN", out).groups()]
        before = self.doctor()
        self.assertEqual(before.returncode, 0, before.stdout)
        os.makedirs(self.p(".config/herdr-projects"), exist_ok=True)
        with open(self.p(".config/herdr-projects/projects.json"), "w") as f:
            f.write("{ not json")
        after = self.doctor()
        self.assertEqual(after.returncode, before.returncode)
        self.assertNotIn("✗", after.stdout)
        self.assertIn("✓ whole", after.stdout)
        self.assertEqual(count(after.stdout)[0], count(before.stdout)[0] + 1, (before.stdout, after.stdout))
        self.assertNotIn("DOC-PROJECTS", after.stdout)          # hp's rows are never repeated: hp doctor says them

    def test_the_switch_off_runs_nothing_and_says_nothing(self):
        self.fake(self.rows(FAIL=1))
        os.makedirs(self.p(".config/skepr"), exist_ok=True)
        with open(self.p(".config/skepr/settings.json"), "w") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        d = self.doctor()
        self.assertEqual(d.returncode, 0, d.stdout)
        self.assertEqual(self.calls(), [])
        self.assertNotIn("projects:", d.stdout)
        self.assertIn("✓ whole", d.stdout)
        # another add-on off is not this one's switch
        with open(self.p(".config/skepr/settings.json"), "w") as f:
            json.dump({"everywhere": {"off": ["machines"]}}, f)
        self.assertIn("projects: 1 FAIL, 0 WARN", self.doctor().stdout)

    def test_an_hp_that_cannot_answer_is_a_note_never_a_failure(self):
        cases = {
            "a crash": ("echo 'Traceback: boom' >&2\nexit 3\n", {}, "it exited 3"),
            "junk": ("echo 'not json at all'\n", {}, "its answer isn't JSON rows"),
            "json, not rows": ("echo '{\"a\": 1}'\n", {}, "its answer isn't JSON rows"),
            "no output": ("", {}, "its answer isn't JSON rows"),
            "a hang": ("exec sleep 30\n", {"SKEPR_HP_DOCTOR_LIMIT": "1"}, "no answer in 1 s"),
        }
        for what, (body, env, why) in cases.items():
            with self.subTest(what):
                self.fake(body)
                d = self.doctor(**env)
                self.assertEqual(d.returncode, 0, d.stdout)
                self.assertIn(f"  - projects: hp doctor did not run ({why})", d.stdout)
                self.assertNotIn("✗", d.stdout)
                self.assertIn("✓ whole", d.stdout)
        with self.subTest("not executable"):
            self.fake(self.rows(FAIL=1), mode=0o644)
            d = self.doctor()
            self.assertIn("  - projects: hp doctor did not run (not executable)", d.stdout)
            self.assertNotIn("✗", d.stdout)
            self.assertEqual(d.returncode, 0, d.stdout)
        with self.subTest("gone"):
            os.remove(self.hp)
            d = self.doctor()
            self.assertIn("  - projects: hp doctor did not run (not found)", d.stdout)
            # the missing file is the fork's own install check (a ✗ it always had), not the note's
            self.assertEqual([x.strip() for x in d.stdout.splitlines() if "✗" in x], ["✗ missing: .config/herdr-app/mods/projects-sidebar/bin/hp"])

    def test_hp_gets_the_scratch_roots_home_never_the_real_one(self):
        """hp reads the real configs: it is run as the installed copy (not the PATH's), with HOME and HP_HOME of the root, and
        HERDR_APP_HOME of the caller dropped for a scratch root."""
        self.fake(self.rows(OK=1))
        self.doctor(HERDR_APP_HOME="/nonexistent/real-app", HP_HOME="/nonexistent/real-home")
        [call] = self.calls()
        root = os.path.realpath(self.root)
        self.assertEqual(call, f"doctor --json HOME={root} HP_HOME={root} APP=unset")


FAKE_HC = """#!/bin/sh
# records every call; `hc ls --label herdr.projects=loop` lists the loop (and a finished one), any other `hc ls` lists a decoy
echo "$*" >> "$HC_LOG"
case "$1" in
  ls) case "$*" in
        *herdr.projects=loop*) echo '{"terminals":[{"address":"t-loop","state":"live"},{"address":"t-old","state":"finished"}]}';;
        *) echo '{"terminals":[{"address":"t-decoy","state":"live"}]}';;
      esac;;
  kill) echo '{}';;
esac
"""


class NewsLoopOnUninstall(unittest.TestCase):
    """INS-16 in the fork (M3.3): uninstall stops the news loop by its label, only for the real home or when HP_HC names an hc. A
    --root run never stops a loop (its label is global to the machine); an update never stops one (the loop re-execs itself)."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-loop-")
        self.bin = tempfile.mkdtemp(prefix="skepr-fakehc-")
        self.log = os.path.join(self.bin, "calls.log")
        self.hc = os.path.join(self.bin, "hc")
        with open(self.hc, "w") as f:
            f.write(FAKE_HC)
        os.chmod(self.hc, 0o755)
        open(self.log, "w").close()
        self.addCleanup(shutil.rmtree, self.root, True)
        self.addCleanup(shutil.rmtree, self.bin, True)

    def env(self, named):
        env = {k: v for k, v in os.environ.items() if k != "HP_HC"}
        env.update(HC_LOG=self.log, PATH=self.bin + os.pathsep + env.get("PATH", ""))      # a fake hc is first on PATH either way
        if named:
            env["HP_HC"] = self.hc
        return env

    def sh(self, *args, named=False):
        args = (*args, "--no-build") if args[0] in ("install", "update") else args
        p = subprocess.run([sys.executable, SKEPR, *args, "--root", self.root, "--yes"] if args[0] != "uninstall" else
                           [sys.executable, SKEPR, *args, "--root", self.root],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL, env=self.env(named))
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        return p

    def calls(self):
        with open(self.log) as f:
            return f.read().splitlines()

    def test_a_root_install_update_and_uninstall_never_stop_a_loop_without_a_named_hc(self):
        self.sh("install")
        self.sh("update")
        done = self.sh("uninstall")
        self.assertEqual([c for c in self.calls() if c.startswith("kill")], [])
        self.assertEqual([c for c in self.calls() if "herdr.projects=loop" in c], [])      # not even asked
        self.assertIn("the news loop was not touched", done.stdout)

    def test_a_named_hc_makes_uninstall_stop_exactly_the_loop_by_its_label(self):
        self.sh("install", named=True)
        self.sh("update", named=True)
        self.assertEqual([c for c in self.calls() if c.startswith("kill")], [], "an update never stops the loop")
        done = self.sh("uninstall", named=True)
        self.assertEqual([c for c in self.calls() if c.startswith("kill")], ["kill t-loop --json"])      # not the finished one, not the decoy
        self.assertEqual([c for c in self.calls() if c.startswith("ls")], ["ls --label herdr.projects=loop --json"])
        self.assertIn("stopped the news loop t-loop", done.stdout)

    def test_a_dry_run_asks_and_stops_nothing(self):
        self.sh("install", named=True)
        before = self.calls()
        self.sh("uninstall", "--dry-run", named=True)
        self.assertEqual(self.calls(), before)

    def test_the_real_home_stops_it_without_a_named_hc(self):
        """The real home (here the throwaway HOME of home_guard) uses the hc on PATH."""
        code = ("import importlib.machinery as m, importlib.util as u, os\n"
                "l = m.SourceFileLoader('shep', %r); s = u.spec_from_loader('shep', l); mod = u.module_from_spec(s); l.exec_module(mod)\n"
                "mod.stop_news_loop(os.path.realpath(mod.real_home()), {'projects-sidebar': {}})\n"
                "mod.stop_news_loop(os.path.realpath(mod.real_home()), {'chat': {}})\n" % SKEPR)
        env = self.env(False)
        env["HOME"] = self.root
        p = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertEqual([c for c in self.calls() if c.startswith("kill")], ["kill t-loop --json"])      # once: no projects-sidebar, no call

    def test_a_failing_hc_is_a_note_and_never_fails_the_uninstall(self):
        self.sh("install", named=True)
        with open(self.hc, "w") as f:
            f.write("#!/bin/sh\necho nope >&2\nexit 3\n")
        done = self.sh("uninstall", named=True)
        self.assertIn("could not stop the news loop", done.stdout)


class ProjectsInstalled(unittest.TestCase):
    """What the old installer's tests proved of the install itself and nothing in the fork's tests did yet (M5.1b):
    the Projects mod laid out whole (INS-32, INS-1), a broken record (INS-7, INS-8), the person's data kept (INS-13, INS-35), the
    Codex note (INS-30), a missing tool (INS-4). One throwaway root each; the install is the fork's own (bin/skepr)."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-hpi-")
        self.addCleanup(shutil.rmtree, self.root, True)
        os.makedirs(os.path.join(self.root, ".claude"))
        os.makedirs(os.path.join(self.root, ".codex"))
        self.app = os.path.join(self.root, APP)
        self.mod = os.path.join(self.app, "mods", "projects-sidebar")

    def p(self, *rel):
        return os.path.join(self.root, *rel)

    def test_ins32_the_mod_is_laid_out_whole_and_hp_runs_from_it(self):
        out = run("install", "--root", self.root, "--yes").stdout
        for rel in ("bin/hp", "hooks/hp-hook.sh", "lib/hp/cli.py", "lib/hp/doctor.py", "lib/hp/doctorbase.py", "lib/hp/doctordata.py", "lib/hp/doctorlive.py", "lib/hp/doctorhooks.py", "lib/hp/hooklimits.py", "prompts/lead.md", "prompts/member.md",
                    "prompts/tab.md", "mod.json", "main.js"):
            self.assertTrue(os.path.isfile(os.path.join(self.mod, rel)), rel)
        self.assertTrue(os.access(os.path.join(self.mod, "bin", "hp"), os.X_OK))
        self.assertFalse(os.path.exists(os.path.join(self.mod, "test")), "the node tests are not shipped")
        for gone in ("install.sh", "addon.json", "projects.example.json", "lib/hp/installer.py", "lib/hp/hookconf.py"):
            self.assertFalse(os.path.exists(os.path.join(self.mod, gone)), gone + " went with the old installer (M5.1b)")
        found = [os.path.join(d, n) for d, ns, fs in os.walk(self.mod) for n in ns + fs if n in ("__pycache__", "node_modules") or n.endswith(".pyc")]
        self.assertEqual(found, [])
        self.assertEqual(os.path.realpath(self.p(".local/bin/hp")), os.path.realpath(os.path.join(self.mod, "bin", "hp")))
        self.assertTrue(os.path.isfile(os.path.join(self.app, "data", "skepr", "installed.json")))
        self.assertFalse(os.path.exists(self.p(".local/share/herdr-projects")), "nothing is written to the old DATA folder at install")
        self.assertIn("files:", out)

    def test_ins30_the_codex_trust_note(self):
        out = run("install", "--root", self.root, "--yes").stdout
        self.assertIn("Codex asks once to trust its new hook: say yes in its Hooks screen", out)

    def test_ins7_ins8_a_broken_record_is_rebuilt_by_install_and_nothing_is_lost(self):
        run("install", "--root", self.root, "--yes")
        record = self.p(APP, "data", "skepr", "installed.json")
        with open(os.path.join(self.mod, "bin", "hp"), "rb") as f:
            before = f.read()
        for garbage in ("", "garbage", "[]"):
            with open(record, "w") as f:
                f.write(garbage)
            gone = run("update", "--root", self.root, "--yes", ok=False)
            self.assertEqual(gone.returncode, 1, garbage)                       # an update needs a readable record
            self.assertIn("isn't installed", gone.stderr)
            again = run("install", "--root", self.root, "--yes").stdout
            self.assertRegex(again, r"files: \d+ same\n", "the files were not touched")
            with open(record) as f:
                rec = json.load(f)
            self.assertIn("projects-sidebar", rec["mods"])
            self.assertEqual(sum(1 for r in rec["hooks"] if "hp-hook.sh" in r[2]), 6, "our six rows are in the rebuilt record, once")
            self.assertIn("whole", run("doctor", "--root", self.root).stdout)
        with open(os.path.join(self.mod, "bin", "hp"), "rb") as f:
            self.assertEqual(f.read(), before)

    def test_ins13_ins35_install_update_and_uninstall_leave_the_persons_projects_data_alone(self):
        data = {self.p(".config/herdr-projects/projects.json"): '{"version": 1, "projects": {}}\n',
                self.p(".config/herdr-projects/sidebar.json"): "{ broken",
                self.p(".config/herdr-projects/projects.json.bak-20261120T120000Z"): "old\n",
                self.p(".local/share/herdr-projects/log/hp.log"): "a line\n",
                self.p(".local/share/herdr-projects/state/news/star.json"): "{}\n"}
        for path, text in data.items():
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                f.write(text)
        stamps = {path: os.stat(path).st_mtime_ns for path in data}

        def intact(step):
            for path, text in data.items():
                with open(path) as f:
                    self.assertEqual(f.read(), text, (step, path))
                self.assertEqual(os.stat(path).st_mtime_ns, stamps[path], (step, path))
        run("install", "--root", self.root, "--yes")
        intact("install")
        run("update", "--root", self.root, "--yes")
        run("update", "--root", self.root, "--yes")
        intact("update")
        run("uninstall", "--root", self.root)
        intact("uninstall")
        self.assertFalse(os.path.exists(self.mod), "the mod itself is gone")
        self.assertFalse(os.path.lexists(self.p(".local/bin/hp")))
        for rel in (".claude/settings.json", ".codex/hooks.json"):
            if os.path.exists(self.p(rel)):
                self.assertNotIn("hp-hook.sh", open(self.p(rel)).read(), rel)

    def test_ins4_a_missing_hc_is_a_note_and_a_missing_git_stops_the_install(self):
        """Weaker than INS-4: no code 1 for hc; the fork notes it and goes on. git and python are its refusals."""
        env = {"HOME": self.root, "PATH": "/usr/bin:/bin", "SKEPR_CHANNEL": "main"}
        if shutil.which("hc", path=env["PATH"]):
            self.skipTest("an hc sits in /usr/bin or /bin here")
        done = subprocess.run([sys.executable, SKEPR, "install", "--root", self.root, "--yes", "--no-build"], env=env,
                              capture_output=True, text=True, stdin=subprocess.DEVNULL)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertRegex(done.stdout, r"hc \S+ or newer isn't on the PATH")
        self.assertTrue(os.path.isfile(os.path.join(self.mod, "bin", "hp")))
        empty = tempfile.mkdtemp(prefix="skepr-nopath-")
        self.addCleanup(shutil.rmtree, empty, True)
        other = tempfile.mkdtemp(prefix="skepr-hpi2-")
        self.addCleanup(shutil.rmtree, other, True)
        done = subprocess.run([sys.executable, SKEPR, "install", "--root", other, "--yes", "--no-build"], env={"HOME": other, "PATH": empty, "SKEPR_CHANNEL": "main"},
                              capture_output=True, text=True, stdin=subprocess.DEVNULL)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("git isn't on the PATH", done.stdout + done.stderr)
        self.assertFalse(os.path.exists(os.path.join(other, APP, "mods")), "nothing was written")


if __name__ == "__main__":
    unittest.main()
