"""Ties the pure rules to the outside world: decisions with replies, and `hp peers`."""
from dataclasses import dataclass

from hp import rules
from hp.actor import Actor
from hp.adapter import ExternalError


@dataclass
class Peer:
    address: str
    machine: str
    space: str
    space_name: str
    kind: str
    rule: str
    project: str
    tab: str = None
    role: str = None            # shown in text output only

    def to_dict(self):
        return {"address": self.address, "machine": self.machine, "space": self.space,
                "space_name": self.space_name, "kind": self.kind, "tab": self.tab,
                "rule": self.rule, "project": self.project}


@dataclass
class PeerList:
    peers: list
    replies: list


def assistant_actor(model, entry, resolver=None):
    """The Actor for a row of `herdr-task assistants`; None when the row names no space. With a `resolver`, an Assistant of a space that
    was closed and opened again stands in the recorded id's place (WHO-18)."""
    space_id = entry.get("space")
    if not space_id:
        return None
    live = "%s/%s" % (entry.get("machine"), space_id)
    canonical = resolver.recorded_of(live, entry.get("space_name")) if resolver is not None else live
    actor = Actor("assistant", terminal=entry["address"], machine=entry.get("machine"), space=canonical,
                  space_name=entry.get("space_name"), live_space=live if canonical != live else None)
    actor.role, actor.project = model.role_of(canonical)
    return actor


class Engine:
    def __init__(self, adapter, model, resolver, inbox):
        self.adapter = adapter
        self.model = model
        self.resolver = resolver
        self.inbox = inbox

    def _replies(self, sender, recipient):
        if self.inbox is None or not sender.terminal:
            return False
        return self.inbox.heard_from(sender.terminal, self.resolver.terminals_of(recipient))

    def _answers(self, sender, recipient):
        """Whether Skepr's own record of passed-on messages says that the recipient's words were brought to the sender within the reply window."""
        if self.inbox is None or not sender.terminal:
            return False
        from hp import told
        return told.brought(self.adapter.told(), self.resolver.terminals_of(recipient), sender.terminal, self.inbox.now, self.inbox.window_s)

    def decide(self, sender, recipient):
        return rules.decide(self.model, sender, recipient, self._replies, self._answers)

    def _assistant_candidates(self):
        for entry in self.resolver.assistants():
            actor = assistant_actor(self.model, entry, self.resolver)
            if actor:
                yield actor

    def _tab_actor(self, space, name, terminal):
        machine, _, _ = space.rpartition("/")
        actor = Actor("tab", terminal=terminal, machine=machine, space=space,
                      space_name=self.resolver.space_name_of(space), tab=name)
        actor.role, actor.project = self.model.role_of_tab(space, name, terminal)
        actor.task = self.resolver.is_task(terminal)
        return actor

    def _tab_candidates(self):
        seen = set()
        for _link, _src, dst in self.model.directed_links():
            if dst.kind != "tab" or (dst.space, dst.name) in seen or any(
                    p.bound and (p.lead, p.lead_tab) == (dst.space, dst.name) for p in self.model.projects.values()):
                continue                    # the words of a bound lead name the lead, a candidate already (PJ-47)
            seen.add((dst.space, dst.name))
            terminals = self.resolver.terminals_of(Actor("tab", space=dst.space, tab=dst.name))
            if terminals:
                yield self._tab_actor(dst.space, dst.name, terminals[0])

    def _lead_tab_candidates(self):
        """The session of every lead that is one of its own (CLI-24); one that is not there gives none."""
        for project in self.model.projects.values():
            if project.lead_tab:
                for tab, terminal in self.resolver.lead_terminals(project):
                    yield self._tab_actor(project.lead, tab, terminal)

    def _own_space_candidates(self, me):
        """The person's sessions in the caller's own space: every agent of a tab there, a task's aside (CLI-14)."""
        for _name, terminals in (self.resolver.tabs_of_space(me.space) if me.space else None) or []:
            for shell, address in terminals:
                if shell:
                    continue
                try:
                    actor = self.resolver.resolve(address).actor
                except ExternalError:
                    continue
                if actor.kind == "tab" and actor.tab and not actor.task and actor.space == me.space:
                    yield actor

    @staticmethod
    def _is_me(me, candidate):
        if me.terminal:
            return candidate.terminal == me.terminal
        return me.kind == "assistant" and candidate.kind == "assistant" and candidate.space == me.space

    def _peer(self, candidate, decision):
        return Peer(candidate.terminal, candidate.machine, candidate.space, candidate.space_name, candidate.kind,
                    decision.rule, candidate.project, candidate.tab, candidate.role)

    def peers(self, me):
        """Whom `me` may message right now: every candidate is judged by `decide` (CLI-15)."""
        peers, listed = [], set()
        candidates = list(self._assistant_candidates()) + list(self._lead_tab_candidates()) + list(self._own_space_candidates(me))
        candidates += list(self._tab_candidates())
        for candidate in candidates:
            if self._is_me(me, candidate) or candidate.terminal in listed:
                continue
            decision = self.decide(me, candidate)
            if decision.allowed:
                peers.append(self._peer(candidate, decision))
                listed.add(candidate.terminal)
        replies = []
        if self.inbox is not None and me.terminal:
            for entry in self.inbox.recent(me.terminal):
                address = entry["from_terminal"]
                if address in listed or any(r.address == address for r in replies):
                    continue
                candidate = self.resolver.resolve(address).actor
                decision = self.decide(me, candidate)
                if decision.allowed and decision.rule == "reply":
                    replies.append(self._peer(candidate, decision))
        key = lambda p: (p.space_name or "", p.address)
        return PeerList(sorted(peers, key=key), sorted(replies, key=key))
