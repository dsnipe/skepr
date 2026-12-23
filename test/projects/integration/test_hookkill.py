"""HP-30: a hook run that is killed, or whose output Claude Code drops, loses nothing it consumed (docs/projects/09a NEWS-31, NEWS-32,
HK-UP-15, HK-SS-17, HK-RR-14; decision Q-44).

The hook runs inside the test process (`cli.main`) so that a kill can be placed at every step: a `Killed` (a BaseException, so that
nothing in the hook catches it) raised at the step stands for the host's SIGKILL, and what the run printed up to then is thrown away,
as the host throws it away.
"""
import io
import json
import os
import sys
import unittest
from unittest import mock

from hp import cli, hookcmd, roles
from hp.leadinbox import LeadInbox, AGAIN
from projects.integration.test_leadtab_news import InjectionCase, NOON
from projects.integration.test_userprompt import hook_input
from projects.support import inproc
from projects.support.tiers import full_only
from projects.support.fixtures import COORD


class Killed(BaseException):
    """The host's kill."""


class DyingOut(io.StringIO):
    def write(self, text):
        raise Killed()


class KillCase(InjectionCase):
    def run_hook(self, event="user-prompt-submit", terminal=COORD, kill=None, refresh=False, text="what is going on?"):
        """(output the host would see, or None when the run was killed, exit code). `kill` is a context manager."""
        environ = self.env(terminal, HP_ROLE_REFRESH="1" if refresh else "0", HP_REFRESH_BUDGET="60")
        stdin = io.StringIO(hook_input(text) if event == "user-prompt-submit" else json.dumps({"source": "startup"}))
        out = io.StringIO()
        saved = dict(os.environ)
        try:
            with mock.patch.object(sys, "stdin", stdin), mock.patch.object(sys, "stdout", out):
                with inproc.waits_for_children(self), (kill or mock.patch.object(cli, "FAIL_OPEN", cli.FAIL_OPEN)):
                    try:
                        code = cli.main(["hook", event], environ)
                    except Killed:
                        return None, None
        finally:
            os.environ.clear()
            os.environ.update(saved)
        return out.getvalue(), code

    def delivered(self, out):
        self.assertIsNotNone(out, "the run was killed")
        return self.context(out) if out.strip() else ""

    def killed_at(self, owner, name, before=None):
        """Kill when `owner.name` is called; `before` runs first (what happened just before the kill)."""
        real = getattr(owner, name)

        def die(*args, **kwargs):
            if before:
                before(real, *args, **kwargs)
            raise Killed()
        return mock.patch.object(owner, name, die)

    def kill_when_printing(self):
        return mock.patch.object(sys, "stdout", DyingOut())      # replaced inside the run: see run_hook

    def entries(self):
        return self.box.load("apricot")


