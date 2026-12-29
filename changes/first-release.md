summary
Skepr is a team of coding agents inside the Herdr app and in your browser: you say what you want to a space's Assistant, it turns that into tasks, separate agents do them, and you answer questions and accept the work.
It began from Shepherdr 3.1.46 and has a new name, and its version numbers start again, so a number lower than 3.1.46 is right.

### Coming from Shepherdr 3.1.46
- One run of the installer moves you over, with your tasks, artifacts, secrets, settings, layouts and keys; the upgrading guide has the steps. The command is now `skepr`.
- The web app has a new address that ends in skepr: add it to your phone again and turn alerts on again.
- Updates now follow releases: `skepr update` takes the newest release, never half-finished work after it, and `skepr doctor` says how far behind you are. An install you already have keeps following the newest work until you run `skepr channel releases`.
- Projects are new and on by default, so the left panel shows them; switch the Projects add-on off in Settings to have the plain list.
- Usage insights is now called Usage log, is still on, and has its switch under Settings, General. It is not the Insights tab below.
- Autopilot is now an experiment, off by default, and so is Insights, a new tab on how the work goes: `skepr experiments on autopilot` or `skepr experiments on insights` switches one on. What you wrote for Autopilot is kept, and automations work as before.

### A new look
- Skepr has its own look and mark: one quiet sheet with thin lines instead of frames, words instead of icons, colour only for what waits on you, and no bottom row. A layout you changed by hand gets it too, and keeps your changes and a copy of the old file.
- A session with a role says it first, in bold (Assistant, Lead, Worker, Reviewer), then what it is on. Unless it is idle, it also says how it is doing in a word, such as question, error, ready or working. Green always means that something waits for you.
- The left panel lists the sessions of the space you are in, each other space is one line that says what waits there and who asks, and the workers and reviewers of tasks are on the Agents tab.
- The tabs are plain words, with Tasks, Artifacts and More on the right; tabs that don't fit go into one button that shows what waits among them.
- A tab you haven't named shows what its Claude Code session is about, and a name you give is kept in step with the session.
- The web app on a computer or tablet speaks the same words as the window.

### Tasks
- Tasks now shows what needs you and what is running or next: Waits on you, with questions, work to accept and stuck tasks, the oldest and most blocking first.
- It has two views: an overview with a line for each project at work, and the list of tasks. Each waiting row says who it is from, and queued tasks show three dots, so working ones stand out.
- You can answer a question, permission or plan right in its row, and a worker's question shows whole in the Assistant's chat with a suggested answer.
- A task opens in its own dialog over the window, so you can watch its chat, terminal, pull request, artifacts and browser.
- You can add a task by hand, give it a priority, and see in what order queued tasks will start.
- New tasks now also wait while the processor of their machine has a long queue, and one switch turns all waiting for a busy machine off.
- Reviewers check every task in the same steps: each finding comes with its proof, and the review says for each thing you asked for whether it was met. Instructions you edited stay yours.
- Tasks can be run on pi and opencode as well as Claude Code and Codex, when you ask for them.

### Plan
- A new Plan screen holds everything for later, with progress for each project and a button to start or queue a task.
- Tasks can have a goal, and the Plan groups later work by goal and shows how far each one is.
- You can link a shared planner: delegate an issue there and it becomes a task here, with its state reported back.

### Projects and leads
- Group spaces into a project, from any machine. A space's menu makes it a project in one press, and the "+" makes a new one from open spaces or from a folder.
- A project can have one lead, a session you pick, and you tell it what you want done across all the project's spaces. Each agent is told its role, members talk to their lead, and the lead hears when a member's task on the same machine is ready, needs you, is done or has failed.
- The lead is a small tab at the far left of every space of its project, with its own sign, and Alt+0 opens it. A project with two or more spaces and no lead offers to add one.
- The left panel shows each project with its colour, its spaces, what waits on you there and a Lead button; spaces in no project stand below. New space can put the space in a project.
- Add, move or take out a space from its menu, and change name, colour, spaces and lead on one settings page. A card says first what will change when a lead is concerned, and changes can be undone.
- You can switch on a strip of project chips in the left panel, in Settings; pick a project there, or with Ctrl+Alt+1 to 9, and the other projects fold.
- The terminal command `hp project` does the same.

### Sessions and agents
- Tell any agent "pass this to the designer in shop-site" and it gets there: it finds the session by role, name or link, goes through the lead or an Assistant where your project needs it, and says whom it told. In the chat you can also pick a session from the list behind # or @, or use Copy link in its right-click menu.
- Orders have a rank: you, the project's lead, the space's Assistant, then the rest. Your own yes can be passed on, checked against the chat you wrote it in.
- Give a session a role of your own, such as Designer (every session is told its role at its start), or move it to another tab beside what is there, still running with its conversation.
- Alt+Up and Alt+Down walk the left list by project lead and Assistant, and with Shift by every session.
- A new Agents tab lists your agents by project or by state, counts who waits, is ready or works, and lets you end a session that has been quiet for a day.
- After a reboot or a crash, project leads and the Claude Code sessions you had open in tabs come back on their own conversations; Settings can turn this off for your own sessions.

