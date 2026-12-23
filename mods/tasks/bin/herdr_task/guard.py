"""A task's agent can't take down the session it runs in (SHEP-323).

On 2026-11-23 a task's agent tried a throwaway herdr-core with `export HC_SESSION=<test>` in one shell call and a
bare `hc server stop` in the next. Each call is a new shell, so the export was gone: the terminal's own session was
back, and the stop took down the live core with every Assistant and task agent in it. Ported from upstream 3.2; here
task agents run in herdr-core's "default" session, the Herdr window's own.

So every task agent starts with a folder of small stand-ins first on its PATH (guard_argv): hc, herdr-core,
systemctl, launchctl, pkill, killall and skepr. Each runs the real one, except for what would stop, restart, replace or
reconfigure the live session: `hc server stop|restart` aimed at a protected session, `hc update`, systemctl
or launchctl stopping or restarting herdr-core's, Herdr's or Skepr's units, pkill/killall naming herdr-core or Skepr, and
`skepr install|update|uninstall|migrate|web|secrets` on the real home. Those are refused with why and how to do it
right (a throwaway session named on the same command). Protected sessions: the one the task runs in
(HERDR_GUARD_SESSION, set at launch) and "default". The person does those from their own terminal; nothing inside a
task's terminal can say yes for them.

The guard is found through PATH, so a shell that reads the person's profile again can put the real hc first. Codex runs
its commands in a login shell, which does that: codex_no_login turns it off for task agents.

It's a guard against mistakes, not against an agent set on getting round it (a full path to the real hc does).
"""
import os

import shlex

GUARDED = ("hc", "herdr-core", "systemctl", "launchctl", "pkill", "killall", "skepr",
           "shepherdr")   # its name before: a machine not updated yet still has that command

# One POSIX sh script for every name: it looks at $0's name, then runs the next one of that name on PATH after its
# own folder. Exit 77 when it refuses.
SCRIPT = r'''#!/bin/sh
# Skepr's guard (SHEP-323): a task's agent can't take down the session it runs in. Written by herdr-task
# (herdr_task/guard.py); edits here are overwritten.
me=${0##*/}
here=$(cd "${0%/*}" 2>/dev/null && pwd -P)
own=${HERDR_GUARD_SESSION:-default}

refuse() {
  echo "Skepr refused: $1" >&2
  echo "A task's terminal can't stop, restart, update or reconfigure the live session it runs in ($own), nor" >&2
  echo "Skepr's own services. Tests use a throwaway session named on the same command, every time:" >&2
  echo "  HC_SESSION=<throwaway> hc server stop     (an export from an earlier shell call is gone)" >&2
  echo "If the person wants the live one changed, they do it from their own terminal." >&2
  exit 77
}

# HC_SOCKET names a core by its socket, whatever HC_SESSION says: this terminal's own, or a protected session's
live_socket() {
  [ -n "${HC_SOCKET:-}" ] || return 1
  [ "$HC_SOCKET" = "${HC_TERMINAL_SOCKET:-}" ] && return 0
  case "${HC_SOCKET##*/}" in "$own.sock"|default.sock) return 0 ;; esac
  return 1
}

protected() {
  case "$1" in "$own"|default) return 0 ;; esac
  return 1
}

hc_check() {
  cmd= sub=
  for a in "$@"; do
    case "$a" in
      -h|--help|help) return 0 ;;
      -*) ;;
      *) if [ -z "$cmd" ]; then cmd=$a; elif [ -z "$sub" ]; then sub=$a; fi ;;
    esac
  done
  target=${HC_SESSION:-default}
  case "$cmd" in
    server)
      case "$sub" in stop|restart)
        protected "$target" && refuse "\`$me server $sub\` here would $sub the live session \"$target\""
        live_socket && refuse "\`$me server $sub\` with HC_SOCKET=$HC_SOCKET would $sub the live session" ;;
      esac ;;
    update) refuse "\`$me update\` replaces the herdr-core every live session runs on" ;;
    serve|hold)
      protected "$target" && refuse "\`$me $cmd\` here would start a second core on the live session \"$target\""
      live_socket && refuse "\`$me $cmd\` with HC_SOCKET=$HC_SOCKET would start a second core on the live session" ;;
  esac
  return 0
}

systemctl_check() {
  verb= hit=
  for a in "$@"; do
    case "$a" in
      stop|restart|try-restart|reload-or-restart|try-reload-or-restart|kill|disable|mask|isolate|reload|edit|revert|link|set-property)
        [ -z "$verb" ] && verb=$a ;;
      -*) ;;
      hc-serve*|hc-hold*|hc-shutdown*|herdr-core*|skepr*|shepherdr*|herdr-*) hit=$a ;;
    esac
  done
  [ -n "$verb" ] && [ -n "$hit" ] && refuse "\`systemctl $verb $hit\` would touch the live herdr-core or Skepr"
  return 0
}

launchctl_check() {
  verb= hit= force=
  for a in "$@"; do
    case "$a" in
      -k) force=1 ;;
      -*) ;;
      *)
        if [ -z "$verb" ]; then verb=$a
        else case "${a##*/}" in *skepr*|*shepherdr*|*herdr*|*hc-serve*|*hc-hold*) hit=$a ;; esac; fi ;;
    esac
  done
  case "$verb" in
    bootout|unload|remove|stop|kill|disable) ;;
    kickstart) [ -n "$force" ] || return 0 ;;
    *) return 0 ;;
  esac
  [ -n "$hit" ] && refuse "\`launchctl $verb $hit\` would touch the live herdr-core, Herdr or Skepr"
  return 0
}

kill_check() {
  for a in "$@"; do
    case "$a" in
      hc|*herdr-core*|*skepr*|*shepherdr*|*hc-serve*|*hc-hold*|*"service/main.ts"*)
        refuse "\`$me $a\` would end the live herdr-core or Skepr" ;;
    esac
  done
  return 0
}

skepr_check() {
  cmd= root= dry=
  for a in "$@"; do
    case "$a" in
      -h|--help) return 0 ;;
      --root|--root=*) root=1 ;;
      --dry-run) dry=1 ;;
      -*) ;;
      *) [ -z "$cmd" ] && cmd=$a ;;
    esac
  done
  case "$cmd" in
    install|update|uninstall|migrate)
      if [ -z "$root$dry" ]; then
        refuse "\`skepr $cmd\` would change the live install (use --root <scratch> for a try)"
      fi ;;
    web|secrets)
      case " $* " in *" status "*|*" where "*) ;; *) refuse "\`skepr $cmd\` would reconfigure the live Skepr" ;; esac ;;
  esac
  return 0
}

case "$me" in
  hc|herdr-core) hc_check "$@" ;;
  systemctl) systemctl_check "$@" ;;
  launchctl) launchctl_check "$@" ;;
  pkill|killall) kill_check "$@" ;;
  skepr|shepherdr) skepr_check "$@" ;;
esac

# the real one: the first of that name on PATH that isn't in this folder
real=
rest=$PATH
while [ -n "$rest" ]; do
  d=${rest%%:*}
  case "$rest" in *:*) rest=${rest#*:} ;; *) rest= ;; esac
  [ -n "$d" ] || d=.
  [ "$(cd "$d" 2>/dev/null && pwd -P)" = "$here" ] && continue
  if [ -f "$d/$me" ] && [ -x "$d/$me" ]; then real=$d/$me; break; fi
done
[ -n "$real" ] || { echo "$me: command not found" >&2; exit 127; }
exec "$real" "$@"
'''


