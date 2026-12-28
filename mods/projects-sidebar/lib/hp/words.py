"""The plain words of a change of the projects (SB-69): the confirm card's title, its rows Starts / Changes / Stops / Stays / Goes, its
button, the line under it and the line of the toast after. One source: `hp project` puts them in its `--json` answer for the sidebar's card
and toast, and prints the rows in its own plan. Pure: no I/O. No file, id or role name of the program is said here; those are in the
card's Details."""
import re

UNDO_MENU = 'You can undo this with "Undo the last change" in a project\'s menu.'
STAYS_SPACE = "its tabs, sessions, Assistant and tasks."
NOTHING_ELSE = "Undo the last change, in a project's menu, takes it back."


def _and(names):
    return names[0] if len(names) == 1 else "%s and %s" % (", ".join(names[:-1]), names[-1])


class _Names:
    def __init__(self, before, after, spaces):
        self.before, self.after, self.spaces = before, after, spaces

    def __call__(self, canonical):
        if self.spaces is not None and self.spaces.name(canonical):
            return self.spaces.name(canonical)
        for doc in (self.after, self.before):
            name = doc.data.get("names", {}).get(doc.ref(canonical))
            if name:
                return name
        return canonical.rpartition("/")[2]

    def lead(self, lead):
        """Who a lead is: "shop-site's Assistant" or "tab Main in shop-site"."""
        return "tab %s in %s" % (lead[2], self(lead[1])) if lead[0] == "tab" else "%s's Assistant" % self(lead[1])


def _card(title, button, rows, toast, note=UNDO_MENU, danger=False):
    card = {"title": title, "button": button, "rows": [[label, text] for label, text in rows if text], "note": note, "toast": toast}
    if danger:
        card["danger"] = True
    return card


def _left(names, doc_before, old, canonical):
    """What ends when a space leaves project `old`: (row label, words)."""
    if doc_before.lead(old):
        return "Stops", "news of its tasks to the lead of %s. %s is no longer to write to that lead, unless linked." % (doc_before.title(old), names(canonical))
    return "Goes", "the place of %s in %s." % (names(canonical), doc_before.title(old))


def _once(doc, slug):
    """What a paused project's news waits for."""
    return " once you resume" if doc.projects()[slug].get("status") == "paused" else ""


def _joins(doc_after, slug, canonical, names):
    title = doc_after.title(slug)
    lead = doc_after.lead(slug)
    if lead and lead[1] != canonical:
        return "between spaces, the Assistant of %s writes to the lead of %s, and the lead hears the news of its tasks%s." % (
            names(canonical), title, _once(doc_after, slug))
    return "%s stands under the heading %s." % (names(canonical), title)


def _moved(before, after, slug):
    """The spaces the change took from another project: [(canonical, the project's id)]."""
    out = []
    for canonical in after.spaces(slug):
        owner = before.owner(canonical)
        if owner and owner[0] and owner[0] != slug:
            out.append((canonical, owner[0]))
    return out


def _new(before, after, slug, names, change):
    title = after.title(slug)
    members = [names(c) for c in after.spaces(slug)]
    rows = [("Starts", "%s is a heading over %s, with no lead yet." % (title, _and(members)))]
    rows += [_left(names, before, old, c) for c, old in _moved(before, after, slug)]
    rows.append(("Stays", "every tab, session, Assistant and task, as it is."))
    return _card("Make project %s?" % title, "Make", rows, NOTHING_ELSE)


def _add(before, after, slug, names, change):
    title = after.title(slug)
    added = [c for c in after.spaces(slug) if c not in before.spaces(slug)]
    closed = [c for c in before.spaces(slug) if c not in after.spaces(slug)]          # the old id of a space that was closed and opened again
    if not added:                                                                     # it is a member already: only the closed entry goes
        return _drop_closed(title, names(closed[0]))
    canonical = added[0]
    moved = dict(_moved(before, after, slug))
    rows = []
    if closed:
        rows.append(("Changes", "the closed %s of %s becomes the open space %s." % (names(closed[0]), title, names(canonical))))
    rows.append(("Starts", _joins(after, slug, canonical, names)))
    if canonical in moved:
        rows.append(_left(names, before, moved[canonical], canonical))
    rows.append(("Stays", STAYS_SPACE))
    if canonical in moved:
        return _card("Move %s to %s?" % (names(canonical), title), "Move", rows,
                     "It left %s; its tabs and sessions stay." % before.title(moved[canonical]))
    return _card("Add %s to %s?" % (names(canonical), title), "Add", rows, "Its tabs and sessions stay as they are.")


