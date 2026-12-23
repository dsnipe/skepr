summary
What is new since Shepherdr 3.1.46, where this product began.

### Tasks
- Tasks now shows what needs you and what is running or next: Waits on you, with questions, work to accept and stuck tasks, the oldest and most blocking first.
- You can answer a question, permission or plan right in its row, and a worker's question shows whole in the Assistant's chat with a suggested answer.
- A task opens in its own dialog over the window, so you can watch its chat, terminal, pull request, artifacts and browser.
- You can add a task by hand, give it a priority, and see why a queued task is still waiting and in what order tasks will start.
- A task whose checks never start on GitHub now says so instead of looking stuck for no reason.
- Tasks can be run on pi and opencode as well as Claude Code and Codex, when you ask for them.

### Plan
- A new Plan screen holds everything for later, with progress for each project and a button to start or queue a task.
- Tasks can have a goal, and the Plan groups later work by goal and shows how far each one is.
- You can link a shared planner: delegate an issue there and it becomes a task here, with its state reported back.

### Chat
- Press the number keys, arrows and Enter to answer a card, and Ctrl+Enter to send the agent's suggested next message.
- Tool steps open to show an edit's changes and command output, you can open an agent's thinking steps where they are recorded, and a ring shows how full the context is.
- The chat box shows how much of your Claude or Codex plan limit is used, and agents pause between steps when it is nearly full.
- You can switch to Opus 5.6 or Sonnet 5.6 from the model menu.
- The web app draws diagrams in chats, colours code, and lets you zoom into pictures.
- You are warned when two terminals run the same Claude Code session, and helpers started from a script now show up.

### Projects and leads
- Group spaces into a project with one lead, and tell the lead what you want done across all of them.
- Each agent is told its role, members talk to their lead, and the lead gets a short note when a task of a member on the same machine is ready, needs you, is done or failed.
- With the Projects layout, the sidebar shows each project as a group, with a menu to make, rename, colour, change or delete it.
- Optional looks for the sidebar: coloured project regions, project chips with shortcuts, and machine tags.

### Insights
- A new Insights tab shows what changed lately, how long tasks take and where time and tokens go, for each project.
- Numbers from your linked machines are included, and you are told when one did not answer.

### Web app
- The Plan screen and answering from the Tasks list work in the web app too, including on your phone.
- Besides Tailscale, you can now reach the web app at your own address behind Cloudflare Access.

### Safety
- On macOS, a task agent's browser is kept away from your files outside the folders of its own task.
- When a Claude worker runs a command that uses one of your secrets, you are asked each time.

### Speed
- Task commands use about half the processor time to start.
- The window stays quick with very many tasks, and no longer keeps asking a machine that does not exist.
- Accepted work can merge sooner: where a project has a quick check set up, a clean update runs only that.

### Fixes
- A half-typed line in a terminal is kept when a chat message is sent there.
- A slash command the chat does not know, such as one of your own, now switches you to the terminal when it opens a menu.
- A task title of several lines no longer breaks the chat header.
- A change in Settings is no longer sometimes missed by the background service.
- The chat now also follows a Codex agent that you resume, restart or open from the + menu, and says why when it cannot follow one.
