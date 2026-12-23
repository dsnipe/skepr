// Delivering an answer to a waiting hook (mods/chat/ask-hook.sh prints it as Claude's decision), the one way every copy of
// a card does it: the chat's (mods/chat) and the Tasks panel's (mods/tasks, "in Tasks"). Also another machine's asks, read
// and answered through `hc exec`, as the service does (service/asks.ts).
// Shared: the source is lib/ask-answer.js; bin/sync-shared copies it into the mods in lib/COPIES.
import { exec, writeTextFile } from "herdr";

// First how it went (the hook's end/<id>), for the ask's other copies: they read it once the request is gone.
export async function answerAsk(dir, id, text, how) {
  if (how) await writeTextFile(`${dir}/end/${id}`, `${how}\n`, null).catch(() => {});
  await writeTextFile(`${dir}/ans/${id}.json`, text, null).catch(() => {});
}
// Another machine's asks (SHEP-139): each request there still waiting for this terminal ($1) whose hook lives, one line
// each ("req", its id, its JSON), then how each id given after it ended ("end", its id, the hook's words).
export const ASKS_THERE = 'd="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/data/chat-asks"';
export const REMOTE_LIST = `${ASKS_THERE}; t=$1; shift
for f in "$d/req/$t".*.json; do [ -f "$f" ] || continue; n=\${f##*/}; n=\${n%.json}; [ -f "$d/ans/$n.json" ] && continue
  kill -0 "\${n##*.}" 2>/dev/null || continue; printf 'req\\t%s\\t' "$n"; tr '\\n\\t' '  ' < "$f"; echo; done
for n in "$@"; do [ -f "$d/end/$n" ] && printf 'end\\t%s\\t%s\\n' "$n" "$(head -n 1 "$d/end/$n")"; done; exit 0`;
// An answer there: how it went, then the answer ($3) in place at once.
export const REMOTE_ANSWER = `${ASKS_THERE}; mkdir -p "$d/ans" "$d/end"; [ -f "$d/req/$1.json" ] || exit 3
[ -z "$2" ] || printf '%s\\n' "$2" > "$d/end/$1"
printf '%s' "$3" > "$d/ans/$1.json.tmp" && mv "$d/ans/$1.json.tmp" "$d/ans/$1.json"`;
// The ask another machine holds for one of its agents (its terminal id there), or null.
export async function listRemote(machine, local) {
  const r = await exec("hc", ["exec", "--on", machine, "sh", "-c", REMOTE_LIST, "x", local]).catch(() => null);
  for (const line of String(r?.stdout ?? "").split("\n")) {
    const [kind, id, ...rest] = line.split("\t");
    if (kind !== "req") continue;
    try { return { id, req: JSON.parse(rest.join("\t")) }; } catch {}
  }
  return null;
}
export async function answerRemote(machine, id, text, how) {
  await exec("hc", ["exec", "--on", machine, "sh", "-c", REMOTE_ANSWER, "x", id, how ?? "", text]).catch(() => {});
}
