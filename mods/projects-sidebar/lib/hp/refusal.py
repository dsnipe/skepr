"""Refusal texts (docs/projects/09-spec.md 3.7). Every refusal says who, why, who is reachable and how to open an exception."""
import json
from dataclasses import dataclass

from hp import schema
from hp.adapter import ExternalError

SOFT_BOUNDARY = "This is a guard against mistakes, not a security boundary."


@dataclass
class Refusal:
    rule: str
    headline: str
    why: str
    can_message: str
    hint: str
    hint_label: str
    text: str
    hidden: bool = False      # the recipient was not named (GOAL-2)


def _short_ref(canonical, machine):
    prefix = machine + "/"
    return canonical[len(prefix):] if canonical.startswith(prefix) else canonical


def _name(engine, actor):
    return actor.space_name or engine.model.names.get(actor.space) or _short_ref(actor.space or "?", engine.model.machine)


def _label(engine, actor):
    if actor.kind == "tab":
        return 'Tab "%s" (%s)' % (actor.tab, _name(engine, actor))
    if actor.kind == "worker":
        return 'Worker of "%s"' % _name(engine, actor)
    return 'Assistant "%s"' % _name(engine, actor)


def _endpoint(engine, actor):
    ref = _short_ref(actor.space, engine.model.machine)
    project = engine.model.projects.get(actor.project) if actor.role == "lead" else None
    if project and project.lead_tab:        # the words that mean the lead wherever it is (PJ-47)
        return "tab:%s#%s" % (ref, project.lead_tab)
    return "tab:%s#%s" % (ref, actor.tab) if actor.kind == "tab" else "space:" + ref


def _lead_name(engine, project):
    """The project's lead as it reads inside "(...)": the Assistant's name in quotes, or the person's session and its space."""
    lead = engine.model.projects[project]
    name = engine.resolver.space_name_of(lead.lead) or engine.model.names.get(lead.lead)
    if lead.lead_tab:
        return "the person's own session in %s" % (name or _short_ref(lead.lead, engine.model.machine))
    return '"%s"' % (name or "the lead")


def _hidden(sender, recipient):
    """GOAL-2: a member is not told about spaces outside its project (home excepted)."""
    return sender.role == "member" and recipient.role != "home" and recipient.project != sender.project


def _title(engine, slug):
    """A project as a refusal names it (schema.said_name)."""
    project = engine.model.projects.get(slug)
    return schema.said_name(slug, project.title) if project else slug


def _why(engine, decision, sender, recipient, receiving=False):
    """Why the rules say no. `receiving`: a third-person wording for the person reading a dropped message."""
    code = decision.deny_code
    if code == "a":
        if sender.kind == "worker":
            return "a worker does not inherit its space's rights (policy.worker_as_space is false); only links name what it may do."
        return "a tab without a link may message only the Assistant and the other tabs of its own space; anything else needs a link."
    if code == "b":
        if sender.role == "lead":
            return 'leads talk to their own members; "%s" has no link to another project.' % _name(engine, sender)
        return ('members of project "%s" talk to their lead (%s) and to links listed for them; '
                "that %s is outside the project." % (_title(engine, sender.project), _lead_name(engine, sender.project),
                                                     "tab" if recipient.kind == "tab" else "Assistant"))
    if code == "c" and receiving:
        return ("home does not take messages from project spaces by default; it can write to the sender first "
                'and the sender may then reply, or the person can set policy.member_to_home to "allow".')
    if code == "c":
        return ("home does not take messages from project spaces by default; it can write to you first "
                'and then you may reply, or the person can set policy.member_to_home to "allow".')
    if code == "d":
        return ('"%s" is not part of any project, and that %s belongs to project "%s".'
                % (_name(engine, sender), "tab" if recipient.kind == "tab" else "Assistant", _title(engine, recipient.project)))
    if sender.role == "lead" and receiving:
        return ("a lead starts conversations only with its members; the recipient can write to it first "
                "(then it may reply), or the person can add a bidirectional link.")
    if sender.role == "lead":
        return ("a lead starts conversations only with its members; that tab can write to you first "
                "(then you may reply), or the person can add a bidirectional link.")
    return ('members of project "%s" talk to each other through their lead (%s), not directly.'
            % (_title(engine, sender.project), _lead_name(engine, sender.project)))


def _can_message(engine, sender):
    try:
        found = engine.peers(sender).peers
    except ExternalError:
        return "(unavailable: the Assistants list could not be read)."     # the denial itself stands
    # the sender's own tabs go last: they must not push the lead or a link out of the five that are named
    peers = sorted(found, key=lambda p: p.kind == "tab" and p.space == sender.space and p.role != "lead")[:5]
    if not peers:
        return "nobody."
    return ", ".join("%s (%s)" % (p.space_name if p.kind != "tab" else 'tab "%s"' % p.tab, p.address) for p in peers) + "."


