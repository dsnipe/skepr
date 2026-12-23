"""M5.2: what `hp doctor` says, byte for byte, in three trees (healthy; a broken projects.json; a stale space with a lead tab), as text (default and
--all) and as --json, with the exit code. The golden files in fixtures/doctor-golden were recorded before doctor.py was split into smaller files and
must not change with the split (a pure move). Record again only on purpose: HP_RECORD_GOLDEN=1 python3 -m unittest ... (then read the diff)."""
import glob
import json
import os
import subprocess
import sys

from projects.integration.test_leadtab_doctor import TabDoctorCase
from projects.support import fixtures
from projects.support.fixtures import FIX, MOD

GOLDEN = os.path.join(FIX, "doctor-golden")
DEAD = "sp" + "9" * 32


class DoctorGolden(TabDoctorCase):
    def setUp(self):
        super().setUp()
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("star"))

    def env(self, **extra):
        # DOC-HOOK-PYTHON would name the machine's /usr/bin/python3 (its version) for a short PATH: the short PATH is the shim's folder here
        extra.setdefault("HP_MINIMAL_PATH", self.version_shim())
        return super().env(**extra)

    def report(self):
        parts = []
        for args in ((), ("--all",), ("--json",)):
            done = self.doctor(*args)
            parts.append("$ hp doctor %s\nexit %d\n%s%s" % (" ".join(args), done.returncode, done.stdout, ("stderr: " + done.stderr) if done.stderr else ""))
            if args == ("--json",):
                json.loads(done.stdout)
        return "\n".join(parts).replace(self.base, "<BASE>")

    def compare(self, name):
        text = self.report()
        path = os.path.join(GOLDEN, name + ".txt")
        if os.environ.get("HP_RECORD_GOLDEN"):
            os.makedirs(GOLDEN, exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
        with open(path, encoding="utf-8") as f:
            self.assertEqual(text, f.read())

    def test_golden_a_healthy_tree(self):
        self.healthy_news()
        self.compare("healthy")

    def test_golden_b_a_broken_projects_json(self):
        self.write(os.path.join(self.conf, "projects.json"), "{ not json")
        self.compare("broken-projects")

    def test_golden_c_a_stale_space_and_a_lead_tab(self):
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["members"] = list(data["projects"]["apricot"]["members"]) + [DEAD]
        data.setdefault("names", {})[DEAD] = "apricot-gone"
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data, indent=2))
        self.tab_news()
        self.put_digests("2026-11-19T09:00:00Z", "2026-11-20T11:00:00Z")
        self.compare("stale-and-lead-tab")


class DoctorFiles(TabDoctorCase):
    """What the split must keep: every file is small (the point of the split), and a hook run never loads one (HK-PERF-1)."""

    def test_no_file_of_the_doctor_is_over_400_lines(self):
        files = sorted(glob.glob(os.path.join(MOD, "lib", "hp", "doctor*.py")))
        self.assertGreaterEqual(len(files), 5)
        for path in files:
            with open(path, encoding="utf-8") as f:
                self.assertLessEqual(len(f.read().splitlines()), 400, path)

    def test_perf1_importing_the_command_line_and_running_a_hook_loads_no_doctor_file(self):
        probe = ("import io, os, sys\nsys.path.insert(0, %r)\nimport hp.cli as cli\nimport hp.pretool, hp.identity, hp.rules, hp.resolve\n"
                 "before = [m for m in sys.modules if m.startswith('hp.doctor')]\n"
                 "sys.stdin = io.StringIO('{}')\nsys.stdout = io.StringIO()\ncli.main(['hook', 'session-start'], environ=os.environ)\n"
                 "after = [m for m in sys.modules if m.startswith('hp.doctor')]\nsys.stdout = sys.__stdout__\nprint(before, after)\n"
                 % os.path.join(MOD, "lib"))
        done = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, timeout=60,
                              env={"PATH": os.environ.get("PATH", ""), "PYTHONDONTWRITEBYTECODE": "1", "HOME": self.root})
        self.assertEqual(done.stdout.strip().splitlines()[-1:], ["[] []"], done.stderr)

    def test_the_doctor_files_load_only_for_hp_doctor(self):
        probe = "import sys\nsys.path.insert(0, %r)\nfrom hp import doctor\nprint(sorted(m for m in sys.modules if m.startswith('hp.doctor')))\n" % os.path.join(MOD, "lib")
        done = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, timeout=60,
                              env={"PATH": os.environ.get("PATH", ""), "PYTHONDONTWRITEBYTECODE": "1", "HOME": self.root})
        self.assertEqual(done.stdout.strip(), "['hp.doctor', 'hp.doctorbase', 'hp.doctordata', 'hp.doctorhooks', 'hp.doctorlive']", done.stderr)