class KilledRunsLoseNothing(KillCase):
    def setUp(self):
        super().setUp()
        self.box.append("apricot", self.digest(), NOON)

    def next_prompt_delivers_again(self):
        text = self.delivered(self.run_hook()[0])
        self.assertIn(self.digest(), text)
        self.assertEqual(self.box.pending_slugs(), [])
        return text

    def test_news31_killed_before_the_offer_the_digest_is_untouched_and_comes_plain(self):            # T-DL-20
        out, _ = self.run_hook(kill=self.killed_at(LeadInbox, "offer"))
        self.assertIsNone(out)
        self.assertEqual([e.get("offers", 0) for e in self.entries()], [0])
        self.assertNotIn(AGAIN, self.next_prompt_delivers_again())

    def test_news31_killed_after_the_offer_before_the_text_is_out_it_comes_again(self):               # T-DL-21
        out, _ = self.run_hook(kill=self.killed_at(LeadInbox, "offer", before=lambda real, *a: real(*a)))
        self.assertIsNone(out)
        self.assertEqual([e["offers"] for e in self.entries()], [1])
        self.assertIn(AGAIN, self.next_prompt_delivers_again())

    def test_news31_killed_while_printing_the_digest_stays_and_comes_again(self):                     # T-DL-22
        environ = self.env(COORD, HP_ROLE_REFRESH="0")
        saved = dict(os.environ)
        try:
            with mock.patch.object(sys, "stdin", io.StringIO(hook_input("x"))), mock.patch.object(sys, "stdout", DyingOut()):
                with self.assertRaises(Killed):
                    cli.main(["hook", "user-prompt-submit"], environ)
        finally:
            os.environ.clear()
            os.environ.update(saved)
        self.assertEqual([e["offers"] for e in self.entries()], [1])
        self.assertIn(AGAIN, self.next_prompt_delivers_again())

    def test_news32_killed_after_the_text_is_out_before_the_confirmation_it_comes_again(self):        # T-DL-23
        """The case of the incident: the host drops the output of a hook it killed, so the digest must still be there."""
        out, _ = self.run_hook(kill=self.killed_at(LeadInbox, "mark_delivered"))
        self.assertIsNone(out)
        self.assertEqual(len(self.entries()), 1)
        self.assertIn(AGAIN, self.next_prompt_delivers_again())

    def test_news32_a_run_that_finishes_confirms_and_the_next_prompt_has_nothing(self):               # T-DL-24
        self.assertEqual(self.delivered(self.run_hook()[0]), self.digest())
        self.assertEqual(self.entries(), [])
        self.assertEqual(self.delivered(self.run_hook()[0]), "")

    def test_news31_a_digest_that_is_never_confirmed_is_offered_three_times_then_dropped_with_a_log_line(self):   # T-DL-25
        for n in range(3):
            self.assertIsNone(self.run_hook(kill=self.killed_at(LeadInbox, "mark_delivered"))[0])
            self.assertEqual([e["offers"] for e in self.entries()], [n + 1])
        out, code = self.run_hook()
        self.assertEqual((out, code), ("", 0))                         # nothing is offered a fourth time
        self.assertEqual(self.entries(), [])
        self.assertIn("dropped", self.log_text())
        self.assertIn("apricot", self.log_text())
        self.assertEqual(self.delivered(self.run_hook()[0]), "")

    def test_news31_a_new_digest_arriving_next_to_an_exhausted_one_is_still_delivered(self):          # T-DL-26
        for _ in range(3):
            self.run_hook(kill=self.killed_at(LeadInbox, "mark_delivered"))
        self.box.append("apricot", self.digest(2), NOON)
        text = self.delivered(self.run_hook()[0])
        self.assertEqual(text, self.digest(2))
        self.assertEqual(self.entries(), [])
        self.assertIn("dropped", self.log_text())

    def test_news32_a_digest_arriving_between_the_offer_and_the_confirmation_stays(self):             # T-DL-27
        late = self.digest(7)

        def arrive(real, slug, ids):
            self.box.append("apricot", late, NOON)
            return real(slug, ids)
        real = LeadInbox.mark_delivered

        def mark(inbox, slug, ids):
            arrive(lambda s, i: real(inbox, s, i), slug, ids)
        with mock.patch.object(LeadInbox, "mark_delivered", mark):
            self.assertEqual(self.delivered(self.run_hook()[0]), self.digest())
        self.assertEqual([e["text"] for e in self.entries()], [late])
        self.assertEqual(self.delivered(self.run_hook()[0]), late)

    def test_news31_two_hooks_racing_both_may_deliver_and_nothing_is_lost_or_breaks(self):            # T-DL-28
        results, real = [], LeadInbox.offer

        def offer(inbox, slug, ids):
            if not results:
                results.append(None)
                with mock.patch.object(LeadInbox, "offer", real):
                    results[0] = self.run_hook()[0]           # hook B runs completely before hook A offers
            return real(inbox, slug, ids)
        with mock.patch.object(LeadInbox, "offer", offer):
            out_a, code = self.run_hook()
        self.assertEqual(code, 0)
        self.assertEqual(self.delivered(results[0]), self.digest())
        self.assertEqual(self.delivered(out_a), self.digest())           # a duplicate: allowed, never a loss
        self.assertEqual(self.entries(), [])

    def test_news31_a_racing_hook_that_is_killed_does_not_hide_the_digest_from_the_other(self):       # T-DL-29
        results, real = [], LeadInbox.offer

        def offer(inbox, slug, ids):
            if not results:
                results.append(None)
                with mock.patch.object(LeadInbox, "offer", real):         # hook B: its own run, with the real offer
                    results[0] = self.run_hook(kill=self.killed_at(LeadInbox, "mark_delivered"))[0]      # B offered, then was killed
            return real(inbox, slug, ids)
        with mock.patch.object(LeadInbox, "offer", offer):
            out_a, _ = self.run_hook()
        self.assertIsNone(results[0])
        self.assertIn(self.digest(), self.delivered(out_a))
        self.assertEqual(self.entries(), [])

    def test_news31_a_failing_offer_does_not_stop_the_text(self):                                      # T-DL-30
        with mock.patch.object(LeadInbox, "offer", side_effect=OSError("disk full")):
            self.assertEqual(self.delivered(self.run_hook()[0]), self.digest())
        self.assertIn("disk full", self.log_text())
        self.assertEqual(self.entries(), [])

    def test_news32_a_failing_confirmation_keeps_the_digest_and_logs(self):                            # T-DL-31
        with mock.patch.object(LeadInbox, "mark_delivered", side_effect=OSError("read-only")):
            self.assertEqual(self.delivered(self.run_hook()[0]), self.digest())
        self.assertIn("read-only", self.log_text())
        self.assertEqual(len(self.entries()), 1)
        self.assertIn(AGAIN, self.next_prompt_delivers_again())


