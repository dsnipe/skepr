"""The rows of `hp doctor` and what its checks share: `Check`, `ok`/`info`/`warn`/`fail`, `Env` (docs/projects/09b 7.8; split out of doctor.py, M5.2).

Nothing here writes a file (DOC-3). Not imported by a hook run (HK-PERF-1): only `hp doctor` loads the doctor files.
"""
import os
from collections import namedtuple
from datetime import timedelta

from hp import hookevents


Check = namedtuple("Check", "code level message")
EXIT_OK, EXIT_WARN, EXIT_FAIL = 0, 1, 7
UNKNOWN_WINDOW = timedelta(hours=24)


def ok(code, message):
    return Check(code, "OK", message)


def info(code, message):
    return Check(code, "INFO", message)


def warn(code, message):
    return Check(code, "WARN", message)


def fail(code, message):
    return Check(code, "FAIL", message)


class Env:
    """What the checks share: paths and the parsed configs, read once."""

    def __init__(self, ctx, loaded, interval):
        self.ctx, self.loaded, self.interval = ctx, loaded, interval
        self.root = ctx.home
        self.conf = os.path.join(self.root, ".config", "herdr-projects")
        self.hp = ctx.environ.get("HP_BIN") or os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "bin", "hp")                       # the path follows the code (CLI-1)

    def home_path(self, rel):
        return os.path.join(self.root, rel)

    def show(self, path):
        """~/... for a path under the root."""
        prefix = self.root.rstrip("/") + "/"
        return "~/" + path[len(prefix):] if path.startswith(prefix) else path

    def config_files(self):
        """[(agent, path, shown)] of the agents' configs that exist."""
        out = []
        for agent, (_, rel) in hookevents.AGENTS.items():
            path = self.home_path(rel)
            if os.path.exists(path):
                out.append((agent, path, self.show(path)))
        return out

    def read_config(self, agent):
        """(parsed config, None), or (None, why) when it is missing or not readable as a hook config."""
        try:
            with open(self.home_path(hookevents.AGENTS[agent][1]), "rb") as f:
                raw = f.read()
        except OSError:
            return None, "does not exist"
        try:
            data = hookevents.loads(raw.decode("utf-8"), empty_ok=True)
            hookevents.ours(data)
            return data, None
        except (hookevents.ConfigError, UnicodeDecodeError) as e:
            return None, str(e)

    def codex_half(self):
        """True when the Codex hook config holds an entry of ours: only then is there a Codex half to look at."""
        data, problem = self.read_config("codex")
        return not problem and bool(hookevents.ours(data))
