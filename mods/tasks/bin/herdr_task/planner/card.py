"""The words of a new card: a title and a short text written for other people's eyes. Never the task's brief.

They are a draft on the task ("plan_text": what an agent proposed, or `add --plan-text`) until they go. What the person
read and confirmed in Skepr is kept with its place as the task's planner["card"], and is sent word for word. A place only
people let in can read (private) takes a card without that; any other (public, or nobody can say) never does: the
command refuses (commands.cmd_plan, to_plan), and so does the link right before it sends (passes.create)."""

import re

from . import config
from ..base import title_line
from ..feedback import redact
from ..store import goal_name

PATHS = re.compile(r"(?<![\w:/.])(?:~|\.{1,2})?(?:/[\w.@~+-]+){2,}/?|(?<![\w/])~/[\w.@~+/-]+")
MARKS = re.compile(r"(<(?:redacted|name|email|host|ip|path)>)")  # what redaction leaves: never redacted again


LONGEST = 50_000  # of a card's text: more would be cut on its way, and no longer be what was shown


def fit_to_leave(text):
    """Text of this machine as it may reach the shared server: no secrets, no paths. Done twice it changes nothing."""
    return "".join(x if i % 2 else PATHS.sub("<path>", redact(x)) for i, x in enumerate(MARKS.split(text or "")))


def tidy(title, text):
    return {"title": " ".join((title or "").split()), "text": (text or "").replace("\r\n", "\n").strip()}


def fit(title, text):
    return tidy(*map(fit_to_leave, tidy(title, text).values()))


def place_of(service, project, info=None):
    """Where a card goes, by what the planner declares and what its project said of itself (info) when last read."""
    make, info = config.SERVICES.get(service), info or {}
    said = make.visibility if make else "unknown"
    if said == "unknown":
        said = info.get("visibility")
    return {"service": service, "project": project, "name": info.get("name") or project,
            "visibility": said if said in ("public", "private") else "unknown", "account": info.get("account") or None}


def is_private(place):
    return place["visibility"] == "private"


def by_outsider(place, author):
    """Whether a card, a comment or a move (author: it or its "author", with "standing") is by somebody with no right to
    the project. Where nobody can tell, it is, unless only people let in can read the place."""
    make = config.SERVICES.get(place["service"])
    if make and make.writers == "members":
        return False
    said = (author or {}).get("standing")
    return said == "outsider" or said != "member" and not is_private(place)


def who_reads(place):
    """One sentence on who can read a place that isn't private."""
    return (f"Anyone can read {place['name']} ({place['service']})." if place["visibility"] == "public" else
            f"Skepr can't tell who can read {place['name']} ({place['service']}), so it counts as public.")


def draft(title, plan_text):
    """The words proposed so far: the task's own title, and no text, where nobody wrote others."""
    d = plan_text or {}
    return d.get("title") or title_line(title), d.get("text") or ""


def shown_with(t, place):
    """What goes with the words, as the person sees it beside them. A public place gets neither goal nor priority."""
    make = config.SERVICES.get(place["service"])
    private = is_private(place)
    goal = goal_name(t.get("goal")) if private and make and "goals" in make.can else ""
    return {"place": place, "labels": [], "priority": (t.get("priority") or "none") if private else "none", "goal": fit_to_leave(goal)}


def preview(t, ref, place, title=None, text=None):
    """Exactly what would be sent, and where: the words after redaction, never before it."""
    had = draft(t.get("title"), t.get("plan_text"))
    given = tidy(had[0] if title is None else title, had[1] if text is None else text)
    words = fit(**given)
    return {"ref": ref, **words, "redacted": words != given, "shown": shown_with(t, place)}


def moved_on(card, place):
    """Why words the person confirmed may not go to this place as it is now, or None."""
    was = card["shown"]["place"]
    if (was["service"], was["project"]) != (place["service"], place["project"]):
        return f"they were confirmed for {was['name']} ({was['service']}), and this folder now goes to {place['name']} ({place['service']})"
    if is_private(was) and not is_private(place):
        return f"{place['name']} was private when they were confirmed. {who_reads(place)}"
    if was["visibility"] == "unknown" and place["visibility"] == "public":
        return f"Skepr couldn't tell who can read {place['name']} when they were confirmed. {who_reads(place)}"
    if place["account"] and not was["account"]:
        return f"nobody was told they would go as {place['account']}"
    if was["account"] and was["account"] != place["account"]:
        return f"they were confirmed to go as {was['account']}, and would now go as {place['account'] or 'somebody else'}"
    return None
