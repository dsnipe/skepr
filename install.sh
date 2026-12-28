#!/bin/sh
# Skepr's installer: puts the Skepr layout, its mods and helpers into your Herdr app.
# ./install.sh [--root DIR] [--dry-run] [--guard] ...   (bin/skepr install --help for all)
# ./install.sh --web                                   web only: no herdr-app (the service, the web app, herdr-task)
# A fresh clone goes to the newest release first; --channel main installs the newest main (docs/upgrading.md).
# `skepr update` updates; `skepr uninstall` takes it all back out.
here=$(cd "$(dirname "$0")" && pwd -P)
command -v python3 >/dev/null 2>&1 || { echo "Skepr needs python3 (3.8 or newer)." >&2; exit 1; }
exec python3 "$here/bin/skepr" install "$@"
