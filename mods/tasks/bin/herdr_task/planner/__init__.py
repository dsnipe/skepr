"""The planner link: tasks mirrored with a shared planner (itsaplan first), behind one interface.

The planner is the slow layer (backlog, priorities, who does what), herdr-task the fast one (the work). Only the
folders the person maps are mirrored (config.py). One machine runs the link: passes.planner_pass, beside the tick's
news_pass, reads the planner's cheap change marks, takes delegations as To do tasks, and pushes each linked task's
status through an outbox that survives the server being away. The planner owns title, description, priority and the
rest of an issue; Skepr owns the state while a task is open. A person's move on the board asks for a step
(board.py): a start and a send-back are done, anything that can't be undone waits for the person in Skepr.

An adapter is a Planner subclass in its own module, listed in SERVICES. It speaks plain dicts:

  project  {"id", "key", "name", "team", "columns": [{"id", "name", "type", "position"}],
           "labels": [{"id", "name"}]}   type: backlog | unstarted | started | completed | canceled
           and, where the planner knows them, "visibility": "public" | "private" (who can read this board) and
           "account": the name a card is made under, and "may_write": False with "why_not", one sentence, where
           this sign-in can't change a card there
  item     {"id", "key", "seq", "project", "title", "description", "priority", "column", "due", "blocked", "group",
           "labels", "delegate", "creator"}
           priority: urgent | high | medium | low | "none"; due: "YYYY-MM-DD" or None; blocked: what blocks it,
           [{"key", "column", "archived"}]; group: the title of the group (a theme of work) it is in, or None;
           labels: ids; delegate, creator: user ids or None
           and, unless only members can write cards (writers), "author": {"name", "standing"}. standing: "member" |
           "outsider" | "unknown". A member is somebody with the right to change the project itself (on GitHub: who may
           push), whatever word stands beside the name; "unknown" counts as an outsider unless the board is private
  history  [{"type": "move", "to": column} | {"type": "comment", "body"}, each with "user" (id or None), "name", "at"
           (ms) and "automation", and "standing" as an author's], newest first
  group    {"id", "title", "status", "priority", "target", "done", "total"}: a task's goal here. status: proposed |
           planned | active | completed; priority as an item's or "none"; target: "YYYY-MM-DD" or None
  offer    {"run", "trigger", "issue", "key"}   work the planner hands this link: trigger "delegation" is the
           one that makes a task

A planner says what it can do (can, secrets, needs_url, split_key), and the link asks before it uses a part:
docs/planner.md, "For adapter authors". A kind "missing" (404) never means "gone" until the project itself was read.
"""

# What a planner may be able to do. Without one, the part that needs it is absent or asks the person.
ABILITIES = frozenset({
    "queue",        # hands work over: claim, acknowledge, delegator
    "history",      # history() tells who moved a card
    "member",       # has a member of its own, so the link knows its own moves
    "comments",     # comment(), and history() has the comments people wrote
    "goals",        # groups, set_group, group_url
    "make_goals",   # create_group
    "one_list",     # cards(): a project's cards in one request (else one request per linked card)
})


class PlannerError(Exception):
    """kind: "offline" (no answer, or the server failing: try later), "auth" (refused sign-in: try later, say so),
    "missing" (no such thing) or "refused" (this request will not be accepted). plain: the words say why a board can't be
    read, for the person as they are. gone: {"url", "key"} of a card that is elsewhere now ("" where nobody can tell)."""

    def __init__(self, words, kind="offline", plain=False, gone=None):
        super().__init__(words)
        self.kind, self.plain, self.gone = kind, plain, gone


