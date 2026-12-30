# Whether Codex's own reviewer ("Approve for me") decides the request in argv[1], by what the session has now: exit 0
# only when its log says so for the very turn that asks; any doubt, or any error, exits 1 and the person gets the card.
# Codex (0.180.0) runs its PermissionRequest hooks first and its reviewer only once they gave no decision, and the
# hook's input doesn't name the reviewer. The log does: a turn_context line for each turn, with the reviewer that turn
# keeps to its end, and a thread_settings_applied line for each switch since, which counts from the next turn. Both have
# to say auto_review: a person who just switched it off gets the card.
import json, os, sys

AUTO = ("auto_review", "guardian_subagent")   # its name now, and in older logs
BLOCK = 1 << 20


def backwards(path):
    """The log's lines, the last first, read from its end a block at a time (a log can be hundreds of megabytes)."""
    with open(path, "rb") as f:
        at, rest = f.seek(0, os.SEEK_END), []
        while at:
            size = min(BLOCK, at)
            at -= size
            f.seek(at)
            head, *lines = f.read(size).split(b"\n")
            if lines:
                yield lines.pop() + b"".join(reversed(rest))
                yield from reversed(lines)
                rest = []
            rest.append(head)
        yield b"".join(reversed(rest))


def reviews(settings):
    """These settings send a request to Codex's reviewer (its routes_approval_policy_to_guardian)."""
    policy = settings.get("approval_policy")
    asks = policy == "on-request" or (isinstance(policy, dict) and "granular" in policy)
    return asks and settings.get("approvals_reviewer") in AUTO


def decides(req):
    turn = req.get("turn_id")
    # A connected app's tool can have a reviewer of its own in Codex's settings, which the log doesn't say.
    if not turn or str(req.get("tool_name")).startswith("mcp__codex_apps"):
        return False
    switched = False
    for line in backwards(req["transcript_path"]):
        if b'"turn_context"' not in line and b'"thread_settings_applied"' not in line:
            continue
        d = json.loads(line)   # one cut short: an error, so the card
        p = d.get("payload") or {}
        if d.get("type") == "turn_context":
            return p.get("turn_id") == turn and reviews(p)
        if d.get("type") == "event_msg" and p.get("type") == "thread_settings_applied" and not switched:
            switched = True
            if not reviews(p["thread_settings"]):
                return False
    return False


if __name__ == "__main__":
    try:
        with open(sys.argv[1]) as f:
            sys.exit(0 if decides(json.load(f)) else 1)
    except Exception:
        sys.exit(1)
