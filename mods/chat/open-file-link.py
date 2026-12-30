#!/usr/bin/env python3
"""Open a local file from Markdown. Called with argv, never with a shell."""
import json
import os
from pathlib import Path
import stat
import subprocess
import sys

# Only familiar document/media formats whose normal association displays them.
SAFE_SUFFIXES = frozenset(".txt .md .markdown .rst .log .csv .tsv .json .yaml .yml .toml .html .htm .pdf .png .jpg .jpeg .gif .webp .avif .bmp .svg .tif .tiff .ico .mp4 .m4v .mov .webm .ogv .mp3 .wav .ogg .flac".split())
PACKAGES = frozenset(".app .pkg .mpkg .bundle .plugin .framework .kext .prefpane .workflow .action .service .xpc .scptd .qlgenerator .saver .dmg .desktop .command .sh .scpt .jar".split())
SAFE_MIMES = frozenset("text/plain text/markdown text/html text/csv text/tab-separated-values text/xml application/xml application/json application/pdf application/x-empty inode/x-empty".split())


def resolve(path, folder):
    if path.startswith("~/"):
        return os.path.expanduser(path)
    if os.path.isabs(path) or not folder or not os.path.isabs(folder):
        return path
    candidate = os.path.join(folder, path)
    if os.path.lexists(candidate):
        return candidate
    # The agent may write from inside a repository but give a path from its root.
    try:
        root = subprocess.run(["git", "-C", folder, "rev-parse", "--show-toplevel"],
                              capture_output=True, text=True, timeout=3, check=True).stdout.rstrip("\n")
        fallback = os.path.join(root, path)
        if os.path.isabs(root) and os.path.lexists(fallback):
            return fallback
    except (OSError, subprocess.SubprocessError):
        pass
    return candidate


def disposition(path, target):
    """Reveal unknown types, executable files, packages and disguised binaries."""
    mode = os.stat(target).st_mode
    suffixes = {Path(p).suffix.lower() for p in (path.rstrip("/"), target)}
    if suffixes & PACKAGES:
        return "reveal"
    if stat.S_ISDIR(mode):
        # macOS also recognises some bundle directories by their contents.
        if os.path.isfile(os.path.join(target, "Contents", "Info.plist")) or os.path.isdir(os.path.join(target, "Contents", "MacOS")):
            return "reveal"
        return "open"
    if not stat.S_ISREG(mode) or mode & 0o111 or not suffixes <= SAFE_SUFFIXES:
        return "reveal"
    try:
        # A desktop launcher can be identified by its contents even under a document name.
        with open(target, "rb") as f:
            header = f.read(4096)
            if header.startswith(b"#!") or b"[Desktop Entry]" in header:
                return "reveal"
        mime = subprocess.run(["file", "-b", "--mime-type", "--", target],
                              capture_output=True, text=True, timeout=3, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return "reveal"
    if mime.startswith(("text/x-shellscript", "text/x-script.")):
        return "reveal"
    return "open" if mime in SAFE_MIMES or mime.startswith(("text/", "image/", "audio/", "video/")) else "reveal"


def launch(path, action):
    if sys.platform == "darwin":
        return subprocess.run(["open", "-R", path] if action == "reveal" else ["open", path],
                              capture_output=True, timeout=8).returncode == 0
    if sys.platform.startswith("linux"):
        if action == "reveal":
            # FileManager1 selects the item without activating it. If the desktop doesn't
            # provide that service, its containing directory is safe to open instead.
            try:
                r = subprocess.run(["gdbus", "call", "--session", "--dest", "org.freedesktop.FileManager1",
                                    "--object-path", "/org/freedesktop/FileManager1", "--method",
                                    "org.freedesktop.FileManager1.ShowItems", json.dumps([Path(path).as_uri()]), ""],
                                   capture_output=True, timeout=3)
                if r.returncode == 0:
                    return True
            except (OSError, subprocess.SubprocessError):
                pass
            path = os.path.dirname(path)
        # xdg-open may stay alive with the app it launched. Do not wait for the app to close.
        proc = subprocess.Popen(["xdg-open", path], stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            return proc.wait(timeout=1) == 0
        except subprocess.TimeoutExpired:
            return True
    return False


def open_link(path, folder):
    try:
        path = resolve(path, folder)
        if not os.path.isabs(path):
            return {"status": "missing", "path": path}
        # Inspect the canonical target and open that target, so a symlink with a safe-looking
        # name cannot launch a program or package. Reveal the original item's name instead.
        target = os.path.realpath(path)
        action = disposition(path, target)
    except FileNotFoundError:
        return {"status": "missing", "path": path}
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"status": "failed", "path": path}
    try:
        shown = launch(target if action == "open" else path, action)
        return {"status": "ok" if shown else "failed", "path": path}
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"status": "failed", "path": path}


if __name__ == "__main__":
    print(json.dumps(open_link(*sys.argv[1:])))
