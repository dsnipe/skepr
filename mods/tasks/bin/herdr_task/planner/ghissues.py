"""GitHub Issues as a planner, not finished: only `planner project add github <owner/repo>` turns it on.

One repository is one project, and an issue's built-in status (a public preview at GitHub) is its column. Everything is
asked through gh, with the login gh has. The one thing this module can change on GitHub is the status of an issue
(move()): it makes no issue, writes no comment and edits no words. Who closed an issue, and what a pull request does to
it, only GraphQL tells: those two questions are POSTs that change nothing (QUERIES).

What costs GitHub's hourly limit is asked for once: the list of issues, newest change first, tells what changed since
the last look, and every repeated question carries the ETag of its last answer, so that "nothing changed" (304) is free.
What is remembered for that (resume) is kept in the pass's state: ETags, who may push, when the limit is over."""

import datetime
import json
import re
import time

from . import Planner, PlannerError
from ..base import now
from ..ghwriters import KNOWN_MS, LOGIN, PUSHES
from ..github import gh

HOST = "https://github.com/"
REPO = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}")
KEY = re.compile(r"(?:([^#\s]+)#|#)?([1-9][0-9]{0,9})")
# id, name, the type it has here. By GitHub's category of a status, never by the name a repository gave it.
COLUMNS = (("backlog", "Backlog", "backlog"), ("todo", "Todo", "unstarted"), ("progress", "In progress", "started"),
           ("review", "In review", "started"), ("done", "Done", "completed"), ("notplanned", "Not planned", "canceled"),
           ("duplicate", "Duplicate", "canceled"))
OPEN = {"backlog": "backlog", "planned": "todo", "started": "progress"}
CLOSED = {"completed": "done", "not_planned": "notplanned", "duplicate": "duplicate"}
POLL_MS = 60000       # the list is asked for at most this often, unless the person asks now
SWEEP_MS = 3600000    # an issue that left the list (moved away, deleted) is noticed by asking for it itself
SWEEP_NOW = 60000     # the same, when the person asks now
ME_MS = 3600000       # whose login gh has
SLOW_MS = 60000       # the wait when GitHub asks to slow down and doesn't say for how long
PAGE, PAGES = 100, 10
SHOWN = 5             # pages of open issues the picker reads
LOST_MS = 300000      # a repository that can't be read is asked about again this often: that answer isn't free
REFUSED_MS = 300000   # a write GitHub refused for want of a right isn't tried again for this long
PAUSE = 1.0           # seconds between two writes, as GitHub asks for
RIGHT = "Changing a status there takes the Triage role or higher"
PULL = re.compile(r"https://github\.com/([^/\s]+)/([^/\s]+)/pull/([0-9]+)/?")
QUERIES = {
    "closed": "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){"
              "timelineItems(last:1,itemTypes:[CLOSED_EVENT]){nodes{... on ClosedEvent{actor{__typename login} "
              "closer{__typename ... on PullRequest{number headRefName isCrossRepository repository{nameWithOwner}} "
              "... on Commit{associatedPullRequests(first:5){nodes{number headRefName isCrossRepository repository{nameWithOwner}}}}}}}}}}}",
    "pulls": "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){"
             "closedByPullRequestsReferences(first:20,includeClosedPrs:true){nodes{number url state headRefName isCrossRepository repository{nameWithOwner}}}}}}",
    "pull": "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){"
            "state isDraft createdAt mergedAt closingIssuesReferences(first:50){nodes{number repository{nameWithOwner}}} "
            "timelineItems(last:1,itemTypes:[CLOSED_EVENT,REOPENED_EVENT,CONVERT_TO_DRAFT_EVENT,READY_FOR_REVIEW_EVENT]){nodes{"
            "... on ClosedEvent{createdAt} ... on ReopenedEvent{createdAt} ... on ConvertToDraftEvent{createdAt} "
            "... on ReadyForReviewEvent{createdAt}}}}}}",
}
LOOKS = 25            # people asked about in one run: the rest stay unknown until the next
CARD_KEPT = 30 * 86400000


def ms_of(iso):
    try:
        return int(datetime.datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)
    except (TypeError, ValueError):
        return None


