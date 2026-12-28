"""The news loop commands: `hp news --once | --loop | --ensure`, the tick, the lead inbox's reach and the quiet nudge (docs/projects/09a section 6).

Split out of cli.py (M5.6). Only `hp news` imports this module, never a hook (HK-PERF-1)."""
import json
import os
import signal
import threading

from hp import note as notes
from hp import schema
from hp.adapter import ExternalError
from hp.cmdbase import EXIT_ENV, EXIT_OK, Context, emit, hp_name, lead_inbox, load_file, make_resolver, short, space_namer


# ---- news --------------------------------------------------------------------------------------

def news_log(ctx):
    return lambda message: notes.log_line(ctx.data, message, ctx.now.timetuple())


def news_store(ctx):
    from hp import news
    return news.Store(os.path.join(ctx.data, "state", "news"), news_log(ctx))


def news_interval(ctx):
    """policy.news_interval_s, or its default while the file is missing or unusable."""
    loaded = load_file(ctx)
    usable = loaded.status != "missing" and not loaded.exit_code()
    return (loaded.model.policy if usable else schema.DEFAULT_POLICY)["news_interval_s"]


def member_folders(resolver, namer, project, local):
    """{folder: member name} for the project's members on this machine, without the lead's own folders (NEWS-4).
    Members on another machine have no local folder and are not polled (NEWS-19, O-9).

    A tab lead (NEWS-24): the lead space is polled as the implicit member it is (PJ-33) and nothing is left out, because
    `<herdr-news>` for the tasks that space started goes to its Assistant, not to the tab."""
    if project.lead_tab:
        spaces, lead_folders = [project.lead] + list(project.members), set()
    else:
        spaces, lead_folders = project.members, set(resolver.folders_of(project.lead))
    return {folder: namer(member) for member in spaces if member.rpartition("/")[0] == local
            for folder in resolver.folders_of(member) if folder not in lead_folders}


def lead_reach(resolver, namer, slug, project, idata, now, interval_s, log):
    """(live id, None) when the news may go to the project's lead now, else (None, why it waits). The lead's recorded id is judged by
    identity.resolve (PJ-44): open is as before; a space opened again counts only when the same match held on two ticks (identstate, NEWS-33);
    closed, ambiguous, away and cannot-tell wait (the digest stays pending, no failure is counted). What is said in the log is said once per
    change of state. `idata` is the state of identstate.Store, changed in place."""
    from hp import identity, identstate
    rid = project.lead
    what = "lead tab's space" if project.lead_tab else "lead space"
    outgoing = "the nudge (the digests go to the lead inbox)" if project.lead_tab else "the digest"
    try:
        res = resolver.identity().get(rid)
    except ExternalError:
        res = None
    if res is None:
        res = identity.Resolution("unknown", reason="cannot-tell")
    name = namer(rid)
    live, wait, key = rid, None, None
    if res.state == "live":
        idata["settle"].pop(rid, None)
    elif res.state == "reopened":
        entry, go = identstate.settle(idata["settle"].get(rid), res.live, now, interval_s)
        idata["settle"][rid] = entry
        if go:
            live = res.live
        else:
            wait = "the %s %s was opened again; %s goes only after the match has held for two ticks (%d so far)" % (what, name, outgoing, entry["ticks"])
            key = "reopened:%s" % res.live
    else:
        idata["settle"].pop(rid, None)
        if res.state == "closed":
            wait = "the %s %s is closed: %s waits (opened again, or hp project repair %s / hp project lead)" % (what, name, outgoing, schema.project_arg(project.title, slug))
        elif res.state == "ambiguous":
            wait = "the %s %s is ambiguous (several open spaces have its name and folder): %s waits until the person settles it" % (what, name, outgoing)
        elif res.reason == "away":
            wait = "the %s %s is on a machine that is not connected: %s waits" % (what, name, outgoing)
        else:
            wait = "Herdr did not tell which spaces are open, so the %s %s cannot be judged: this tick skips %s" % (what, name, outgoing)
        key = "%s:%s" % (res.state, res.reason)
    if wait is None:
        idata["said"].pop(slug, None)
        return live, None
    if idata["said"].get(slug) != key:
        idata["said"][slug] = key
        log("news: %s: %s" % (slug, wait))
    return None, wait


