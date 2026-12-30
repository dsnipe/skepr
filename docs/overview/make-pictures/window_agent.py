# A stand-in for Claude Code in the container of window.py: made-up chats, the real herdr-task commands.
# No model and no login. window.py installs it as `claude`.
import datetime
import json
import os
import re
import select
import subprocess
import sys
import time
import tty
import uuid

args = sys.argv[1:]
if "--version" in args or "-v" in args:
    print("2.1.300 (Claude Code)")
    sys.exit(0)
if "-p" in args or "--print" in args or (args and args[0] in ("mcp", "config", "plugin")):
    sys.exit(0)

home, cwd, pid, session = os.path.expanduser("~"), os.getcwd(), os.getpid(), str(uuid.uuid4())
# Where the chat looks for a session's log: sessions/<pid>.json, then projects/<folder>/<session>.jsonl.
folder = os.path.join(home, ".claude", "projects", re.sub(r"[^A-Za-z0-9]", "-", cwd))
os.makedirs(os.path.join(home, ".claude", "sessions"), exist_ok=True)
os.makedirs(folder, exist_ok=True)
with open(os.path.join(home, ".claude", "sessions", "%d.json" % pid), "w") as f:
    json.dump({"pid": pid, "sessionId": session, "cwd": cwd}, f, separators=(",", ":"))
ESC, NL = chr(27), chr(10)


def say(who, text):
    message = {"role": who, "content": text if who == "user" else [{"type": "text", "text": text}]}
    if who == "assistant":
        message.update(model="claude-opus-5-6", stop_reason="end_turn", id="m" + uuid.uuid4().hex[:8])
    # The order of the keys matters: the chat finds a turn by the text around "type".
    if who == "user":
        line = {"isSidechain": False, "type": who, "message": message}
    else:
        line = {"isSidechain": False, "message": message, "type": who}
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds")
    line.update(uuid=str(uuid.uuid4()), timestamp=now.replace("+00:00", "Z"), sessionId=session, cwd=cwd)
    with open(os.path.join(folder, session + ".jsonl"), "a") as f:
        f.write(json.dumps(line, separators=(",", ":")) + NL)


def screen(working):
    """An agent's prompt, and the state report herdr-core reads (OSC 7501)."""
    state = "working" if working else "idle"
    print(ESC + "[2J" + ESC + "[H" + ESC + "]7501;state=" + state + ":app=claude-code" + ESC + chr(92), end="")
    print("* Working... (esc to interrupt)" if working else "")
    bar = chr(0x2500) * 60
    print(NL.join([bar, chr(0x276f) + " ", bar]), flush=True)


def typed():
    """What is pasted into the terminal, until it has been quiet for three seconds."""
    tty.setcbreak(0)
    got = b""
    while select.select([0], [], [], 3 if got else None)[0]:
        got += os.read(0, 65536)
    text = got.decode(errors="replace").replace(ESC + "[200~", "").replace(ESC + "[201~", "")
    return text.replace(chr(13), NL).strip()


working = False
brief = re.search(r"(/[^\s`]*herdr-task) ready ([^\s`]+) --folder ([^\s`]+)", NL.join(args))
if brief:  # a task's agent: its own worktree's name says which task
    task, number, space = brief.groups()
    name = os.path.basename(cwd)

    def herdr_task(command, *rest):
        subprocess.run([task, command, number, "--folder", space] + list(rest), check=True)

    say("user", "Do the task.")
    if "product-search" in name:
        say("assistant", "Search results now show while you type.")
        with open("search.js", "w") as f:
            f.write("export const live = true" + NL)
        subprocess.run(["git", "add", "search.js"], check=True)
        subprocess.run(["git", "commit", "-qm", "Search while you type"], check=True)
        herdr_task("ready", "--summary", "Search results now appear while you type.")
    elif "sign-in" in name:
        say("assistant", "Which sign-in options should the page offer?")
        herdr_task("ask", "Which sign-in options should the page offer?", "--suggest", "Email and a one-time code")
    else:
        working = True
        if "cart" in name:
            done, left, words = "60", "14m", "Writing the cart tests"
        else:
            done, left, words = "35", "25m", "Fixing two failing tests"
        say("assistant", words + ".")
        herdr_task("status", words, "--done", done, "--left", left)
elif "--lead" in args:  # the lead of Project A, a session of its own
    say("user", "Ship the new shop front this week. Split the work between shop-site and shop-api.")
    say("assistant", NL.join(["I split it between the two repos:", "",
                              "- **shop-site**: faster search, the sign-in page and the cart",
                              "- **shop-api**: the order export the cart needs", "",
                              "Each Assistant runs its own tasks. I'll tell you when something waits on you."]))
    say("user", "Where do we stand?")
    say("assistant", "Search is ready for you to accept. Sign-in asks which options to offer. "
        "The cart and the order export are still being built.")
elif "--designer" in args:
    say("assistant", "The sign-in page mock is drawn.")
elif os.path.basename(cwd) == "shop-site":  # the space's Assistant: its first message is typed to it
    screen(False)
    message = typed()
    screen(True)
    say("user", message)
    say("assistant", NL.join(["I made three tasks:", "", "- **SHOP-1** Faster product search", "- **SHOP-2** Sign-in page",
                              "- **SHOP-3** Cart page", "",
                              "They run now, each in its own worktree. You accept each one when it is ready."]))
    time.sleep(1)
    say("assistant", "**SHOP-1** is ready for you: search results now appear while you type.")
    say("assistant", "**SHOP-2** asks which sign-in options the page should offer. Answer on its card in Tasks.")
    say("user", "How far is the cart page?")
    say("assistant", "**SHOP-3** is writing the cart tests: about 60% done, 14 minutes left.")
else:
    say("assistant", "Nothing waits on you here.")

while True:
    screen(working)
    if not sys.stdin.readline():
        time.sleep(3600)
