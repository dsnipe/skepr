#!/bin/sh
# herdr-projects hook entry point (docs/projects/09a 5.0, HK-0). Usage: hp-hook.sh <event>, the hook JSON on stdin.
# Thin on purpose: all JSON is built in Python (bash 3.2 here-docs are a trap, see Shepherdr's session-note.sh).
# Silent (empty output, exit 0) outside Herdr, without python3 and for events we do not handle: fail-open (GEN-6).
case "$1" in
  session-start|pre-tool-use|user-prompt-submit) ;;
  *) exit 0 ;;
esac
[ -n "$HC_TERMINAL_ID" ] || exit 0
# a nested run silences only the role block (HK-SS-11); a send is checked wherever it is typed
{ [ -z "$HP_HOOK_RUN" ] || [ "$1" != session-start ]; } || exit 0
command -v python3 >/dev/null 2>&1 || exit 0
HERE=$(cd "$(dirname "$0")" 2>/dev/null && pwd) || exit 0
HP="$HERE/../bin/hp"
[ -f "$HP" ] || exit 0
# no exec: a crashing or too old python must not turn into a hook error (GEN-6); hp logs its own errors.
# Exit 2 is passed on: that is the refusal variant "reason on stderr" (HK-PT-10, pretool.DENY_MODE); stderr of
# the other events is dropped.
if [ "$1" = pre-tool-use ]; then
  python3 "$HP" hook "$1"
  [ "$?" -eq 2 ] && exit 2
else
  python3 "$HP" hook "$1" 2>/dev/null
fi
exit 0
