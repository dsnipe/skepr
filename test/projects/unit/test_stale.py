"""HP-32 (stale space ids): a project must survive a space that was closed and opened again (PC-24..PC-27).
The pure half: lib/hp/stale.py (what is stale, who the live twin is, the id swap) and the edits in lib/hp/projectops.py."""
import copy
import unittest

from hp import projectops, words, schema, stale
from hp.projectops import Doc, Refused, Spaces

M = "mac-a"
OLD, NEW, OTHER, THIRD, LEAD = "sp" + "1" * 8, "sp" + "2" * 8, "sp" + "3" * 8, "sp" + "4" * 8, "sp" + "5" * 8
OLD2, NEW2 = "sp" + "6" * 8, "sp" + "7" * 8
E_ACUTE = "\N{LATIN SMALL LETTER E WITH ACUTE}"
E_UP = "\N{LATIN CAPITAL LETTER E WITH ACUTE}"
ACUTE = "\N{COMBINING ACUTE ACCENT}"


def doc(project=None, **extra):
    data = {"version": 1, "machine": M, "projects": {"shop": dict({"title": "Shop", "members": [OLD, OTHER]}, **(project or {}))},
            "names": {OLD: "shop-web", OTHER: "shop-api"}}
    data.update(extra)
    return Doc(data, M)


def live(*rows, complete=True):
    """rows: (bare id, name, folder)."""
    return Spaces([("%s/%s" % (M, i), n, f) for i, n, f in rows], local=M, complete=complete)


WINDOW = [(NEW, "shop-web", "/w/web"), (OTHER, "shop-api", "/w/api")]


def only(found):
    assert len(found) == 1, found
    return found[0]