def nudge_lead(ctx, resolver, slug, project, inbox, log):
    """The quiet nudge for an idle lead tab (HP-18, NEWS-26..NEWS-30): returns "sent", "held", "failed" or the reason nothing
    was sent (nudge.decide). The attempt is recorded before anything is typed (the cooldown then holds for a failure too), and
    a person who is typing is Skepr's business: it holds the prompt (NEWS-28)."""
    from hp import nudge
    state = inbox.nudge_state(slug, ctx.now)

    def terminals():
        found = []
        for _tab, address in resolver.lead_terminals(project):
            try:
                found.append((address, nudge.status_word(ctx.adapter.hc_get(address))))
            except ExternalError as e:
                log("news: %s: nudge: cannot read the status of %s: %s" % (slug, address, e))
        return found

    verdict = nudge.decide(lead_is_tab=bool(project.lead_tab), active=project.status == "active", switched_off=False,
                           policy_on=project.news_nudge, count=state["count"], oldest_age_s=state["oldest_age_s"],
                           nudges=state["nudges"], last_nudge_age_s=state["last_nudge_age_s"], terminals=terminals)
    if not verdict.send:
        return verdict.reason
    try:
        inbox.record_nudge(slug, ctx.now)
    except OSError as e:
        log("news: %s: nudge not sent, the lead inbox cannot be written: %s" % (slug, e))
        return "failed"
    try:
        result = nudge.send(verdict.address, nudge.text(state["count"]))
    except nudge.Unavailable as e:
        log("news: %s: nudge to %s not sent: %s (the news waits for the next prompt)" % (slug, verdict.address, e))
        return "failed"
    log("news: %s: nudged the lead tab %s (%d digest(s) waiting)%s" % (
        slug, verdict.address, state["count"], ", held by Skepr while the person is typing" if result == "held" else ""))
    return result


def news_tick(ctx, store, nudges=None):
    """One tick over every project: {slug: (kind, detail)}. Nothing at all when the add-on is off or there is no
    usable projects.json (NEWS-14). A project's failure is logged and isolated from the others (NEWS-11).
    `nudges`, when given, is filled with {slug: outcome} of the quiet nudge (NEWS-26) for the tab-led projects."""
    from hp import news
    log = news_log(ctx)
    results = {}
    if notes.switched_off(ctx.home):                                                            # GEN-8
        return results
    loaded = load_file(ctx)
    if loaded.status == "missing":
        return results
    if loaded.exit_code():
        log("news: %s" % loaded.error_message())
        return results
    model = loaded.model
    resolver = make_resolver(ctx, model)
    namer = space_namer(model, resolver)
    local = ctx.local_machine()
    fetched = []

    def listing():          # one `list --all` per tick, shared by the projects; its failure is theirs all
        if not fetched:
            try:
                fetched.append((ctx.adapter.task_list_all(), None))
            except ExternalError as e:
                fetched.append((None, e))
        if fetched[0][1]:
            raise fetched[0][1]
        return fetched[0][0]

    from hp import identstate
    resolver.with_assistants = True       # the loop is no hook: the Assistants directory counts as the window here (HP-40)
    ident = identstate.Store(os.path.join(ctx.data, "state", "identity.json"), log)
    idata = ident.read()
    idata_before = json.dumps(idata, sort_keys=True)
    interval_s = model.policy["news_interval_s"]
    inbox = lead_inbox(ctx)
    for orphan in inbox.pending_slugs():                       # a project that is gone keeps no inbox (NEWS-20)
        if orphan not in model.projects:
            try:
                inbox.drop(orphan)
            except OSError as e:
                log("news: %s: the lead inbox of a removed project cannot be removed: %s" % (orphan, e))
    for slug, project in sorted(model.projects.items()):
        if project.lead is None:      # a project of one space: no loop work at all (NEWS-25); a leftover state would only cause a flood later
            for stale in (lambda: store.drop(slug), lambda: inbox.drop(slug)):
                try:
                    stale()
                except OSError as e:
                    log("news: %s: leftover news state cannot be removed: %s" % (slug, e))
            continue
        if project.status != "active" or not project.lead_tab:     # a paused or bare-lead project keeps no tab inbox (NEWS-13, NEWS-20)
            try:
                inbox.drop(slug)
            except OSError as e:
                log("news: %s: the lead inbox cannot be removed: %s" % (slug, e))
        if project.status != "active":                                                          # NEWS-13
            try:
                store.drop(slug)
            except OSError as e:     # isolated like any other failure of this project (NEWS-11)
                log("news: %s: the state of a paused project cannot be removed: %s" % (slug, e))
            results[slug] = ("paused", "")
            continue
        try:
            lead_live, lead_wait = lead_reach(resolver, namer, slug, project, idata, ctx.now, interval_s, log)
        except Exception as e:       # this project only (NEWS-11); the digest waits
            log("news: %s: %s: %s" % (slug, type(e).__name__, e))
            results[slug] = ("error", str(e))
            continue
        target = short(local, lead_live or project.lead)

        def send(text, target=target, lead_wait=lead_wait):
            if lead_wait:
                raise news.NotNow(lead_wait)
            try:
                held = ctx.adapter.tell_assistant(target, text)
            except ExternalError as e:
                raise news.SendFailed(str(e))
            return held         # True: Skepr accepted it and delivers it itself (Q-O11), not a failure

        def send_to_inbox(text, slug=slug):
            try:
                inbox.append(slug, text, ctx.now)
            except OSError as e:
                raise news.SendFailed("the lead inbox cannot be written: %s" % e)
            return False        # written for the lead tab's next prompt (NEWS-20); no digest is typed into a tab

        try:
            folders = member_folders(resolver, namer, project, local)
            if project.lead_tab:
                outcome = news.tick_project(slug, store, listing() if folders else [], folders, None, send_to_inbox,
                                            ctx.now, model.policy["news_min_gap_s"], log, news.INBOX_TAG)
            else:
                outcome = news.tick_project(slug, store, listing() if folders else [], folders,
                                            resolver.live_of(project.lead).rpartition("/")[2], send, ctx.now,
                                            model.policy["news_min_gap_s"], log)
            results[slug] = (outcome.kind, outcome.count)
        except Exception as e:      # ExternalError, ValueError, OSError: this project only
            log("news: %s: %s: %s" % (slug, type(e).__name__, e))
            results[slug] = ("error", str(e))
        if project.lead_tab:
            try:
                outcome = "waiting" if lead_wait else nudge_lead(ctx, resolver, slug, project, inbox, log)       # a typed nudge is an outgoing act: it waits for the match too
            except Exception as e:      # the nudge is never worth more than the news itself (NEWS-11)
                log("news: %s: nudge: %s: %s" % (slug, type(e).__name__, e))
                outcome = "error"
            if nudges is not None:
                nudges[slug] = outcome
    live_leads = {p.lead for p in model.projects.values() if p.lead and p.status == "active"}
    idata["settle"] = {rid: entry for rid, entry in idata["settle"].items() if rid in live_leads}      # bounded: only what a project's lead still is
    idata["said"] = {s: key for s, key in idata["said"].items() if s in model.projects}
    if json.dumps(idata, sort_keys=True) != idata_before:
        ident.write(idata)
    return results


