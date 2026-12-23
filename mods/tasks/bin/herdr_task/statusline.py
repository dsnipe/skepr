"""A Claude agent's status line (`herdr-task _statusline`). It runs very often, so it imports nothing of herdr-task's
but machine, and nothing a call doesn't use (SF-134)."""

import json
import os
import sys


def statusline(args):
    """A Claude worker's status line (own_statusline): keeps the usage limits Claude Code hands it (SF-54), then
    runs the person's own status line command (`--then <command>`; `--own`: the one their settings name for the
    payload's folder, for the chats Shepherdr starts, SF-116) on the same input and prints what it prints."""
    data = sys.stdin.buffer.read()
    payload = None
    try:
        from .machine import save_claude
        payload = json.loads(data)
        save_claude(payload)
    except Exception:  # the status line is drawn whatever happens here
        pass
    if args == ["--own"]:
        try:
            where = payload.get("workspace") or {}
            found = settings_statusline(where.get("project_dir") or where.get("current_dir") or payload.get("cwd"))
        except AttributeError:
            found = settings_statusline(None)
        command = found.get("command") if isinstance(found, dict) and found.get("type") == "command" else None
        args = ["--then", command] if isinstance(command, str) and " _statusline" not in command else []
    if args[:1] == ["--then"] and len(args) == 2:
        import subprocess
        sys.stdout.flush()
        return subprocess.run(args[1], shell=True, input=data).returncode
    return 0


def settings_statusline(folder=None):
    """The statusLine the settings files name: the folder's (local first), then the person's."""
    home = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude")
    files = ([os.path.join(folder, ".claude", "settings.local.json"), os.path.join(folder, ".claude", "settings.json")] if folder else []) \
        + [os.path.join(home, "settings.json")]
    for path in files:
        try:
            with open(path) as f:
                d = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(d, dict) and d.get("statusLine"):
            return d["statusLine"]
    return None
