"""Find the messages a Bash command sends (docs/projects/09a 5.2.1, HK-PT-2..4, HK-PT-8).

Only `herdr-task tell-assistant <target> <text>` and `hc send <terminal> <text>` are recognised, by the
basename of the binary. The command is split into simple commands (`;`, `&&`, `||`, `|`, `&`, newline,
parentheses, backticks) and each is read on its own. Parsing is NOT recursive: `sh -c '...'`, `eval`,
variables and `hc exec` are known bypasses (HK-PT-8). A command bash would refuse to run (an unterminated
quote) is not a send.
"""
import re
from collections import namedtuple

# `target` is None when the command is a send but its target cannot be read (no positional, `hc send --on`).
Send = namedtuple("Send", "kind target text")

TELL, HC = "tell-assistant", "hc-send"

_ASSIGNMENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
_KEYWORDS = {"if", "then", "else", "elif", "do", "while", "until", "!", "{", "}"}
# wrapper -> its options that take a separate value
_WRAPPERS = {"env": {"-u", "-C", "-S"}, "command": set(), "exec": {"-a"}, "nohup": set(),
             "time": {"-f", "-o", "--format", "--output"}}
_HC_SEND_VALUE_OPTIONS = {"--if", "--timeout"}
_SEPARATORS = ";|()`\n"
_ANSI_ESCAPES = {"n": "\n", "t": "\t", "\\": "\\", "'": "'", '"': '"'}


class _Unterminated(Exception):
    pass


def _redirect_length(text, i):
    """Length of the redirection operator at text[i] (`>`, `>>`, `2>&1`, `&>`, `<<<`...), 0 if none."""
    j = i
    if text[j] == "&" and text[j + 1:j + 2] == ">":
        j += 1
    if text[j] not in "<>":
        return 0
    while j < len(text) and text[j] in "<>|":
        j += 1
    return j - i


def _heredoc_delimiter(text, i):
    """(delimiter, index after it) of the word that follows `<<` at text[i:]; quotes and backslashes are dropped."""
    while text[i:i + 1] in (" ", "\t"):
        i += 1
    delimiter = []
    quote = None
    while i < len(text):
        c = text[i]
        if quote:
            if c == quote:
                quote = None
            else:
                delimiter.append(c)
        elif c in "'\"":
            quote = c
        elif c == "\\":
            pass
        elif c in " \t\n;|&()<>":
            break
        else:
            delimiter.append(c)
        i += 1
    return "".join(delimiter), i


def _skip_heredocs(text, i, pending):
    """The index after the bodies of the here-documents `pending` ((delimiter, strip tabs)); `i` is just after the newline."""
    for delimiter, strip_tabs in pending:
        while i < len(text):
            end = text.find("\n", i)
            line = text[i:] if end < 0 else text[i:end]
            i = len(text) if end < 0 else end + 1
            if (line.lstrip("\t") if strip_tabs else line) == delimiter:
                break
    return i


