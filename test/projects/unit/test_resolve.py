import copy
import unittest

from hp import resolve, schema
from projects.support import fixtures
from projects.support.fixtures import StubAdapter, AMBER, SITE, INFRA, HOME, MACHINE

LOCAL = lambda: MACHINE


def canon(space, machine=MACHINE):
    return "%s/%s" % (machine, space)


def model(name="star"):
    return schema.load_text(fixtures.project_text(name), lambda: MACHINE).model


def resolver(adapter=None, name="star", mdl=True):
    return resolve.Resolver(adapter or StubAdapter(), LOCAL, model(name) if mdl else None)


def labels_of(name):
    return fixtures.label_fixture(name)


class ByLabelsTests(unittest.TestCase):
    def test_who01_member_assistant_by_labels(self):
        a = resolver().resolve("t1cf").actor
        self.assertEqual((a.kind, a.role, a.project, a.source, a.confidence),
                         ("assistant", "member", "apricot", "labels", "high"))
        self.assertEqual((a.machine, a.space, a.space_name, a.tab, a.terminal),
                         (MACHINE, canon(INFRA), "apricot-infra", "Infra Assistant", "t1cf"))
        self.assertFalse(a.ambiguous)

    def test_who02_lead_by_labels(self):
        a = resolver().resolve("t1v").actor
        self.assertEqual((a.kind, a.role, a.project), ("assistant", "lead", "apricot"))

    def test_who03_home_assistant_synthetic_and_several_homes(self):
        for name in ("star", "two-homes"):
            with self.subTest(name):
                ad = StubAdapter(terminals={"t5h": labels_of("home-assistant")})
                a = resolver(ad, name).resolve("t5h").actor
                self.assertEqual((a.kind, a.role, a.project), ("assistant", "home", None))

    def test_who04_deployer_tab_name_comes_from_herdr_app(self):
        for term in ("t1bn", "t1fr"):
            with self.subTest(term):
                a = resolver().resolve(term).actor
                self.assertEqual((a.kind, a.tab, a.source, a.confidence, a.role),
                                 ("tab", "Deployer", "labels", "high", "member"))
                self.assertEqual(a.space, canon(INFRA))

    def test_who20_plain_shell_in_the_assistant_tab_is_a_tab_without_assistant_kind(self):
        a = resolver().resolve("t1t0").actor
        self.assertEqual((a.kind, a.tab), ("tab", "Infra Assistant"))

    def test_who07_home_agent_is_a_tab(self):
        a = resolver().resolve("t1m1").actor
        self.assertEqual((a.kind, a.tab, a.space_name), ("tab", "Herdr", "Home"))

    def test_who06_worker_has_the_rights_of_its_space_and_no_tab(self):
        ad = StubAdapter(terminals={"t223": labels_of("worker")})
        a = resolver(ad).resolve("t223").actor
        self.assertEqual((a.kind, a.space, a.tab, a.role, a.confidence), ("worker", canon(INFRA), None, "member", "high"))

    def test_who14_remote_terminal_machine_comes_from_the_address_prefix(self):
        a = resolver().resolve("box-east/t1").actor
        self.assertEqual((a.machine, a.space), ("box-east", canon("spc32c2f70bd86e38ed47ade35f4a253a9", "box-east")))
        self.assertEqual(a.tab, "1")

    def test_who13_label_pointing_to_a_space_missing_from_assistants_is_medium(self):
        ad = StubAdapter(terminals={"t7x": labels_of("foreign-space")})
        a = resolver(ad).resolve("t7x").actor
        self.assertEqual((a.kind, a.confidence, a.role), ("assistant", "medium", "none"))

    def test_who08_role_none_without_a_file(self):
        a = resolver(mdl=False).resolve("t1cf").actor
        self.assertEqual((a.role, a.project), ("none", None))


