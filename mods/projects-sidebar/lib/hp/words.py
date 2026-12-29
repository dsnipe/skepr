"""The plain words of a change of the projects (SB-69): the confirm card's title, its rows Starts / Changes / Stops / Stays / Goes
(an undo's: Back / Goes / Stays), its button, the line under it and the line of the toast after. One source: `hp project` puts them in its `--json` answer for the sidebar's card
and toast, and prints the rows in its own plan. Pure: no I/O. No file, id or role name of the program is said here; those are in the
card's Details."""
import re

from hp.projectops import Doc

UNDO_MENU = "You can undo this from the note that follows."
STAYS_SPACE = "its tabs, sessions, Assistant and tasks."
STAYS_SPACES = "their tabs, sessions, Assistants and tasks."
NOTHING_ELSE = "Undo takes it back."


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


def _leaves(names, before, after, old, those, alone):
    """What ends when the spaces `those` leave project `old`: rows (label, words). The project goes with its last space (PC-36), and the lead
    with its space (PC-37). `alone`: the card is about one space, so "its" says whose."""
    title, lead = before.title(old), before.lead(old)
    led = lead and lead[1] in those
    who = "" if not led else names.lead(lead) if not alone else "its Assistant" if lead[0] == "space" else "its tab %s" % lead[2]
    if old not in after.projects():
        return ([("Stops", "%s is no longer the lead." % who)] if led else []) + [
            ("Goes", "%s. %s" % (title, "It has no other space." if len(those) == 1 else "No space of it is left."))]
    following = after.lead(old)
    rows = []
    if led:
        rows.append(("Stops", "%s is no longer the lead%s." % (who, "" if following else ", and no one gets the news of tasks in %s" % title)))
        those = [c for c in those if c != lead[1]]
    them = _and([names(c) for c in those]) if those else ""
    if those and lead and (following or not led):
        near = [names(c) for c in those if c not in _far(before, old, those)]                    # of the others it heard nothing
        news = "news of %s to the lead of %s. " % ("its tasks" if alone else "the tasks of %s" % _and(near), title) if near else ""
        rows.append(("Stops", "%s%s %s no longer to write to %s, unless linked." % (
            news, them, "is" if len(those) == 1 else "are", "that lead" if near else "the lead of %s" % title)))
    elif those:
        rows.append(("Goes", "the place of %s in %s." % (them, title)))
    if led and following:
        rows.append(("Starts", "%s leads %s: %s" % (names.lead(following), title, _leads(after, old))))
    return rows


def _far(doc, slug, those):
    """Of the spaces `those` of the project, the ones on another machine than its lead: the lead hears no news of their tasks (NEWS-19)."""
    machine = doc.lead(slug)[1].rpartition("/")[0]
    return [c for c in those if c.rpartition("/")[0] != machine]


def _leads(doc, slug):
    """What a lead does, by the rules (docs/projects/09-spec.md 4.4, ALW-1, ALW-5) and the news loop (NEWS-19)."""
    return "it hears the news of tasks in %s%s%s and can write to the Assistants and workers of its spaces." % (
        doc.title(slug), " on this computer" if _far(doc, slug, doc.spaces(slug)) else "", _once(doc, slug, ","))


def _undo_note(before, after, count):
    """The line under the rows when a project goes with its last space, else the usual one."""
    gone = [s for s in before.projects() if s not in after.projects()]
    return UNDO_MENU if not gone else "Undo brings both back." if len(gone) == count == 1 else "Undo brings all of it back."


def _went(before, after):
    """What the toast says of projects that went with their last space, or ""."""
    gone = [before.title(s) for s in before.projects() if s not in after.projects()]
    return " %s went with %s last space." % (_and(gone), "its" if len(gone) == 1 else "their") if gone else ""


def who_led(doc, lost, spaces, its=False):
    """"shop-site's Assistant leads Shop. Who leads after that?"; `its`: "Its Assistant", under a title that names the one space that leaves."""
    names, its = _Names(doc, doc, spaces), its and len(lost) == 1 and len(lost[0].leaving) == 1
    return "%s. Who leads after that?" % _and(["%s leads %s" % (
        names.lead(one.lead) if not its else "Its Assistant" if one.lead[0] == "space" else "Its tab %s" % one.lead[2], doc.title(one.slug)) for one in lost])