def _split(text):
    """The simple commands of `text` as lists of unquoted words. Redirections and comments are dropped,
    and so are the bodies of here-documents (they are text, not commands)."""
    commands, words, word = [], [], []
    heredocs = []
    in_word = skip_next = False
    i, n = 0, len(text)

    def end_word():
        nonlocal in_word, skip_next
        if in_word:
            if skip_next:
                skip_next = False
            else:
                words.append("".join(word))
        word.clear()
        in_word = False

    def end_command():
        end_word()
        if words:
            commands.append(words[:])
        words.clear()

    while i < n:
        c = text[i]
        if c in " \t":
            end_word()
        elif c == "\n" and heredocs:
            end_command()
            i = _skip_heredocs(text, i + 1, heredocs)
            heredocs.clear()
            continue
        elif c in _SEPARATORS or (c == "&" and not _redirect_length(text, i)):
            end_command()                       # `&&`, `||`, `|&` simply end a command twice
            i += 1
            continue
        elif c in "<>&" and _redirect_length(text, i):
            if in_word and "".join(word).isdigit():     # `2>file`: the number is the descriptor
                word.clear()
                in_word = False
            else:
                end_word()
            length = _redirect_length(text, i)
            if text[i:i + length] == "<<":                      # a here-document: its body starts after this line
                strip_tabs = text[i + length:i + length + 1] == "-"
                delimiter, i = _heredoc_delimiter(text, i + length + strip_tabs)
                heredocs.append((delimiter, strip_tabs))
                continue
            i += length
            tail = re.match(r"&\d+|&-", text[i:])        # `2>&1`: no file follows
            if tail:
                i += len(tail.group(0))
            else:
                skip_next = True
            continue
        elif c == "#" and not in_word:
            while i < n and text[i] != "\n":
                i += 1
            continue
        elif c == "\\":
            if text[i + 1:i + 2] == "\n":
                i += 2
                continue
            in_word = True
            word.append(text[i + 1:i + 2])
            i += 2
            continue
        elif c == "$" and text[i + 1:i + 2] == "'":                 # $'...' keeps backslash escapes
            in_word = True
            i += 2
            while text[i:i + 1] != "'":
                if i >= n:
                    raise _Unterminated()
                if text[i] == "\\" and i + 1 < n:
                    escaped = text[i + 1]
                    word.append(_ANSI_ESCAPES.get(escaped, "\\" + escaped))
                    i += 2
                else:
                    word.append(text[i])
                    i += 1
            i += 1
            continue
        elif c == "'":
            end = text.find("'", i + 1)
            if end < 0:
                raise _Unterminated()
            in_word = True
            word.append(text[i + 1:end])
            i = end + 1
            continue
        elif c == '"':
            in_word = True
            i += 1
            while True:
                if i >= n:
                    raise _Unterminated()
                if text[i] == '"':
                    break
                if text[i] == "\\" and text[i + 1:i + 2] in ('"', "\\", "$", "`"):
                    i += 1
                word.append(text[i])
                i += 1
        else:
            in_word = True
            word.append(c)
        i += 1
    end_command()
    return commands


def _basename(word):
    return word.rstrip("/").rpartition("/")[2]


def _strip_prefixes(words):
    """Drop `VAR=x`, shell keywords and wrappers (`env`, `command`, `exec`, `nohup`, `time`) before the command."""
    i = 0
    while i < len(words):
        word = words[i]
        name = _basename(word)
        if _ASSIGNMENT.match(word) or word in _KEYWORDS:
            i += 1
        elif name in _WRAPPERS:
            i += 1
            while i < len(words) and words[i].startswith("-") and words[i] != "--":
                i += 2 if words[i] in _WRAPPERS[name] else 1
        else:
            break
    return words[i:]


def _positionals(words, value_options=()):
    """(positionals, saw_on): options are skipped, `--` ends them. `--on` is not an `hc send` option."""
    found, i, saw_on = [], 0, False
    while i < len(words):
        word = words[i]
        if word == "--":
            found += words[i + 1:]
            break
        if word.startswith("-") and len(word) > 1:
            saw_on = saw_on or word == "--on" or word.startswith("--on=")
            i += 2 if word in value_options else 1
        else:
            found.append(word)
            i += 1
    return found, saw_on


def _send(kind, words, value_options=()):
    found, saw_on = _positionals(words, value_options)
    if saw_on or not found:
        return Send(kind, None, "")
    return Send(kind, found[0], " ".join(found[1:]))


def find_sends(command):
    """Every `tell-assistant` / `hc send` in `command`, in order."""
    if not isinstance(command, str):
        return []
    try:
        commands = _split(command)
    except _Unterminated:
        return []
    found = []
    for words in commands:
        words = _strip_prefixes(words)
        if len(words) < 2:
            continue
        tool = _basename(words[0])
        rest = words[1:]
        while tool == "herdr-task" and rest and rest[0].startswith("-"):    # herdr-task --on <machine> <command>
            rest = rest[2:] if rest[0] == "--on" else rest[1:]
        if not rest:
            continue
        if tool == "herdr-task" and rest[0] == TELL:
            found.append(_send(TELL, rest[1:]))
        elif tool == "hc" and rest[0] == "send":
            found.append(_send(HC, rest[1:], _HC_SEND_VALUE_OPTIONS))
    return found
