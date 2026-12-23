# Tasks on pi and opencode

Claude Code and Codex are Shepherdr's own agents. **pi** and **opencode** can also run a task's worker (opt-in: nothing
starts one unless a task, a space or Settings names it). Code: `mods/tasks/bin/herdr_task/clis.py`, with `settings.py`
(`argv_for`, `reviewer_command`), `launch.py` and `revive.py`; tests: `test/test_clis.py`.

| | pi | opencode |
|---|---|---|
| Start | `herdr-task start --agent pi` | `herdr-task start --agent opencode` |
| Command | `pi --approve [--model provider/id] [--thinking level] <brief>` (`--approve`: the task's own folder is trusted, else pi asks first) | `opencode --auto --prompt <brief>`; with a model: `opencode mini -m provider/model --prompt <brief>` |
| Model / effort | `--model`, `--thinking` (off … max) | `-m` on `mini` only; no effort flag (the model's variant is the CLI's own) |
| Permissions | none exist in pi: it runs everything | `--auto` approves all its own config doesn't deny; `mini` has no `--auto`, so it asks (shown as Needs you) |
| Session | Shepherdr names it (`--session-id <uuid>`) and resumes on it | asked of `opencode session list` for the task's folder, resumed with `--session` |
| Reviewer | yes, read-only: `--tools read,grep,find,ls --no-extensions --no-mcp --no-approve` | never (nothing limits it to reading); another CLI reviews |
| Model lists | `herdr-task models --agent pi` (`pi --list-models`) | `herdr-task models --agent opencode` (`opencode models`) |

Settings can hold `{agent: "pi"|"opencode", model, effort, perm}` as a space's Worker (pi also as Reviewer) through
`role.worker` / `role.reviewer`; the window's and web app's pickers do not offer them.

## What Shepherdr reads from the screen

Neither CLI reports a status to hc, so `clis.overlay` gives each of their terminals one from `hc read`: working (pi
"Working (esc to interrupt)", opencode "esc interrupt"), blocked (opencode's permission prompt), idle. The last error line of a screen (pi's `Error: …`) that names
a rejected key or a usage limit becomes the task's reason on the Tasks panel (never a silent shell): "pi: the
Anthropic key was rejected", "opencode: free limit reached", "… usage limit reached". It goes when the agent works again.
`pi auth check` can say "ready" for a key the API rejects: Shepherdr never trusts it, the 401 on the screen is the reason.

## What stays manual

- Neither CLI is sandboxed or limited to the task's folder by Shepherdr (pi has no permission system; opencode's own config
  decides what `--auto` leaves denied). Keep them opt-in, and put limits in the person's own opencode/pi config.
- The herdr-task guard (PATH shims that protect the live Herdr session) applies to both, as to every task agent.
- Extra launch flags (Settings › Tasks) are only for Claude Code and Codex; pi's and opencode's go in `--argv`.
- opencode: its session is the newest of the task's folder, so a task in `--here` mode beside another opencode may pick
  the wrong one; no log is read (opencode keeps its sessions in a database), so a question it asks shows by its screen only.
- Screen words were taken from each CLI's source and help (pi 1.5.2, opencode 2.5.1); a CLI that changes them needs
  `clis.py`'s patterns updated.