def next_lead(doc, lost, spaces, picked=None):
    """Who leads next (PC-37), as the card asks it: {"project", "question", "choices": [{"label", "kind", "space"?}], "picked"}. `lost`:
    projectops.Lost of each project; `picked`: {kind: the option's value} of what the command said. `kind` is an option of `hp project lead`."""
    names = _Names(doc, doc, spaces)
    titles = _and([doc.title(one.slug) for one in lost])
    choices = [{"label": "Nobody: %s %s on without a lead" % (titles, "goes" if len(lost) == 1 else "go"), "kind": "none"}]
    for canonical in lost[0].rest if len(lost) == 1 else []:
        if spaces.name(canonical):                                      # a closed one can't lead
            value, label = spaces.called(canonical)
            choices.append({"label": "%s's Assistant" % label, "kind": "space", "space": value})
    said = [(kind, value) for kind, value in (picked or {}).items() if value]
    return {"project": titles, "question": who_led(doc, lost, spaces, its=True), "choices": choices,
            "picked": None if not said else {"kind": "none"} if said[0][0] == "none" else {"kind": said[0][0], said[0][0]: said[0][1]}}


def _once(doc, slug, after=""):
    """What a paused project's news waits for: the switch in Project settings."""
    return " once News to the lead is on" + after if doc.projects()[slug].get("status") == "paused" else ""


def _joins(doc_after, slug, those, names):
    title = doc_after.title(slug)
    lead = doc_after.lead(slug)
    under = [names(c) for c in those]
    writers = [names(c) for c in those if lead and lead[1] != c]
    if writers:
        far, whose = _far(doc_after, slug, those), "its" if len(writers) == 1 else "their"
        hears = "the lead hears no news of %s tasks, which are on another computer" % whose if len(far) == len(those) else \
            "the lead hears the news of %s tasks%s%s" % (whose, " on this computer" if far else "", _once(doc_after, slug))
        return "between spaces, the %s to the lead of %s, and %s." % (
            "Assistant of %s writes" % writers[0] if len(writers) == 1 else "Assistants of %s write" % _and(writers), title, hears)
    return "%s %s under the heading %s." % (_and(under), "stands" if len(under) == 1 else "stand", title)


def _moved(before, after, slug):
    """The spaces the change took from other projects: {the project's id: [canonical]}."""
    out = {}
    for canonical in after.spaces(slug):
        owner = before.owner(canonical)
        if owner and owner[0] and owner[0] != slug:
            out.setdefault(owner[0], []).append(canonical)
    return out


def _new(before, after, slug, names, change):
    title = after.title(slug)
    members = [names(c) for c in after.spaces(slug)]
    moved = _moved(before, after, slug)
    rows = [("Starts", "%s is a heading over %s, with no lead yet." % (title, _and(members)))]
    for old, those in moved.items():
        rows += _leaves(names, before, after, old, those, False)
    rows.append(("Stays", "every tab, session, Assistant and task, as it is."))
    gone = [before.title(s) for s in moved if s not in after.projects()]
    return _card("Make project %s?" % title, "Make", rows, NOTHING_ELSE if not gone else _went(before, after).strip() + " " + NOTHING_ELSE,
                 note="Undo brings %s back." % _and(gone) if gone else UNDO_MENU)


def _add(before, after, slug, names, change):
    title = after.title(slug)
    added = [c for c in after.spaces(slug) if c not in before.spaces(slug)]
    closed = [c for c in before.spaces(slug) if c not in after.spaces(slug)]          # the old id of a space that was closed and opened again
    if not added:                                                                     # it is a member already: only the closed entry goes
        return _drop_closed(title, [names(c) for c in closed])
    moved = _moved(before, after, slug)
    rows = [("Changes", "the closed %s of %s becomes the open space." % (names(c), title) if len(added) > 1 else
             "the closed %s of %s becomes the open space %s." % (names(c), title, names(added[0]))) for c in closed]
    rows.append(("Starts", _joins(after, slug, added, names)))
    one = len(added) == 1
    for old, those in moved.items():
        rows += _leaves(names, before, after, old, those, one)
    rows.append(("Stays", STAYS_SPACE if one else STAYS_SPACES))
    who = _and([names(c) for c in added])
    note = _undo_note(before, after, len(added))
    if sum(len(those) for those in moved.values()) == len(added):
        left = _and([before.title(s) for s in moved])
        return _card("Move %s to %s?" % (who, title), "Move", rows,
                     "%s left %s; %s tabs and sessions stay.%s" % ("It" if one else "They", left, "its" if one else "their", _went(before, after)), note=note)
    return _card("Add %s to %s?" % (who, title), "Add", rows, "%s tabs and sessions stay as they are.%s" % ("Its" if one else "Their", _went(before, after)), note=note)


