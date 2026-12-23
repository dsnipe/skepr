"""Stand-in for herdr_task.news: send_or_hold(), what the nudge hands its message to (HP-18).

What it answers is set by the environment: HP_FAKE_NUDGE = sent | held | refused | raise (default sent); every call is appended as a JSON line
to the file named in HP_FAKE_NUDGE_LOG."""
import json
import os


def send_or_hold(address, text, how="send"):
    with open(os.environ["HP_FAKE_NUDGE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"address": address, "text": text, "how": how}) + "\n")
    mode = os.environ.get("HP_FAKE_NUDGE", "sent")
    if mode == "raise":
        raise RuntimeError("boom")
    return None if mode == "refused" else mode
