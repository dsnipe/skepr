"""`hp note`: which role block a terminal gets and what it says (docs/projects/09a 5.1, docs/projects/09b 8).

Pure functions: the caller (hp.hookrole, hp.cmdread) loads the file, resolves the actor and handles errors (fail-open, GEN-6).
"""
import json
import os
import time

from hp import render, schema
from hp.schema import Endpoint

# The hard ceiling and the lint thresholds of HK-SS-2 / PR-12 (characters of the delivered text).
LIMITS = {"lead": (6000, 8000), "member": (2500, 2500), "tab": (1200, 1200),     # kind -> (warn above, fail above)
          "lead-tab": (6000, 8000)}                                                       # a tab lead (HK-SS-14)
ROLE_ATTR = {"lead-tab": "lead"}                                                # role="..." of the <hp-role> block
ADDON_ID = "projects"                                                           # GEN-8


class NoteError(Exception):
    """The block cannot be built; the message goes to the log, the hook stays silent."""


def _project_of(actor, model):
    role, slug = model.role_of(actor.space) if actor.space else ("none", None)
    return role, model.projects.get(slug) if slug else None


def inconsistency(actor, model):
    """Why an Assistant's resolved role disagrees with the file (HK-SS-5), or None."""
    if actor.kind != "assistant" or actor.role not in ("lead", "member") or not actor.space:
        return None
    role, slug = model.role_of(actor.space)
    if (role, slug) != (actor.role, actor.project):
        return "actor says %s of %s, the file says %s of %s" % (actor.role, actor.project, role, slug)
    return None


def _tab_links(actor, model):
    """Directed rules whose sender is this tab (`from` of a link; HK-SS-13)."""
    return [(link, dst) for link, src, dst in model.directed_links()
            if src.kind == "tab" and link.src == src and model.in_endpoint(actor, src)]


def role_tabs(model):
    """The tab names that can have a role block: the lead tabs, and the tabs a link lets send (the only two a tab gets one for, HK-SS-13)."""
    return ([p.lead_tab for p in model.projects.values() if p.lead_tab]
            + [src.name for link, src, _dst in model.directed_links() if src.kind == "tab" and link.src == src])


def select(actor, model):
    """'lead' | 'member' | 'tab' | None. Exactly one block, priority lead > member > tab (HK-SS-4);
    workers, people, outsiders, unknown and unclear terminals get nothing (HK-SS-13)."""
    if actor.ambiguous or actor.confidence == "low" or actor.kind not in ("assistant", "tab"):
        return None
    role, _project = _project_of(actor, model)
    if role not in ("lead", "member"):
        return None
    if actor.kind == "assistant":
        if actor.role != role or inconsistency(actor, model):
            return None
        project = _project_of(actor, model)[1]
        return "member" if project.lead_tab else role      # the lead is a tab: the lead space's Assistant is a member too (HK-SS-14)
    if actor.role == "lead" and _project_of(actor, model)[1].lead_tab:     # a terminal of the lead tab
        return "lead-tab"
    return "tab" if actor.tab and _tab_links(actor, model) else None


def size_verdict(kind, length):
    warn, fail = LIMITS[kind]
    return "failure" if length > fail else "warning" if length > warn else "ok"


def guard_size(kind, text):
    """The text, or None when it is over the hard limit (the block is then not emitted)."""
    return None if size_verdict(kind, len(text)) == "failure" else text


# ---- values for the placeholders ---------------------------------------------------------------

CAPS = (None, 12, 8, 6, 4, 3, 2, 1, 0)      # how many member / link rows to list, tried in this order (HK-SS-2)
NOTE_MAX = 160                              # a link note longer than this is cut in the text
NAME_MAX = 100                              # so are titles, space and tab names


def _one_line(text, limit=NAME_MAX):
    """Names, titles and notes come from user files: one line, so they cannot add a heading or a bullet."""
    line = " ".join(str(text).split())
    return line if limit is None or len(line) <= limit else line[:limit - 1].rstrip() + "…"


