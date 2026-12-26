"""Fixture loaders and a stub adapter built from the captured fixtures.

`test/projects/fixtures/reference` is read directly (never copied); synthetic fixtures live in
`test/projects/fixtures`.
"""
import json
import os

TESTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = os.path.dirname(TESTS)                       # test/: the folder the package `projects` is imported from
CHECKOUT = os.path.dirname(TOP)
MOD = os.path.join(CHECKOUT, "mods", "projects-sidebar")      # bin, lib, hooks, prompts and the sidebar mod itself
DOCS = os.path.join(CHECKOUT, "docs", "projects")
SIDEBAR = os.path.join(TESTS, "sidebar")           # the mod's node tests
FIX = os.path.join(TESTS, "fixtures")
REF = os.path.join(FIX, "reference")

# Ids from the captured fixtures (real shapes, no live system needed).
AMBER = "spb757738aa67e5ea8971a86d16a2d7916"      # lead, terminal t1v
SITE = "sp21d8c906a47eac49bd1ce8a5d87ad1e3"       # member, terminal t18h
INFRA = "spa4fa50783d10bbccd99e428b2863d422"      # member, terminals t1cf (Assistant), t1bn (Deployer)
HOME = "sp240082c4c59b859a152d6740e49deb54"       # home space of the star example
HPSPACE = "sp1b78c286fc2289d02b466daefb03377d"    # lead of the second project in two-projects.json, t229
MACHINE = "dev-personal-macbook-pro"
COORD = "t21t"                                     # the lead tab "Coordinator" of the space SITE (HP-17); a second terminal in it: COORD2
COORD2 = "t21u"


def ref(name):
    with open(os.path.join(REF, name), encoding="utf-8") as f:
        return json.load(f)


def project_path(name):
    return os.path.join(FIX, "projects", name + ".json")


def project_text(name):
    with open(project_path(name), encoding="utf-8") as f:
        return f.read()


def project_data(name):
    return json.loads(project_text(name))


def task_listing(name):
    """A `herdr-task list --all --json` answer (test/projects/fixtures/tasks/<name>.json, the shape of recon item 14)."""
    with open(os.path.join(FIX, "tasks", name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def label_fixture(name):
    with open(os.path.join(FIX, "labels", name + ".json"), encoding="utf-8") as f:
        return json.load(f)["labels"]


def app_ls_fixture(name):
    """A `herdr-app ls` answer (test/projects/fixtures/app-ls/<name>.json): the reference one with the lead tab changed (HP-17)."""
    with open(os.path.join(FIX, "app-ls", name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def lead_tab_terminals():
    """`hc get` answers for the terminals of the lead tab (the reference labels hold none for them)."""
    labels = label_fixture("lead-tab")
    return {COORD: dict(labels), COORD2: dict(labels)}


def lead_tab_scenario_terminals():
    """The same for the fake `hc` (scenario key "terminals": address -> {"labels": ...})."""
    return {address: {"labels": labels} for address, labels in lead_tab_terminals().items()}


def golden(name):
    with open(os.path.join(FIX, "golden", name + ".txt"), encoding="utf-8") as f:
        return f.read()


def ref_labels(address):
    return dict(ref("terminal-labels.json")["terminals"][address]["labels"])


class StubAdapter:
    """In-process stand-in for hp.adapter.Adapter, fed from the fixtures."""

    def __init__(self, terminals=None, fail=(), assistants=None, hc_ls=None,
                 app_ls=None, core=MACHINE):
        self._terminals = dict(terminals or {})
        self._fail = set(fail)
        self._assistants = assistants if assistants is not None else ref("assistants.json")
        self._hc_ls = hc_ls if hc_ls is not None else ref("hc-ls.json")
        self._app_ls = app_ls if app_ls is not None else ref("herdr-app-ls.json")
        self._core = core
        self.calls = []

    def _maybe_fail(self, name):
        self.calls.append(name)
        if name in self._fail:
            from hp.adapter import ExternalError
            raise ExternalError("%s failed (stub)" % name)

    def hc_get(self, address):
        self._maybe_fail("hc_get")
        if address in self._terminals:
            return {"address": address, "labels": dict(self._terminals[address])}
        known = ref("terminal-labels.json")["terminals"]
        if address in known:
            return {"address": address, "labels": dict(known[address]["labels"])}
        from hp.adapter import NotFound
        raise NotFound("no terminal %r" % address)

    def hc_ls(self):
        self._maybe_fail("hc_ls")
        return self._hc_ls

    def herdr_app_ls(self):
        self._maybe_fail("herdr_app_ls")
        return self._app_ls

    def assistants(self):
        self._maybe_fail("assistants")
        return self._assistants

    def told(self):
        return []

    def core_name(self):
        self._maybe_fail("core_name")
        return self._core
