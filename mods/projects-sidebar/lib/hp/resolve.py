"""`hp resolve-caller`: reduce a terminal to an Actor (docs/projects/09-spec.md 4.2, 4.3)."""
import unicodedata

from hp import identity
from hp.actor import Actor
from hp.adapter import ExternalError, NotFound
from hp.leads import MARK


NO_NAME = "(no name)"           # a tab nobody named, where one has to be called something


def _split_address(address):
    machine, sep, _ = address.rpartition("/")
    return machine if sep else None


def _normalized(name):
    return unicodedata.normalize("NFC", name.strip()) if name else name


def _bare(identifier):
    return identifier.rpartition("/")[2]


class Resolver:
    def __init__(self, adapter, local_machine, model, pwd=None):
        self.adapter = adapter
        self._local_machine = local_machine
        self.model = model
        self.pwd = pwd
        self.with_assistants = False      # HP-40: the news loop also counts the Assistants directory as the window (a hook never does: it is slow)
        self.cached_directory = False     # a hook: the Assistants directory is the cached reach map's (no subprocess, WHO-19); everything else asks `machines.directory()` (what `herdr-task assistants` listed), by import (M5.5)
        self.sparing = False              # a hook: the window is asked only for what nothing else can tell (WHO-24)
        self._memo = {}
        self._labels = {}

    # -- lazily fetched, memoized, failure-tolerant views of the outside world --
    def _fetch(self, key, fetch):
        """Call `fetch` once per resolver; a failure is remembered too (hc/herdr calls are slow)."""
        if key not in self._memo:
            try:
                self._memo[key] = (fetch(), None)
            except ExternalError as e:
                self._memo[key] = (None, e)
        return self._memo[key]

    def forget(self, key):
        """What was fetched under this key is asked for again."""
        self._memo.pop(key, None)

    def _once(self, key, fetch):
        return self._fetch(key, fetch)[0]

    def local_machine(self):
        if "local" not in self._memo:
            self._memo["local"] = self._local_machine()
        return self._memo["local"]

    def _directory(self):
        return self.adapter.assistants_cached if self.cached_directory else self.adapter.assistants

    def unsure(self):
        """A call this resolver made was cut (it timed out, or the run's deadline cut it) or the Assistants directory could not be read (no reach
        map, WHO-22): what was built without the answer is a guess (an Assistant read as a tab), so a role refresh calls it undecided (HK-RR-13)."""
        for key, entry in self._memo.items():
            if isinstance(entry, tuple) and len(entry) == 2 and isinstance(entry[1], ExternalError):
                if key == "assistants" or getattr(entry[1], "result", None) in ("timeout", "deadline"):
                    return True
        return False

    def window_failed(self):
        """Whether the window was asked and gave no answer: a block built then may carry the id of a space from before it was reopened."""
        return self._memo.get("app_ls", (None, None))[1] is not None

    def _assistants(self):
        return self._once("assistants", self._directory()) or []

    def _hc_ls(self):
        data = self._once("hc_ls", self.adapter.hc_ls)
        return (data or {}).get("terminals", []) if isinstance(data, dict) else []

    def _app(self):
        """herdr-app ls as indexes, or None when it is unavailable (WHO-14)."""
        if "app" not in self._memo:
            data = self._once("app_ls", self.adapter.herdr_app_ls)
            self._memo["app"] = self._index_app(data) if isinstance(data, dict) else None
        return self._memo["app"]

    def _index_app(self, data):
        spaces, tabs, terminals = {}, {}, {}
        for space in data.get("spaces", []):
            mkey = space.get("machine")
            sid = _bare(space["id"])
            spaces[(mkey, sid)] = {"name": space.get("name"), "folder": space.get("folder")}
            for tab in space.get("tabs", []):
                tid = _bare(tab["id"])
                tabs[(mkey, tid)] = {"name": tab.get("name"), "space": sid}
                for term in tab.get("terminals", []):
                    terminals[term["terminal"]] = (mkey, sid, tid)
                    tabs[(mkey, tid)].setdefault("terminals", []).append((term.get("app") is None, term["terminal"]))
        return {"spaces": spaces, "tabs": tabs, "terminals": terminals}

    def _mkey(self, machine):
        return None if machine == self.local_machine() else machine

    def _canon(self, machine, space_id):
        return "%s/%s" % (machine, space_id)

    def _space_name(self, machine, space_id):
        if self.sparing:                  # WHO-24: the directory (a file), then the recorded name of an id the file names; the window last
            canonical = self._canon(machine, space_id)
            known = next((a.get("space_name") for a in self._assistants() if a.get("space") == space_id and a.get("space_name")), None)
            if not known and self.model is not None and canonical in self._recorded()[0]:
                known = self.model.names.get(canonical)
            if known:
                return known
        app = self._app()
        if app and (self._mkey(machine), space_id) in app["spaces"]:
            return app["spaces"][(self._mkey(machine), space_id)]["name"]
        for a in self._assistants():
            if a.get("space") == space_id:
                return a.get("space_name")
        return None

    def _in_assistants(self, space_id):
        return any(a.get("space") == space_id for a in self._assistants())

    def _is_assistant_terminal(self, address):
        return any(address in (a.get("address"), a.get("target")) for a in self._assistants())

    # -- building actors --
    def _finish(self, actor):
        if actor.kind == "unknown":
            actor.role, actor.project = "unknown", None
        elif self.model is not None and actor.space:
            if actor.kind == "tab":            # the lead's own session is the lead (WHO-16)
                labels = self._labels.get(actor.terminal)
                task = bool((labels or {}).get("herdr.task"))        # a reviewer sits in the lead's tab as itself
                actor.role, actor.project = self.model.role_of_tab(actor.space, None if task else actor.tab, actor.terminal, labels)
            else:
                actor.role, actor.project = self.model.role_of(actor.space)
        return actor

    def _person(self):
        return Actor("person", source="override")

    def _actor(self, address, machine, space_id, kind, tab=None, source="labels", confidence="high", name=None):
        canonical, name = self._canon(machine, space_id), name or self._space_name(machine, space_id)
        # a guess by folder stays unidentified whatever the space was once: a hook does not ask the window for it (WHO-24)
        alias, undecided = (None, False) if self.sparing and kind == "unknown" else self._alias(canonical, name)
        actor = Actor(kind, terminal=address, machine=machine, space=alias or canonical, space_name=name, tab=tab, source=source,
                      confidence="low" if undecided else confidence, live_space=canonical if alias else None)
        return self._finish(actor)

    # -- what a recorded space id is now (HP-40, WHO-18..WHO-20) --
    def _recorded(self):
        """(recorded, holders) of the file (identity.model_inputs): {id: projects naming it} and {id: projects holding it}."""
        if "recorded" not in self._memo:
            self._memo["recorded"] = identity.model_inputs(self.model) if self.model is not None else ({}, {})
        return self._memo["recorded"]

    def _rows(self):
        """([(canonical id, name, folder)], complete, also) of the window, from `herdr-app ls` (no call of its own: the answer is the one `_app`
        already holds). complete: it lists a space of this machine. also: with `with_assistants` (the news loop), the ids of spaces only the
        Assistants directory shows; they count as open and are never candidates (it is slow and lags behind the window, PJ-44)."""
        app = self._app()
        local = self.local_machine()
        rows = [("%s/%s" % (mkey or local, sid), s.get("name") or "", s.get("folder")) for (mkey, sid), s in app["spaces"].items()] if app else []
        complete = any(r[0].rpartition("/")[0] == local for r in rows)
        also = []
        if self.with_assistants:             # a space with a running Assistant is open, whatever `herdr-app ls` says; never a candidate, never makes the list complete
            have = {r[0] for r in rows}
            also = sorted({"%s/%s" % (a.get("machine") or local, a["space"]) for a in self._assistants() if a.get("space")} - have)
        return sorted(rows), complete, also

    def _machines(self):
        """{machine name: connected?} from `hc ls` (cached 10 s like every `hc ls`), or None when it cannot be read."""
        data = self._once("hc_ls", self.adapter.hc_ls)
        machines = data.get("machines") if isinstance(data, dict) else None
        if not isinstance(machines, list):
            return None
        return {m["name"]: m.get("state") == "connected" for m in machines if isinstance(m, dict) and isinstance(m.get("name"), str)}

    def machines_for(self, ids):
        """{machine: connected?} when one of the ids `ids` is on another machine (`hc ls` is asked then and never otherwise), else None."""
        try:
            local = self.local_machine()
        except ExternalError:
            return None
        return self._machines() if any(i.rpartition("/")[0] != local for i in ids) else None

    def identity(self):
        """{recorded id: identity.Resolution} for every id the file names (PJ-44), once per resolver. The machine list is asked only when
        an id of another machine is named. Raises ExternalError when the local machine's name is unknown."""
        if "identity" not in self._memo:
            recorded, holders = self._recorded()
            rows, complete, also = self._rows()
            local = self.local_machine()
            machines = self._machines() if any(rid.rpartition("/")[0] != local for rid in recorded) else None
            self._memo["identity"] = identity.resolve(recorded, self.model.names, self.model.folders, rows, local, complete, holders, machines, also)
        return self._memo["identity"]

    def _alias(self, canonical, name):
        """(recorded id, undecided) for a terminal whose live space is `canonical` (called `name`): the recorded id that space was reopened
        as, else None. The cost gate (WHO-19): a live id the file names (case 1) and a name no recorded id has (case 2) look at nothing;
        only a name some recorded id has (case 3) runs the rule, on the window list the actor already needed. `undecided`: such an id
        cannot be judged now (the list did not answer: cannot tell), so the caller is not identified (WHO-11, HK-RR-13)."""
        if self.model is None:
            return None, False
        recorded, holders = self._recorded()
        wanted = identity.norm(name)
        if canonical in recorded or canonical in holders or not wanted:
            return None, False
        machine = canonical.rpartition("/")[0]
        same = [rid for rid in recorded if rid.rpartition("/")[0] == machine and identity.norm(self.model.names.get(rid)) == wanted]
        if not same:
            return None, False
        try:
            found = self.identity()
        except ExternalError:
            return None, True
        for rid in same:
            if found[rid].state == "reopened" and found[rid].live == canonical:
                return rid, False
        return None, any(found[rid].state == "unknown" and found[rid].reason == "cannot-tell" for rid in same)

    def recorded_of(self, canonical, name):
        """The recorded id a live space stands for (the one it was reopened as), else `canonical` itself."""
        return self._alias(canonical, name)[0] or canonical

    def live_of(self, recorded):
        """The live space a recorded id stands for: itself when it is open, the space it was reopened as, else itself (closed, ambiguous,
        away, cannot tell, or an id the file does not name)."""
        if self.model is None:
            return recorded
        ids, holders = self._recorded()
        if recorded not in ids and recorded not in holders:
            return recorded
        try:
            machine, _, space_id = recorded.rpartition("/")
            app = self._app()
            if app and (self._mkey(machine), space_id) in app["spaces"]:
                return recorded                  # plainly open: nothing to judge, and no machine list to ask for (WHO-19)
            res = self.identity().get(recorded)
        except ExternalError:
            return recorded
        return res.live if res and res.state == "reopened" else recorded

    def resolve(self, terminal, hp_as=None, tabs=None):
        """Terminal (when given) wins over HP_AS; neither means a person (WHO-2). `tabs` (a hook that only asks for a role, WHO-24): the tab
        names that can have one; a worker, or a session in a tab of another name, is then answered without its space, which costs no question."""
        if terminal:
            return self._by_terminal(terminal, None if tabs is None else {_normalized(t) for t in tabs})
        if hp_as:
            machine, _, space_id = hp_as.rpartition("/")
            actor = self._actor(None, machine or self.local_machine(), space_id, "assistant", source="override")
            return Resolution(actor)
        return Resolution(self._person())

    def _by_terminal(self, address, tabs=None):
        machine = _split_address(address) or self.local_machine()
        try:
            labels = self.adapter.hc_get(address).get("labels") or {}
        except NotFound:
            labels = {}
        self._labels[address] = labels
        found = self._without_role(address, machine, labels, tabs) if tabs is not None else None
        found = found or self._by_labels(address, machine, labels)
        if labels.get("herdr.task"):              # a task's worker or reviewer, wherever it sits
            for actor in [found.actor] + found.candidates:
                actor.task = True
        return found

    @staticmethod
    def _where_label(labels):
        """(space name, tab name) of the label `where`, which Herdr keeps on a terminal it shows (what `hc ls` prints as `where`), or None:
        no label, or a name with " / " in it, which cannot be told apart from the separator."""
        where = labels.get("where")
        if not isinstance(where, str) or where.count(" / ") != 1:
            return None
        space, _, tab = where.partition(" / ")
        return (space, tab) if space and tab else None

    def _without_role(self, address, machine, labels, tabs):
        """The Resolution of a terminal its labels alone show to have no role, or None (WHO-24): a worker, or a session in a tab whose name
        is not one of `tabs`. An Assistant always goes on, and so does a session with a lead's mark, whatever tab it is in (PJ-46)."""
        if labels.get("herdr.task.space"):
            return Resolution(Actor("worker", terminal=address, machine=machine, confidence="medium"))
        where = self._where_label(labels)
        if not where or _normalized(where[1]) in tabs or labels.get(MARK) or labels.get("herdr.role") == "coordinator" or self._is_assistant_terminal(address):
            return None
        return Resolution(Actor("tab", terminal=address, machine=machine, space_name=where[0], tab=where[1], confidence="medium"))

    def _by_labels(self, address, machine, labels):
        if labels.get("herdr.task.space"):
            return Resolution(self._worker(address, machine, _bare(labels["herdr.task.space"])))
        if labels.get("herdr.space") and labels.get("herdr.tab"):
            return Resolution(self._placed(address, machine, labels))
        if self.sparing and labels.get("herdr.role") == "coordinator" and labels.get("herdr.coordinator.space"):
            return Resolution(self._assistant(address, machine, _bare(labels["herdr.coordinator.space"]), self._where_label(labels)))
        if any(k.startswith("herdr.chat") for k in labels):
            found = self._by_app_terminal(address, machine)
            if found:
                return Resolution(found)
        return self._by_where_or_cwd(address, machine, self._where_label(labels) if self.sparing else None)

    def _worker(self, address, machine, space_id):
        confidence = "high" if self._in_assistants(space_id) else "medium"
        return self._actor(address, machine, space_id, "worker", confidence=confidence)

    def _assistant(self, address, machine, space_id, where):
        """A hook's Assistant (WHO-24): its space is on its labels, its names in `where`; the tab's name decides nothing for it."""
        space, tab = where or (None, None)
        return self._actor(address, machine, space_id, "assistant", tab=tab, name=space,
                           confidence="high" if self._in_assistants(space_id) else "medium")

    def _placed(self, address, machine, labels):
        space_id, tab_id = _bare(labels["herdr.space"]), _bare(labels["herdr.tab"])
        is_assistant = labels.get("herdr.role") == "coordinator" or self._is_assistant_terminal(address)
        if self.sparing:
            where = self._where_label(labels)
            if is_assistant:
                return self._assistant(address, machine, space_id, where)
            if where:
                return self._actor(address, machine, space_id, "tab", tab=where[1], name=where[0], confidence="medium")
            lead = self._marked(address, machine, space_id, labels)
            if lead:
                return lead
        name = self._tab_name_from_app(machine, tab_id)
        if is_assistant:
            confidence = "high" if self._in_assistants(space_id) else "medium"
            return self._actor(address, machine, space_id, "assistant", tab=name, confidence=confidence)
        if name:
            return self._actor(address, machine, space_id, "tab", tab=name)
        where = self._where(address)
        if where and where[1]:
            return self._actor(address, machine, space_id, "tab", tab=where[1], source="hc-ls", confidence="medium")
        return self._marked(address, machine, space_id, labels) or self._actor(address, machine, space_id, "tab", confidence="low")

    def _marked(self, address, machine, space_id, labels):
        """The lead in a tab whose name is not known: its mark says who it is, so a hook has nothing to ask the window (PJ-46, WHO-24)."""
        if not labels.get(MARK):
            return None
        actor = self._actor(address, machine, space_id, "tab", tab=NO_NAME, confidence="medium")
        return actor if actor.role == "lead" else None

    def _tab_name_from_app(self, machine, tab_id):
        app = self._app()
        entry = app and app["tabs"].get((self._mkey(machine), tab_id))
        return entry["name"] if entry else None

    def _by_app_terminal(self, address, machine):
        app = self._app()
        found = app and app["terminals"].get(address)
        if not found:
            return None
        _mkey, space_id, tab_id = found
        kind = "assistant" if self._is_assistant_terminal(address) else "tab"
        return self._actor(address, machine, space_id, kind, tab=self._tab_name_from_app(machine, tab_id),
                           source="herdr-app")

    def _where(self, address):
        for entry in self._hc_ls():
            if entry.get("address") == address and entry.get("where"):
                space, _, tab = entry["where"].partition(" / ")
                return space, tab
        return None

    def _spaces_named(self, machine, name):
        """Distinct space ids on `machine` whose name is `name` (herdr-app ls, then assistants)."""
        found = set()
        app = self._app()
        if app:
            found |= {sid for (mkey, sid), s in app["spaces"].items() if mkey == self._mkey(machine) and s["name"] == name}
        found |= {a["space"] for a in self._assistants() if a.get("space_name") == name}
        if self.sparing and not found and self.window_failed() and self.model is not None:       # no Assistant runs there: the name the file has, when it is one space's (WHO-24)
            named = {_bare(rid) for rid in self._recorded()[0]
                     if rid.rpartition("/")[0] == machine and identity.norm(self.model.names.get(rid)) == identity.norm(name)}
            found = named if len(named) == 1 else found
        return sorted(found)

    def _by_where_or_cwd(self, address, machine, where=None):
        where = where or self._where(address)
        if where and where[1]:
            ids = self._spaces_named(machine, where[0])
            kind = "assistant" if self._is_assistant_terminal(address) else "tab"
            cands = [self._actor(address, machine, sid, kind, tab=where[1], source="hc-ls", confidence="medium")
                     for sid in ids]
            if len(cands) == 1:
                return Resolution(cands[0])
            if cands:
                return self._ambiguous(address, machine, cands, "hc-ls")
        return self._by_cwd(address, machine)

    def _ambiguous(self, address, machine, candidates, source):
        actor = Actor("unknown", terminal=address, machine=machine, source=source, confidence="low",
                      ambiguous=True, candidates=sorted(candidates, key=lambda c: c.space))
        return Resolution(self._finish(actor), actor.candidates)

    def _by_cwd(self, address, machine):
        cwd = next((e.get("cwd") for e in self._hc_ls() if e.get("address") == address), None) or self.pwd
        best, ids = -1, set()
        for sid, folder in self._folders(machine):
            if cwd and folder and (cwd == folder or cwd.startswith(folder.rstrip("/") + "/")):
                if len(folder) > best:
                    best, ids = len(folder), {sid}
                elif len(folder) == best:
                    ids.add(sid)
        cands = [self._actor(address, machine, sid, "unknown", source="cwd", confidence="low") for sid in sorted(ids)]
        if len(cands) == 1:
            return Resolution(cands[0])
        if cands:
            return self._ambiguous(address, machine, cands, "cwd")
        return Resolution(self._finish(Actor("unknown", terminal=address, machine=machine, source="cwd", confidence="low")))

    def assistants(self):
        """The Assistants directory; unlike the internal lookups this raises when it is unavailable."""
        data, error = self._fetch("assistants", self._directory())
        if error:
            raise error
        return data

    def spaces(self):
        """[(canonical id, name, folder)] of every space Herdr lists now (herdr-app ls, then the Assistants directory), sorted;
        raises the first error when neither answers (hp project, PC-2)."""
        app, app_error = self._fetch("app_ls", self.adapter.herdr_app_ls)
        assistants, assistants_error = self._fetch("assistants", self._directory())
        if app_error and assistants_error:
            raise app_error
        local, rows = self.local_machine(), {}
        for space in (app or {}).get("spaces", []) if isinstance(app, dict) else []:
            canonical = "%s/%s" % (space.get("machine") or local, _bare(space["id"]))
            rows[canonical] = (canonical, space.get("name") or "", space.get("folder"))
        for a in assistants or []:
            if a.get("space"):
                canonical = self._canon(local, a["space"])
                rows.setdefault(canonical, (canonical, a.get("space_name") or "", a.get("folder")))
        return sorted(rows.values())

    def spaces_complete(self):
        """True when `herdr-app ls` answered **and lists at least one space**: only then is a space that spaces() does not list known to be
        closed (PC-24, PJ-44). An empty list (a window that is still loading) is no list to judge by; the Assistants directory alone
        never counts (it lags behind the window)."""
        app = self._once("app_ls", self.adapter.herdr_app_ls)
        if not isinstance(app, dict):
            return False
        try:
            local = self.local_machine()
        except ExternalError:
            return False
        return any(isinstance(s, dict) and (s.get("machine") or local) == local for s in app.get("spaces") or [])      # this machine's own spaces: it may still be loading while a remote one is listed

    def window_name_of(self, actor):
        """The name the window gives the space `actor` is in now, else the one the actor has. Asked before a name is held against someone:
        the Assistants directory can be minutes old, and a space may have been renamed since."""
        app = self._app()
        machine, _, space_id = (actor.live_space or actor.space or "").rpartition("/")
        entry = app and app["spaces"].get((self._mkey(machine), space_id))
        return (entry and entry["name"]) or actor.space_name

    def space_name_of(self, canonical):
        machine, _, space_id = self.live_of(canonical).rpartition("/")
        return self._space_name(machine, space_id)

    def terminals_of(self, actor):
        """Terminal addresses an actor stands for, agents first (rule 8 and `peers`)."""
        if actor.terminal:
            return [actor.terminal]
        machine, _, space_id = self.live_of(actor.space).rpartition("/")
        if actor.kind == "assistant":
            return sorted(a["address"] for a in self._assistants() if a.get("space") == space_id)
        if actor.kind != "tab":
            return []
        project = self.model.projects.get(actor.project) if actor.role == "lead" and self.model is not None else None
        if project and project.bound:
            return [address for _tab, address in self.lead_terminals(project)]
        found = []
        for name, terminals in self._tabs(machine, space_id):
            if _normalized(name) == _normalized(actor.tab):
                found += terminals
        return [address for _shell, address in sorted(found)]

    def _record(self, address):
        """The `hc get` answer of a terminal, once per resolver; {} when it cannot be read."""
        return self._once("get " + address, lambda: self.adapter.hc_get(address)) or {}

    def is_task(self, address):
        """Whether the terminal is a task's worker or reviewer (label herdr.task)."""
        return bool((self._record(address).get("labels") or {}).get("herdr.task"))

    def _tabs(self, machine, space_id):
        """[(tab name, [(is_plain_shell, terminal address)])] of a live space; empty when `herdr-app ls` is unavailable. Every lookup of
        a tab's terminals goes through here, so an agent parked behind its chat counts everywhere (WHO-23)."""
        app = self._app()
        if not app:
            return []
        mkey = self._mkey(machine)
        parked, tabs = self._parked(mkey, space_id), []
        for (key, _tab_id), entry in app["tabs"].items():
            if key == mkey and entry["space"] == space_id:
                name = entry["name"] or ""
                tabs.append((name, list(entry.get("terminals", [])) + parked.pop(_normalized(name), [])))
        return tabs

    def _parked(self, mkey, space_id):
        """{tab name: [(False, address)]} of the live agents parked behind a chat of the space. `herdr-app ls` lists only a tab's pane
        terminals; `hc ls` says in `where` ("<space> / <tab>") which tab a parked one is in. An Assistant and a task's agent are not the
        tab's session. A space name two open spaces share places nothing, unless the label herdr.space says which."""
        app = self._app()
        name = (app["spaces"].get((mkey, space_id)) or {}).get("name")
        if not name:
            return {}
        shared = sum(1 for (key, _sid), space in app["spaces"].items() if key == mkey and space["name"] == name) > 1
        found = {}
        for entry in self._hc_ls():
            address, where = entry.get("address"), entry.get("where") or ""
            space, _, tab = where.partition(" / ")
            if not address or space != name or not tab or address in app["terminals"] or entry.get("state") == "finished":
                continue
            prefix = _split_address(address)
            if (self._mkey(prefix) if prefix else None) != mkey:
                continue
            record = self._record(address)
            labels = record.get("labels") or {}
            placed = _bare(labels.get("herdr.space") or "")
            if (placed and placed != space_id) or (shared and not placed):
                continue
            if labels.get("herdr.role") or labels.get("herdr.task") or not any(k.startswith("herdr.chat") for k in labels):
                continue
            status = record.get("status")            # no app in it: the agent exited and left its shell (the rule of a pane's terminal)
            found.setdefault(_normalized(tab), []).append((not (isinstance(status, dict) and status.get("app")), address))
        return found

    def lead_terminals(self, project):
        """[(tab name, terminal)] of a project's own-session lead, sorted (CLI-24): the one session once the choice is bound (PJ-46), in the tab
        it is in now; until then every session of the person's in the tab of that name (not a shell, an Assistant or a task's agent)."""
        machine, _, space_id = self.live_of(project.lead).rpartition("/")
        tabs = self._tabs(machine, space_id)
        if project.bound:
            return [(name or NO_NAME, address) for name, terminals in tabs for shell, address in terminals if not shell and address == project.lead_at]
        return sorted((name, address) for name, terminals in tabs if _normalized(name) == _normalized(project.lead_tab)
                      for shell, address in terminals if not shell and not self._is_assistant_terminal(address) and not self.is_task(address))

    def lead_state(self, project):
        """Why a project's own-session lead has no agent terminal, as (state, shells): "ok" (it has one), "no-window" (`herdr-app ls` did not
        answer), "no-space" (its space is not open here), "closed" (it was a session that is gone: the project has no lead until the person
        picks one, PJ-46), "no-tab" (nobody was it yet, and the space has no tab of that name), "no-agent" (its terminal, or the tab, holds only
        plain shells; `shells` are their addresses)."""
        space, tab = project.lead, project.lead_tab
        app = self._app()
        if not app:
            return "no-window", []
        machine, _, space_id = self.live_of(space).rpartition("/")
        if (self._mkey(machine), space_id) not in app["spaces"]:
            return "no-space", []
        if self.lead_terminals(project):
            return "ok", []
        if project.bound:
            here = any(address == project.lead_at for _name, terminals in self._tabs(machine, space_id) for _shell, address in terminals)
            return ("no-agent", [project.lead_at]) if here else ("closed", [])
        shells, seen = [], False
        for name, terminals in self._tabs(machine, space_id):
            if _normalized(name) == _normalized(tab):
                seen = True
                shells += [address for shell, address in terminals if shell]
        return ("no-agent", sorted(shells)) if seen else ("no-tab", [])

    def tabs_of_space(self, canonical):
        """[(tab name, [(is_plain_shell, terminal address)])] of a space, or None when `herdr-app ls` is unavailable (DOC-13)."""
        if not self._app():
            return None
        machine, _, space_id = self.live_of(canonical).rpartition("/")
        return sorted((name, sorted(terminals)) for name, terminals in self._tabs(machine, space_id))

    def folders_of(self, canonical):
        """The folders of a space (from the Assistants directory and `herdr-app ls`), sorted; empty when unknown."""
        machine, _, space_id = self.live_of(canonical).rpartition("/")
        return sorted({folder for sid, folder in self._folders(machine) if sid == space_id and folder})

    def _folders(self, machine):
        folders = {(a["space"], a.get("folder")) for a in self._assistants() if a.get("space")}
        app = None if self.sparing else self._app()      # a hook only guesses with them (_by_cwd): never identified, so not worth asking the window (WHO-24)
        if app:
            folders |= {(sid, s["folder"]) for (mkey, sid), s in app["spaces"].items() if mkey == self._mkey(machine)}
        return sorted(folders, key=lambda f: (f[0], f[1] or ""))


class Resolution:
    def __init__(self, actor, candidates=None):
        self.actor = actor
        self.candidates = candidates or []
