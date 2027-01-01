"""A fake itsaplan server for the planner link's tests: the routes herdr_task/planner/itsaplan.py calls, with the
request and response fields of croffasia/itsaplan v1.15.0 (apps/api/src/modules: issues/model.ts, columns/model.ts,
projects/model.ts, sync/model.ts, agents/runner/model.ts, transcribed by hand: see CONTRACT). A request with a field
the real route doesn't take, or without one it requires, fails the test. Behind HTTP basic auth, as the person's
server: /api/* with x-api-key."""
import base64
import datetime
import json
import re
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

API_KEY, BASIC = "itp_test_key", "person:hunter2"
AGENT = ("agent-1", "Skepr")  # the key's own user
SAM = ("u-sam", "Sam Doe")

# (method, route) -> (query or body fields it takes, the ones it requires)
CONTRACT = {
    ("GET", "projects/{key}"): ((), ()),
    ("GET", "projects/{key}/issues"): (("createdFrom", "includeArchived", "limit", "updatedFrom", "delegateUserId", "priority",
                                       "columnId"), ()),
    ("GET", "projects/{key}/issues/{n}"): ((), ()),
    ("POST", "projects/{key}/issues"): (("typeId", "initiativeId", "cycleId", "assigneeUserId", "delegateUserId", "columnId", "parentId",
                                        "title", "description", "priority", "estimatePoints", "estimateMinutes", "startDate", "dueDate",
                                        "labelIds"), ("columnId", "title")),
    ("GET", "issues/{id}"): ((), ()),
    ("GET", "issues/{id}/feed"): (("limit", "cursor", "filter", "order"), ()),
    ("GET", "projects/{key}/initiatives"): (("status", "search", "sort", "dir", "page", "pageSize"), ()),
    ("POST", "projects/{key}/initiatives"): (("title", "description", "status", "ownerUserId", "priority", "startDate", "targetDate",
                                             "labelIds"), ("title",)),
    ("PATCH", "issues/{id}"): (("columnId", "position", "title", "description", "priority", "initiativeId"), ()),
    ("POST", "issues/{id}/comments"): (("body", "replyToId"), ("body",)),
    ("GET", "sync/rev"): (("scopes",), ("scopes",)),
    ("POST", "agent-runs/claim"): ((), ()),
    ("POST", "agent-runs/{id}/result"): (("attempt", "status", "output", "error", "usage", "sessionId"), ("status",)),
}
# a list answer is a light "search hit" (IssueSearchHitResponse, seen on a live server): no projectId, no description,
# no links, no initiative; priority may be null
HIT_FIELDS = ("id", "sequenceNumber", "identifier", "title", "columnId", "priority", "labelIds", "delegateUserId", "updatedAt")
COLUMNS = [(1, "Backlog", "backlog"), (2, "Todo", "unstarted"), (3, "In Progress", "started"), (4, "In review", "started"),
           (5, "Done", "completed"), (6, "Canceled", "canceled")]


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


