"""`hp route FROM TO`: the whole way a message may go, worked out before anything is sent (docs/projects/09-spec.md 3.9, SF-201).

Straight when the rules of 4.4 allow it. Else through the Assistants: the sender's own, the project's lead, the receiver's own, as few of
them as will do, and each step on its own allowed by the same rules. A step never counts a reply (rule 8), which is for the one who was
written to and not for others through them. So a project is left only by one of its `links` (or by home)."""
from itertools import combinations

from hp import rules, schema
from hp.actor import endpoint_actor
from hp.adapter import ExternalError
from hp.cmdbase import evaluate
from hp.refusal import build as build_refusal

STEPS_NOT_FOR_RELAYS = ("unknown-caller", "unknown-target")


def _assistant(model, resolver, space):
    """The Assistant of a space, with its terminal when one runs."""
    actor = endpoint_actor(schema.Endpoint("space", space), model)
    actor.space_name = resolver.space_name_of(space) or model.names.get(space)
    actor.machine = space.rpartition("/")[0]
    actor.terminal = next(iter(resolver.terminals_of(actor)), None)
    return actor


def _lead(model, resolver, slug):
    project = model.projects[slug]
    if not project.lead_tab:
        return _assistant(model, resolver, project.lead) if project.lead else None
    actor = endpoint_actor(schema.Endpoint("tab", project.lead, project.lead_tab), model)
    actor.space_name = resolver.space_name_of(project.lead) or model.names.get(project.lead)
    actor.machine = project.lead.rpartition("/")[0]
    now = resolver.lead_terminals(project)           # wherever in its space it sits now (PJ-46)
    if now:
        actor.tab, actor.terminal = now[0]
    elif project.bound:
        actor.tab = None                              # closed: whoever sits in the tab it was picked in is not it
    return actor


def _same(a, b):
    if a.terminal and b.terminal:
        return a.terminal == b.terminal
    return a.kind == b.kind and a.space == b.space and a.tab == b.tab


def stops(model, resolver, sender, recipient):
    """Who may stand between them, in the order a message meets them."""
    found = []
    for actor in ([_assistant(model, resolver, sender.space)] if sender.space else []) + \
            ([_lead(model, resolver, sender.project)] if sender.project in model.projects else []) + \
            ([_assistant(model, resolver, recipient.space)] if recipient.space else []):
        if actor and not any(_same(actor, x) for x in found + [sender, recipient]):
            found.append(actor)
    return found


def _step(model, a, b):
    decision = rules.decide(model, a, b)
    return decision.allowed and decision.rule not in STEPS_NOT_FOR_RELAYS


def plan(engine, sender, recipient):
    """(the way: [actor, …, recipient] or None, the decision on the straight one, who it was made for, the stops that aren't running)."""
    decision, decided_for = evaluate(engine, sender, recipient)
    if decision.allowed:
        return [recipient], decision, decided_for, []
    if sender.unidentified or recipient.unidentified:
        return None, decision, decided_for, []
    between, absent = stops(engine.model, engine.resolver, sender, recipient), []
    for n in range(1, len(between) + 1):
        for chosen in combinations(between, n):
            way = [sender, *chosen, recipient]
            if all(_step(engine.model, a, b) for a, b in zip(way, way[1:])):
                missing = [x for x in chosen if not x.terminal]
                if not missing:
                    return way[1:], decision, decided_for, []
                absent = absent or missing
    return None, decision, decided_for, absent


def _names(actor):
    lead = actor.role == "lead"
    where = actor.space_name or (actor.space or "?").rpartition("/")[2]
    if actor.kind == "tab":
        return "the project's lead (the person's own session in %s)" % where if lead else 'the tab "%s" in %s' % (actor.tab, where)
    return "the project's lead (the Assistant of %s)" % where if lead else "the Assistant of %s" % where


def answer(engine, sender, recipient, path):
    """The JSON of `hp route`."""
    way, decision, decided_for, absent = plan(engine, sender, recipient)
    data = {"allowed": bool(way), "rule": decision.rule if way and len(way) == 1 else "through" if way else decision.rule, "way": [], "why": "",
            "hint": "", "missing": [_names(x) for x in absent]}
    if way:
        data["way"] = [{"kind": x.kind, "terminal": x.terminal, "machine": x.machine or (x.space or "").rpartition("/")[0] or None, "space": x.space,
                        "space_name": x.space_name, "tab": x.tab, "lead": x.role == "lead", "words": _names(x)} for x in way]
    elif not absent:
        refusal = build_refusal(engine, decision, decided_for, recipient, path)
        data["why"], data["hint"] = refusal.why, refusal.hint
    return data


def find(engine, sender, recipient, path):
    """answer(), from the reach map as it is; asked anew when that knows no way (an Assistant started since)."""
    data = answer(engine, sender, recipient, path)
    if data["allowed"] or not engine.resolver.cached_directory:
        return data
    engine.resolver.cached_directory = False
    engine.resolver.forget("assistants")
    try:
        return answer(engine, sender, recipient, path)
    except ExternalError:
        return data
