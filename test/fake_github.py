#!/usr/bin/env python3
"""A fake gh in front of a fake GitHub, for the GitHub planner's tests: run as HERDR_TASK_GH, it answers `gh api -i` the
way gh 2.98 and GitHub's REST do. Its GitHub is the JSON file $FAKE_GITHUB (Board writes it). Every call is logged with
what it cost of the hourly limit: a 304 costs nothing. Anything but a GET is answered and logged as a write, which no
test allows. No network, no token."""
import hashlib
import json
import os
import sys
import time
from urllib.parse import parse_qs

API = "https://api.github.com"
START = {"me": "mira", "down": False, "signed_out": False, "remaining": 5000, "limit_until": 0, "slow": 0, "moved": {}, "gone": [], "can": {}, "repos": {}, "log": []}


def clock():
    return time.time() + float(os.environ.get("TEST_LATER") or 0)


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


class Board:
    """What people do on GitHub, for a test."""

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
        return 200, {"id": repo["id"], "full_name": repo["full_name"], "private": repo["private"], "visibility": "private" if repo["private"] else "public",
                     "archived": repo["archived"], "has_issues": repo["has_issues"], "permissions": {"push": repo["push"], "pull": True}}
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
    args, headers, method, fields, where = argv[1:], {}, "", False, None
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
            fields = True
            args.pop(0)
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
    if method != "GET":
        return out(403, {"message": "a write"})
    if d["slow"]:
        return out(429, {"message": "You have exceeded a secondary rate limit."}, [f"Retry-After: {d['slow']}"])
    if d["limit_until"] and clock() >= d["limit_until"]:
        d.update(limit_until=0, remaining=5000)
    if d["remaining"] <= 0:
        return out(403, {"message": "API rate limit exceeded"})
    status, body = answer(d, where)
    if status != 200:
        return out(status, body)
    etag = 'W/"' + hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:32] + '"'
    if headers.get("if-none-match") == etag:
        return out(304, None, [f"Etag: {etag}"])
    return out(200, body, [f"Etag: {etag}"])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
