"""A home that looks installed by the fork's installer (bin/shepherdr), written without running it.

What the doctor tests need is what `shepherdr install` leaves of the Projects add-on: the mod folder under the Herdr app folder (bin/hp, lib, hooks,
prompts and the sidebar files), our six rows in the Claude and Codex configs behind Shepherdr's own, and the fork's record
(`.config/herdr-app/data/shepherdr/installed.json`: `at`, `mods`, `files`, `hooks`). Running the real installer for every test would take seconds each;
test_fork_tree.py compares this setup with a real one, once. No DATA/installed.json, no copy of hp under DATA, no example file: those were
the old installer's.

ForkTree is a mixin of InstallCase: it uses self.root, self.app, self.mod, self.env().
"""
import hashlib
import json
import os
import shutil
from datetime import datetime, timezone

from hp import hooklimits
from projects.support import fixtures

MOD = "projects-sidebar"
SKIP = shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store", "gpui-kit.d.ts", "jsconfig.json", ".git")
CLAUDE = (("SessionStart", "^(startup|resume|clear|compact)$", "session-start"), ("PreToolUse", "Bash", "pre-tool-use"),
          ("UserPromptSubmit", None, "user-prompt-submit"))
CODEX = (("SessionStart", None, "session-start"), ("PreToolUse", None, "pre-tool-use"), ("UserPromptSubmit", None, "user-prompt-submit"))
AGENTS = {"claude": (".claude", ".claude/settings.json", CLAUDE), "codex": (".codex", ".codex/hooks.json", CODEX)}
RECORD = ".config/herdr-app/data/shepherdr/installed.json"


def stamp_of(utc_text):
    """The fork's `at` for a moment given as 2026-11-20T12:00:00Z: local time, YYYYMMDD-HHMMSS (bin/shepherdr Run.stamp)."""
    moment = datetime.strptime(utc_text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    return moment.astimezone().strftime("%Y%m%d-%H%M%S")


def sha_file(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


class ForkTree:
    def mod_files(self):
        found = []
        for base, dirs, files in os.walk(self.mod):
            dirs.sort()
            found += [os.path.relpath(os.path.join(base, n), self.root) for n in sorted(files)]
        return found

    def fork_tree(self, mod=True, at=None, hooks=True):
        """Write the installed tree under self.root. mod=False leaves the mod out (and every file of it); hooks=False leaves the configs alone.
        `at` is the record's moment (default HP_NOW)."""
        if mod:
            shutil.copytree(fixtures.MOD, self.mod, ignore=SKIP, copy_function=shutil.copy2)
        rows = self._hooks(os.path.join(self.mod, "hooks", "hp-hook.sh")) if hooks else []
        record = {"at": stamp_of(at or self.env()["HP_NOW"]), "files": {rel: sha_file(os.path.join(self.root, rel)) for rel in self.mod_files()},
                  "hooks": rows, "mods": {MOD: True} if mod else {}, "root": self.root, "version": "3.1.46"}
        self.write(os.path.join(self.root, RECORD), json.dumps(record, indent=2, sort_keys=True) + "\n")
        return record

    def set_at(self, utc_text):
        """Move the record's `at` (every install or update run of the fork writes it) to a moment given as 2026-11-20T12:30:00Z."""
        path = os.path.join(self.root, RECORD)
        record = json.loads(self.read_text(path))
        record["at"] = stamp_of(utc_text)
        self.write(path, json.dumps(record, indent=2, sort_keys=True) + "\n")

    def _hooks(self, script):
        """Append our six rows after whatever the configs hold (Shepherdr's own entries stand first, HK-5), as add_hooks does."""
        rows = []
        for agent, (directory, rel, events) in AGENTS.items():
            if not os.path.isdir(os.path.join(self.root, directory)):
                continue                                                # no folder, no half
            path = os.path.join(self.root, rel)
            data = json.loads(self.read_text(path) or "{}") if os.path.exists(path) else {}
            for event, matcher, arg in events:
                entry = {"hooks": [{"type": "command", "command": "sh '%s' %s" % (script, arg), "timeout": hooklimits.TIMEOUT_S[arg]}]}
                if matcher:
                    entry = {"matcher": matcher, **entry}
                data.setdefault("hooks", {}).setdefault(event, []).append(entry)
                rows.append([rel, event, entry["hooks"][0]["command"]])
            self.write(path, json.dumps(data, indent=2) + "\n")
        return rows

    def clear_fork_tree(self):
        """Take the tree away: the mod folder, the record and our entries in the configs (what `shepherdr uninstall` leaves)."""
        shutil.rmtree(self.mod, ignore_errors=True)
        try:
            os.unlink(os.path.join(self.root, RECORD))
        except OSError:
            pass
        for _, rel, _ in AGENTS.values():
            path = os.path.join(self.root, rel)
            if not os.path.exists(path):
                continue
            data = json.loads(self.read_text(path) or "{}")
            for event in list((data.get("hooks") or {})):
                for group in data["hooks"][event]:
                    group["hooks"] = [h for h in group["hooks"] if "hp-hook.sh" not in str(h.get("command", ""))]
                data["hooks"][event] = [g for g in data["hooks"][event] if g["hooks"]]
                if not data["hooks"][event]:
                    del data["hooks"][event]
            self.write(path, json.dumps(data, indent=2) + "\n")
