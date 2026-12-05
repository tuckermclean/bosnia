"""Tests for silence_nudge.py (V13-AC-1 .. V13-AC-5, V13-AC-7).

Standard library only, no key, no network. silence_nudge is imported inside
the tests (not at module level) so that a missing module is reported by each
test on its own line instead of crashing the whole file.
"""

from __future__ import annotations

import importlib
import itertools
import os
import subprocess
import sys
import unittest
from unittest import mock

_PKG_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _sn():
    if _PKG_DIR not in sys.path:
        sys.path.insert(0, _PKG_DIR)
    return importlib.import_module("silence_nudge")


class _Handle:
    def __init__(self):
        self.cancelled = False
        self.fired = False

    def cancel(self):
        self.cancelled = True


class _Clock:
    """A fake call_later: records each wait and returns a handle with cancel()."""

    def __init__(self):
        self.waits = []  # (delay, callback, handle)

    def __call__(self, delay, callback, *args):
        handle = _Handle()
        self.waits.append((delay, callback, handle))
        return handle

    @property
    def pending(self):
        return [w for w in self.waits if not w[2].cancelled and not w[2].fired]

    def fire(self, index=-1):
        _, callback, handle = self.waits[index]
        handle.fired = True
        callback()


class _WatchCase(unittest.TestCase):
    DELAY = 5.0

    def make(self, delay=DELAY):
        sn = _sn()
        self.clock = _Clock()
        self.fired = []
        self.watch = sn.SilenceWatch(
            delay, lambda: self.fired.append(1), self.clock
        )
        return self.watch


# ---------------------------------------------------------------- AC-1
class SettingTests(unittest.TestCase):
    def test_v13_ac_1_unset_and_empty_are_the_default_without_a_warning(self):
        sn = _sn()
        self.assertEqual(sn.DEFAULT_SILENCE_SECONDS, 8.0)
        for raw in (None, ""):
            with self.assertNoLogs(level="WARNING"):
                self.assertEqual(sn.read_silence_seconds(raw), 8.0)

    def test_v13_ac_1_a_positive_number_is_that_many_seconds(self):
        sn = _sn()
        with self.assertNoLogs(level="WARNING"):
            self.assertEqual(sn.read_silence_seconds("12"), 12.0)
            self.assertEqual(sn.read_silence_seconds("2.5"), 2.5)

    def test_v13_ac_1_zero_and_off_turn_the_nudge_off(self):
        sn = _sn()
        for raw in ("0", "0.0", "off", " OFF "):
            with self.assertNoLogs(level="WARNING"):
                self.assertIsNone(sn.read_silence_seconds(raw), raw)

    def test_v13_ac_1_a_bad_value_is_the_default_with_a_warning_naming_it(self):
        sn = _sn()
        for raw in ("-3", "soon", "inf", "nan"):
            with self.assertLogs(level="WARNING") as logs:
                self.assertEqual(sn.read_silence_seconds(raw), 8.0, raw)
            self.assertTrue(
                any(raw in line for line in logs.output), (raw, logs.output)
            )


class ConfigTests(unittest.TestCase):
    ENV = {
        "LIVEKIT_URL": "wss://placeholder",
        "LIVEKIT_API_KEY": "placeholder",
        "LIVEKIT_API_SECRET": "placeholder",
        "GROQ_API_KEY": "placeholder",
        "AZURE_SPEECH_KEY": "placeholder",
        "AZURE_SPEECH_REGION": "westeurope",
    }

    def load(self, **extra):
        if _PKG_DIR not in sys.path:
            sys.path.insert(0, _PKG_DIR)
        config = importlib.import_module("config")
        with mock.patch.dict(os.environ, {**self.ENV, **extra}, clear=True):
            return config.load_config()

    def test_v13_ac_1_config_unset_is_eight_seconds(self):
        self.assertEqual(self.load().silence_seconds, 8.0)

    def test_v13_ac_1_config_reads_a_number(self):
        self.assertEqual(self.load(TUTOR_SILENCE_SECONDS="12").silence_seconds, 12.0)

    def test_v13_ac_1_config_off_is_none(self):
        self.assertIsNone(self.load(TUTOR_SILENCE_SECONDS="off").silence_seconds)


