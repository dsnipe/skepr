# How sessions talk to each other

A **session** is one running agent: a space's Assistant, a project's lead, a tab of your own, a task's worker or its
reviewer. Two questions are kept apart:

- **Who may write to whom.** Only the Projects add-on has rules about it, and they are a guard against mistakes.
- **What a message is worth.** Whoever sends it, another session's message is never your answer, permission or approval.

## Who may write to whom

These rules apply between the spaces of a [project with a lead](overview.md#projects-several-spaces-one-lead) and
towards them. Without the Projects add-on, or without a `projects.json`, nothing is checked.

| From | May write to | Not without a link or a reply |
|---|---|---|
| You | anyone | |
| The lead that is an Assistant | its own space; the members' Assistants and workers | a member's own tabs, other projects, spaces outside projects, home |
| The lead that is a session of your own | the other sessions of its space; every member's Assistant (its own space's too) and workers | a member's own tabs, other projects, spaces outside projects, home |
| A member's Assistant | its own space; the lead | another member, other projects, spaces outside projects, home |
| A tab of yours in a project's space | the Assistant and the other tabs of that space | task workers, the lead in another space, everything else |
| A task's worker | by the rules, what its space's Assistant may (`policy.worker_as_space`, on by default); it is told less (below) | |
| A task's reviewer | it is told only to report to its worker; the rules can't place it, so they let through messages to it, and by default from it | |
| A session of a space in no project | sessions of spaces in no project, and home | any project that has a lead |
| Home: an Assistant or a worker | anyone | |

- **Its own space** is every session in it. A tab there may write to the Assistant and to the other tabs, not to a task's
  worker.
- **Lead** means one Assistant or one session of your own, never every session of its space. A session of yours stays the lead
  in whatever tab of its space you put it, beside the Assistant too; what sits beside it is not the lead. When it is closed,
  the project has no lead until you pick one; its spaces keep the project's rules meanwhile. A lead that is an Assistant shares the
  lead's rights with its space's task workers, not with the tabs there. Where the lead is a
  session of yours, its space's Assistant and workers are ordinary members, and every other tab there is a tab like any
  other.
