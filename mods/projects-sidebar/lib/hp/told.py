"""What `herdr-task tell` wrote down of the messages it brought (herdr_task/tell.py, SF-201), read for rule 8's "answer"."""


def brought(entries, origins, receiver, now, window_s):
    """Whether words that one of `origins` (terminal addresses) began were brought to `receiver`, or are on their way to it, within the window."""
    at, origins = now.timestamp() * 1000, set(origins)
    for e in entries:
        began = e.get("origin") if isinstance(e.get("origin"), dict) else {}
        goal = e.get("goal") if isinstance(e.get("goal"), dict) else {}
        when = e.get("at")
        if began.get("at") in origins and isinstance(when, (int, float)) and 0 <= at - when <= window_s * 1000 and \
                (receiver == goal.get("at") or receiver in [x for x in e.get("to") or [] if isinstance(x, str)]):
            return True
    return False
