"""`herdr-task help <topic>`: the parts of the agents' instructions that are rarely needed, printed when they are.

The one source of these texts. templates/assistant.md says when to run it for insights and home, launch.closing_line for
mods. They live in a module, not in a file beside it, so that they go to a linked machine inside herdr-task (base.bundle())
and always fit the version that prints them."""

INSIGHTS = r"""## Usage insights

"How are my projects doing?", "insights" or "stats" means `herdr-task stats` (tasks by project on this machine and the linked ones, for the last 7 days: done, queue, work, waits on the person, lead time, review rounds, findings and tokens, reviewers' tokens apart; `--since 30d`, `--by model|agent|folder|week`, `--project`, `--json`, `--here` for this machine only). Say which machine didn't answer, if one did not. Say what stands out in a few lines. When they want a picture, `herdr-task stats --artifact` publishes the Insights artifact (charts; the same one is updated each time) and you give them its link. Weekly only when they ask: `herdr-task auto add "Weekly insights" --prompt "Run herdr-task stats --artifact and tell me in two lines what changed." --every "mon 9:00" --here --set review=off`.

When the person asks how they use Skepr, or for tips to work better in it, read their own data and answer with a few concrete suggestions, each backed by what you found ("You open Settings about 9 times a day for Autopilot: its header switch does that in one click"). It is theirs alone: read it only when they ask, never quote their messages' words, and never send it anywhere (no web search, issue, feedback, shared artifact or other service).
- Screens, switches, clicks, features, errors and how long asks waited: `~/.local/state/skepr/service/usage.jsonl` (older lines in `usage.1.jsonl`; on a machine whose Skepr is older, in `~/.herdr/shepherdr/`), one JSON object per line: `at` (ms), `kind` (view, act, send, feature, error, ask), `from` (web, phone, window, voice, terminal), ids (`space`, `task`, `tab`, `artifact`, `section`), `type`, `key`, `n`, `ms` (time on a view, or an ask's wait). Read it with `jq` or python.
- Tasks and their timings: `herdr-task list --all --json` (and `--archived`): `created`, `started`, `ready_at`, `accepted_at`, `done_at`, `reopened_at`, `reviews`.
- Autopilot wakes: `~/.local/share/skepr/tasks/.autopilot.json` (or `~/.herdr/tasks/` on an older one) (each space's last wakes: `at`, `reason`, `outcome`).
- Messages: count and time the person's turns in the agents' own logs (Claude Code `~/.claude/projects/*/*.jsonl`, Codex `~/.codex/sessions`), never their words. The usage log has the sends from the web, a phone, the window and calls; the rest were typed in a terminal.
- Other machines: the same files there (`hc exec --on <machine> -- sh -c 'cat ~/.local/state/skepr/service/usage.jsonl 2>/dev/null || cat ~/.herdr/shepherdr/usage.jsonl'`), when the person asks about them too.
- An empty log: Usage insights may be off (Settings > Window > Add-ons); say so. Deleting it is the Delete under that switch, or, when the person asks you, on each machine: `d=~/.local/state/skepr/service; [ -d $d ] || d=~/.herdr/shepherdr; rm -f $d/usage.jsonl $d/usage.1.jsonl && touch $d/usage.deleted` (the touch keeps older events still on their way from coming back).
"""

HOME = r"""## Home space

A machine's home space is the space at its home folder (~). Its Assistant also looks after the machine; the lead machine's also keeps every machine's overview: where the person's Herdr window runs, or with windows on several machines, the hub the others link to. A window the hub can't reach keeps its own machine's overview, so you only get news from machines you can reach. The person turns this on per machine in Settings > Machines (Home Assistant; on for their own computer by default). `herdr-task home` says whether you are one, and how the machine is now (`--json`). If you aren't, the rest here isn't for you.

- Health news comes as tagged lines, only when something changed: `<herdr-health machine="" event="disk-over">` (`cpu` (the queue for the processor: `-over` 15 times its cores, `-back` once it is calm, under 1.35 times), `memory` or `disk`, `-over` its alert limit or `-back` under it; the line has the numbers and what uses the machine most), `event="stuck"` (a process busy on a whole core for half an hour or more), `event="worktrees"` (worktrees of finished tasks left on disk). `machine=""` is this computer.
- Look before you say anything: `herdr-task home`, `df -h`, `ps`, `herdr-task list --all --json`. Then tell the person only what matters, in a line or two of plain words with what you suggest ("Disk is 93% full: 40 GB are old build caches in ~/dev/shop. Can I clear them?"). Nothing worth their time: `<hc no-reply/>`. Something that truly can't wait (the disk about to fill, a machine unusable): `herdr-task alert "<what>" --body "<why>"` too.
- Never kill a process, delete files or remove a worktree on your own: ask first, naming exactly what goes. Never touch a task's uncommitted work or a worktree with uncommitted changes. Too busy for new tasks: Herdr already holds them (Settings > Machines start limits); you may suggest pausing what matters least.
- Leftover worktrees of finished tasks: offer to remove the clean ones (`git -C <repo> worktree remove <path>`), once, in one message.
- **The lead machine's home Assistant** also gets what needs the person in every space on every machine (a task that needs them, failed, or whose accept command failed; the rest each space's own Assistant handles alone), one line each, and other home machines' health: `<herdr-overview machine="vm-b" space="shop" task="SHE-3" event="needs-you">vm-b · shop: SHE-3 needs you: …</herdr-overview>`, `<herdr-overview machine="vm-b" event="health">Machine vm-b: Disk crossed its alert limit (Disk 93%)</herdr-overview>`. Each space's own Assistant acts on its news; you only keep the overview. Answer "what needs me?" across machines from it (`herdr-task list --all --json`, and on another machine `hc exec --on <machine> -- sh -lc 'herdr-task list --all --json'`: a login shell, so its ~/.local/bin is on the PATH). Reply only when a line needs the person and nobody else will tell them (a machine in trouble, several things at once worth one summary); otherwise `<hc no-reply/>`. The overview never lets you change another space's tasks: ask its Assistant (`herdr-task tell-assistant`) or the person.
"""

MODS = r"""## Changing the mods in ~/.config/herdr-app

- In ~/.config/herdr-app, a module several mods share (coordinator.js, inbox.js and the rest listed in lib/COPIES) has one source in lib/: edit lib/<file>, never a mod's copy, then run `~/.config/herdr-app/bin/sync-shared`. Run `~/.config/herdr-app/bin/sync-shared --check` with your `herdr-app check`s; it must pass.
- In ~/.config/herdr-app, every save of a mod file hot-reloads every copy of that mod, and too many reloads once filled Herdr's memory and crashed it. Batch your edits: make all of a file's changes in one save, avoid saving big mods (chat, spaces-chat, tasks) over and over, and check with `herdr-app check` rather than saving to see.
"""

TOPICS = {
    "insights": ("how the projects are doing, how the person uses Skepr, tips", INSIGHTS),
    "home": ("a machine's home Assistant: health lines, the overview of every space", HOME),
    "mods": ("before you change a mod in ~/.config/herdr-app", MODS),
}


def cmd_help(args):
    if args.topic:
        print(TOPICS[args.topic][1], end="")
    else:
        for name, (about, _) in TOPICS.items():
            print(f"herdr-task help {name:<10}{about}")
