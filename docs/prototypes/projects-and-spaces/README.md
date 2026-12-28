# Prototype: projects and spaces

A prototype is a clickable drawing of a change, made in FigCraft before the code. It is what the build is held to.

This one shows projects as headings over spaces in the left panel: plain spaces stay as they are, and the ones in no
project sit below, under **No project**. You can follow it from the first run: make a space a project, add, move and take
out spaces, give it a lead, change its name and colour, delete it and undo, with the mistakes, the narrow panel, the
keyboard and the phone. It was accepted on 2026-12-28.

**The build follows it in steps, so the app may differ from it until they are all done.**

| Dark | Light |
| --- | --- |
| <img src="list-dark.png" alt="The left panel, dark: two projects, then a space in no project" width="420"> | <img src="list-light.png" alt="The same list, light" width="420"> |

<img src="settings-dark.png" alt="Project settings: name, colour, spaces, lead, planner and pause on one page" width="420">

## Files

- [dark.figcraft](dark.figcraft): the dark theme.
- [light.figcraft](light.figcraft): the light theme.

Each has 128 screens on one page. The first one, "A00 All screens: where to start", is the table of contents.

## Open it and click

Open a file in [FigCraft](https://figcraft.ai), then present it (Cmd+Alt+Enter on a Mac, Ctrl+Alt+Enter elsewhere) and
click through.

To send it to somebody without FigCraft, make one HTML page that plays it in any browser, offline: in FigCraft run
**Export prototype as HTML**, or from a terminal (the Mac app keeps its command line in the bundle):

```bash
cd docs/prototypes/projects-and-spaces
out=$(mktemp -d)
echo '{"command":"file.exportPrototypeHtml","params":{"path":"'"$out"'/prototype.html"}}' > "$out/export.jsonl"
/Applications/FigCraft.app/Contents/MacOS/figcraft-cli run "$out/export.jsonl" --in dark.figcraft
echo "$out/prototype.html"
```

The page is about 17 MB, which is why it is not kept here.

The text uses Inter and JetBrains Mono (SIL Open Font License). The files name the fonts and don't hold them, so without
them installed FigCraft may draw the text a little differently.
