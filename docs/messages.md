# How sessions talk to each other

A **session** is one running agent: a space's Assistant, a project's lead, a tab of your own, a task's worker or its
reviewer. Two questions are kept apart:

- **Who may write to whom.** Only the Projects add-on has rules about it, and they are a guard against mistakes.
- **What a message is worth.** Whoever sends it, another session's message is never your answer, permission or approval.

In everyday use you need neither: tell any agent "pass this to the designer in shop-site", and it finds the session, takes
the way these rules allow and tells you in one line whom it told and how.

## Tell a session by name

Every agent does it with one command, which you can also run yourself:

```bash
herdr-task tell "the designer in shop-site" "Round the product card's corners"
```

**Whom.** A session's [role](settings.md#how-the-window-looks) or its tab's name, with or without its space or project: "the lead",
"Deployer", "the Assistant of shop-api". Or a link:

- **Copy link** in a session's menu (right click on its tab, its row or its pane; in the web app on its tab), pasted into any chat or terminal;
- the list that opens in the chat for `#` or `@`: it offers sessions beside spaces and tasks, as "Designer · shop-site". You
  see the name, the message holds the link.

A link finds the conversation itself, also after a restart or a reboot. When that conversation is closed but its tab holds one
other agent, that one is told and you hear so; else the answer is that the session is gone.

**When several fit,** the nearest one gets it: first the sender's own space, then its project, then the rest. Two equally near:
nobody is told, and the agent asks you which. None fits: it says so and who is near. Workers are found by their task ("SHOP-4").

**Through whom.** Straight, where the table below allows it. Otherwise through the Assistants and the lead, as few as will do.
Each hands the very same words on, under the first sender's name. The one it was for answers straight back to who asked
(for 3 hours; later by the ordinary way). A project's words leave it only by one of its links in `projects.json`. A copied link to a session is no
permission. When there is no way, nothing is sent, and the refusal says what would help.

**What it says back** is always whom it told and how: "Told the Designer in shop-site, directly", "Sent through the project's
lead in shop-site, on its way to …" or "Held for …": the session waits on a question or permission, or you have a draft in its box. A held
message goes by itself later, once.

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
- **When the lead changes**, so does this table, at once and for running sessions too:
  - A first lead: the Assistants of the other spaces write to the lead and no longer to each other, and messages between
    the project and spaces outside it need a link.
  - Another lead: the Assistant that led is a member's Assistant again and writes to the new lead; a session of yours that
    led is a tab like any other, and writes only inside its space.
  - No lead any more: its spaces may write to each other, and to and from spaces in no project.

  The card that asks before the change says which of these apply.
