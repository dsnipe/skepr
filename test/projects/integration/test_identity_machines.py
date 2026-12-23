"""HP-40: the reading commands ask `hc ls` for the machines when a project names a space of
another machine, so a space of a CONNECTED machine is judged like a local one and one of a machine that is not connected is "away"."""
import copy
import json

from projects.integration.test_project import SITE_NAME, INFRA_NAME
from projects.integration.test_project_identity import Recorded
from projects.integration.test_project_stale import window_folder
from projects.support import fixtures
from projects.support.fixtures import INFRA

OLD = "box-east/sp" + "4" * 32
NEW = "box-east/spc32c2f70bd86e38ed47ade35f4a253a9"


class RemoteWords(Recorded):
    def setUp(self):
        super().setUp()
        data = self.read()
        data["projects"]["apricot"]["members"] = [OLD, INFRA]
        data["names"] = {OLD: "demo-verify", INFRA: INFRA_NAME}
        data["folders"] = {OLD: "/home/robin/demo-verify", INFRA: window_folder(INFRA_NAME)}
        self.put_projects(json.dumps(data, indent=2), raw=True)

    def machines(self, state):
        hc = copy.deepcopy(fixtures.ref("hc-ls.json"))
        hc["machines"] = [{"name": "box-east", "state": state}]
        self.scenario(data={"hc_ls": hc})

    def test_who20_a_space_of_a_connected_machine_is_judged_and_found_reopened(self):                         # T-RI-60
        self.machines("connected")
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("demo-verify (reopened as demo-verify; not written yet: hp project repair apricot)", out)

    def test_who20_a_machine_that_is_not_connected_is_away_not_closed(self):                                  # T-RI-61
        self.machines("disconnected")
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("away", out)
        self.assertNotIn("closed", out)

    def test_who20_hp_status_and_doctor_say_the_same(self):                                                   # T-RI-62
        self.machines("connected")
        self.scenario(data={"hc_ls": {**fixtures.ref("hc-ls.json"), "machines": [{"name": "box-east", "state": "connected"}]},
                            "task_list_all": fixtures.task_listing("member-started")})
        self.assertRegex(self.hp("status", "apricot").stdout, r"demo-verify\s+reopened as demo-verify")

    def test_who20_no_hc_ls_is_asked_when_every_space_is_on_this_machine(self):                               # T-RI-63
        self.stale_file(folders=True)
        self.hp("project", "show", "apricot")
        self.assertFalse([c for c in self.calls() if c.startswith("hc ls")], self.calls())