# ---------------------------------------------------------------- AC-2
class QuestionTests(unittest.TestCase):
    def test_v13_ac_2_a_question_mark_in_the_text_is_a_question(self):
        sn = _sn()
        self.assertTrue(sn.asks_question("Kako se zoveš?"))
        self.assertTrue(
            sn.asks_question("Dobro. Kako se zoveš? [[en: What's your name?]]")
        )

    def test_v13_ac_2_no_question_or_one_only_in_a_hint_is_not_a_question(self):
        sn = _sn()
        self.assertFalse(sn.asks_question("Bravo! Tako je."))
        self.assertFalse(sn.asks_question("Dobro. [[en: Is that right?]]"))


class FiresAfterQuestionTests(_WatchCase):
    QUESTION = "Kako se zoveš?"

    def _events(self, user_state):
        events = [
            ("reply", lambda w: w.reply(self.QUESTION)),
            ("agent", lambda w: w.agent_state("listening")),
        ]
        if user_state is not None:
            events.append(("user", lambda w: w.user_state(user_state)))
        return events

    def _check(self, user_state):
        for order in itertools.permutations(self._events(user_state)):
            watch = self.make()
            for _, event in order:
                event(watch)
            names = [n for n, _ in order]
            self.assertEqual(
                [w[0] for w in self.clock.pending], [self.DELAY], names
            )
            self.assertEqual(len(self.clock.waits), 1, names)
            self.assertEqual(self.fired, [], names)
            self.clock.fire()
            self.assertEqual(self.fired, [1], names)

    def test_v13_ac_2_fires_once_after_a_question_in_every_event_order(self):
        self._check("listening")

    def test_v13_ac_2_fires_with_the_user_away(self):
        self._check("away")

    def test_v13_ac_2_fires_with_no_user_state_call_at_all(self):
        self._check(None)

    def test_v13_ac_2_the_agent_alone_not_listening_schedules_nothing(self):
        watch = self.make()
        watch.reply(self.QUESTION)
        self.assertEqual(self.clock.waits, [])
        watch.agent_state("idle")
        self.assertEqual(self.clock.pending, [])

    def test_v13_ac_2_no_question_schedules_nothing(self):
        for text in ("Bravo! Tako je.", "Dobro. [[en: Is that right?]]"):
            watch = self.make()
            watch.reply(text)
            watch.agent_state("listening")
            watch.user_state("listening")
            self.assertEqual(self.clock.waits, [], text)

    def test_v13_ac_2_a_later_reply_without_a_question_schedules_nothing(self):
        watch = self.make()
        watch.reply(self.QUESTION)
        watch.agent_state("speaking")
        watch.reply("Bravo! Tako je.")
        watch.agent_state("listening")
        self.assertEqual(self.clock.pending, [])


# ---------------------------------------------------------------- AC-3
class AwayTests(_WatchCase):
    def start(self):
        watch = self.make()
        watch.reply("Kako se zoveš?")
        watch.agent_state("listening")
        watch.user_state("listening")
        self.assertEqual(len(self.clock.pending), 1)
        return watch

    def test_v13_ac_3_away_neither_cancels_nor_restarts_the_wait(self):
        watch = self.start()
        watch.user_state("away")
        self.assertEqual(len(self.clock.waits), 1)
        self.assertFalse(self.clock.waits[0][2].cancelled)
        self.clock.fire()
        self.assertEqual(self.fired, [1])

    def test_v13_ac_3_away_back_to_listening_neither_cancels_nor_restarts(self):
        watch = self.start()
        watch.user_state("away")
        watch.user_state("listening")
        self.assertEqual(len(self.clock.waits), 1)
        self.assertFalse(self.clock.waits[0][2].cancelled)
        self.clock.fire()
        self.assertEqual(self.fired, [1])


