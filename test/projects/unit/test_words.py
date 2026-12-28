"""SB-69: the words of the confirm card for every action (lib/hp/words.py), as reference texts: what a person reads."""
import unittest

from hp import words
from hp.projectops import Change, Doc, Spaces

IDS = {"shop-site": "sp" + "1" * 32, "shop-api": "sp" + "2" * 32, "notes": "sp" + "3" * 32}
SPACES = Spaces([("m/" + i, n, "/x/" + n) for n, i in IDS.items()])
UNDO = 'You can undo this with "Undo the last change" in a project\'s menu.'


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

    def test_rename(self):
        self.check(card("rename", ONE, doc(shop=("Store", None, ["shop-site"]))), "Rename Shop to Store?", "Rename",
                   "Changes: the name on the project's heading.", "Stays: its spaces, lead, colour and tasks.")

    def test_lead(self):
        hears = "Starts: it can write to the Assistants and workers of the spaces of Shop, and hears the news of their tasks."
        self.check(card("lead", TWO, LED), "Make shop-site's Assistant the lead?", "Make lead", hears,
                   "Changes: between spaces, the Assistant of shop-api writes to the lead. Spaces outside the project are not to write in, unless linked.",
                   "Stays: tabs, sessions and tasks.")
        self.check(card("lead", LED, doc(shop=("Shop", "shop-api", ["shop-site"]))), "Make shop-api's Assistant the lead?", "Make lead", hears,
                   "Stops: shop-site's Assistant leads no more. Between spaces it writes to the new lead.", "Stays: tabs, sessions and tasks.")
        tab = doc(shop=("Shop", ("tab", "shop-site", "Main"), ["shop-api"]))
        self.assertEqual(card("lead", TWO, tab)["title"], "Make tab Main in shop-site the lead?")
        self.assertIn("the Assistants of shop-site and shop-api write to the lead", card("lead", TWO, tab)["rows"][1][1])
        self.check(card("lead", LED, TWO), "Remove the lead of Shop?", "Remove lead",
                   "Stops: shop-site's Assistant leads no more, and no one gets the news of tasks in Shop.",
                   "Stays: Shop, its spaces, tabs, sessions and tasks.")
        self.check(card("lead", LED, LED), "Make shop-site's Assistant the lead?", "Make lead", "Changes: which session in shop-site leads.",
                   "Stays: tabs, sessions and tasks.")

    def test_a_paused_project_hears_news_only_after_resume(self):
        paused = doc(shop=("Shop", "shop-site", []))
        paused.data["projects"]["shop"]["status"] = "paused"
        after = doc(shop=("Shop", "shop-site", ["shop-api"]))
        after.data["projects"]["shop"]["status"] = "paused"
        self.assertEqual(said(card("add", paused, after))[2],
                         "Starts: between spaces, the Assistant of shop-api writes to the lead of Shop, and the lead hears the news of its tasks once you resume.")
        before = doc(shop=("Shop", None, ["shop-site", "shop-api"]))
        before.data["projects"]["shop"]["status"] = "paused"
        led = doc(shop=("Shop", "shop-site", ["shop-api"]))
        led.data["projects"]["shop"]["status"] = "paused"
        self.assertTrue(said(card("lead", before, led))[2].endswith("and hears the news of their tasks once you resume."))

    def test_add_of_a_member_with_a_closed_entry_takes_the_entry_out(self):
        before = doc(shop=("Shop", None, ["shop-api"]))
        before.data["names"]["sp" + "9" * 32] = "shop-api"
        before.data["projects"]["shop"]["members"].append("sp" + "9" * 32)
        self.check(card("add", before, doc(shop=("Shop", None, ["shop-api"]))), "Take the closed shop-api out of Shop?", "Take out",
                   "Stays: every open space, as it is.", "Goes: the place of the closed shop-api in Shop.")

    def test_undo_of_a_file_nobody_can_read_still_has_its_button(self):
        for broken in (Doc({"projects": {"shop": "x"}}, "m"), Doc([], "m"), Doc({"projects": {"shop": {"lead": "tab:x"}}}, "m"), None):
            c = card("undo", broken, TWO, None)
            self.assertEqual((c["title"], c["button"]), ("Undo the last change?", "Undo"), broken and broken.data)

    def test_pause_and_resume_have_a_toast_and_no_card(self):
        self.assertEqual(card("pause", LED, LED), {"toast": "The lead hears no news until you resume. News that waits now is lost."})
        self.assertEqual(card("resume", LED, LED), {"toast": "The lead hears news again, from now on."})
        self.assertEqual(card("pause", TWO, TWO), {"toast": "Shop has no lead, so there is no news to stop."})

    def test_delete(self):
        c = card("delete", TWO, doc(), None)
        self.check(c, "Delete Shop?", "Delete project", "Stays: shop-site and shop-api, open as plain spaces, with their tabs, sessions, Assistants and tasks.",
                   "Goes: the name, the colour and the message rules of the project.")
        self.assertTrue(c["danger"])
        self.assertEqual(c["note"], "You can undo this from the note that follows.")
        self.check(card("delete", ONE, doc(), None), "Delete Shop?", "Delete project",
                   "Stays: shop-site, open as a plain space, with its tabs, sessions, Assistant and tasks.", "Goes: the project's name and colour.")
        self.assertIn("the lead's role", card("delete", LED, doc(), None)["rows"][1][1])
        self.assertIn("another project's menu", card("delete", doc(shop=("Shop", None, ["shop-site"]), b=("B", None, ["notes"])),
                                                   doc(b=("B", None, ["notes"])), None)["note"])

    def test_repair_says_no_role_word(self):
        c = card("repair", ONE, doc(shop=("Shop", None, ["shop-api"])), notes=["shop-api: the closed lead and member becomes the open space of that name",
                                                                                "notes (closed) stays as it is: no open space is called \"notes\""])
        self.check(c, "Repair Shop?", "Repair", "Changes: shop-api: the closed space becomes the open space of that name.",
                   "Stays: notes (closed): no open space is called \"notes\".")

    def test_undo(self):
        self.check(card("undo", doc(shop=("Store", None, ["shop-site"])), TWO, None), "Undo the last change?", "Undo",
                   "Changes: Store is called Shop again. Store: shop-api comes back.", "Stays: every tab, session, Assistant and task.")
        self.check(card("undo", ONE, doc(), None), "Undo the last change?", "Undo", "Changes: Shop goes; its spaces stay open.",
                   "Stays: every tab, session, Assistant and task.")

    def test_no_backup_no_undo_is_promised(self):
        self.assertIsNone(card("new", doc(), ONE, undoable=False)["note"])

    def test_no_file_id_or_program_word_reaches_the_card(self):
        for action, before, after, slug in (("new", doc(), ONE, "shop"), ("add", ONE, TWO, "shop"), ("remove", TWO, ONE, "shop"),
                                            ("lead", TWO, LED, "shop"), ("delete", LED, doc(), None), ("undo", ONE, TWO, None)):
            c = card(action, before, after, slug)
            text = " ".join(said(c) + [c["note"] or "", c["toast"]])
            for word in ("projects.json", "notes_dir", "hp ", "lead.md", "member", "role block", "sp1111"):
                self.assertNotIn(word, text, action)


if __name__ == "__main__":
    unittest.main()
