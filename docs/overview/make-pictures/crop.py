# Cuts the raw screenshots into the pictures of docs/overview.md: python3 crop.py <folder with the raw files>.
# Raw files: main.png, main-dark.png, card.png, project.png, plan.png (1280x800), phone-chat.png, phone-tasks.png (390x844). Needs Pillow.
import os
import shutil
import sys

from PIL import Image, ImageDraw

SHOTS = sys.argv[1]
OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def raw(name):
    return Image.open(os.path.join(SHOTS, name))


def save(image, name):
    small = image.convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    small.save(os.path.join(OUT, name), optimize=True)


save(raw("main.png"), "main.png")
# the listing's picture in herdr.dev's gallery: the same file, in the repository's root
shutil.copyfile(os.path.join(OUT, "main.png"), os.path.join(OUT, "..", "..", "preview.png"))
save(raw("main-dark.png"), "main-dark.png")
save(raw("card.png").crop((881, 0, 1280, 700)), "task-card.png")
save(raw("project.png").crop((881, 0, 1280, 450)), "tasks-project.png")
save(raw("plan.png").crop((260, 44, 880, 800)), "plan.png")
chat, tasks = raw("phone-chat.png"), raw("phone-tasks.png")
both = Image.new("RGB", (chat.width + tasks.width + 24, chat.height), "white")
draw = ImageDraw.Draw(both)
for x, shot in ((0, chat), (chat.width + 24, tasks)):
    both.paste(shot, (x, 0))
    draw.rectangle([x, 0, x + shot.width - 1, shot.height - 1], outline=(200, 200, 205))
save(both, "phone.png")
