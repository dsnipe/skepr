"""Rendering of role blocks (docs/projects/09b 8.1, docs/projects/09a 5.1.4): frontmatter, substitution, the <hp-role> wrapper."""
import hashlib
import re

REPLACE_LINE = "This block replaces any earlier hp-role block in this conversation."
BLOCK_VERSION = "1"
_PLACEHOLDER = re.compile(r"\{\{\s*([A-Za-z_][\w]*)\s*\}\}")


class RenderError(Exception):
    """A template cannot be rendered (unknown or unexpanded placeholder): the block is not emitted (PR-4)."""


def escape(text):
    """Values come from the user's files and from Herdr: they must not be able to close or open a tag (PR-8)."""
    return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class Literal(str):
    """A value whose `&` is kept as it is (a path may hold one); `<` and `>` are still escaped, so it cannot open or close a tag."""


def split_frontmatter(text):
    """(meta, body). Frontmatter is the usual `---` block of `key: value` lines at the very top."""
    if not text.startswith("---\n"):
        return {}, text
    end = text.find("\n---\n", 3)
    if end < 0:
        return {}, text
    meta = {}
    for line in text[4:end].splitlines():
        key, sep, value = line.partition(":")
        if sep:
            meta[key.strip()] = value.strip()
    return meta, text[end + 5:]


def fill(template, values):
    """Replace every {{name}} in one pass and escape the values. A value is never expanded again, so it may
    contain braces. An unknown name, or a stray `{{` left in the *template*, is an error (PR-4)."""
    if "{{" in _PLACEHOLDER.sub("", template):
        raise RenderError("unexpanded placeholder left in the template")

    def one(match):
        name = match.group(1)
        if name not in values:
            raise RenderError("unknown placeholder {{%s}}" % name)
        value = values[name]
        if isinstance(value, Literal):
            return str(value).replace("<", "&lt;").replace(">", "&gt;")
        return escape(value)
    return _PLACEHOLDER.sub(one, template)


def make_block(project, role, body):
    text = "%s\n\n%s" % (REPLACE_LINE, body)
    sha = hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]
    return '<hp-role v="%s" project="%s" role="%s" sha="%s">\n%s\n</hp-role>' % (
        BLOCK_VERSION, escape(project), escape(role), sha, text)