def run_news_loop(ctx):
    """`hp news --loop`: tick, beat, sleep; only SIGTERM or another loop's heartbeat ends it (NEWS-11, NEWS-18)."""
    from hp import newsloop
    stop = threading.Event()
    for signum in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signum, lambda *_: stop.set())
    pid = os.getpid()

    def step():
        now_ctx = Context(ctx.args, ctx.environ)      # a fresh clock for every tick
        store, interval = news_store(now_ctx), news_interval(now_ctx)
        if newsloop.other_loop(store, pid, now_ctx.now, interval):
            news_log(now_ctx)("news: another loop is running (see the heartbeat), this one exits")
            return None
        store.beat(now_ctx.now, pid)
        news_tick(now_ctx, store)
        return interval

    try:
        every = float(ctx.environ.get("HP_LOOP_WATCH_S") or newsloop.WATCH_EVERY_S)      # tests only: how often the loop looks at its code
    except ValueError:
        every = newsloop.WATCH_EVERY_S
    newsloop.run_loop(step, stop, news_log(ctx), watch=newsloop.CodeWatch(settle_s=min(newsloop.SETTLE_S, every)),
                      watch_every_s=every)      # NEWS-36
    return EXIT_OK


def cmd_news(ctx):
    from hp import newsloop
    args = ctx.args
    if args.loop:
        return run_news_loop(ctx)
    store = news_store(ctx)
    if args.ensure:
        if notes.switched_off(ctx.home):                                                        # GEN-8
            return EXIT_OK
        result = newsloop.ensure(store, ctx.adapter, hp_name(ctx.environ), ctx.now,
                                 news_interval(ctx), news_log(ctx))
        emit(args, {"loop": result}, "news loop: %s" % result)
        return EXIT_OK
    nudges = {}
    results = news_tick(ctx, store, nudges)
    model = load_file(ctx).model if results or nudges else None
    said = lambda slug: schema.said_in(model, slug) if model else slug
    lines = ["%s: %s" % (said(slug), "error: " + detail if kind == "error" else
                         "sent %d" % detail if kind == "sent" else kind)
             for slug, (kind, detail) in results.items()]
    shown = {slug: outcome for slug, outcome in nudges.items() if outcome in ("sent", "held", "failed")}
    lines += ["%s: nudge %s" % (said(slug), outcome) for slug, outcome in shown.items()]       # only an attempt is worth a line (NEWS-30)
    data = {"projects": {slug: {"result": kind, "count": detail} if kind != "error" else
                         {"result": kind, "count": 0, "error": detail} for slug, (kind, detail) in results.items()}}
    for slug, outcome in shown.items():
        data["projects"][slug]["nudge"] = outcome
    emit(args, data, "\n".join(lines))
    return EXIT_ENV if any(kind == "error" for kind, _ in results.values()) else EXIT_OK