def _ref(space, actor, live_of=None):
    """The id to give `herdr-task tell-assistant`: bare on the reader's own machine, `<machine>/<id>` elsewhere. `live_of` turns the
    recorded id of a space that was closed and opened again into the id it has now (HP-40, WHO-20): the one a message can reach."""
    space = live_of(space) if live_of else space
    machine, _, bare = space.rpartition("/")
    return bare if machine == actor.machine else space


def _label(endpoint, name_of, model, own):
    """An end of a link in words that `herdr-task tell` takes too. own: the slug of the reader's project."""
    leads = next((p for p in model.projects.values() if p.bound and (p.lead, p.lead_tab) == (endpoint.space, endpoint.name)), None)
    if leads:                                   # wherever it sits now (PJ-47)
        return "the project's lead" if leads.slug == own else "the lead of project %s" % _one_line(leads.title or leads.slug)
    if endpoint.kind == "tab":
        return 'tab "%s" in %s' % (_one_line(endpoint.name), _one_line(name_of(endpoint.space)))
    return "the Assistant of %s" % _one_line(name_of(endpoint.space))


def _link_line(link, name_of, model, own):
    verb = "and %s may message each other" if link.bidirectional else "may message %s"
    line = "- %s %s" % (_label(link.src, name_of, model, own), verb % _label(link.dst, name_of, model, own))
    return line + (": %s" % _one_line(link.note, NOTE_MAX) if link.note else "")


def _rows(rows, cap, empty, hp_path):
    """The rows as lines; with a cap, the rest is announced instead of silently dropped."""
    if not rows:
        return empty
    shown = rows if cap is None else rows[:cap]
    lines = list(shown)
    if len(shown) < len(rows):
        lines.append("- … and %d more (see `%s peers`)" % (len(rows) - len(shown), hp_path))
    return "\n".join(lines)


NOTES_SECTION = ("## Notes\nKeep `CONTRACTS.md` (what each repository promises the others: API shapes, names, versions, who owns what) and "
                 "`DECISIONS.md` (a dated line per decision: what, why, who decided) in {dir}, never in a member's repository. "
                 "Create them when the first contract or decision comes up. Read CONTRACTS.md before you hand out work that touches a "
                 "contract; when a member reports a change, update it and tell the members it touches.\n\n")


def _notes_values(project, home):
    """The placeholders about the lead's notes (PJ-36, PR-21): nothing is mentioned, and no file is asked for, without notes_dir."""
    if not project.notes_dir:
        return {"notes_dir": "", "notes_section": "", "notes_where": "in your own memory notes", "notes_files": ""}
    path = schema.expand_path(project.notes_dir, home or os.path.expanduser("~"))
    # Literal: a folder like /x/R&D must reach the lead unchanged (its `<` and `>` are still escaped)
    return {"notes_dir": render.Literal(path), "notes_section": render.Literal(NOTES_SECTION.format(dir=_one_line(path, None))),
            "notes_where": render.Literal("in %s/DECISIONS.md" % _one_line(path, None)), "notes_files": ", then CONTRACTS.md and DECISIONS.md"}


