#!/bin/sh
# The installer against a brand-new throwaway root: dry run, install, doctor, uninstall. Used by CI; safe anywhere,
# since everything goes into the root it makes and removes.
set -eu
top=$(cd "$(dirname "$0")/../.." && pwd -P)
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
# this checkout, not the newest release: a runner's clone of main looks like a person's fresh one
"$top/install.sh" --root "$root" --dry-run --yes --channel main
"$top/install.sh" --root "$root" --yes --channel main
python3 "$top/bin/skepr" doctor --root "$root"
python3 "$top/bin/skepr" uninstall --root "$root"
