#!/usr/bin/env python3
"""The helper entries of lib/dictation-files.json for a set of built binaries.

    python3 asr/manifest.py <folder with skepr-asr-<version>-<system>> [--write]

Prints the "helper" object; --write puts it into the manifest. The version is Cargo.toml's, the URLs are where the
asr workflow publishes (a release of its own, tagged asr-<version>: not a v* tag, which is Skepr's own version).
"""
import argparse
import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, "lib", "dictation-files.json")
REPO = "https://github.com/dsnipe/skepr"
SYSTEMS = ("darwin-arm64", "darwin-x86_64", "linux-x86_64")


def version():
    with open(os.path.join(ROOT, "asr", "Cargo.toml"), encoding="utf-8") as f:
        return re.search(r'^version = "([^"]+)"', f.read(), re.M).group(1)


def tag(v):
    return f"asr-{v}"


def helper(folder, v):
    files = {}
    for system in SYSTEMS:
        name = f"skepr-asr-{v}-{system}"
        with open(os.path.join(folder, name), "rb") as f:
            data = f.read()
        files[system] = {"url": f"{REPO}/releases/download/{tag(v)}/{name}", "size": len(data),
                         "sha256": hashlib.sha256(data).hexdigest()}
    return {"version": v, "files": files}


def put(text, entry):
    """The manifest's text with the "helper" object replaced, the rest left byte for byte."""
    start = text.index(' "helper": {')
    end = text.index('\n "vad":', start)
    body = json.dumps(entry, indent=2).replace("\n", "\n ")
    return f'{text[:start]} "helper": {body},{text[end:]}'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", nargs="?")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--tag", action="store_true", help="only print the release's tag")
    a = ap.parse_args()
    if a.tag:
        print(tag(version()))
        return 0
    if not a.folder:
        ap.error("which folder?")
    entry = helper(a.folder, version())
    if a.write:
        with open(MANIFEST, encoding="utf-8") as f:
            text = put(f.read(), entry)
        with open(MANIFEST, "w", encoding="utf-8") as f:
            f.write(text)
    print(json.dumps(entry, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
