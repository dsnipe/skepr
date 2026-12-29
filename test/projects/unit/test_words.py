"""SB-69: the words of the confirm card for every action (lib/hp/words.py), as reference texts: what a person reads."""
import json
import unittest

from hp import undo, words
from hp.projectops import Change, Doc, Spaces

IDS = {"shop-site": "sp" + "1" * 32, "shop-api": "sp" + "2" * 32, "notes": "sp" + "3" * 32}
SPACES = Spaces([("m/" + i, n, "/x/" + n) for n, i in IDS.items()])
UNDO = "You can undo this from the note that follows."


def doc(**projects):
    """shop=("Shop", lead, [members]); lead: a space's name, ("tab", space, tab) or None."""
    d = Doc({"version": 1, "projects": {}, "names": {i: n for n, i in IDS.items()}}, "m")
    for slug, (title, lead, members) in projects.items():
        p = {"title": title, "members": [IDS[m] for m in members]}
        if lead:
            p["lead"] = "tab:%s#%s" % (IDS[lead[1]], lead[2]) if isinstance(lead, tuple) else IDS[lead]
        d.data["projects"][slug] = p
    return d


def card(action, before, after, slug="shop", notes=(), **more):
    return words.card(action, before, after, Change("x", list(notes), slug=slug), SPACES, **more)


def with_(before, **fields):
    d = Doc(json.loads(json.dumps(before.data)), "m")
    d.data["projects"]["shop"].update(fields)
    return d


def undone(before, after, action, key=None, space=None, now=None, leads=None):
    """The card of the undo of that change, asked for Shop: the record and what it does are hp/undo.py's own."""
    name = undo.name_of(action, "Shop", key, space)
    record = undo.make(before, after, action, action, name, about="shop")
    out = undo.take_back(now or after, record, ["shop"], SPACES.name)
    return words.undo(record, "shop", "Shop", name, out, leads or {})


def said(c):
    return [c["title"], c["button"]] + ["%s: %s" % tuple(r) for r in c["rows"]]


TWO = doc(shop=("Shop", None, ["shop-site", "shop-api"]))
ONE = doc(shop=("Shop", None, ["shop-site"]))
LED = doc(shop=("Shop", "shop-site", ["shop-api"]))


