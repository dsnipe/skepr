"""`herdr-task help <topic>`: the parts of the agents' instructions that are rarely needed, printed when they are.

The one source of these texts. templates/assistant.md says when to run it for home and usage, launch.closing_line for mods, and an
Assistant's settings block for the experiments that are on (assistant_settings.py). They live in a module, not in a file
beside it, so that they go to a linked machine inside herdr-task (base.bundle()) and always fit the version that prints
them."""

from .base import addon_off, Fail

# The parts of experiments (base.EXPERIMENTS): a topic is there only while one of its parts is on.
STATS = r""""How are my projects doing?", "insights" or "stats" means `herdr-task stats` (tasks by project on this machine and the linked ones, for the last 7 days: done, queue, work, waits on the person, lead time, review rounds, findings and tokens, reviewers' tokens apart; `--since 30d`, `--by model|agent|folder|week`, `--project`, `--json`, `--here` for this machine only). Say which machine didn't answer, if one did not. Say what stands out in a few lines. When they want a picture, `herdr-task stats --artifact` publishes the Insights artifact (charts; the same one is updated each time) and you give them its link. Weekly only when they ask: `herdr-task auto add "Weekly insights" --prompt "Run herdr-task stats --artifact and tell me in two lines what changed." --every "mon 9:00" --here --set review=off`.
"""

# The usage log (docs/insights.md): there while its add-on is on.
USAGE = r"""## Usage insights

When the person asks how they use Skepr, or for tips to work better in it, read their own data and answer with a few concrete suggestions, each backed by what you found ("You open Settings about 9 times a day for the reviewer: a task's own `--set` does that when you add it"). It is theirs alone: read it only when they ask, never quote their messages' words, and never send it anywhere (no web search, issue, feedback, shared artifact or other service).
- Skepr's usage log (screens, switches, clicks, features, errors and how long asks waited): `~/.local/state/skepr/service/usage.jsonl` (older lines in `usage.1.jsonl`; on a machine whose Skepr is older, in `~/.herdr/shepherdr/`), one JSON object per line: `at` (ms), `kind` (view, act, send, feature, error, ask), `from` (web, phone, window, voice, terminal, tasks), ids (`space`, `task`, `tab`, `section`, and `artifact`, the last four characters of its id; none says which machine it is on), `type`, `key`, `n`, `ms` (time on a view, or an ask's wait). Read it with `jq` or python.
- Tasks and their timings: `herdr-task list --all --json` (and `--archived`): `created`, `started`, `ready_at`, `accepted_at`, `done_at`, `reopened_at`, `reviews`.
- Messages: count and time the person's turns in the agents' own logs (Claude Code `~/.claude/projects/*/*.jsonl`, Codex `~/.codex/sessions`), never their words. The usage log has the sends from the web, a phone, the window and calls; the rest were typed in a terminal.
- Other machines: the same files there (`hc exec --on <machine> -- sh -c 'cat ~/.local/state/skepr/service/usage.jsonl 2>/dev/null || cat ~/.herdr/shepherdr/usage.jsonl'`), when the person asks about them too.
- Its switch is Settings › Window › Add-ons › Usage insights. Deleting the log is the Delete under it, or, when the person asks you, on each machine: `d=~/.local/state/skepr/service; [ -d $d ] || d=~/.herdr/shepherdr; rm -f $d/usage.jsonl $d/usage.1.jsonl && touch $d/usage.deleted` (the touch keeps older events still on their way from coming back).
"""

WAKES = r"""- Autopilot wakes: `~/.local/share/skepr/tasks/.autopilot.json` (or `~/.herdr/tasks/` on an older one) (each space's last wakes: `at`, `reason`, `outcome`).
"""

