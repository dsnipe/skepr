# Working on Skepr

A team of agents on top of the [Herdr](https://herdr.dev) app: mods, a layout, an always-on service and a web app.
Began as a fork of Shepherdr 3.1.46 (see [NOTICE](NOTICE)). Keep `LICENSE`, `LICENSE-herdr`, `NOTICE` and their notices.
Upstream is a source of ideas and fixes: port one change at a time, by hand; never merge its 3.2 (web-only) line.

Setup, layout of the code and commands: [docs/develop.md](docs/develop.md). Testing, trying a change and traps:
[docs/testing.md](docs/testing.md).

## Before a change is ready

- `bin/sync-shared --check`, the `node --check` line and `bun run typecheck` ([docs/develop.md](docs/develop.md), Checks).
- Python tests: `python3 test/tools/run_fork.py`. Bun tests: `python3 test/tools/run_bun.py service core web`.
- For a change to the Projects add-on also `python3 test/projects/tools/run_parallel.py`, `test/projects/tools/check_trace.py`
  and the sidebar's node tests ([docs/develop.md](docs/develop.md), Projects): `run_fork.py` doesn't run them.
- `bash -n` on every changed shell script.
- Write tests with the change.
- A change a user notices (a feature, something faster, a fix) adds `changes/<task id>.md`
  ([docs/develop.md](docs/develop.md#changelog)). Not for tests, refactoring, inner docs, publishing work or a bug no
  installed version had: then the done summary says "no changelog entry: why".

## Rules

- Shared modules have one source in `lib/` and `core/`: edit it, then run `bin/sync-shared`.
- A new mod goes into an add-on in `lib/addons.json` ([docs/addons.md](docs/addons.md)).
- Mod names, layout node ids and `keys.json` contexts hold people's state: change them with care and say so.
- Tests use throwaway homes and roots. Never run them against your real Herdr setup or `HOME`.
- No personal data in code, tests, docs or pictures: use invented names (Project A, shop-site, vm-demo).
- A change to what [docs/overview.md](docs/overview.md) describes, or to what one of its pictures shows, updates the page
  and the picture in the same commit (its last section says how each picture is made).
- Docs in English.
- `docs/prototypes/` keeps only the last accepted prototype of a subject, sources only
  ([docs/develop.md](docs/develop.md#prototypes)).
- `README.md` is the landing page: don't change its design, order or length without the maintainer's yes. A fact in it that
  became false is fixed in place, in the same voice; details go in `docs/`. Its logo, film and team picture come from
  [docs/brand.md](docs/brand.md), its picture of the app from [docs/overview.md](docs/overview.md), each light and dark.
- Cut no release without the maintainer's yes.
- Fix the whole class of a finding (search for the same pattern), and don't settle an open question silently: ask.
- Ids like SHEP-12, SF-12, HP-12 and HERD-12 in comments refer to earlier private task trackers.

## Projects add-on

`mods/projects-sidebar` (`hp`, its hooks and prompts, the sidebar); its tests are `test/projects`. Read
[docs/projects/09-spec.md](docs/projects/09-spec.md) first.

- "Coordinator" means a space's Assistant; the Projects role is the **lead**, and prompts say "the project's lead".
- The boundary between projects is soft (hooks and hints; `sh -c` goes around it): promise no more than that.
- A change to what a picture in `docs/projects/diagrams/` shows updates its SVG, its PNG and its row in
  [docs/projects/11-visuals.md](docs/projects/11-visuals.md) in the same commit. Generic names only ("Project A", "Lead").
