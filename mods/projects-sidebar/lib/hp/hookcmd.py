"""The hook entry points `hp hook session-start | pre-tool-use | user-prompt-submit` and what only they need: the send check, the
receive filter and the lead's news in a prompt (docs/projects/09a). Always fail-open (GEN-6).

Split out of cli.py (M5.6). Hook code: a hook run imports it, so it imports nothing only the other commands use (HK-PERF-1)."""
import json
import os
import sys
from collections import namedtuple

from hp import enforce
from hp import note as notes
from hp import pretool
from hp import receive
from hp import refusal
from hp import schema
from hp.actor import Actor
from hp.adapter import ExternalError, NotFound, LOOP_LABEL
from hp.bashparse import HC, find_sends
from hp.cmdbase import EXIT_OK, evaluate, lead_inbox, load_file, make_resolver
from hp.engine import Engine, assistant_actor
from hp.hookrole import ensure_news_in_background, record_role, role_block, role_refresh
from hp.inbox import Inbox
from hp.refusal import build as build_refusal, forged_tag


def read_hook_input(stream):
    """The hook's JSON input; garbage or nothing is {} (the source then defaults to startup). The transcript is never read."""
    try:
        data = json.loads(stream.read())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def pretool_recipient(resolver, model, send):
    """The Actor a send addresses; `unknown` when it cannot be pinned down unambiguously (HK-PT-5, HK-PT-6, HK-PT-11)."""
    unknown = Actor("unknown", source="override")
    try:
        if send.kind == HC:
            actor = resolver.resolve(send.target).actor
            return unknown if actor.unidentified else actor
        hits = pretool.find_assistants(resolver.assistants(), send.target)
    except ExternalError:
        return unknown
    return (assistant_actor(model, hits[0], resolver) or unknown) if len(hits) == 1 else unknown


def pretool_refusals(ctx, command):
    """The refusal texts for the messages `command` sends; an empty list lets the command through (HK-PT-9, HK-PT-11)."""
    sends = find_sends(command)
    terminal = ctx.args.terminal or ctx.environ.get("HC_TERMINAL_ID")
    if not sends or not terminal or notes.switched_off(ctx.home):                       # GEN-8
        return []
    log = lambda message: notes.log_line(ctx.data, message, ctx.now.timetuple())
    loaded = load_file(ctx)
    if loaded.status == "missing":                                                      # PJ-26: no projects, no rules
        return []
    if loaded.exit_code():
        log("pre-tool-use %s: %s" % (terminal, loaded.error_message()))
        return []
    model = loaded.model
    resolver = make_resolver(ctx, model)
    sender = resolver.resolve(terminal).actor
    inbox = Inbox(os.path.join(ctx.data, "state", "inbox"), ctx.now, model.policy["reply_window_s"])
    engine = Engine(ctx.adapter, model, resolver, inbox)
    note_observing(ctx, model)
    refusals = []
    enforced = False
    for send in sends:
        what = "%s %s" % (send.kind, send.target)                # the text of a message is never logged
        if send.target is None:
            log("pre-tool-use %s: unparsed %s command, let through" % (terminal, send.kind))
            continue
        if pretool.FORGED_TAG_MARK in send.text and not sender.unidentified and sender.role != "home":
            refusals.append(forged_tag())                         # HK-PT-7
            enforced = judged(ctx, model, enforce.HOOK_SEND, "forged-tag", sender, send.target, refusals[-1]) or enforced
            continue
        recipient = pretool_recipient(resolver, model, send)
        decision, decided_for = evaluate(engine, sender, recipient)
        if decision.rule == "unknown-caller":
            ctx.log_unknown("unknown-caller", terminal, what, [c.to_dict() for c in sender.candidates])
        elif decision.rule == "unknown-target":
            ctx.log_unknown("unknown-target", terminal, what, [])
        if not decision.allowed:
            refusals.append(build_refusal(engine, decision, decided_for, recipient, ctx.display_path(ctx.projects_path)).text)
            enforced = judged(ctx, model, enforce.HOOK_SEND, enforce.rule_id(decision), decided_for, recipient, refusals[-1]) or enforced
    return refusals if enforced else []                           # HK-ENF-1: observe mode refuses nothing


