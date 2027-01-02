#!/usr/bin/env python3
"""A fake gh in front of a fake GitHub, for the GitHub planner's tests: run as HERDR_TASK_GH, it answers `gh api -i` the
way gh 2.98 and GitHub's REST do. Its GitHub is the JSON file $FAKE_GITHUB (Board writes it). Every call is logged with
what it cost of the hourly limit: a 304 costs nothing. It knows three ways in: a GET, the two GraphQL questions, and a PATCH of
an issue's status, logged as a "write". It does what the try on real repositories saw GitHub do (docs/planner.md): a status
closes or opens its issue, and a pull request that closes an issue moves it. No network, no token."""
import hashlib
import json
import os
import sys
import time
from urllib.parse import parse_qs

API = "https://api.github.com"
START = {"me": "mira", "down": False, "signed_out": False, "remaining": 5000, "limit_until": 0, "slow": 0, "moved": {}, "gone": [], "can": {}, "repos": {}, "log": [],
         "cut": 0, "cut_before": 0, "graphql_down": False}  # cut: that many writes are done and their answer is lost; cut_before: they never arrive
STATUSES = {"Backlog": "backlog", "Todo": "planned", "In progress": "started", "In review": "started", "Done": "completed", "Not planned": "not_planned"}


def clock():
    return time.time() + float(os.environ.get("TEST_LATER") or 0)


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def put_status(i, name):
    """A status as GitHub sets it: Done and Not planned close the issue, any other one opens it."""
    was = i["state"]
    i["status"] = [name, STATUSES[name]]
    if name in ("Done", "Not planned"):
        i.update(state="closed", state_reason="completed" if name == "Done" else "not_planned")
    else:
        i.update(state="open", state_reason="reopened" if was == "closed" else i["state_reason"])


def newest(d):
    return max([i["updated_at"] for r in d["repos"].values() for i in r["issues"].values()] or [iso(0)])