def _remove(before, after, slug, names, change):
    title = before.title(slug)
    left = after.spaces(slug) if slug in after.projects() else []
    those = [c for c in before.spaces(slug) if c not in left]
    closed = [c for c in those if names.spaces is not None and c not in names.spaces.by_id]          # there is no open space of a closed entry
    one, note = len(those) == 1, _undo_note(before, after, len(those))
    ends = _leaves(names, before, after, slug, those, one)
    if len(closed) == len(those):
        led = before.lead(slug) and before.lead(slug)[1] in those
        return _drop_closed(title, [names(c) for c in those], ends if led or slug not in after.projects() else [], note, _went(before, after))
    rows = [("Stays", STAYS_SPACE if one else STAYS_SPACES)] + ends
    return _card("Take %s out of %s?" % (_and([("the closed " if c in closed else "") + names(c) for c in those]), title), "Take out", rows,
                 "%s tabs and sessions stay as they are.%s" % ("Its" if one else "Their", _went(before, after)), note=note)


def _drop_closed(title, closed, ends=(), note=UNDO_MENU, went=""):
    """`closed`: the names of the closed spaces; `ends`: what ends instead of their place alone, when the lead or the project goes with them."""
    who = "the closed %s" % _and(closed)
    rows = [("Stays", "every open space, as it is.")] + list(ends)
    if not ends:
        rows.append(("Goes", "the place of %s in %s." % (who, title)))
    return _card("Take %s out of %s?" % (who, title), "Take out", rows, "Every open space stays as it is.%s" % went, note=note)


def _rename(before, after, slug, names, change):
    old, new = before.title(slug), after.title(slug)
    return _card("Rename %s to %s?" % (old, new), "Rename",
                 [("Changes", "the name on the project's heading."), ("Stays", "its spaces, lead, colour and tasks.")],
                 NOTHING_ELSE)


def _write_to(writers, lead, whom, names):
    """"between spaces, shop-api's Assistant writes to the lead", or of several: they don't write to each other either (deny:e). The Assistant
    of the space the lead's tab is in, when it is the only one, writes there and not between spaces."""
    if len(writers) == 1:
        return "%s%s's Assistant writes to %s" % ("" if writers[0] == lead[1] else "between spaces, ", names(writers[0]), whom)
    return "between spaces, the Assistants of %s write to %s, not to each other" % (_and([names(c) for c in writers]), whom)


def _lead(before, after, slug, names, change):
    """Who leads, and who may then write to whom: each sentence is what hp/rules.py decides (test_lead_words.py asks it)."""
    title = after.title(slug)
    old, new = before.lead(slug), after.lead(slug)
    if new is None:
        rows = [("Stops", "%s leads no more, and no one gets the news of tasks in %s." % (names.lead(old), title)),
                ("Changes", "the sessions of its spaces may write to each other, and to and from spaces in no project."),
                ("Stays", "%s, its spaces, tabs, sessions and tasks." % title)]
        return _card("Remove the lead of %s?" % title, "Remove lead", rows, NOTHING_ELSE)
    question = "Make %s the lead?" % names.lead(new)
    if old == new:                                              # the same words, another session (projectcmd.picks_again)
        return _card(question, "Make lead", [("Changes", "which session in %s leads." % names(new[1])), ("Stays", "tabs, sessions and tasks.")],
                     NOTHING_ELSE)
    # every Assistant of the project that doesn't lead: a tab's own space has one too
    writers = [c for c in after.spaces(slug) if new[0] == "tab" or c != new[1]]
    rows = [("Starts", _leads(after, slug))]
    if not old:
        home = " (home aside)" if after.data.get("home") else ""
        outside = "o messages between the project and other spaces, unless linked%s." % home
        rows.append(("Changes", "%s. N%s" % (_write_to(writers, new, "the lead", names), outside) if writers else "n" + outside))
    else:
        rows.append(("Stops", "%s leads no more. %s" % (names.lead(old), _after_leading(old, new, names))))
        rest = [c for c in writers if old[0] == "tab" or c != old[1]]
        if rest:
            rows.append(("Changes", _write_to(rest, new, "the new lead", names) + "."))
    rows.append(("Stays", "tabs, sessions and tasks."))
    return _card(question, "Make lead", rows, NOTHING_ELSE)