def note_observing(ctx, model):
    """HK-ENF-5: the first day a hook judged something while observing, for `hp doctor`. A failure changes nothing."""
    if model.enforcement != "observe":
        return
    try:
        enforce.touch_since(ctx.data, ctx.now)
    except OSError as e:
        notes.log_line(ctx.data, "enforcement: the observation date could not be written: %s" % e, ctx.now.timetuple())


def judged(ctx, model, hook, rule, sender, target, reason):
    """HK-ENF-2: log one refusal (would-be or real, `mode` says which) and say whether it is to be enforced now."""
    try:
        enforce.record(ctx.data, hook, model.enforcement, rule, sender, target, reason, ctx.now)
    except Exception as e:                       # a log failure never stops a command or a message (GEN-6)
        notes.log_line(ctx.data, "enforcement: the would-block log could not be written: %s: %s" % (type(e).__name__, e), ctx.now.timetuple())
    return model.enforcement == "block"



def receive_machines(ctx, sender_from):
    """The machine names `receive.sender_address` needs: this machine's names, and the links when `from` has a prefix."""
    local = {ctx.environ["HP_MACHINE"]} if ctx.environ.get("HP_MACHINE") else set()
    try:
        local.add(ctx.adapter.core_name())
    except ExternalError:
        if not local:
            raise
    return receive.machines_from_reach(ctx.adapter.machines_reach() if "/" in sender_from else {}, local)


def receive_block(ctx, prompt):
    """The text that drops the incoming message in `prompt`, or None to let it through (docs/projects/09a 5.3).

    Every doubt is a pass with a line in hp.log (HK-UP-6, GEN-6); only a clearly identified sender that the rules
    do not allow, a tag that does not match its sender and a terminal that does not exist are dropped."""
    tag = receive.parse_tag(prompt) if isinstance(prompt, str) else None
    terminal = ctx.args.terminal or ctx.environ.get("HC_TERMINAL_ID")
    if tag is None or not terminal or notes.switched_off(ctx.home):                          # HK-UP-3, GEN-8
        return None
    log = lambda message: notes.log_line(ctx.data, "user-prompt-submit %s: %s" % (terminal, message), ctx.now.timetuple())
    loaded = load_file(ctx)
    if loaded.status == "missing":                                                           # PJ-26
        return None
    if loaded.exit_code():
        log(loaded.error_message())
        return None
    sender_from = tag.attrs.get("from", "")
    if not tag.complete or not sender_from:
        log("the herdr-assistant tag has no usable header, let through")
        return None
    note_observing(ctx, loaded.model)
    if tag.repeated:
        text = refusal.dropped_repeated_attribute(tag.repeated)
        return text if judged(ctx, loaded.model, enforce.HOOK_RECEIVE, "repeated-attribute", sender_from, terminal, text) else None
    try:
        address = receive.sender_address(sender_from, tag.attrs.get("machine", ""), receive_machines(ctx, sender_from))
    except receive.Unresolvable as e:
        log("sender not identified, let through: %s" % e)
        return None
    try:
        labels = ctx.adapter.hc_get(address).get("labels") or {}
    except NotFound:
        text = refusal.dropped_no_terminal(address)
        return text if judged(ctx, loaded.model, enforce.HOOK_RECEIVE, "no-terminal", address, terminal, text) else None
    model = loaded.model
    resolver = make_resolver(ctx, model)
    sender, me = resolver.resolve(address).actor, resolver.resolve(terminal).actor
    inbox = Inbox(os.path.join(ctx.data, "state", "inbox"), ctx.now, model.policy["reply_window_s"])
    engine = Engine(ctx.adapter, model, resolver, inbox)
    block, rule = None, None
    from_loop = labels.get(LOOP_LABEL[0]) == LOOP_LABEL[1]       # HK-UP-12: the loop's own terminal, by its label alone
    if from_loop and sender.unidentified and not me.unidentified:
        pass                                  # the loop terminal has no space/tab labels: not "unknown", not counted (HP-13)
    elif sender.unidentified or me.unidentified:                                             # Q-2: fail-open
        who = sender if sender.unidentified and not from_loop else me
        ctx.log_unknown("unknown-caller", who.terminal, "user-prompt-submit", [c.to_dict() for c in who.candidates])
        log("%s not identified, let through" % ("sender " + address if who is sender else "recipient"))
    else:
        claimed = tag.attrs.get("space", "")
        if claimed and sender.space_name and not receive.same_name(claimed, sender.space_name):
            sender.space_name = resolver.window_name_of(sender)       # renamed a moment ago? the window says (WHO-24)
        if claimed and sender.space_name and not receive.same_name(claimed, sender.space_name):    # HK-UP-4 step 3
            block, rule = refusal.dropped_forged_space(engine, sender, claimed, address), "forged-space"
        elif labels.get(LOOP_LABEL[0]) != LOOP_LABEL[1]:                                     # HK-UP-4 steps 4-6
            decision, decided_for = evaluate(engine, sender, me)
            if not decision.allowed and not evaluate(engine, me, sender)[0].allowed:
                block, rule = refusal.dropped_by_rules(engine, decision, decided_for, me, ctx.display_path(ctx.projects_path)), enforce.rule_id(decision)
    if block is not None and not judged(ctx, model, enforce.HOOK_RECEIVE, rule, sender, me, block):     # HK-ENF-1: observe mode drops nothing
        block = None
    if block is None:
        try:
            inbox.record(terminal, address, sender.space)                                    # HK-UP-9
        except (OSError, ValueError) as e:
            log("the inbox journal could not be written: %s" % e)
    return block