class Planner:
    name = ""
    can = frozenset()       # of ABILITIES
    needs_url = False       # a server address, set by `planner connect --url`
    secrets = ()            # ((name, required), ...): kept in the Keychain as "<planner>-<name>", given in this order
    secrets_note = ""       # what to type at their prompts
    key_example = "MKT-4"
    # Who can read its boards: "private" (only people let in), "public" (anyone) or "unknown", which counts as public.
    # Where it differs from board to board leave it "unknown", and project() says it for each.
    visibility = "unknown"
    writes = True           # False: the link only reads it. No card is made, moved or commented, and nothing waits to be
    makes = True            # False: it changes cards that are there, and makes none
    # True: its projects are repositories and its cards close, open and move with pull requests. Such a place is read
    # before it is linked (clean_key), written to only once the person said so, and looked at again before each write. An
    # open column written into a closed card would open it, so that waits for the person. It answers closed_by() and pull().
    code_host = False
    label = ""              # what people call it ("GitHub")
    unfinished = False      # True: left out of what Skepr offers and lists; naming it works
    picked_only = False     # True: cards come in only as the person picks them ("Bring in issues…"), never all at once
    # Who can write its cards and comments: "members" (only people let in) or "unknown": each card says who wrote it.
    writers = "unknown"

    @classmethod
    def split_key(cls, text):
        """A card's key as a person types it: (project key or "", number), else None."""
        prefix, _, number = str(text).rpartition("-")
        return (prefix, int(number)) if prefix and number.isdigit() else None

    @classmethod
    def clean_key(cls, text):
        """A project's key as a person types it, in the form the planner gives it."""
        return text

    def resume(self, kept, force=False):
        """kept: a dict of the adapter's own, the same one at each pass (no secrets); force: the person asks now."""

    @classmethod
    def pages(cls, url):
        """One that only builds addresses (url, board, group_url): no secrets, no network."""
        return cls(*([url] if cls.needs_url else []), *[""] * len(cls.secrets))

    def project(self, key):
        raise NotImplementedError

    def marks(self, project_ids):
        """{project id: (mark of its issues, mark of the offers)}: opaque strings that change on any write; "0":
        never written, or this key may not read it."""
        raise NotImplementedError

    def claim(self):
        """The next offer, or None."""
        raise NotImplementedError

    def acknowledge(self, run, ok, words):
        raise NotImplementedError

    def fetch(self, issue):
        raise NotImplementedError

    def create(self, project, title, description, priority, column, group=None):
        raise NotImplementedError

    def find(self, project, number):
        """The item with that number in the project (by its key), with "archived", else None. One that moved to
        another project may answer with where it is now."""
        raise NotImplementedError

    def find_created(self, project, title, since_ms):
        """The id of an issue with exactly this title made since then, else None: a create whose answer was lost
        is not made twice."""
        raise NotImplementedError

    def cards(self, project, only=None):
        """The cards of a project that may be linked, each as fetch() gives it ("one_list"). only: the ids the link looks
        for; the others may be left out, and so may a card look_at() answers for."""
        raise NotImplementedError

    def look_at(self, issue, since_ms):
        """A linked card that cards() left out, as it is now; None where the planner knows that it is as it was."""
        return self.fetch(issue)

    def looked(self, project):
        """Every change told so far has been taken in."""

    def notes(self, project_id):
        """What the person should know of a project that can be read (["It is archived…"])."""
        return []

    def list_notes(self):
        """What the person should know of the list open_list() just gave."""
        return []

    def open_list(self, project):
        """(a project's open cards, newest first, each as fetch() gives it with "status", "url" and "created"; whether there
        are more), for the person to pick from ("picked_only")."""
        raise NotImplementedError

    def history(self, issue):
        """Its column moves and comments, newest first."""
        raise NotImplementedError

    def issues(self, project, column):
        """(the column's issues that aren't archived, whether the server cut the list): each only {"id", "key",
        "seq", "title", "column"} and, where it is known, "author"; fetch() for the rest."""
        raise NotImplementedError

    def changed(self, project, since_ms):
        """The ids of the project's issues changed since then."""
        raise NotImplementedError

    def move(self, issue, column):
        raise NotImplementedError  # (not asked of one that only reads; nor are create and comment)

    def closed_by(self, issue, pull, branch):
        """Who closed a card (code_host): {"mine": whether it was the pull request with the address `pull`, or from `branch` (its repository or None, its name), "pull": another
        one's short name or None, "by": a name, "" for this sign-in's own or where nobody can tell, "standing"}."""
        raise NotImplementedError

    def pull(self, url, branch, issue):
        """What a task's pull request (at `url`; None: the one from `branch` that closes the card) does to a card by itself (code_host): {"at": when it was last opened, closed, merged, or
        made a draft or ready (ms), "column": where the service puts the card for that, None for nowhere}, or None."""
        raise NotImplementedError

    def comment(self, issue, text):
        raise NotImplementedError

    def url(self, project, item):
        raise NotImplementedError

    def board(self, project):
        """The page that shows a project's board."""
        raise NotImplementedError

    def groups(self, key):
        """A project's groups that are not canceled; [] where the service has none."""
        return []

    def create_group(self, project, title):
        """A new active group; its id."""
        raise PlannerError("This planner has no groups.", "refused")

    def set_group(self, issue, group):
        """Puts an issue in a group (None: in none)."""
        raise PlannerError("This planner has no groups.", "refused")

    def group_url(self, project, group):
        """The page that shows a group (its id)."""
        return None

    def delegator(self, issue):
        """(user id, name) of who last handed the issue over, else (None, None)."""
        return None, None


def column_for(project, phase, review=""):
    """The column a task's phase goes to. "working": the first started one; "review": the started one named
    `review` (default "In review"), else the first started; "done": the first completed; "new" (an issue made for
    a task not started yet): the first unstarted, else backlog; "canceled": the first canceled. None when the project has no such column."""
    by = sorted(project["columns"], key=lambda c: c["position"])
    of = lambda *types: [c for t in types for c in by if c["type"] == t]
    if phase == "review":
        started = of("started")
        want = (review or "In review").strip().lower()
        pick = [c for c in started if c["name"].strip().lower() == want] or started
    elif phase == "working":
        pick = of("started")
    elif phase == "done":
        pick = of("completed")
    elif phase == "canceled":
        pick = of("canceled")
    else:
        pick = of("unstarted", "backlog") or by
    return pick[0]["id"] if pick else None
