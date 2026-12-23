"""Where the time of a hook run went (HP-38, HK-TO-4): phases of the run and the outside calls it waited on.

Cheap on purpose (a few list appends and one clock read each, well under a millisecond a run) and bounded; it never raises.
The result is written into the line of DATA/log/hook-timing.jsonl only for a slow run (HK-TO-3).
"""
import time

MAX_CALLS = 24      # a run makes a handful of outside calls; more than this are counted, not listed
MAX_PHASES = 16


class _Phase:
    __slots__ = ("trace", "name", "t0")

    def __init__(self, trace, name):
        self.trace, self.name = trace, name

    def __enter__(self):
        self.t0 = time.monotonic()
        return self

    def __exit__(self, *exc):
        self.trace.add_phase(self.name, time.monotonic() - self.t0)
        return False


class Trace:
    def __init__(self, started):
        self.started = started          # time.monotonic() at the start of the run
        self._phases = {}
        self._calls = []
        self.dropped = 0

    def phase(self, name):
        return _Phase(self, name)

    def add_phase(self, name, seconds):
        if name in self._phases or len(self._phases) < MAX_PHASES:
            self._phases[name] = self._phases.get(name, 0.0) + seconds

    def call(self, name, t0, result):
        """One outside call that began at monotonic time `t0`: result is ok | timeout | deadline | error | cache."""
        if len(self._calls) < MAX_CALLS:
            self._calls.append((name, time.monotonic() - t0, result))
        else:
            self.dropped += 1

    def as_dict(self):
        out = {"phases": {k: int(round(v * 1000)) for k, v in self._phases.items()},
               "calls": [{"c": n, "ms": int(round(s * 1000)), "r": r} for n, s, r in self._calls]}
        if self.dropped:
            out["calls_dropped"] = self.dropped
        return out
