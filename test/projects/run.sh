#!/bin/sh
# One entry point for the test levels (docs/projects/10-test-plan.md section 2). No live Herdr is needed.
#   test/projects/run.sh fast [selector ...]         the edit loop: the fast tier
#   test/projects/run.sh [all|unit|integration]      all = test/projects/tools/run_parallel.py (one process per module, serial lane for the
#                                            timing-sensitive ones); unit|integration = discover, serial
#   test/projects/run.sh serial                      the old single-process run: python3 -m unittest discover -s projects -t . -v (in test/)
# HP_TEST_PROCESS=real runs every hp and hook call as a process (default: inproc, in the test process).
cd "$(dirname "$0")/.." || exit 2
case "${1:-all}" in
  all) [ $# -gt 0 ] && shift; exec python3 projects/tools/run_parallel.py "$@" ;;
  fast) shift; exec python3 projects/tools/run_parallel.py --fast "$@" ;;
  serial) exec python3 -m unittest discover -s projects -t . -v ;;
  unit|integration) exec python3 -m unittest discover -s "projects/$1" -t . -v ;;
  *) echo "usage: test/projects/run.sh [all|fast|serial|unit|integration]" >&2; exit 2 ;;
esac
