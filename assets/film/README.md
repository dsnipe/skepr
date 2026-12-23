# Skepr launch film

19.9 s, 1080×864, no sound, in a day and a night version: `../skepr-launch.mp4` and `.webp` (900×720, loops), and the
`-night` pair. Day is for light pages, night for dark ones. Where they go and their alt text: [docs/brand.md](../../docs/brand.md#launch-film).

    bun assets/film/build.js          # both films, over the four files in assets/
    bun assets/film/build.js day      # or night: one of them
    OUT=/some/folder bun assets/film/build.js             # elsewhere, to compare
    bun assets/film/build.js stills 0,3.5,12.6            # single frames at these seconds, day and night, into .build/

Needs bun, ffmpeg, img2webp and a Chromium (Playwright's headless shell or Google Chrome; `CHROME=<path>` picks one).
No packages are installed and nothing is fetched.

- `film.js`: the seven scenes; every frame is a function of time, `render(t)`.
- `art.js`: day and night colours, the mark, the crew, the window's look. The logo at the end is
  `../brand/github/logo-light.svg` or `logo-dark.svg`.
- `fonts/`: Inter and JetBrains Mono (`JetBrainsMonoNL-Regular.ttf` of the 2.304 release), both SIL Open Font
  License 1.1 (texts beside them).
- All project and task names are invented.
