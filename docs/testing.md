# Testing and trying a change

What helps when you test Skepr and try a change, and the traps. The commands to run before a change is ready are in
[Develop](develop.md), Checks.

## Rules

- Tests and tries use throwaway homes and roots. Never run herdr-app or herdr-task with a changed `HOME` or
  `HERDR_APP_HOME`, never start a second herdr-app window, and never install into the real `~/.config/herdr-app` for a
  try: use `./install.sh --root <scratch>`. A window or scheduler on another home can overwrite every machine's spaces.
- `herdr-app check <mod folder>` runs a mod's `init()` for real: never for `skepr-settings` (its init pushes settings
  to other machines).
- `herdr-task --on <machine>` copies its bundle there, and a machine that drives others copies it on: running a branch's
  herdr-task against other machines spreads that branch to all of them until the next update. Prefer local tests.
- Write tests with your change: the installer's in `test/test_install.py`, the repository's rules in
  `test/test_repo.py`, herdr-task's in `test/test_herdr_task.py`.
- Fixtures and tests use invented names only (Project A, shop-site, vm-demo).

## Python tests

- Run the fork's suite with `python3 test/tools/run_fork.py`, not `discover` (from the repository it also pulls in
  `test/projects` and gives hundreds of false failures). See [Develop](develop.md), The fork's suite. Its tests need
  pseudo-terminals, so run it outside an agent's sandbox.
- Each `test/test_*.py` imports `home_guard` first (a throwaway HOME for the run; touching the real home fails the test).
  Run one class from `test/`: `cd test && python3 -m unittest test_herdr_task.ClassName` (from the repository root the
  module import fails).
