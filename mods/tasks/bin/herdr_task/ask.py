"""herdr-task ask (SF-61): a worker's one way to put a question to the person or its Assistant, and what the Waits
on you card says.

The question is kept on the worker's own task (task["ask"]: text, suggest, to, want, at), never typed into a chat:
every surface reads it there. It waits until someone writes to the worker (a reply, the chat, the Assistant's hc
send: seen in the worker's session log), or herdr-task reply/answer/review-more/reviewed/ready clears it. To the
Assistant it isn't the person's for ASK_WAIT_MS (except --want review-more: only the person can say yes). Where the store is read-only (a sandbox), ask and status leave a
file in the folder's .herdr/ and the scheduler takes it onto the task (take_left)."""

import json
import os
import re
import shlex
import stat
from datetime import datetime

from .agents import agent_log, another_session, herdr_says, fit, from_person, last_message, log_back, log_tail, parent_of, said
from .base import Fail, git, hc_json, now
from .provider import nudged_by_herdr

ASK_WAIT_MS = 10 * 60000       # a question to the Assistant it hasn't answered: the person's too
TEXT_MAX = 1500                # a question's and a message's words, as show keeps them
SUGGEST_MAX = 300
LEFT = ".herdr"                # under the task's folder: what a sandboxed agent left for the scheduler
LEFT_MAX = 32768
CONTROL = re.compile("[%s]" % "".join(chr(c) for c in (*range(0, 9), *range(11, 32), 127)))
# "Suggested answer: …" or "Recommend: …", the label alone or the whole line in bold or italics.
SUGGESTED = re.compile(r"^[\s>]*(?:[-*+]\s+)*([*_]*)\s*(?:suggested answer|recommend)\s*([*_]*)\s*:(?:([*_]+)(?=\s))?\s*(.+?)\s*$", re.I)
WRAPPERS = (("**", "**"), ("__", "__"), ("*", "*"), ("_", "_"), ("`", "`"), ('"', '"'), ("“", "”"))
NARRATION = re.compile(r"bmFycmF0aW9u|5hcnJhdGlvb|uYXJyYXRpb2")  # as core/chat-log.js
# What the CLI or Herdr writes into a session as the user's: it answers nothing. An Assistant's words
# (hc send's <hc from=…>, <herdr-assistant>) are someone writing.
NOISE = re.compile(r"<(herdr-(?!(?:assistant|answer)\b)[a-z-]+|task-notification|system-reminder|local-command-[a-z]+|command-[a-z]+)\b[^>]*>"
                   r"[\s\S]*?</\1\s*>|<herdr-(?!(?:assistant|answer)\b)[a-z-]+\b[^>]*/>|<hc from=\"person\" reaction(?:-removed)?=[^\n]*/>"
                   r"|</?pasted_content\b[^>]*>|\[Request interrupted[^\]\n]*\]")


def suggestion(text):
    """What a message suggests to answer: its last line "Suggested answer: …" (or "Recommend: …"), else None."""
    lines = [x for x in str(text or "").split("\n") if x.strip()]
    m = SUGGESTED.match(lines[-1]) if lines else None
    if not m:
        return None
    opened, closed, words = m.group(1), m.group(2) or m.group(3), m.group(4).strip()
    if opened and not closed and words.endswith(opened[::-1]):
        words = words[:-len(opened)].strip()  # the whole line was wrapped
    # only what encloses all of it: a command in backticks at its end stays whole
    while True:
        for a, b in WRAPPERS:
            inner = words[len(a):-len(b)]
            if len(words) > len(a) + len(b) and words.startswith(a) and words.endswith(b) and a not in inner and b not in inner:
                words = inner.strip()
                break
        else:
            return words[:SUGGEST_MAX] or None


def wrote(d):
    """A session log line that is someone writing to the agent (the person, its Assistant): its words, else None."""
    words = from_person(d)
    if words is None or d.get("isMeta") or d.get("isCompactSummary") or d.get("isVisibleInTranscriptOnly"):
        return None
    if nudged_by_herdr(words):  # Herdr's own retry after a turn was cut off
        return None
    return words if NOISE.sub("", str(words)).strip() else None


def young(task, at=None):
    """Its question went to the Assistant under ASK_WAIT_MS ago: not the person's yet. Never a request for one more
    review round (want review-more, SF-75): only the person can say yes to it, whoever it was put to."""
    a = task.get("ask") or {}
    return a.get("to") == "assistant" and a.get("want") != "review-more" and (at or now()) - (a.get("at") or 0) < ASK_WAIT_MS


