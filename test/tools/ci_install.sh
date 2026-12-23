#!/bin/sh
# The installer against a brand-new throwaway root: dry run, install, doctor, uninstall. Used by CI; safe anywhere,
# since everything goes into the root it makes and removes.
set -eu
top=$(cd "$(dirname "$0")/../.." && pwd -P)
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
"$top/install.sh" --root "$root" --dry-run --yes
"$top/install.sh" --root "$root" --yes
python3 "$top/bin/shepherdr" doctor --root "$root"
python3 "$top/bin/shepherdr" uninstall --root "$root"
