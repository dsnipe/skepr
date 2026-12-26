"""The `allowed(from -> to)` decision table (docs/projects/09-spec.md 4.4).

Rules are applied top to bottom; the first that matches decides. Rule 8 (reply)
asks an injected `replies(sender, recipient)` callable whether the recipient
recently wrote to the sender, and `answers(sender, recipient)` whether its words
were passed on to the sender; this module itself touches no files.
"""
import unicodedata
from collections import namedtuple
from dataclasses import dataclass, field

Context = namedtuple("Context", "model sender recipient")


@dataclass
class Decision:
    allowed: bool
    rule: str
    project: str = None
    deny_code: str = None            # a-e for rule 11
    trace: list = field(default_factory=list)   # (rule number, name, matched)


def _norm(name):
    return unicodedata.normalize("NFC", name.strip()) if name else name


def _has_space_rights(model, actor):
    """An Assistant, or a worker that inherits its space's rights (WHO-9)."""
    return actor.kind == "assistant" or (actor.kind == "worker" and model.policy["worker_as_space"])


def _is_assistant_like(actor):
    return actor.kind in ("assistant", "worker")


def _allow(rule, project=None):
    return Decision(True, rule, project)


def _r1(c):
    return _allow("person") if c.sender.kind == "person" else None


def _r2(c):
    if c.sender.unidentified:
        return Decision(c.model.policy["unknown_caller"] == "allow", "unknown-caller")
    return None


def _r3(c):
    return _allow("no-projects") if not c.model.projects else None


def _r3_unknown_target(c):
    """CLI-12: a recipient that cannot be identified is allowed (and logged by the caller)."""
    return _allow("unknown-target") if c.recipient.kind == "unknown" else None


def _r4(c):
    s = c.sender
    return _allow("home") if s.role == "home" and _has_space_rights(c.model, s) else None


def _r5(c):
    s, r = c.sender, c.recipient
    if _has_space_rights(c.model, s) and s.space and s.space == r.space:
        return _allow("own-space", s.project)
    return None


def _r6(c):
    s, r = c.sender, c.recipient
    if not (s.project and s.project == r.project):
        return None
    if _has_space_rights(c.model, s) and _is_assistant_like(r) and {s.role, r.role} == {"member", "lead"}:
        return _allow("builtin:member-lead", s.project)
    # a project whose lead is a tab (ALW-5): the members' Assistants and the lead tab talk both ways
    if _has_space_rights(c.model, s) and s.role == "member" and r.kind == "tab" and r.role == "lead":
        return _allow("builtin:member-lead", s.project)
    if s.kind == "tab" and s.role == "lead" and _is_assistant_like(r) and r.role == "member":
        return _allow("builtin:member-lead", s.project)
    return None


def _matches_sender(model, actor, endpoint):
    if endpoint.kind == "space":
        return _has_space_rights(model, actor) and actor.space == endpoint.space
    return actor.kind == "tab" and actor.space == endpoint.space and _norm(actor.tab) == endpoint.name


def _matches_recipient(actor, endpoint):
    if endpoint.kind == "space":
        return _is_assistant_like(actor) and actor.space == endpoint.space
    return actor.kind == "tab" and actor.space == endpoint.space and _norm(actor.tab) == endpoint.name


def _r7(c):
    for link, src, dst in c.model.directed_links():
        if _matches_sender(c.model, c.sender, src) and _matches_recipient(c.recipient, dst):
            return _allow("link:%s#%d" % (link.project, link.index), link.project)
    return None


def _r7_tab_own_space(c):
    """Q-8, SF-205: a tab without a link may message its own space: the Assistant and the other tabs, not a task's worker or reviewer."""
    s, r = c.sender, c.recipient
    if s.kind != "tab" or not s.space or r.space != s.space:
        return None
    if r.kind == "assistant" or (r.kind == "tab" and not r.task and not s.task):
        return _allow("own-space", s.project)
    return None


_BASE_RULES = [(1, "person", _r1), (2, "unknown-caller", _r2), (3, "no-projects", _r3), (3, "unknown-target", _r3_unknown_target), (4, "home", _r4),
               (5, "own-space", _r5), (6, "builtin:member-lead", _r6), (7, "link", _r7),
               (7, "tab-own-space", _r7_tab_own_space)]


def _run(rule_list, model, sender, recipient):
    c = Context(model, sender, recipient)
    trace = []
    for number, name, fn in rule_list:
        decision = fn(c)
        trace.append((number, name, decision is not None))
        if decision is not None:
            decision.trace = trace
            return decision
    return Decision(False, "none", trace=trace)


def _deny_code(model, s, r):
    lead_tab = s.kind == "tab" and s.role == "lead"      # the lead tab is judged like a lead, not like a tab (ALW-5)
    if (s.kind == "tab" and not lead_tab) or (s.kind == "worker" and not model.policy["worker_as_space"]):
        return "a"
    if r.role == "home":
        return "c"
    if s.role == "none":
        return "d"
    return "e" if r.project == s.project else "b"


def decide(model, sender, recipient, replies=None, answers=None):
    decision = _run(_BASE_RULES, model, sender, recipient)
    if decision.rule != "none":
        return decision
    trace = decision.trace

    hit = False
    if replies is not None and replies(sender, recipient):
        # "recipient -> sender is allowed" is computed by rules 1-7 only (no self-reference).
        hit = _run(_BASE_RULES, model, recipient, sender).allowed
    trace.append((8, "reply", hit))
    if hit:
        return Decision(True, "reply", sender.project, trace=trace)

    # SF-201: the recipient's words were passed on to the sender by `herdr-task tell`, along a way these rules allowed: the answer goes straight back.
    hit = bool(answers is not None and answers(sender, recipient))
    trace.append((8, "answer", hit))
    if hit:
        return Decision(True, "answer", sender.project, trace=trace)

    hit = recipient.role == "home" and model.policy["member_to_home"] == "allow"
    trace.append((9, "to-home", hit))
    if hit:
        return Decision(True, "to-home", sender.project, trace=trace)

    hit = sender.role == "none" and recipient.role in ("none", "home")
    trace.append((10, "unassigned", hit))
    if hit:
        return Decision(True, "unassigned", trace=trace)

    code = _deny_code(model, sender, recipient)
    trace.append((11, "deny:" + code, True))
    return Decision(False, "deny:" + code, sender.project, code, trace)
