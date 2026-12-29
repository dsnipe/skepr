"""SB-83: what the card of a lead says of who may write to whom is what the message rules decide, before the change and after it.
Each case is a project before and after; `before` and `after` are the ways that are open ("a>b"), out of every way between its actors."""
import json
import unittest

from hp import rules, schema, words
from hp.actor import Actor, endpoint_actor
from hp.projectops import Change, Doc, Spaces

M = "vm-demo"
IDS = {"shop-site": "sp" + "1" * 32, "shop-api": "sp" + "2" * 32, "notes": "sp" + "3" * 32, "scratch": "sp" + "4" * 32}
SPACES = Spaces([("%s/%s" % (M, i), n, "/x/" + n) for n, i in IDS.items()])


def doc(lead, members, **more):
    ref = "tab:%s#%s" % (IDS[lead[0]], lead[1]) if isinstance(lead, tuple) else IDS.get(lead)
    project = {"title": "Project A", "members": [IDS[m] for m in members], **({"lead": ref} if ref else {})}
    return Doc({"version": 1, "machine": M, "names": {i: n for n, i in IDS.items()}, "projects": {"project-a": project}, **more}, M)


def actor(who, model):
    """"shop-site": its Assistant; "shop-site#Main": that tab; "shop-site!": a task's worker there."""
    if who.endswith("!"):
        space = "%s/%s" % (M, IDS[who[:-1]])
        role, project = model.role_of(space)
        return Actor("worker", space=space, role=role, project=project, task=True)
    space, _hash, tab = who.partition("#")
    kind = ("tab", "%s/%s" % (M, IDS[space]), tab) if tab else ("space", "%s/%s" % (M, IDS[space]))
    return endpoint_actor(schema.Endpoint(*kind), model)


def may(d, way):
    loaded = schema.load_text(json.dumps(d.data), lambda: M)
    sender, recipient = way.split(">")
    return rules.decide(loaded.model, actor(sender, loaded.model), actor(recipient, loaded.model)).allowed


def rows(before, after):
    return dict(words.card("lead", before, after, Change("x", [], slug="project-a"), SPACES)["rows"])