class Reference(unittest.TestCase):
    def check(self, got, *lines):
        self.assertEqual(said(got), list(lines))

    def test_make(self):
        self.check(card("new", doc(), ONE),
                   "Make project Shop?", "Make", "Starts: Shop is a heading over shop-site, with no lead yet.",
                   "Stays: every tab, session, Assistant and task, as it is.")

    def test_add(self):
        self.check(card("add", ONE, TWO), "Add shop-api to Shop?", "Add", "Starts: shop-api stands under the heading Shop.",
                   "Stays: its tabs, sessions, Assistant and tasks.")
        self.check(card("add", doc(shop=("Shop", "shop-site", [])), LED), "Add shop-api to Shop?", "Add",
                   "Starts: between spaces, the Assistant of shop-api writes to the lead of Shop, and the lead hears the news of its tasks.",
                   "Stays: its tabs, sessions, Assistant and tasks.")

    def test_move(self):
        before = doc(shop=("Shop", "shop-site", []), other=("Other", "notes", ["shop-api"]))
        after = doc(shop=("Shop", "shop-site", ["shop-api"]), other=("Other", "notes", []))
        self.check(card("add", before, after), "Move shop-api to Shop?", "Move",
                   "Starts: between spaces, the Assistant of shop-api writes to the lead of Shop, and the lead hears the news of its tasks.",
                   "Stops: news of its tasks to the lead of Other. shop-api is no longer to write to that lead, unless linked.",
                   "Stays: its tabs, sessions, Assistant and tasks.")

    def test_take_out(self):
        self.check(card("remove", TWO, ONE), "Take shop-api out of Shop?", "Take out", "Stays: its tabs, sessions, Assistant and tasks.",
                   "Goes: the place of shop-api in Shop.")
        self.check(card("remove", LED, doc(shop=("Shop", "shop-site", []))), "Take shop-api out of Shop?", "Take out",
                   "Stays: its tabs, sessions, Assistant and tasks.",
                   "Stops: news of its tasks to the lead of Shop. shop-api is no longer to write to that lead, unless linked.")

    def test_several_spaces_are_named_and_not_called_its(self):                                    # T-SB-105, PC-36
        none = doc(shop=("Shop", None, []))
        c = card("add", none, TWO)
        self.check(c, "Add shop-site and shop-api to Shop?", "Add", "Starts: shop-site and shop-api stand under the heading Shop.",
                   "Stays: their tabs, sessions, Assistants and tasks.")
        self.assertEqual((c["toast"], c["note"]), ("Their tabs and sessions stay as they are.", UNDO))
        before = doc(shop=("Shop", "notes", []), other=("Other", "shop-site", ["shop-api"]))
        c = card("add", before, doc(shop=("Shop", "notes", ["shop-site", "shop-api"])))
        self.check(c, "Move shop-site and shop-api to Shop?", "Move",
                   "Starts: between spaces, the Assistants of shop-site and shop-api write to the lead of Shop, and the lead hears the news of their tasks.",
                   "Stops: shop-site's Assistant is no longer the lead.", "Goes: Other. No space of it is left.",
                   "Stays: their tabs, sessions, Assistants and tasks.")
        self.assertEqual((c["toast"], c["note"]), ("They left Other; their tabs and sessions stay. Other went with its last space.", "Undo brings all of it back."))
        led = doc(shop=("Shop", "shop-site", ["shop-api", "notes"]))
        self.check(card("remove", led, doc(shop=("Shop", "notes", []))), "Take shop-site and shop-api out of Shop?", "Take out",
                   "Stays: their tabs, sessions, Assistants and tasks.", "Stops: shop-site's Assistant is no longer the lead.",
                   "Stops: news of the tasks of shop-api to the lead of Shop. shop-api is no longer to write to that lead, unless linked.",
                   "Starts: notes's Assistant leads Shop: it hears the news of tasks in Shop and can write to the Assistants and workers of its spaces.")

    def test_the_last_space_takes_the_project_with_it(self):                                       # T-SB-106, PC-36
        c = card("remove", ONE, doc())
        self.check(c, "Take shop-site out of Shop?", "Take out", "Stays: its tabs, sessions, Assistant and tasks.", "Goes: Shop. It has no other space.")
        self.assertEqual((c["note"], c["toast"]), ("Undo brings both back.", "Its tabs and sessions stay as they are. Shop went with its last space."))
        c = card("new", doc(other=("Other", "notes", [])), doc(shop=("Shop", None, ["notes"])))
        self.check(c, "Make project Shop?", "Make", "Starts: Shop is a heading over notes, with no lead yet.", "Stops: notes's Assistant is no longer the lead.",
                   "Goes: Other. It has no other space.", "Stays: every tab, session, Assistant and task, as it is.")
        self.assertEqual(c["note"], "Undo brings Other back.")

    def test_the_leads_space_leaves(self):                                                         # T-SB-107, PC-37
        nobody = doc(shop=("Shop", None, ["shop-api"]))
        self.check(card("remove", LED, nobody), "Take shop-site out of Shop?", "Take out", "Stays: its tabs, sessions, Assistant and tasks.",
                   "Stops: its Assistant is no longer the lead, and no one gets the news of tasks in Shop.")
        tab = doc(shop=("Shop", ("tab", "shop-site", "Main"), ["shop-api"]))
        self.assertEqual(said(card("remove", tab, doc(shop=("Shop", "shop-api", []))))[3:], [
            "Stops: its tab Main is no longer the lead.",
            "Starts: shop-api's Assistant leads Shop: it hears the news of tasks in Shop and can write to the Assistants and workers of its spaces."])

    def test_rename(self):
        self.check(card("rename", ONE, doc(shop=("Store", None, ["shop-site"]))), "Rename Shop to Store?", "Rename",
                   "Changes: the name on the project's heading.", "Stays: its spaces, lead, colour and tasks.")

    def test_lead(self):
        hears = "Starts: it hears the news of tasks in Shop and can write to the Assistants and workers of its spaces."
        self.check(card("lead", TWO, LED), "Make shop-site's Assistant the lead?", "Make lead", hears,
                   "Changes: between spaces, shop-api's Assistant writes to the lead. No messages between the project and other spaces, unless linked.",
                   "Stays: tabs, sessions and tasks.")
        self.check(card("lead", LED, doc(shop=("Shop", "shop-api", ["shop-site"]))), "Make shop-api's Assistant the lead?", "Make lead", hears,
                   "Stops: shop-site's Assistant leads no more. Between spaces it writes to the new lead.", "Stays: tabs, sessions and tasks.")
        tab = doc(shop=("Shop", ("tab", "shop-site", "Main"), ["shop-api"]))
        self.assertEqual(card("lead", TWO, tab)["title"], "Make tab Main in shop-site the lead?")
        self.assertIn("the Assistants of shop-site and shop-api write to the lead", card("lead", TWO, tab)["rows"][1][1])
        self.check(card("lead", LED, TWO), "Remove the lead of Shop?", "Remove lead",
                   "Stops: shop-site's Assistant leads no more, and no one gets the news of tasks in Shop.",
                   "Changes: the sessions of its spaces may write to each other, and to and from spaces in no project.",
                   "Stays: Shop, its spaces, tabs, sessions and tasks.")
        self.check(card("lead", LED, LED), "Make shop-site's Assistant the lead?", "Make lead", "Changes: which session in shop-site leads.",
                   "Stays: tabs, sessions and tasks.")

    def test_a_paused_project_hears_news_only_after_resume(self):
        paused = doc(shop=("Shop", "shop-site", []))
        paused.data["projects"]["shop"]["status"] = "paused"
        after = doc(shop=("Shop", "shop-site", ["shop-api"]))
        after.data["projects"]["shop"]["status"] = "paused"
        self.assertEqual(said(card("add", paused, after))[2],
                         "Starts: between spaces, the Assistant of shop-api writes to the lead of Shop, and the lead hears the news of its tasks once News to the lead is on.")
        before = doc(shop=("Shop", None, ["shop-site", "shop-api"]))
        before.data["projects"]["shop"]["status"] = "paused"
        led = doc(shop=("Shop", "shop-site", ["shop-api"]))
        led.data["projects"]["shop"]["status"] = "paused"
        self.assertTrue(said(card("lead", before, led))[2].startswith("Starts: it hears the news of tasks in Shop once News to the lead is on, and can write to"))

    def test_add_of_a_member_with_a_closed_entry_takes_the_entry_out(self):
        before = doc(shop=("Shop", None, ["shop-api"]))
        before.data["names"]["sp" + "9" * 32] = "shop-api"
        before.data["projects"]["shop"]["members"].append("sp" + "9" * 32)
        self.check(card("add", before, doc(shop=("Shop", None, ["shop-api"]))), "Take the closed shop-api out of Shop?", "Take out",
                   "Stays: every open space, as it is.", "Goes: the place of the closed shop-api in Shop.")

    def test_undo_of_a_file_nobody_can_read_still_has_its_button(self):
        self.check(words.undo_whole(), "Undo the last change?", "Undo", "Back: every project, as it was before that change.",
                   "Stays: every tab, session, Assistant and task.")

    def test_pause_and_resume_have_a_toast_and_no_card(self):
        self.assertEqual(card("pause", LED, LED), {"toast": "The lead hears no news until you resume. News that waits now is lost."})
        self.assertEqual(card("resume", LED, LED), {"toast": "The lead hears news again, from now on."})
        self.assertEqual(card("pause", TWO, TWO), {"toast": "Shop has no lead, so there is no news to stop."})

    def test_delete(self):
        c = card("delete", TWO, doc(), None)
        self.check(c, "Delete Shop?", "Delete project", "Stays: shop-site and shop-api, open as plain spaces, with their tabs, sessions, Assistants and tasks.",
                   "Goes: the name, the colour and the message rules of the project.")
        self.assertTrue(c["danger"])
        self.assertEqual(c["note"], "You can undo this from the note that follows, or later from the + button.")
        self.check(card("delete", ONE, doc(), None), "Delete Shop?", "Delete project",
                   "Stays: shop-site, open as a plain space, with its tabs, sessions, Assistant and tasks.", "Goes: the project's name and colour.")
        self.assertIn("the lead's role", card("delete", LED, doc(), None)["rows"][1][1])
        self.assertIn("later from the + button", card("delete", doc(shop=("Shop", None, ["shop-site"]), b=("B", None, ["notes"])),
                                                      doc(b=("B", None, ["notes"])), None)["note"])

    def test_repair_says_no_role_word(self):
        c = card("repair", ONE, doc(shop=("Shop", None, ["shop-api"])), notes=["shop-api: the closed lead and member becomes the open space of that name",
                                                                                "notes (closed) stays as it is: no open space is called \"notes\""])
        self.check(c, "Repair Shop?", "Repair", "Changes: shop-api: the closed space becomes the open space of that name.",
                   "Stays: notes (closed): no open space is called \"notes\".")

    def test_undo_names_the_project_and_the_change(self):                                          # T-SB-102, SB-71
        for before, after, action, key, space, lines in (
                (doc(), ONE, "new", None, None, ["Undo the new project Shop?", "Undo", "Goes: the project Shop; its spaces stay open."]),
                (doc(shop=("Store", None, ["shop-site"])), ONE, "rename", None, None, ["Undo the rename of Shop?", "Undo", 'Back: the name "Store".']),
                (ONE, TWO, "add", None, "shop-api", ["Undo adding shop-api to Shop?", "Undo", "Goes: shop-api from Shop."]),
                (TWO, ONE, "remove", None, "shop-api", ["Undo taking shop-api out of Shop?", "Undo", "Back: shop-api."]),
                (TWO, LED, "lead", None, None, ["Undo the lead change of Shop?", "Undo", "Goes: shop-site's Assistant as the lead of Shop."]),
                (LED, doc(shop=("Shop", "notes", ["shop-api", "shop-site"])), "lead", None, None,
                 ["Undo the lead change of Shop?", "Undo", "Back: its lead, shop-site's Assistant.", "Goes: notes's Assistant as the lead of Shop; notes from Shop."]),
                (TWO, with_(TWO, status="paused"), "pause", None, None, ["Undo the pause of Shop?", "Undo", "Back: its active state."]),
                (LED, with_(LED, status="paused"), "pause", None, None, ["Undo the pause of Shop?", "Undo", "Back: the news of its tasks."]),
                (TWO, with_(TWO, color="teal"), "set", "color", None, ["Undo the change of the colour of Shop?", "Undo", "Back: the automatic colour."]),
                (TWO, doc(), "delete", None, None, ["Bring back Shop?", "Bring back", "Back: its name, its colour, shop-site and shop-api."])):
            with self.subTest(action=action, title=lines[0]):
                self.check(undone(before, after, action, key, space), *(lines + ["Stays: every tab, session, Assistant and task."]))

    def test_undo_of_an_older_versions_change_it_cannot_take_apart(self):
        record = undo.make(ONE, TWO, "add Shop shop-api", "add", None, about="shop")
        c = words.undo(record, "shop", "Shop", undo.called(record, "shop", str, SPACES.name), undo.take_back(TWO, record, ["shop"], SPACES.name), {})
        self.assertEqual(c["title"], "Undo the last change of Shop?")

    def test_undo_says_what_stays_because_it_changed_since(self):
        now = doc(other=("Project B", None, ["shop-api"]))
        c = undone(LED, doc(), "delete", now=now)
        self.check(c, "Bring back Shop?", "Bring back", "Back: its name, its colour and its lead, shop-site's Assistant.",
                   "Stays: shop-api in Project B: it was put there after Shop was deleted.")
        self.assertEqual(c["toast"], "What changed since stays as it is.")

    def test_undo_says_what_becomes_of_the_session_that_led(self):
        led = doc(shop=("Shop", ("tab", "shop-site", "Main"), ["shop-api"]))
        self.assertIn("its lead, tab Main in shop-site", undone(led, doc(), "delete", leads={"shop": "back"})["rows"][0][1])
        c = undone(led, doc(), "delete", leads={"shop": "closed"})
        self.assertNotIn("its lead", c["rows"][0][1])
        self.assertEqual(c["rows"][1], ["Stays", "Shop without a lead: the session that led it is closed. Pick a lead again (Choose a lead… in its menu)."])
        self.assertEqual(c["toast"], "The session that led is closed: pick a lead again.")
        self.assertEqual(undone(led, doc(), "delete", leads={"shop": "unknown"})["note"], "Herdr did not say whether the session that led Shop is still open.")

    def test_no_file_id_or_program_word_reaches_the_card(self):
        for action, before, after, slug in (("new", doc(), ONE, "shop"), ("add", ONE, TWO, "shop"), ("remove", TWO, ONE, "shop"),
                                            ("lead", TWO, LED, "shop"), ("delete", LED, doc(), None), ("undo", LED, doc(), None)):
            c = undone(before, after, "delete") if action == "undo" else card(action, before, after, slug)
            text = " ".join(said(c) + [c["note"] or "", c["toast"]])
            for word in ("projects.json", "notes_dir", "hp ", "lead.md", "member", "role block", "sp1111"):
                self.assertNotIn(word, text, action)


if __name__ == "__main__":
    unittest.main()
