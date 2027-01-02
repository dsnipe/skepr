"""A planner that can do little, for the planner link's tests: no address or key, no queue of work, no history of moves,
no member of its own, no comments, no goals. Cards are numbered "#12" and come as one list. Registered as "poor" when
herdr-task runs with TEST_PLANNER set; its cards live in the JSON file $POOR_FILE, as every command is a process of
its own. Its boards are private unless POOR_VISIBILITY says "public", or "varies": each board then says it itself, by
the file's "visibility" and "account". A card says who wrote it where a test gives it an "author"; the file's "history" has
each card's moves and comments, by its number."""
import json
import os

from herdr_task.planner import config, Planner, PlannerError

COLUMNS = [(1, "Backlog", "backlog"), (2, "Todo", "unstarted"), (3, "In Progress", "started"), (4, "In review", "started"),
           (5, "Done", "completed"), (6, "Canceled", "canceled")]


def read(path):
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return {"cards": {}, "lost": False, "calls": []}


def save(path, d):
    with open(path + ".tmp", "w") as f:
        json.dump(d, f)
    os.replace(path + ".tmp", path)


def new_card(d, title, description="", column=2, priority="none"):
    n = len(d["cards"]) + 1
    card = {"id": n, "key": f"#{n}", "seq": n, "project": "SHOP", "title": title, "description": description,
            "priority": priority, "column": column, "due": None, "blocked": [], "group": None, "labels": [],
            "delegate": None, "creator": "person"}
    d["cards"][str(n)] = card
    return card


class Poor(Planner):
    name = "poor"
    # POOR_CAN: abilities on top, for a planner that has some of the parts
    can = frozenset({"one_list", *os.environ.get("POOR_CAN", "").split(",")} - {""})
    key_example = "#12"
    visibility = {"varies": "unknown"}.get(os.environ.get("POOR_VISIBILITY", "private"), os.environ.get("POOR_VISIBILITY", "private"))

    @classmethod
    def split_key(cls, text):
        prefix, mark, number = str(text).partition("#")
        return (prefix, int(number)) if mark and number.isdigit() else None

    def call(self, what, change=None):
        path = os.environ["POOR_FILE"]
        d = read(path)
        d["calls"].append(what)
        # a lost board answers everything as not found, reads and writes alike
        out = None if d["lost"] else change(d) if change else None
        save(path, d)
        if d["lost"]:
            raise PlannerError(f"{what}: HTTP 404", "missing")
        return out

    def card(self, d, issue):
        if str(issue) not in d["cards"]:
            raise PlannerError("no such card", "missing")
        return dict(d["cards"][str(issue)])

    def project(self, key):
        return self.call("project", lambda d: {**{k: d[k] for k in ("visibility", "account") if d.get(k)}, "id": key, "key": key, "name": key, "team": "", "labels": d.get("labels") or [],
                                               "columns": [{"id": i, "name": n, "type": t, "position": i} for i, n, t in COLUMNS]})

    def marks(self, project_ids):
        return self.call("marks", lambda d: {p: (str(len(d["calls"])), "0") for p in project_ids})

    def fetch(self, issue):
        return self.call("fetch", lambda d: self.card(d, issue))

    def history(self, issue):
        return read(os.environ["POOR_FILE"]).get("history", {}).get(str(issue), [])

    def cards(self, project, only=None):
        return self.call("cards", lambda d: list(d["cards"].values()))

    def comment(self, issue, text):  # asked for only with "comments" in POOR_CAN
        self.call("comment", lambda d: d.setdefault("said", []).append(text))

    def groups(self, key):
        return self.call("groups", lambda d: [{"id": i, "title": t, "status": "active", "priority": "none", "target": None, "done": 0, "total": 0}
                                              for i, t in enumerate(d.get("groups") or [])])

    def create_group(self, project, title):
        return self.call("create_group", lambda d: d.setdefault("groups", []).append(title) or len(d["groups"]) - 1)

    def set_group(self, issue, group):
        self.call("set_group")

    def create(self, project, title, description, priority, column, group=None):
        return self.call("create", lambda d: dict(new_card(d, title, description, column, priority)))

    def find(self, project, number):
        return self.call("find", lambda d: {**self.card(d, number), "archived": False} if str(number) in d["cards"] else None)

    def find_created(self, project, title, since_ms):
        return self.call("find_created", lambda d: next((c["id"] for c in d["cards"].values() if c["title"] == title), None))

    def issues(self, project, column):
        return self.call("issues", lambda d: ([dict(c) for c in d["cards"].values() if c["column"] == column], False))

    def changed(self, project, since_ms):
        return self.call("changed", lambda d: {c["id"] for c in d["cards"].values()})

    def move(self, issue, column):
        def change(d):
            self.card(d, issue)
            d["cards"][str(issue)]["column"] = column
            return column
        return self.call("move", change)

    def url(self, project, item):
        return f"https://plan.invalid/{project['key']}/{item['seq']}"

    def board(self, project):
        return f"https://plan.invalid/{project['key']}"


config.SERVICES["poor"] = Poor
