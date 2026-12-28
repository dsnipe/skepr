"""The rule of hp project undo (docs/projects/09-spec.md PC-15, PC-33) held against generated cases: an undo takes back its own change and
nothing else. Each seed makes a small projects.json (2 or 3 projects, leads, closed spaces, spaces of two machines), then changes, edits by
hand and spaces closed or opened again under a new id, and undoes in between. What a change did is worked out here from the file before and
after it, not by hp/undo.py. A failure prints the seed and its steps: `HP_UNDO_SEED=<n>` runs that one alone."""
import json
import os
import random
import re
import unittest

from projects.integration.test_lead_session import LeadSessionCase
from projects.integration.test_project import ProjectCase
from projects.support import fixtures
from projects.support.fixtures import COORD, MACHINE, SITE

TITLES = ("Apricot", "Blog", "Docs", "Shop", "Project", "お店")          # the last has the made id "project"
SPACES = {s["name"]: s for s in fixtures.ref("herdr-app-ls.json")["spaces"] if s["name"] not in ("Home", "robin")}
WIDE = list(range(5000, 5072)) + [11424]          # their changes take several spaces at once, and say who leads next (PC-36, PC-37)
SEEDS = list(range(72)) + [130, 189, 195, 1020]          # the last four: rare cases (a title that is another's id, an order and a spelling given since, nothing left to undo)


def dump(value):
    return json.dumps(value, ensure_ascii=False)


def canon(ref):
    return ref if "/" in ref else "%s/%s" % (MACHINE, ref)


def lead_of(project):
    text = (project or {}).get("lead")
    return canon(text[4:].partition("#")[0] if text.startswith("tab:") else text) if text else None


def role(project, space):
    if project is None:
        return None
    return "lead" if lead_of(project) == space else "member" if space in map(canon, project.get("members", [])) else None


def spaces_of(*projects):
    return {c for p in projects if p for c in [lead_of(p)] + [canon(r) for r in p.get("members", [])] if c}


def common(one, other):
    """The items of two lists that both have, each in its own order."""
    return [x for x in one if x in other], [x for x in other if x in one]


