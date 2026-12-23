"""Space identity (HP-39, PJ-44): what a recorded space id means NOW. Herdr gives a space that is closed and
opened again a new id, so "the same space" can only be inferred: the same machine, the same name and the same recorded folder.
One rule, here and nowhere else; pure (no I/O, nothing written, nothing guessed). The golden fixtures are
test/projects/fixtures/space-identity/<case>.json with <case>.expected.json (plain JSON, so a JavaScript twin can read them later).

A recorded id R resolves to one of five states:
  live       the machine's list has R;
  unknown    the list could not be read, is empty, or R is on another machine the list does not show: nothing else is judged
             (reason "cannot-tell" or "away"; never "closed");
  reopened   exactly one live space on the same machine has R's recorded name (NFC, trimmed, case kept) AND R's recorded folder,
             is held by no other project or by home, and is the match of no other dead id;
  ambiguous  several such spaces, or one such space that two dead ids both match (reason "several" or "shared");
  closed     none (reason "none", "no-name", or "held": the only match belongs to another project or home).
A dead id whose folder was never recorded is never "reopened": its same-name space is only offered (target, basis "name") for the
repair plan, labelled "same name, folder not recorded" (Q-53)."""
import unicodedata
from dataclasses import dataclass, field

STATES = ("live", "reopened", "closed", "ambiguous", "unknown")
WORDS = {"live": "open", "reopened": "reopened", "closed": "closed", "ambiguous": "ambiguous", "unknown": "away"}


def norm(text):
    return unicodedata.normalize("NFC", text.strip()) if isinstance(text, str) else ""


def word(state, reason=None):
    """The word a person reads for a state: open, reopened, closed, ambiguous, away or cannot tell."""
    return "cannot tell" if state == "unknown" and reason == "cannot-tell" else WORDS[state]


@dataclass
class Resolution:
    state: str
    live: str = None                  # the live space the id stands for: itself when live, the match when reopened
    candidates: list = field(default_factory=list)      # the live spaces that match on name AND folder (sorted)
    target: str = None                # the one space the repair plan would put in its place (basis says on what), else None
    basis: str = None                 # "folder" (name and folder agree) or "name" (the folder was never recorded), None without a target
    reason: str = None                # why not reopened: away, cannot-tell, no-name, none, several, shared, held
    holder: str = None                # with reason "held": the project that holds the match ("" for home)

    def to_dict(self):
        return {"state": self.state, "live": self.live, "candidates": self.candidates, "target": self.target, "basis": self.basis,
                "reason": self.reason, "holder": self.holder}


def resolve(recorded, names, folders, live, local, complete, holders=None, machines=None, open_ids=()):
    """{recorded id: Resolution}. recorded: {canonical id: set of projects that name it}; names, folders: {canonical id: text} as the
    file records them; live: [(canonical id, name, folder)] of the window; local: this machine's name; complete: True when the list
    was read; holders: {canonical live id: set of projects (or "" for home) that hold it as lead or member}; machines: {machine name:
    connected?} from `hc ls` (HP-40), None when it was not asked: every id of another machine that the list does not show is then "away".
    A machine that is connected is judged like this one when the list shows at least one of its spaces; with none it is "cannot tell"
    (it may still be loading); one that is not connected, or that the answer does not name, is "away".
    open_ids: ids known to be open from a weaker source than the window's list (the Assistants directory, in the news loop): they make that
    id live, but do not show that its machine's list has arrived, and are never a candidate for a reopened id."""
    holders = holders or {}
    by_id = {row[0]: row for row in live}
    for extra in open_ids:
        by_id.setdefault(extra, None)
    seen = {row[0].rpartition("/")[0] for row in live}
    usable = bool(complete and live)
    out, wants = {}, {}
    for rid in sorted(recorded):
        if rid in by_id:
            out[rid] = Resolution("live", live=rid)
        elif rid.rpartition("/")[0] != local and not (machines or {}).get(rid.rpartition("/")[0]):
            out[rid] = Resolution("unknown", reason="away")
        elif not usable or rid.rpartition("/")[0] not in seen:
            out[rid] = Resolution("unknown", reason="cannot-tell")
        else:
            out[rid] = _dead(rid, recorded[rid], norm(names.get(rid)), folders.get(rid), live, rid.rpartition("/")[0], holders)
            if out[rid].target:
                wants.setdefault(out[rid].target, []).append(rid)
    for target, rids in wants.items():
        exact = [r for r in rids if out[r].basis == "folder"]
        if len(exact) > 1 or not exact and len(rids) > 1:      # one live space stands for at most one dead id
            for rid in rids:
                out[rid] = Resolution("ambiguous" if out[rid].basis == "folder" else "closed",
                                      candidates=[target] if out[rid].basis == "folder" else [], reason="shared")
        elif exact and len(rids) > 1:                          # a name-only offer never vetoes a match by name and folder: it just loses its offer
            for rid in rids:
                if rid not in exact:
                    out[rid] = Resolution("closed", reason="shared")
    return out


def _dead(rid, projects, name, folder, live, machine, holders):
    if not name:
        return Resolution("closed", reason="no-name")
    matches = [r for r in live if r[0].rpartition("/")[0] == machine and norm(r[1]) == name]
    if folder is not None:
        matches = [r for r in matches if (r[2] or "") == folder]
    free = sorted(r[0] for r in matches if not (holders.get(r[0], set()) - projects))
    held = [r[0] for r in matches if holders.get(r[0], set()) - projects]
    if not free:
        if held:
            outsiders = sorted(holders[held[0]] - projects)
            return Resolution("closed", reason="held", holder=outsiders[0])
        return Resolution("closed", reason="none")
    if len(free) > 1:
        return Resolution("ambiguous" if folder is not None else "closed", candidates=free, reason="several")
    if folder is None:                                 # the folder was never recorded: an offer for the repair plan, not an identity
        return Resolution("closed", target=free[0], basis="name")
    return Resolution("reopened", live=free[0], candidates=free, target=free[0], basis="folder")


def model_inputs(model):
    """(recorded, holders) for resolve() from a schema.Model: {id: projects naming it as lead, member or link end} and {id: projects that
    hold it as lead or member ("" for home)}. The same two tables stale._inputs builds from the raw file (HP-40)."""
    recorded, holders = {}, {}
    for slug, project in model.projects.items():
        names_it = ([project.lead] if project.lead else []) + list(project.members)
        for space in names_it:
            recorded.setdefault(space, set()).add(slug)
            holders.setdefault(space, set()).add(slug)
        for link in project.links:
            for end in (link.src, link.dst):
                recorded.setdefault(end.space, set()).add(slug)
    for space in model.home:                 # a home space is named by the file too: it can be reopened (WHO-18); "" is its owner
        recorded.setdefault(space, set()).add("")
        holders.setdefault(space, set()).add("")
    return recorded, holders


def aliases(resolutions):
    """{live id: recorded id} for every recorded id that was reopened (PJ-44). A live space that two recorded ids stand for does not occur:
    resolve() makes it ambiguous for both."""
    return {res.live: rid for rid, res in resolutions.items() if res.state == "reopened"}