class Detect(unittest.TestCase):
    def test_pc24_a_member_that_is_not_a_live_space_is_stale_and_its_twin_is_the_one_open_space_with_its_name(self):   # T-STL-01
        d = doc()
        s = only(stale.find_stale(d, live(*WINDOW)))
        self.assertEqual((s.project, s.space, s.name, s.roles), ("shop", M + "/" + OLD, "shop-web", ["member"]))
        self.assertEqual((s.candidates, s.target, s.why), ([M + "/" + NEW], M + "/" + NEW, None))

    def test_pc24_nothing_is_stale_when_every_id_is_open(self):                                                      # T-STL-02
        self.assertEqual(stale.find_stale(doc(), live((OLD, "shop-web", None), (OTHER, "shop-api", None))), [])

    def test_pc24_the_lead_and_a_link_end_are_found_too_and_one_id_lists_all_its_roles(self):                       # T-STL-03
        d = doc({"lead": "tab:%s#Main" % OLD, "members": [OTHER], "links": [{"from": "space:%s" % OTHER, "to": "space:%s" % OLD}]})
        s = only(stale.find_stale(d, live(*WINDOW)))
        self.assertEqual(s.roles, ["lead", "link"])

    def test_pc24_no_recorded_name_no_match_or_several_matches_are_reported_and_never_guessed(self):               # T-STL-04
        d = doc()
        del d.data["names"][OLD]
        s = only(stale.find_stale(d, live(*WINDOW)))
        self.assertEqual((s.name, s.candidates, s.target), (None, [], None))
        self.assertIn("no name is recorded", s.why)
        s = only(stale.find_stale(doc(), live((OTHER, "shop-api", None))))
        self.assertEqual((s.candidates, s.target), ([], None))
        self.assertIn('no open space is called "shop-web"', s.why)
        s = only(stale.find_stale(doc(), live(*WINDOW, (THIRD, "shop-web", "/x"))))
        self.assertEqual((len(s.candidates), s.target), (2, None))
        self.assertIn("2 open spaces are called", s.why)

    def test_pc24_the_folder_decides_between_twins_only_when_the_closed_space_has_a_known_folder(self):            # T-STL-05
        window = live(*WINDOW, (THIRD, "shop-web", "/elsewhere"))
        self.assertIsNone(only(stale.find_stale(doc(), window)).target)
        recorded = doc(folders={OLD: "/w/web"})            # HP-39: the folder is recorded in the file (PJ-43), no longer passed in
        found = only(stale.find_stale(recorded, window))
        self.assertEqual((found.target, found.state, found.basis), (M + "/" + NEW, "reopened", "folder"))
        other_place = live((NEW, "shop-web", "/other-place"), (OTHER, "shop-api", None))
        self.assertIsNone(only(stale.find_stale(doc(folders={OLD: "/w/web"}), other_place)).target)

    def test_pc24_names_compare_exactly_after_trimming_and_unicode_normalising_not_by_case(self):                  # T-STL-06
        d = doc()
        d.data["names"][OLD] = " Caf" + E_ACUTE + " "
        s = only(stale.find_stale(d, live((NEW, "Cafe" + ACUTE, None), (OTHER, "shop-api", None))))
        self.assertEqual(s.target, M + "/" + NEW)
        s = only(stale.find_stale(d, live((NEW, "CAF" + E_UP, None), (OTHER, "shop-api", None))))
        self.assertIsNone(s.target)

    def test_pc24_two_closed_entries_that_want_the_same_open_space_are_both_left_alone(self):                      # T-STL-07
        d = doc({"members": [OLD, OLD2]}, names={OLD: "shop-web", OLD2: "shop-web"})
        found = stale.find_stale(d, live((NEW, "shop-web", None)))
        self.assertEqual([f.target for f in found], [None, None])
        self.assertIn("same open space", found[0].why)

    def test_pc24_an_open_space_that_another_project_or_home_holds_is_not_taken(self):                              # T-STL-08
        d = doc()
        d.data["projects"]["other"] = {"title": "Other", "members": [NEW]}
        s = only(stale.find_stale(d, live(*WINDOW), slugs=["shop"]))
        self.assertIsNone(s.target)
        self.assertIn("is in project Other", s.why)
        d = doc()
        d.data["home"] = [NEW]
        self.assertIn("home", only(stale.find_stale(d, live(*WINDOW))).why)

    def test_pc24_the_twin_that_is_already_in_the_same_project_is_a_match_the_closed_entry_just_goes(self):          # T-STL-09
        d = doc({"members": [OLD, NEW]})
        self.assertEqual(only(stale.find_stale(d, live(*WINDOW))).target, M + "/" + NEW)

    def test_pc24_nothing_is_judged_when_the_window_list_is_not_complete_and_other_machines_are_never_stale(self):    # T-STL-10
        self.assertEqual(stale.find_stale(doc(), live(*WINDOW, complete=False)), [])
        self.assertEqual(stale.find_stale(doc(), live()), [])                         # a window with no space at all: nothing to judge by
        d = doc({"members": ["far/" + OLD, OTHER]})
        self.assertEqual(stale.find_stale(d, live(*WINDOW)), [])

    def test_pc24_slugs_pick_the_projects_looked_at(self):                                                           # T-STL-11
        d = doc()
        d.data["projects"]["two"] = {"title": "Two", "members": [OLD2, THIRD]}
        d.data["names"][OLD2] = "x"
        self.assertEqual({s.project for s in stale.find_stale(d, live(*WINDOW))}, {"shop", "two"})
        self.assertEqual({s.project for s in stale.find_stale(d, live(*WINDOW), slugs=["two"])}, {"two"})

    def test_pc24_a_bare_id_and_a_prefixed_one_are_the_same_space(self):                                              # T-STL-12
        d = doc({"members": [M + "/" + OLD, OTHER]})
        self.assertEqual(only(stale.find_stale(d, live(*WINDOW))).space, M + "/" + OLD)


