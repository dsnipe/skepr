"""Where Skepr keeps what we rely on, under a root (the home, or --root). Read-only: we never write here."""
import os

APP = ".config/herdr-app"
SHARE = ".local/share/skepr"


def share(root):
    return os.path.join(root, SHARE)


def app(root):
    return os.path.join(root, APP)