def after(stamp, seconds):
    import calendar
    return iso(calendar.timegm(time.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ")) + seconds)


class Board:
    """What people do on GitHub, for a test."""
    later = 0  # seconds the test's clock is ahead

    def close(self, repo, number, name="Done", by="mira", closer=None):
        """Closed by hand, or (closer: "owner/repo#7") by a pull request."""
        d = self.load()
        i = d["repos"][repo]["issues"][str(number)]
        put_status(i, name)
        i.update(closer=closer, actor=by, updated_at=after(newest(d), 1))
        self.save(d)

    def reopen(self, repo, number):
        self.put(repo, number, "Backlog")

    def put(self, repo, number, name):
        """A card dragged by hand."""
        d = self.load()
        i = d["repos"][repo]["issues"][str(number)]
        put_status(i, name)
        i["updated_at"] = after(newest(d), 1)
        self.save(d)

    def status(self, repo, number):
        i = self.load()["repos"][repo]["issues"][str(number)]
        return (i["status"] or ["none"])[0]

    def pull(self, repo, closes=(), number=None, event="opened", lag=False, branch="", fork=False):
        """A pull request opened, or what happens to one: opened, draft, ready, closed, reopened, merged. GitHub moves the issues
        it closes: In review and In progress only in its own repository, Done anywhere. lag: not yet. branch: its own, in a
        fork with `fork`. Its address."""
        d = self.load()
        pulls = d["repos"][repo].setdefault("pulls", {})
        if number is None:
            number = 100 + len(pulls)
            pulls[str(number)] = {"closes": list(closes), "events": [], "branch": branch, "fork": fork}
        p = pulls[str(number)]
        at = max(time.time() + self.later, p.get("t", 0) + 1)
        p.update(t=at, state={"closed": "CLOSED", "merged": "MERGED"}.get(event, "OPEN"), draft=event == "draft")
        p["events"].append([event, iso(at)])
        for x in p["closes"]:
            at_repo, _, n = x.partition("#")
            i = d["repos"][at_repo]["issues"][n]
            if lag or event != "merged" and (at_repo != repo or i["state"] == "closed"):
                continue
            put_status(i, "Done" if event == "merged" else "In progress" if event in ("draft", "closed") else "In review")
            i["updated_at"] = after(newest(d), 1)
            if event == "merged":
                i.update(closer=f"{repo}#{number}", actor=d["me"])
        self.save(d)
        return f"https://github.com/{repo}/pull/{number}"

    def writes(self, since=0):
        """Every write that reached GitHub: (issue number, status asked for)."""
        return [(int(c["path"].rsplit("/", 1)[1]), c["write"]) for c in self.calls(since) if c.get("write")]

    def __init__(self, path):
        self.path, self.tick = path, time.time() - 86400
        if not os.path.exists(path):
            self.save(json.loads(json.dumps(START)))

    def load(self):
        with open(self.path) as f:
            return json.load(f)

    def save(self, d):
        with open(self.path + ".tmp", "w") as f:
            json.dump(d, f)
        os.replace(self.path + ".tmp", self.path)

    def set(self, **fields):
        self.save({**self.load(), **fields})

    def repo(self, name, **more):
        d = self.load()
        d["repos"][name] = {"id": 9000 + len(d["repos"]), "full_name": name, "private": False, "archived": False, "has_issues": True,
                            "push": True, "statuses": True, "issues": {}, **(d["repos"].get(name) or {}), **more}
        self.save(d)

    def rename(self, old, new):
        d = self.load()
        d["repos"][new] = {**d["repos"].pop(old), "full_name": new}
        d["moved"][old] = new
        self.save(d)

    def issue(self, repo, number=None, **fields):
        """A new issue, or a change of one. status: (name, category), None for none."""
        d, self.tick = self.load(), self.tick + 60
        issues = d["repos"][repo]["issues"]
        while iso(self.tick) <= newest(d):
            self.tick += 60
        number = number or max([int(n) for n in issues] or [0]) + 1
        had = issues.get(str(number)) or {"number": number, "title": "Issue", "body": "", "user": "mira", "state": "open", "state_reason": None,
                                          "status": None, "labels": [], "created_at": iso(self.tick)}
        issues[str(number)] = {**had, **fields, "updated_at": iso(self.tick)}
        self.save(d)
        return number

    def transfer(self, repo, number, to):
        d = self.load()
        i = d["repos"][repo]["issues"].pop(str(number))
        n = max([int(x) for x in d["repos"][to]["issues"]] or [0]) + 1
        d["repos"][to]["issues"][str(n)] = {**i, "number": n}
        d["moved"][f"{repo}#{number}"] = f"{to}#{n}"
        self.save(d)

    def delete(self, repo, number):
        d = self.load()
        del d["repos"][repo]["issues"][str(number)]
        d["gone"].append(f"{repo}#{number}")
        self.save(d)

    def calls(self, since=0):
        return self.load()["log"][since:]


def shown(repo, i):
    out = {"number": i["number"], "title": i["title"], "body": i["body"], "state": i["state"], "state_reason": i["state_reason"],
           "user": i["user"] and {"login": i["user"], "id": 7, "type": "Bot" if i["user"].endswith("[bot]") else "User"},
           "author_association": i.get("word", "NONE"), "labels": [{"name": x} for x in i["labels"]], "created_at": i["created_at"],
           "updated_at": i["updated_at"], "repository_url": f"{API}/repos/{repo['full_name']}",
           "html_url": f"https://github.com/{repo['full_name']}/issues/{i['number']}"}
    if i.get("pull"):
        out["pull_request"] = {"url": "x"}
    if repo["statuses"]:
        out["status"] = i["status"] and {"id": 1, "name": i["status"][0], "category": i["status"][1]}
    return out


def may_triage(repo):
    return bool(repo["push"] or repo.get("triage"))


def graphql(d, fields):
    """The three questions Skepr asks, by what is in them."""
    q = fields["query"]
    assert q.startswith("query("), q  # a mutation would be a write
    repo = next((r for r in d["repos"].values() if r["full_name"].lower() == f"{fields['owner']}/{fields['name']}".lower() and not r.get("hidden")), None)
    if not repo:
        return {"data": {"repository": None}, "errors": [{"type": "NOT_FOUND"}]}
    if "pullRequest(number" in q:
        p = (repo.get("pulls") or {}).get(fields["number"])
        return {"data": {"repository": {"pullRequest": p and {
            "state": p["state"], "isDraft": p["draft"], "createdAt": p["events"][0][1], "mergedAt": p["events"][-1][1] if p["state"] == "MERGED" else None,
            "closingIssuesReferences": {"nodes": [{"number": int(x.split("#")[1]), "repository": {"nameWithOwner": x.split("#")[0]}} for x in p["closes"]]},
            "timelineItems": {"nodes": [{"createdAt": p["events"][-1][1]}] if len(p["events"]) > 1 and p["state"] != "MERGED" else []}}}}}
    def facts(name, number):
        p = (d["repos"].get(name) or {}).get("pulls", {}).get(str(number)) or {}
        return {"number": int(number), "url": f"https://github.com/{name}/pull/{number}", "state": p.get("state"), "headRefName": p.get("branch") or "", "isCrossRepository": bool(p.get("fork")),
                "repository": {"nameWithOwner": name}}
    if "closedByPullRequestsReferences" in q:
        want = f"{repo['full_name']}#{fields['number']}"
        return {"data": {"repository": {"issue": {"closedByPullRequestsReferences": {"nodes": [
            facts(r["full_name"], n) for r in d["repos"].values() for n, p in (r.get("pulls") or {}).items() if want in p["closes"]]}}}}}
    i = repo["issues"].get(fields["number"])
    closer, actor = (i or {}).get("closer"), (i or {}).get("actor") or d["me"]
    node = {"actor": {"__typename": "User", "login": actor}, "closer": None}
    if closer:
        pull = facts(*closer.lstrip("@").split("#"))
        # "@owner/repo#7": the merge's message said "Closes" too, and GitHub names its commit
        node["closer"] = {"__typename": "Commit", "associatedPullRequests": {"nodes": [pull]}} if closer[0] == "@" else {"__typename": "PullRequest", **pull}
    return {"data": {"repository": {"issue": i and {"timelineItems": {"nodes": [node] if i["state"] == "closed" else []}}}}}


def patch(d, path, fields):
    """(status, answer) of a change of one issue."""
    status, body = answer(d, path)
    if status != 200:
        return status, body
    _, owner, name, _, number = path.split("/")
    repo = next(r for r in d["repos"].values() if r["full_name"].lower() == f"{owner}/{name}".lower())
    if repo["archived"] or not may_triage(repo):
        return 403, {"message": "Must have triage rights to Repository."}
    i = repo["issues"][number]
    if "status" in fields and fields["status"] not in STATUSES:
        return 422, {"message": "Validation Failed"}
    name = fields["status"] if "status" in fields else "Backlog" if fields["state"] == "open" else "Not planned" if fields.get("state_reason") == "not_planned" else "Done"
    if i["status"] != [name, STATUSES[name]]:
        put_status(i, name)
        i.update(updated_at=after(newest(d), 1), closer=None, actor=d["me"])
    return 200, shown(repo, i)


def answer(d, path):
    """(status, body) of a GET."""
    path, _, query = path.partition("?")
    q = {k: v[0] for k, v in parse_qs(query).items()}
    if path == "user":
        return 200, {"login": d["me"], "id": 7}
    parts = path.split("/")
    if parts[0] != "repos" or len(parts) < 3:
        return 404, {"message": "Not Found"}
    name, rest = "/".join(parts[1:3]), parts[3:]
    name = d["moved"].get(name, name)  # gh follows the redirect
    repo = next((r for r in d["repos"].values() if r["full_name"].lower() == name.lower()), None)
    if not repo or repo.get("hidden"):
        return 404, {"message": "Not Found"}
    if not rest:
        seen = {"private": repo["private"], "visibility": "private" if repo["private"] else "public"} if not repo.get("mute") else {}
        return 200, {"id": repo["id"], "full_name": repo["full_name"], **seen, "archived": repo["archived"], "has_issues": repo["has_issues"],
                     "permissions": {"admin": False, "maintain": False, "push": repo["push"], "triage": may_triage(repo), "pull": True}}
    if rest[0] == "collaborators":
        if not repo["push"]:
            return 403, {"message": "Must have push access to view collaborator permission."}
        return 200, {"permission": d["can"].get(rest[1], "read" if not repo["private"] else "none")}
    if repo.get("no_issues_for_me"):
        return 403, {"message": "Resource not accessible by personal access token"}
    if not repo["has_issues"]:
        return 410, {"message": "Issues has been disabled in this repository."}
    if len(rest) == 1:
        rows = [i for i in repo["issues"].values() if q.get("state", "open") in ("all", i["state"])]
        rows.sort(key=lambda i: (i[f"{q.get('sort', 'created')}_at"], i["number"]), reverse=q.get("direction", "desc") == "desc")
        size, n = int(q.get("per_page", 30)), int(q.get("page", 1))
        return 200, [shown(repo, i) for i in rows[(n - 1) * size:n * size]]
    at = f"{repo['full_name']}#{rest[1]}"
    if at in d["moved"]:
        to, _, number = d["moved"][at].partition("#")
        repo = d["repos"][to]
        return (404, {"message": "Not Found"}) if repo.get("hidden") else (200, shown(repo, repo["issues"][number]))
    if at in d["gone"]:
        return 410, {"message": "This issue was deleted"}
    i = repo["issues"].get(rest[1])
    return (200, shown(repo, i)) if i else (404, {"message": "Not Found"})


def main(argv):
    path = os.environ["FAKE_GITHUB"]
    board = Board(path)
    d = board.load()
    args, headers, method, fields, where = argv[1:], {}, "", {}, None
    while args:
        a = args.pop(0)
        if a == "-H":
            k, _, v = args.pop(0).partition(": ")
            headers[k.lower()] = v
        elif a in ("--method", "-X"):
            method = args.pop(0)
        elif a == "--hostname":
            args.pop(0)
        elif a in ("-f", "-F", "--field", "--raw-field", "--input"):
            k, _, v = args.pop(0).partition("=")
            fields[k] = v
        elif a != "-i":
            where = a
    method = method or ("POST" if fields else "GET")
    row = {"argv": argv, "path": where, "method": method, "status": None, "cost": 0, "at": clock()}
    d["log"].append(row)

    def out(status, body=None, more=()):
        row["status"] = status
        row["cost"] = 0 if status == 304 else 1
        d["remaining"] = max(0, d["remaining"] - row["cost"])
        board.save(d)
        lines = [f"HTTP/2.0 {status} Status", "Content-Type: application/json; charset=utf-8", f"X-Ratelimit-Remaining: {d['remaining']}",
                 f"X-Ratelimit-Reset: {int(d['limit_until'] or clock() + 3600)}", *more]
        sys.stdout.write("\r\n".join(lines) + "\r\n\r\n" + ("" if body is None else json.dumps(body)))
        if status > 299:
            sys.stderr.write(f"gh: HTTP {status}\n")
        return 1 if status > 299 else 0

    if argv[:1] != ["api"]:
        row["method"] = "NOT-API"
        board.save(d)
        return 1
    if d["signed_out"]:
        board.save(d)
        sys.stderr.write("To get started with GitHub CLI, please run:  gh auth login\n")
        return 4
    if d["down"]:
        board.save(d)
        sys.stderr.write("error connecting to api.github.com\n")
        return 1
    if d["slow"]:
        return out(429, {"message": "You have exceeded a secondary rate limit."}, [f"Retry-After: {d['slow']}"])
    if d["limit_until"] and clock() >= d["limit_until"]:
        d.update(limit_until=0, remaining=5000)
    if d["remaining"] <= 0:
        return out(403, {"message": "API rate limit exceeded"})
    if (method, where) == ("POST", "graphql"):
        return out(502) if d["graphql_down"] else out(200, graphql(d, fields))
    if method == "PATCH":
        if d["cut_before"]:
            d["cut_before"] -= 1
            board.save(d)
            sys.stderr.write("error connecting to api.github.com\n")
            return 1
        row["write"] = fields.get("status") or fields["state"]
        status, body = patch(d, where, fields)
        if d["cut"]:
            d["cut"] -= 1
            board.save(d)
            sys.stderr.write("unexpected EOF\n")
            return 1
        return out(status, body)
    if method != "GET":
        return out(403, {"message": "a write"})
    status, body = answer(d, where)
    if status != 200:
        return out(status, body)
    etag = 'W/"' + hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:32] + '"'
    if headers.get("if-none-match") == etag:
        return out(304, None, [f"Etag: {etag}"])
    return out(200, body, [f"Etag: {etag}"])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
