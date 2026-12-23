"""What the kept doctor checks need to know of our hook entries in the agents' configs.

The fork's installer (bin/shepherdr) writes the entries; this module only names them so that `hp doctor` can read them:
DOC-HOOK-TIMEOUT compares the timeout of each entry with the table below, DOC-CODEX-EVENTS and DOC-CODEX-TRUST look at the Codex half.
Our entries are recognised by the script name `hp-hook.sh` in the command (INS-17). Read-only: nothing here writes a config.
Not imported by a hook run (HK-PERF-1): only `hp doctor` loads it.
"""
import json
import re

from hp import hooklimits

OUR_MARK = "hp-hook.sh"
SESSION_MATCHER = "^(startup|resume|clear|compact)$"

# (event, matcher or None, argument of hp-hook.sh, timeout in seconds): one constant per agent (INS-20, HK-1, HK-7); the timeouts
# are the table of hooklimits (HK-TO-1, Q-45), which the hook run reads too for its own deadline and bin/shepherdr for its rows.
CLAUDE_EVENTS = (("SessionStart", SESSION_MATCHER, "session-start", hooklimits.TIMEOUT_S["session-start"]),
                 ("PreToolUse", "Bash", "pre-tool-use", hooklimits.TIMEOUT_S["pre-tool-use"]),
                 ("UserPromptSubmit", None, "user-prompt-submit", hooklimits.TIMEOUT_S["user-prompt-submit"]))
CODEX_EVENTS = (("SessionStart", None, "session-start", hooklimits.TIMEOUT_S["session-start"]),
                ("PreToolUse", None, "pre-tool-use", hooklimits.TIMEOUT_S["pre-tool-use"]),
                ("UserPromptSubmit", None, "user-prompt-submit", hooklimits.TIMEOUT_S["user-prompt-submit"]))

# agent -> (directory under the home, config file under the home)
AGENTS = {"claude": (".claude", ".claude/settings.json"), "codex": (".codex", ".codex/hooks.json")}


class ConfigError(Exception):
    """The file is not something we can read (not JSON, not an object, hooks of an unexpected shape)."""


def events_of(agent):
    return {"claude": CLAUDE_EVENTS, "codex": CODEX_EVENTS}[agent]


def snake(event):
    """SessionStart -> session_start (the key Codex uses in config.toml)."""
    return re.sub(r"(?<!^)(?=[A-Z])", "_", event).lower()


def loads(text, empty_ok=False):
    if not text.strip():
        if empty_ok:
            return {}
        raise ConfigError("the file is empty")
    try:
        data = json.loads(text)
    except ValueError as e:
        raise ConfigError("not valid JSON (%s)" % e)
    if not isinstance(data, dict):
        raise ConfigError("not a JSON object")
    return data


def groups_of(data, event):
    """The hook groups of one event ([] when there are none); an odd shape is a ConfigError."""
    hooks = data.get("hooks")
    if hooks is None:
        return []
    if not isinstance(hooks, dict):
        raise ConfigError("'hooks' is not an object")
    groups = hooks.get(event)
    if groups is None:
        return []
    if not isinstance(groups, list) or not all(isinstance(g, dict) and isinstance(g.get("hooks", []), list) for g in groups):
        raise ConfigError("'hooks.%s' is not a list of hook groups" % event)
    return groups


def positions(groups, mark=OUR_MARK):
    """[(group index, hook index)] of the hooks whose command holds the mark."""
    return [(g, h) for g, group in enumerate(groups) for h, hook in enumerate(group.get("hooks", []))
            if isinstance(hook, dict) and mark in str(hook.get("command", ""))]


def ours(data):
    """{event: [(group index, hook index), ...]} for every event that holds an entry of ours."""
    out = {}
    for event in (data.get("hooks") or {}):
        found = positions(groups_of(data, event))
        if found:
            out[event] = found
    return out
