"""hp doctor (docs/projects/09b 7.8): read-only checks of our hooks, our rules and data, and the live state.

This file is the runner and the report (`run`, the CHECKS table that fixes the order of the rows, `render`, `exit_code`). The checks are in
doctordata.py (the person's data), doctorlive.py (the running parts) and doctorhooks.py (hooks and Python); the rows and `Env` in doctorbase.py (M5.2).

The install itself (files, links, the hook entries, versions) is the fork's: `shepherdr doctor` checks it.

Each check returns one `Check` (OK | INFO | WARN | FAIL, a code of the table, a message that names the command to run).
Nothing here writes a file (DOC-3). INFO never changes the exit code (CLI-19: 0 all OK, 1 a warning, 7 a failure).
"""
from hp.doctorbase import EXIT_OK, EXIT_WARN, EXIT_FAIL, warn, Env
from hp.doctorhooks import check_codex_events, check_codex_trust, check_hook_timeout, check_hook_slow, check_hook_python
from hp.doctordata import check_projects, check_names, check_stale_space, check_space_folders, check_notes_dir, check_leadless, check_member_assistant, check_lead_tab, check_sidebar, check_sidebar_settings
from hp.doctorlive import check_labels, check_off, check_news_scope, check_path, check_news, check_nudge, check_unknown, check_enforce, check_sync


CHECKS = (("DOC-CODEX-EVENTS", check_codex_events), ("DOC-CODEX-TRUST", check_codex_trust),
          ("DOC-PROJECTS", check_projects), ("DOC-NAMES", check_names), ("DOC-LABELS", check_labels), ("DOC-OFF", check_off),
          ("DOC-NEWS-SCOPE", check_news_scope), ("DOC-PATH", check_path), ("DOC-NEWS", check_news),
          ("DOC-UNKNOWN", check_unknown), ("DOC-SYNC", check_sync), ("DOC-SIDEBAR", check_sidebar),
          ("DOC-LEAD-TAB", check_lead_tab), ("DOC-NOTES-DIR", check_notes_dir),
          ("DOC-NUDGE", check_nudge), ("DOC-LEADLESS", check_leadless),
          ("DOC-MEMBER-ASSISTANT", check_member_assistant), ("DOC-ENFORCE", check_enforce),
          ("DOC-SIDEBAR-SETTINGS", check_sidebar_settings), ("DOC-HOOK-PYTHON", check_hook_python),
          ("DOC-HOOK-TIMEOUT", check_hook_timeout), ("DOC-HOOK-SLOW", check_hook_slow), ("DOC-STALE-SPACE", check_stale_space), ("DOC-SPACE-FOLDERS", check_space_folders))


def run(ctx, loaded, interval):
    env = Env(ctx, loaded, interval)
    out = []
    for code, check in CHECKS:
        try:
            found = check(env)
            out.extend(found if isinstance(found, list) else [found])      # a check may give one row per project (DOC-9)
        except Exception as e:                       # one broken check never hides the others
            out.append(warn(code, "this check could not run: %s: %s" % (type(e).__name__, e)))
    return out


def exit_code(checks):
    levels = {c.level for c in checks}
    return EXIT_FAIL if "FAIL" in levels else EXIT_WARN if "WARN" in levels else EXIT_OK


def summary(checks, show_all):
    count = lambda level: sum(1 for c in checks if c.level == level)
    text = "%d FAIL, %d WARN, %d INFO, %d OK" % (count("FAIL"), count("WARN"), count("INFO"), count("OK"))
    return text if show_all else text + "; --all shows the rest"


def render(checks, show_all=False):
    """FAIL and WARN rows only (every row with `show_all`), then one summary line (DOC-10)."""
    shown = [c for c in checks if show_all or c.level in ("FAIL", "WARN")]
    shown.sort(key=lambda c: 0 if c.level == "FAIL" else 1) if not show_all else None
    return "\n".join(["%s %s %s" % (c.level, c.code, c.message) for c in shown] + [summary(checks, show_all)])
