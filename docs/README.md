# Documentation

Skepr turns your coding agents into a team, so you switch between their terminals less. It is a set of mods, a web app and
a task runner for [Herdr](https://herdr.dev) agents. Start with the overview, which opens with [why it
exists](overview.md#why-it-exists).

## Start here

- [Guide](https://dsnipe.github.io/skepr/): for a first look, seven lessons and "What to do when…".
- [What Skepr is](overview.md): the parts and what each one is for, with pictures.
- [Install](install.md): what it needs and how to set it up.
- [Upgrading](upgrading.md): how to update an install, and how one from Shepherdr becomes Skepr.
- [Brand](brand.md): the mark, the name and the colours, and which file goes where.

## Use it

- [Waits on you](waits.md): the one list of what needs an answer.
- [How sessions talk to each other](messages.md): who may write to whom, what an order is worth, how your answer reaches a worker.
- [Settings](settings.md): the six pages, for every space or a space's own.
- [Add-ons](addons.md): the parts you can switch on and off.
- [The web app](web.md): the same work from a browser or a phone.
- [Usage log](insights.md): the log of how you use Skepr, kept only on your machines: what is in it, how to see, delete or switch it off.
- [Experiments](experiments.md): features still being worked out, off until you turn one on.

## Connect other things

- [Tasks on pi and opencode](pi-opencode.md)
- [The planner link](planner.md)
- [The glance feed](glance.md): for a phone or watch app.

## Work on the code

- [Contributing](../CONTRIBUTING.md): ideas, bugs and pull requests.
- [Develop](develop.md): layout, building and tests.
- [Testing](testing.md): trying a change, test tips and traps.
- [Dictation on this machine](dictation.md): the helper, how its files reach a machine, and how to publish it.
- [Prototypes](prototypes/README.md): the accepted drawings changes are built from.
- [UI building blocks](../lib/UI.md): what the mods draw with.
- [Artifacts](../mods/artifacts/ARTIFACTS.md): the pages agents show a person.

## The Projects add-on

- [Its README](../mods/projects-sidebar/README.md): what it does and how to use it.
- [Specification](projects/09-spec.md), [hooks and the news loop](projects/09a-spec-hooks-news.md), [install, doctor, prompts and sidebar](projects/09b-spec-install-prompts-ui.md): the rules, each with an id that code and tests cite.
- [Test plan](projects/10-test-plan.md): which test covers which rule.
- [Visuals](projects/11-visuals.md): diagrams of the model, the messages and the sidebar.
- [Sidebar contract](projects/sidebar-contract.md): what the sidebar may depend on.