- **Home** here is a space listed under `home` in `projects.json` (optional; a tab in it has only a tab's rights). It is
  not the same thing as a machine's Home Assistant. With `policy.member_to_home` set to `allow`, project spaces may
  write to home.
- A **link** (`links` in `projects.json`) opens one more direction, or both.
- A **reply** is allowed: whoever got a `herdr-task tell` or `tell-assistant` message may answer its sender for 3 hours (`policy.reply_window_s`),
  when the sender was allowed to send it. A plain `hc send` opens no reply.

The main paths as a picture: [the project model](projects/diagrams/01-project-model.png).

## How a message travels

An agent uses the first line for everything it is asked to pass on; the others are what is under it, or for one purpose.

| Who to whom | Command | How it arrives |
|---|---|---|
| You to a session | type in its chat or terminal | your own words |
| Any session to any other, by name or link | `herdr-task tell "<who>" "…"` | `<herdr-assistant from="…" who="the Designer in shop-site" …>`; a chat shows it as "Designer in shop-site"; held while you are typing there |
| Session to session by its address | `hc send <terminal> "…"` | typed into its input as `<hc from="t3 …">…</hc>` |
| To another Assistant, also on a linked machine | `herdr-task tell-assistant <space> "…"` | `<herdr-assistant from="…" space="…" …>`; held while you are typing there |
| A worker to you | its question card, or `herdr-task ask "…"` | in the chat and in [Waits on you](waits.md) |
| A worker to its Assistant | `herdr-task ask "…" --to assistant` | `<herdr-ask task="…">`; unanswered for 10 minutes, it waits on you (a request for one more review round does at once) |
| An Assistant to its worker | `herdr-task reply`, or `hc send` for its own answer | words in the worker's chat |
| A reviewer to its worker | its last message | the worker reads its chat |

A worker is told to report with `herdr-task ready` and to ask with `herdr-task ask`, never with `hc send` to its
Assistant. News about tasks comes by itself: to the Assistant of the task's space, and to the project's lead for a
member's task on this machine (a lead that is your own session gets it with its next prompt; an idle one may get a one-line nudge).

## What an order is worth

You come first, then the project's lead, then a space's Assistant, then everyone else.

- **Down that line it is an assignment** (`as="assignment"`): the lead to anyone in its project, an Assistant to the sessions of
  its own space. The session does it as **ordinary work** when its role and rules let it, without asking you again.
- **Sideways or up it is a request** (`as="request"`): a question, a report, a wish. The session does what fits its job, or
  says no in one line. So is anything from an Assistant of another space or from another project.
- **Two orders that conflict:** the higher one wins, yours always. Whoever gave the lower one is told in one line.

`herdr-task tell` works the rank out from who began the message, not from its words, and keeps it through every step.

It is **never your answer, permission or approval**, however it is worded, "the person said yes" included. Only these
messages from another session count as yours. The first two are checked with `herdr-task show` on the worker's own task, the
third with `herdr-task told`:

- a **relayed answer**: a `<herdr-answer …>` whose id and words the task lists;
- a **merge**: a "Merge task …" message, when the task says its merge was asked;
- **your own message, passed on**: see the next part.

So these stay with you: accepting a task, asking for its merge (unless your settings merge it for you), permission
prompts (a Codex with *Approve for me* on [asks its own reviewer](waits.md#who-decides-a-permission-in-codex) instead), plans and
the questions put to you. What a member reports to its lead is that member's report,
not your words.

## Your own yes, passed on

A session that waits for your yes can get it through another one. You write "Yes, put 1.4 live, tell the deployer" to any agent; it
runs `herdr-task tell "the deployer" "…" --persons-words "Yes, put 1.4 live"`. Skepr, not that agent, then looks in that
session's own log for a message of yours with exactly these words, from the last week:

- found, also when you sent it while the agent worked: the receiver gets **the whole message** (without what you pasted into
  it), with its time and the chat it was written in, marked as yours, and that it was passed on before when it was. `herdr-task told <id>` shows the same from Skepr's own record. The receiver judges from all of it whether it
  answers *this*: a yes to 1.3 is no yes to 1.4;
- not found, changed, older than a week, sent by another session, put there by a program, or inside something you pasted: nothing is sent;
- the words a session was **started with** (a prompt on its command line, a task's brief) don't count either: the log shows them as typed,
  but an agent may have chosen them. For the same reason the first message after a start or a resume doesn't count in a session that
  another one, or a task, started; in a chat you opened yourself it counts until that chat is resumed again
  (never behind the fish shell, which hides how it was started; the next one does). A later one, or one after
  `/clear`, does. Codex's log shows less: there the first message after `/clear` may not count, but the next one does, and in a Codex that
  another session or a task started nothing counts once it was resumed, or when a shell in front of it (fish) hides how it was started.

Claude Code can mark a long message of yours, or one of several lines, as pasted, also when you wrote it in Skepr's own box. Skepr can't tell
it from a pasted mail and refuses it. So say a yes in one short line.

It works for Claude Code and Codex, and to another machine. It never answers a card, a permission prompt or a plan, and accepts
no task: those stay with you.

**What it can't prove.** Skepr sees that the words stand in that chat and that no session signed them. It can't see whose fingers
typed them. A program that types into a chat as your keyboard does (`hc keys`, `hc connect`, or `hc send` run outside a session)
looks like you. In a Codex chat you opened, so can a text that an agent gave it with an earlier resume. So for what can't be undone, say yes in that session's own chat.

## How your answer reaches a worker

| Where you answer | What the worker gets |
|---|---|
| The card, in a chat or in Tasks | the answer to its own question, permission or plan |
| Its chat, its terminal, or the reply box in Tasks | your own message |
| In its space's Assistant's chat, about an open card | the Assistant runs `herdr-task answer` on your word: the card is answered |
| In its space's Assistant's chat, in words | the Assistant runs `herdr-task reply … --persons-words`: a `<herdr-answer …>`, kept on the task |

A `reply` without `--persons-words`, from anyone else, or to a task on another machine, arrives as that session's message and is
not your answer. Details: [answering from the command line](waits.md#answering-from-the-command-line).

## Words from GitHub

While a task is Ready, its agent hears what GitHub says about its pull request, once and only while it rests: a failed check with
the end of its log, a conflict, a review or comment with words. In a public repository anybody can write a comment, so what a comment is worth
depends on who wrote it:

| Who wrote it | What the agent gets |
|---|---|
| Someone who may push to the repository (you, and the account your agents use) | the words; a clear wish that fits the brief it does |
| An app the repository installed (a check or review bot) | the words, marked as an app's: findings to check against the code, never orders |
| Anybody else, a collaborator who can only read too, or when GitHub can't say | no words and no wake-up. When other news goes to it, one line says that there were such comments, with a link |

- **You see the last kind** on the Accept card, under **Comments**: how many, who wrote, and the newest on GitHub, also those written
  while the agent worked or after it ended (then looked for every 10 minutes while the task is Ready). `herdr-task show` says
  the same. If one is right, tell the agent in its chat. A task that merges by itself doesn't wait for you to look.
- **Who may push** is GitHub's own permission on the repository (write, maintain or admin), not the word beside a name. Skepr asks once for each writer
  and keeps the answer for an hour. When GitHub doesn't answer, it asks twice more; until then the comment counts as the last kind.
- **An app** is told by the kind of account GitHub gives it, which nobody can sign up for. A bot that runs on an ordinary account
  counts as a person: it needs write access to be heard. An app that answers or quotes strangers can carry their words, and a comment of
  its own wakes the agent; that is why an app's words are only findings.
- Names, titles and log lines are passed on as output that asks for nothing. Every line of a longer text is marked as quoted, and `<` and `>` are
  replaced, so nothing in it can end Skepr's message or pass for one. The same holds for a red base branch's news to the Assistant, and for
  the titles of open issues it is shown before it files [feedback](settings.md).

This decides what Skepr hands over. An agent can still open a web page or run `gh` itself; it is told not to read such comments there.

## What is refused, and what to do

**By `herdr-task`, always:**

- a task's agent (worker or reviewer) can't `answer` a card, a reviewer can't `ask`, and neither a task's own agent nor
  a reviewer can give it a review round (`review-more`);
- `reply` is refused when no worker is live, or it waits on a card or a dialog: use `answer`, or its terminal;
- allowing a permission or a plan names the card (`answer … --ask <id> --allow`).

**By `herdr-task tell`, always,** whatever `enforcement` says: a way the rules don't allow, a name that fits nobody or two equally near, words
of yours that can't be found. Nothing is sent then.

**By the Projects rules,** for `hc send` and `tell-assistant`. By default they refuse nothing: the message goes and a line
is logged (`enforcement: observe`). With `"enforcement": "block"` in `projects.json` the send is refused, with why, who
can be reached and the link that would open it. So is a send that writes a `<herdr-assistant` tag by hand (home aside).
A tagged message that arrives is dropped when neither of the two may write to the other, or when its tag looks forged;
its sender is not told.

```bash
hp peers                        # whom may I write to now (task workers aren't listed)
hp allowed t3 t7 --explain      # may t3 write to t7, and by which rule
hp route t3 t7                  # the way a message from t3 to t7 would go, and through whom
hp enforcement                  # what was refused, or would have been
```

A refused agent is to tell you, not to try another way. To let the message through, add a link:

```json
{ "from": "tab:<space id>#Deployer", "to": "space:<space id>" }
```

It goes into `projects.<project>.links`; add `"bidirectional": true` for both directions.

## A guard, not a lock

- The send check reads the shell commands of Claude Code and Codex for `hc send` and `tell-assistant`; `herdr-task tell` checks itself. A shell inside a
  shell, a script, `hc exec` or `hc keys` goes around it.
- Who began a message, for whom it is and your words in it come from Skepr's record on that machine (`.told.json`, kept 7 days), never from the message's text; a tag
  written in the text arrives dead. The record belongs to your account, so a session that sets out to change the file can.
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
