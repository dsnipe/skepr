#!/usr/bin/env python3
"""preview.png, the picture herdr.dev's gallery shows: the real Herdr window with this checkout installed.

It draws in a throwaway Linux container (Docker, Xvfb, software rendering) with Herdr's own installer, invented
data and a stand-in agent. Nothing of this computer is mounted and nothing logs in. The container and its image
are removed at the end (--keep leaves them for a look). It pictures the last commit, not the working tree.

    python3 docs/overview/make-pictures/window.py [--light] [--keep]

--light draws the same window in Herdr's light theme, into docs/overview/window-light.png (the README's light twin of
preview.png, which is dark).
"""
import json
import os
import shlex
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
NAME = "skepr-preview"
SPACES = ("shop-site", "shop-api", "vm-demo")

DOCKERFILE = """
FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  ca-certificates curl tar xz-utils unzip git python3 xvfb xauth xdotool imagemagick dbus-x11 procps \
  mesa-vulkan-drivers libvulkan1 libgl1-mesa-dri libegl1 libx11-6 libxcb1 libxkbcommon0 libxkbcommon-x11-0 \
  libwayland-client0 libfontconfig1 libfreetype6 libasound2t64 fonts-noto-core fonts-noto-color-emoji \
  fonts-dejavu-core
RUN useradd -m -s /bin/bash demo
USER demo
WORKDIR /home/demo
ENV PATH=/home/demo/.local/bin:/usr/local/bin:/usr/bin:/bin DISPLAY=:9
RUN curl -fsSL https://releases.herdr.dev/app/install.sh | sh
"""


def docker(*args, **kw):
    return subprocess.run(["docker"] + list(args), check=True, **kw)


def sh(script, detach=False):
    """Run a shell script in the container and return its output."""
    flags = ["-d"] if detach else []
    out = docker("exec", *flags, NAME, "bash", "-c", "set -e; " + script, stdout=subprocess.PIPE, text=True)
    return out.stdout


def ok(*command):
    return subprocess.run(["docker"] + list(command), capture_output=True).returncode == 0


def spaces_now():
    return json.loads(sh("herdr-app ls"))["spaces"]


def space(name):
    return [s for s in spaces_now() if s["name"] == name][0]


def do(action):
    sh("herdr-app do " + action)


def click(x, y, wait=2):
    sh("xdotool mousemove %d %d click 1" % (x, y))
    time.sleep(wait)


def until(what, test, seconds=90):
    end = time.time() + seconds
    while not test():
        if time.time() > end:
            sys.exit("window.py: no %s after %d s (run with --keep to look in the container)" % (what, seconds))
        time.sleep(2)


def install():
    docker("build", "-t", NAME, "-", input=DOCKERFILE, text=True)
    docker("run", "-d", "--name", NAME, NAME, "sleep", "3600", stdout=subprocess.DEVNULL)
    source = subprocess.run(["git", "-C", ROOT, "archive", "--format=tar", "HEAD"], check=True,
                            stdout=subprocess.PIPE).stdout
    docker("exec", "-i", NAME, "bash", "-c", "mkdir skepr && tar -x -C skepr", input=source)
    with open(os.path.join(HERE, "window_agent.py"), "rb") as f:
        docker("exec", "-i", NAME, "bash", "-c", "mkdir fake && cat > fake/agent.py", input=f.read())
    # The stand-in runs under a python named claude, so that the app sees the process an agent would be.
    sh('cp "$(readlink -f /usr/bin/python3)" fake/claude && '
       'printf "#!/bin/sh\\nexec /home/demo/fake/claude /home/demo/fake/agent.py \\"\\$@\\"\\n" > .local/bin/claude && '
       "chmod +x .local/bin/claude && git config --global user.name Demo && "
       "git config --global user.email demo@example.com && git config --global init.defaultBranch main")
    for name in SPACES:
        sh("mkdir -p work/%s && cd work/%s && git init -q && echo '# %s' > README.md && git add README.md && "
           "git commit -qm start" % (name, name, name))


def window(theme_x):
    sh("Xvfb :9 -screen 0 1600x1000x24 >/tmp/xvfb.log 2>&1", detach=True)
    time.sleep(2)
    sh("dbus-launch --exit-with-session herdr-app >/tmp/app.log 2>&1", detach=True)
    until("window", lambda: ok("exec", NAME, "herdr-app", "ls"))
    # Herdr writes its home on the first start; Skepr installs into it.
    sh("cd skepr && ./install.sh --yes --no-build")
    time.sleep(5)
    do("layout.switch --name skepr")
    time.sleep(3)
    sh('w=$(xdotool search --onlyvisible --name . | tail -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1600 1000')
    time.sleep(5)
    click(theme_x, 634)  # the welcome dialog's Appearance: Light or Dark
    click(1104, 227)  # and close it