def _remove(before, after, slug, names, change):
    title = before.title(slug)
    gone = [c for c in before.spaces(slug) if c not in after.spaces(slug)]
    canonical = gone[0]
    name = names(canonical)
    if names.spaces is not None and canonical not in names.spaces.by_id:            # a closed entry: there is no open space of it
        return _drop_closed(title, name)
    return _card("Take %s out of %s?" % (name, title), "Take out", [("Stays", STAYS_SPACE), _left(names, before, slug, canonical)],
                 "Its tabs and sessions stay as they are.")


def _drop_closed(title, name):
    return _card("Take the closed %s out of %s?" % (name, title), "Take out",
                 [("Stays", "every open space, as it is."), ("Goes", "the place of the closed %s in %s." % (name, title))],
                 "Every open space stays as it is.")


def _rename(before, after, slug, names, change):
    old, new = before.title(slug), after.title(slug)
    return _card("Rename %s to %s?" % (old, new), "Rename",
                 [("Changes", "the name on the project's heading."), ("Stays", "its spaces, lead, colour and tasks.")],
                 NOTHING_ELSE)


def _lead(before, after, slug, names, change):
    title = after.title(slug)
    old, new = before.lead(slug), after.lead(slug)
    if new is None:
        rows = [("Stops", "%s leads no more, and no one gets the news of tasks in %s." % (names.lead(old), title)),
                ("Stays", "%s, its spaces, tabs, sessions and tasks." % title)]
        return _card("Remove the lead of %s?" % title, "Remove lead", rows, NOTHING_ELSE)
    who = names.lead(new)
    question = "Make %s the lead?" % who
    if old == new:                                              # the same words, another session (projectcmd.picks_again)
        return _card(question, "Make lead", [("Changes", "which session in %s leads." % names(new[1])), ("Stays", "tabs, sessions and tasks.")],
                     NOTHING_ELSE)
    rows = [("Starts", "it can write to the Assistants and workers of the spaces of %s, and hears the news of their tasks%s." % (title, _once(after, slug)))]
    others = [names(c) for c in after.spaces(slug) if c != new[1]]
    if new[0] == "tab":
        others.insert(0, names(new[1]))
    if old:
        rows.append(("Stops", "%s leads no more. Between spaces it writes to the new lead." % names.lead(old)))
    elif others:
        rows.append(("Changes", "between spaces, %s to the lead. Spaces outside the project are not to write in, unless linked."
                     % ("the Assistant of %s writes" % others[0] if len(others) == 1 else "the Assistants of %s write" % _and(others))))
    rows.append(("Stays", "tabs, sessions and tasks."))
    return _card(question, "Make lead", rows, NOTHING_ELSE)


def _delete(before, after, names, change):
    slug = next(s for s in before.projects() if s not in after.projects())
    title = before.title(slug)
    spaces = before.spaces(slug)
    open_ = [names(c) for c in spaces if names.spaces is None or c in names.spaces.by_id]
    if len(open_) > 1:
        stays = "%s, open as plain spaces, with their tabs, sessions, Assistants and tasks." % _and(open_)
    elif open_:
        stays = "%s, open as a plain space, with its tabs, sessions, Assistant and tasks." % open_[0]
    else:
        stays = "every space, tab, session and task, as it is."
    if before.lead(slug):
        goes = "the name, the colour, the lead's role and the message rules of the project."
    elif len(spaces) > 1 or before.projects()[slug].get("links"):
        goes = "the name, the colour and the message rules of the project."
    else:
        goes = "the project's name and colour."
    note = "You can undo this from the note that follows" + (", or later from another project's menu." if after.projects() else ".")
    toast = ("%s is still open." % open_[0]) if len(open_) == 1 else "All its spaces are still open." if open_ else "Nothing in any space changed."
    return _card("Delete %s?" % title, "Delete project", [("Stays", stays), ("Goes", goes)], toast, note=note, danger=True)


