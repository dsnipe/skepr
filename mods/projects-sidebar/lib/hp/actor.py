"""The actor model (docs/projects/09-spec.md 4.1): who is calling / who is addressed."""
from dataclasses import dataclass, field


@dataclass
class Actor:
    kind: str                       # assistant | worker | tab | person | unknown
    terminal: str = None
    machine: str = None
    space: str = None               # canonical "<machine>/<space id>"
    space_name: str = None
    tab: str = None
    project: str = None
    role: str = "none"              # lead | member | home | none | unknown
    source: str = "labels"          # override | labels | herdr-app | hc-ls | cwd
    confidence: str = "high"        # high | medium | low
    ambiguous: bool = False
    candidates: list = field(default_factory=list)
    task: bool = False              # the terminal of a task's worker or reviewer (label herdr.task): own-space does not open it to tabs
    live_space: str = None          # HP-40: the space the terminal really is in, when `space` is the recorded id it was reopened as (WHO-18)

    @property
    def unidentified(self):
        """Rule 2 of the decision table: the sender could not be pinned down (WHO-10, WHO-14)."""
        return self.kind == "unknown" or self.ambiguous or self.confidence == "low"

    def to_dict(self):
        data = {
            "terminal": self.terminal, "kind": self.kind, "machine": self.machine, "space": self.space,
            "space_name": self.space_name, "tab": self.tab, "project": self.project, "role": self.role,
            "source": self.source, "confidence": self.confidence, "ambiguous": self.ambiguous,
            "candidates": [c.to_dict() for c in self.candidates],
        }
        if self.live_space:
            data["live_space"] = self.live_space
        return data


def endpoint_actor(endpoint, model=None):
    """The actor an endpoint stands for: `space:` -> its Assistant, `tab:` -> a tab."""
    actor = Actor("assistant" if endpoint.kind == "space" else "tab", space=endpoint.space,
                  tab=endpoint.name, source="override")
    if model is not None:
        if endpoint.kind == "tab":
            actor.role, actor.project = model.role_of_tab(endpoint.space, endpoint.name)
        else:
            actor.role, actor.project = model.role_of(endpoint.space)
    return actor
