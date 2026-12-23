# reference

Answers of Herdr, herdr-core, herdr-task, Claude Code and Codex in the shape the Projects add-on reads them, with invented
machine, space and task names. The stand-ins under `test/projects/support` and the benchmarks in `test/projects/tools`
read them; they change only when a tool changes its output.

- `assistants.json`, `assistants-live.json`: `herdr-task assistants --json`; `herdr-task-list-shape.json`: `herdr-task list --json`.
- `hc-ls.json`: `hc ls` (labels come from `hc get`); `terminal-labels.json`: `hc get` labels of a named tab, Assistants, a
  worker, an ordinary tab agent, the Home agent and two terminals of another machine.
- `herdr-app-ls.json`: `herdr-app ls`; `active-layout.json`: the active layout and what its sidebar mod reads;
  `shared-sidebar-sections.json`: sections and space colours of `~/.config/herdr-app/shared.json`.
- `remote-box-east.json`: space and tab ids, hooks and tools of another machine; `machines-reach.json` and
  `hc-server-status.json`: the reach map and the core's own name.
- `agent-env.json`: PATH and the `HC_*`/`HERDR_*` variable names of a running agent.
- `hook-io/`: Claude Code 2.1.328 hook inputs and outputs, and how much `additionalContext` it keeps;
  `codex-hooks-0.167.1.txt`: Codex 0.167.1's hooks and hook trust.
- `news-recipients.json`, `shepherdr-settings.json`, `hc-help-commands.txt`.
