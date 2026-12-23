"""Remote access (shepherdr web tailscale | off | cloudflare | check-access, and doctor's part): a fake hostname, a
throwaway home, and no network beyond a stub on 127.0.0.1."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import http.server
import io
import json
import os
import shutil
import tempfile
import threading
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
loader = SourceFileLoader("shepherdr_remote", os.path.join(ROOT, "bin", "shepherdr"))
S = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(S)
CF = ["--host", "https://Shep.Example.com/", "--team", "MyTeam.cloudflareaccess.com", "--aud", "a" * 64,
      "--email", "Me@Example.com"]
CONFIRM = ["--confirm", "Access protects this hostname"]
LOGIN = "https://myteam.cloudflareaccess.com/cdn-cgi/access/login/shep.example.com?x=1"


class Remote(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="shepherdr-remote-")
        self.patch = mock.patch.object(S, "real_home", lambda: self.root)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        shutil.rmtree(self.root, ignore_errors=True)

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = S.main(["web", *args])
        return code, out.getvalue()

    def kept(self):
        with open(S.service_file(self.root, S.REMOTE_FILE)) as f:
            return json.load(f)

    def on(self):
        code, out = self.run_cli("cloudflare", "on", *CF, *CONFIRM)
        self.assertEqual(code, 0, out)
        return out

    def test_tailscale_is_the_default(self):
        self.assertEqual(S.read_remote(self.root), ({"mode": "tailscale"}, None))
        self.assertEqual(self.run_cli("cloudflare", "status"), (0, "Remote access: Tailscale.\n"))
        self.assertEqual(S.cloudflare_checks(self.root, get=None), ([], []))

    def test_on_needs_the_confirmation(self):
        for confirm in ([], ["--confirm", "yes"]):
            code, out = self.run_cli("cloudflare", "on", *CF, *confirm)
            self.assertEqual(code, 1)
            self.assertIn("Access protects this hostname", out)
            self.assertFalse(os.path.exists(S.service_file(self.root, S.REMOTE_FILE)))

    def test_on_says_what_stops_and_status_shows_the_link(self):
        out = self.on()
        self.assertIn("The Tailscale link stops being served", out)
        self.assertIn("https://shep.example.com/shepherdr/", out)
        self.assertEqual(self.kept(), {"mode": "cloudflare", "host": "shep.example.com", "team": "myteam",
                                       "aud": "a" * 64, "email": "me@example.com"})
        self.assertIn("Remote access: Cloudflare, https://shep.example.com/shepherdr/",
                      self.run_cli("cloudflare", "status")[1])
        self.assertEqual(os.stat(S.service_file(self.root, S.REMOTE_FILE)).st_mode & 0o777, 0o600)

    def test_wrong_values_change_nothing(self):
        for flag, value in (("--host", "box.tail1.ts.net"), ("--host", "localhost"), ("--team", "a/b"),
                            ("--aud", "xyz"), ("--email", "nobody")):
            args = list(CF)
            args[args.index(flag) + 1] = value
            code, out = self.run_cli("cloudflare", "on", *args, *CONFIRM)
            self.assertEqual(code, 1, out)
            self.assertIn(flag, out)
        self.assertFalse(os.path.exists(S.service_file(self.root, S.REMOTE_FILE)))

    def test_off_and_back(self):
        self.on()
        code, out = self.run_cli("off")
        self.assertEqual((code, self.kept()["mode"]), (0, "off"))
        self.assertIn("shep.example.com stops being accepted at once", out)
        self.assertIn("cloudflared service uninstall", out)
        self.assertIn("Remote access: Off", out)
        # the values are kept: on again needs only the confirmation
        self.assertEqual(self.run_cli("cloudflare", "on", *CONFIRM)[0], 0)
        self.assertIn("cloudflared service uninstall", self.run_cli("cloudflare", "off")[1])
        self.assertEqual(self.kept()["mode"], "off")
        self.assertNotIn("cloudflared", self.run_cli("tailscale")[1])
        self.assertEqual(self.kept()["mode"], "tailscale")
        # cloudflare off while it isn't on changes nothing
        self.assertIn("isn't on", self.run_cli("cloudflare", "off")[1])
        self.assertEqual(self.kept()["mode"], "tailscale")

    def test_a_broken_file_is_off(self):
        S.atomic_write(S.service_file(self.root, S.REMOTE_FILE), b"{")
        cfg, problem = S.read_remote(self.root)
        self.assertEqual(cfg, {"mode": "off"})
        self.assertIn("off", problem)
        self.assertTrue(S.cloudflare_checks(self.root)[0])

    def test_a_file_with_wrong_types_never_stops_off(self):
        S.atomic_write(S.service_file(self.root, S.REMOTE_FILE), b'{"mode": "cloudflare", "host": 1, "aud": [2]}')
        self.assertEqual(S.read_remote(self.root)[0], {"mode": "off"})
        self.assertEqual(self.run_cli("off")[0], 0)

    def test_check_access(self):
        cfg = {"host": "shep.example.com", "team": "myteam"}
        asked = []

        def answer(status, location=None):
            def get(url):
                asked.append(url)
                return status, location, ""
            return get
        self.assertTrue(S.check_access(cfg, answer(302, LOGIN))[0])
        self.assertEqual(asked, ["https://shep.example.com/shepherdr/api/health"])
        ok, words = S.check_access(cfg, answer(200))
        self.assertFalse(ok)
        self.assertIn("FAIL", words)
        self.assertIn("is open to the internet", words)
        for status, location in ((302, "https://evil.example.com/"), (302, "http://myteam.cloudflareaccess.com/"),
                                 (302, "https://myteam.cloudflareaccess.com.evil.com/"), (302, None), (403, None),
                                 (530, None)):
            ok, words = S.check_access(cfg, answer(status, location))
            self.assertFalse(ok, (status, location))
            self.assertIn("open to the internet", words)

        def down(url):
            raise OSError("no route")
        ok, words = S.check_access(cfg, down)
        self.assertEqual((ok, words.startswith("FAIL")), (False, True))

    def test_doctor_words(self):
        self.on()
        conf = os.path.join(self.root, "config.yml")
        good = ("tunnel: x\ningress:\n  - hostname: shep.example.com\n    service: http://127.0.0.1:7788\n"
                "    originRequest:\n      access:\n        required: true\n        teamName: myteam\n"
                f"        audTag: [{'a' * 64}]\n  - service: http_status:404\n")
        with open(conf, "w") as f:
            f.write(good)

        def get(url, headers=None):
            if url.startswith("http://127.0.0.1:"):
                self.assertEqual(headers["host"], "shep.example.com")
                return 403, None, "unknown signing key"
            return 302, LOGIN, ""
        bad, notes = S.cloudflare_checks(self.root, get=get, paths=[conf])
        self.assertEqual(bad, [])
        said = "\n".join(notes)
        self.assertIn("refuses forged and unsigned tokens", said)
        self.assertIn("sends a visitor to Cloudflare Access's login", said)
        self.assertIn("doctor can't see your Access policy", said)
        with open(conf, "w") as f:
            f.write(good.replace("required: true", "required: false").replace("  - service: http_status:404\n", "")
                    .replace("127.0.0.1:7788", "localhost:9999\n    httpHostHeader: 127.0.0.1:7788"))
        bad = "\n".join(S.cloudflare_checks(self.root, get=lambda url, headers=None: (200, None, ""), paths=[conf])[0])
        for words in ("doesn't point at", "httpHostHeader", "required: true", "catch-all", "not a refusal of the token",
                      "is open to the internet"):
            self.assertIn(words, bad)

    def test_real_requests_self_test_and_no_redirect_followed(self):
        seen = []

        class Stub(http.server.BaseHTTPRequestHandler):
            why = b"unknown signing key"

            def do_GET(self):
                seen.append((self.path, self.headers.get("host"), self.headers.get("cf-access-jwt-assertion")))
                if self.path == "/go":
                    self.send_response(302)
                    self.send_header("location", LOGIN)
                else:
                    self.send_response(403)
                self.end_headers()
                if self.path != "/go":
                    self.wfile.write(Stub.why)

            def log_message(self, *a):
                pass
        server = http.server.HTTPServer(("127.0.0.1", 0), Stub)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            port = server.server_address[1]
            self.assertEqual(S.http_get(f"http://127.0.0.1:{port}/go"), (302, LOGIN, ""))
            with mock.patch.object(S, "our_port", lambda root: port):
                self.assertIsNone(S.self_test(self.root, {"host": "shep.example.com", "team": "myteam",
                                                          "aud": "a" * 64, "email": "me@example.com"}))
            self.assertEqual([x[1] for x in seen[1:]], ["shep.example.com"] * 2)
            self.assertTrue(seen[1][2].endswith(".Zm9yZ2Vk") and seen[2][2].endswith("."))
            # a 403 for another reason (the token passed, only the caller was refused) is a failure
            Stub.why = b"not from cloudflared"
            with mock.patch.object(S, "our_port", lambda root: port):
                self.assertIn("not a refusal", S.self_test(self.root, {"host": "shep.example.com", "team": "myteam",
                                                                      "aud": "a" * 64, "email": "me@example.com"}))
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