class NotWhileSpeakingTests(_WatchCase):
    def start(self):
        watch = self.make()
        watch.reply("Kako se zoveš?")
        watch.agent_state("listening")
        watch.user_state("listening")
        self.assertEqual(len(self.clock.pending), 1)
        return watch

    def test_v13_ac_3_the_tutor_speaking_or_thinking_cancels_the_wait(self):
        for state in ("speaking", "thinking"):
            watch = self.start()
            watch.agent_state(state)
            self.assertEqual(self.clock.pending, [], state)
            watch.user_state("away")
            watch.user_state("listening")
            self.assertEqual(self.clock.pending, [], state)
            self.assertEqual(self.fired, [], state)
            count = len(self.clock.waits)
            watch.agent_state("listening")
            self.assertEqual(len(self.clock.waits), count + 1, state)
            self.assertEqual(self.clock.pending[0][0], self.DELAY, state)

    def test_v13_ac_3_the_learner_speaking_cancels_the_wait(self):
        watch = self.start()
        watch.user_state("speaking")
        self.assertEqual(self.clock.pending, [])
        watch.agent_state("listening")
        self.assertEqual(self.clock.pending, [])
        self.assertEqual(len(self.clock.waits), 1)
        watch.user_state("listening")
        self.assertEqual(len(self.clock.waits), 2)
        self.assertEqual([w[0] for w in self.clock.pending], [self.DELAY])
        self.clock.fire()
        self.assertEqual(self.fired, [1])

    def test_v13_ac_3_a_cancelled_wait_never_fires_a_nudge_by_itself(self):
        watch = self.start()
        watch.agent_state("speaking")
        self.assertTrue(self.clock.waits[0][2].cancelled)

    def test_v13_ac_3_a_question_played_while_the_learner_speaks_waits(self):
        watch = self.make()
        watch.user_state("speaking")
        watch.reply("Kako se zoveš?")
        watch.agent_state("listening")
        self.assertEqual(self.clock.waits, [])
        watch.user_state("listening")
        self.assertEqual([w[0] for w in self.clock.pending], [self.DELAY])


class OffTests(_WatchCase):
    def test_v13_ac_3_with_the_delay_off_nothing_is_ever_scheduled(self):
        watch = self.make(None)
        watch.reply("Kako se zoveš?")
        watch.agent_state("listening")
        watch.user_state("listening")
        watch.user_state("away")
        watch.agent_state("speaking")
        watch.agent_state("listening")
        watch.user_state("speaking")
        watch.user_state("listening")
        watch.learner_turn()
        watch.reply("Jesi li Ana ili Maja?")
        watch.agent_state("listening")
        self.assertEqual(self.clock.waits, [])
        self.assertEqual(self.fired, [])


# ---------------------------------------------------------------- AC-4
class OnceTests(_WatchCase):
    def nudged(self):
        watch = self.make()
        watch.reply("Kako se zoveš?")
        watch.agent_state("listening")
        watch.user_state("listening")
        self.clock.fire()
        self.assertEqual(self.fired, [1])
        return watch

    def test_v13_ac_4_the_nudge_reply_schedules_no_further_wait(self):
        watch = self.nudged()
        count = len(self.clock.waits)
        watch.reply("Jesi li Ana ili Maja?")
        self.assertEqual(len(self.clock.pending), 0)
        self.assertEqual(len(self.clock.waits), count)

    def test_v13_ac_4_no_wait_follows_the_nudge_through_the_state_cycle(self):
        watch = self.nudged()
        count = len(self.clock.waits)
        watch.agent_state("thinking")
        watch.agent_state("speaking")
        watch.reply("Jesi li Ana ili Maja?")
        watch.agent_state("listening")
        watch.user_state("away")
        watch.user_state("listening")
        self.assertEqual(len(self.clock.waits), count)
        self.assertEqual(self.clock.pending, [])

    def test_v13_ac_4_after_a_learner_turn_and_a_new_question_it_waits_again(self):
        watch = self.nudged()
        watch.agent_state("speaking")
        watch.reply("Jesi li Ana ili Maja?")
        watch.agent_state("listening")
        count = len(self.clock.waits)
        watch.user_state("speaking")
        watch.learner_turn()
        watch.user_state("listening")
        watch.agent_state("thinking")
        watch.agent_state("speaking")
        watch.reply("Drago mi je. Odakle si?")
        watch.agent_state("listening")
        self.assertEqual(len(self.clock.waits), count + 1)
        self.assertEqual([w[0] for w in self.clock.pending], [self.DELAY])
        self.clock.fire()
        self.assertEqual(self.fired, [1, 1])


