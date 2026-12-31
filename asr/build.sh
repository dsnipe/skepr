#!/bin/sh
# Builds skepr-asr: TinyASR's pinned source, checked, with Skepr's patch, and our small program over it.
# Needs cargo (Rust 1.85 or newer), curl and patch. The binary: <target>/release/skepr-asr (target: asr/target,
# or CARGO_TARGET_DIR).
#   sh asr/build.sh            build
#   sh asr/build.sh test       build, then the helper's own unit tests
# TINYASR_TARBALL=<file> takes an already downloaded source archive (checked all the same).
set -eu
cd "$(dirname "$0")"

commit=c2e03f26442ab2e4b9e14c3919a85eede2f86d84
sha=82870d17bd0e51d6fb8deb00000680b8bc4bdb21c8aac2802f69ab1b060cdd10

mkdir -p .build
tar=${TINYASR_TARBALL:-.build/tinyasr-$commit.tar.gz}
if [ ! -f "$tar" ]; then
  curl -fL --retry 5 -o "$tar.part" "https://codeload.github.com/dkaraush/tinyasr/tar.gz/$commit"
  mv "$tar.part" "$tar"
fi
if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$tar"); else got=$(shasum -a 256 "$tar"); fi
if [ "${got%% *}" != "$sha" ]; then
  echo "The TinyASR source is not the pinned one (SHA-256 ${got%% *}): $tar" >&2
  case $tar in .build/*) rm -f "$tar" ;; esac
  exit 1
fi

# made anew each time, with the archive's own times, so cargo rebuilds only when something changed
rm -rf .build/tinyasr
mkdir .build/tinyasr
tar -xzf "$tar" -C .build/tinyasr --strip-components 1 --exclude='*/models/*' --exclude='*/benchmark*' --exclude='*/web/*'
patch -s -p1 -d .build/tinyasr < tinyasr.patch

cargo build --release --locked
[ "${1:-}" != test ] || cargo test --release --locked