@full_only("a role refresh and a news digest in one run, killed at each later step: real hook runs, several seconds")
class OtherConsumers(KillCase):
    """The role state and the news are both consumed by one run: a kill at any later step spares both (HK-UP-15, HK-RR-14)."""

    def setUp(self):
        super().setUp()
        self.box.append("apricot", self.digest(), NOON)
        self.states = os.path.join(self.data, "state", "roles")

    def role_state(self):
        return roles.RoleState(self.states).get(COORD)

    def next_run_has_both(self):
        text = self.delivered(self.run_hook(refresh=True)[0])
        self.assertIn(self.digest(), text)
        self.assertIn("<hp-role", text)
        self.assertEqual(self.entries(), [])
        self.assertIsNotNone(self.role_state())

    def test_hkup15_the_order_is_text_then_news_loop_then_role_state_then_the_news_confirmation(self):    # T-DL-40
        order = []
        with mock.patch.object(hookcmd, "ensure_news_in_background", lambda ctx: order.append("ensure")), \
                mock.patch.object(roles.RoleState, "put", lambda s, *a, **k: order.append("role")), \
                mock.patch.object(LeadInbox, "mark_delivered", lambda s, *a, **k: order.append("confirm")):
            out, _ = self.run_hook(refresh=True)
        self.assertIn("<hp-news", out)
        self.assertEqual(order, ["ensure", "role", "confirm"])

    def test_hkup15_killed_when_the_news_loop_is_started_neither_the_role_nor_the_news_is_lost(self):      # T-DL-41
        out, _ = self.run_hook(refresh=True, kill=self.killed_at(hookcmd, "ensure_news_in_background"))
        self.assertIsNone(out)
        self.assertIsNone(self.role_state())
        self.assertEqual(len(self.entries()), 1)
        self.next_run_has_both()

    def test_hkup15_killed_when_the_role_state_is_written_the_news_is_not_lost(self):                      # T-DL-42
        with mock.patch.object(hookcmd, "ensure_news_in_background", lambda ctx: None):
            out, _ = self.run_hook(refresh=True, kill=self.killed_at(roles.RoleState, "put"))
        self.assertIsNone(out)
        self.assertEqual(len(self.entries()), 1)
        self.assertIn(self.digest(), self.delivered(self.run_hook(refresh=True)[0]))

    def test_hkrr14_a_role_block_whose_hook_was_killed_after_the_text_comes_again(self):                   # T-DL-43
        self.box.drop("apricot")
        out, _ = self.run_hook(refresh=True, kill=self.killed_at(hookcmd, "ensure_news_in_background"))
        self.assertIsNone(out)
        again = self.delivered(self.run_hook(refresh=True)[0])
        self.assertIn("<hp-role", again)
        self.assertEqual(self.delivered(self.run_hook(refresh=True)[0]), "")

    def test_hkss17_killed_while_the_session_start_block_is_printed_no_state_says_it_was_handed(self):      # T-DL-44
        environ = self.env(COORD, HP_ROLE_REFRESH="1")
        saved = dict(os.environ)
        try:
            with mock.patch.object(sys, "stdin", io.StringIO("{}")), mock.patch.object(sys, "stdout", DyingOut()):
                with self.assertRaises(Killed):
                    cli.main(["hook", "session-start"], environ)
        finally:
            os.environ.clear()
            os.environ.update(saved)
        self.assertIsNone(self.role_state())
        with mock.patch.object(hookcmd, "ensure_news_in_background", lambda ctx: None):
            self.assertIn("<hp-role", self.delivered(self.run_hook(refresh=True)[0]))      # the first prompt hands it over

    def test_hkss17_a_session_start_that_finishes_records_what_it_handed(self):                            # T-DL-45
        out, saved = io.StringIO(), dict(os.environ)
        try:
            with mock.patch.object(sys, "stdin", io.StringIO("{}")), mock.patch.object(sys, "stdout", out), \
                    mock.patch.object(hookcmd, "ensure_news_in_background", lambda ctx: None):
                cli.main(["hook", "session-start"], self.env(COORD, HP_ROLE_REFRESH="1"))
        finally:
            os.environ.clear()
            os.environ.update(saved)
        self.assertIn("<hp-role", out.getvalue())
        self.assertIsNotNone(self.role_state())


if __name__ == "__main__":
    unittest.main()