# ---------------------------------------------------------------- AC-5, AC-7
class InstructionsTests(unittest.TestCase):
    def test_v13_ac_5_the_instructions_carry_the_required_words(self):
        sn = _sn()
        text = sn.nudge_instructions(8.0)
        for needle in (
            "8",
            "znak da učenik ne razumije",
            "ljestvic",
            "bosansk",
            "od riječi do riječi",
        ):
            self.assertIn(needle, text)
        self.assertNotIn("[[en:", text)

    def test_v13_ac_5_the_instructions_name_the_pause(self):
        sn = _sn()
        self.assertIn("12", sn.nudge_instructions(12.0))


class PurityTests(unittest.TestCase):
    def test_v13_ac_5_importing_needs_no_env_and_loads_no_livekit(self):
        code = (
            "import sys; sys.path.insert(0, sys.argv[1]); "
            "import silence_nudge; "
            "bad = [m for m in sys.modules if m == 'livekit' or m.startswith('livekit.')]; "
            "print(bad); sys.exit(1 if bad else 0)"
        )
        result = subprocess.run(
            [sys.executable, "-I", "-c", code, _PKG_DIR],
            cwd=_PKG_DIR,
            env={},
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class NudgeCallTests(unittest.TestCase):
    def test_v13_ac_7_the_callback_calls_generate_reply_with_only_instructions(self):
        sn = _sn()
        generate_reply = mock.Mock()
        callback = sn.nudge_callback(generate_reply, 8.0)
        callback()
        generate_reply.assert_called_once_with(
            instructions=sn.nudge_instructions(8.0)
        )

    def test_v13_ac_7_a_runtime_error_is_caught_and_logged(self):
        sn = _sn()
        generate_reply = mock.Mock(
            side_effect=RuntimeError(
                "AgentSession is closing, cannot use generate_reply()"
            )
        )
        callback = sn.nudge_callback(generate_reply, 8.0)
        with self.assertLogs(level="ERROR") as logs:
            self.assertIsNone(callback())
        generate_reply.assert_called_once()
        self.assertTrue(any("closing" in line for line in logs.output), logs.output)


# ---------------------------------------------------------------- slice 2
class OtherStateCancelsTests(_WatchCase):
    def start(self):
        watch = self.make()
        watch.reply("Kako se zoveš?")
        watch.agent_state("listening")
        watch.user_state("listening")
        self.assertEqual(len(self.clock.pending), 1)
        return watch

    def test_v13_ac_3_any_other_agent_state_cancels_the_wait(self):
        for state in ("idle", "initializing"):
            watch = self.start()
            handle = self.clock.waits[-1][2]
            count = len(self.clock.waits)
            watch.agent_state(state)
            self.assertTrue(handle.cancelled, state)
            self.assertEqual(self.clock.pending, [], state)
            self.assertEqual(len(self.clock.waits), count, state)
            self.assertEqual(self.fired, [], state)
            watch.agent_state("listening")
            self.assertEqual(len(self.clock.waits), count + 1, state)
            self.assertEqual(
                [w[0] for w in self.clock.pending], [self.DELAY], state
            )


class ReplyWithoutQuestionCancelsTests(_WatchCase):
    def test_v13_ac_2_a_reply_without_a_question_cancels_the_wait(self):
        for text in ("Bravo! Tako je.", "Dobro. [[en: Is that right?]]"):
            watch = self.make()
            watch.reply("Kako se zoveš?")
            watch.agent_state("listening")
            watch.user_state("listening")
            self.assertEqual(len(self.clock.pending), 1, text)
            handle = self.clock.waits[-1][2]
            count = len(self.clock.waits)
            watch.reply(text)
            self.assertTrue(handle.cancelled, text)
            self.assertEqual(self.clock.pending, [], text)
            self.assertEqual(len(self.clock.waits), count, text)
            self.assertEqual(self.fired, [], text)


if __name__ == "__main__":
    unittest.main()
