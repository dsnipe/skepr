"""Stand-in for herdr_task.commands: list_groups(), what `herdr-task list --all` / `list --folder F` printed (scenario data "task_list_all")."""
import os

from ._scenario import call


def list_groups(folders=None, archived=False):
    if folders is None:
        return call("herdr-task list --all", lambda data: data.get("task_list_all", []))
    groups = []
    for folder in folders:
        def answer(data, folder=folder):
            for entry in data.get("task_list_all", []):
                if isinstance(entry, dict) and entry.get("folder") == folder:
                    return {**entry, "archived": entry.get("archived", [])}
            return {"folder": folder, "name": os.path.basename(folder), "kind": "repo", "tasks": [], "archived": []}
        groups.append(call("herdr-task list --folder %s" % folder, answer))
    return groups
