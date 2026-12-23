"""Which tests belong to the fast tier (HP-47). Stdlib only.

Two tiers:

* **fast** (`test/projects/run.sh fast`): the edit loop. Every test that is not marked.
* **full** (`python3 test/projects/tools/run_parallel.py`): every test, the marked ones included. Run it once before ready.

Two marks, each on a test method or a class (subclasses inherit a class's mark), each with a reason:

* `@full_only(why)`: not in the fast tier (it waits for real, has a tight timeout, or is slow by nature).
* `@real_process(why)`: only a process can show it, so its `hp` calls are processes in both modes
  (test/projects/support/inproc.py); a real-process test is full-only too.

A mark never skips a test: plain `python3 -m unittest discover -s projects -t .` (run in test/) runs every test, marked or not.
"""
_FULL = "_hp_full_only"
_REAL = "_hp_real_process"


def _marker(attribute, why):
    if not isinstance(why, str) or not why.strip():
        raise ValueError("a tier mark needs a reason")

    def mark(obj):
        setattr(obj, attribute, why)
        return obj
    return mark


def full_only(why):
    """Leave a test method or a test class out of the fast tier. `why` says why."""
    return _marker(_FULL, why)


def real_process(why):
    """Mark a test method or a test class: its `hp` calls are real processes in both modes, and it is full-only.
    `why` says what only a process shows."""
    return _marker(_REAL, why)


def _find(case, attribute):
    method = getattr(case, getattr(case, "_testMethodName", ""), None)
    return getattr(method, attribute, None) or getattr(type(case), attribute, None)


def why_real(case):
    """Why the test `case` must use processes, or None."""
    return _find(case, _REAL)


def why_full_only(case):
    """Why the test `case` is left out of the fast tier, or None (it is in it)."""
    return _find(case, _FULL) or why_real(case)