class World(LeadSessionCase, ProjectCase):
    """A random file, a random window, and the steps on them."""

    def start(self, seed):
        self.wide = seed in WIDE
        self.rng, self.steps, self.made, self.of, self.called = random.Random(seed), [], {}, {}, {canon(s["id"]): n for n, s in SPACES.items()}
        self.ids = {name: s["id"] for name, s in SPACES.items()}
        self.fresh, self.shut = 0, set()
        rng, free = self.rng, list(SPACES)
        rng.shuffle(free)
        data = {"version": 1, "machine": MACHINE, "projects": {}}
        if rng.random() < .3:
            data["home"] = [self.spell(self.ids[free.pop()])]
        names, folders, taken = {}, {}, set(map(canon, data.get("home", [])))
        ids = dict(zip(TITLES[:4], rng.sample(TITLES[:4], 4) if rng.random() < .4 else TITLES))          # an id may read like another one's title
        for title in rng.sample(TITLES[:4], 2 if self.wide else rng.choice((2, 3))):
            project, members = {"title": title}, []
            for name in [free.pop() for _ in range(min(len(free), rng.choice((2, 3, 3) if self.wide else (1, 1, 2))))] + ([rng.choice(list(SPACES))] if rng.random() < .4 else []):
                ref = self.spell(self.ids[name])
                if canon(ref) in taken or rng.random() < .3:
                    ref = self.old_id(name)                                      # closed: the space has another id now
                taken.add(canon(ref))
                members.append(ref)
                if rng.random() < .8:
                    names[ref], folders[ref] = name, SPACES[name]["folder"]
            kind = rng.random() * (.55 if self.wide else 1)
            if SITE in members and kind < .6:
                members.remove(SITE)
                project["lead"] = "tab:%s#Coordinator" % SITE
            elif members and kind < .5:
                project["lead"] = members.pop(0)
            project["members"] = members
            for key, values in (("icon", "AB"), ("color", ("cyan", "blue")), ("status", ("paused", "active")), ("policy", ({"news_nudge": False},))):
                if rng.random() < .25:
                    project[key] = rng.choice(values)
            keys = list(project)
            rng.shuffle(keys)
            data["projects"][ids[title].lower()] = {k: project[k] for k in keys}
        if names:
            data.update(names=names, folders=folders)
        self.look()
        self.put_projects(json.dumps(data, indent=rng.choice((None, 1, 2, 4))), raw=True)
        self.steps.append("file %s" % dump(data))
        lead = next((s for s, p in data["projects"].items() if p.get("lead", "").startswith("tab:")), None)
        if lead and rng.random() < .7:
            self.reach_store()
            with open(self.record, "w", encoding="utf-8") as f:
                json.dump({lead: {"lead": SITE + "#Coordinator", "at": COORD, "session": "s-1"}}, f)

    def spell(self, space):
        return canon(space) if self.rng.random() < .35 else space

    def old_id(self, name):
        self.fresh += 1
        machine, sep, _id = SPACES[name]["id"].rpartition("/")
        old = machine + sep + "sp%032x" % self.fresh
        self.called[canon(old)] = name
        return old

    def look(self):
        """The window as it is now."""
        self.window(lead_in="Coordinator")
        with open(self.scenario_path, encoding="utf-8") as f:
            data = json.load(f)
        data["data"]["herdr_app_ls"]["spaces"] = [s for s in data["data"]["herdr_app_ls"]["spaces"] if s["name"] not in self.shut]
        data["data"]["assistants"] = [r for r in fixtures.ref("assistants.json") if not any(SPACES[n]["id"].rpartition("/")[2] in dump(r) for n in self.shut)]
        text = json.dumps(data)
        for name, space in self.ids.items():
            text = text.replace(SPACES[name]["id"].rpartition("/")[2], space.rpartition("/")[2])
        with open(self.scenario_path, "w", encoding="utf-8") as f:
            f.write(text)

    # ---- what is on the disk

    def leads(self):
        try:
            with open(self.record, encoding="utf-8") as f:
                return json.load(f)
        except OSError:
            return {}

    def disk(self):
        """Every file an undo may write, by path."""
        found = {}
        for top in (self.conf, os.path.join(self.data, "backups"), os.path.join(self.data, "log", "project.log"), self.record):
            for path in [top] if os.path.isfile(top) else [os.path.join(d, n) for d, _dirs, names in os.walk(top) for n in names]:
                with open(path, "rb") as f:
                    found[os.path.relpath(path, self._tmp.name)] = f.read()
        return found

    def changes(self):
        """{a kept change's file: the ids of its projects}."""
        folder = os.path.join(self.data, "backups", "changes")
        found = {}
        for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                found[name] = set(json.load(f)["projects"])
        return found

    # ---- the steps

    def change(self, *args):
        rng, before = self.rng, self.raw()
        now = self.read()["projects"]
        title = rng.choice([p["title"] for p in now.values()] or ["Apricot"])
        space, other = rng.choice(list(SPACES)), rng.choice(TITLES)
        inside = [n for n, i in self.ids.items() if any(role(p, canon(i)) for p in now.values() if p["title"] == title)] or [space]
        args = args or rng.choice((
            ("rename", title, other), ("rename", title, other), ("add", title, space), ("add", title, space), ("add", title, space),
            ("remove", title, rng.choice(inside)), ("remove", title, rng.choice(inside)),
            ("set", title, "icon", rng.choice("XYZ")), ("set", title, "color", rng.choice(("olive", "teal"))), ("set", title, "color", "--unset"),
            ("set", title, "policy.news_nudge", rng.choice(("on", "off"))), ("pause", title), ("resume", title),
            ("lead", title, "--space", rng.choice(inside)), ("lead", title, "--space", space), ("lead", title, "--none"),
            ("lead", title, "--tab", "apricot-site#Coordinator"), ("lead", title, "--session", COORD),
            ("delete", title), ("delete", title), ("new", other, "--space", space), ("new", other, "--space", space), ("repair",), ("repair",), ("repair", title)))
        if self.wide and args[0] in ("add", "remove", "new") and rng.random() < .8:
            more = [n for n in rng.sample(inside if args[0] == "remove" else list(SPACES), min(len(inside), 2) if args[0] == "remove" else 2) if n not in args]
            args += tuple(x for n in more for x in (("--space", n) if args[0] == "new" else (n,)))
        known, done = self.changes(), self.hp("project", *args, "--yes")
        if self.wide and "Who leads after that?" in done.stderr:
            self.steps.append("%s -> who leads next?" % " ".join(args))
            answers = [("--next-space", n) for n in rng.sample(list(SPACES), len(SPACES))] + [("--next-none",)]
            for answer in answers[-1:] if rng.random() < .3 else answers:             # the first one that is a space which stays
                done = self.hp("project", *args, *answer, "--yes")
                if done.returncode == 0:
                    args += answer
                    self.tally["asked"] += 1
                    break
        self.steps.append("%s -> %d%s" % (" ".join(args), done.returncode, " " + done.stderr.strip()[:200] if done.returncode else ""))
        self.assertIn(done.returncode, (0, 2), done.stdout + done.stderr)
        now = self.changes()
        for name in set(now) - set(known):
            self.made[name], self.of[name] = (before, self.raw()), now[name]

    def by_hand(self, what=None):
        """What a person does with an editor: another indent, members or keys in another order, a field, a space taken out, an older copy back."""
        rng, data = self.rng, self.read()
        project = rng.choice(list(data["projects"].values()) or [{}])
        what = what or rng.choice(("order", "icon", "keys", "out", "copy"))
        if what == "copy" and self.made:
            name = rng.choice(sorted(self.changes()) or sorted(self.made))
            with open(self.projects_path, "wb") as f:
                f.write(self.made[name][1])
            self.steps.append("by hand: the file as change %s left it" % name)
            return
        if what == "order":
            project.get("members", []).reverse()
        elif what == "icon":
            project["icon"] = "H"
        elif what == "keys":
            items = list(project.items())
            project.clear()
            project.update(reversed(items))
        elif project.get("members"):
            project["members"].pop()
        self.put_projects(json.dumps(data, indent=rng.choice((1, 2, 3))), raw=True)
        self.steps.append("by hand: %s in %s" % (what, project.get("title")))

    def in_window(self):
        name = self.rng.choice([n for n in SPACES if n != "apricot-site"])
        if name in self.shut:
            self.shut.discard(name)
            self.ids[name] = self.old_id(name)
        elif self.rng.random() < .3:
            self.shut.add(name)
        else:
            self.ids[name] = self.old_id(name)
        self.look()
        self.steps.append("in the window: %s is %s" % (name, "closed" if name in self.shut else self.ids[name]))

    def undo(self):
        disk, raw, leads, known = self.disk(), self.raw(), self.leads(), self.changes()
        now = json.loads(raw.decode("utf-8"))
        gone = {}
        for name in sorted(known, reverse=True):
            before, after = (json.loads(b.decode("utf-8"))["projects"] for b in self.made[name])
            for slug in known[name] - set(now["projects"]):
                gone.setdefault(slug, (after.get(slug) or before.get(slug))["title"])                 # its last name
        named = dict({t: s for s, t in reversed(list(gone.items()))}, **{p["title"]: s for s, p in now["projects"].items()})
        kept = [t for t, s in sorted(named.items()) if any(s in slugs for slugs in known.values())]
        title = self.rng.choice([None] + sorted(named) + kept * 4)
        done = self.hp("project", "undo", *([title] if title else []), "--yes", "--json")
        said = json.loads(done.stdout) if done.returncode == 0 else {}
        self.steps.append("undo %s -> %d %s" % (title or "", done.returncode, " | ".join(said["plan"]) if said else done.stderr.strip()[:300]))
        self.assertIn(done.returncode, (0, 2), done.stdout + done.stderr)
        if done.returncode:
            self.assertEqual(self.disk(), disk, "a refused undo wrote something")
            self.assertNotRegex(done.stderr, r"\bE-[A-Z]+", "refused for a file the undo itself made wrong")
            self.tally["refused"] += 1
            return
        self.tally["undone"] += 1
        self.assertTrue(self.raw() != raw or said["undo"]["action"] == "lead", "nothing went back, and the change is used up")
        left, stays = self.changes(), said["undo"]["stays"]
        used = {name: slugs - left.get(name, set()) for name, slugs in known.items() if slugs != left.get(name)}
        taken = min(used)
        self.assertEqual(set(used), {name for name, slugs in known.items() if name >= taken and (title is None or named[title] in slugs)},
                         "not the last change of %s" % title)
        for name in set(used) - {taken}:                      # passed over: only what is as before it already
            old, new = (json.loads(b.decode("utf-8"))["projects"] for b in self.made[name])
            for slug in used[name]:
                self.assertTrue(self.is_back(old.get(slug), new.get(slug), now["projects"].get(slug)), "change %s of %s was passed over" % (name, slug))
        self.compare([json.loads(b.decode("utf-8")) for b in self.made[taken]] + [now, self.read()], used[taken], stays)
        self.card(said["card"], now["projects"], self.read()["projects"], stays)
        for slug in set(leads) - used[taken]:
            self.assertEqual(self.leads().get(slug), leads[slug], "who leads %s" % slug)
        if raw == self.made[taken][1] and used[taken] == self.of[taken] and not stays:
            self.assertEqual(self.raw(), self.made[taken][0], "nothing was written since: the very bytes")

    # ---- the rule

    @staticmethod
    def is_back(old, new, now):
        if None in (old, new, now):
            return now == old
        return all(now.get(k) == old.get(k) for k in set(old) | set(new) if old.get(k) != new.get(k))

    def card(self, card, now, end, stays):
        """The confirm card names what came back and what left, no more, and what stays because it changed since (SB-71)."""
        rows, back, gone = dict(card["rows"]), set(), set()
        for space, name in self.called.items():               # a space with no name anywhere is called by its id
            rows = {label: text.replace(canon(space).rpartition("/")[2], name) for label, text in rows.items()}
        for slug in set(now) | set(end):
            for space in spaces_of(now.get(slug), end.get(slug)):
                there, got = role(now.get(slug), space), role(end.get(slug), space)
                if got and there is None or got == "lead" != there:
                    back.add(self.called[space])
                if there and got is None and slug in end or there == "lead" != got and slug in end:
                    gone.add(self.called[space])
        for label, really in (("Back", back), ("Goes", gone)):
            text = rows.get(label, "")
            self.assertLessEqual(really - (gone & back), {n for n in SPACES if n in text}, "%s: %s" % (label, card))
            text = re.sub(r"its lead, (tab \S+ in )?[^,;.]+?('s Assistant)?(?= and |[,;.])|(tab \S+ in )?\S+( \S+)? as the lead of", "", text)
            self.assertLessEqual({n for n in SPACES if n in text}, really | (gone if label == "Back" else back), "%s: %s" % (label, card))
        for sentence in stays:
            self.assertIn(sentence[1:], rows["Stays"], card)
        self.assertNotRegex(card["title"] + " ".join(rows.values()) + card["toast"], r"projects\.json|\bsp[0-9a-f]{32}|\bmember\b", card)

    def said(self, space, role_was, title, stays):
        """Whether a sentence of `stays` is about this space, or about the lead when it led."""
        return any(self.called[space] in s or role_was == "lead" and "the lead of %s" % title in s for s in stays)

    def compare(self, docs, slugs, stays):
        """docs: the file before the change, after it, before the undo and after the undo. `slugs`: whose part of the change went back."""
        old, new, now, end = (d["projects"] for d in docs)

        def rest(doc):
            return dump({k: v for k, v in doc.items() if k not in ("projects", "names", "folders")})
        self.assertEqual(rest(docs[3]), rest(docs[2]), "outside the projects")
        self.assertEqual(*common(list(now), list(end)), "the order of the projects")
        for slug in set(now) | set(end):
            if slug in slugs:
                self.project(slug, old.get(slug), new.get(slug), now.get(slug), end.get(slug), stays, spaces_of(*(old.get(s) for s in slugs if s != slug)))
            else:
                self.assertEqual(dump(end.get(slug)), dump(now.get(slug)), "%s was not in the change" % slug)
        used = spaces_of(*end.values()) | {canon(r) for r in docs[3].get("home", [])}
        for table in ("names", "folders"):
            was, got = docs[2].get(table, {}), docs[3].get(table, {})
            was = {k: v for k, v in was.items() if k in got or k in docs[0].get(table, {}) or k not in docs[1].get(table, {})}       # what the change wrote may go
            self.assertEqual({k: v for k, v in was.items() if canon(k) in used}, {k: v for k, v in got.items() if k in was and canon(k) in used}, table)
            swept = {canon(k) for k in docs[0].get(table, {}) if k not in docs[1].get(table, {})}           # what the change took out may come back
            self.assertLessEqual({canon(k) for k in set(got) - set(was)}, spaces_of(*(old.get(s) for s in slugs)) | swept, table)

    def project(self, slug, old, new, now, end, stays, others):
        """One project whose part went back. `others`: the spaces the other projects of the change had before it."""
        if old is None:                                       # it was new: it goes as it was made, or stays but for the spaces it took
            if end is None:
                self.assertEqual(now, new, "%s was changed since it was made" % slug)
                return
            old = dict(new, members=[r for r in new["members"] if canon(r) not in others])
        elif new is None:                                     # it was deleted: it comes back as it was, but for a space that is elsewhere
            self.assertIsNone(now, slug)
            self.assertEqual(*(dump({k: v for k, v in p.items() if k not in ("lead", "members")}) for p in (end, old)))
            self.assertLessEqual(spaces_of(end), spaces_of(old))
            for space in spaces_of(old) - spaces_of(end):
                self.assertTrue(self.said(space, None, "", stays), "%s came back without %s, and nothing says so" % (slug, space))
            return
        if now is None:
            self.assertIsNone(end, "%s was deleted since" % slug)
            return
        self.assertIsNotNone(end, slug)
        for key in (set(old) | set(new) | set(now) | set(end)) - {"lead", "members"}:
            did, there = (key in new, new.get(key)), (key in now, now.get(key))
            self.assertEqual((key in end, end.get(key)), (key in old, old.get(key)) if there == did else there, "%s of %s" % (key, slug))
        if old.get("lead") == new.get("lead") or now.get("lead") != new.get("lead"):
            self.assertEqual(end.get("lead"), now.get("lead"), "the lead of %s" % slug)
        same = []
        for space in spaces_of(old, new, now, end):
            was, did, there, got = (role(p, space) for p in (old, new, now, end))
            if was == did:
                self.assertEqual(got, there, "%s in %s: the change did not touch it" % (space, slug))
                same.append(space)
            else:
                self.assertIn(got, (was, there), "%s in %s" % (space, slug))
                self.assertTrue(got == was or there != did or self.said(space, "lead" if "lead" in (was, did) else was, now["title"], stays), "%s in %s did not go back, and nothing says so" % (space, slug))
        before, after, there, got = ([r for r in p.get("members", []) if canon(r) in same] for p in (old, new, now, end))
        if before == after:                                   # else the change itself ordered or spelled them anew (repair)
            self.assertEqual(got, there, "the members of %s and their order" % slug)
        if list(old) == list(new):
            self.assertEqual(*common(list(end), list(now)), "the order of the keys of %s" % slug)


