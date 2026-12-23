# Puts the window's two Tasks views side by side: python3 tasks-panel.py <folder with overview-360.png and list-360.png>
# (380x640 screenshots of the pages tasks-panel.ts writes). Writes ../tasks-panel.png. Needs Pillow.
import os
import sys

from PIL import Image

SHOTS = sys.argv[1]
OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
views = [Image.open(os.path.join(SHOTS, name)).crop((0, 0, 380, 620)) for name in ("overview-360.png", "list-360.png")]
both = Image.new("RGB", (380 * 2 + 16, 620), views[0].getpixel((2, 2)))
for x, shot in ((0, views[0]), (380 + 16, views[1])):
    both.paste(shot, (x, 0))
both.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(os.path.join(OUT, "tasks-panel.png"), optimize=True)