class Identity(unittest.TestCase):
    """HP-39: the entries carry the state, the three words and the basis of the match (PJ-44, T-ID-30..)."""

    def test_pj44_with_a_recorded_folder_the_entry_is_reopened_without_one_it_is_closed_with_a_name_only_offer(self):   # T-ID-30
        s = only(stale.find_stale(doc(folders={OLD: "/w/web"}), live(*WINDOW)))
        self.assertEqual((s.state, s.word, s.basis, s.twin), ("reopened", "reopened", "folder", M + "/" + NEW))
        s = only(stale.find_stale(doc(), live(*WINDOW)))
        self.assertEqual((s.state, s.word, s.basis, s.twin, s.target), ("closed", "closed", "name", None, M + "/" + NEW))

    def test_pj44_another_machine_and_an_unreadable_list_are_unknown_and_only_listed_when_asked_for(self):               # T-ID-31
        d = doc({"members": ["far/" + OLD, OTHER]})
        self.assertEqual(stale.find_stale(d, live(*WINDOW)), [])
        s = only(stale.find_stale(d, live(*WINDOW), with_unknown=True))
        self.assertEqual((s.state, s.word), ("unknown", "away"))
        s = only(stale.find_stale(doc(), live(*WINDOW, complete=False), with_unknown=True))
        self.assertEqual((s.state, s.word), ("unknown", "cannot tell"))

    def test_pj44_a_name_only_offer_of_another_entry_does_not_veto_a_match_by_folder(self):                              # T-ID-33
        d = doc(folders={OLD: "/w/web"})
        d.data["projects"]["other"] = {"title": "Other", "members": [OLD2, THIRD]}
        d.data["names"][OLD2] = "shop-web"
        found = {s.project: s for s in stale.find_stale(d, live(*WINDOW, (THIRD, "elsewhere", None)))}
        self.assertEqual((found["shop"].state, found["shop"].target), ("reopened", M + "/" + NEW))
        self.assertEqual((found["other"].state, found["other"].target), ("closed", None))

    def test_pj44_two_open_spaces_of_the_recorded_name_and_folder_are_ambiguous(self):                                  # T-ID-32
        s = only(stale.find_stale(doc(folders={OLD: "/w/web"}), live(*WINDOW, (THIRD, "shop-web", "/w/web"))))
        self.assertEqual((s.state, s.word, s.target), ("ambiguous", "ambiguous", None))
        self.assertIn("2 open spaces are called", s.why)


class Replace(unittest.TestCase):
    def swap(self, d):
        return stale.replace(d, "shop", M + "/" + OLD, M + "/" + NEW, "shop-web")

    def test_pc25_a_member_keeps_its_place_and_the_names_entry_follows(self):                                         # T-STL-20
        d = doc()
        self.assertEqual(self.swap(d), ["member"])
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, OTHER])
        self.assertEqual(d.data["names"], {NEW: "shop-web", OTHER: "shop-api"})

    def test_pc25_a_tab_lead_a_space_lead_and_every_link_end_are_swapped_keeping_the_tab_name(self):                  # T-STL-21
        d = doc({"lead": "tab:%s#Main Tab" % OLD, "members": [OTHER],
                 "links": [{"from": "tab:%s#Main Tab" % OLD, "to": "space:%s" % OTHER}, {"from": "space:%s" % OTHER, "to": "space:%s" % OLD, "note": "x"}]})
        self.assertEqual(self.swap(d), ["lead", "link"])
        p = d.data["projects"]["shop"]
        self.assertEqual(p["lead"], "tab:%s#Main Tab" % NEW)
        self.assertEqual((p["links"][0]["from"], p["links"][1]["to"], p["links"][1]["note"]), ("tab:%s#Main Tab" % NEW, "space:" + NEW, "x"))
        d = doc({"lead": OLD, "members": [OTHER]})
        self.swap(d)
        self.assertEqual(d.data["projects"]["shop"]["lead"], NEW)

    def test_pc25_a_twin_already_in_the_project_replaces_the_entry_by_dropping_it_and_a_lead_is_not_also_a_member(self):   # T-STL-22
        d = doc({"members": [OLD, NEW, OTHER]})
        self.swap(d)
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, OTHER])
        d = doc({"lead": OLD, "members": [NEW, OTHER]})
        self.swap(d)
        self.assertEqual((d.data["projects"]["shop"]["lead"], d.data["projects"]["shop"]["members"]), (NEW, [OTHER]))

    def test_pc25_prefixed_refs_stay_prefixed_and_a_names_key_in_either_form_is_replaced(self):                       # T-STL-23
        d = doc({"members": [M + "/" + OLD, M + "/" + OTHER]}, names={M + "/" + OLD: "shop-web", M + "/" + OTHER: "shop-api"})
        self.swap(d)
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, M + "/" + OTHER])
        self.assertEqual(d.data["names"], {NEW: "shop-web", M + "/" + OTHER: "shop-api"})

    def test_pc25_the_old_names_entry_stays_while_another_project_still_points_at_it(self):                           # T-STL-24
        d = doc()
        d.data["projects"]["two"] = {"title": "Two", "members": [THIRD], "links": [{"from": "space:%s" % THIRD, "to": "space:%s" % OLD}]}
        self.swap(d)
        self.assertIn(OLD, d.data["names"])

    def test_pc25_the_result_is_a_valid_file(self):                                                                    # T-STL-25
        d = doc({"lead": OLD, "members": [OTHER]})
        self.swap(d)
        self.assertEqual(schema.load_text(projectops.dumps(d.data), lambda: M).status, "ok")