class Fake:
    def __init__(self):
        self.projects = {"MKT": {"id": 7, "key": "MKT", "teamRef": "acme"}, "OPS": {"id": 8, "key": "OPS", "teamRef": "acme"}}
        self.issues, self.comments, self.runs, self.results, self.calls, self.broken = {}, [], [], [], [], []
        self.page = 500  # the server's ceiling of one list answer
        self.listed = None  # what a list answers instead, when set
        self.revs = {}
        self.initiatives = {}  # project key -> InitiativeResponse fields the adapter reads
        self.next_initiative = 0
        self.no_initiatives = False  # the feature is off, or the agent's role may not read them
        self.feeds = {}        # issue id -> its change log, newest first
        self.labels = []       # the project's labels, as GET projects/{key} lists them
        self.no_feed = False   # the history can't be read
        self.down = False      # every request fails with a 503
        self.gone = set()      # project keys this key may not read now (or removed): all of theirs answers 404
        self.lose = []         # (method, route): done, but answered with a 500, once each
        self.refuse = []       # (method, route): answered with a 409, each time
        self.redirect = None
        self.next = 100
        self.next_line = 0
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                server.handle(self, "GET")

            def do_POST(self):
                server.handle(self, "POST")

            def do_PATCH(self):
                server.handle(self, "PATCH")

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.http.server_address[1]}"
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def close(self):
        self.http.shutdown()
        self.http.server_close()

    # ---- what a person or a colleague does on the server --------------------------------------
    def bump(self, scope, project):
        self.revs[f"{scope}:{project}"] = self.revs.get(f"{scope}:{project}", 0) + 1

    def issue(self, key="MKT", title="Fix the cart", description="Totals are wrong.", priority="high", column=2):
        p = self.projects[key]
        self.next += 1
        i = {"id": self.next, "projectId": p["id"], "sequenceNumber": self.next - 100, "identifier": f"{key}-{self.next - 100}",
             "title": title, "description": description, "priority": priority, "columnId": column, "labelIds": [],
             "delegateUserId": None, "createdByUserId": SAM[0], "updatedAt": stamp()}
        self.issues[i["id"]] = i
        self.bump("board", p["id"])
        return i

    def delegate(self, issue, trigger="delegation"):
        issue["delegateUserId"] = AGENT[0]
        self.runs.append({"id": len(self.runs) + len(self.results) + 1, "trigger": trigger, "prompt": "...", "systemPrompt": "...",
                          "attempts": 1, "traceEvents": True, "issueId": issue["id"], "issueIdentifier": issue["identifier"], "sessionId": None})
        self.bump("agentRuns", issue["projectId"])

    def initiative(self, key, title, target, completed, total, canceled=0, status="active", priority=None):
        self.next_initiative += 1
        made = {"id": self.next_initiative, "title": title, "status": status, "targetDate": target, "priority": priority,
                "progress": {"completed": completed, "canceled": canceled, "total": total}}
        self.initiatives.setdefault(key, []).append(made)
        self.bump("board", self.projects[key]["id"])
        return made

    def set_initiative(self, issue, initiative):
        """As PATCH issues/{id} with initiativeId: the issue answers with both (IssueResponse, v1.15.0)."""
        issue["initiativeId"] = initiative and initiative["id"]
        issue["initiative"] = initiative and {k: initiative[k] for k in ("id", "title", "status")}
        self.bump("board", issue["projectId"])

    def initiative_of(self, ident):
        return next((i for rows in self.initiatives.values() for i in rows if i["id"] == ident), None)

    def handed_by(self, issue, user, name):
        self.feeds.setdefault(issue["id"], []).insert(0, {"kind": "activity", "action": "delegate", "actorUserId": user, "actorName": name})

    def blocks(self, blocker, issue):
        """The issue's own links, as GET issues/{id} answers them (links.ts: "inward" reads from the blocked end)."""
        issue.setdefault("links", []).append({"id": len(issue.get("links", [])) + 1, "kind": "blocks", "direction": "inward",
                                              "issue": {"identifier": blocker["identifier"], "columnId": blocker["columnId"], "archived": False}})
        self.bump("board", issue["projectId"])

    def edit(self, issue, **fields):
        if "columnId" in fields and fields["columnId"] != issue["columnId"]:
            self.drag(issue, fields.pop("columnId"))
        issue.update(fields, updatedAt=stamp())
        self.bump("board", issue["projectId"])

    def drag(self, issue, column, by=SAM, source=None):
        """A card moved on the board; by: (user id or None, name)."""
        cols = {i: {"value": n, "id": i, "stateType": t} for i, n, t in COLUMNS}
        self.feeds.setdefault(issue["id"], []).insert(0, {
            "id": self.line(), "kind": "activity", "action": "status", "actorUserId": by[0], "actorName": by[1], "actorSource": source,
            "body": None, "payload": {"from": cols[issue["columnId"]], "to": cols[column]}, "createdAt": stamp()})
        issue.update(columnId=column, updatedAt=stamp())
        self.bump("board", issue["projectId"])

    def says(self, issue, text, by=SAM):
        self.feeds.setdefault(issue["id"], []).insert(0, {
            "id": self.line(), "kind": "comment", "action": None, "actorUserId": by[0], "actorName": by[1], "actorSource": None,
            "body": text, "payload": {}, "createdAt": stamp()})
        self.bump("board", issue["projectId"])

    def line(self):
        self.next_line += 1
        return self.next_line

    def label(self, issue, name):
        have = next((x for x in self.labels if x["name"] == name), None)
        if not have:
            have = {"id": 500 + len(self.labels), "name": name, "color": "#000"}
            self.labels.append(have)
        issue["labelIds"] = [have["id"]]
        self.edit(issue)

    def column(self, issue):
        return next(name for i, name, _ in COLUMNS if i == issue["columnId"])

    def said(self, issue):
        return [b for i, b in self.comments if i == issue["id"]]

    # ---- the routes ----------------------------------------------------------------------------
    def handle(self, h, method):
        url = urllib.parse.urlsplit(h.path)
        length = int(h.headers.get("Content-Length") or 0)
        body = json.loads(h.rfile.read(length)) if length else None
        self.calls.append((method, url.path, dict(h.headers)))

        def send(code, data=None):
            raw = b"" if data is None else json.dumps(data).encode()
            h.send_response(code)
            h.send_header("Content-Length", str(len(raw)))
            h.end_headers()
            h.wfile.write(raw)

        if self.redirect:
            h.send_response(302)
            h.send_header("Location", self.redirect)
            h.send_header("Content-Length", "0")
            return h.end_headers()
        if self.down:
            return send(503, {"error": "down"})
        if h.headers.get("Authorization") != "Basic " + base64.b64encode(BASIC.encode()).decode():
            return send(401)
        if h.headers.get("x-api-key") != API_KEY:
            return send(401, {"error": "Authentication required"})
        if not url.path.startswith("/api/"):
            return send(404)
        parts = url.path[5:].split("/")
        route = re.sub(r"^(projects)/[^/]+", r"\1/{key}", re.sub(r"^(issues|agent-runs)/\d+", r"\1/{id}", url.path[5:]))
        route = re.sub(r"(/issues)/\d+$", r"\1/{n}", route) if route.startswith("projects/") else route
        query = dict(urllib.parse.parse_qsl(url.query))
        given = body if body is not None else query
        takes = CONTRACT.get((method, route))
        if not takes or set(given or {}) - set(takes[0]) or set(takes[1]) - set(given or {}):
            self.broken.append((method, route, given))
            return send(400, {"error": "not in the v1.15.0 contract"})
        if (method, route) in self.refuse:
            return send(409, {"error": "checklist_open"})
        code, data = self.route(method, route, parts, query, body)
        if (method, route) in self.lose:
            self.lose.remove((method, route))
            return send(500)
        send(code, data)

    def unseen(self, route, parts):
        if route.startswith("projects/"):
            return parts[1] in self.gone
        if route.startswith("issues/{id}"):
            i = self.issues.get(int(parts[1]))
            return bool(i) and any(self.projects[k]["id"] == i["projectId"] for k in self.gone)
        return False

    def route(self, method, route, parts, query, body):
        if self.unseen(route, parts):
            return 404, {"error": "Not found"}
        if route == "projects/{key}":
            p = self.projects.get(parts[1])
            if not p:
                return 404, {"error": "not found"}
            cols = [{"id": i, "projectId": p["id"], "name": n, "stateType": t, "position": i, "color": "#000", "wipLimit": None,
                     "wipMode": "soft", "autoAssignUserId": None} for i, n, t in COLUMNS]
            return 200, {"project": dict(p, name=f"Project {p['key']}"), "columns": cols, "labels": self.labels}
        if route == "projects/{key}/initiatives":
            if self.no_initiatives:
                return 403, {"error": "Missing permission"}
            if method == "POST":
                return 201, self.initiative(parts[1], body["title"], None, 0, 0, status=body.get("status") or "proposed",
                                            priority=body.get("priority"))
            want = query.get("status", "").split(",")
            items = [i for i in self.initiatives.get(parts[1], []) if not query.get("status") or i["status"] in want]
            return 200, {"items": items, "total": len(items), "page": 1, "pageSize": int(query.get("pageSize", 25))}
        if route == "projects/{key}/issues" and method == "GET":
            pid = self.projects[parts[1]]["id"]
            since = query.get("updatedFrom", "")
            hits = [i for i in self.issues.values()
                    if i["projectId"] == pid and i["updatedAt"] >= since
                    and (query.get("includeArchived") == "true" or not i.get("archivedAt"))
                    and ("columnId" not in query or i["columnId"] == int(query["columnId"]))]
            if self.listed is not None:
                return 200, self.listed
            hits.sort(key=lambda i: i["updatedAt"], reverse=True)
            return 200, [dict({k: i[k] for k in HIT_FIELDS}, archived=bool(i.get("archivedAt")))
                         for i in hits[:min(int(query.get("limit", 50)), self.page)]]
        if route == "projects/{key}/issues/{n}":
            pid, number = self.projects[parts[1]]["id"], int(parts[3])
            i = next((i for i in self.issues.values()
                      if (i["projectId"], i["sequenceNumber"]) == (pid, number) or (pid, number) in i.get("aliases", ())), None)
            return (200, i) if i else (404, {"error": "Issue not found"})
        if route == "projects/{key}/issues":
            i = self.issue(parts[1], body["title"], body.get("description", ""), body.get("priority"), body["columnId"])
            i["createdByUserId"] = AGENT[0]
            if body.get("initiativeId"):
                self.set_initiative(i, self.initiative_of(body["initiativeId"]))
            return 201, i
        if route.startswith("issues/{id}"):
            i = self.issues.get(int(parts[1]))
            if not i:
                return 404, {"error": "Issue not found"}
            if route.endswith("feed"):
                if self.no_feed:
                    return 403, {"error": "Missing permission"}
                return 200, {"items": self.feeds.get(i["id"], []), "nextCursor": None}
            if route.endswith("comments"):
                self.comments.append((i["id"], body["body"]))
                self.says(i, body["body"], by=AGENT)
                return 201, {"id": len(self.comments)}
            if method == "PATCH":
                if "initiativeId" in body:
                    if self.no_initiatives:
                        return 403, {"error": "Missing permission"}
                    self.set_initiative(i, self.initiative_of(body["initiativeId"]))
                    body = {k: v for k, v in body.items() if k != "initiativeId"}
                if "columnId" in body and body["columnId"] != i["columnId"]:
                    self.drag(i, body.pop("columnId"), by=AGENT)
                self.edit(i, **body)
                return 200, dict(i, movedByAutomation=[])
            return 200, i
        if route == "sync/rev":
            return 200, {"revs": {s: str(self.revs.get(s, 0)) for s in query["scopes"].split(",")}}
        if route == "agent-runs/claim":
            return 200, {"run": self.runs.pop(0) if self.runs else None}
        self.results.append((int(parts[1]), body))
        return 204, None