class Rule(World):
    def test_pc15_an_undo_takes_back_its_own_change_and_nothing_else(self):                         # T-UN-50
        alone = os.environ.get("HP_UNDO_SEED")
        self.seeds([int(alone)] if alone else SEEDS)
        if not alone:
            self.assertGreater(self.tally["undone"], len(SEEDS) // 2, self.tally)          # they are not all refusals

    def test_pc36_nor_does_one_of_several_spaces_and_the_next_lead(self):                           # T-UN-53
        self.seeds(WIDE)
        self.assertGreater(self.tally["undone"], len(WIDE) // 2, self.tally)
        self.assertGreater(self.tally["asked"], 5, self.tally)

    def seeds(self, seeds):
        self.tally = {"undone": 0, "refused": 0, "asked": 0}
        for seed in seeds:
            self.doCleanups()                                                         # the folder of the seed before
            self.setUp()
            self.start(seed)
            try:
                self.change(*(["repair"] if seed % 4 == 3 else []))
                if seed % 8 == 7:                             # a part of a change goes back, and the file has the bytes of the whole one again
                    self.undo()
                    self.by_hand("copy")
                for _ in range(self.rng.randint(0, 6)):
                    self.rng.choice((self.change, self.change, self.change, self.by_hand, self.in_window, self.undo))()
                for _ in range(self.rng.choice((1, 1, 2, 3))):
                    self.undo()
            except AssertionError as e:
                raise AssertionError("seed %d: %s\n  %s" % (seed, e, "\n  ".join(self.steps))) from None


if __name__ == "__main__":
    unittest.main()
