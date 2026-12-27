// The lead's sign: the front cell of a wedge and two behind it. One sign for a project's lead everywhere in the window; a project's own
// icon stands in its place where the lists draw one. Never one cell alone: that is the person (docs/brand.md).
// Two drawings, each on its own pixel grid: 16 for a tab, 14 for a button or a row. It takes the text's colour.
// Shared: the source is lib/lead-sign.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/lead-sign.js, never a mod's copy, then run bin/sync-shared.
import { svg } from "gpui-kit";

// size: the drawn size in px; the drawing for the nearer grid is used.
export const leadSign = (size = 14) => svg(`mods/workspace-chrome-skepr/lead-cells-${size > 14 ? 16 : 14}.svg`).size(size).flex_none();