LeadNews = namedtuple("LeadNews", "text slug ids dropped")     # dropped: digests offered MAX_OFFERS times that go now (NEWS-31)


def lead_news_context(ctx):
    """The pending news digests to add to the prompt of a lead tab, with what to offer and confirm: `LeadNews`, or
    None (docs/projects/09a 6.6, NEWS-21, HK-UP-13). A cheap directory scan comes first: with nothing pending no process is started and
    projects.json is not read. Every doubt is "nothing" (GEN-6): the digests stay for the next prompt."""
    terminal = ctx.args.terminal or ctx.environ.get("HC_TERMINAL_ID")
    inbox = lead_inbox(ctx)
    if not terminal or notes.switched_off(ctx.home) or not inbox.pending_slugs():                 # GEN-8
        return None
    log = lambda message: notes.log_line(ctx.data, "user-prompt-submit %s: %s" % (terminal, message), ctx.now.timetuple())
    loaded = load_file(ctx)
    if loaded.status == "missing":
        return None
    if loaded.exit_code():
        log(loaded.error_message())
        return None
    model = loaded.model
    pending = [s for s in inbox.pending_slugs() if s in model.projects and model.projects[s].lead_tab
               and model.projects[s].status == "active"]
    if not pending:
        return None
    me = make_resolver(ctx, model).resolve(terminal, tabs=[model.projects[s].lead_tab for s in pending]).actor
    if me.unidentified or me.kind != "tab" or me.role != "lead" or me.project not in pending:
        return None
    taken = inbox.take(me.project, schema.said_in(model, me.project))
    return LeadNews(taken.text, me.project, taken.ids, taken.dropped) if (taken.ids or taken.dropped) else None