def spaces():
    before = [s["id"] for s in spaces_now()]
    for name in SPACES:
        do("space.new --name %s --folder /home/demo/work/%s" % (name, name))
        time.sleep(3)
    for old in before:
        do("space.close --id %s --confirmed true" % shlex.quote(str(old)))
    for name in SPACES:
        for tab in space(name)["tabs"]:
            if tab["name"] != "Assistant":
                do("tab.close --id %s --confirmed true" % shlex.quote(str(tab["id"])))
    do("space.select --id %s" % shlex.quote(str(space("shop-site")["id"])))
    time.sleep(4)


def assistant():
    """The address of shop-site's Assistant, once it has had its first message."""
    for terminal in json.loads(sh("hc ls"))["terminals"]:
        if terminal.get("template", "").startswith("herdr-assistant") and terminal["cwd"].endswith("shop-site"):
            return terminal["address"] if terminal.get("turn") else None
    return None


def add_task(folder, space_id, title, prompt):
    sh("herdr-task add %s --folder %s --space %s --prompt %s --set review=off --set proof=off"
       % (shlex.quote(title), folder, space_id, shlex.quote(prompt)))


def agent_tab(name, space_id, folder, flag):
    """A new tab with the stand-in in it, not brought to the front; its terminal's address."""
    argv = shlex.quote(json.dumps(["claude", flag]))
    out = sh("herdr-app do tab.new --name %s --space %s --folder /home/demo/work/%s --argv %s --focus false"
             % (name, space_id, folder, argv))
    time.sleep(3)
    return json.loads(out)["terminal"]


def story():
    click(700, 927)  # the Assistant's message box, left of the Tasks panel (open in a new window)
    sh("xdotool type --delay 10 'The product search feels slow. Show results while I type, "
       "add a sign-in page and a cart.'")
    time.sleep(1)
    sh("xdotool key Return")
    until("answer from the Assistant", assistant)
    parent = assistant()
    site = shlex.quote(str(space("shop-site")["id"]))
    api = shlex.quote(str(space("shop-api")["id"]))
    sh("cd work/shop-site && herdr-task config --prefix SHOP")
    add_task("work/shop-site", site, "Faster product search", "Show product search results while typing.")
    add_task("work/shop-site", site, "Sign-in page", "Add a sign-in page.")
    add_task("work/shop-site", site, "Cart page", "Build the cart page.")
    for number in (1, 2, 3):
        sh("herdr-task start SHOP-%d --folder work/shop-site --space %s --parent %s --now" % (number, site, parent))
        time.sleep(3)
    sh("cd work/shop-api && herdr-task config --prefix API")
    add_task("work/shop-api", api, "Order export", "Export orders, then fix the failing tests.")
    sh("herdr-task start API-1 --folder work/shop-api --space %s --now" % api)

    def reported():
        shop = sh("herdr-task list --folder work/shop-site")
        return all(word in shop for word in ("Ready", "Needs you", "Writing the cart tests")) \
            and "Fixing two failing tests" in sh("herdr-task list --folder work/shop-api")

    until("reports from the four tasks", reported)
    sh("hp project new 'Project A' --space shop-site --space shop-api --yes")
    # The lead, a session of its own, and a session with a role the person gave it.
    agent_tab("Lead", api, "shop-api", "--lead")
    designer = agent_tab("Mockups", site, "shop-site", "--designer")
    sh("hc label %s herdr.own-role=Designer" % shlex.quote(designer))
    sh("hp project lead project-a --tab 'shop-api#Lead' --yes")
    time.sleep(15)
    click(1350, 395, wait=6)  # the panel's Project A row, for its working tasks
    click(424, 24, wait=5)  # the lead's small tab, at the far left: its chat, without leaving shop-site
    sh("xdotool mousemove 700 600")
    time.sleep(3)


def main():
    if set(sys.argv[1:]) - {"--keep", "--light"}:
        sys.exit(__doc__)
    light = "--light" in sys.argv[1:]
    picture = os.path.join("docs", "overview", "window-light.png") if light else "preview.png"
    if ok("container", "inspect", NAME):
        sys.exit("window.py: a container named %s is there already; remove it first" % NAME)
    try:
        install()
        window(685 if light else 737)
        spaces()
        story()
        sh("herdr-app shot /tmp/shot.png && convert /tmp/shot.png -strip -define png:compression-level=9 /tmp/preview.png")
        docker("cp", NAME + ":/tmp/preview.png", os.path.join(ROOT, picture))
        print("wrote " + picture)
    finally:
        if "--keep" not in sys.argv[1:]:
            ok("rm", "-f", NAME)
            ok("rmi", NAME)


if __name__ == "__main__":
    main()
