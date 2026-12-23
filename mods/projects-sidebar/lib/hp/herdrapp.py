"""Herdr's app folder and the active layout's name, as far as `hp` needs them (read-only; DOC-SIDEBAR, DOC-SIDEBAR-SETTINGS).

The layout that draws projects-sidebar is shipped by Shepherdr (layouts/shepherdr-projects.json); `hp` writes no layout.
"""
import json
import subprocess

from hp import shepherdr


def app_home(environ, root):
    """The Herdr app folder: HERDR_APP_HOME when set, else under the root."""
    return environ.get("HERDR_APP_HOME") or shepherdr.app(root)


def active_layout(environ):
    """The name of the active layout from `herdr-app status`, or None when it did not answer."""
    try:
        done = subprocess.run([environ.get("HP_HERDR_APP", "herdr-app"), "status"], capture_output=True, text=True, timeout=5)
        layout = json.loads(done.stdout).get("layout")
        return layout if isinstance(layout, str) else None
    except (OSError, ValueError, AttributeError, subprocess.SubprocessError):
        return None