def cmd_hook(ctx):
    """`hp hook <event>`: SessionStart, PreToolUse and UserPromptSubmit. Always fail-open (GEN-6)."""
    event = ctx.args.event
    if event == "user-prompt-submit":
        with ctx.trace.phase("receive"):
            block = receive_block(ctx, read_hook_input(sys.stdin).get("prompt"))
        if block:
            print(json.dumps({"decision": "block", "reason": block}, ensure_ascii=False))
            return EXIT_OK
        try:
            with ctx.trace.phase("lead-news"):
                found = lead_news_context(ctx)
        except Exception as e:        # ExternalError, OSError, anything: the prompt goes through unchanged
            notes.log_line(ctx.data, "user-prompt-submit: lead news: %s: %s" % (type(e).__name__, e), ctx.now.timetuple())
            found = None
        try:
            with ctx.trace.phase("role-refresh"):
                refresh = role_refresh(ctx)
        except Exception as e:        # fail-open (GEN-6, HK-RR-10)
            notes.log_line(ctx.data, "user-prompt-submit: role refresh: %s: %s" % (type(e).__name__, e), ctx.now.timetuple())
            refresh = None
        if found:
            with ctx.trace.phase("offer"):
                offer_news(ctx, found)       # the digests stay in the inbox: this only counts the offer (NEWS-31)
        texts = [t for t in (refresh.text if refresh else None, found.text if found else None) if t]       # the role first (HK-RR-8)
        if texts:
            print(json.dumps({"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "\n\n".join(texts)}},
                             ensure_ascii=False))
            sys.stdout.flush()
        # HK-UP-15: everything that remembers "this was handed over" comes last, in this order, so that a run the host kills
        # (and whose output it then drops) has remembered nothing: the next prompt hands the same things over again.
        if refresh and refresh.ensure:
            os.environ["HP_HOOK_RUN"] = "1"      # as SessionStart does: what we start must not run our hooks again
            ensure_news_in_background(ctx)       # HK-RR-9, like HK-SS-12: a new lead needs the news loop
        if refresh and refresh.commit:
            try:
                refresh.commit()                                         # HK-RR-14: after the text is out, nearly last
            except (OSError, ValueError) as e:
                notes.log_line(ctx.data, "user-prompt-submit: the role state cannot be written: %s" % e, ctx.now.timetuple())
        if found and found.ids:
            try:
                lead_inbox(ctx).mark_delivered(found.slug, found.ids)    # NEWS-32: the very last act of a finished run
            except OSError as e:
                notes.log_line(ctx.data, "user-prompt-submit: the lead inbox cannot be marked: %s" % e, ctx.now.timetuple())
        return EXIT_OK
    if event == "pre-tool-use":
        data = read_hook_input(sys.stdin)
        tool_input = data.get("tool_input")
        command = tool_input.get("command") if isinstance(tool_input, dict) else None
        with ctx.trace.phase("send-check"):
            refusals = pretool_refusals(ctx, command) if data.get("tool_name") == "Bash" else []
        if not refusals:
            return EXIT_OK
        stdout, stderr, code = pretool.deny_output("\n\n".join(refusals))
        if stdout:
            print(stdout)
        if stderr:
            print(stderr, file=sys.stderr)
        return code
    if ctx.environ.get("HP_HOOK_RUN") or event != "session-start":    # HK-SS-11: a nested run stays silent
        return EXIT_OK
    os.environ["HP_HOOK_RUN"] = "1"    # children we start (hp news --ensure, step 6) must not run our hooks again
    read_hook_input(sys.stdin)         # all sources (startup, resume, clear, compact, fork) get the full block
    terminal = ctx.args.terminal or ctx.environ.get("HC_TERMINAL_ID")
    with ctx.trace.phase("role"):
        role = role_block(ctx, terminal)
    out, kind = (notes.format_output(role.block, "claude"), role.kind) if role.block else ("", None)
    if out:
        print(out)
        sys.stdout.flush()
    if kind in ("lead", "lead-tab"):
        ensure_news_in_background(ctx)      # HK-SS-12
    record_role(ctx, terminal, role)   # HK-RR-1, HK-SS-17: what this session was handed, written last: a killed run handed nothing
    return EXIT_OK


def offer_news(ctx, found):
    """Count one offer on the digests about to be printed and drop the ones offered MAX_OFFERS times without a confirmation
    (NEWS-31). An inbox that cannot be written does not stop the text: the digest is then simply offered again later."""
    log = lambda message: notes.log_line(ctx.data, "user-prompt-submit: %s" % message, ctx.now.timetuple())
    try:
        dropped = lead_inbox(ctx).offer(found.slug, found.ids)
    except OSError as e:
        log("the lead inbox cannot be written to count the offer: %s" % e)
        return
    if dropped:
        log("dropped %d news digest%s of project %s: offered %d times and never confirmed, the hook was cut off each time"
            % (len(dropped), "" if len(dropped) == 1 else "s", found.slug, leadinbox_max()))


def leadinbox_max():
    from hp.leadinbox import MAX_OFFERS
    return MAX_OFFERS