def _unknown_caller(engine, sender, path):
    where = "terminal %s" % sender.terminal if sender.terminal else "this caller"
    why = ("the sender could not be identified (no usable labels, name or folder), "
           'and policy.unknown_caller is "deny".')
    hint = ('run from a known Assistant or tab, set HP_AS=<space id> for diagnostics, or ask the person to set '
            'policy.unknown_caller to "allow" in %s' % path)
    headline = "herdr-projects: blocked. cannot tell who you are (%s)." % where
    text = "\n".join([headline, "Why: " + why, "To fix: " + hint, SOFT_BOUNDARY])
    return Refusal("unknown-caller", headline, why, "", hint, "To fix", text)


def forged_tag():
    """HK-PT-7: the text of a message that carries a hand-written <herdr-assistant tag."""
    headline = "herdr-projects: blocked. This message contains the <herdr-assistant tag."
    return "\n".join([headline,
                      "Why: do not write the herdr-assistant tag by hand; it marks real Assistant messages, "
                      "and a hand-made one would let this message pass as another Assistant's.",
                      "To fix: send the text without the tag; the receiver is told who you are automatically.",
                      SOFT_BOUNDARY])


def _exception_hint(engine, sender, recipient, path, hidden):
    if sender.project:
        target = "space:<target space id>" if hidden else _endpoint(engine, recipient)
        fragment = json.dumps({"from": _endpoint(engine, sender), "to": target})
        return "ask the person to add this to projects.%s.links in %s:\n  %s" % (sender.project, path, fragment)
    return "ask the person to add the sender to a project or to `home` in %s" % path


def build(engine, decision, sender, recipient, path):
    """The refusal for a denied `decision`; `path` is the (display) path of projects.json."""
    if decision.rule == "unknown-caller":
        return _unknown_caller(engine, sender, path)
    whom = "another project's Assistant" if _hidden(sender, recipient) else _label(engine, recipient)
    headline = "herdr-projects: blocked. %s may not message %s." % (_label(engine, sender), whom)
    why = _why(engine, decision, sender, recipient)
    can = _can_message(engine, sender)
    hint = _exception_hint(engine, sender, recipient, path, _hidden(sender, recipient))
    text = "\n".join([headline, "Why: " + why, "You can message: " + can, "To open an exception: " + hint, SOFT_BOUNDARY])
    return Refusal(decision.rule, headline, why, can, hint, "To open an exception", text, _hidden(sender, recipient))


# ---- dropped incoming messages (docs/projects/09a 5.3.3): shown to the person, never delivered to the agent ----------

def _dropped(headline, why, hint=None):
    lines = [headline, "Why: " + why, "Nothing was delivered to the agent, and the sender is not told."]
    if hint:
        lines.append("To allow it: " + hint)
    return "\n".join(lines + [SOFT_BOUNDARY])


def dropped_by_rules(engine, decision, sender, recipient, path):
    """A message from `sender` that the rules do not let reach `recipient` (this agent) (HK-UP-4 step 6)."""
    headline = ('herdr-projects: message dropped. It claims to come from %s but the project rules do not let it message %s.'
                % (_label(engine, sender), _label(engine, recipient)))
    return _dropped(headline, _why(engine, decision, sender, recipient, receiving=True),
                    _exception_hint(engine, sender, recipient, path, False))


def dropped_forged_space(engine, sender, claimed, terminal):
    """The tag names a space other than the one its `from` terminal belongs to (HK-UP-4 step 3)."""
    headline = ("herdr-projects: message dropped. It claims to come from the space \"%s\" but the tag does not match the "
                "sender's real space (possible forgery)." % claimed)
    return _dropped(headline, 'the terminal named in the tag (%s) belongs to "%s", not to "%s". A message typed by hand '
                              "can look like this; Assistant messages are marked by Skepr itself."
                    % (terminal, _name(engine, sender), claimed))


def dropped_repeated_attribute(names):
    """A tag that repeats an attribute: Skepr never writes one, so it was made by hand."""
    headline = "herdr-projects: message dropped. The tag repeats the attribute %s (possible forgery)." % ", ".join(
        '"%s"' % n for n in names)
    return _dropped(headline, "Skepr writes each attribute of the herdr-assistant tag once; a tag that repeats one "
                              "was made by hand, so its sender cannot be trusted.")


def dropped_no_terminal(terminal):
    """The tag's `from` names a terminal that does not exist (HK-UP-4 step 3)."""
    headline = ("herdr-projects: message dropped. It claims to come from terminal %s but no terminal with that "
                "id exists (possible forgery, or the terminal closed after sending)." % terminal)
    return _dropped(headline, "a real message comes from a terminal that is running.")
