"""How long the agent host lets our hooks run, and how much of that a run may use itself (HP-30, Q-45; docs/projects/09a HK-TO-1..3).

One place for the numbers, with no imports, so that both Skepr's installer (the `timeout` it writes into the agents' hook configs)
and the hook run (its own deadline) read the same table, and a hook run does not load more than this for it (HK-PERF-1).
"""

TIMEOUT_S = {"session-start": 15, "pre-tool-use": 10, "user-prompt-submit": 15}   # the host's limit per event, in the agent's config
DEADLINE_FRACTION = 0.8      # a run starts no external call past this share of its limit and cuts a running one there
SLOW_S = 3.0                 # a run that takes longer than this (or hits its deadline) leaves a line in hook-timing.jsonl
MAX_LOG_BYTES = 100_000      # hook-timing.jsonl is cut to its last KEEP_LINES lines when it grows past this (HK-TO-3)
KEEP_LINES = 300
CALL_S = 3                   # one external call (adapter timeout of a hook run), unchanged since step 3
WINDOW_S = 1.0               # the one `herdr-app ls` of a hook run (HK-TO-5): a window macOS put to sleep answers late or not at all


def deadline_s(event):
    """Seconds after the start of a run at which it must stop asking others (12 s for the 15 s events, 8 s for the 10 s one)."""
    return TIMEOUT_S[event] * DEADLINE_FRACTION
