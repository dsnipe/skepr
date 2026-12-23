"""The portfolio as a Shepherdr recipe (`herdr-artifact guide`): data of hp.portfolio.collect in, recipe.json's content out.

Few blocks on purpose (big recipes are slow to draw in the window): a summary line, one stats row, one table with a row per project, and
one text block of Markdown lists for what waits. No picture, nothing the person must press. Pure: no clock, no files.
"""
from hp.portfolio import age_words
from hp.status import WORDS

TITLE = "Portfolio"
MAX_LISTED = 8             # tasks listed under one project; the rest is "and N more"
NO_PROJECT = "No project"


def _wait(seconds):
    return age_words(seconds) if seconds is not None else "-"


def _plural(n, word):
    return "%d %s%s" % (n, word, "" if n == 1 else "s")


def _cell(text):
    return " ".join(str(text).split()).replace("|", "/")


def _md(text):
    return _cell(text).replace("\\", "\\\\").replace("*", "\\*").replace("_", "\\_").replace("`", "'")


def _rows(data):
    rows = [(p["title"], p) for p in data["projects"]]
    if data["loose"] and data["loose"]["spaces"]:
        rows.append((NO_PROJECT, data["loose"]))
    return rows


def recipe(data):
    rows = _rows(data)
    totals = data["totals"]
    oldest = [p["oldest_wait_s"] for _n, p in rows if p["oldest_wait_s"] is not None]
    blocks = []
    when = data["generated_at"].replace("T", " ").replace("Z", " UTC")
    blocks.append({"type": "text", "md": "**%d** need you and **%d** are ready for Accept, across %s. Read %s on %s." % (
        totals["needs_you"], totals["ready"], _plural(len([1 for n, _p in rows if n != NO_PROJECT]), "project"), when,
        data["machine"] or "this machine")})
    blocks.append({"type": "stats", "items": [
        {"label": "Needs you", "value": str(totals["needs_you"]), "note": "blocked or failed"},
        {"label": "Ready", "value": str(totals["ready"]), "note": "waiting for Accept"},
        {"label": "Working", "value": str(totals["working"])},
        {"label": "Done this week", "value": str(totals["done_week"]), "note": "last 7 days"},
        {"label": "Oldest wait", "value": _wait(max(oldest)) if oldest else "-"}]})
    if rows:
        table = []
        for name, p in rows:
            c = p["counts"]
            note = " (%d not read)" % p["unknown_spaces"] if p["unknown_spaces"] else ""
            table.append([_cell(name) + (" (paused)" if p.get("status") == "paused" else "") + note, str(c["needs_you"]), str(c["ready"]),
                          str(c["working"]), str(c["done_week"]), _wait(p["oldest_wait_s"])])
        blocks.append({"type": "table", "columns": ["Project", {"label": "Needs", "align": "right"}, {"label": "Ready", "align": "right"},
                                                    {"label": "Running", "align": "right"}, {"label": "Done 7d", "align": "right"},
                                                    {"label": "Oldest", "align": "right"}],
                       "rows": table})
    lines = []
    for name, p in rows:
        if not p["waiting"]:
            continue
        lines.append("**%s**" % _md(name))
        lines.append("")
        for w in p["waiting"][:MAX_LISTED]:
            lines.append("- `%s` %s: %s, %s (%s)" % (_cell(w["ref"]).replace("`", "'"), WORDS[w["status"]], _md(w["title"]), _wait(w["age_s"]) if w["age_s"] is not None else "age unknown", _md(w["space"])))
        if len(p["waiting"]) > MAX_LISTED:
            lines.append("- and %d more" % (len(p["waiting"]) - MAX_LISTED))
        lines.append("")
    if lines:
        blocks.append({"type": "heading", "text": "Waiting on you", "level": 2})
        blocks.append({"type": "text", "md": "\n".join(lines).rstrip()})
    else:
        blocks.append({"type": "callout", "tone": "good", "title": "Nothing waits on you", "md": "No blocked agent and no Ready task."})
    unread = [(n, s) for n, p in rows for s in p["spaces"] if s["state"] != "ok"]
    if unread:
        blocks.append({"type": "callout", "tone": "warn", "title": "Not read",
                       "md": "\n".join("- %s / %s: %s" % (_md(n), _md(s["name"]), _md(s["state"] + (" (%s)" % s["reason"] if s["reason"] else ""))) for n, s in unread[:12])})
    return {"recipe": 1, "blocks": blocks}
