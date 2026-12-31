# Dictation on this machine

For developers. Speech to text without a key and without a cloud: Telegram's
[TinyASR](https://github.com/dkaraush/tinyasr) in a small program of our own. Nothing in the window or the web app uses it
yet; this page is what the next step builds on.

```text
asr/                        the helper, skepr-asr: src/, tinyasr.patch, tinyasr.sha256, build.sh, check.py, manifest.py
bin/skepr_dictation.py      what is there, download, check, swap in, remove, and one recording through the helper
lib/dictation-files.json    every file with URL, size and SHA-256
lib/dictation-words.txt     the word list (dictation-words.md)
licenses/dictation.txt      what all of it is made of
.github/workflows/asr.yml   builds and runs the helper when its files change; publishes it when a person asks
```

## The command

```sh
skepr dictation status --langs en,ru          # what is there, what a download would fetch (--verify reads every file)
skepr dictation download --langs en,ru        # only when the person asks; --helper FILE puts in a locally built helper
skepr dictation recognise --langs en,ru < pcm # 16 kHz mono signed 16-bit PCM in, one line of JSON out
skepr dictation remove
```

`--json` gives `status` and `download` as JSON lines. `download` also keeps how far it is in `progress.json` in the
files' folder (`{"state": "running"|"done"|"failed", "done", "total", "why", "beat"}`), for a window that can't read a
command's output as it comes. The files live in Skepr's data folder, `dictation/` (`~/.local/share/skepr/dictation`).
Nothing is downloaded by an install or an update. `skepr doctor` lists and checks what is there; uninstall removes it.

`recognise` answers with one of:

```json
{"text": "Merge the pull request.", "lang": "en", "ms": 210}
{"nothing": true, "why": "silence", "lang": null, "ms": 23}
{"error": "the helper took too long and was stopped"}
```

`why` is `silence` (no speech heard) or `no-words` (speech heard, nothing written: often a language that isn't the
spoken one). The text is never empty.

## The files

The helper, Silero VAD, the language detector (only for two or more languages) and one model pack per group of picked
languages (`en-ru-uk`, `en-es-it-pt`, `fr-de`, …): for English and Russian about 39 MB. Models come from TinyASR's pinned
commit, gzipped; both the download and the unpacked file are checked. Each file is fetched beside its place, and they go
in together once all are right. A wrong hash deletes the file and says so. A new hash in the manifest shows as
`outdated`; the old file keeps working until the person downloads.

## The helper

`skepr-asr` starts for one recording and exits: no daemon. It takes the picked languages with the pack of each
(`--lang en=…/en-ru-uk.tzf`), and detects only among them, only when there are two or more. The phrases (the person's
space and project names and task id prefixes, then the word list, at most 600) bias the recogniser; the spoken forms of
the list are then rewritten. `bin/skepr_dictation.py` gathers the names on this machine only: the window's spaces
(`herdr-app ls`), the task lists and projects.json. The list's words and names of several words get their own casing
back; a single word of yours only biases, or a task prefix such as NOTE would take over the word "note".

A short recording that starts right on its first word often came out empty. When speech was heard and nothing written,
the helper tries once more with 0.3 s of silence around it. Silence is not added the first time, because it changes some
good results too.

## Building it

Rust 1.85 or newer, `curl` and `patch`. `build.sh` downloads only the source files the build needs from the pinned
TinyASR commit and checks each against `asr/tinyasr.sha256` (`TINYASR_DIR=<checkout>` takes them from disk):

```sh
sh asr/build.sh test
python3 asr/check.py --helper asr/target/release/skepr-asr
python3 bin/skepr dictation download --langs en,ru --helper asr/target/release/skepr-asr
```

The second line runs the real helper on the pinned models (about 40 MB) with synthetic clips made by macOS's `say`; on
Linux give it a Mac's clips with `--clips`. The third puts a locally built helper into your own install, which is how to
use dictation until a helper is published.

## Publishing the helper

Publishing a binary for others is the maintainer's decision. Once it is taken:

1. Run the workflow **Dictation helper** on `main` with **publish** ticked. It builds, checks and attaches the three
   binaries and their licences to a release `asr-<version>` (the version in `asr/Cargo.toml`). Not a `v*` tag: those are
   Skepr's versions, and Skepr takes only them for releases.
2. Put the manifest entries the run printed into `lib/dictation-files.json`, or download its `release` artifact and run
   `python3 asr/manifest.py <folder> --write`, and commit that.

A change to the helper needs a new version in `asr/Cargo.toml` before it is published.
