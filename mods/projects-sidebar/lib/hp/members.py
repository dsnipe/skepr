"""Members whose Assistant is not running (docs/projects/09b DOC-13, docs/projects/09 CLI-28): read-only, from the Assistants directory (`machines.directory()`, what `herdr-task assistants --json` listed)
and `herdr-app ls`.

Shepherdr lists an Assistant only while its own session runs. When one exits and a plain `claude` is started by hand in the same
tab, the space has no Assistant: `tell-assistant` cannot reach it and `hp peers` leaves it out, silently. This says so.
"""
from hp.adapter import ExternalError


def _shows(resolver, space):
    """The cheap, factual part: what the space's tabs show (docs/projects/09b DOC-13)."""
    tabs = resolver.tabs_of_space(space)
    if tabs is None:
        return "its tabs could not be read"
    named = [t for t in tabs if "assistant" in t[0].lower()]
    if not named:
        return "no tab named like an Assistant"
    name, terminals = named[0]
    agents = [a for shell, a in terminals if not shell]
    if agents:
        return "its tab '%s' runs a plain agent session (%s)" % (name, ", ".join(agents))
    if terminals:
        return "its tab '%s' runs only a shell (%s)" % (name, ", ".join(a for _s, a in terminals))
    return "its tab '%s' has no terminal" % name


def missing(model, resolver, projects=None):
    """[{space, project, led, shows}] for the local spaces of `projects` (default: all) that have no Assistant, each space once.

    `led` is False for the spaces of a project without a lead. The spaces are the lead space (whatever the lead is: the
    Assistant of a space lead is the lead, that of a tab lead's space an implicit member) and the members. Spaces of other machines
    are not judged. Raises ExternalError when the Assistants cannot be listed."""
    local = resolver.local_machine()
    listed = {"%s/%s" % (a.get("machine"), a.get("space")) for a in resolver.assistants() if isinstance(a, dict)}      # live ids
    out, seen = [], set()
    for slug, project in sorted(model.projects.items()):
        if (projects is not None and slug not in projects) or project.status != "active":      # a paused project is not judged (DOC-13)
            continue
        for space in ([project.lead] if project.lead else []) + list(project.members):
            if space in seen or space.rpartition("/")[0] != local:
                continue
            seen.add(space)
            if resolver.live_of(space) not in listed:      # a space opened again has a new id (HP-40)
                out.append({"space": space, "project": slug, "led": project.lead is not None,
                            "is_lead": space == project.lead and not project.lead_tab, "shows": _shows(resolver, space)})
    return out


def sentence(name, shows, is_lead=False):
    if is_lead:                  # the Assistant of a space lead IS the lead
        return "the lead %s has no Assistant running: %s; members and news cannot reach it with tell-assistant. Open the space's Assistant from the Herdr window." % (name, shows)
    return "member %s has no Assistant running: %s; the lead cannot reach it with tell-assistant. Open the space's Assistant from the Herdr window." % (name, shows)