def ours(pull, branch, repo):
    """Whether a pull request is from the task's own branch, (the repository of its code, the name): in that repository (not
    known: the issue's own), and never from a fork, whose branch anybody can name."""
    at = (pull.get("repository") or {}).get("nameWithOwner") or ""
    return bool(branch) and pull.get("headRefName") == branch[1] and pull.get("isCrossRepository") is False and at.lower() == (branch[0] or repo["name"]).lower()


def column_of(d):
    """An issue's column. Open or closed is what GitHub is sure of, so a status that says otherwise doesn't count. None: an
    open issue in a status of a kind unknown here, which is never read as a move."""
    status = d.get("status") or {}
    kind = str(status.get("category") or "").lower()
    if d.get("state") == "closed":
        return CLOSED.get(kind) or CLOSED.get(d.get("state_reason") or "completed", "done")
    if not status or kind in CLOSED:
        return "backlog"
    if kind == "started" and "review" in str(status.get("name") or "").lower():
        return "review"
    return OPEN.get(kind)


def minutes(ms):
    n = max(1, -(-int(ms) // 60000))
    return f"{n} min"


class GitHub(Planner):
    name = "github"
    can = frozenset({"one_list"})  # its history doesn't say who changed a status, so every step is asked
    makes = False
    code_host = True
    label = "GitHub"
    unfinished = True
    picked_only = True
    key_example = "#12"
    # visibility and writers stay "unknown": each repository and each issue says

    def __init__(self):
        self.kept, self.force, self.looks, self.unasked = {}, False, LOOKS, False
        # by repository id: the list's first page, asked this run; what changed in it; whether it was read far enough back
        self.first, self.rows, self.covered, self.swept = {}, {}, {}, {}
        self.wrote, self.open = 0, {}  # when the last write went; by issue, whether it was open when last asked for

    def resume(self, kept, force=False):
        self.kept, self.force = kept, force

    # ---- asking ----------------------------------------------------------------------------
    def part(self, name):
        return self.kept.setdefault(name, {})

    def get(self, path, etag=None):
        return self.ask("GET", [*(["-H", f"If-None-Match: {etag}"] if etag else []), path])

    def query(self, which, owner, name, number):
        """The repository part of one GraphQL answer, {} where GitHub gives none."""
        status, _, d = self.ask("POST", ["graphql", "-f", f"query={QUERIES[which]}", "-f", f"owner={owner}", "-f", f"name={name}", "-F", f"number={int(number)}"])
        if status != 200 or not isinstance(d, dict) or not isinstance(d.get("data"), dict):
            raise PlannerError(f"GitHub didn't say what happened to #{number} ({status}).")  # asked again, never guessed
        return d["data"].get("repository") or {}

    def ask(self, method, rest):
        """(status, headers, answer) of one request. 304 has no answer. No answer at all, a refused login and the hourly limit
        raise; what a 404 means is the caller's to say."""
        wait = self.kept.get("until", 0) - now()
        if wait > 0:
            raise PlannerError(self.limit_words(wait))
        _, out, err = gh("api", "--hostname", "github.com", "-i", "--method", method, *rest, cwd="/")  # no folder's: the store may not be there yet, and no repository's own settings count
        head, _, body = out.partition("\n\n")
        first, *lines = head.split("\n")
        m = re.match(r"HTTP/\S+ (\d{3})", first)
        if not m:
            low = (err or "").lower()
            if "isn't installed" in low:
                raise PlannerError("gh (GitHub's command line tool) isn't installed on this machine.", "auth")
            if "auth login" in low or "not logged in" in low:
                raise PlannerError("gh isn't signed in to GitHub on this machine. Run: gh auth login", "auth")
            raise PlannerError("GitHub doesn't answer.")
        status = int(m.group(1))
        headers = {k.strip().lower(): v.strip() for k, _, v in (x.partition(":") for x in lines)}
        try:
            d = json.loads(body) if body.strip() else None
        except ValueError:
            d = None
        self.mind_limit(status, headers, d)
        if status == 401:
            raise PlannerError("GitHub refused gh's login on this machine. Run: gh auth login", "auth")
        if status >= 500 or (status == 200 and d is None):
            raise PlannerError(f"GitHub is failing (it answered {status}).")
        return status, headers, d

    def mind_limit(self, status, headers, d):
        """Remembers until when nothing may be asked; raises when this very answer was a refusal for it."""
        words = str((d or {}).get("message") if isinstance(d, dict) else "").lower()
        number = lambda k: int(headers[k]) if headers.get(k, "").isdigit() else None
        spent = number("x-ratelimit-remaining") == 0
        refused = status in (403, 429) and (spent or number("retry-after") is not None or status == 429 or "rate limit" in words)
        if not refused and not spent:
            return
        self.kept["hourly"] = spent
        if number("retry-after") is not None:
            until = now() + number("retry-after") * 1000
        elif spent and number("x-ratelimit-reset"):
            until = number("x-ratelimit-reset") * 1000 + 1000
        else:
            until = now() + SLOW_MS
        self.kept["until"] = max(until, now() + 1000)
        if refused:
            raise PlannerError(self.limit_words(self.kept["until"] - now()))

    def limit_words(self, wait):
        why = "GitHub's hourly limit for this login is used up." if self.kept.get("hourly") else "GitHub asked Skepr to slow down."
        return f"{why} Skepr asks again in {minutes(wait)}."

    # ---- the repository --------------------------------------------------------------------
    @classmethod
    def split_key(cls, text):
        m = KEY.fullmatch(str(text).strip())
        return (m.group(1) or "", int(m.group(2))) if m else None

    @classmethod
    def clean_key(cls, text):
        """owner/repo, also out of the repository's address."""
        text = re.sub(r"^(?:https?://)?(?:www\.)?github\.com/", "", str(text).strip(), flags=re.I).rstrip("/")
        text = re.sub(r"(?:\.git|/issues)$", "", text)
        if not REPO.fullmatch(text):
            raise PlannerError("Name the repository as owner/name, as in its address on GitHub.", "refused")
        return text

    def project(self, key):
        """One that couldn't be read a moment ago isn't asked about at each pass."""
        key = self.clean_key(key)
        lost, hit = self.part("lost"), self.part("lost").get(key.lower())
        if hit and not self.force and now() - hit["at"] < LOST_MS:
            raise PlannerError(hit["words"], "missing", plain=True)
        lost.pop(key.lower(), None)
        try:
            return self.read_project(key)
        except PlannerError as e:
            if e.kind == "missing":
                lost[key.lower()] = {"at": now(), "words": str(e)}
            raise

    def read_project(self, key):
        kept = self.part("repos").get(key.lower()) or {}
        # one kept by a version that only read says too little: asked whole
        status, headers, d = self.get(f"repos/{key}", kept.get("etag") if "seen_by" in (kept.get("repo") or {}) else None)
        repo = kept.get("repo")
        if status in (403, 404, 410, 451):
            raise PlannerError(f"{key}: GitHub shows gh's login no such repository. It is gone, or this login may not read it.", "missing", plain=True)
        if status != 304:
            if status != 200 or not isinstance(d, dict) or not d.get("full_name"):
                raise PlannerError(f"GitHub gave no usable answer about {key} ({status}).")
            may = d.get("permissions") or {}
            repo = {"id": str(d["id"]), "name": d["full_name"], "archived": bool(d.get("archived")), "issues": d.get("has_issues") is not False,
                    "seen_by": "private" if d.get("private") is True else
                               "public" if d.get("private") is False and d.get("visibility", "public") == "public" else "unknown",
                    "push": may.get("push"), "triage": any(may.get(k) for k in ("triage", "push", "maintain", "admin")) if may else None}
        if repo["name"].lower() != key.lower():
            raise PlannerError(f"{key} is now {repo['name']} on GitHub: {HOST}{repo['name']}. Skepr doesn't follow it by itself. To follow it: "
                               f"herdr-task planner project add github {repo['name']}", "missing", plain=True)
        if kept.get("repo") and kept["repo"]["id"] != repo["id"]:
            raise PlannerError(f"{key} is another repository on GitHub now than the one that was linked. Skepr reads nothing from it. To link this "
                               f"one: herdr-task planner project remove github {key}, then add it again.", "missing", plain=True)
        if not repo["issues"]:
            raise PlannerError(f"Issues are turned off in {repo['name']} on GitHub.", "missing", plain=True)
        self.part("repos")[key.lower()] = {"etag": headers.get("etag") or kept.get("etag"), "repo": repo}
        why_not = self.cant_write(repo)
        return {"id": repo["id"], "key": repo["name"], "name": repo["name"], "team": None, "url": HOST + repo["name"],
                **({"may_write": False, "why_not": why_not} if why_not else {}),
                "columns": [{"id": i, "name": name, "type": kind, "position": n} for n, (i, name, kind) in enumerate(COLUMNS)],
                "labels": [], "visibility": repo["seen_by"], "account": self.me(), "notes": self.notes(repo["id"])}

    def cant_write(self, repo):
        """Why this login can change no status in a repository, in one sentence, or None."""
        if repo["archived"]:
            return f"{repo['name']} is archived on GitHub: nothing in it can be changed."
        if repo["triage"] is False:
            return f"gh's login ({self.me() or 'not known'}) may only read {repo['name']}. {RIGHT}: its owner can give it."
        hit = self.part("refused").get(repo["id"])
        if hit and not self.force and now() - hit["at"] < REFUSED_MS:
            return hit["words"]
        self.part("refused").pop(repo["id"], None)
        return None

    def repo(self, rid):
        """A linked repository by its id, as project() last read it."""
        hit = next((x["repo"] for x in self.part("repos").values() if x["repo"]["id"] == str(rid)), None)
        if not hit:
            raise PlannerError("Its repository isn't linked any more.", "missing", plain=True)
        return hit

    def me(self):
        """The login gh has, or None."""
        kept = self.part("me")
        if now() - kept.get("at", 0) >= ME_MS:
            status, headers, d = self.get("user", kept.get("etag"))
            if status == 200 and isinstance(d, dict):
                kept.update(login=d.get("login"), etag=headers.get("etag"))
            kept["at"] = now()
        return kept.get("login")

    def notes(self, rid):
        """What the person should know of a repository that can be read."""
        repo, had = self.repo(rid), self.part("lists").get(str(rid)) or {}
        out = []
        if repo["archived"]:
            out.append(f"{repo['name']} is archived on GitHub: its issues can be read, and nothing in them changes any more.")
        if had.get("statuses") is False:
            out.append(f"{repo['name']} has no issue statuses on GitHub: an open issue counts as Backlog, a closed one as Done or Not planned.")
        if had.get("odd"):
            out.append(f"{repo['name']} has a status of a kind Skepr doesn't know ({', '.join(had['odd'])}): moving an issue there asks for nothing.")
        return out

    def url(self, project, item):
        return f"{project['url']}/issues/{item['seq']}"

    def board(self, project):
        return f"{project['url']}/issues"

    # ---- issues ----------------------------------------------------------------------------
    def standing(self, repo, user):
        """Whether an issue's author may push to the repository, by GitHub's permission and not by the word it puts beside the
        name. "unknown" where nobody can tell: an app, a deleted account, a login that may not ask, no more questions now."""
        login = (user or {}).get("login") or ""
        if (user or {}).get("type") != "User" or login.lower() == "ghost" or not LOGIN.fullmatch(login):
            return "unknown"
        if repo["push"] is not None and login.lower() == (self.me() or "").lower():
            return "member" if repo["push"] else "outsider"
        who = self.part("who").setdefault(repo["id"], {})
        hit = who.get(login.lower())
        if hit and now() - hit["at"] < KNOWN_MS:
            return hit["standing"]
        if self.looks <= 0:
            self.unasked = True
            return "unknown"
        self.looks -= 1
        status, _, d = self.get(f"repos/{repo['name']}/collaborators/{login}/permission")
        said = (d or {}).get("permission") if status == 200 and isinstance(d, dict) else None
        found = "unknown" if said is None else "member" if said in PUSHES else "outsider"
        for name in [n for n, x in who.items() if now() - x["at"] >= KNOWN_MS]:
            del who[name]
        who[login.lower()] = {"standing": found, "at": now()}
        return found

    def item(self, repo, d):
        user = d.get("user") or {}
        labels = [x.get("name") if isinstance(x, dict) else x for x in d.get("labels") or []]
        return {"id": f"{repo['id']}#{d['number']}", "key": f"#{d['number']}", "seq": d["number"], "project": repo["id"],
                "title": d.get("title") or "", "description": d.get("body") or "", "priority": "none", "column": column_of(d), "due": None,
                "blocked": [], "group": None, "labels": [], "label_names": [x for x in labels if x], "delegate": None,
                "creator": str(user.get("id") or "") or None, "author": {"name": user.get("login") or "ghost", "standing": self.standing(repo, user)},
                "archived": False, "status": (d.get("status") or {}).get("name") or "", "url": f"{HOST}{repo['name']}/issues/{d['number']}",
                "created": ms_of(d.get("created_at"))}

    def learn(self, rid, rows):
        """Whether the repository's issues have statuses, and the ones of a kind unknown here."""
        issues, had = [d for d in rows if "pull_request" not in d], self.part("lists").setdefault(rid, {})
        if issues:
            had["statuses"] = any("status" in d for d in issues)
            had["odd"] = sorted({str((d.get("status") or {}).get("name"))[:40] for d in issues if column_of(d) is None})[:3]
        return issues

    def page(self, repo, query, n=1, etag=None):
        status, headers, rows = self.get(f"repos/{repo['name']}/issues?{query}&per_page={PAGE}" + (f"&page={n}" if n > 1 else ""), etag)
        if status == 304:
            return status, headers, None
        if status != 200 or not isinstance(rows, list):
            if status == 403:  # the repository can be read and its issues can't: said as one that is lost, and asked as seldom
                words = f"GitHub doesn't let gh's login read the issues of {repo['name']}."
                self.part("lost")[repo["name"].lower()] = {"at": now(), "words": words}
                raise PlannerError(words, "missing", plain=True)
            # 410: issues turned off; 404: gone or out of reach. The repository itself says which, in project()
            raise PlannerError(f"{repo['name']}: its issues can't be read ({status}).", "missing" if status in (403, 404, 410, 451) else "offline")
        return status, headers, rows

    NEWEST = "state=all&sort=updated&direction=desc"

    def marks(self, project_ids):
        """The mark of a list is GitHub's ETag of it. One whose changes weren't all taken in (looked) is read again whole."""
        out = {}
        for rid in map(str, project_ids):
            had = self.part("lists").setdefault(rid, {})
            if self.force or now() - had.get("asked", 0) >= POLL_MS:
                sure = had.get("mark") and had.get("done") == had["mark"]
                status, headers, rows = self.page(self.repo(rid), self.NEWEST, etag=had["mark"] if sure else None)
                had["asked"] = now()
                if status != 304:
                    self.first[rid] = rows
                    self.learn(rid, rows)
                    had["mark"] = headers.get("etag") or str(now())
                out[rid] = (had["mark"], "0")
            else:
                out[rid] = (had.get("done") or "0", "0")
        return out

    def since_last(self, project):
        """{issue id: GitHub's answer} of the issues changed since the last look, read on from the list's first page."""
        rid = self.id_of(project)
        had, since = self.part("lists").setdefault(rid, {}), None
        if rid in self.rows:
            return self.rows[rid]
        if rid not in self.first:  # the list is as it was
            self.covered[rid] = had.get("done") is not None and had["done"] == had.get("mark")
            return self.rows.setdefault(rid, {})
        since, page, n = had.get("newest"), self.first[rid], 1
        got = list(page)
        while since and len(page) == PAGE and (page[-1].get("updated_at") or "") >= since and n < PAGES:
            n += 1
            page = self.page(self.repo(rid), self.NEWEST, n)[2]
            got += page
        self.covered[rid] = bool(since) and (len(page) < PAGE or (page[-1].get("updated_at") or "") < since)
        self.rows[rid] = {f"{rid}#{d['number']}": d for d in reversed(self.learn(rid, got)) if not since or (d.get("updated_at") or "") >= since}
        return self.rows[rid]

    def id_of(self, project):
        return next((x["repo"]["id"] for x in self.part("repos").values() if x["repo"]["name"].lower() == project.lower()), "")

    def cards(self, project, only=None):
        """The issues changed since the last look, not all there are: look_at() answers for the rest."""
        repo = self.repo(self.id_of(project))
        return [self.item(repo, d) for i, d in self.since_last(project).items() if only is None or i in only]

    def changed(self, project, since_ms):
        return set(self.since_last(project))

    def looked(self, project):
        rid = self.id_of(project)
        had = self.part("lists").get(rid)
        if had is None:
            return
        if rid in self.first:
            had["done"] = had["mark"]
            if self.first[rid]:
                had["newest"] = self.first[rid][0].get("updated_at")
        if self.swept.get(rid):
            had["swept"] = now()

    def look_at(self, issue, since_ms):
        rid = issue.partition("#")[0]
        had = self.part("lists").setdefault(rid, {})
        due = now() - had.get("swept", 0) >= (SWEEP_NOW if self.force else SWEEP_MS)
        if self.covered.get(rid) and not due:
            return None  # it would be in the list
        self.swept[rid] = due
        return self.fetch(issue, known=True)

    def fetch(self, issue, known=False):
        """known: None when it is as it was at the last such look (free of charge)."""
        rid, _, number = str(issue).partition("#")
        repo, cards = self.repo(rid), self.part("cards")
        etag = (cards.get(issue) or {}).get("etag") if known else None
        status, headers, d = self.get(f"repos/{repo['name']}/issues/{number}", etag)
        for k in [k for k, x in cards.items() if now() - x["at"] >= CARD_KEPT]:
            del cards[k]
        if status == 304:
            cards[issue]["at"] = now()
            return None
        if status in (403, 404, 410, 451) or not isinstance(d, dict) or "number" not in d:
            raise PlannerError(f"#{number} isn't in {repo['name']} any more: it was deleted, or moved where gh's login can't look.", "missing",
                               gone={"url": "", "key": ""})
        at = re.sub(r"^.*/repos/", "", d.get("repository_url") or "") or repo["name"]
        if at.lower() != repo["name"].lower() or d["number"] != int(number):
            self.project(repo["name"])  # the whole repository may have another name: that is said instead
            url = f"{HOST}{at}/issues/{d['number']}"
            raise PlannerError(f"#{number} was moved to {at}#{d['number']} on GitHub: {url}. Skepr doesn't follow it.", "missing",
                               gone={"url": url, "key": f"{at}#{d['number']}"})
        if "pull_request" in d:
            raise PlannerError(f"#{number} is a pull request, not an issue.", "refused")
        self.learn_one(rid, d)
        self.open[issue] = d.get("state") == "open"
        cards[issue] = {"etag": headers.get("etag"), "at": now()}
        return self.item(repo, d)

    def learn_one(self, rid, d):
        if "status" in d:
            self.part("lists").setdefault(rid, {})["statuses"] = True

    def find(self, project, number):
        info = self.project(project)
        try:
            return self.fetch(f"{info['id']}#{number}")
        except PlannerError as e:
            if e.gone and e.gone["url"]:
                return {"id": "", "key": e.gone["key"], "seq": 0, "project": "", "archived": False}
            if e.gone:
                return None
            raise

    # ---- the one write ---------------------------------------------------------------------
    def move(self, issue, column):
        """Sets an issue's status; the column GitHub says it is in then. Asking for the same one twice changes nothing more."""
        rid, _, number = str(issue).partition("#")
        repo, name = self.repo(rid), next(n for i, n, _ in COLUMNS if i == column)
        kind = next(k for i, _, k in COLUMNS if i == column)
        fields = [f"status={name}"]
        if (self.part("lists").get(rid) or {}).get("statuses") is False:  # only open and closed are there to be set
            if kind not in ("completed", "canceled"):
                if self.open.get(issue):
                    return "backlog"  # it can't say more than open
                fields = ["state=open"]
            else:
                fields = ["state=closed", f"state_reason={'completed' if kind == 'completed' else 'not_planned'}"]
        time.sleep(max(0.0, self.wrote + PAUSE - time.monotonic()) if self.wrote else 0)
        try:
            status, _, d = self.ask("PATCH", [f"repos/{repo['name']}/issues/{number}", *[x for f in fields for x in ("-f", f)]])
        finally:
            self.wrote = time.monotonic()
        if status == 403:
            words = f"GitHub refused to change a status in {repo['name']} for gh's login ({self.me() or 'not known'}). {RIGHT}."
            self.part("refused")[rid] = {"at": now(), "words": words}
            raise PlannerError(words, "denied")
        if status in (404, 410, 451):
            raise PlannerError(f"#{number} isn't in {repo['name']} any more, or gh's login can't change it.", "missing")
        if status != 200 or not isinstance(d, dict) or "number" not in d:
            said = str((d or {}).get("message") or "")[:120] if isinstance(d, dict) else ""
            raise PlannerError(f"GitHub didn't take the status {name} for #{number} ({status}{f': {said}' if said else ''}).", "refused")
        if fields[0].startswith("status=") and column_of(d) != column:
            raise PlannerError(f"GitHub answered, and #{number} still isn't {name}.", "refused")
        return column_of(d) or column

    # ---- what only GraphQL tells -----------------------------------------------------------
    def closed_by(self, issue, pull, branch):
        rid, _, number = str(issue).partition("#")
        repo = self.repo(rid)
        found = self.query("closed", *repo["name"].split("/"), number).get("issue") or {}
        event = next(iter((found.get("timelineItems") or {}).get("nodes") or []), None) or {}
        closer, actor = event.get("closer") or {}, event.get("actor") or {}
        login = actor.get("login") or ""
        other, m = None, PULL.fullmatch(pull or "")
        # a merge whose message says "Closes" too may name its commit instead
        pulls = [closer] if closer.get("__typename") == "PullRequest" else (closer.get("associatedPullRequests") or {}).get("nodes") or []
        for p in pulls:
            at = (p.get("repository") or {}).get("nameWithOwner") or ""
            if m and f"{m.group(1)}/{m.group(2)}".lower() == at.lower() and int(m.group(3)) == p.get("number") or ours(p, branch, repo):
                return {"mine": True, "pull": None, "by": "", "standing": "member"}
            other = other or f"{'' if at.lower() == repo['name'].lower() else at}#{p.get('number')}"
        mine = not login or login.lower() == (self.me() or "").lower()
        return {"mine": False, "pull": other, "by": "" if mine else login,
                "standing": "member" if mine else self.standing(repo, {"login": login, "type": actor.get("__typename") or "User"})}

    def pull(self, url, branch, issue):
        rid, _, number = str(issue).partition("#")
        repo = self.repo(rid)
        if not url and branch:
            found = self.query("pulls", *repo["name"].split("/"), number).get("issue") or {}
            own = [p for p in (found.get("closedByPullRequestsReferences") or {}).get("nodes") or [] if ours(p, branch, repo)]
            url = max(own, key=lambda p: (p.get("state") == "OPEN", p.get("number") or 0), default={}).get("url")  # one may have been closed for another
        m = PULL.fullmatch(url or "")
        if not m:
            return None
        d = self.query("pull", m.group(1), m.group(2), m.group(3)).get("pullRequest")
        if not d:
            return None
        events = (d.get("timelineItems") or {}).get("nodes") or []
        at = max([ms_of(x) or 0 for x in (d.get("createdAt"), d.get("mergedAt"), *((e or {}).get("createdAt") for e in events))])
        closes = any(x.get("number") == int(number) and ((x.get("repository") or {}).get("nameWithOwner") or "").lower() == repo["name"].lower()
                     for x in (d.get("closingIssuesReferences") or {}).get("nodes") or [])
        here = f"{m.group(1)}/{m.group(2)}".lower() == repo["name"].lower()  # elsewhere GitHub only closes it
        column = None if not closes else "done" if d.get("state") == "MERGED" else None if not here else \
            "review" if d.get("state") == "OPEN" and not d.get("isDraft") else "progress"
        return {"at": at, "column": column}

    def open_list(self, project):
        """(the open issues, newest first; whether there are more than were read). Pull requests are in GitHub's list too."""
        repo = self.repo(self.project(project)["id"])
        rows, n, page = [], 0, [None] * PAGE
        while len(page) == PAGE and n < SHOWN:
            n += 1
            page = self.page(repo, "state=open&sort=created&direction=desc", n)[2]
            rows += page
        self.learn(repo["id"], rows)
        found = {d["number"]: d for d in rows if "pull_request" not in d}
        return [self.item(repo, d) for _, d in sorted(found.items(), reverse=True)], len(page) == PAGE

    def list_notes(self):
        return [f"Skepr asks GitHub about at most {LOOKS} authors at a time, so some aren't checked yet and may be shown wrong. Open the list "
                "again to have more of them checked."] if self.unasked else []

    def issues(self, project, column):
        found, more = self.open_list(project)
        return [x for x in found if x["column"] == column], more
