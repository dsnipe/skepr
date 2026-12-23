"""HP-40 (space identity, step I2): the resolver applies the alias
once, so a terminal in a space that was closed and opened again keeps the role of the recorded id (WHO-18); the cost gate adds no
outside call (WHO-19); `live_of` is the other direction (WHO-20). In-process, on the stub adapter and the captured fixtures."""
import copy
import json
import unittest

from hp import resolve, schema
from projects.support import fixtures
from projects.support.fixtures import StubAdapter, AMBER, SITE, INFRA, MACHINE

DEAD = "sp" + "9" * 32                  # the id the space called apricot-site had before it was closed and opened again; SITE is its new id
SITE_NAME, SITE_FOLDER = "apricot-site", "/Users/robin/Code/Acme Vendors/apricot-site"
INFRA_FOLDER = "/Users/robin/Code/Acme Vendors/apricot-infra"


def canon(space, machine=MACHINE):
    return "%s/%s" % (machine, space)


def model(folders=True, mutate=None):
    """The star project with the member SITE recorded under its old id DEAD."""
    data = fixtures.project_data("star")
    data["projects"]["apricot"]["members"] = [DEAD, INFRA]
    data["names"] = dict(data["names"], **{DEAD: SITE_NAME})
    del data["names"][SITE]
    if folders:
        data["folders"] = {DEAD: SITE_FOLDER, INFRA: INFRA_FOLDER}
    if mutate:
        mutate(data)
    return schema.load_text(json.dumps(data), lambda: MACHINE).model


def resolver(adapter=None, mdl=None):
    return resolve.Resolver(adapter or StubAdapter(), lambda: MACHINE, mdl or model())


def app_with(*extra, drop=()):
    app = copy.deepcopy(fixtures.ref("herdr-app-ls.json"))
    app["spaces"] = [s for s in app["spaces"] if s["id"] not in drop] + list(extra)
    return app


def twin(space_id, name=SITE_NAME, folder=SITE_FOLDER):
    return {"id": space_id, "name": name, "folder": folder, "tabs": []}


class Alias(unittest.TestCase):
    def test_who18_an_assistant_of_a_reopened_space_has_the_recorded_role(self):                       # T-RI-01
        a = resolver().resolve("t18h").actor
        self.assertEqual((a.kind, a.role, a.project, a.space), ("assistant", "member", "apricot", canon(DEAD)))
        self.assertEqual((a.live_space, a.confidence, a.unidentified), (canon(SITE), "high", False))
        self.assertEqual(a.space_name, SITE_NAME)

    def test_who18_a_tab_of_a_reopened_space_is_in_the_recorded_space_too(self):                       # T-RI-02
        a = resolver().resolve("t212").actor
        self.assertEqual((a.kind, a.space, a.live_space, a.role, a.project), ("tab", canon(DEAD), canon(SITE), "member", "apricot"))

    def test_who18_a_worker_of_a_reopened_space_is_in_the_recorded_space(self):                          # T-RI-03
        ad = StubAdapter(terminals={"tw1": {"herdr.task.space": SITE}})
        a = resolver(ad).resolve("tw1").actor
        self.assertEqual((a.kind, a.space, a.role), ("worker", canon(DEAD), "member"))

    def test_who18_a_space_that_is_recorded_under_its_live_id_is_unchanged(self):                       # T-RI-04
        a = resolver().resolve("t1cf").actor
        self.assertEqual((a.space, a.live_space, a.role), (canon(INFRA), None, "member"))
        a = resolver().resolve("t1v").actor
        self.assertEqual((a.space, a.live_space, a.role), (canon(AMBER), None, "lead"))

    def test_who18_a_space_no_recorded_name_matches_is_unchanged(self):                                 # T-RI-05
        a = resolver().resolve("t229").actor
        self.assertEqual((a.role, a.project, a.live_space), ("none", None, None))

    def test_who18_a_file_without_folders_never_aliases(self):                                          # T-RI-06
        a = resolver(mdl=model(folders=False)).resolve("t18h").actor
        self.assertEqual((a.role, a.space, a.live_space, a.unidentified), ("none", canon(SITE), None, False))

    def test_who18_another_folder_is_another_space(self):                                               # T-RI-07
        def moved(data):
            data["folders"][DEAD] = "/somewhere/else"
        a = resolver(mdl=model(mutate=moved)).resolve("t18h").actor
        self.assertEqual((a.role, a.space), ("none", canon(SITE)))

    def test_who18_two_open_spaces_of_the_name_and_folder_are_outsiders(self):                          # T-RI-08
        ad = StubAdapter(app_ls=app_with(twin("sp" + "7" * 32)))
        for terminal in ("t18h",):
            a = resolver(ad).resolve(terminal).actor
            self.assertEqual((a.role, a.project, a.live_space, a.unidentified), ("none", None, None, False))

    def test_who18_a_namesake_that_a_project_holds_under_its_own_id_is_not_aliased(self):               # T-RI-09
        def both(data):                      # the same name and folder are recorded for a live space of another project
            data["projects"]["other"] = {"title": "Other", "members": [SITE]}
        a = resolver(mdl=model(mutate=both)).resolve("t18h").actor
        self.assertEqual((a.space, a.live_space), (canon(SITE), None))

    def test_who18_the_alias_works_for_the_lead_too(self):                                              # T-RI-10
        def lead_reopened(data):
            data["projects"]["apricot"]["lead"] = DEAD
            data["projects"]["apricot"]["members"] = [INFRA]
            data["names"][DEAD] = SITE_NAME
            data["folders"] = {DEAD: SITE_FOLDER, INFRA: INFRA_FOLDER}
        a = resolver(mdl=model(mutate=lead_reopened)).resolve("t18h").actor
        self.assertEqual((a.role, a.project, a.space), ("lead", "apricot", canon(DEAD)))

    def test_who18_a_machine_id_in_hp_as_is_aliased_too(self):                                          # T-RI-11
        found = resolver().resolve(None, hp_as=canon(SITE)).actor
        self.assertEqual((found.space, found.role), (canon(DEAD), "member"))

    def test_who18_an_unreadable_list_makes_the_caller_unidentified_not_an_outsider(self):               # T-RI-12
        ad = StubAdapter(fail={"herdr_app_ls"})
        a = resolver(ad).resolve("t18h").actor
        self.assertTrue(a.unidentified, a)
        self.assertEqual(a.confidence, "low")

    def test_who18_an_unreadable_list_does_not_touch_a_live_member(self):                              # T-RI-13
        ad = StubAdapter(fail={"herdr_app_ls"})
        a = resolver(ad).resolve("t1cf").actor
        self.assertEqual((a.role, a.unidentified), ("member", False))

    def test_who18_an_empty_list_is_cannot_tell_too(self):                                              # T-RI-14
        ad = StubAdapter(app_ls={"spaces": []})
        a = resolver(ad).resolve("t18h").actor
        self.assertTrue(a.unidentified, a)