- A **project with no lead** is only a group: its spaces count as spaces in no project.
- **Home** here is a space listed under `home` in `projects.json` (optional; a tab in it has only a tab's rights). It is
  not the same thing as a machine's Home Assistant. With `policy.member_to_home` set to `allow`, project spaces may
  write to home.
- A **link** (`links` in `projects.json`) opens one more direction, or both.
- A **reply** is allowed: whoever got a `tell-assistant` message may answer its sender for 3 hours (`policy.reply_window_s`),
  when the sender was allowed to send it. A plain `hc send` opens no reply.

The main paths as a picture: [the project model](projects/diagrams/01-project-model.png).

## How a message travels

| Who to whom | Command | How it arrives |
|---|---|---|
| You to a session | type in its chat or terminal | your own words |
| Session to session, where the rules allow | `hc send <terminal> "…"` | typed into its input as `<hc from="t3 …">…</hc>` |
| To another Assistant, also on a linked machine | `herdr-task tell-assistant <space> "…"` | `<herdr-assistant from="…" space="…" …>`; held while you are typing there |
| A member to a lead that is your own session | `hc send <terminal> "<your space>: …"` | as above; `tell-assistant` can't reach it |
| A worker to you | its question card, or `herdr-task ask "…"` | in the chat and in [Waits on you](waits.md) |
| A worker to its Assistant | `herdr-task ask "…" --to assistant` | `<herdr-ask task="…">`; unanswered for 10 minutes, it waits on you (a request for one more review round does at once) |
| An Assistant to its worker | `herdr-task reply`, or `hc send` for its own answer | words in the worker's chat |
| A reviewer to its worker | its last message | the worker reads its chat |

A worker is told to report with `herdr-task ready` and to ask with `herdr-task ask`, never with `hc send` to its
Assistant. News about tasks comes by itself: to the Assistant of the task's space, and to the project's lead for a
member's task on this machine (a lead that is your own session gets it with its next prompt; an idle one may get a one-line nudge).

## What an order is worth

An order from the lead or from an Assistant is **ordinary work**: the session does it when its role and rules already let
it, without asking you again. A member's Assistant takes the lead's assignment as a brief, after your own words and
settings, and is told not to act on another Assistant's message.

It is **never your answer, permission or approval**, however it is worded, "the person said yes" included. Only two
kinds of message from another session count as yours, and both are checked with `herdr-task show` on the worker's own task:

- a **relayed answer**: a `<herdr-answer …>` whose id and words the task lists;
- a **merge**: a "Merge task …" message, when the task says its merge was asked.

So these stay with you: accepting a task, asking for its merge (unless your settings merge it for you), permission
prompts, plans and the questions put to you. A space on Autopilot is different in part: its Assistant answers a worker's
question or choice itself, and accepts or merges only if the heartbeat you wrote says so. A report a member sends to such a lead with `hc send` is that member's
report, not your words.

## How your answer reaches a worker

| Where you answer | What the worker gets |
|---|---|
| The card, in a chat or in Tasks | the answer to its own question, permission or plan |
| Its chat, its terminal, or the reply box in Tasks | your own message |
| In its space's Assistant's chat, about an open card | the Assistant runs `herdr-task answer` on your word: the card is answered |
| In its space's Assistant's chat, in words | the Assistant runs `herdr-task reply … --persons-words`: a `<herdr-answer …>`, kept on the task |

A `reply` without `--persons-words`, from anyone else, or to a task on another machine, arrives unmarked and is not your
answer. Details: [answering from the command line](waits.md#answering-from-the-command-line).

## What is refused, and what to do

**By `herdr-task`, always:**

- a task's agent (worker or reviewer) can't `answer` a card, a reviewer can't `ask`, and neither a task's own agent nor
  a reviewer can give it a review round (`review-more`);
- `reply` is refused when no worker is live, or it waits on a card or a dialog: use `answer`, or its terminal;
- allowing a permission or a plan names the card (`answer … --ask <id> --allow`).

**By the Projects rules,** for `hc send` and `tell-assistant`. By default they refuse nothing: the message goes and a line
is logged (`enforcement: observe`). With `"enforcement": "block"` in `projects.json` the send is refused, with why, who
can be reached and the link that would open it. So is a send that writes a `<herdr-assistant` tag by hand (home aside).
A tagged message that arrives is dropped when neither of the two may write to the other, or when its tag looks forged;
its sender is not told.

```bash
hp peers                        # whom may I write to now (task workers aren't listed)
hp allowed t3 t7 --explain      # may t3 write to t7, and by which rule
hp enforcement                  # what was refused, or would have been
```

A refused agent is to tell you, not to try another way. You then pass the message through the lead, or add a link:

```json
{ "from": "tab:<space id>#Deployer", "to": "space:<space id>" }
```

It goes into `projects.<project>.links`; add `"bidirectional": true` for both directions.

## A guard, not a lock

- The send check reads the shell commands of Claude Code and Codex for `hc send` and `tell-assistant`. A shell inside a
  shell, a script, `hc exec` or `hc keys` goes around it.
- The receiving side checks only the `<herdr-assistant …>` tag. A plain `hc send` has none (its `<hc from=…>` line is
  not checked), so whoever it reaches can't verify its sender.
- When the check can't tell who is sending or receiving, or something fails, the message goes through. One exception:
  with `policy.unknown_caller` set to `deny` (and `block`), a send by an unidentified session is refused.
- `herdr-task answer` refuses only tasks' agents (workers and reviewers). Any other session can run it, and the worker takes the answered
  card as yours; that an Assistant uses it only on your word is its instruction, not a check.
- `herdr-task accept`, `merge` and `done` don't check who runs them. That they are left to you (or to your settings and
  heartbeat) is what agents are told.
- Whose yes counts is what agents are told; `herdr-task` marks a relayed answer by the sender's terminal labels. Neither
  stops a session that sets out to fake them.

## The exact rules

[Who is calling and the decision table](projects/09-spec.md#4-who-is-calling-and-the-allowed-rules),
[the send check and the receive filter](projects/09a-spec-hooks-news.md#52-pretoolusebash-sending),
[asking and answering](waits.md#a-worker-asks-herdr-task-ask).
