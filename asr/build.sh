#!/bin/sh
# Builds skepr-asr: TinyASR's pinned source, checked, with Skepr's patch, and our small program over it.
# Needs cargo (Rust 1.85 or newer), curl and patch. The binary: <target>/release/skepr-asr (target: asr/target,
# or CARGO_TARGET_DIR).
#   sh asr/build.sh            build
#   sh asr/build.sh test       build, then the helper's own unit tests
# TINYASR_DIR=<folder> takes the source from a checkout of TinyASR instead of downloading it (checked all the same).
set -eu
cd "$(dirname "$0")"

commit=c2e03f26442ab2e4b9e14c3919a85eede2f86d84

if command -v sha256sum >/dev/null 2>&1; then sum='sha256sum'; else sum='shasum -a 256'; fi
# ok <file> <sha>: the file is there and is the pinned one
ok() { [ -f "$1" ] && got=$($sum "$1") && [ "${got%% *}" = "$2" ]; }

# The files of the pinned commit that the build needs, one by one, each checked against tinyasr.sha256. Not GitHub's
# source archive: it is over a gigabyte of models, and its bytes are not promised to stay the same.
cache=.build/tinyasr-$commit
rm -rf .build/tinyasr
while read -r want path; do
  if ! ok "$cache/$path" "$want"; then
    mkdir -p "$cache/$(dirname "$path")"
    if [ -n "${TINYASR_DIR:-}" ]; then
      cp "$TINYASR_DIR/$path" "$cache/$path"
    else
      curl -fsSL --retry 5 -o "$cache/$path" "https://raw.githubusercontent.com/dkaraush/tinyasr/$commit/$path" </dev/null
    fi
    if ! ok "$cache/$path" "$want"; then
      echo "Not the pinned TinyASR source (SHA-256 differs): $path" >&2
      rm -f "$cache/$path"
      exit 1
    fi
  fi
  # made anew each time, with the cache's own times, so cargo rebuilds only when something changed
  mkdir -p ".build/tinyasr/$(dirname "$path")"
  cp -p "$cache/$path" ".build/tinyasr/$path"
done < tinyasr.sha256
patch -s -p1 -d .build/tinyasr < tinyasr.patch

cargo build --release --locked
[ "${1:-}" != test ] || cargo test --release --locked