class LeadWords(unittest.TestCase):
    def open(self, d, ways):
        self.assertEqual({w for w in ways if may(d, w)}, {w for w, yes in ways.items() if yes})

    def test_a_first_lead_closes_the_ways_past_it(self):                                      # a10c
        none, led = doc(None, ["shop-site", "shop-api", "notes"]), doc("shop-site", ["shop-api", "notes"])
        ways = ["shop-api>shop-site", "shop-api>notes", "scratch>shop-api", "shop-api>scratch", "shop-site>scratch", "shop-api#Main>notes", "shop-api#Main>shop-api"]
        self.open(none, dict.fromkeys(ways, True))
        self.open(led, {"shop-site>shop-api": True, "shop-api>shop-site": True, "shop-api>notes": False, "scratch>shop-api": False, "scratch>shop-site": False,
                        "shop-api>scratch": False, "shop-site>scratch": False, "shop-api#Main>shop-site": False, "shop-api#Main>shop-api": True})
        self.assertEqual(rows(none, led), {
            "Starts": "it hears the news of tasks in Project A and can write to the Assistants and workers of its spaces.",
            "Changes": "between spaces, the Assistants of shop-api and notes write to the lead, not to each other. "
                       "No messages between the project and other spaces, unless linked.",
            "Stays": "tabs, sessions and tasks."})
        two = rows(doc(None, ["shop-site", "shop-api"]), doc("shop-site", ["shop-api"]))
        self.assertEqual(two["Changes"], "between spaces, shop-api's Assistant writes to the lead. No messages between the project and other spaces, unless linked.")

    def test_the_lead_writes_to_the_workers_too(self):
        for lead in ("shop-site", ("shop-site", "Main")):
            sender = lead if isinstance(lead, str) else "#".join(lead)
            led = doc(lead, ["shop-api"])
            self.open(led, {sender + ">shop-api": True, sender + ">shop-api!": True, sender + ">shop-site!": True, sender + ">shop-api#Main": False,
                            sender + ">scratch!": False})
            self.assertIn("can write to the Assistants and workers of its spaces.", rows(doc(None, ["shop-site", "shop-api"]), led)["Starts"])
        self.open(doc("shop-api", ["shop-site"]), {"shop-site#Main>shop-api!": False, "shop-site#Main>shop-site!": False})

    def test_the_assistant_beside_a_tab_that_leads_writes_inside_the_space(self):
        led = doc(("shop-site", "Main"), [])
        self.open(led, {"shop-site>shop-site#Main": True})
        self.assertEqual(rows(doc(None, ["shop-site"]), led)["Changes"], "shop-site's Assistant writes to the lead. No messages between the project and other spaces, unless linked.")
        self.assertEqual(rows(doc(("shop-api", "Main"), ["shop-site"]), doc(("shop-site", "Main"), ["shop-api"]))["Changes"],
                         "between spaces, the Assistants of shop-site and shop-api write to the new lead, not to each other.")
        self.assertEqual(rows(doc("shop-api", ["shop-site"]), doc(("shop-site", "Main"), ["shop-api"]))["Changes"], "shop-site's Assistant writes to the new lead.")

    def test_one_space_with_a_lead_is_closed_to_others_too(self):
        led = doc("shop-site", [])
        self.open(led, {"scratch>shop-site": False, "shop-site>scratch": False})
        self.assertEqual(rows(doc(None, ["shop-site"]), led)["Changes"], "no messages between the project and other spaces, unless linked.")

    def test_a_home_space_still_writes_in(self):
        led = doc("shop-site", ["shop-api"], home=[IDS["scratch"]])
        self.open(led, {"scratch>shop-site": True, "scratch>shop-api": True, "notes>shop-api": False})
        self.assertTrue(rows(doc(None, ["shop-site", "shop-api"], home=[IDS["scratch"]]), led)["Changes"].endswith("unless linked (home aside)."))

    def test_an_assistant_that_led_writes_to_the_new_lead(self):                              # a12m
        old, new = doc("shop-site", ["shop-api", "notes"]), doc("shop-api", ["shop-site", "notes"])
        self.open(old, {"shop-site>notes": True, "shop-site>shop-api": True, "notes>shop-api": False})
        self.open(new, {"shop-site>notes": False, "shop-site>shop-api": True, "notes>shop-api": True, "notes>shop-site": False})
        said = rows(old, new)
        self.assertEqual(said["Stops"], "shop-site's Assistant leads no more. Between spaces it writes to the new lead.")
        self.assertEqual(said["Changes"], "between spaces, notes's Assistant writes to the new lead.")
        self.assertNotIn("Changes", rows(doc("shop-site", ["shop-api"]), doc("shop-api", ["shop-site"])))
        tab = doc(("shop-site", "Main"), ["shop-api"])
        self.open(tab, {"shop-site>shop-site#Main": True, "shop-api>shop-site#Main": True, "shop-api>shop-site": False})
        self.assertEqual(rows(doc("shop-site", ["shop-api"]), tab)["Stops"], "shop-site's Assistant leads no more. It writes to the new lead.")

    def test_a_tab_that_led_stays_inside_its_space(self):
        tab, away, here = doc(("shop-site", "Main"), ["shop-api"]), doc("shop-api", ["shop-site"]), doc("shop-site", ["shop-api"])
        self.open(tab, {"shop-site#Main>shop-api": True, "shop-site#Main>shop-site": True})
        self.open(away, {"shop-site#Main>shop-api": False, "shop-site#Main>shop-site": True, "shop-site>shop-api": True})
        self.assertEqual(rows(tab, away)["Stops"], "tab Main in shop-site leads no more. It writes only inside shop-site, not to the new lead, unless linked.")
        self.assertEqual(rows(tab, away)["Changes"], "between spaces, shop-site's Assistant writes to the new lead.")
        self.open(here, {"shop-site#Main>shop-site": True, "shop-site#Main>shop-api": False})
        self.assertEqual(rows(tab, here)["Stops"], "tab Main in shop-site leads no more. It writes inside shop-site, to the new lead too.")
        other = doc(("shop-site", "Review"), ["shop-api"])
        self.open(other, {"shop-site#Main>shop-site#Review": True, "shop-site#Main>shop-api": False})
        self.assertEqual(rows(tab, other)["Stops"], rows(tab, here)["Stops"])

    def test_no_lead_opens_them_again(self):
        led, none = doc("shop-site", ["shop-api", "notes"]), doc(None, ["shop-site", "shop-api", "notes"])
        self.open(none, dict.fromkeys(["shop-api>notes", "shop-api>shop-site", "shop-api#Main>notes", "scratch>shop-api", "shop-api>scratch"], True))
        self.assertEqual(rows(led, none)["Changes"], "the sessions of its spaces may write to each other, and to and from spaces in no project.")

    def test_a_lead_hears_nothing_of_tasks_on_another_machine(self):                          # NEWS-19
        there = "box-east/sp" + "5" * 32
        none, led = doc(None, ["shop-site"]), doc("shop-site", [])
        for d in (none, led):
            d.data["projects"]["project-a"]["members"].append(there)
        self.assertTrue(rows(none, led)["Starts"].startswith("it hears the news of tasks in Project A on this computer and can write to"))
        card = words.card("add", doc("shop-site", []), led, Change("x", [], slug="project-a"), SPACES)
        self.assertIn("the lead hears no news of its tasks, which are on another computer.", card["rows"][0][1])
        known = Spaces([("%s/%s" % (M, IDS["shop-site"]), "shop-site", "/x/shop-site"), (there, "billing", "/x/billing")])
        out = dict(words.card("remove", led, doc("shop-site", []), Change("x", [], slug="project-a"), known)["rows"])
        self.assertEqual(out["Stops"], "billing is no longer to write to the lead of Project A, unless linked.")


if __name__ == "__main__":
    unittest.main()