class Gate(unittest.TestCase):
    def ask(self, terminal, mdl=None, **kw):
        ad = StubAdapter(**kw)
        found = resolver(ad, mdl).resolve(terminal).actor
        return found, ad.calls

    def test_who19_a_live_recorded_space_and_an_outsider_and_a_reopened_space_make_the_same_calls(self):    # T-RI-20
        _a, live = self.ask("t1cf")
        _b, outsider = self.ask("t229")
        _c, reopened = self.ask("t18h")
        for calls in (live, outsider, reopened):
            self.assertEqual(calls.count("herdr_app_ls"), 1, calls)
            self.assertNotIn("hc_ls", calls)
        self.assertEqual(reopened.count("assistants"), live.count("assistants"))

    def test_who19_the_rule_asks_nothing_when_the_caller_is_not_a_namesake(self):                           # T-RI-21
        base = StubAdapter()
        resolve.Resolver(base, lambda: MACHINE, None).resolve("t229")          # no file: no rule at all
        _a, with_file = self.ask("t229")
        self.assertEqual(sorted(base.calls), sorted(with_file))

    def test_who19_identity_reads_the_window_only_and_never_asks_the_assistants_directory(self):             # T-RI-22
        ad = StubAdapter()
        r = resolver(ad)
        r.identity()
        self.assertEqual(ad.calls, ["core_name", "herdr_app_ls"] if "core_name" in ad.calls else ["herdr_app_ls"])

    def test_who19_the_machine_list_is_asked_only_when_a_recorded_id_is_on_another_machine(self):            # T-RI-23
        ad = StubAdapter()
        resolver(ad).identity()
        self.assertNotIn("hc_ls", ad.calls)

        def remote(data):
            data["projects"]["apricot"]["members"].append("box-east/spc32c2f70bd86e38ed47ade35f4a253a9")
            data["names"]["box-east/spc32c2f70bd86e38ed47ade35f4a253a9"] = "demo-verify"
        ad = StubAdapter()
        resolver(ad, model(mutate=remote)).identity()
        self.assertEqual(ad.calls.count("hc_ls"), 1)

    def test_who19_live_of_a_space_the_window_lists_asks_no_machine_list(self):                                # T-RI-25
        def remote(data):
            data["projects"]["apricot"]["members"].append("box-east/spc32c2f70bd86e38ed47ade35f4a253a9")
        ad = StubAdapter()
        r = resolver(ad, model(mutate=remote))
        self.assertEqual(r.live_of(canon(INFRA)), canon(INFRA))
        self.assertNotIn("hc_ls", ad.calls)

    def test_who19_a_hook_with_no_file_makes_no_identity_call(self):                                        # T-RI-24
        ad = StubAdapter()
        resolve.Resolver(ad, lambda: MACHINE, None).resolve("t18h")
        self.assertNotIn("hc_ls", ad.calls)