def _after_leading(old, new, names):
    """Whom the one who led may write to now. An Assistant is a member's; a tab is a tab like any other, and stays inside its space."""
    here = names(old[1])
    if old[0] != "tab":
        return "It writes to the new lead." if old[1] == new[1] else "Between spaces it writes to the new lead."
    return "It writes inside %s, to the new lead too." % here if old[1] == new[1] else \
        "It writes only inside %s, not to the new lead, unless linked." % here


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
    note = "You can undo this from the note that follows, or later from the + button."
    toast = ("%s is still open." % open_[0]) if len(open_) == 1 else "All its spaces are still open." if open_ else "Nothing in any space changed."
    return _card("Delete %s?" % title, "Delete project", [("Stays", stays), ("Goes", goes)], toast, note=note, danger=True)


def _repair(before, after, names, change):
    change_notes = [re.sub(r"\b(?:closed) (?:lead|member)(?: and (?:lead|member))*\b", "closed space", n) for n in change.notes]
    stays = [n for n in change_notes if " stays as it is: " in n]
    done = [n for n in change_notes if " becomes " in n or n.startswith(("records ", "its name ", "its folder "))]
    rows = [("Changes", " ".join(n.rstrip(".") + "." for n in done) or "Skepr notes the folder of each open space."),
            ("Stays", " ".join(n.replace(" stays as it is:", ":").rstrip(".") + "." for n in stays) or "tabs, sessions and tasks.")]
    return _card("Repair %s?" % (before.title(change.slug) if change.slug else "the projects"), "Repair", rows, NOTHING_ELSE)


def _undo_question(record, slug, title, called):
    """(the card's question, its button) for the change `called` (undo.called) of the project `title`."""
    action, _sep, rest = called.partition(" ")
    if record["projects"][slug]["after"] is None:                # deleted, or gone with its last space (PC-36)
        return "Bring back %s?" % title, "Bring back"
    if called == record["command"] and rest and record["action"] in ("add", "remove", "set"):       # an older version's, not taken apart
        return "Undo the last change of %s?" % title, "Undo"
    asked = {"new": "the new project %s" % title, "rename": "the rename of %s" % title, "pause": "the pause of %s" % title,
             "resume": "the resume of %s" % title, "lead": "the lead change of %s" % title, "repair": "the repair of %s" % title}
    if action == "move" and rest:                               # the project that lost a space to another one
        return "Undo the move of %s?" % rest, "Undo"
    if record["action"] in ("add", "remove"):
        return "Undo %s %s?" % ("adding" if record["action"] == "add" else "taking", "%s %s %s" % (
            rest or "a space", "to" if record["action"] == "add" else "out of", title)), "Undo"
    if record["action"] == "set":
        return "Undo the change of the %s of %s?" % (called, title), "Undo"
    return "Undo %s?" % asked.get(record["action"], "the last change of %s" % title), "Undo"


def undo_name(record, slug, called, name, machine):
    """The words of `hp project undo --next` for the change `called` (undo.called) of project `slug`: as `called`, but a change of the lead says
    who was made it. `name`: a space's canonical id to its name."""
    if record["action"] != "lead" or called != record["name"]:
        return called
    after = record["projects"][slug]["after"] or {}
    lead = Doc({"version": 1, "projects": {"it": after}}, record["machine"] or machine).lead("it")
    if not lead:
        return "remove the lead"
    return "make %s lead" % ("tab %s" % lead[2] if lead[0] == "tab" else name(lead[1]))


def deleted_name(record, slug, title, called):
    """The words of `hp project undo --next` for a project that is gone: one that went with its last space says which change took it."""
    if record["action"] == "delete":
        return "delete %s" % title
    action, _sep, rest = called.partition(" ")
    if action == "move":
        return called
    if record["action"] == "remove":
        return "take %s out of %s" % (rest or "its spaces", title)
    return "%s, which ended %s" % (called, title)


