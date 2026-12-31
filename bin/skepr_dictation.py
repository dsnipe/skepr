"""Dictation on this machine: the helper program (asr/) and the model files it reads, and one recording through it.
`skepr dictation` (bin/skepr) is the way in; docs/dictation.md says how the files reach a machine.

Nothing is downloaded unless the person asks: only download() fetches. A file is fetched beside its place, checked
against lib/dictation-files.json, and all of them go in together once each one is right.
"""
import errno
import fcntl
import glob
import gzip
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import tempfile
import time

HELPER = "skepr-asr"
RECORD = "installed.json"   # {name: {"sha256", "size", "local"?}} of what is in the folder
STAGE = ".new"
PROGRESS = "progress.json"
SPARE = 50 * 1024 * 1024    # room to leave free beyond what a download needs
MOST_AUDIO = 16000 * 2 * 600


class Problem(Exception):
    """Something to tell the person, in words."""


def manifest(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def system():
    """"darwin-arm64", "linux-x86_64"...: the key of the helper's build for this computer."""
    machine = platform.machine().lower()
    machine = {"amd64": "x86_64", "aarch64": "arm64"}.get(machine, machine)
    return f"{platform.system().lower()}-{machine}"


def languages(man):
    """Every language code, with the pack it is taken from."""
    out = {}
    for pack in man["packs"]:
        for code in pack["langs"]:
            out.setdefault(code, pack["name"])
    return out


def choose(man, langs):
    """{code: pack name} for the picked codes, using as few packs as it takes."""
    known = languages(man)
    unknown = [c for c in langs if c not in known]
    if unknown or not langs:
        raise Problem("no language picked" if not langs else f"no model for {', '.join(unknown)}")
    left, out = list(dict.fromkeys(langs)), {}
    while left:
        best = max(man["packs"], key=lambda p: sum(c in p["langs"] for c in left))   # the first of equals
        for code in [c for c in left if c in best["langs"]]:
            out[code] = best["name"]
            left.remove(code)
    return out


def entry_helper(man, key=None):
    """The published helper for this computer as a manifest entry, or None."""
    got = man["helper"]["files"].get(key or system())
    return {**got, "name": HELPER, "executable": True} if got else None


def wanted(man, langs, key=None):
    """The files the picked languages need: the helper first. The language detector only for two or more."""
    packs = set(choose(man, langs).values())
    helper = entry_helper(man, key)
    out = [helper or {"name": HELPER, "unpublished": True}, man["vad"]]
    out += [man["lid"]] if len(set(langs)) > 1 else []
    return out + [p for p in man["packs"] if p["name"] in packs]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _write(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=1, sort_keys=True) + "\n")
    os.replace(tmp, path)


