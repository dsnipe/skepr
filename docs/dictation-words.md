# The dictation word list

[`lib/dictation-words.txt`](../lib/dictation-words.txt) holds English developer words people say inside another
language: git, review, CI, web, server and agent talk. Nothing in Skepr reads it yet. It is kept for dictation on the
person's own machine, which is being tried with Telegram's [TinyASR](https://github.com/dkaraush/tinyasr) (commit
`c2e03f26`) and is not decided.

One word a line, the written form first; after `=`, how it is spoken in Russian:

```text
merge = мёрдж, мерж, мердж
```

Add a line where it fits. Only borrowings go after `=`: an everyday Russian word there would turn ordinary speech into
English. `test/test_dictation_words.py` checks the file.

## What it is for

Two uses, and both are needed:

1. **Before recognition:** the written forms bias the recogniser towards them.
2. **After it:** the spoken forms are replaced by the written ones, whole words only, in that exact form: "баг" is
   replaced, "баги" and "в бэкенде" are not (adding them would lose the plural, or the case). The same step puts back the
   list's own casing, because a biased recogniser also writes "Pull Request" in the middle of a sentence.

Measured in December 2026 on 144 clips on a Mac: 64 synthetic ones (macOS voices; half with noise added) and 80
recordings of real people from FLEURS (40 Russian, 40 English). Counted: of 116 English terms in the synthetic mixed
Russian and English clips, how many came out written in English.

| | Terms in English |
|---|---|
| Engine alone | 19 |
| Spoken-form table only | 49 |
| Word list only | 55 |
| Both | 60 |

Synthetic voices are a stand-in: real speech has more inflected forms, which the table misses. The table changed nothing in the plain Russian recordings. The list changed 3 of the 40 English ones (word errors 5.8%
to 6.0%) and put two words into synthetic mixed clips that were said in Russian or not at all.

## The engine's limit

As published, TinyASR takes at most **32** words from a text of likely words, or 64 phrases passed one by one, and
drops the rest without saying so. The list above needs that limit raised (one line in its `src/context.rs`) and a C
function that passes phrases. A phrase the model writes as a single piece (many short common words) is skipped too.

## How long it may get

Times are from one run on a busy Mac, so compare them with each other only: at 600 recognition takes about twice as long
as with no list, which is still well under a second for a short recording.

| Phrases | Time for the 144 clips | Words nobody said, real recordings |
|---|---|---|
| none | 19.8 s | - |
| 64 | 22.4 s | 0 |
| 300 | 30.8 s | 0 |
| 600 | 38.4 s | 0 |
| 1200 | 51.5 s | 1 |
| 2400 | 80.6 s | 3 |

So the cap is **600**: the person's own names (projects, spaces, task id prefixes) first, then this list. Above 300 the
extra words here were random dictionary words; real names may be confused with speech more often than those. A run
with one machine's real names (a few dozen) added changed two of the 64 synthetic ones and none of the
real recordings; no name appeared that nobody said.

A stronger bias (score 2.0 against the default 1.3) got more terms right, but started putting words into real English
speech, so the default stays.

## How the list was made

Written by hand in December 2026 from the words used to direct coding agents, in Skepr's own documentation and in
everyday git, review, CI, web and server talk. No recording, chat or private text was read. It will grow.
