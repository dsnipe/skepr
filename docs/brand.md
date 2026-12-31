# Brand

Skepr's mark, name and colours, and which file goes where. The masters are SVGs in [assets/brand](../assets/brand); what
the app shows is made from them.

**The mark** is one larger cell over two ranks of stitches: you, and the team that works under your lead. Five stitches also
recall a skep, a hive woven from straw. **The name** is written *Skepr* in text; the drawn lettering (*skepr*, lowercase) is
only in the logo files. "Herdr" is the app Skepr runs in, so "for Herdr" may stand beside the logo, never in it.

## Rules

- Nothing goes inside the cell: no sign, number or check mark.
- Green means a finished task. The mark is never green.
- Keep the mark's proportions, and room of a quarter of its width around it.
- Take the drawing cut for the size. Don't scale a picture of the big one down.
- One colour is fine anywhere (`mono`, or the `ui` ones, which take the text's colour).
- A lone large cell always means the person, never the lead: the lead has a sign of its own (below).

## The lead's sign

A project's lead is three cells of a honeycomb: one full, two behind it at half strength, set as a wedge that points up and
to the right. It is the one sign for a lead everywhere in the window: the pinned tab, the **Lead** button, and a list where no
row says "Lead". It is drawn twice, for 16 px and for 14 px (12 px takes the 14 px one); take the drawing cut for the size.
In the tab it has the project's colour, elsewhere the colour of the words beside it. A project that chose an icon of its own
keeps that icon in the lists; the tab and the button always have the sign.

## Colours

| Where | Background | Cell | Stitches and letters |
|---|---|---|---|
| App tile | `#101C24` | `#72899F` | `#FDFFF9` |
| On light | none | `#72899F` | `#112028` |
| On dark | none | `#72899F` | `#FAF9F5` |
| Start screen | `#FFFFFF` or `#0B0B0D` | as on light or dark | as on light or dark |

On the tile the cell has 4.8:1 against the background, the stitches 17.2:1.

## Which file

| For | File |
|---|---|
| The mark in a page or a picture | `marks/tile.svg` (rounded), `marks/square.svg` (where the platform cuts the corners), `marks/on-light.svg`, `marks/on-dark.svg`, `marks/mono.svg`; each also as `-16`, `-20` and `-24` |
| Beside other icons, in the text's colour | `ui/skepr-16.svg`, `-20`, `-24`, `-32` |
| The logo with its lettering | `github/logo-light.svg`, `github/logo-dark.svg` (110 px wide or more; under that, the mark alone); with space around for a README: `github/header-*.svg` |
| The GitHub avatar and link preview | `github/avatar.png` (512 px), `github/social-preview.png` (1280 × 640) |
| The team, drawn | `github/team-light.svg`, `github/team-dark.svg` (invented names) |
| The voice call's phases | `voice/*.svg`, each also `-reduced` |

## Where the app shows it

| Place | File | Made from |
|---|---|---|
| Browser tab | `web/public/favicon.svg`, `favicon-32.png` | `marks/tile-16.svg` |
| Installed web app | `web/public/icon.svg`, `icon-192.png`, `icon-512.png`; Android's own shapes `icon-maskable-512.png` | `marks/tile.svg`, `web/icon-maskable.svg` |
| iPhone and iPad home screen | `web/public/icon-180.png` | `web/apple-touch-icon.svg` |
| A notification's small sign | `web/public/badge-96.png` | `web/badge.svg` |
| Phone start screens | `web/public/splash/` | `web/start-light.svg`, `web/start-dark.svg`, by `web/splash.sh` |
| Web app: sidebar, loading page | `SkeprIcon` in `web/src/ui.tsx` | `ui/skepr-24.svg`, `ui/skepr-32.svg` |
| Herdr window: the top left corner, beside the name (the mark alone when the sidebar is collapsed; in a Mac window that isn't full screen the window's own buttons fill the row, and the mark stands under them, left of the +) | `mods/workspace-chrome-skepr/skepr-on-light.svg`, `skepr-on-dark.svg`, by the theme | `marks/on-light-20.svg`, `marks/on-dark-20.svg` |
| Herdr window: an Assistant's tab | `mods/workspace-chrome-skepr/skepr.svg` | `ui/skepr-16.svg` |
| Herdr window: a project's lead | `mods/workspace-chrome-skepr/lead-cells-16.svg`, `lead-cells-14.svg`; `lead-ring.svg` goes round it while the lead works | drawn for these sizes |
| Voice call screen | `SkeprMark` in `web/plugins/voice/client.tsx` | `voice/` |

Skepr has no app of its own in the Dock or the menu bar: those show Herdr's icon.

A changed icon gets the next `?v=` in `web/index.html`, `web/public/manifest.webmanifest` and `web/public/sw.js`, or browsers
keep the old one. An icon already on a phone's home screen changes only when it is added again.

## Launch film

A 19.9 s cartoon with no sound that tells one job from the ask to the accept. It comes in two versions, **day for light
pages and night for dark ones**, each as an `.mp4` (1080 × 864) and a looping `.webp` (900 × 720, for a README):
`assets/skepr-launch.*` and `assets/skepr-launch-night.*`. `bun assets/film/build.js` rebuilds all four from
[assets/film](../assets/film) ([how](../assets/film/README.md)). All names in it are invented.

Alt text, for either version:

> You ask your lead to add a checkout to a shop, the lead splits the work, agents build it side by side and a reviewer
> checks it. One question reaches you, you accept the finished work, and the whole crew sails on: a crew of agents,
> and you're the skipper.

## Voice call

Voice calls are [an experiment](experiments.md#voice-calls), off by default.

The mark stands in the middle of the call screen; the word under it says the phase, so the drawing never has to.

| Phase | What moves | With less motion |
|---|---|---|
| Connecting | the three ranks come in from the base to the cell in 900 ms, then hold | all there |
| Listening | a thin ring comes in with your voice (90 ms up, 220 ms down) | none, a paler blue cell |
| Thinking, working | a soft blue passes between the upper two stitches, 1.4 s there and back | none, all in one pale blue |
| Speaking | the ring goes out with Skepr's voice (70 ms up, 180 ms down) | none, a brighter cell |
| Muted | everything goes quiet grey in 160 ms, no ring | the same, at once |

"Less motion" is the system's own setting (`prefers-reduced-motion`).

## Drawing it

The grid is 96 × 96. The cell is a hexagon, point up, at (48, 22) with radius 16.3, its corners rounded from 4.2 along each
edge. A stitch is 16 × 24 with radius 8. The upper pair sits at (35, 51) and (61, 51), the lower three at (22, 74), (48, 74)
and (74, 74); the left ones turn 32° clockwise, the right ones the other way. The tile holds it at 0.85, the maskable one at
0.74, with a corner radius of 22.56.