class Store:
    """The folder of the files: <Skepr's data>/dictation."""

    def __init__(self, folder):
        self.folder = folder

    def path(self, name):
        return os.path.join(self.folder, name)

    def record(self):
        try:
            with open(self.path(RECORD), encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def state(self, entry, verify=False):
        """"ok", "missing", "outdated" (the manifest has another file now), "damaged" (not what was put there) or
        "unpublished" (the helper has no build to fetch and none was given). verify: read the whole file."""
        name = entry["name"]
        kept = self.record().get(name)
        if not kept or not os.path.isfile(self.path(name)):
            return "unpublished" if entry.get("unpublished") else "missing"
        if os.path.getsize(self.path(name)) != kept["size"] or (verify and sha256(self.path(name)) != kept["sha256"]):
            return "damaged"
        # a helper built here (--helper) is the person's choice: it stays until they remove it
        if kept.get("local") or entry.get("unpublished"):
            return "ok"
        return "ok" if kept["sha256"] == entry.get("unpacked_sha256", entry["sha256"]) else "outdated"

    def installed(self, man, verify=False):
        """[{"name", "state", "bytes"}] of what is in the folder."""
        known = {e["name"]: e for e in [man["vad"], man["lid"], *man["packs"]]}
        helper = entry_helper(man)
        known[HELPER] = helper or {"name": HELPER, "unpublished": True}
        return [{"name": name, "state": self.state(known[name], verify) if name in known else "outdated",
                 "bytes": kept.get("size", 0)} for name, kept in sorted(self.record().items())]

    def status(self, man, langs, verify=False, key=None):
        files = [{"name": e["name"], "state": self.state(e, verify), "bytes": e.get("size", 0)}
                 for e in wanted(man, langs, key)]
        return {"ready": all(f["state"] == "ok" for f in files), "files": files,
                "download": sum(f["bytes"] for f in files if f["state"] not in ("ok", "unpublished"))}

    def locked(self):
        os.makedirs(self.folder, exist_ok=True)
        f = open(self.path(".lock"), "w")
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            f.close()
            raise Problem("another download is running")
        return f

    def download(self, man, langs, report=lambda done, total, name: None, helper=None, key=None):
        """Fetches what is missing, outdated or damaged for these languages; helper: a locally built helper to put in
        instead of a published one. -> the names put in. Raises Problem, leaving what was there as it was.
        How far it is stays in progress.json for whoever draws it."""
        try:
            lock = self.locked()
        except OSError as e:
            raise Problem(f"can't write the files: {e.strerror}")
        with lock:
            last = [0.0]

            def progress(state, done=0, total=0, why=""):
                _write(self.path(PROGRESS), {"state": state, "done": done, "total": total, "why": why, "beat": int(time.time() * 1000)})

            def say(done, total, name):
                report(done, total, name)
                if time.monotonic() - last[0] >= 0.5 or done >= total:
                    last[0] = time.monotonic()
                    progress("running", done, total)

            try:
                got = self._download(man, langs, say, helper, key)
            except BaseException as e:
                try:
                    progress("failed", why=str(e) if isinstance(e, Problem) else "the download was stopped")
                except OSError:
                    pass
                raise
            progress("done")
            return got

    def _download(self, man, langs, report, helper, key):
        if helper and not os.path.isfile(helper):
            raise Problem(f"no such file: {helper}")
        try:
            stage = self.path(STAGE)
            os.makedirs(stage, exist_ok=True)
            need = []
            for e in wanted(man, langs, key):
                if e["name"] == HELPER and helper:
                    continue
                if self.state(e, verify=True) == "ok":
                    continue
                if e.get("unpublished"):
                    raise Problem(f"no helper is published for this computer ({key or system()}) yet: build it with "
                                  "`sh asr/build.sh` and give it with --helper")
                need.append(e)
            room = sum(e["size"] + e.get("unpacked_size", e["size"]) for e in need)
            if need and shutil.disk_usage(self.folder).free < room + SPARE:
                raise Problem(f"not enough room on the disk: the download needs {(room + SPARE) // 1_000_000} MB free")
            total, done, ready = sum(e["size"] for e in need), 0, []
            for e in need:
                ready.append((e, self._fetch(e, stage, lambda n: report(done + n, total, e["name"]))))
                done += e["size"]
                report(done, total, e["name"])
            if helper:
                ready.append(self._local(helper, stage))
            record = self.record()
            for e, path in ready:   # everything is right: all go in
                os.replace(path, self.path(e["name"]))
                record[e["name"]] = {"sha256": e.get("unpacked_sha256", e.get("sha256")),
                                     "size": os.path.getsize(self.path(e["name"])),
                                     **({"local": True} if e.get("local") else {})}
                _write(self.path(RECORD), record)
            self._drop_old(man, record)
        except OSError as e:
            raise Problem("not enough room on the disk" if e.errno == errno.ENOSPC else f"can't write the files: {e.strerror}")
        shutil.rmtree(stage, ignore_errors=True)
        return [e["name"] for e, _ in ready]

    def _drop_old(self, man, record):
        """Files an earlier manifest had and this one doesn't."""
        names = {HELPER, man["vad"]["name"], man["lid"]["name"], *(p["name"] for p in man["packs"])}
        for name in [n for n in record if n not in names]:
            record.pop(name)
            if os.path.isfile(self.path(name)):
                os.remove(self.path(name))
            _write(self.path(RECORD), record)

    def _local(self, helper, stage):
        path = os.path.join(stage, HELPER)
        shutil.copyfile(helper, path)
        os.chmod(path, 0o755)
        return {"name": HELPER, "sha256": sha256(path), "local": True}, path

    def _fetch(self, e, stage, report):
        """-> the checked file, unpacked, in stage. A file already there and right is taken as it is."""
        out = os.path.join(stage, e["name"])
        packed = "unpacked_sha256" in e
        if not (os.path.isfile(out) and sha256(out) == e.get("unpacked_sha256", e["sha256"])):
            part = out + ".part"
            try:
                fetch(e["url"], part, e["size"], report)
                if os.path.getsize(part) != e["size"] or sha256(part) != e["sha256"]:
                    raise Problem(f"{e['name']}: the download doesn't match its SHA-256 (deleted; try again)")
                if packed:
                    try:
                        with gzip.open(part, "rb") as src, open(out, "wb") as dst:
                            shutil.copyfileobj(src, dst, 1 << 20)
                    except (gzip.BadGzipFile, EOFError):
                        raise Problem(f"{e['name']}: the download can't be unpacked (deleted; try again)")
                    if sha256(out) != e["unpacked_sha256"]:
                        os.remove(out)
                        raise Problem(f"{e['name']}: the unpacked file doesn't match its SHA-256 (deleted)")
                else:
                    os.replace(part, out)
            finally:
                if os.path.exists(part):
                    os.remove(part)
        if e.get("executable"):
            os.chmod(out, 0o755)
        return out

    def remove(self):
        try:
            lock = self.locked()
        except OSError as e:
            raise Problem(f"can't remove the files: {e.strerror}")
        with lock:
            shutil.rmtree(self.folder, ignore_errors=True)

    def size(self):
        """Bytes of what was downloaded (the record's files): not the progress file, not half a download."""
        paths = [self.path(name) for name in self.record()]
        return sum(os.path.getsize(p) for p in paths if os.path.isfile(p))


CURL_WHY = {6: "the server's name wasn't found", 7: "the server couldn't be reached", 18: "the download broke off",
            22: "the server refused the download", 23: "not enough room on the disk", 28: "the download stalled",
            35: "no secure connection", 56: "the download broke off", 60: "the server's certificate isn't trusted"}


def fetch(url, out, size, report):
    """curl (on every Mac; its certificates work where a Python's may not), with the size so far reported."""
    args = ["curl", "-fsSL", "--retry", "2", "--connect-timeout", "30", "--speed-limit", "1000", "--speed-time", "30",
            "-o", out, url]
    try:
        p = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except FileNotFoundError:
        raise Problem("curl isn't installed: it fetches the files")
    try:
        while True:
            try:
                code = p.wait(timeout=0.25)
                break
            except subprocess.TimeoutExpired:
                report(min(size, os.path.getsize(out) if os.path.exists(out) else 0))
    finally:
        if p.poll() is None:
            p.kill()
            p.wait()
    if code:
        raise Problem(CURL_WHY.get(code, f"the download failed (curl {code})"))


# ---- the person's own words ---------------------------------------------------------------------

def _json(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def herdr_app():
    """herdr-app: on PATH, else where it is installed. A window opened from the Dock has only the system's folders."""
    found = shutil.which("herdr-app")
    if found:
        return found
    home = os.path.expanduser("~")
    data = os.environ.get("XDG_DATA_HOME") or f"{home}/.local/share"
    for folder in (f"{home}/.local/bin", f"{data}/herdr-app", f"{home}/.cargo/bin", "/opt/homebrew/bin", "/usr/local/bin"):
        path = os.path.join(folder, "herdr-app")
        if os.access(path, os.X_OK):
            return path
    return "herdr-app"


def space_names():
    """The names of the spaces in this computer's window; [] with no window that can say."""
    try:
        r = subprocess.run([herdr_app(), "ls"], stdin=subprocess.DEVNULL, capture_output=True, timeout=3)
        spaces = json.loads(r.stdout.decode("utf-8")).get("spaces")
        return [x.get("name") for x in spaces or [] if isinstance(x, dict)]
    except (OSError, ValueError, AttributeError, subprocess.TimeoutExpired):
        return []


def own_words(tasks_dir, projects_json, spaces=()):
    """Space and project names and task id prefixes, from what this machine has: the window's spaces (space_names())
    and the files Skepr keeps. Read only."""
    found = list(spaces)
    for path in sorted(glob.glob(os.path.join(glob.escape(tasks_dir), "*.json"))):
        data = _json(path)
        found += [data.get("name"), data.get("prefix")]
    data = _json(projects_json)
    projects = data.get("projects") if isinstance(data.get("projects"), dict) else {}
    for key, project in projects.items():
        found += [key, project.get("title") if isinstance(project, dict) else None]
    names = data.get("names") if isinstance(data.get("names"), dict) else {}
    found += list(names.values())

    out, seen = [], set()
    for word in found:
        if not isinstance(word, str):
            continue
        word = " ".join(word.split())
        for form in (word, " ".join(re.split(r"[-_\s]+", word))):
            if 2 <= len(form) <= 40 and any(c.isalpha() for c in form) and form.casefold() not in seen:
                seen.add(form.casefold())
                out.append(form)
    return out


def list_words(path):
    """The written forms of the word list (docs/dictation-words.md)."""
    with open(path, encoding="utf-8") as f:
        lines = (line.split("#", 1)[0].partition("=")[0].strip() for line in f)
        return [w for w in lines if w]


def settings_words(path):
    """The person's own words, from Settings > Dictation ("everywhere" > "dictation" > "words" in settings.json)."""
    everywhere = _json(path).get("everywhere")
    dictation = everywhere.get("dictation") if isinstance(everywhere, dict) else None
    words = dictation.get("words") if isinstance(dictation, dict) else None
    return [" ".join(w.split())[:40] for w in words if isinstance(w, str) and w.strip()][:100] if isinstance(words, list) else []


# ---- one recording ------------------------------------------------------------------------------

def pcm_of(audio):
    """The samples of a WAV file (the window keeps its recording as one); anything else is the samples already."""
    if audio[:4] != b"RIFF" or audio[8:12] != b"WAVE":
        return audio
    at = 12
    while at + 8 <= len(audio):
        size = int.from_bytes(audio[at + 4:at + 8], "little")
        if audio[at:at + 4] == b"data":
            return audio[at + 8:at + 8 + size]
        at += 8 + size + size % 2
    return b""

def time_limit(pcm):
    """Seconds the helper gets: far more than it needs (three minutes of speech take under 3 s on an M1)."""
    return 30 + len(pcm) / 32000 / 2


def recognise(store, man, langs, pcm, own, table, timeout=None):
    """16 kHz mono 16-bit PCM -> the helper's answer (asr/src/main.rs), or {"error": words}. own: the person's names,
    which go before the word list's; table: the word list's file."""
    try:
        if len(pcm) > MOST_AUDIO:
            raise Problem("the recording is longer than ten minutes")
        packs = choose(man, langs)
        # an outdated file still works; skepr dictation download brings the new one when the person asks
        bad = [f for f in store.status(man, langs)["files"] if f["state"] not in ("ok", "outdated")]
        if bad:
            raise Problem("the dictation files aren't here: " + ", ".join(f"{f['name']} {f['state']}" for f in bad))
        with tempfile.TemporaryDirectory(prefix="skepr-asr-") as tmp:
            phrases = os.path.join(tmp, "phrases")
            with open(phrases, "w", encoding="utf-8") as f:
                f.write("\n".join([*own, *list_words(table)]) + "\n")
            args = [store.path(HELPER), "--vad", store.path(man["vad"]["name"]), "--phrases", phrases, "--table", table]
            if len(packs) > 1:
                args += ["--lid", store.path(man["lid"]["name"])]
            for code, pack in packs.items():
                args += ["--lang", f"{code}={store.path(pack)}"]
            try:
                p = subprocess.run(args, input=pcm, capture_output=True,
                                   timeout=timeout or time_limit(pcm))
            except subprocess.TimeoutExpired:
                raise Problem("the helper took too long and was stopped")
        try:
            out = json.loads(p.stdout.decode("utf-8").strip())
        except ValueError:
            out = None
        if isinstance(out, dict) and p.returncode in (0, 2) and ({"text", "nothing", "error"} & set(out)):
            return out
        how = f"killed by signal {-p.returncode}" if p.returncode < 0 else f"exit {p.returncode}"
        raise Problem(f"the helper failed ({how})")
    except (Problem, OSError) as e:
        return {"error": str(e)}
