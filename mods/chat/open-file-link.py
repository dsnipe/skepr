#!/usr/bin/env python3
"""Open a local file from Markdown. Called with argv, never with a shell."""
import json
import os
from pathlib import Path
import stat
import subprocess
import sys

# Only familiar document/media formats whose normal association displays them.
SAFE_SUFFIXES = frozenset((
    ".txt .md .markdown .rst .log .csv .tsv .json .yaml .yml .toml .html .htm .pdf "
    ".png .jpg .jpeg .gif .webp .avif .bmp .svg .tif .tiff .ico "
    ".mp4 .m4v .mov .webm .ogv .mp3 .wav .ogg .flac"
).split())
PACKAGES = frozenset((
    ".app .pkg .mpkg .bundle .plugin .framework .kext .prefpane .workflow .action .service .xpc "
    ".scptd .qlgenerator .saver .dmg .desktop .command .sh .scpt .jar"
).split())
SAFE_MIMES = frozenset("application/xml application/json application/pdf application/x-empty inode/x-empty".split())
# Recognised source/configuration files are opened explicitly in the system text editor,
# even when the file's normal association might be a runtime. Unknown suffixes are revealed.
SOURCE_SUFFIXES = frozenset((
    ".ts .tsx .js .jsx .mjs .cjs .rs .go .c .h .cc .cpp .hpp .cs .swift .kt .kts .java "
    ".py .pyi .rb .lua .pl .pm .php .css .scss .sass .less .sql .ini .conf .cfg .properties "
    ".xml .diff .patch .vue .svelte .astro .mdx .tex .r .ipynb .gradle .dart .zig .ex .exs "
    ".erl .hrl .clj .cljs .fs .fsx .f90 .f .m .mm .asm .s .v .sv .proto .graphql .gql .cmake"
).split())
TEXT_NAMES = frozenset("license copying readme makefile dockerfile changelog notice .gitignore .gitattributes .editorconfig".split())
SOURCE_MIMES = frozenset((
    "application/javascript application/x-javascript application/typescript application/x-httpd-php "
    "application/x-perl application/x-ruby application/xml application/json application/x-yaml "
    "application/x-empty inode/x-empty"
).split())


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
    if suffixes & PACKAGES or {Path(path).name.lower(), Path(target).name.lower()} & PACKAGES:
        return "reveal"
    if stat.S_ISDIR(mode):
        # macOS also recognises some bundle directories by their contents.
        if os.path.isfile(os.path.join(target, "Contents", "Info.plist")) or os.path.isdir(os.path.join(target, "Contents", "MacOS")):
            return "reveal"
        return "open"
    if not stat.S_ISREG(mode) or mode & 0o111:
        return "reveal"
    kinds = set()
    for name in (Path(path).name, Path(target).name):
        suffix = Path(name).suffix.lower()
        if suffix in SAFE_SUFFIXES:
            kinds.add("open")
        elif suffix in SOURCE_SUFFIXES or name.lower() in TEXT_NAMES or not suffix:
            kinds.add("text")
        else:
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
    if "text" in kinds:
        return "text" if mime.startswith("text/") or mime in SOURCE_MIMES else "reveal"
    if mime.startswith(("text/x-shellscript", "text/x-script.")):
        return "reveal"
    return "open" if mime in SAFE_MIMES or mime.startswith(("text/", "image/", "audio/", "video/")) else "reveal"


def started(argv):
    # Desktop launchers may stay alive with the app they launched.
    proc = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        return proc.wait(timeout=1) == 0
    except subprocess.TimeoutExpired:
        return True


def linux_text_editor(path):
    """Use the user's text/plain association, never the source file's runtime association."""
    try:
        desktop = subprocess.run(["xdg-mime", "query", "default", "text/plain"],
                                 capture_output=True, text=True, timeout=3, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return False
    if not desktop.endswith(".desktop") or Path(desktop).name != desktop or desktop.startswith("-") or "\n" in desktop:
        return False
    try:
        if started(["gtk-launch", desktop, path]):
            return True
    except OSError:
        pass
    # On a desktop without gtk-launch, GIO can open the same installed application.
    data = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    dirs = (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":")
    for root in [data, *dirs]:
        app = Path(root) / "applications" / desktop
        if app.is_absolute() and app.is_file():
            try:
                return started(["gio", "launch", str(app), path])
            except OSError:
                return False
    return False


def launch(path, action):
    if sys.platform == "darwin":
        flags = {"reveal": ["-R"], "text": ["-t"], "open": []}[action]
        return subprocess.run(["open", *flags, path], capture_output=True, timeout=8).returncode == 0
    if sys.platform.startswith("linux"):
        if action == "text":
            if linux_text_editor(path):
                return True
            action = "reveal"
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
        return started(["xdg-open", path])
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
        shown = launch(path if action == "reveal" else target, action)
        return {"status": "ok" if shown else "failed", "path": path}
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"status": "failed", "path": path}


if __name__ == "__main__":
    print(json.dumps(open_link(*sys.argv[1:])))