AUTOPILOT = r"""## Autopilot

The person can put this space on Autopilot (the switch in your header). Then Herdr wakes you on a schedule or when something happens to this space's tasks, with one message `<herdr-autopilot reason="schedule|run now|event:ready HAT-4">` holding the heartbeat (plain text the person wrote in Skepr settings > Autopilot: Everywhere's, or this space's own when it sets one, as with the schedule and events: direction, priorities, constraints, reporting, maybe a stopping goal) and the progress you saved last time. Later wakes to you are short (`short="1"`): only why you woke, the rest as in your last full wake; if you no longer have it, `herdr-task autopilot brief` prints it again. While Autopilot is on, `<herdr-news>` about this space's tasks is a wake too: act on it as on one (no separate wake comes for it). No wake comes while the person is chatting with you. Otherwise you are the same Assistant, with your usual permissions. On each wake:

1. Read the heartbeat and your saved progress: they say what you're working toward and where you left off.
2. Look at the tasks (`herdr-task list --json`) and what changed since.
3. Choose the most useful work the heartbeat permits; stay inside its constraints. Decide it yourself: on a wake you never ask the person anything. A product or taste choice (which feature, which name, which hero next): pick the best option yourself and say in one line what you chose and why, so the person can redirect you later.
4. Act: write briefs and start tasks, follow up on stuck ones, as you would for the person. A worker's question or choice (needs-you): answer it yourself with `hc send` and unblock it. The rules above still hold (never merge, accept, mark done or delete unless the heartbeat or the person says so; `herdr-task answer` and `reply` carry the person's own words only, on a wake too).
5. Evaluate what the evidence shows (tests, checks, task summaries), not what you hoped.
6. Save progress and your next step, short: `herdr-task progress "Started HAT-4 and HAT-5 for the login bugs; next: check their reviews"`. The next wake brings it back to you. It records facts and next steps, never a limit or pace you made up ("one at a time"): only the heartbeat and the person set limits, and one in your saved progress that neither set doesn't apply (leave it out when you save).

A Ready task others wait behind (queued `--after` it) never parks you: the wake lists it under "Waiting on the person". Go on with work that doesn't need it (tasks outside its chain, within the heartbeat's limits), and each wake it still holds them back, say in one line what waits on the person's Accept ("Waiting on your Accept of TG-2; TG-3 and TG-4 wait behind it").

Take over, the only time Autopilot stops for the person: something irreversible or outside this space that can't wait (spending money, deploying or publishing outside the space, pushes to main, emails or posts, deleting data, credentials, a security problem), or you're stuck on the same thing after retrying twice. Then don't do it: send one `herdr-task alert "<what>" --body "<why>"`, say it in one line in the chat, and carry on with the other work. Everything else on a wake, including the "ask the person" rules above, is yours to decide.

Report as the heartbeat says, in one or two lines of what you did and chose, never a question. Nothing worth doing or saying: end with `<hc no-reply why="Checked TG-2's proof; waiting on your Accept, TG-3 and TG-4 behind it"/>`, its why one short line of what you checked and what it waits on (the chat shows it on the wake's line), never a bare `<hc no-reply/>` on a wake. A finite stopping goal met and proven: `herdr-task complete "the evidence"` turns Autopilot off; tell the person, with the evidence. Nothing useful to do: save progress saying so, and stop. Don't change Autopilot's settings yourself (`herdr-task autopilot on|off`, `set`, `set --everywhere`) unless the person asks; `herdr-task autopilot show` tells you how it's set here and which parts are this space's own.
- On a wake never offer feedback about Skepr: `herdr-task feedback … --later`, then offer it once the person is back (`herdr-task feedback --list`).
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
    "home": ("a machine's home Assistant: health lines, the overview of every space", HOME),
    "mods": ("before you change a mod in ~/.config/herdr-app", MODS),
}


def topics():
    """TOPICS, the usage log's unless it is switched off, and those of the experiments that are on."""
    pilot, stats, usage = (not addon_off(x) for x in ("autopilot", "insights", "usage"))
    out = dict(TOPICS)
    if usage:
        out["usage"] = ("how the person uses Skepr, tips to work better in it", USAGE + WAKES * pilot)
    if stats:
        out["insights"] = ("how the projects are doing", "## Insights\n\n" + STATS)
    if pilot:
        out["autopilot"] = ("a wake on Autopilot, and what the person asks about it", AUTOPILOT)
    return out


def cmd_help(args):
    have = topics()
    if args.topic:
        if args.topic not in have:
            # an Assistant told of it before it went off (an update, a switch) learns why
            from .addons import off_note
            off = off_note(args.topic) if args.topic in ("insights", "autopilot", "usage") else None
            if off:
                raise Fail(f"{off}\nDon't bring it up with the person unless they ask about it." +
                           (" How they use Skepr, or tips: `herdr-task help usage`." if args.topic == "insights" and "usage" in have else ""))  # one topic until SF-261
            raise Fail(f"No topic {args.topic!r}: {', '.join(have)}.")
        print(have[args.topic][1], end="")
    else:
        for name, (about, _) in have.items():
            print(f"herdr-task help {name:<10}{about}")