class Edits(unittest.TestCase):
    def test_pc25_repair_replaces_each_matched_entry_and_names_what_it_leaves(self):                                   # T-STL-30
        d = doc({"members": [OLD, OLD2, OTHER]}, names={OLD: "shop-web", OLD2: "gone", OTHER: "shop-api"})
        spaces = live(*WINDOW)
        change = projectops.op_repair(d, spaces, stale.find_stale(d, spaces), "shop")
        self.assertTrue(change.changed)
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, OLD2, OTHER])
        text = "\n".join(change.notes)
        self.assertIn("shop-web", text)
        self.assertIn("(folder /w/web; same name, folder not recorded)", text)   # HP-39: the person sees on what the twin was found
        self.assertIn("stays as it is", text)
        self.assertIn('no open space is called "gone"', text)

    def test_pc25_repair_with_nothing_to_replace_changes_nothing(self):                                                  # T-STL-31
        d = doc()
        before = copy.deepcopy(d.data)
        spaces = live((OLD, "shop-web", None), (OTHER, "shop-api", None))
        change = projectops.op_repair(d, spaces, stale.find_stale(d, spaces), "shop")
        self.assertFalse(change.changed)
        self.assertEqual(d.data, before)

    def test_pc26_add_of_a_reopened_space_replaces_the_closed_entry_of_that_name_and_does_not_duplicate_it(self):         # T-STL-40
        d = doc()
        spaces = live(*WINDOW)
        change = projectops.op_add(d, spaces, "shop", [M + "/" + NEW])
        self.assertTrue(change.changed)
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, OTHER])
        self.assertIn("replaces the closed", " ".join(change.notes))

    def test_pc26_add_when_the_twin_is_already_a_member_still_drops_the_closed_entry(self):                                # T-STL-41
        d = doc({"members": [OLD, NEW, OTHER]})
        change = projectops.op_add(d, live(*WINDOW), "shop", [M + "/" + NEW])
        self.assertTrue(change.changed)
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, OTHER])

    def test_pc26_add_of_a_space_no_closed_entry_matches_is_the_old_add(self):                                              # T-STL-42
        d = doc()
        change = projectops.op_add(d, live(*WINDOW, (THIRD, "docs", None)), "shop", [M + "/" + THIRD])
        self.assertEqual(d.data["projects"]["shop"]["members"], [OLD, OTHER, THIRD])
        self.assertEqual(change.notes, [])

    def test_pc26_two_closed_entries_of_one_name_are_not_guessed_between(self):                                              # T-STL-43
        d = doc({"members": [OLD, OLD2, OTHER]}, names={OLD: "shop-web", OLD2: "shop-web", OTHER: "shop-api"})
        change = projectops.op_add(d, live(*WINDOW), "shop", [M + "/" + NEW])
        self.assertEqual(d.data["projects"]["shop"]["members"], [OLD, OLD2, OTHER, NEW])
        self.assertIn("closed", " ".join(change.notes))

    def test_pc26_two_spaces_of_one_name_take_one_closed_entry_and_neither_is_lost(self):                                    # T-STL-44
        d = doc()
        d.data["projects"]["docs"] = {"title": "Docs", "members": [THIRD]}
        window = live((OTHER, "shop-api", None), (NEW, "shop-web", None), (THIRD, "shop-web", None))
        projectops.op_add(d, window, "shop", [M + "/" + NEW, M + "/" + THIRD])
        self.assertEqual(d.data["projects"]["shop"]["members"], [NEW, OTHER, THIRD])
        self.assertNotIn("docs", d.data["projects"])

    def test_pc37_a_next_lead_whose_name_another_space_has_is_offered_by_its_id(self):                                       # T-STL-45
        d = doc({"lead": OTHER, "members": [NEW, THIRD]})
        window = live((OTHER, "shop-api", None), (NEW, "shop-web", "/w/web"), (THIRD, "shop-web", "/w/old"))
        with self.assertRaises(projectops.Asks) as e:
            projectops.op_remove(d, window, "shop", ["shop-api"])
        asked = words.next_lead(d, e.exception.lost, window)["choices"][1:]
        self.assertEqual([c["label"] for c in asked], ["shop-web (/w/web)'s Assistant", "shop-web (/w/old)'s Assistant"])
        self.assertEqual([window.find(c["space"]) for c in asked], [M + "/" + NEW, M + "/" + THIRD])

    def test_pc26_remove_takes_a_closed_entry_out_by_its_recorded_name_and_says_closed_space(self):                         # T-STL-50
        d = doc()
        change = projectops.op_remove(d, live((OTHER, "shop-api", None)), "shop", ["shop-web"])
        self.assertIn("closed space", change.headline + " ".join(change.notes))
        self.assertEqual(d.data["projects"]["shop"]["members"], [OTHER])
        self.assertNotIn(OLD, d.data["names"])

    def test_pc26_remove_prefers_the_open_member_of_that_name_then_the_closed_one(self):                                    # T-STL-51
        d = doc({"members": [OLD, NEW, OTHER]}, names={OLD: "shop-web", NEW: "shop-web", OTHER: "shop-api"})
        projectops.op_remove(d, live(*WINDOW), "shop", ["shop-web"])
        self.assertEqual(d.data["projects"]["shop"]["members"], [OLD, OTHER])
        d = doc({"members": [OLD, OTHER]})
        projectops.op_remove(d, live(*WINDOW), "shop", ["shop-web"])           # the open twin is not in the project: the closed entry goes
        self.assertEqual(d.data["projects"]["shop"]["members"], [OTHER])

    def test_pc26_remove_of_a_name_that_nothing_in_the_project_has_is_the_old_refusal(self):                                 # T-STL-52
        for window in (live((OTHER, "shop-api", None)), live(*WINDOW, (THIRD, "docs", None))):
            with self.assertRaises(Refused) as e:
                projectops.op_remove(doc(), window, "shop", ["docs"])
            self.assertTrue("No space called" in str(e.exception) or "is not in" in str(e.exception))

    def test_pc26_two_closed_entries_of_that_name_are_ambiguous(self):                                                       # T-STL-53
        d = doc({"members": [OLD, OLD2, OTHER]}, names={OLD: "shop-web", OLD2: "shop-web", OTHER: "shop-api"})
        with self.assertRaises(Refused) as e:
            projectops.op_remove(d, live((OTHER, "shop-api", None)), "shop", ["shop-web"])
        self.assertIn("2 closed", str(e.exception))

    def test_pc26_a_closed_leads_space_asks_who_leads_next_like_an_open_one(self):                                             # T-STL-54
        d = doc({"lead": OLD, "members": [OTHER]})
        window = live((OTHER, "shop-api", None))
        with self.assertRaises(projectops.Asks):
            projectops.op_remove(d, window, "shop", ["shop-web"])
        projectops.op_remove(d, window, "shop", ["shop-web"], projectops.NOBODY)
        self.assertEqual(d.data["projects"]["shop"].get("lead"), None)
        self.assertEqual(d.data["projects"]["shop"]["members"], [OTHER])


if __name__ == "__main__":
    unittest.main()