def guard_dir(store=None):
    """The guard's folder (written when missing or changed): beside the task lists, so every machine's herdr-task
    has its own."""
    if store is None:
        from .base import STORE as store
    d = os.path.join(store, ".guard", "bin")
    os.makedirs(d, exist_ok=True)
    main = os.path.join(d, "guard.sh")
    try:
        with open(main) as f:
            same = f.read() == SCRIPT
    except OSError:
        same = False
    if not same:
        tmp = f"{main}.{os.getpid()}"
        with open(tmp, "w") as f:
            f.write(SCRIPT)
        os.chmod(tmp, 0o755)
        os.replace(tmp, main)
    for name in GUARDED:
        p = os.path.join(d, name)
        if os.path.islink(p) and os.readlink(p) == "guard.sh":
            continue
        try:
            os.remove(p)
        except FileNotFoundError:
            pass
        os.symlink("guard.sh", p)
    return d


def own_session():
    """The herdr-core session this herdr-task works in: the one a task it starts must not take down."""
    return os.environ.get("HC_SESSION") or "default"


# Run after the person's interactive shell (in_shell) has read its rc files, which put ~/.local/bin (the real hc)
# first: the guard goes first again, and the agent and the shells it opens inherit it.
def guard_argv(argv, session=None, store=None):
    """argv run with the guard first on PATH and the live session it protects (see the module's words)."""
    try:
        d = guard_dir(store)
    except OSError:
        return argv   # a guard that can't be written never stops a task from starting
    return ["sh", "-c", 'export PATH="$0:$PATH" HERDR_GUARD_SESSION="$1"; shift; exec "$@"', d, session or own_session(), *argv]


def guard_line(shell, session=None, store=None):
    """The same, as words to put before a command typed into a shell (revive.py), or "" where it can't be said."""
    name = os.path.basename(shell or "")
    if name not in ("bash", "zsh", "sh", "dash", "ksh", "fish"):
        return ""
    try:
        d = guard_dir(store)
    except OSError:
        return ""
    d, s = shlex.quote(d), shlex.quote(session or own_session())
    if name == "fish":
        return f"set -x PATH {d} $PATH; set -x HERDR_GUARD_SESSION {s}; "
    return f'export PATH={d}:"$PATH" HERDR_GUARD_SESSION={s}; '


CODEX_NO_LOGIN = ["-c", "allow_login_shell=false"]


def codex_no_login(argv):
    """argv with Codex's login shell off: it reads the person's profile, which puts the real hc first again. Any
    other agent's argv is returned as it is. The Codex word is the first one, or the one after env's settings or a
    wrapper's words, as long as no other agent's word comes before it."""
    argv = list(argv)
    for i, a in enumerate(argv):
        name = os.path.basename(str(a))
        if name == "claude":
            break
        if name == "codex":
            if argv[i + 1:i + 3] == CODEX_NO_LOGIN:
                return argv
            return argv[:i + 1] + CODEX_NO_LOGIN + argv[i + 1:]
    return argv
