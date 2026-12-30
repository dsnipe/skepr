# Whether Codex's own reviewer ("Approve for me") decides the request in argv[1], by what the session has now: exit 0
# only when its log says so for the very turn that asks; any doubt, or any error, exits 1 and the person gets the card.
# Exits 3 for one of the person's own decisions (PERSONS) in a turn whose reviewer would, or may, decide it if the card
# came back without an answer: the hook then never leaves it without a decision.
# Codex (0.180.0) runs its PermissionRequest hooks first and its reviewer only once they gave no decision, and the
# hook's input doesn't name the reviewer. The log does: a turn_context line for each turn, with the reviewer that turn
# keeps to its end, and a thread_settings_applied line for each switch since, which counts from the next turn. Both have
# to say auto_review: a person who just switched it off gets the card.
import json, os, re, sys

AUTO = ("auto_review", "guardian_subagent")   # its name now, and in older logs
BLOCK = 1 << 20
# What stays the person's whatever that setting says: accepting, merging or closing a task, answering or speaking for them,
# giving a round, the planner board's yes or no, a public issue, looking for machines, using a secret, another agent's keys (they answer its dialogs), merging a pull request. Read loosely
# (options may stand before the verb): a false hit only costs a card. A script that runs one goes around it.
GAP = r"""['"]?(?:[\s\\]+-[^\s;|&]*(?:[\s\\]+[^-\s;|&][^\s;|&]*)??)*[\s\\]+['"]?"""
PERSONS = re.compile(rf"""\bherdr[-_]task{GAP}(?:accept|merge|merge-run|done|answer|reply|review-more|plan)\b
    |\bherdr[-_]task{GAP}(?:feedback\b.*?\s--file|machines\b.*?\s--go)\b
    |\bherdr-secret{GAP}(?:run|env|set|rm)\b
    |\bhc{GAP}keys\b
    |\bgh{GAP}pr{GAP}merge\b""", re.X | re.S)
MARK = "skepr_person"   # in the request's file: Skepr itself never sends such a card back (lib/inbox.js, the chat's close)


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


def persons(req):
    """The command it asks to run (or types into a shell it keeps open) is one of the person's own decisions."""
    given = req.get("tool_input")
    if req.get("tool_name") == "apply_patch" or not isinstance(given, dict):
        return False
    said = [x for v in (given.get("command"), given.get("chars")) for x in (v if isinstance(v, list) else [v])]
    return any(PERSONS.search(x) for x in said if isinstance(x, str))


def turn_reviews(req):
    """What the log says of the turn that asks, whatever was switched since: its reviewer decides (True) or not
    (False); None: can't tell."""
    try:
        for line in backwards(req["transcript_path"]):
            if b'"turn_context"' in line:
                d = json.loads(line)
                p = d.get("payload") or {}
                if d.get("type") == "turn_context":
                    return reviews(p) if p.get("turn_id") == req.get("turn_id") else None
    except Exception:
        pass
    return None


def decides(req):
    if persons(req):
        return False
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
            req = json.load(f)
        code = 0 if decides(req) else 3 if persons(req) and turn_reviews(req) is not False else 1
    except Exception:
        code = 1
    if code == 3:
        try:
            with open(sys.argv[1], "w") as f:
                json.dump({MARK: True, **req}, f)
        except OSError:
            pass
    sys.exit(code)
