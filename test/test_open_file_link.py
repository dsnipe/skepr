"""File links use real temporary files and classify before any opener is called."""
import home_guard  # noqa: F401
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("file_link", ROOT / "mods/chat/open-file-link.py")
link = importlib.util.module_from_spec(spec)
spec.loader.exec_module(link)


class FileLink(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)

    def file(self, name, data=b"A report\n", mode=0o644):
        path = self.folder / name
        path.write_bytes(data)
        path.chmod(mode)
        return str(path)

    def action(self, path):
        return link.disposition(path, os.path.realpath(path))

    @unittest.skipUnless(shutil.which("file"), "file is required for content classification")
    def test_documents_and_folders_open(self):
        self.assertEqual(self.action(self.file("notes with spaces.md")), "open")
        self.assertEqual(self.action(self.file("index.html", b"<!doctype html><html><body>Guide</body></html>")), "open")
        self.assertEqual(self.action(self.file("guide.pdf", b"%PDF-1.7\n")), "open")
        self.assertEqual(self.action(str(self.folder)), "open")
        readme = self.file("README.md", b"# Guide\n\n```java\npublic class Example {}\n```\n")
        self.assertEqual(self.action(readme), "open")
        # file(1) sometimes labels this Markdown with the language of its examples.
        with patch.object(link.subprocess, "run") as run:
            run.return_value.stdout = "text/x-java\n"
            self.assertEqual(self.action(readme), "open")

    @unittest.skipUnless(shutil.which("file"), "file is required for content classification")
    def test_source_and_extensionless_text_use_editor(self):
        for name, body in [("main.rs", b"fn main() {}\n"), ("main.ts", b"const n: number = 1;\n"),
                           ("main.py", b"def main():\n    return 1\n"), ("LICENSE", b"Permission granted.\n"),
                           ("Makefile", b"all:\n\techo hello\n"), ("style.css", b"body { color: red; }\n"),
                           ("change.patch", b"A patch\n"), ("settings.ini", b"[app]\nname=demo\n")]:
            with self.subTest(name=name):
                self.assertEqual(self.action(self.file(name, body)), "text")
        self.assertEqual(self.action(self.file("run.py", b"#!/usr/bin/env python3\nprint(1)\n")), "reveal")
        self.assertEqual(self.action(self.file("run.js", mode=0o755)), "reveal")
        self.assertEqual(self.action(self.file("unknown.rs", b"\x00\x01\x02\xff")), "reveal")
        with patch.object(link, "launch", return_value=True) as launch:
            path = self.file("file with spaces.ts", b"const n = 1;\n")
            self.assertEqual(link.open_link(path, "")["status"], "ok")
            launch.assert_called_with(os.path.realpath(path), "text")

    def test_programs_unknowns_and_symlinks_only_reveal(self):
        for suffix in (".command", ".sh", ".scpt", ".jar", ".pkg", ".dmg", ".desktop", ".zip", ".unknown"):
            with self.subTest(suffix=suffix):
                self.assertEqual(self.action(self.file("program" + suffix)), "reveal")
        self.assertEqual(self.action(self.file("executable.txt", mode=0o755)), "reveal")
        app = self.folder / "Program.app"
        app.mkdir()
        self.assertEqual(self.action(str(app)), "reveal")
        disguised = self.folder / "Disguised"
        (disguised / "Contents" / "MacOS").mkdir(parents=True)
        self.assertEqual(self.action(str(disguised)), "reveal")
        alias = self.folder / "looks-like-a-report.md"
        alias.symlink_to(self.folder / "executable.txt")
        self.assertEqual(self.action(str(alias)), "reveal")
        alias.unlink()
        alias.symlink_to(app)
        self.assertEqual(self.action(str(alias)), "reveal")
        script = self.file("script.txt", b"#!/bin/sh\necho hello\n")
        self.assertEqual(self.action(script), "reveal")
        desktop = self.file("launcher.txt", b"[Desktop Entry]\nType=Application\nExec=example\n")
        self.assertEqual(self.action(desktop), "reveal")

    def test_paths_use_session_folder_then_its_git_root(self):
        from_root = self.file("root.md")
        nested = self.folder / "nested"
        nested.mkdir()
        subprocess.run(["git", "init", "-q", str(self.folder)], check=True)
        self.assertEqual(os.path.realpath(link.resolve("root.md", str(nested))), os.path.realpath(from_root))
        self.assertEqual(link.resolve("not-there.md", str(nested)), str(nested / "not-there.md"))
        self.assertEqual(link.resolve("~/report.md", str(nested)), os.path.expanduser("~/report.md"))
        self.assertEqual(link.resolve("root.md", ""), "root.md")

    def test_missing_and_remote_style_relative_path_do_not_launch(self):
        with patch.object(link, "launch") as launch:
            self.assertEqual(link.open_link("gone.md", str(self.folder)), {"status": "missing", "path": str(self.folder / "gone.md")})
            self.assertEqual(link.open_link("relative.md", ""), {"status": "missing", "path": "relative.md"})
            launch.assert_not_called()

    def test_executable_and_document_take_different_argv_routes(self):
        path = self.file("report; echo dangerous.md")
        executable = self.file("program.sh")
        with patch.object(link, "launch", return_value=True) as launch:
            self.assertEqual(link.open_link(path, "")["status"], "ok")
            launch.assert_called_with(os.path.realpath(path), "open")
            self.assertEqual(link.open_link(executable, "")["status"], "ok")
            launch.assert_called_with(executable, "reveal")
        with patch.object(link.sys, "platform", "darwin"), patch.object(link.subprocess, "run") as run:
            run.return_value.returncode = 0
            self.assertTrue(link.launch(executable, "reveal"))
            self.assertEqual(run.call_args.args[0], ["open", "-R", executable])
            self.assertTrue(link.launch(path, "open"))
            self.assertEqual(run.call_args.args[0], ["open", path])
            self.assertTrue(link.launch(path, "text"))
            self.assertEqual(run.call_args.args[0], ["open", "-t", path])
        with patch.object(link.sys, "platform", "linux"), patch.object(link.subprocess, "run") as run, patch.object(link.subprocess, "Popen") as popen:
            run.return_value.returncode = 1
            popen.return_value.wait.return_value = 0
            self.assertTrue(link.launch(executable, "reveal"))
            self.assertIn("org.freedesktop.FileManager1.ShowItems", run.call_args.args[0])
            self.assertEqual(popen.call_args.args[0], ["xdg-open", str(self.folder)])
            self.assertTrue(link.launch(path, "open"))
            self.assertEqual(popen.call_args.args[0], ["xdg-open", path])

    def test_linux_source_launches_configured_text_editor_or_reveals(self):
        path = self.file("script.js")
        with patch.object(link.sys, "platform", "linux"), patch.object(link.subprocess, "run") as run, patch.object(link.subprocess, "Popen") as popen:
            run.return_value.stdout = "editor.desktop\n"
            popen.return_value.wait.return_value = 0
            self.assertTrue(link.launch(path, "text"))
            self.assertEqual(run.call_args.args[0], ["xdg-mime", "query", "default", "text/plain"])
            self.assertEqual(popen.call_args.args[0], ["gtk-launch", "editor.desktop", path])
            run.return_value.stdout = ""
            run.return_value.returncode = 1
            self.assertTrue(link.launch(path, "text"))
            self.assertEqual(popen.call_args.args[0], ["xdg-open", str(self.folder)])