- Installer tests run from `test/`: `cd test && python3 -m unittest test_install`. To run an older installer copy for a
  before-check, export `SKEPR_HANDED_OVER=1` (else it hands over to the source's `bin/skepr`), and use a full
  `git archive` of the tree, since `herdr_task` lives beside `bin/`.
- The release channels (`test/test_channels.py`) use a throwaway bare repository as origin. Every other test runs with `SKEPR_CHANNEL=main`
  (`home_guard`), so installing from this checkout never moves it; a test that builds its own environment sets it too, or `home_guard` refuses the install. A try by hand: `./install.sh --root <scratch> --channel main`. A scratch root asks
  GitHub nothing in `doctor` unless `SKEPR_CHECK_UPDATES=1`.
- Before-checks against `main`: `git archive main | tar -x -C <scratch>`, copy the branch's new tests in and run them
  there (a git worktree of `main` fails while `main` is checked out elsewhere). Patch new names with
  `mock.patch.object(..., create=True)` so the same test runs on both.
- Dictation's helper, built here: `python3 asr/check.py --helper asr/target/release/skepr-asr` after `sh asr/build.sh`
  runs it on the pinned models with synthetic clips ([Dictation on this machine](dictation.md), Building it).
- Tests that run `skepr dictation` must pass `--root`: `bin/skepr` finds the real home even when `HOME` is changed.
- `test/test_time_limits.py` needs `ps`, which an agent's sandbox may block: run it outside.
- Tests never assert wall-clock milliseconds: count work or use processor time ([Develop](develop.md), Tests on a loaded
  machine).
- herdr-task tests that start or queue tasks stub `herdr_task.overload.measure` and `overload.FILE`: else the real load
  of the machine can hold them.
- herdr-task tests that need a real task list on disk plus a faked `begin()`: reuse Scheduled's setUp, run_cmd and
  tick_at as class attributes (see DoubleStart) instead of subclassing, which reruns Scheduled's tests.
- Tests that run accept or merge with the real `finish()` stub `github.live_agents` and `live_helpers` (`hc` is refused
  under test).
- herdr-task's git logic can use a real throwaway git repository (`tempfile`); mock only `hc` and `gh`.
- Another machine in herdr-task tests: run herdr-task as a subprocess with `HERDR_TASK_STORE=<tmp>` and a fake `hc` first
  on PATH (see AutomationFromAnotherMachine). A fake without a shebang cannot exec, and Python then tries later PATH
  entries: keep a real `hc`'s folder off that PATH.
- Read-only sandbox check: `chmod 555` a scratch folder and run herdr-task with `HERDR_TASK_STORE=<dir>`; a read must
  not need the lock file to be writable.
- A real herdr-task CLI run with `HERDR_TASK_STORE=<tmp>`, a fake `gh` via `HERDR_TASK_GH` and a fake `hc` still makes
  worktrees under the real `~/.local/share/skepr/worktrees/<repository folder name>`: give the scratch repository a
  unique name and remove that folder after.
- A real start in worktree mode without touching anyone's tasks: `env -i` with `HERDR_TASK_STORE`,
  `HERDR_TASK_SETTINGS` (`tasks.worktree_root` to scratch), `SKEPR_NO_MIGRATE=1` and a fake `hc` exporting
  `HC_SESSION`; `start --argv '["sh","-c","..."]'` stands in for the agent.
- herdr-task's `typing()` reads a worker's session log from its `herdr.resume` label: fake it with a temporary JSONL and
  patch `news.screen_raw` (see ReadyAndPrFlow).
- Window actions as local jobs (`--detach`, `_job`): `TMPDIR=<scratch>` and `HERDR_TASK_ACTION_WAIT` keep job files and
  waits throwaway (see DetachedActions).
- Python's zipimport reopens a zipapp by path on every import: test a swap by starting the zipapp, replacing its file,
  then importing (`test/test_zipapp_swap.py`). herdr-task's scheduler re-execs itself within 15 s when its code changes;
  its live code is the zipapp `mods/tasks/bin/herdr-task` or the `herdr_task/` folder beside it
  (`zipfile.is_zipfile` says which).
- Apple's `/usr/bin/python3` sets `sys.pycache_prefix` by itself: code that redirects bytecode must not take a set prefix
  as the caller's choice.
- `herdr-task list --all`: `test/list_world.py` makes an invented machine (git and plain folders, agents in a fake
  `hc` that answers both its commands and `hc connect`, fake `ps` and `sysctl`) and counts every program a list
  starts. The list asks `hc` and reads the processes once (`base.one_look()`): a new read in it goes through that look,
  not through a program per task.
- Pane zoom is visible only to window mods (`panes().zoomed`): `herdr-app ls` and `status` don't report it (`status`'s
  `zoom` is the window's size), and `pane.zoom` is a toggle.
- Reach map: `test/test_reach.py` puts logging fake ssh, tailscale and hc on PATH and runs the real probe; reuse it for
  anything that might contact other hosts.
- herdr-browser's library check (`test/test_herdr_browser_libs.py`) fakes `ldd` and agent-browser; a real missing library
  needs `gcc`: link a library built with `-Wl,-soname`, then delete it. Its AppArmor case uses the stand-ins
  `HERDR_BROWSER_USERNS_SYSCTL` and `HERDR_BROWSER_APPARMOR_D` (a real refusal:
  `sudo sysctl user.max_user_namespaces=0`, then restore the old value).
- The planner tests (`test_planner`, `test_planner_goals`) take about 10 minutes: while working, run single ones with `-k`.
- GitHub as a planner (`test_planner_github`, `test_planner_github_write`) talks to `test/fake_github.py`, which stands in for `gh`: issues, statuses, who may push, renames,
  moved and deleted issues, the hourly limit and what each request costs. After every test they check what was asked: only reads in the first; in the second also PATCHes of an issue's
  status, and nothing else. Never point it at the real one.
- `test_look_carry` and `test_one_layout` take over 10 minutes together on macOS: start them in the background.
- Shell scripts: `bash -n` is the real check. Dash misses bash-only parse errors that macOS's bash 3.2 hits.
- busybox `sh` has its own `lsof` applet that ignores a fake `lsof` on PATH: test macOS `lsof` paths under bash.
- Tests that run `skepr doctor` with Projects on call the installed `hp doctor`: give it `HP_HC` and `HP_HERDR_APP`
  fakes (see `test_install.DoctorProjectsNote`; herdr_task is imported, not run), or the real `hc` is asked and the run
  takes 20 s or more.

## Projects tests

- Run one Projects test module with `python3 test/projects/tools/run_parallel.py <module>` from the repository root (such
  as `projects.integration.test_project`): plain `python3 -m unittest` gives false failures. The runner waits while
  another checkout's run holds its lock, which looks like a hang.
- Projects tests and docs may hold no Cyrillic letters (`test_sources`): a test that needs one builds it with `chr()`.
- A test that starts a real process gives the child a `HOME` (`SandboxTestCase.env` does; a direct `subprocess` call
  needs its own): `home_guard` fails a child without one. `bin/skepr` can be imported with `SourceFileLoader`.
- The suite sets `HP_BIN` (a stand-in `hp` path of a known length, so block sizes don't depend on the temporary folder);
  `test_hp_path.py` removes it to test the real default.
- An empty `.claude` folder left under `mods/projects-sidebar` (an agent tool makes one) fails `test_fork_tree`'s same-files
  test: delete it and run again.
- Before ready: the full tier and `check_trace.py` ([Develop](develop.md), Projects), never two suites at once, and a run
  with a short and one with a long `TMPDIR`: text with the `hp` path in it depends on it (`self.sized(text)`,
  `home_alias()`).

## Bun tests and window mods

- Run `bun install` in a fresh worktree before `bun test core/` (core tests that import `marked` fail without it), and
  `bun install && bun web/build-plugins.ts` before `bunx tsc` or a build. `bun add` and `bun install` need to run outside
  an agent's sandbox.
- Run `python3 test/tools/run_bun.py service core web` from the repository root: `bun test` from `service/` alone skips
  bunfig's preload and fails falsely. Tests with local port servers need the sandbox off.
- `Bun.spawn` ignores a PATH changed inside a test: point the service at fakes with `SKEPR_HERDR_APP` and
  `SKEPR_HC`.
- Window-mod render tests: `mock.module` for gpui-kit and gpui-base, herdr through `service/fake-herdr.ts` (bun's mocks
  are per process, so every herdr stand-in needs every name, the sidebar's in `test/projects/sidebar/fake` too: a mod that
  newly calls one breaks each stand-in that loads it, and `watchFolder` must return a promise); see
  `service/spaces-sidebar.test.ts`. A method that needs
  `cx.spawn`'s result: give the stub `cx` a spawn that keeps the promise.
- Herdr refuses `cx.bind_keys` inside `draw()`, and `writeTextFile` without the expected old text only creates a new
  file. A bun stand-in should be as strict, or the test passes for a mod that fails in the window.
- When a view is drawn again: Herdr after 0.1.21 redraws a mod for its own `cx.notify()` and for a shared key that very
  view read, never for another mod's change. So an answer that comes after the draw which asked for it needs a
  `cx.notify()`, or a timer that looks for it. `service/fake-redraws.ts` draws by that rule, on top of `fake-herdr.ts`;
  `service/late-answers.test.ts` uses it. A test that calls `render()` itself can't see a missing redraw.
- Whether a mod piles up unfinished work in Herdr ([Develop](develop.md#herdrs-host-tasks)): `service/host-tasks.ts` counts it by the
  line that began it, on a clock the test moves, with answers that are slow, missing or cut off. `HOST_TASKS=1 bun test
  service/host-tasks.test.ts` prints each mod's numbers.
- Tests on `service/host-tasks.ts`: a fake exec that never answers still times out after 30 s; return a huge `after` value
  to keep it pending.
- `go` (`lib/repeat.js`) gives `cx.spawn` nothing to wait for: a stub that waits for what it started needs a short wait instead. A
  stub's `timer.after` must not run a timer with a delay at once, or a loop with a time limit never ends.
- In the sidebar's node tests (`test/projects/sidebar`) a drawn stand-in element answers to every name, `then` too: never return
  one from an async function (wrap it, `{ root }`), or the test hangs.
- In `test/projects/sidebar`, import a mod that imports `herdr` with `await import()` after `fake/window.js`: a static import resolves
  before the stand-ins register.
- A name a mod newly uses from the `"herdr"` module also goes into `NAMES` in `service/fake-herdr.ts`, or the bun tests fail.
- The whole window chat, with its loops, on a clock the test moves (several copies, two windows, real files):
  `service/chat-copies.test.ts`.
- A window-mod method can be tested by extracting its text from the mod's `main.js` and running it in node with stubs
  (`test/test_chat_refocus.py`, `test/test_chat_jobs.py` stubs `terminals()` and `subagentsOf`).
- A fake `exec` must answer `lib/list-all.js`'s call too: cmd `python3`, `args[3]` is the machine (`""` for this one), the
  output a "start end" line and then the JSON.
- A real before and after of a window mod's read: a bun test in a `git archive` copy that mocks herdr's `exec` to spawn
  that tree's herdr-task with a scratch `HERDR_TASK_STORE` and a fake `hc`.
- bun's `fs.watch` on macOS is not listening yet when it returns, and another `watch()` deafens it briefly: back a watcher
  with a slow check, and in tests write until it is heard.
- To time a window mod's render, bundle it with stub modules for herdr and gpui (`bun build`) and run it in
  `quickjs-emscripten` from npm: bun tests count rows, not time, and bun alone is far faster than Herdr.
- SkeprSettings menus go through `mods/skepr-settings/over.js`.
- Mark up (`mods/artifacts/markup.js`) imports must be listed in `MARKUP_HELPERS` in `mods/artifacts/bin/herdr-artifact`
  so each published artifact carries them (`test_every_installed_import_resolves`).
- After changing a `core/*.js`, run `bin/sync-shared` before `test_sync_shared` and `test_install`. In a worktree it can
  wrongly call a `mods/*/core` copy "edited by hand": when `git diff main` shows the copy untouched, `cp core/<file>`
  over the copies instead of using `--from` (that would undo your change).

## Throwaway Herdr cores and agents

- Start a throwaway core from `env -i` with `HC_SESSION=<name>`, or its agents inherit `CLAUDE_CODE_CHILD_SESSION` (no
  transcripts) and other `CLAUDE_*` variables; unset `HC_TERMINAL_SOCKET` too.
- Service code against it: the Hub ignores `HC_SESSION`, so pass `new Hub(<wrapper script that exports HC_SESSION and
  execs hc>)` and set `SKEPR_HC` to the wrapper.
- A real service on it: `HOME=<scratch home>` (with `~/.local/share/skepr/LAYOUT` copied), `SKEPR_HC=<wrapper>`
  (without it the service attaches to the real core), and fake herdr-task, herdr-app and tailscale first on PATH.
- Two cores on one machine: `herdr-task --on <it>` installs its bundle into the real `~/.local/bin/herdr-task` unless
  `$HERDR_TASK_STORE/.remote/<machine>` already says `source`; write that first.
- A cross-machine send without ssh: cores `a` and `b`, then `hc machine add --via 'sh -c' --name vmb --session b` on
  `a`. The `<hc from=…>` wrap only shows with a real agent as the target.
- A line handed over between two such cores (`far.py`): herdr-task refuses `hc` under a changed `HC_SESSION`, so give each side a
  folder first on PATH with an `hc` that exports its session, a `HERDR_TASK_STORE` of its own, and set
  `HERDR_TASK_REMOTE_BIN` on the sending side to a script that runs your tree's herdr-task with the other side's PATH and store.
  Without it the line goes to the real `~/.local/bin/herdr-task`. A fake agent's log needs milliseconds in its timestamps.
- A dropped link: `hc machine add --via <script>`, make the script fail while a flag file exists and kill the core's
  `herdr-core connect` child; `hc machine login` only retries with a terminal (give it a pty).
- What is read off a screen must hold at any width: a terminal keeps its last viewer's size in herdr-core after 0.1.23 (40
  columns after a phone). `hc read` joins the lines the terminal wrapped, not those a CLI wrapped itself, so match a
  phrase with `\s+` between its words and test it at every width (`test/test_narrow_screens.py`, `core/send.test.js`).
- A real `herdr-task switch`: a fake `hc` on PATH exporting `HC_SESSION`, `HERDR_TASK_STORE=<tmp>`, a scratch repository,
  `add --here` and `start --space <any>`; answer the trust prompt with `hc keys <t> down enter`. Claude refuses a plain
  sleep, so give the brief a busy step. `herdr-task` refuses `hc` under a changed `HC_SESSION`: feed it saved
  `hc ls` and `hc get` JSON instead where that bites.
- A real Codex in one: `env -i HOME PATH TERM HC_SESSION=x CODEX_HOME=<scratch with auth.json symlinked> hc run --bg ...`.
  Another Codex version: `npm i --prefix <scratch> @openai/codex@<ver>` and run it with
  `env PATH=<scratch>/node_modules/.bin:<node's folder>:$PATH` (`hc run` children get a bare PATH and don't inherit yours); `codex debug models` shows that version's models and service tiers.
- A real Codex chat without signing in: point a throwaway `CODEX_HOME` at a local fake model provider in its
  `config.toml`.
- Codex's sandbox without an agent: `codex sandbox -c sandbox_mode='"workspace-write"' -- <cmd>` runs a command the way a
  worker does (a unix socket connect is refused there).
- A Claude reviewer on `dontAsk` cannot run Bash and reads only its start folder and the artifacts' files: paste the diff
  and the template into its prompt and start it with `hc run --cwd <worktree root>`. A sandboxed `hc run` can fail with "cannot open core start
  lock": start reviewers outside the sandbox.
- A changed reviewer.md: give the old and the new words the same small invented diffs (one with a planted bug, one with a test
  that can't fail, one clean), as a worker's prompt gives them, on two models: compare what each finds and what it makes up.
- Autopilot wake: print `herdr_task.autopilot.message()` (patch `heartbeat_of` and `direction_of`), then
  `claude -p --append-system-prompt templates/assistant.md` in a scratch repository with fake herdr-task and hc on PATH.
- Claude Code may log an agent's message only as a thinking block: replay a real log through `core/chat-log.js` before
  blaming the reader.
- Never `pkill -f` a pattern that appears in your own command line: it kills your shell. Stop by pid, or with
  `kill $(lsof -t -i:<port>)`.

## Screens without a window

The window's mods can only be syntax-checked on a machine with no herdr-app window. The web app can be seen:

- Web screenshots need the stub and the browser outside an agent's sandbox. Serve `web/dist` with a small Bun stub answering only the APIs the screen needs, never the full service: upgrade
  `/api/ws` and send `{type:'snapshot',snapshot:{places,machines,tasks,...}}`; 404 other `/api` paths. Run it in the
  background, or it dies with the shell call.
  - Each place needs a `chat` field (its chat key; else a blank crash), and `sections: []` lists places under their
    machine. Answer the client's `watch` message with `{type:'chat',chat}` per key; a later pushed `chat` event makes
    replies arrive while scrolled up.
  - A stub chat message can carry any Message field (brief, activity, news) to show quiet rows; a question card is a message with a `question` field (kind `Question`, `other`
    true).
  - For Settings, give each section a window page's name and `level: 'all'` (else it isn't drawn) and each row a `value`;
    a free-text row needs `text: true` to get its box.
  - Open a viewer with `?artifact=<id>`, a task with `?task=<id>`. localStorage
    `skepr.lists = {pinned:true,chips:[],at:null}` opens the task in the middle column.
  - A Waits-on-you row offers Answer only when `snapshot.needs` has
    `{id:'attention', chat:'<ref>/worker', task:'<ref>'}` for it.
  - Pinned lists and the sidebar keep state across loads: set localStorage, then reload, or use a new port.
- Accept card with real evidence: run `herdr_task.proof.evidence` on a scratch repository (mock `artifacts_of`) and serve
  the JSON from the stub's `/api/action` evidence reply.
- Before and after: build main's version of the changed files into a scratch `dist` and run one stub per build on its own
  port.
- The window chat's diagrams without a window: `bunx vite build --config web/vite.diagram.config.ts`, then
  `bun web/dist/mermaid-svg.js <request.json>` with `{"dir": "<folder>", "jobs": [{"src": "flowchart LR\n a --> b", "dark": true, "bg": "#222328"}]}`
  writes the SVG files into that folder (the request file is removed). A checkout that was never built has no such file: its chat shows the code.
- The artifact viewer: `bunx vite build --config web/vite.viewer.config.ts` writes `web/dist/artifact-viewer.html`; serve
  it with a stub answering `/api/artifacts/<id>` and `/recipe`, or copy `mods/artifacts` to a scratch folder with that
  file beside it as `viewer.html` and run `herdr-artifact preview` with `HOME=<scratch>`. `web/src/styles.css` must list
  `./screens` (`@source`), or the viewer build drops classes such as `@lg:`.
- `herdr-artifact preview` stops with the shell that started it: keep that shell open while you take the pictures.
- Window panels as HTML: `docs/overview/make-pictures/tasks-panel.ts` draws the Tasks panel with the bun stand-ins, `lead-tab.ts` the tab bar and a chat's header.
  A window mod's dialog can be pictured the same way, without a window: render it on the stand-ins and pass the tree to
  `docs/overview/make-pictures/html.ts`.
- Browser tools: give `herdr-browser screenshot` an absolute path, and keep its pages inside the worktree (it can't open
  files under `TMPDIR`). Headless Chrome has no hover: start it with
  `--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4`; it never
  shows native `title=` tooltips (check `document.querySelectorAll('[title]')`). For flags the wrapper ignores (fake
  microphone, autoplay) run Chrome directly with `--headless=new`, and screenshot a second page over CDP
  (`Page.captureScreenshot`). Extra headers don't reach WebSockets.
- Dictation: the fake-mic flags don't apply; override `navigator.mediaDevices.getUserMedia` with an oscillator
  `MediaStreamDestination`. A task's browser has no audio device at all, so a page that records gets empty audio:
  replace `MediaRecorder` in the page with one that returns a WAV. Clipboard: `clipboard read` is blocked, so focus a textarea and press Control+v. Long-press on
  a phone: CDP `Emulation.setTouchEmulationEnabled` and `Input.dispatchTouchEvent`.
- Cropping screenshots needs Pillow (`docs/overview/make-pictures/crop.py`).
- The local service on 127.0.0.1 refuses browser pages: to try a branch's web app, use `vite preview` of its build.