def need_of(task):
    """A wait's "needs" kind for its question: review (one more review round) or question."""
    return "review" if (task.get("ask") or {}).get("want") == "review-more" or task.get("review_out") else "question"


def clear(task, answered=True):
    """Its question waits no more. answered: the panels' "Last answer N ago" (SF-39)."""
    a = task.pop("ask", None)
    if a and answered and a.get("to") == "person":
        task["answered_at"] = now()
    return bool(a)


def _at(d):
    try:
        return int(datetime.fromisoformat(str(d.get("timestamp") or "").replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return 0


def answered(task):
    """Someone wrote to its agent after it asked: the person (a reply, its chat), its Assistant (hc send)."""
    a = task.get("ask")
    if not a:
        return False
    # A merging task's worker takes no other session's word on a question for the person (SF-90): only theirs, typed or
    # relayed. Its Assistant answers one put to it with hc send.
    relayed = [x["id"] for x in task.get("relayed") or [] if x["at"] >= (a.get("at") or 0)]  # an older one is a replay
    return any(words is not None and _at(d) > (a.get("at") or 0)
               and not (task.get("merge_requested")
                        and (herdr_says(words) or a.get("to") == "person" and another_session(words, relayed)))
               for d in log_back(agent_log(task), a.get("at") or 0) for words in (wrote(d),))


# ---- a message it sent its Assistant ----------------------------------------------------------


def commands_of(d):
    """The shell commands a session log line runs: Claude Code's Bash calls, Codex's exec calls (code mode too)."""
    if d.get("type") == "assistant" and not d.get("isSidechain"):
        for b in (d.get("message") or {}).get("content") or []:
            if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "Bash":
                yield str((b.get("input") or {}).get("command") or "")
    p = d.get("payload") if d.get("type") == "response_item" else None
    if not isinstance(p, dict) or p.get("type") not in ("function_call", "custom_tool_call", "local_shell_call"):
        return
    args = p.get("arguments")
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except ValueError:
            args = None
    cmd = (args or p.get("action") or {}).get("cmd") or (args or p.get("action") or {}).get("command")
    if isinstance(cmd, list):
        yield cmd[2] if len(cmd) == 3 and cmd[1] in ("-c", "-lc") else shlex.join(map(str, cmd))
    elif cmd:
        yield str(cmd)
    for m in re.finditer(r'exec_command\(\{\s*cmd:\s*("(?:[^"\\]|\\.)*")', str(p.get("input") or "")):
        try:
            yield json.loads(m.group(1))
        except ValueError:
            pass


def sends_of(command):
    """[(how, to, text)]: the messages a command sends, `hc send` ("hc"), `herdr-task tell-assistant` ("assistant") or
    `herdr-task tell` ("tell"; with --answer <id>, "answer" and to is that id), as core/chat-log.js sendsOf() reads them. A text it can't know (a $VAR, a $(…)) is left out."""
    if not re.search(r"\b(send|tell|tell-assistant)\b", command or ""):
        return []
    try:
        lex = shlex.shlex(command, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        words = list(lex)
    except ValueError:
        return []
    out = []
    for i, w in enumerate(words):
        if w == "send" and i and os.path.basename(words[i - 1]) == "hc":
            how = "hc"
        elif w == "tell-assistant" and any(os.path.basename(x) == "herdr-task" for x in words[max(0, i - 4):i]):
            how = "assistant"
        elif w == "tell" and i and os.path.basename(words[i - 1]) == "herdr-task":
            how = "tell"
        else:
            continue
        args, j = [], i + 1
        while j < len(words) and len(args) < 2 and words[j] not in (";", "&&", "||", "|", "&"):
            if words[j].startswith("--"):
                if how == "tell" and words[j] in ("--answer", "--pass"):
                    how, args = "answer", words[j + 1:j + 2]
                j += 2 if words[j] in ("--if", "--timeout", "--on", "--via", "--persons-words", "--answer", "--pass") else 1
                continue
            args.append(words[j])
            j += 1
        if len(args) == 2 and args[1].strip() and not args[1].startswith("$"):
            out.append((how, args[0], args[1].strip()))
    return out


def to_parent(task, address, how, to):
    """Whether a message's target is the worker's Assistant: its hc parent (by address or name), or, told
    with tell-assistant, its task's space; told with tell, "the Assistant" (of its space), or an answer to
    what the Assistant sent. Never one of its own helpers."""
    k = hc_json("get", address) if address else None
    p = parent_of(k) if k else ""
    if to == "parent" or (p and to in (p, p.split("/")[-1])):
        return True
    if how == "tell":
        m = re.match(r"(?:(?:the|my|our|its)\s+)?assistant(?:\s+(?:of|in)\s+(.+))?$", to.strip(), re.I)
        return bool(m) and (not m.group(1) or m.group(1).strip().lower() in ("this space", "my space", "our space"))
    if how == "answer":
        from .tell import asker
        return bool(p) and asker(to) == p.split("/")[-1]
    if how == "assistant":
        return bool(task.get("space")) and to.split("/")[-1] == str(task["space"]).split("/")[-1]
    name = (hc_json("get", p) or {}).get("name") if p else None
    return bool(name) and to == name


def narration(d):
    """A message Claude Code logged only as a thinking block (core/chat-log.js narration()), else ""."""
    if d.get("type") != "assistant" or d.get("isSidechain"):
        return ""
    out = [b.get("thinking").strip() for b in (d.get("message") or {}).get("content") or []
           if isinstance(b, dict) and b.get("type") == "thinking" and str(b.get("thinking") or "").strip()
           and (d.get("thinkingDisplay") == "updates" or NARRATION.search(str(b.get("signature") or "")[:80]))]
    return "\n".join(out)


def waiting_words(task, address=None):
    """(what its agent waits with, source): the message it sent its Assistant after its last words ("to the
    Assistant"), else its last words; ("", None) when nothing since the person last wrote."""
    from .agents import spoken
    for d in reversed(log_tail(agent_log(task, address), 262144)):
        if wrote(d) is not None:
            break
        for command in commands_of(d):
            for how, to, text in reversed(sends_of(command)):
                if to_parent(task, address, how, to):
                    return text[:TEXT_MAX], "to the Assistant"
        text = spoken(said(d)) or spoken(narration(d))
        if text:
            return last_message(task, address) or text.strip()[-4000:], None
    return "", None


# SF-291: the line that asks the person into the task's browser (core/chat-log.js reads the same one in the chat)
BROWSER_ASK = re.compile(r'^\s*<hc\s+open="browser"\s*/>\s*$')


def split_browser_ask(text):
    """(text without the ask's lines, whether it had one). Code blocks as core/chat-log.js walks them: a line that
    starts with three backticks, indented or not, opens or closes one, and a tag inside is just words."""
    kept, asks, fenced = [], False, False
    for line in str(text or "").split("\n"):
        if line.strip().startswith("```"):
            fenced = not fenced
        if not fenced and BROWSER_ASK.match(line):
            asks = True
        else:
            kept.append(line)
    return "\n".join(kept).strip(), asks


def asks_browser(task, address=None):
    """Whether its last words (since the person wrote) ask them to open its browser; a code block's line is just words.
    It reads the log as waiting_words does, so a card never keeps the question and loses its button."""
    from .agents import spoken
    for d in reversed(log_tail(agent_log(task, address), 262144)):
        if wrote(d) is not None:
            break
        text = said(d) or narration(d)
        if not text:
            continue
        if split_browser_ask(text)[1]:
            return True
        if spoken(text):
            return False
    return False


def card(task, address, rounds=None, findings=None):
    """The reply, question and review cards' own words (show's waits[0]): {text?, source?, suggest?, want?,
    rounds?, findings?, browser?}. rounds: (used, of) for a review card."""
    a, out = task.get("ask"), {}
    if a:
        text, source = a.get("text") or "", "to the Assistant" if a.get("to") == "assistant" else None
        text, browser = split_browser_ask(text)
    else:
        text, source = waiting_words(task, address)
        browser = asks_browser(task, address)
    if browser:
        out["browser"] = True
    if text:
        out["text"] = text
        if source:
            out["source"] = source
    suggest = (a or {}).get("suggest") or suggestion(text)
    if suggest:
        out["suggest"] = suggest
    # want review-more: a yes typed to this card adds the round (SF-75). Only an ask that says so: a card with no ask holds
    # whatever the worker last said (maybe a question), so only its One more round button adds one
    if (a or {}).get("want"):
        out["want"] = a["want"]
    if rounds:
        out["rounds"] = {"used": rounds[0], "of": rounds[1]}
        if findings:
            out["findings"] = findings
    return out


# ---- left for the scheduler (a sandbox) -------------------------------------------------------


def left_path(task, folder, kind):
    """Where ask.json or status.json is left: the worktree's .herdr/, or (several tasks share it) the folder's,
    named by the task."""
    wt = task.get("worktree") if task.get("mode") == "worktree" else None
    return os.path.join(wt or folder, LEFT, f"{kind}.json" if wt else f"{kind}-{task['id']}.json")


def exclude(where):
    """Keeps .herdr/ out of git: a line in the repo's info/exclude (best effort)."""
    ok, common, _ = git(where, "rev-parse", "--git-common-dir")
    if not ok or not common:
        return
    path = os.path.join(where, common, "info", "exclude")
    try:
        try:
            with open(path) as f:
                have = f.read()
        except OSError:
            have = ""
        if f"{LEFT}/" not in have.split("\n"):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "a") as f:
                f.write(("" if not have or have.endswith("\n") else "\n") + f"{LEFT}/\n")
    except OSError:
        pass


def leave(task, folder, kind, value):
    """Writes value for the scheduler; Fail when the folder is read-only too. .herdr/ ignores itself: a task
    in the folder itself, or one started before worktrees excluded it, shows nothing to git."""
    path = left_path(task, folder, kind)
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        ignore = os.path.join(os.path.dirname(path), ".gitignore")
        if not os.path.lexists(ignore):
            with open(ignore, "x") as f:
                f.write("*\n")
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump({**value, "task": task["id"]}, f)
        os.replace(tmp, path)
    except OSError as e:
        raise Fail(f"Can't change the task list here, nor leave it in {os.path.dirname(path)} ({e.strerror}). Run this outside the sandbox.")


def _read_left(folder_fd, name):
    """A left file's dict, or None: a regular file only. An agent wrote it, and the scheduler reads it outside
    any sandbox."""
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder_fd)
    except OSError:
        return None
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return None
        d = json.loads(os.read(fd, LEFT_MAX).decode("utf-8", "replace"))
    except (OSError, ValueError, RecursionError):  # RecursionError: a file of nothing but brackets
        return None
    finally:
        os.close(fd)
    return d if isinstance(d, dict) else None


def _left(path, gone=lambda d: False):
    """A left file's dict (or None); the file goes when gone(its dict). Its folder is held open and never a link, so what
    is read and deleted is inside that folder, whatever the agent swaps meanwhile."""
    try:
        folder_fd = os.open(os.path.dirname(path), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return None
    name = os.path.basename(path)
    try:
        os.stat(name, dir_fd=folder_fd, follow_symlinks=False)
        d = _read_left(folder_fd, name)
        if gone(d):
            os.unlink(name, dir_fd=folder_fd)
        return d
    except OSError:
        return None
    finally:
        os.close(folder_fd)


def _words(value, limit):
    """An agent's string from a left file, as text that can be saved, printed and typed into a chat: no control
    characters but tab and newline (a NUL stops `hc send`, ESC drives a terminal). "" for anything else."""
    if not isinstance(value, str):
        return ""
    return CONTROL.sub("", value[:limit]).encode("utf-8", "replace").decode().strip()


def _left_at(d):
    return d["at"] if isinstance(d.get("at"), int) and 0 < d["at"] <= now() else now()


def drop_left(task, folder):
    """The files take_left() took from, gone; one its agent wrote since stays for the next round."""
    for kind, at in (task.get("left_at") or {}).items():
        _left(left_path(task, folder, kind), lambda d: bool(d) and d.get("at") == at)


def take_left(task, folder):
    """Moves what its sandboxed agent left (ask.json, status.json) onto the task. Returns True when the task changed: its
    files go with drop_left(), once the list is on disk (SF-138: a pass cut short between them lost the question). One
    with nothing to take goes at once."""
    changed = False
    for kind in ("ask", "status"):
        def nothing(d):
            return not d or d.get("task") != task["id"] or _left_at(d) < (task.get("started") or 0) or not _words(d.get("text"), TEXT_MAX)
        d = _left(left_path(task, folder, kind), nothing)
        if nothing(d):
            continue
        at, text = _left_at(d), _words(d.get("text"), TEXT_MAX)
        if d.get("at") and d["at"] == (task.get("left_at") or {}).get(kind):
            changed = True  # taken by a pass that was cut short before the file went
            continue
        task["left_at"] = {**(task.get("left_at") or {}), kind: d.get("at")}
        changed = True
        if kind == "ask":
            suggest = " ".join(_words(d.get("suggest"), SUGGEST_MAX).split())
            task["ask"] = {"text": text, "to": "assistant" if d.get("to") == "assistant" else "person", "at": at,
                           **({"suggest": suggest} if suggest else {}),
                           **({"want": "review-more"} if d.get("want") == "review-more" else {})}
        elif at >= ((task.get("progress") or {}).get("set") or 0):
            num = lambda k, top: {k: d[k]} if isinstance(d.get(k), int) and 0 <= d[k] <= top else {}
            task["progress"] = {"text": fit(text), "at": at, "set": at, **num("done", 100), **num("left", 10 ** 10)}
    return changed
