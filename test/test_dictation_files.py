"""Dictation on this machine: how its files reach a machine and how the helper is run (bin/skepr_dictation.py and
`skepr dictation`, docs/dictation.md). A stand-in server on 127.0.0.1 and a stand-in helper: no network, no models.
The real helper on real models: asr/check.py."""
import home_guard  # noqa: F401  (first: a throwaway HOME, never the person's)
import argparse
import contextlib
import gzip
import hashlib
import http.server
import importlib.machinery
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "bin"))
sys.dont_write_bytecode = True
import skepr_dictation as D  # noqa: E402

def load_skepr():
    loader = importlib.machinery.SourceFileLoader("skepr_cli", os.path.join(ROOT, "bin", "skepr"))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader("skepr_cli", loader))
    loader.exec_module(module)
    return module


def layout_here(root):
    return load_skepr().where_for(root)


os.environ["no_proxy"] = os.environ["NO_PROXY"] = "127.0.0.1,localhost"


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Server(http.server.ThreadingHTTPServer):
    """Serves self.files; a name in self.broken is cut off half way."""

    def __init__(self):
        self.files, self.broken, self.asked = {}, set(), []
        server = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                name = self.path.lstrip("/")
                server.asked.append(name)
                data = server.files.get(name)
                if data is None:
                    return self.send_error(404)
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data[: len(data) // 2] if name in server.broken else data)
                self.close_connection = True

        super().__init__(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def url(self, name):
        return f"http://127.0.0.1:{self.server_address[1]}/{name}"


HELPER = """#!/bin/sh
# a stand-in: says what it was given
case "$SKEPR_FAKE" in
  crash) kill -SEGV $$ ;;
  hang) exec sleep 60 ;;
  garbage) echo not json ;;
  silence) cat >/dev/null; echo '{"nothing":true,"why":"silence","lang":null,"ms":1}' ;;
  error) echo '{"error":"no model for xx"}'; exit 2 ;;
  *) n=$(wc -c); printf '{"text":"%s","lang":"en","ms":1,"bytes":%s}\\n' "$*" $n ;;
esac
"""


class Stand(unittest.TestCase):
    """A store, a manifest of small files and a server that has them; no tests of its own."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.server = Server()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.store = D.Store(os.path.join(self.tmp, "dictation"))
        self.man = {"helper": {"version": "1", "files": {}}, "vad": self.file("vad.onnx", b"vad" * 100),
                    "lid": self.file("lid.bin", b"lid" * 100),
                    "packs": [{**self.file("en-ru.tzf", b"enru" * 5000, packed=True), "langs": ["en", "ru"]},
                              {**self.file("en-es.tzf", b"enes" * 5000, packed=True), "langs": ["en", "es"]}]}
        self.publish(HELPER.encode())

    def file(self, name, data, packed=False):
        sent = gzip.compress(data, mtime=0) if packed else data
        self.server.files[name] = sent
        out = {"name": name, "url": self.server.url(name), "size": len(sent), "sha256": sha(sent)}
        if packed:
            out.update(unpacked_size=len(data), unpacked_sha256=sha(data))
        return out

    def publish(self, helper):
        got = self.file("helper-build", helper)
        del got["name"]
        self.man["helper"]["files"]["test-system"] = got

    def get(self, langs=("en",), **kw):
        return self.store.download(self.man, list(langs), key="test-system", **kw)

    def states(self, langs=("en",), verify=False):
        return {f["name"]: f["state"] for f in self.store.status(self.man, list(langs), verify, key="test-system")["files"]}

    def progress(self):
        with open(self.store.path("progress.json")) as f:
            return json.load(f)

class Files(Stand):
    def test_the_fewest_packs_and_the_detector_only_for_two_languages(self):
        self.assertEqual(D.choose(self.man, ["en"]), {"en": "en-ru.tzf"})
        self.assertEqual(D.choose(self.man, ["ru", "en"]), {"ru": "en-ru.tzf", "en": "en-ru.tzf"})
        self.assertEqual(D.choose(self.man, ["en", "es"]), {"en": "en-es.tzf", "es": "en-es.tzf"})
        self.assertNotIn("lid.bin", self.states(["en"]))
        self.assertIn("lid.bin", self.states(["en", "ru"]))
        for bad in ([], ["xx"]):
            with self.assertRaises(D.Problem):
                D.choose(self.man, bad)

    def test_nothing_until_asked_then_all_with_progress(self):
        self.assertEqual(set(self.states().values()), {"missing"})
        self.assertFalse(os.path.exists(self.store.folder), "looking makes nothing")
        seen = []
        put = self.get(report=lambda done, total, name: seen.append((done, total)))
        self.assertEqual(put, ["skepr-asr", "vad.onnx", "en-ru.tzf"])
        self.assertEqual(set(self.states(verify=True).values()), {"ok"})
        self.assertEqual(seen[-1][0], seen[-1][1])
        with open(self.store.path("en-ru.tzf"), "rb") as f:
            self.assertEqual(f.read(), b"enru" * 5000, "unpacked")
        self.assertTrue(os.access(self.store.path("skepr-asr"), os.X_OK))
        self.assertEqual(self.progress()["state"], "done")
        self.server.asked.clear()
        self.assertEqual(self.get(), [])
        self.assertEqual(self.server.asked, [], "nothing is fetched twice")

    def test_a_wrong_hash_is_deleted_and_said_and_nothing_goes_in(self):
        self.server.files["vad.onnx"] = b"x" * self.man["vad"]["size"]
        with self.assertRaisesRegex(D.Problem, "vad.onnx.*SHA-256.*deleted"):
            self.get()
        self.assertEqual(set(self.states().values()), {"missing"}, "not the helper either")
        self.assertEqual(os.listdir(self.store.path(".new")), ["skepr-asr"], "the right one is kept for the next try")
        self.assertEqual(self.progress()["state"], "failed")
        self.assertIn("SHA-256", self.progress()["why"])

    def test_wrong_bytes_inside_a_right_download(self):
        self.man["packs"][0]["unpacked_sha256"] = "0" * 64
        with self.assertRaisesRegex(D.Problem, "unpacked"):
            self.get()
        self.assertNotIn("en-ru.tzf", os.listdir(self.store.path(".new")))

    def test_a_download_that_breaks_off(self):
        self.server.broken.add("en-ru.tzf")
        with self.assertRaisesRegex(D.Problem, "broke off"):
            self.get()
        self.assertFalse([n for n in os.listdir(self.store.path(".new")) if n.endswith(".part")])
        self.server.broken.clear()
        self.server.asked.clear()
        self.get()
        self.assertEqual(self.server.asked, ["en-ru.tzf"], "what was already right isn't fetched again")

    def test_a_file_the_server_does_not_have(self):
        del self.server.files["vad.onnx"]
        with self.assertRaisesRegex(D.Problem, "refused"):
            self.get()

    def test_no_room(self):
        usage = shutil.disk_usage(self.tmp)
        with mock.patch.object(D.shutil, "disk_usage", return_value=usage._replace(free=1000)):
            with self.assertRaisesRegex(D.Problem, "not enough room"):
                self.get()
        self.assertEqual(self.server.asked, [])

    def test_the_disk_filling_up_while_unpacking(self):
        with mock.patch.object(D.shutil, "copyfileobj", side_effect=OSError(28, "No space left")):
            with self.assertRaisesRegex(D.Problem, "not enough room"):
                self.get()

    def test_a_new_hash_updates_and_the_old_file_serves_until_then(self):
        self.get()
        self.man["vad"] = self.file("vad.onnx", b"new" * 100)
        self.assertEqual(self.states()["vad.onnx"], "outdated")
        self.assertEqual(self.get(), ["vad.onnx"])
        self.assertEqual(self.states(verify=True)["vad.onnx"], "ok")

    def test_damaged_files_are_seen_and_fetched_again(self):
        self.get()
        with open(self.store.path("vad.onnx"), "wb") as f:
            f.write(b"DAV" * 100)   # the same size
        self.assertEqual(self.states()["vad.onnx"], "ok", "a quick look goes by size")
        self.assertEqual(self.states(verify=True)["vad.onnx"], "damaged")
        self.assertEqual(self.get(), ["vad.onnx"])

    def test_a_file_no_manifest_has_any_more_goes(self):
        self.get(["en", "es"])
        self.man["packs"] = self.man["packs"][:1]
        self.get(["en"])
        self.assertFalse(os.path.exists(self.store.path("en-es.tzf")))

    def test_the_size_is_what_was_downloaded(self):
        os.makedirs(self.store.folder)
        with open(self.store.path("progress.json"), "w") as f:
            f.write('{"state": "failed"}')
        self.assertEqual(self.store.size(), 0, "a first download that failed downloaded nothing")
        self.get()
        self.assertEqual(self.store.size(), sum(os.path.getsize(self.store.path(n)) for n in self.store.record()))

    def test_remove(self):
        self.get()
        self.store.remove()
        self.assertFalse(os.path.exists(self.store.folder))

    def test_one_download_at_a_time(self):
        with self.store.locked():
            with self.assertRaisesRegex(D.Problem, "another download"):
                self.get()

    def test_a_wrong_helper_path_is_said_before_anything_is_fetched(self):
        with self.assertRaisesRegex(D.Problem, "no such file"):
            self.get(helper=os.path.join(self.tmp, "nope"))
        self.assertEqual(self.server.asked, [])

    def test_a_folder_that_cant_be_written_is_said(self):
        with open(self.store.folder, "w"):
            pass
        with self.assertRaisesRegex(D.Problem, "can't write"):
            self.get()

    def test_no_published_helper_takes_a_built_one(self):
        self.man["helper"]["files"].clear()
        self.assertEqual(self.states()["skepr-asr"], "unpublished")
        with self.assertRaisesRegex(D.Problem, "build it"):
            self.get()
        built = os.path.join(self.tmp, "built")
        with open(built, "w") as f:
            f.write(HELPER)
        self.get(helper=built)
        self.assertEqual(set(self.states(verify=True).values()), {"ok"})
        self.publish(b"published")
        self.assertEqual(self.states()["skepr-asr"], "ok", "a built one stays until removed")
        self.assertEqual(self.get(), [])


class Recognise(Stand):
    """The helper is started per recording; what it does wrong becomes words, never a hang."""

    def setUp(self):
        super().setUp()
        self.get(["en", "ru"])
        self.table = os.path.join(self.tmp, "words.txt")
        with open(self.table, "w") as f:
            f.write("# c\nmerge = мердж\npull request\n")

    def ask(self, fake="", pcm=b"\0\0" * 100, langs=("en",), own=("Shop Site",), **kw):
        with mock.patch.dict(os.environ, {"SKEPR_FAKE": fake}):
            return D.recognise(self.store, self.man, list(langs), pcm, list(own), self.table, **kw)

    def test_what_the_helper_is_given(self):
        out = self.ask()
        args = out["text"]
        self.assertEqual(out["bytes"], 200)
        self.assertIn(f"--lang en={self.store.path('en-ru.tzf')}", args)
        self.assertNotIn("--lid", args, "one language: nothing to detect")
        out = self.ask(langs=("en", "ru"))
        self.assertIn(f"--lid {self.store.path('lid.bin')}", out["text"])

    def test_own_names_go_first_then_the_list(self):
        helper = self.store.path("skepr-asr")
        with open(helper, "w") as f:
            f.write('#!/bin/sh\nwhile [ "$1" != --phrases ]; do shift; done\nprintf \'{"text":"%s","lang":"en","ms":1}\' "$(tr \'\\n\' \';\' < "$2")"\n')
        with open(self.store.path("installed.json")) as f:
            record = json.load(f)
        record["skepr-asr"]["size"] = os.path.getsize(helper)
        with open(self.store.path("installed.json"), "w") as f:
            json.dump(record, f)
        self.assertEqual(self.ask()["text"], "Shop Site;merge;pull request;")

    def test_nothing_recognised_is_a_result(self):
        self.assertEqual(self.ask("silence"), {"nothing": True, "why": "silence", "lang": None, "ms": 1})

    def test_a_helper_that_crashes(self):
        self.assertIn("signal 11", self.ask("crash")["error"])

    def test_a_helper_that_hangs_is_stopped(self):
        self.assertIn("took too long", self.ask("hang", timeout=0.3)["error"])

    def test_the_time_limit_grows_with_the_recording(self):
        self.assertEqual(D.time_limit(b""), 30)
        self.assertEqual(D.time_limit(b"\0" * 32000 * 180), 120)

    def test_a_helper_that_says_something_else(self):
        self.assertIn("failed", self.ask("garbage")["error"])
        self.assertEqual(self.ask("error"), {"error": "no model for xx"})

    def test_a_language_nobody_has_and_a_recording_too_long(self):
        self.assertIn("no model for xx", self.ask(langs=("xx",))["error"])
        self.assertIn("ten minutes", self.ask(pcm=bytes(D.MOST_AUDIO + 2))["error"])

    def test_files_not_here(self):
        self.assertIn("en-es.tzf missing", self.ask(langs=("es",))["error"])


class OwnWords(unittest.TestCase):
    def test_from_the_files_skepr_keeps(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.mkdir(os.path.join(tmp, "tasks"))
            with open(os.path.join(tmp, "tasks", "a.json"), "w") as f:
                json.dump({"name": "shop-site", "prefix": "SHOP"}, f)
            with open(os.path.join(tmp, "projects.json"), "w") as f:
                json.dump({"projects": {"project-a": {"title": "Project A"}}, "names": {"x": "vm-demo"}}, f)
            got = D.own_words(os.path.join(tmp, "tasks"), os.path.join(tmp, "projects.json"))
        self.assertEqual(got, ["shop-site", "shop site", "SHOP", "project-a", "project a", "vm-demo", "vm demo"])
        self.assertEqual(D.own_words("/nowhere", "/nowhere"), [])
        self.assertEqual(D.own_words("/nowhere", "/nowhere", ["Shop Site", None]), ["Shop Site"])

    def test_the_persons_words_from_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "settings.json")
            self.assertEqual(D.settings_words(path), [])
            with open(path, "w") as f:
                json.dump({"everywhere": {"dictation": {"words": ["  TinyASR ", "Project  A", 5, "", "x" * 60]}}}, f)
            self.assertEqual(D.settings_words(path), ["TinyASR", "Project A", "x" * 40])
            with open(path, "w") as f:
                json.dump({"everywhere": {"dictation": []}}, f)
            self.assertEqual(D.settings_words(path), [])

    def test_herdr_app_is_found_without_it_on_path(self):
        with tempfile.TemporaryDirectory() as home:
            bin_ = os.path.join(home, ".local", "bin")
            os.makedirs(bin_)
            app = os.path.join(bin_, "herdr-app")
            with open(app, "w") as f:
                f.write('#!/bin/sh\necho \'{"spaces": [{"name": "Shop Site"}]}\'\n')
            os.chmod(app, 0o755)
            # what an app opened from the Dock has
            with mock.patch.dict(os.environ, {"HOME": home, "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"}):
                self.assertEqual(D.herdr_app(), app)
                self.assertEqual(D.space_names(), ["Shop Site"])

    def test_the_samples_of_a_recording(self):
        import wave
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(b"\x01\x02" * 50)
        self.assertEqual(D.pcm_of(buf.getvalue()), b"\x01\x02" * 50)
        self.assertEqual(D.pcm_of(b"\x01\x02\x03\x04"), b"\x01\x02\x03\x04", "samples are samples")
        self.assertEqual(D.pcm_of(buf.getvalue()[:30]), b"")

    def test_the_spaces_of_the_window(self):
        def answer(out):
            return mock.patch.object(D.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, out))

        with answer(b'{"spaces": [{"id": "sp1", "name": "Shop Site"}, {"id": "sp2", "name": "vm-demo"}]}'):
            self.assertEqual(D.space_names(), ["Shop Site", "vm-demo"])
        with answer(b"no window"):
            self.assertEqual(D.space_names(), [])
        with mock.patch.object(D.subprocess, "run", side_effect=FileNotFoundError):
            self.assertEqual(D.space_names(), [])


class TheShippedManifest(unittest.TestCase):
    def test_it_is_whole(self):
        man = D.manifest(os.path.join(ROOT, "lib", "dictation-files.json"))
        self.assertEqual(sorted(man["helper"]["files"]), ["darwin-arm64", "darwin-x86_64", "linux-x86_64"])
        # the published helper, from its release's public addresses. Never newer than what asr/ builds; it may be older:
        # a new version is published first, and its entries are committed after (docs/dictation.md, Publishing)
        version = man["helper"]["version"]
        with open(os.path.join(ROOT, "asr", "Cargo.toml"), encoding="utf-8") as f:
            built = re.search(r'^version = "([^"]+)"', f.read(), re.M).group(1)
        number = lambda v: tuple(int(x) for x in v.split("."))
        self.assertRegex(version, r"^\d+\.\d+\.\d+$")
        self.assertLessEqual(number(version), number(built))
        for system, e in man["helper"]["files"].items():
            self.assertEqual(e["url"], "https://github.com/dsnipe/skepr/releases/download/"
                                       f"asr-{version}/skepr-asr-{version}-{system}")
            self.assertRegex(e["sha256"], "^[0-9a-f]{64}$", system)
            self.assertGreater(e["size"], 0, system)
        entries = [man["vad"], man["lid"], *man["packs"]]
        self.assertEqual(len({e["name"] for e in entries}), len(entries))
        for e in entries:
            self.assertIn("/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/", e["url"], "pinned to one commit")
            self.assertRegex(e["sha256"] + e["unpacked_sha256"], "^[0-9a-f]{128}$")
            self.assertGreater(e["size"], 0)
        for code, pack in (("en", "en-ru-uk"), ("ru", "en-ru-uk"), ("uk", "en-ru-uk"), ("de", "fr-de"),
                           ("es", "en-es-it-pt"), ("bn", "bn")):
            self.assertEqual(D.languages(man)[code], pack + ".tzf")
        self.assertEqual(D.choose(man, ["en", "es"]), {"en": "en-es-it-pt.tzf", "es": "en-es-it-pt.tzf"})


class TheHelpersSource(unittest.TestCase):
    def test_every_file_the_patch_changes_is_pinned(self):
        with open(os.path.join(ROOT, "asr", "tinyasr.sha256"), encoding="utf-8") as f:
            text = f.read()
        self.assertTrue(text.endswith("\n"), "build.sh reads it line by line: the last file would be left out")
        pinned = dict(line.split()[::-1] for line in text.splitlines())
        with open(os.path.join(ROOT, "asr", "tinyasr.patch"), encoding="utf-8") as f:
            patched = [line.split()[1][2:] for line in f if line.startswith("+++ ")]
        self.assertTrue(patched)
        self.assertEqual([p for p in patched if p not in pinned], [])
        self.assertIn("Cargo.toml", pinned)
        for name, want in pinned.items():
            self.assertRegex(want, "^[0-9a-f]{64}$", name)


class TheCommand(unittest.TestCase):
    """skepr dictation, in a throwaway root."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)

    def skepr(self, *args, **kw):
        env = {k: v for k, v in os.environ.items() if not k.startswith(("XDG_", "SKEPR_", "SHEP"))}
        return subprocess.run([sys.executable, os.path.join(ROOT, "bin", "skepr"), "dictation", *args, "--root", self.tmp],
                              capture_output=True, env=env, timeout=120, **kw)

    def test_status_recognise_and_remove_with_nothing_there(self):
        r = self.skepr("status", "--langs", "en", "--json")
        self.assertEqual(r.returncode, 0, r.stderr)
        out = json.loads(r.stdout)
        self.assertFalse(out["ready"])
        self.assertGreater(out["download"], 30_000_000)
        self.assertTrue(out["folder"].startswith(os.path.realpath(self.tmp)), out["folder"])
        r = self.skepr("recognise", "--langs", "en", input=b"\0\0")
        self.assertEqual(r.returncode, 1)
        self.assertIn("aren't here", json.loads(r.stdout)["error"])
        self.assertEqual(self.skepr("remove").returncode, 0)
        self.assertIn(b"nothing of dictation", self.skepr("status").stdout)
        r = self.skepr("download")
        self.assertEqual(r.returncode, 1)
        self.assertIn(b"which languages", r.stderr)


# What must not happen while dictation is on this computer: any socket to anywhere, and any program that talks to
# another machine. Python's sockets are refused and written down (sitecustomize), and so are these programs (stubs first
# on PATH). herdr-app is a stand-in too: the real one is asked over a local socket.
TRIPWIRE = """import os, socket
def _caught(*a, **k):
    with open(os.environ["SKEPR_NET_LOG"], "a") as f:
        f.write("socket %r\\n" % (a[1:],))
    raise OSError("no network in this test")
for name in ("connect", "connect_ex", "sendto", "bind"):
    setattr(socket.socket, name, _caught)
socket.create_connection = socket.getaddrinfo = _caught
"""
NETWORK_PROGRAMS = ("curl", "wget", "hc", "ssh", "scp", "nc", "tailscale", "gh")


class NothingLeaves(unittest.TestCase):
    """`skepr dictation recognise`, as the window runs it, with every way out watched."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.log = os.path.join(self.tmp, "net.log")
        self.stubs = os.path.join(self.tmp, "stubs")
        os.makedirs(self.stubs)
        for name in NETWORK_PROGRAMS:
            self.stub(name, f'echo "{name} $*" >> "$SKEPR_NET_LOG"; exit 1')
        self.stub("herdr-app", 'echo \'{"spaces": [{"name": "Project Falcon"}]}\'')
        with open(os.path.join(self.tmp, "sitecustomize.py"), "w") as f:
            f.write(TRIPWIRE)
        self.root = os.path.join(self.tmp, "root")
        os.makedirs(self.root)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("XDG_", "SKEPR_", "SHEP"))}
        self.env.update(HOME=self.root, PATH=f"{self.stubs}:/usr/bin:/bin", PYTHONPATH=self.tmp, SKEPR_NET_LOG=self.log)

    def stub(self, name, body):
        path = os.path.join(self.stubs, name)
        with open(path, "w") as f:
            f.write("#!/bin/sh\n" + body + "\n")
        os.chmod(path, 0o755)

    def skepr(self, *args, **kw):
        # always --root: the command finds the real home whatever HOME says
        return subprocess.run([sys.executable, os.path.join(ROOT, "bin", "skepr"), "dictation", *args, "--root", self.root],
                              capture_output=True, env=self.env, timeout=120, **kw)

    def install(self, root):
        """The files of dictation in root: stand-ins with their real names; the helper says what names it was given."""
        man = D.manifest(os.path.join(ROOT, "lib", "dictation-files.json"))
        folder = json.loads(self.skepr("status", "--langs", "en", "--json").stdout)["folder"]
        assert folder.startswith(os.path.realpath(root)), folder
        os.makedirs(folder)
        helper = os.path.join(folder, "skepr-asr")
        with open(helper, "w") as f:
            f.write('#!/bin/sh\nwhile [ "$1" != --phrases ]; do shift; done\ncat >/dev/null\n'
                    'printf \'{"text":"%s","lang":"en","ms":1}\\n\' "$(tr "\\n" ";" < "$2" | cut -c1-200)"\n')
        os.chmod(helper, 0o755)
        record = {"skepr-asr": {"sha256": "-", "size": os.path.getsize(helper), "local": True}}
        for e in D.wanted(man, ["en"])[1:]:
            path = os.path.join(folder, e["name"])
            open(path, "wb").close()
            record[e["name"]] = {"sha256": e.get("unpacked_sha256", e["sha256"]), "size": 0}
        with open(os.path.join(folder, D.RECORD), "w") as f:
            json.dump(record, f)

    def test_recognise_opens_nothing_and_takes_the_spaces_and_the_persons_words(self):
        self.install(self.root)
        settings = layout_here(self.root).path("settings")
        os.makedirs(os.path.dirname(settings), exist_ok=True)
        with open(settings, "w") as f:
            json.dump({"everywhere": {"dictation": {"words": ["Zorptool"]}}}, f)
        r = self.skepr("recognise", "--langs", "en", input=b"\0\0" * 1600)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        text = json.loads(r.stdout)["text"]
        self.assertTrue(text.startswith("Zorptool;"), text)
        self.assertFalse(os.path.exists(self.log), self.read_log())

    def test_the_command_passes_the_spaces_names_on(self):
        # in this process: only your own home is asked about its spaces, and the command finds that by itself
        self.install(self.root)
        skepr = load_skepr()
        stdin = mock.Mock(buffer=io.BytesIO(b"\0\0" * 1600))
        out = io.StringIO()
        with mock.patch.dict(os.environ, self.env, clear=True), mock.patch.object(skepr, "real_home", lambda: self.root), \
                mock.patch.object(sys, "stdin", stdin), contextlib.redirect_stdout(out):
            code = skepr.cmd_dictation(argparse.Namespace(what="recognise", langs="en", root=None, manifest=None, json=False,
                                                          verify=False, helper=None))
        self.assertEqual(code, 0, out.getvalue())
        self.assertTrue(json.loads(out.getvalue())["text"].startswith("Project Falcon;"), out.getvalue())
        self.assertFalse(os.path.exists(self.log), self.read_log())

    def test_the_tripwire_fires_on_a_download(self):
        helper = os.path.join(self.tmp, "built-helper")
        open(helper, "w").close()
        r = self.skepr("download", "--langs", "en", "--helper", helper)
        self.assertEqual(r.returncode, 1)
        self.assertIn("curl ", self.read_log())
        code = subprocess.run([sys.executable, "-c", "import socket; socket.create_connection(('192.0.2.1', 80))"],
                              capture_output=True, env=self.env, timeout=30).returncode
        self.assertNotEqual(code, 0)
        self.assertIn("socket ", self.read_log())

    def read_log(self):
        try:
            with open(self.log) as f:
                return f.read()
        except OSError:
            return ""


class TheInstaller(unittest.TestCase):
    """doctor and uninstall know the files, and an install carries what the command reads."""

    @classmethod
    def setUpClass(cls):
        loader = importlib.machinery.SourceFileLoader("skepr_installer", os.path.join(ROOT, "bin", "skepr"))
        cls.sk = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
        loader.exec_module(cls.sk)

    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.folder = self.sk.dictation_folder(self.tmp)

    def put(self, name, data, sha256=None):
        os.makedirs(self.folder, exist_ok=True)
        with open(os.path.join(self.folder, name), "wb") as f:
            f.write(data)
        with open(os.path.join(self.folder, "installed.json"), "w") as f:
            json.dump({name: {"sha256": sha256 or sha(data), "size": len(data)}}, f)

    def test_doctor_says_nothing_until_something_was_downloaded(self):
        self.assertEqual(self.sk.dictation_notes(self.tmp), [])

    def test_doctor_names_the_files_and_what_is_wrong_with_them(self):
        man = D.manifest(os.path.join(ROOT, "lib", "dictation-files.json"))
        self.put(man["vad"]["name"], b"x", sha256="0" * 64)
        line, = self.sk.dictation_notes(self.tmp)
        self.assertIn("1 files", line)
        self.assertIn("silero_vad.onnx damaged", line)
        self.assertIn("skepr dictation download", line)

    def test_uninstall_removes_them(self):
        self.put("lid.bin", b"x")
        self.sk.dictation_files_go(self.sk.where_for(self.tmp))
        self.assertFalse(os.path.exists(self.folder))

    def test_every_install_carries_what_the_command_reads(self):
        put = {rel for _group, rel, _path in self.sk.service_items(ROOT)}
        for rel in ("bin/skepr_dictation.py", "lib/dictation-files.json", "lib/dictation-words.txt", "licenses/dictation.txt"):
            self.assertIn(f"{self.sk.SHARE}/{rel}", put)


if __name__ == "__main__":
    unittest.main()