class LiveOf(unittest.TestCase):
    def test_who20_live_of_gives_the_space_a_recorded_id_is_now(self):                                  # T-RI-30
        r = resolver()
        self.assertEqual(r.live_of(canon(DEAD)), canon(SITE))
        self.assertEqual(r.live_of(canon(INFRA)), canon(INFRA))
        self.assertEqual(r.live_of(canon("sp1234")), canon("sp1234"))

    def test_who20_live_of_a_closed_or_ambiguous_id_is_the_id_itself(self):                              # T-RI-31
        r = resolver(StubAdapter(app_ls=app_with(drop=(SITE,))))
        self.assertEqual(r.live_of(canon(DEAD)), canon(DEAD))
        r = resolver(StubAdapter(app_ls=app_with(twin("sp" + "7" * 32))))
        self.assertEqual(r.live_of(canon(DEAD)), canon(DEAD))

    def test_who20_recorded_of_is_the_other_direction(self):                                            # T-RI-32
        r = resolver()
        self.assertEqual(r.recorded_of(canon(SITE), SITE_NAME), canon(DEAD))
        self.assertEqual(r.recorded_of(canon(INFRA), "apricot-infra"), canon(INFRA))
        self.assertEqual(r.recorded_of(canon("sp1234"), "nothing"), canon("sp1234"))

    def test_who20_the_readers_take_a_recorded_id_and_answer_for_the_live_space(self):                  # T-RI-33
        r = resolver()
        self.assertEqual(r.folders_of(canon(DEAD)), [SITE_FOLDER])
        self.assertEqual(r.space_name_of(canon(DEAD)), SITE_NAME)
        tabs = r.tabs_of_space(canon(DEAD))
        self.assertIn("AP Site Assistant", [name for name, _t in tabs])
        self.assertEqual(r.agent_terminals_of(canon(DEAD), "AP Site Assistant"), ["t18h"])
        from hp.actor import Actor
        self.assertEqual(r.terminals_of(Actor("tab", space=canon(DEAD), tab="AP Site Assistant")), ["t18h"])
        self.assertEqual(r.terminals_of(Actor("assistant", space=canon(DEAD))), ["t18h"])

    def test_who20_a_closed_member_has_no_folders(self):                                                  # T-RI-34
        r = resolver(StubAdapter(app_ls=app_with(drop=(SITE,)), assistants=[]))
        self.assertEqual(r.folders_of(canon(DEAD)), [])


class Home(unittest.TestCase):
    DEAD_HOME = "sp" + "6" * 32

    def home_model(self, folders=True):
        data = fixtures.project_data("star")
        data["home"] = [self.DEAD_HOME]
        data["names"] = {k: v for k, v in data["names"].items() if k != fixtures.HOME}
        data["names"][self.DEAD_HOME] = "herdr-projects"
        if folders:
            data["folders"] = {self.DEAD_HOME: "/Users/robin/Code/herdr-projects"}
        return schema.load_text(json.dumps(data), lambda: MACHINE).model

    def test_who18_a_reopened_home_space_keeps_its_home_role_when_its_folder_is_recorded(self):             # T-RI-71
        a = resolver(mdl=self.home_model()).resolve("t229").actor
        self.assertEqual((a.role, a.space, a.live_space), ("home", canon(self.DEAD_HOME), canon(fixtures.HPSPACE)))

    def test_who18_without_a_recorded_folder_a_home_space_is_not_guessed(self):                             # T-RI-72
        a = resolver(mdl=self.home_model(folders=False)).resolve("t229").actor
        self.assertEqual((a.role, a.space), ("none", canon(fixtures.HPSPACE)))

    def test_who20_live_of_a_home_id_is_the_space_it_was_reopened_as(self):                                 # T-RI-73
        self.assertEqual(resolver(mdl=self.home_model()).live_of(canon(self.DEAD_HOME)), canon(fixtures.HPSPACE))