def _repair(before, after, names, change):
    change_notes = [re.sub(r"\b(?:closed) (?:lead|member)(?: and (?:lead|member))*\b", "closed space", n) for n in change.notes]
    stays = [n for n in change_notes if " stays as it is: " in n]
    done = [n for n in change_notes if " becomes " in n or n.startswith(("records ", "its name ", "its folder "))]
    rows = [("Changes", " ".join(n.rstrip(".") + "." for n in done) or "Skepr notes the folder of each open space."),
            ("Stays", " ".join(n.replace(" stays as it is:", ":").rstrip(".") + "." for n in stays) or "tabs, sessions and tasks.")]
    return _card("Repair %s?" % (before.title(change.slug) if change.slug else "the projects"), "Repair", rows, NOTHING_ELSE)


def _undo(before, after, names, change):
    """What taking back the last change does, told from the two files."""
    said = []
    for slug in list(after.projects()) + [s for s in before.projects() if s not in after.projects()]:
        if slug not in before.projects():
            said.append("%s comes back." % after.title(slug))
            continue
        if slug not in after.projects():
            said.append("%s goes; its spaces stay open." % before.title(slug))
            continue
        title = before.title(slug)
        if after.title(slug) != title:
            said.append("%s is called %s again." % (title, after.title(slug)))
        now, then = before.spaces(slug), after.spaces(slug)
        back = [names(c) for c in then if c not in now]
        out = [names(c) for c in now if c not in then]
        if back:
            said.append("%s: %s come%s back." % (title, _and(back), "" if len(back) > 1 else "s"))
        if out:
            said.append("%s: %s leave%s it." % (title, _and(out), "" if len(out) > 1 else "s"))
        if before.lead(slug) != after.lead(slug):
            lead = after.lead(slug)
            said.append("%s: %s." % (title, "%s leads again" % names.lead(lead) if lead else "it has no lead again"))
        if before.projects()[slug].get("status", "active") != after.projects()[slug].get("status", "active"):
            said.append("%s: %s." % (title, "news stops again" if after.projects()[slug].get("status") == "paused" else "news starts again"))
        if before.projects()[slug].get("color") != after.projects()[slug].get("color"):
            said.append("%s: its colour is as before." % title)
    return _card("Undo the last change?", "Undo",
                 [("Changes", " ".join(said) or "the projects are as before that change."), ("Stays", "every tab, session, Assistant and task.")],
                 "It is as it was before.", note=None)


def _undo_blind():
    """The card of an undo when one of the two files can't be read as projects: the button must still be there."""
    return _card("Undo the last change?", "Undo", [("Changes", "the projects go back to how they were before it."),
                                                   ("Stays", "every tab, session, Assistant and task.")], "It is as it was before.", note=None)


def paused(title, lead, action):
    """The toast of pause and resume (NEWS-13): they happen at once, so they have no card."""
    if not lead:
        return "%s has no lead, so there is no news to %s." % (title, "stop" if action == "pause" else "start")
    if action == "pause":
        return "The lead hears no news until you resume. News that waits now is lost."
    return "The lead hears news again, from now on."


_CARDS = {"new": _new, "add": _add, "remove": _remove, "rename": _rename, "lead": _lead}


def card(action, before, after, change, spaces=None, undoable=True):
    """The card of a change from the Doc before to the Doc after, or None where no card is drawn (`set`, a colour). `spaces`: the window's
    spaces (projectops.Spaces) or None; `undoable`: False where no backup is kept (there was no projects.json yet)."""
    names = _Names(before, after, spaces)
    if action in ("pause", "resume"):
        lead = after.lead(change.slug)
        return {"toast": paused(after.title(change.slug), lead, action)}
    if action in _CARDS:
        made = _CARDS[action](before, after, change.slug, names, change)
    elif action == "delete":
        made = _delete(before, after, names, change)
    elif action == "repair":
        made = _repair(before, after, names, change)
    elif action == "undo":
        try:
            made = _undo(before, after, names, change)
        except Exception:                                   # undo works on a broken file (PC-15): there is nothing to tell it from
            made = _undo_blind()
    else:
        return None
    if not undoable and made["note"]:
        made["note"] = None
        made["toast"] = "Done."
    return made


def lines(card):
    """The card's rows as `hp` prints them in its own plan."""
    return ["  %s: %s" % (label, text) for label, text in card.get("rows", [])] if card else []
