"""PreToolUse(Bash) hook, the parts that need no files or processes (docs/projects/09a 5.2).

The decision itself is made by `hp.rules`; `hp.hookcmd.pretool_refusals` ties the pieces together.
"""
import json
import re

# Both variants work in Claude Code 2.1.328 (recon item 13, HK-PT-10). JSON plus exit 0 is the default;
# "exit2" (the reason on stderr, exit 2) is the fallback if the JSON format ever changes.
DENY_MODE = "json"

FORGED_TAG_MARK = "<herdr-assistant"


def find_assistants(rows, target):
    """The `herdr-task assistants` rows that `target` names, resolved like Shepherdr's `_find` (HK-PT-5).

    Accepts a chat mention `[#shop](space:vm-demo/sp1)`, `space:<id>`, `#<name>`, a terminal address, a space
    id, `<route>/<space id>`, then (only if nothing matched) the space name or `<route>/<space name>`.
    """
    t = target.strip()
    mention = re.fullmatch(r"\[#[^\]]*\]\(space:([^)\s]+)\)", t)
    t = mention.group(1) if mention else re.sub(r"^space:", "", t).lstrip("#")

    def via(row, name):
        return "%s/%s" % (row["route"], name) if row.get("route") else name

    hits = [a for a in rows if t in (a.get("target"), a.get("space"), via(a, a.get("space")))]
    if not hits:
        hits = [a for a in rows if t == a.get("space_name") or t == via(a, a.get("space_name"))]
    return hits


def deny_output(reason, mode=None):
    """(stdout, stderr, exit code) of a refusal in the chosen variant."""
    if (mode or DENY_MODE) == "exit2":
        return "", reason, 2
    return json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                              "permissionDecisionReason": reason}}, ensure_ascii=False), "", 0