class Assistants(unittest.TestCase):
    """The news loop counts the Assistants directory as open, never as a candidate."""

    def test_news33_a_lead_only_the_assistants_directory_shows_is_open(self):                              # T-RI-75
        r = resolver(StubAdapter(app_ls=app_with(drop=(INFRA,))))
        r.with_assistants = True
        self.assertEqual(r.identity()[canon(INFRA)].state, "live")
        r = resolver(StubAdapter(app_ls=app_with(drop=(INFRA,))))
        self.assertEqual(r.identity()[canon(INFRA)].state, "closed")         # a hook never counts it

    def test_news33_a_space_only_the_assistants_directory_shows_is_never_a_candidate(self):                 # T-RI-76
        r = resolver(StubAdapter(app_ls=app_with(drop=(SITE,))))             # SITE is in the Assistants directory only
        r.with_assistants = True
        res = r.identity()[canon(DEAD)]
        self.assertEqual((res.state, res.live), ("closed", None))
        self.assertEqual(r.live_of(canon(DEAD)), canon(DEAD))


class Peers(unittest.TestCase):
    def test_who20_the_lead_may_message_the_reopened_member_and_the_peer_row_names_the_recorded_project(self):     # T-RI-35
        from hp.engine import Engine
        r = resolver()
        me = r.resolve("t1v").actor
        found = Engine(r.adapter, r.model, r, None).peers(me)
        by = {p.address: p for p in found.peers}
        self.assertIn("t18h", by)
        self.assertEqual((by["t18h"].project, by["t18h"].space), ("apricot", canon(DEAD)))
        self.assertEqual(by["t18h"].space_name, SITE_NAME)

    def test_who20_a_member_may_message_the_lead_from_a_reopened_space(self):                              # T-RI-36
        from hp.engine import Engine
        r = resolver()
        me = r.resolve("t18h").actor
        decision = Engine(r.adapter, r.model, r, None).decide(me, r.resolve("t1v").actor)
        self.assertTrue(decision.allowed, decision)
        self.assertNotEqual(decision.rule, "unknown-caller")

    def test_who20_the_assistant_row_of_the_reopened_member_is_the_recorded_member(self):                  # T-RI-37
        from hp.engine import assistant_actor
        r = resolver()
        row = next(a for a in r.assistants() if a["address"] == "t18h")
        self.assertEqual(assistant_actor(r.model, row, r).role, "member")
        self.assertEqual(assistant_actor(r.model, row).role, "none")                                       # no resolver: as before


class Machines(unittest.TestCase):
    REMOTE = "box-east/spc32c2f70bd86e38ed47ade35f4a253a9"
    NEW = "box-east/sp" + "5" * 32

    def remote(self, state="connected", rows=True):
        def add(data):
            data["projects"]["apricot"]["members"].append(self.REMOTE)
            data["names"][self.REMOTE] = "demo-verify"
            data["folders"][self.REMOTE] = "/home/robin/demo-verify"
        app = app_with(drop=("box-east/spc32c2f70bd86e38ed47ade35f4a253a9",))
        if not rows:
            app["spaces"] = [s for s in app["spaces"] if s.get("machine") != "box-east"]      # the connected machine lists nothing yet
        else:
            app["spaces"].append({"id": self.NEW, "name": "demo-verify", "folder": "/home/robin/demo-verify", "machine": "box-east", "tabs": []})
        hc = copy.deepcopy(fixtures.ref("hc-ls.json"))
        hc["machines"] = [{"name": "box-east", "state": state}]
        return resolver(StubAdapter(app_ls=app, hc_ls=hc), model(mutate=add))

    def test_who20_a_connected_machine_is_judged_and_its_reopened_space_found(self):                      # T-RI-40
        r = self.remote()
        res = r.identity()[self.REMOTE]
        self.assertEqual((res.state, res.live), ("reopened", self.NEW))
        self.assertEqual(r.live_of(self.REMOTE), self.NEW)

    def test_who20_a_machine_that_is_not_connected_is_away(self):                                         # T-RI-41
        r = self.remote(state="disconnected")
        res = r.identity()[self.REMOTE]
        self.assertEqual((res.state, res.reason), ("unknown", "away"))
        self.assertEqual(r.live_of(self.REMOTE), self.REMOTE)

    def test_who20_a_connected_machine_whose_spaces_are_not_listed_yet_is_cannot_tell(self):               # T-RI-42
        res = self.remote(rows=False).identity()[self.REMOTE]
        self.assertEqual((res.state, res.reason), ("unknown", "cannot-tell"))

    def test_who20_a_hc_ls_that_fails_leaves_every_other_machine_away(self):                               # T-RI-43
        r = self.remote()
        r.adapter._fail = {"hc_ls"}
        self.assertEqual(r.identity()[self.REMOTE].reason, "away")
