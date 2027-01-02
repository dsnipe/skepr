"""The itsaplan adapter (croffasia/itsaplan, checked against v1.15.0): a small client of its own, since the
server sits behind HTTP basic auth (the stock runner cannot send it). Every request carries the proxy's basic auth
and the agent member's `x-api-key`; /api/* reaches the API with the prefix stripped."""

import base64
import datetime
import functools
import json
import socket

from . import ABILITIES, Planner, PlannerError

PRIORITIES = ("urgent", "high", "medium", "low")
TIMEOUT = 10
LIMIT = 500  # the most one list answer holds


# urllib is imported where used: with ssl and http behind it, too dear for every herdr-task start (SF-134).
def opener():
    import urllib.request

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        """A redirect is refused: following it would send both secrets to wherever it points."""

        def redirect_request(self, *_):
            return None

    return urllib.request.build_opener(NoRedirect)


def check_url(url):
    """The server's root URL, https unless it is this machine (a test server)."""
    import urllib.parse
    u = urllib.parse.urlsplit(str(url or "").strip().rstrip("/"))
    local = u.hostname in ("127.0.0.1", "localhost", "::1")
    if not u.hostname or u.username or u.password or u.query or u.fragment or u.scheme not in (("https", "http") if local else ("https",)):
        raise PlannerError("The planner's URL must be https://host[/path], with no user or password in it.", "refused")
    return urllib.parse.urlunsplit((u.scheme, u.netloc, u.path, "", ""))