class FallbackTests(unittest.TestCase):
    def test_who04_terminal_with_only_chat_labels_is_found_through_herdr_app(self):
        ad = StubAdapter(terminals={"t1t5": labels_of("chat-only")})
        a = resolver(ad).resolve("t1t5").actor
        self.assertEqual((a.kind, a.space_name, a.tab, a.source, a.confidence),
                         ("tab", "Home", "Herdr", "herdr-app", "high"))

    def test_who05_deployer_without_place_labels_uses_hc_ls_where(self):
        ad = StubAdapter(terminals={"t1bn": labels_of("t1bn-nolabels")})
        a = resolver(ad).resolve("t1bn").actor
        self.assertEqual((a.kind, a.tab, a.space, a.source, a.confidence),
                         ("tab", "Deployer", canon(INFRA), "hc-ls", "medium"))

    def test_who05_ambiguous_names_give_candidates(self):
        app = copy.deepcopy(fixtures.ref("herdr-app-ls.json"))
        twin = copy.deepcopy(app["spaces"][3])
        twin["id"] = "sp" + "2" * 32
        app["spaces"].append(twin)
        ad = StubAdapter(terminals={"t1bn": labels_of("t1bn-nolabels")}, app_ls=app)
        res = resolver(ad).resolve("t1bn")
        self.assertTrue(res.actor.ambiguous)
        self.assertEqual(res.actor.kind, "unknown")
        self.assertEqual(sorted(c.space for c in res.candidates), sorted([canon(INFRA), canon("sp" + "2" * 32)]))

    def test_who08_cwd_only_longest_prefix_wins_and_kind_is_unknown(self):
        hc_ls = {"terminals": [{"address": "t8c", "cwd": "/Users/robin/Code/Acme Vendors/Amber/sub/dir", "state": "live"}]}
        ad = StubAdapter(terminals={"t8c": labels_of("unknown")}, hc_ls=hc_ls)
        a = resolver(ad).resolve("t8c").actor
        self.assertEqual((a.kind, a.confidence, a.source, a.space, a.role),
                         ("unknown", "low", "cwd", canon(AMBER), "unknown"))

    def test_who09_unknown_sender(self):
        ad = StubAdapter(terminals={"t9z": labels_of("unknown")}, hc_ls={"terminals": []})
        res = resolver(ad).resolve("t9z")
        self.assertEqual((res.actor.kind, res.actor.confidence, res.actor.role), ("unknown", "low", "unknown"))
        self.assertEqual(res.candidates, [])

    def test_unknown_terminal_is_an_unknown_sender_not_a_crash(self):
        res = resolver(StubAdapter(hc_ls={"terminals": []})).resolve("t404")
        self.assertEqual(res.actor.kind, "unknown")


class OverrideAndPersonTests(unittest.TestCase):
    def test_who11_no_terminal_means_person(self):
        a = resolver().resolve(None).actor
        self.assertEqual((a.kind, a.role, a.confidence), ("person", "none", "high"))

    def test_who12_hp_as_is_an_assistant_override(self):
        a = resolver().resolve(None, hp_as=INFRA).actor
        self.assertEqual((a.kind, a.space, a.role, a.source, a.confidence), ("assistant", canon(INFRA), "member", "override", "high"))

    def test_who12_terminal_wins_over_hp_as(self):
        a = resolver().resolve("t1v", hp_as=INFRA).actor
        self.assertEqual((a.space, a.source), (canon(AMBER), "labels"))


class HerdrAppUnavailableTests(unittest.TestCase):
    def test_who19_deployer_without_window_and_without_where_is_a_nameless_low_tab(self):
        ad = StubAdapter(fail={"herdr_app_ls", "hc_ls"})
        a = resolver(ad).resolve("t1bn").actor
        self.assertEqual((a.kind, a.tab, a.confidence, a.space), ("tab", None, "low", canon(INFRA)))

    def test_who19_with_where_from_hc_ls_the_name_is_known_at_medium(self):
        ad = StubAdapter(fail={"herdr_app_ls"})
        a = resolver(ad).resolve("t1bn").actor
        self.assertEqual((a.tab, a.confidence, a.source), ("Deployer", "medium", "hc-ls"))

    def test_who19_assistant_is_unaffected(self):
        ad = StubAdapter(fail={"herdr_app_ls", "hc_ls"})
        a = resolver(ad).resolve("t1cf").actor
        self.assertEqual((a.kind, a.confidence, a.role), ("assistant", "high", "member"))


class ShapeTests(unittest.TestCase):
    def test_cli7_json_shape(self):
        d = resolver().resolve("t1cf").actor.to_dict()
        self.assertEqual(d, {
            "terminal": "t1cf", "kind": "assistant", "machine": MACHINE, "space": canon(INFRA),
            "space_name": "apricot-infra", "tab": "Infra Assistant", "project": "apricot", "role": "member",
            "source": "labels", "confidence": "high", "ambiguous": False, "candidates": []})

    def test_who15_double_run_and_shuffled_hc_ls_give_identical_results(self):
        shuffled = copy.deepcopy(fixtures.ref("hc-ls.json"))
        shuffled["terminals"].reverse()
        for term in ("t1bn", "t1cf", "t18h"):
            first = resolver().resolve(term).actor.to_dict()
            self.assertEqual(first, resolver().resolve(term).actor.to_dict())
            self.assertEqual(first, resolver(StubAdapter(hc_ls=shuffled)).resolve(term).actor.to_dict())

    def test_who17_label_fixtures_are_not_flagged_assumed(self):
        import json, os
        folder = os.path.join(fixtures.FIX, "labels")
        for name in (n for n in os.listdir(folder) if n.endswith('.json')):
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                self.assertNotIn("_assumed", json.load(f), name)


if __name__ == "__main__":
    unittest.main()