### Chat
- A question card can now be answered from the empty message box with the number keys, Up, Down and Enter, in the window and the web app.
- The chat in the window now shows an agent's suggested next message too: Ctrl+Enter sends it and Tab fills it in. In the web app Enter still sends it.
- Tool steps open to show an edit's changes and command output, you can open an agent's thinking steps where they are recorded, and how full the context is now shows as a ring.
- A small ring under the message box shows how much of your Claude or Codex plan limit is used; press it for both limits and when they refill. Agents pause between steps when a plan is nearly full.
- Diagrams and text drawings that an agent writes show as pictures, in the window and the web app.
- You can switch to Opus 5.6 or Sonnet 5.6 from the model menu.
- The web app now colours code in chats too, and zooms pictures with buttons and keys as well.
- You are warned when two terminals run the same Claude Code session, and helpers started from a script now show up.

### Settings
- Settings has six pages: General, Agents, Tasks, Machines, Phone & web and Secrets, with rare choices under Advanced and one button at the bottom of the window to open them, with a link to Herdr's own. One switch covers emoji reactions, yours and the agents'. Suggested next messages and extra command-line flags can now be set in the window's Settings too.
- Fewer choices: the switches for showing tabs, worktrees in the sidebar, bold unread spaces, red and green counts, status filters, the space on task rows and subagents above the chat box are gone, as is the Feedback repo box. Skepr now always does what each did by default.

### Web app
- The Plan screen and answering from the Tasks list work in the web app too, including on your phone.
- The list of spaces shows your projects, on the phone too.
- Besides Tailscale, you can now reach the web app at your own address behind Cloudflare Access.

### Machines
- A machine's health shows how much of its processor is really in use, and the queue for it in plain words.

### Safety
- On macOS, a task agent's browser is kept away from your files outside the folders of its own task.
- When a Claude worker runs a command that uses one of your secrets, you are asked each time.
- An agent no longer takes another session's "the person said yes" for your own yes.
- The usage log no longer records the names of machines or words from artifact titles, and a voice call can't read it.

### Speed
- Task commands use about half the processor time to start.
- The window stays quick with very many tasks, and no longer keeps asking a machine that does not exist. Finished, archived tasks are kept in a file of their own. Before you go back to an older version, run `herdr-task archive-files --one` on each machine.
- Jumping with Ctrl+K takes far less work with a long list.
- Task lists stay fresh with much less work, and open chats start far fewer programs in the background.
- Accepted work can merge sooner: where a project has a quick check set up, a clean update runs only that.

### Fixes
- A damaged or lost task list is now shown with the reason instead of quietly disappearing, and the last 20 copies of each list stay on your machine.
- A program that hangs no longer stops the task queue, and messages and task starts are no longer lost or sent twice.
- A message to an agent on another machine arrives exactly once, even when the connection drops. If it can't be delivered for hours you or the sender are told, and `herdr-task undelivered` lists such messages.
- A task that said it was ready no longer stays Working for hours after its background job had ended.
- A moved or renamed repository keeps its tasks and artifacts, not only the first time you open it again.
- An update of a web-only install no longer overwrites the instructions you edited.
- A task's reviewer can open the artifacts its task points to.
- A check that GitHub found no machine for is run again by itself, instead of being reported as a broken main branch.
- `skepr uninstall` now finishes instead of stopping with an error near the end, and lists where your data and backups stay.
- A task's browser starts again after it was left unable to write its profile, and says why if it can't.
- Messages sent to a working Claude Code go in at once however narrow its terminal is, and one stuck in its box is sent.
- A half-typed line in a terminal is kept when a chat message is sent there.
- A slash command the chat does not know, such as one of your own, now switches you to the terminal when it opens a menu.
- A task title of several lines no longer breaks the chat header.
- The chat follows a Codex agent that you resume, restart or open from the + menu, and says why when it cannot.
- The chat follows the conversation being written now after you move a project's folder, and the web app's chat moves on by itself after /clear.
- One chat open in two places is one chat: what you type shows in both, and a message that couldn't be sent goes back into the box.
- A window or menu open over the chat keeps the keyboard until you close it.
- A full-screen pane stays full screen when you switch it between Chat and Terminal.
- Cards that wait at the same time now come oldest first.
- The Artifacts panel opens however many artifacts there are, showing the newest 50 with "Show more".
- Lists and counts in the window no longer stay stale after a read hangs or the top bar is redrawn.
- Background work no longer piles up in a window left open for long. If Herdr's window ever runs out of room for it, one card says so and offers to restart Herdr.
- A web app whose service froze comes back by itself, and an update no longer mixes old and new code in a running command.
- A change in Settings is no longer sometimes missed, and the web app's link, the secrets machine and a space's branch show as soon as they are known.