def undo(record, slug, title, called, out, leads, asides=()):
    """The card of an undo (PC-33, SB-71), from what it does and not from two files: `out` (undo.Taken) says what comes back, goes and stays.
    `slug`, `title`: the project it is asked for; `leads`: {id: "back" | "closed" | "unknown"} of the sessions that led; `asides`: more
    sentences for the line under the rows."""
    every = record["each"] and len(out.slugs) > 1               # a repair of every project, taken back in all of them
    question, button = ("Undo the repair of the projects?", "Undo") if every else _undo_question(record, slug, title, called)
    back, stays, note = [], list(out.stays), list(asides)
    for s in list(out.back) + [s for s in leads if s not in out.back]:
        words = list(out.back.get(s, []))
        name = out.doc.title(s)
        if leads.get(s) == "closed":
            words = [w for w in words if not w.startswith("its lead")]
            stays.append("%s without a lead: the session that led it is closed. Pick a lead again (Choose a lead… in its menu)" % name)
        elif leads.get(s) == "back" and not any(w.startswith("its lead") for w in words):
            words.append("the session that led it before")
        elif leads.get(s) == "unknown":
            note.append("Herdr did not say whether the session that led %s is still open." % name)
        if words:
            back.append(_and(words) + ("" if s == slug and not every else ", in %s" % name))
    if record["action"] == "pause" and any(out.doc.lead(s) for s in out.back):
        note.append("News that was dropped while it was paused does not come back.")
    if record["projects"][slug]["after"] is None and record["action"] != "delete":          # it went with its last space (PC-36)
        note.insert(0, "%s went when its last space left it." % title)
    rows = [(label, "; ".join(said) + ".") for label, said in (("Back", back), ("Goes", [w for words in out.gone.values() for w in words])) if said]
    rows.append(("Stays", ". ".join(s[0].upper() + s[1:] if i else s for i, s in enumerate(stays)) + "." if stays else "every tab, session, Assistant and task."))
    toast = "What changed since stays as it is." if out.stays else "It is as it was before."
    if "closed" in leads.values():
        toast = "The session that led is closed: pick a lead again."
    return _card(question, button, rows, toast, note=" ".join(note) or None)


def undo_whole():
    """The card of an undo when the file can't be read as projects: the newest copy comes back whole (PC-35), and the button must be there."""
    return _card("Undo the last change?", "Undo", [("Back", "every project, as it was before that change."),
                                                   ("Stays", "every tab, session, Assistant and task.")], "Every project is as it was before.", note=None)


def paused(title, lead, action):
    """The toast of pause and resume (NEWS-13): they happen at once, so they have no card."""
    if not lead:
        return "%s has no lead, so there is no news to %s." % (title, "stop" if action == "pause" else "start")
    if action == "pause":
        return "The lead hears no news until you resume. News that waits now is lost."
    return "The lead hears news again, from now on."


_CARDS = {"new": _new, "add": _add, "remove": _remove, "rename": _rename, "lead": _lead}


def now_after(before, after, names):
    """The card's two little lists (SB-77): the projects a change touches and their spaces, before and after it, the spaces that change place
    marked. A space that ends up in no project stands last, with "loose". None where a lead leaves with its space or a project goes: the rows
    say that."""
    slugs = [s for s in before.projects() if before.projects()[s] != after.projects().get(s)]
    if not slugs or any(s not in after.projects() for s in slugs):
        return None
    if any(before.lead(s) and before.lead(s) != after.lead(s) for s in slugs):
        return None
    held = [{c for s in slugs if s in doc.projects() for c in doc.spaces(s)} for doc in (before, after)]
    moving = {c for s in slugs for c in set(before.spaces(s)) ^ set(after.spaces(s))}

    def side(doc, loose):
        out = []
        for slug in slugs:
            out.append({"project": slug, "title": doc.title(slug), "color": doc.projects()[slug].get("color")})
            out += [{"space": names(c), "moving": c in moving} for c in doc.spaces(slug)]
        return out + [{"space": names(c), "moving": True, "loose": True} for c in loose if after.owner(c) is None]

    return {"now": side(before, []), "after": side(after, [c for c in sorted(held[0] - held[1], key=names)])}


def card(action, before, after, change, spaces=None):
    """The card of a change from the Doc before to the Doc after, or None where no card is drawn (`set`, a colour). `spaces`: the window's
    spaces (projectops.Spaces) or None. An undo has its own (undo)."""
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
    else:
        return None
    if action in ("add", "remove"):
        lists = now_after(before, after, names)
        if lists:
            made["lists"] = lists
    return made


def lines(card):
    """The card's rows as `hp` prints them in its own plan."""
    return ["  %s: %s" % (label, text) for label, text in card.get("rows", [])] if card else []