def values_for(kind, model, actor, name_of, hp_path, cap=None, home=None, live_of=None):
    role, project = _project_of(actor, model)
    ref = lambda space, who: _ref(space, who, live_of)
    clean_name = lambda space: _one_line(name_of(space))
    values = {"id_note": " (id %s)" % project.slug if schema.readable(project.slug, project.title or project.slug) else "",
              "project": project.slug, "said": _one_line(schema.said_name(project.slug, project.title or project.slug)), "title": _one_line(project.title or project.slug), "hp_path": hp_path,
              "lead_name": clean_name(project.lead), "lead_is": "the Assistant of %s" % clean_name(project.lead),
              "space_name": clean_name(actor.space)}
    values.update(_notes_values(project, home))
    if project.lead_tab:
        values.update(lead_space_name=clean_name(project.lead),
                      lead_assistant="%s, space %s" % (clean_name(project.lead), ref(project.lead, actor)),
                      lead_name="the person's own session in %s" % clean_name(project.lead),
                      lead_is="the person's own session in %s, in whatever tab they put it" % (
                          "your own space" if actor.space == project.lead else "the space %s" % clean_name(project.lead)))
    mine = [l for l in project.links if actor.space in (l.src.space, l.dst.space)]
    if kind in ("lead", "lead-tab"):
        # a tab lead: the lead space's Assistant is a member too, listed first (PJ-33)
        everyone = ([project.lead] if project.lead_tab else []) + list(project.members)
        members = ["- %s (space %s)" % (clean_name(m), ref(m, actor)) for m in everyone]
        values["members"] = _rows(members, cap, "- (none yet)", hp_path)
        values["links"] = _rows([_link_line(l, name_of, model, project.slug) for l in project.links], cap, "- (none)", hp_path)
    elif kind == "member":
        values["links"] = _rows([_link_line(l, name_of, model, project.slug) for l in mine], cap, "- (none: only the project lead)", hp_path)
    else:
        values["tab"] = _one_line(actor.tab)
        # Q-8, SF-205: its own space is always open, so it is named once, and a link inside it adds nothing
        own = "- your own space, %s: its Assistant and its other tabs (always allowed)" % clean_name(actor.space)
        values["targets"] = _rows(
            [own] + ["- %s%s" % (_label(dst, name_of, model, project.slug), ": %s" % _one_line(link.note, NOTE_MAX) if link.note else "")
                     for link, dst in _tab_links(actor, model) if dst.space != actor.space],
            cap, "- (nobody)", hp_path)
    return values


def render_role(prompts_dir, kind, model, actor, hp_path, name_of, cap=None, home=None, live_of=None):
    """The role text for `kind` with every placeholder filled; raises NoteError / render.RenderError."""
    path = os.path.join(prompts_dir, kind + ".md")
    try:
        with open(path, encoding="utf-8") as f:
            raw = f.read()
    except OSError as e:
        raise NoteError("cannot read prompt %s: %s" % (path, e))
    _meta, body = render.split_frontmatter(raw)
    return render.fill(body.strip(), values_for(kind, model, actor, name_of, hp_path, cap, home, live_of))


def build_block(prompts_dir, kind, model, actor, hp_path, name_of, home=None, live_of=None):
    """The full <hp-role> block. A project with many members or links gets shorter lists (the dropped rows are
    announced, `hp peers` has them all) until the text fits the ceiling; raises NoteError only if even that fails."""
    warn = LIMITS[kind][0]
    text = None
    for cap in CAPS:
        text = render_role(prompts_dir, kind, model, actor, hp_path, name_of, cap, home, live_of)
        if len(text) <= warn:
            break
    if guard_size(kind, text) is None:
        raise NoteError("the %s text is %d characters, over the hard limit %d" % (kind, len(text), LIMITS[kind][1]))
    return render.make_block(actor.project, ROLE_ATTR.get(kind, kind), text)


def format_output(block, fmt):
    """text: the block; claude and codex: one JSON line (HK-SS-2, HK-SS-3; one constant switches Codex)."""
    if fmt == "text":
        return block
    return json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": block}},
                      ensure_ascii=False)


# ---- GEN-8 and the log -------------------------------------------------------------------------

def switched_off(home):
    """True when `everywhere.off` in Skepr's settings names this add-on; an unreadable file switches nothing off."""
    for name in ("skepr", "shepherdr"):   # where they are, or were until Skepr's data moves
        try:
            with open(os.path.join(home, ".config", name, "settings.json"), encoding="utf-8") as f:
                off = json.load(f).get("everywhere", {}).get("off", [])
            return isinstance(off, list) and ADDON_ID in off
        except FileNotFoundError:
            continue
        except (OSError, ValueError, AttributeError):
            return False
    return False


def log_line(data_dir, message, now=None):
    """Append to DATA/log/hp.log; never raises (a log failure must not break a hook)."""
    try:
        path = os.path.join(data_dir, "log", "hp.log")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", now or time.gmtime())
        with open(path, "a", encoding="utf-8") as f:
            f.write("%s %s\n" % (stamp, " ".join(str(message).split())))
    except OSError:
        pass