def shaped(fn):
    """An answer that isn't as it is read here (a field gone, a list now paged) is a PlannerError in words."""
    @functools.wraps(fn)
    def run(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except (KeyError, TypeError, AttributeError, ValueError, IndexError) as e:
            what = f"no {e} in it" if isinstance(e, KeyError) else type(e).__name__
            raise PlannerError(f"The planner's answer isn't as Skepr reads it ({fn.__name__}: {what}).", "offline")
    return run


class Itsaplan(Planner):
    name = "itsaplan"
    can = ABILITIES - {"one_list"}  # its lists are light: a linked issue is read on its own
    needs_url = True
    visibility = "private"  # a board opens only to its team's members
    writers = "members"
    secrets = (("api-key", True), ("basic-auth", False))
    secrets_note = "basic-auth is user:password. "

    def __init__(self, url, api_key, basic="", timeout=TIMEOUT):
        self.root = check_url(url)
        self.headers = {"x-api-key": api_key, "User-Agent": "skepr-planner", "Accept": "application/json"}
        if basic:
            self.headers["Authorization"] = "Basic " + base64.b64encode(basic.encode()).decode()
        self.timeout = timeout
        self.opener = opener()

    def call(self, method, path, query=None, body=None):
        import urllib.error
        import urllib.parse
        import urllib.request
        url = f"{self.root}/api{path}" + (f"?{urllib.parse.urlencode(query)}" if query else "")
        data = None if body is None else json.dumps(body).encode()
        headers = dict(self.headers, **({"Content-Type": "application/json"} if data else {}))
        try:
            with self.opener.open(urllib.request.Request(url, data=data, headers=headers, method=method), timeout=self.timeout) as r:
                raw = r.read()
        except urllib.error.HTTPError as e:
            kind = "auth" if e.code in (401, 403) else "missing" if e.code == 404 else \
                "offline" if e.code >= 500 or e.code == 429 or 300 <= e.code < 400 else "refused"
            raise PlannerError(f"{method} {path}: HTTP {e.code}{said(e)}", kind)
        except (urllib.error.URLError, socket.timeout, OSError, ValueError) as e:
            raise PlannerError(f"{method} {path}: no answer ({getattr(e, 'reason', e)})", "offline")
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            raise PlannerError(f"{method} {path}: not an itsaplan answer (a sign-in page?)", "offline")

    @shaped
    def project(self, key):
        import urllib.parse
        d = self.call("GET", f"/projects/{urllib.parse.quote(str(key), safe='.')}")
        p = d["project"]
        return {"id": p["id"], "key": p["key"], "name": p.get("name") or p["key"], "team": p["teamRef"],
                "columns": [{"id": c["id"], "name": c["name"], "type": c["stateType"], "position": c["position"]} for c in d["columns"]],
                "labels": [{"id": x["id"], "name": x["name"]} for x in d.get("labels") or []]}

    @shaped
    def marks(self, project_ids):
        out = {}
        for i in range(0, len(project_ids), 10):  # at most 20 scopes a request
            batch = project_ids[i:i + 10]
            scopes = ",".join(f"board:{p},agentRuns:{p}" for p in batch)
            revs = self.call("GET", "/sync/rev", {"scopes": scopes})["revs"]
            out.update({p: (revs.get(f"board:{p}", "0"), revs.get(f"agentRuns:{p}", "0")) for p in batch})
        return out

    @shaped
    def claim(self):
        run = self.call("POST", "/agent-runs/claim")["run"]
        return run and {"run": run["id"], "trigger": run["trigger"], "issue": run.get("issueId"), "key": run.get("issueIdentifier")}

    def acknowledge(self, run, ok, words):
        self.call("POST", f"/agent-runs/{int(run)}/result", body={"status": "success" if ok else "failed", "output" if ok else "error": words})

    @shaped
    def fetch(self, issue):
        return item(self.call("GET", f"/issues/{int(issue)}"))

    @shaped
    def create(self, project, title, description, priority, column, group=None):
        import urllib.parse
        body = {"title": title, "description": description[:50000], "columnId": column}
        if group:
            body["initiativeId"] = group
        if priority in PRIORITIES:
            body["priority"] = priority
        return item(self.call("POST", f"/projects/{urllib.parse.quote(str(project), safe='.')}/issues", body=body))

    def hits(self, project, **query):
        """A list of a project's issues: light "search hits" (no project, description, links or initiative), at most
        500 of them, the most recently changed first, with no way to ask for the rest."""
        import urllib.parse
        answer = self.call("GET", f"/projects/{urllib.parse.quote(str(project), safe='.')}/issues", {**query, "limit": LIMIT})
        if not isinstance(answer, list):
            raise TypeError("not a list")
        return answer

    @shaped
    def find(self, project, number):
        import urllib.parse
        try:
            d = self.call("GET", f"/projects/{urllib.parse.quote(str(project), safe='.')}/issues/{int(number)}")
        except PlannerError as e:
            if e.kind == "missing":
                return None
            raise
        return {**item(d), "archived": bool(d.get("archivedAt"))}

    @shaped
    def find_created(self, project, title, since_ms):
        hits = self.hits(project, createdFrom=iso(since_ms), includeArchived="true")
        return next((h["id"] for h in hits if h["title"] == title), None)

    @shaped
    def history(self, issue):
        d = self.call("GET", f"/issues/{int(issue)}/feed", {"limit": 100})
        return [e for e in map(entry, d.get("items") or []) if e]

    @shaped
    def issues(self, project, column):
        hits = self.hits(project, columnId=column)
        return [{"id": h["id"], "key": h["identifier"], "seq": h["sequenceNumber"], "title": h["title"], "column": h["columnId"]}
                for h in hits], len(hits) >= LIMIT

    @shaped
    def changed(self, project, since_ms):
        return {h["id"] for h in self.hits(project, updatedFrom=iso(since_ms))}

    @shaped
    def move(self, issue, column):
        return self.call("PATCH", f"/issues/{int(issue)}", body={"columnId": column})["columnId"]

    def comment(self, issue, text):
        self.call("POST", f"/issues/{int(issue)}/comments", body={"body": text[:50000]})

    def url(self, project, item):
        import urllib.parse
        q = urllib.parse.quote
        return f"{self.root}/{q(project['team'], safe='')}/issue/{q(project['key'], safe='')}-{item['seq']}"

    def board(self, project):
        import urllib.parse
        q = urllib.parse.quote
        return f"{self.root}/{q(project['team'], safe='')}/{q(project['key'], safe='')}"

    @shaped
    def groups(self, key):
        """The project's initiatives that aren't canceled. [] where initiatives are off for the project or the
        agent member's role may not read them."""
        import urllib.parse
        try:
            d = self.call("GET", f"/projects/{urllib.parse.quote(str(key), safe='.')}/initiatives",
                          {"status": "proposed,planned,active,completed", "pageSize": 100})
        except PlannerError as e:
            if e.kind == "offline":
                raise
            return []
        out = []
        for i in d.get("items") or []:
            p = i.get("progress") or {}
            out.append({"id": i["id"], "title": i["title"], "status": i.get("status") or "active",
                        "priority": i["priority"] if i.get("priority") in PRIORITIES else "none",
                        "target": day(i.get("targetDate")), "done": p.get("completed", 0),
                        "total": max(0, p.get("total", 0) - p.get("canceled", 0))})
        return out

    @shaped
    def create_group(self, project, title):
        import urllib.parse
        try:
            return self.call("POST", f"/projects/{urllib.parse.quote(str(project), safe='.')}/initiatives",
                             body={"title": title, "status": "active"})["id"]
        except PlannerError as e:
            # initiatives off, or the role may not make them: this one write, never the whole outbox's sign-in
            raise PlannerError(str(e), "refused") if e.kind == "auth" else e

    def set_group(self, issue, group):
        try:
            self.call("PATCH", f"/issues/{int(issue)}", body={"initiativeId": group})
        except PlannerError as e:
            raise PlannerError(str(e), "refused") if e.kind == "auth" else e

    def group_url(self, project, group):
        return f"{self.board(project)}/initiatives/{int(group)}"

    @shaped
    def delegator(self, issue):
        """Read off the issue's change log: its newest "delegate" entry."""
        try:
            d = self.call("GET", f"/issues/{int(issue)}/feed", {"filter": "history", "limit": 100})
        except PlannerError as e:
            if e.kind == "offline":
                raise
            return None, None
        hit = next((x for x in d.get("items") or [] if x.get("action") == "delegate"), {})
        return hit.get("actorUserId"), hit.get("actorName")


def said(e):
    """The error's own words, short (the server answers {"error": ...})."""
    try:
        d = json.loads(e.read() or b"{}")
        words = d.get("error") or d.get("message") or ""
    except (ValueError, OSError, AttributeError):
        return ""
    return f" ({' '.join(str(words).split())[:120]})" if words else ""


def iso(ms):
    """A minute before `ms`, as the server's filters take it: clocks differ."""
    return datetime.datetime.fromtimestamp(max(0, ms - 60000) / 1000, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def stamp(v):
    try:
        return int(datetime.datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return 0


def entry(x):
    """One line of an issue's feed: a column move or a comment, else None. An automation's line is one with no user
    or a source that says so (none was seen on a live server: docs/planner.md)."""
    who = {"user": x.get("actorUserId"), "name": x.get("actorName") or "", "at": stamp(x.get("createdAt")),
           "automation": "automation" in str(x.get("actorSource") or "").lower()}
    if x.get("kind") == "comment":
        return {**who, "type": "comment", "body": x.get("body") or ""}
    if x.get("action") != "status":
        return None
    to = (x.get("payload") or {}).get("to") or {}
    return {**who, "type": "move", "to": to.get("id")}


def day(v):
    return str(v)[:10] if v else None


def item(d):
    # "blocks" read from the other end ("inward") is an issue this one waits for
    blocked = [{"key": l["issue"]["identifier"], "column": l["issue"]["columnId"], "archived": bool(l["issue"].get("archived"))}
               for l in d.get("links") or [] if l.get("kind") == "blocks" and l.get("direction") == "inward"]
    return {"id": d["id"], "key": d["identifier"], "seq": d["sequenceNumber"], "project": d["projectId"],
            "title": d["title"], "description": d.get("description") or "",
            "priority": d["priority"] if d.get("priority") in PRIORITIES else "none", "column": d["columnId"],
            "due": day(d.get("dueDate")), "blocked": blocked, "group": (d.get("initiative") or {}).get("title") or None,
            "labels": list(d.get("labelIds") or []), "delegate": d.get("delegateUserId"), "creator": d.get("createdByUserId")}
