"""hp portfolio: the projects of this machine as one picture of what waits on the person (docs/projects/09-spec.md CLI-32).

Split from cmdread (a command module of its own: the picture is published, which `status` never is). Only `hp` run as this command imports it.
"""
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

from hp.adapter import ExternalError
from hp.fsutil import atomic_write
from hp.cmdbase import EXIT_OK, emit, load_file, make_resolver, space_namer, usable_model
from hp import portfolio, portfoliorecipe

PUBLISH_TIMEOUT_S = 120        # herdr-artifact draws and checks the recipe first, which can take a while under load (HP_PUBLISH_TIMEOUT replaces it)
# a task's agent gets its task in front of an artifact's title ("SF-40: Portfolio", herdr-artifact guide): the one an automation's tasks keep
# adding versions to is still the same artifact, not a new one per run
TITLE_RE = re.compile(r"(?:[A-Za-z][A-Za-z0-9]*-\d+: )?" + re.escape(portfoliorecipe.TITLE))


def _artifact(ctx, args):
    """herdr-artifact (HP_ARTIFACT replaces it, as HP_HC does hc) run with `args`; its JSON answer."""
    tool = ctx.environ.get("HP_ARTIFACT") or "herdr-artifact"
    try:
        timeout = float(ctx.environ.get("HP_PUBLISH_TIMEOUT") or PUBLISH_TIMEOUT_S)
        if not (math.isfinite(timeout) and timeout > 0):
            raise ValueError(timeout)
    except ValueError:
        raise ExternalError("bad value in HP_PUBLISH_TIMEOUT (seconds, above 0)")
    try:
        done = subprocess.run([tool] + args, capture_output=True, text=True, timeout=timeout, env=dict(ctx.environ))
    except subprocess.TimeoutExpired:
        raise ExternalError("herdr-artifact %s timed out after %s s" % (args[0], timeout))
    except OSError as e:
        raise ExternalError("cannot run herdr-artifact: %s" % e)
    if done.returncode != 0:
        raise ExternalError("herdr-artifact %s failed (exit %d): %s" % (args[0], done.returncode, (done.stderr or done.stdout).strip()[:300]))
    try:
        data = json.loads(done.stdout)
    except ValueError:
        raise ExternalError("herdr-artifact %s did not print JSON" % args[0])
    if not isinstance(data, dict):
        raise ExternalError("herdr-artifact %s printed an unexpected shape" % args[0])
    return data


def write_recipe(directory, recipe):
    os.makedirs(directory, exist_ok=True)
    with open(os.path.join(directory, "recipe.json"), "w", encoding="utf-8") as f:
        json.dump(recipe, f, ensure_ascii=False, indent=1)
        f.write("\n")


def _record_path(ctx):
    return os.path.join(ctx.data, "state", "portfolio.json")


def _recorded(ctx):
    """The id of the artifact an earlier `hp portfolio --publish` made here, or None."""
    try:
        with open(_record_path(ctx), encoding="utf-8") as f:
            value = json.load(f).get("id")
    except (OSError, ValueError, AttributeError):
        return None
    return value if isinstance(value, str) and value else None


def _record(ctx, artifact_id):
    try:
        atomic_write(_record_path(ctx), json.dumps({"id": artifact_id}))
    except OSError:
        pass                                          # the next run finds it by its title in the folder instead


def publish(ctx, recipe, folder=None, artifact_id=None):
    """One artifact titled "Portfolio". Which one: `artifact_id` (--id); else, with no --folder, the one an earlier run here made (its id is kept
    in DATA/state/portfolio.json, so it is one artifact wherever hp runs, and an unrelated artifact of the same title elsewhere is never taken);
    else the one titled Portfolio in the folder (--folder, default where hp runs); else a new one. Returns {id, version, created, warnings}.
    Writes only the artifact (through herdr-artifact) and that id, never projects.json or a task."""
    where = ["--folder", folder] if folder else []
    explicit = artifact_id is not None
    if artifact_id is None and not folder:
        recorded = _recorded(ctx)
        if recorded:
            listed = _artifact(ctx, ["list", "--json", "--all"])
            if any(isinstance(a, dict) and a.get("id") == recorded for a in listed.get("artifacts") or []):
                artifact_id = recorded
    if artifact_id is None:
        listed = _artifact(ctx, ["list", "--json"] + where)
        found = [a for a in listed.get("artifacts") or [] if isinstance(a, dict) and TITLE_RE.fullmatch(str(a.get("title")))]
        artifact_id = found[0].get("id") if found else None            # newest first
    existing = artifact_id is not None
    tmp = tempfile.mkdtemp(prefix="hp-portfolio-")
    try:
        write_recipe(tmp, recipe)
        note = "read %s" % ctx.now.strftime("%Y-%m-%d %H:%M UTC")
        args = ["publish", tmp, "--json", "--note", note] + (["--id", artifact_id] if existing else ["--title", portfoliorecipe.TITLE])
        if folder:
            args += ["--folder", folder]
        done = _artifact(ctx, args)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    art = done.get("artifact") if isinstance(done.get("artifact"), dict) else done
    warnings = [str(w) for w in done.get("warnings") or [] if w] if isinstance(done.get("warnings"), list) else []
    made = {"id": art.get("id") or artifact_id, "version": art.get("version"), "created": not existing, "warnings": warnings}
    if made["id"] and not folder and not explicit:
        _record(ctx, made["id"])
    return made


def cmd_portfolio(ctx):
    """hp portfolio [--json] [--publish [--folder F] [--id ID]] [--out DIR]: read-only picture of every project; --publish also
    publishes it as the artifact "Portfolio" (a new version each run), --out writes the recipe folder and publishes nothing."""
    from hp.cmdread import closed_map
    args = ctx.args
    loaded = load_file(ctx)
    if loaded.exit_code():
        print(loaded.error_message(), file=sys.stderr)
        return loaded.exit_code()
    model = usable_model(ctx, loaded)
    slugs = sorted(model.projects)
    resolver = make_resolver(ctx, model)
    closed = closed_map(ctx, loaded, resolver, slugs)
    data = portfolio.collect(ctx, model, resolver, slugs, space_namer(model, resolver), closed)
    recipe = portfoliorecipe.recipe(data) if (args.publish or args.out) else None
    if args.out:
        write_recipe(args.out, recipe)
        data["recipe"] = args.out
    if args.publish:
        data["published"] = publish(ctx, recipe, args.folder, args.id)
    text = portfolio.render(data)
    if args.publish:
        text += "\nPublished as %s (version %s)." % (data["published"]["id"], data["published"]["version"])
        text += "".join("\nherdr-artifact warns: %s" % w for w in data["published"]["warnings"])
    emit(args, data, text)
    return EXIT_OK
