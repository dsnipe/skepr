// Skepr's always-on service (3.1, service/main.ts): while it runs, it does the background work that doesn't hang on
// what this window shows (the task tick, serving secrets to other machines), so the window leaves that to it: one runs
// it at a time. Gone (stopped, not installed), the window does it again, as in 3.0, and starts the service once a
// minute at most. The service's health says whether it took the work over (jobs).
// Shared: the source is lib/service.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/service.js, never a mod's copy, then run bin/sync-shared.

import { exec } from "herdr";
import { dirsReady } from "./dirs.js";
import { Once } from "./once.js";
import { every, go, holder } from "./repeat.js";
import { localService, serviceFile } from "./local.js";

// A service that hangs stays "running" to systemd and launchd, so starting it does nothing: it has to be ended first.
const MISS_MS = 5000;       // how long one look waits for the answer
const MISSES = 3;           // looks in a row without one (10 s apart: about half a minute)
const GAP_MS = 60000;       // a longer pause between looks (the computer slept): counted from the start again
const BUSY = 2;             // the machine is overloaded above this load per core

const START = 'systemctl --user start skepr.service 2>/dev/null || launchctl kickstart "gui/$(id -u)/dev.skepr.service" 2>/dev/null; true';

// $1: a pid. Says about that process: its state, the CPU time it has used, its command line, the load and the cores;
// "gone" when there is none. /proc where there is one (busybox's ps lacks these), else ps.
export const LOOK = `p=$1
if [ -r "/proc/$p/stat" ]; then
  s=$(sed 's/^.*) //' "/proc/$p/stat"); c=$(tr '\\0' ' ' < "/proc/$p/cmdline")
  printf '%s\\n' "$s" | awk '{print $1; print $12 + $13}'
else
  c=$(ps -ww -o command= -p "$p") || { echo gone; exit 0; }
  ps -o state= -o time= -p "$p" | awk '{print $1; print $2}'
fi
printf '%s\\n' "$c"
if [ -r /proc/loadavg ]; then cut -d' ' -f1 /proc/loadavg; else sysctl -n vm.loadavg | awk '{print $2}'; fi
getconf _NPROCESSORS_ONLN`;

// $1: the pid, $2: where the restarts are written down. Ends that process when it is still Skepr's service, unless one
// was ended in the last 10 minutes or three in the last hour (a service that hangs again and again is left to be seen,
// not restarted for ever); then asks for the service to be started (systemd and launchd also do so by themselves).
export const END = `p=$1 f=$2 now=$(date +%s)
ours() { case "$(tr '\\0' ' ' 2>/dev/null < "/proc/$p/cmdline" || ps -ww -o command= -p "$p" 2>/dev/null)" in *bun*/.local/share/skepr/service/main.ts|*bun*/.local/share/skepr/service/main.ts" ") return 0;; esac; return 1; }
ours || exit 0
past=$(awk -v n="$now" '$1 > n - 3600' "$f" 2>/dev/null)
last=$(printf '%s\\n' "$past" | tail -n 1)
if [ -n "$last" ] && { [ $((now - last)) -lt 600 ] || [ "$(printf '%s\\n' "$past" | wc -l)" -ge 3 ]; }; then echo held; exit 0; fi
printf '%s\\n' $past "$now" > "$f" || exit 0
kill -TERM "$p" 2>/dev/null
i=0; while [ $i -lt 6 ] && ours; do sleep 0.5; i=$((i + 1)); done
if ours; then kill -KILL "$p" 2>/dev/null; fi
echo "$(date -u +%FT%TZ) the window ended the service (pid $p): it did not answer" >> "\${f%/*}/service.log"
${START}
echo ended`;

let runs = false, startedAt = 0;
let misses = 0, last = null, still = 0, lookedAt = 0;
const looking = new Once(2 * 60000); // a look cut off by Herdr runs no `finally`: it mustn't be the last one

// The service does the background work now.
export const serviceRuns = () => runs;

/**
 * Whether a service that has not answered `misses` looks in a row hangs, or only is slow. On a machine with time to
 * spare, three unanswered looks are not slowness. On an overloaded one a healthy service is waiting its turn: it is
 * runnable, or it got some CPU between looks; only one that sleeps (or is stopped) and has used none for
 * three looks running (`still`: the looks since its CPU time last moved), with the requests waiting for it, is not
 * even trying.
 */
export function hangs({ misses, state, still, load, cores }) {
  if (misses < MISSES) return false;
  if (load <= BUSY * cores) return true;
  return still >= MISSES - 1 && /^[STI]/.test(state);
}

/** One look at a service that didn't answer: counts the miss, and ends the service when it hangs. */
async function missed() {
  const f = await serviceFile().catch(() => null);
  if (!Number.isInteger(f?.pid) || f.pid <= 1) return void (misses = 0);
  const r = await exec("sh", ["-c", LOOK, "sh", String(f.pid)]);
  const [state, cpu, command, load, cores] = String(r?.stdout ?? "").split("\n");
  // only ever Skepr's own service, by the pid it wrote itself
  if (!/bun[^ ]* .*\/\.local\/share\/skepr\/service\/main\.ts *$/.test(command ?? "")) return void (misses = 0);
  if (!misses || last?.pid !== f.pid) { misses = 0; last = null; }
  still = last?.cpu === cpu ? still + 1 : 0;
  last = { pid: f.pid, cpu };
  misses++;
  if (!hangs({ misses, state, still, load: Number(load), cores: Number(cores) || 1 })) return;
  misses = 0;
  await exec("sh", ["-c", END, "sh", String(f.pid), `${(await dirsReady()).service}/hung-restarts`]);
}

export async function check(cx) {
  const n = looking.take();
  if (!n) return;
  try {
    if (Date.now() - lookedAt > GAP_MS) misses = 0;
    lookedAt = Date.now();
    // only Skepr's own service counts (local.js): another app on its port is "not answering"
    const r = (await localService(cx, MISS_MS).catch(() => null))?.health ?? null;
    runs = r?.jobs === true;
    if (r) return void (misses = 0);
    await missed().catch(() => {});
    // Not answering: start it (its systemd user unit or launchd agent), at most once a minute.
    if (Date.now() - startedAt > 60000) {
      startedAt = Date.now();
      exec("sh", ["-c", START]).catch(() => {});
    }
  } finally {
    looking.done(n);
  }
}

// From the always-loaded tab bar's init, of every view of it: one of them looks, now and every 10 s.
export function watchService(cx) {
  const mine = holder(cx, "service", (cx) => {
    looking.drop();
    go(cx, async (cx) => check(cx));
  });
  every(cx, 10000, async (cx) => { if (mine()) await check(cx); });
}
