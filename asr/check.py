#!/usr/bin/env python3
"""The real helper on the real models, with synthetic recordings made here (no microphone, nothing kept).

    python3 asr/check.py --helper asr/target/release/skepr-asr [--work DIR] [--models DIR] [--clips DIR] [--say]

Fetches the models the manifest pins (into --work, with skepr_dictation.py, so that the download is checked too), unless
--models has them unpacked. The spoken clips are made with macOS's `say` (--say writes them to --clips and stops there),
or read from --clips: the Linux build takes the ones a Mac made. Exit 1 when a result isn't what it should be.
"""
import argparse
import array
import json
import os
import random
import re
import subprocess
import sys
import tempfile
import time
import wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "bin"))
sys.dont_write_bytecode = True
import skepr_dictation as D  # noqa: E402

CLIPS = {"en": ("Samantha", "Merge the pull request, then restart the service."),
         "ru": ("Milena", "Посмотри, почему не работает кнопка отправки."),
         "stop": ("Samantha", "Stop it.")}


def words(text):
    return re.sub(r"[^\w]+", " ", text.lower().replace("ё", "е")).split()


def silence(seconds):
    return array.array("h", [0] * int(16000 * seconds))


def speak(folder, name, voice, text):
    path = os.path.join(folder, name + ".wav")
    subprocess.run(["say", "-v", voice, "-o", path, "--data-format=LEI16@16000", text], check=True, timeout=120)


def clip(folder, name):
    """The speech of a clip, without the silence `say` puts around it."""
    with wave.open(os.path.join(folder, name + ".wav")) as w:
        a = array.array("h", w.readframes(w.getnframes()))
    if not a:
        sys.exit(f"{name}: say made an empty clip (is the voice installed?)")
    loud = [i for i, v in enumerate(a) if abs(v) > 500]
    return a[loud[0]:loud[-1] + 1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--helper")
    ap.add_argument("--work")
    ap.add_argument("--models", help="a folder with the models already unpacked: nothing is downloaded")
    ap.add_argument("--clips")
    ap.add_argument("--say", action="store_true", help="only make the clips")
    a = ap.parse_args()
    work = a.work or tempfile.mkdtemp(prefix="skepr-asr-check-")
    clips = a.clips or os.path.join(work, "clips")
    os.makedirs(clips, exist_ok=True)
    if a.say or not os.path.isfile(os.path.join(clips, "en.wav")):
        for name, (voice, text) in CLIPS.items():
            speak(clips, name, voice, text)
    if a.say:
        return 0

    man = D.manifest(os.path.join(ROOT, "lib", "dictation-files.json"))
    table = os.path.join(ROOT, "lib", "dictation-words.txt")
    store = D.Store(os.path.join(work, "dictation"))
    langs = ["en", "ru", "uk"]
    if a.models:
        os.makedirs(store.folder, exist_ok=True)
        record = {}
        for e in [*D.wanted(man, langs)[1:]]:
            os.symlink(os.path.abspath(os.path.join(a.models, e["name"])), store.path(e["name"]))
            record[e["name"]] = {"sha256": e["unpacked_sha256"], "size": e["unpacked_size"]}
        with open(store.path(D.RECORD), "w") as f:
            json.dump(record, f)
    print("downloading" if not a.models else "checking the models", flush=True)
    store.download(man, langs, helper=a.helper)
    bad = [f for f in store.installed(man, verify=True) if f["state"] != "ok"]
    if bad:
        sys.exit(f"after the download: {bad}")

    en, ru, stop = (clip(clips, n) for n in ("en", "ru", "stop"))
    pad = silence(0.5)
    long = array.array("h")
    while len(long) < 16000 * 180:
        long += en + silence(1.5)
    long = long[:16000 * 180]
    random.seed(1)
    noise = array.array("h", [int(random.gauss(0, 800)) for _ in range(48000)])
    failed = []

    def ask(name, audio, picked, check, say=""):
        start = time.monotonic()
        out = D.recognise(store, man, picked, audio.tobytes(), ["Shop Site"], table)
        took = time.monotonic() - start
        ok = check(out)
        shown = json.dumps(out, ensure_ascii=False)
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {len(audio) / 16000:.1f} s, {took:.2f} s, {shown[:200]}", flush=True)
        if not ok:
            failed.append(f"{name} {say}")

    def said(text, lang):
        return lambda o: o.get("lang") == lang and words(o.get("text", "")) == words(text)

    def nothing(why):
        return lambda o: o.get("nothing") is True and o.get("why") == why

    ask("English among three", pad + en + pad, langs, said(CLIPS["en"][1], "en"))
    ask("Russian among three", pad + ru + pad, ["en", "ru"], said(CLIPS["ru"][1], "ru"))
    ask("one language picked", en, ["en"], said(CLIPS["en"][1], "en"))
    ask("quiet (-40 dB)", pad + array.array("h", [v // 100 for v in en]) + pad, ["en"], said(CLIPS["en"][1], "en"))
    ask("a short one, no silence around it", stop, ["en"], said(CLIPS["stop"][1], "en"))
    ask("silence", silence(3), ["en", "ru"], nothing("silence"))
    ask("silence, one language", silence(3), ["en"], nothing("silence"))
    ask("noise only", noise, ["en"], nothing("silence"))
    ask("a very short sound", en[:800], ["en", "ru"], nothing("silence"))
    ask("empty", silence(0), ["en"], nothing("silence"))
    # the wrong language picked: never an empty text; something else or "nothing", not the sentence
    ask("Russian with only English picked", pad + ru + pad, ["en"],
        lambda o: o.get("nothing") is True or (o.get("text") and words(o["text"]) != words(CLIPS["ru"][1])))
    ask("three minutes", long, ["en"],
        lambda o: words(o.get("text", "")).count("merge") >= 20)
    if failed:
        print("FAILED: " + "; ".join(failed))
        return 1
    print("all as expected")
    return 0


if __name__ == "__main__":
    sys.exit(main())
