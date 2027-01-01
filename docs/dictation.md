# Dictation on this machine

Speech to text without a key and without a cloud: Telegram's [TinyASR](https://github.com/dkaraush/tinyasr) in a small
program of our own. The window on a Mac uses it for [dictation](#in-the-window); the web app, a phone and the Linux window
use ElevenLabs.

```text
asr/                        the helper, skepr-asr: src/, tinyasr.patch, tinyasr.sha256, build.sh, check.py, manifest.py
bin/skepr_dictation.py      what is there, download, check, swap in, remove, and one recording through the helper
lib/dictation-files.json    every file with URL, size and SHA-256
lib/dictation-words.txt     the word list (dictation-words.md)
licenses/dictation.txt      what all of it is made of
.github/workflows/asr.yml   builds and runs the helper when its files change; publishes it when a person asks
```

## In the window

**Settings › Dictation** says who writes a recording down: **On this computer** or **ElevenLabs**. Until you pick one:
ElevenLabs when there is a key (nothing changes and nothing downloads), else this computer. Voice calls don't matter: it
works with them off.

For this computer you also pick the languages you speak (none is picked for you), see what is downloaded and its size,
press **Download** or **Remove**, and keep a short list of your own words. The settings live in
`~/.config/skepr/settings.json` under `everywhere.dictation` (`engine`, `langs`, `words`), so they are copied to your
linked machines with the rest of Settings.

- **The first press** of the mic, with nothing downloaded, asks for your languages, says how much it will download and
  waits for **Download**. When no helper is published for this computer it says so instead (see
  [Publishing](#publishing-the-helper)).
- **Recording** looks as before: Cancel and Done. The words land at Done, not while you speak.
  [Its keys](#finishing-a-recording).
- **When it fails**, the card says which: *Nothing recognised. Check your languages in Settings.*, a failed download, or
  the helper not working. The recording is kept until you press **Try again**, **Discard** it, or record another. Try again stays on this
  computer, also if you have picked ElevenLabs meanwhile.
- **Your yes is kept**: after **Download**, on the card or in Settings, it stays On this computer until you change it,
  also if you add an ElevenLabs key later.
- **Nothing leaves the machine.** The recorder opens no socket, no key is read, and the helper has no network code.
  `test/test_dictation_files.py` and `service/dictation-local.test.ts` run both with every way out watched, and
  `asr/check.py` runs the real helper with macOS refusing all network.

## Finishing a recording

With either engine, while a recording runs in the chat that has the keyboard (the row says so when it has room):

| Key | What it does |
|---|---|
| Enter | Finishes it, writes it down and sends it at once, with what was already typed, as one message. Ctrl+Enter holds it until the agent is free, as when typed. |
| Ctrl+Shift+D, the check mark | Finishes it and leaves the words in the box, to edit. |
| Esc, the red X | Drops the recording. The box stays as it was. |

- What is sent goes as anything Enter sends: with attachments and a quoted message, to an agent that works or asks.
- While it says *Writing…*, Enter sends it once written, also after Ctrl+Shift+D. **Try again**'s words only go into
  the box; Enter sends what is typed meanwhile, as ever.
- A chat closed while it writes (another task picked in its dialog) gets the words in its box when you open it again.
- Nothing is sent when nothing was recognised, something failed or you cancelled, and what you typed stays. Nor when you
  are in another chat as the words arrive, or changed the box meanwhile: the words then go into that box for you to send.
- Shift+Enter, an open `/` or `@` list and an input method that is composing keep their keys.
- The web app has the same keys on a keyboard; on a phone nothing changes.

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
Nothing is downloaded by an install or an update. `recognise` takes a WAV file too. `skepr doctor` lists and checks what is there; uninstall removes it.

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
(`herdr-app ls`), the task lists and projects.json. The list's words get their own casing back, and so do names of
several words written unlike ordinary ones ("macOS app"). Any other name or word of yours only biases, or a space called
"Review Round" or a task prefix such as NOTE would capitalise the same words in normal speech.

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
use dictation on a system with no published helper (macOS on arm64 or x86-64 and Linux x86-64 have one).

## Publishing the helper

Publishing a binary for others is the maintainer's decision. Once it is taken:

1. Run the workflow **Dictation helper** on `main` with **publish** ticked. It builds, checks and attaches the three
   binaries and their licences to a pre-release `asr-<version>` (the version in `asr/Cargo.toml`), never GitHub's
   "Latest". Not a `v*` tag: those are Skepr's versions, and Skepr takes only them for releases.
2. Put the manifest entries the run printed into `lib/dictation-files.json`, or download its `release` artifact and run
   `python3 asr/manifest.py <folder> --write`, and commit that.

A change to the helper needs a new version in `asr/Cargo.toml` before it is published.
