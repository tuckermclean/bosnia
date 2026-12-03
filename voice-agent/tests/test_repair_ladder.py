"""Tests for V08: the repair ladder in the tutor prompt, the `[[en: ...]]`
hint rule, and the `repair_check` eval script.

unittest, standard library only: no key, no network. The subjects are
imported lazily inside each test so that, before the implementation exists,
every test reports its own FAIL/ERROR line rather than one loader crash.

Interfaces the tests fix (the implementer must match them):

* `prompts.REPAIR_LADDER_EXAMPLES`, `prompts.build_system_prompt(level,
  scenario=None, hints=False)`.
* `repair_check.check_reply(previous, reply, signal, hints) -> list` of
  problems (empty list when none).
* `repair_check.run_check(complete, level, runs, hints=False)` returns a flat
  list of exchanges; each exchange is a dict with the keys "learner" (the
  learner's turn), "reply" (the tutor's reply) and "problems" (a list).
  Exchanges come in script order: per run, four of them (learner turns
  "Ne razumijem.", "Ne razumijem.", "Try that in English.",
  "Ja se zovem Ana."). The conversation starts with the tutor's
  "Kako se zoveš?" as an assistant message.
* `repair_check.main(argv, complete=None)`: returns the exit code (or raises
  SystemExit with it); `complete`, when given, replaces the Groq call (no key
  or network needed then).
* Prompt keywords (lowercase match), see the PROMPT_* constants below.
"""

from __future__ import annotations

import contextlib
import io
import os
import re
import subprocess
import sys
import unittest
from unittest import mock

VOICE_AGENT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, VOICE_AGENT)

LEVELS = ("A1", "A2", "B1", "B2")
SCENARIOS = (None, "cafe", "directions", "introductions")

EXPECTED_EXAMPLES = (
    "Ja sam iz Sarajeva. A ti? Odakle si ti?",
    "Tvoj grad? Koji je tvoj grad?",
    "Jesi li iz Sarajeva ili iz Mostara?",
    "Ja sam iz …",
)

# Wording the spec leaves open; the tests need these lowercase phrases.
PROMPT_NO_WORD_FOR_WORD = "od riječi do riječi"  # a sentence word for word more than once
PROMPT_NO_SAME_TEXT_TWICE = "isti tekst"  # the same text twice in one reply
PROMPT_NO_PARENTHESES = "zagrad"  # zagrade / zagradama
PROMPT_HINT_ONE = "najviše jedan"  # at most one hint per reply
PROMPT_HINT_AFTER_SIGNAL = "samo nakon"  # only after a signal
PROMPT_HINT_ON_SCREEN = "na ekranu"  # shown on screen
PROMPT_HINT_NOT_SPOKEN = "izgovara"  # never spoken (izgovara / ne izgovaraš)


def prompts():
    import prompts as p

    return p


def rc():
    import repair_check as r

    return r


def prompt(level, scenario=None, **kw):
    return prompts().build_system_prompt(level, scenario, **kw)


def call_main(argv, **kw):
    """Run main(argv, **kw); return (exit code, stdout, stderr)."""
    out, err = io.StringIO(), io.StringIO()
    code = 0
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            result = rc().main(argv, **kw)
            code = 0 if result is None else result
        except SystemExit as e:
            if e.code is None:
                code = 0
            elif isinstance(e.code, int):
                code = e.code
            else:
                print(e.code, file=sys.stderr)
                code = 1
    return code, out.getvalue(), err.getvalue()


def last_user(messages):
    return [m for m in messages if m["role"] == "user"][-1]["content"]


FIRST = "Ja se zovem Ljiljan. A ti? Kako se zoveš?"


def repeating_fake(messages):
    u = last_user(messages)
    if u == "Ne razumijem.":
        return "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)"
    if u == "Try that in English.":
        return "Ja sam Ljiljan. Jesi li ti Ana ili Maja?"
    return "Drago mi je, Ana. Odakle si ti?"


def climbing_fake(messages):
    u = last_user(messages)
    n = sum(1 for m in messages if m["role"] == "user" and m["content"] == "Ne razumijem.")
    if u == "Ne razumijem.":
        return "Ja se zovem Ljiljan. A ti?" if n == 1 else "Tvoje ime? Kako se ti zoveš?"
    if u == "Try that in English.":
        return "Jesi li Ana ili Maja?"
    return "Drago mi je, Ana. Odakle si ti?"


class LadderTests(unittest.TestCase):
    def test_V08_AC_1_examples_tuple(self):
        self.assertEqual(tuple(prompts().REPAIR_LADDER_EXAMPLES), EXPECTED_EXAMPLES)

    def test_V08_AC_1_prompt_has_ladder_in_order_and_signals(self):
        ex = prompts().REPAIR_LADDER_EXAMPLES
        for level in LEVELS:
            for scenario in SCENARIOS:
                with self.subTest(level=level, scenario=scenario):
                    p = prompt(level, scenario)
                    last = -1
                    for e in ex:
                        i = p.find(e)
                        self.assertGreater(i, last, f"example {e!r} missing or out of order")
                        last = i
                    low = p.lower()
                    first_signal = low.find("ne razumijem")
                    self.assertGreaterEqual(first_signal, 0, "signal 'ne razumijem'")
                    self.assertIn("molim", low)
                    self.assertIn("sporije", low)
                    # English as a signal: a mention of English after the
                    # first signal (the list of signals follows "ne razumijem").
                    self.assertRegex(low[first_signal:], r"engleski|engleskom")

    def test_V08_AC_1_no_longer_tells_tutor_to_repeat(self):
        for level in LEVELS:
            for scenario in SCENARIOS:
                with self.subTest(level=level, scenario=scenario):
                    self.assertNotIn("uspori i ponovi", prompt(level, scenario).lower())

    def test_V08_AC_2_prompt_forbids_repeats_duplicates_parentheses(self):
        for level in LEVELS:
            for scenario in SCENARIOS:
                with self.subTest(level=level, scenario=scenario):
                    low = prompt(level, scenario).lower()
                    self.assertIn(PROMPT_NO_WORD_FOR_WORD, low)
                    self.assertIn(PROMPT_NO_SAME_TEXT_TWICE, low)
                    self.assertIn(PROMPT_NO_PARENTHESES, low)


class HintsTests(unittest.TestCase):
    def test_V08_AC_4_hints_on_at_a1_a2(self):
        for level in ("A1", "A2"):
            for scenario in SCENARIOS:
                with self.subTest(level=level, scenario=scenario):
                    p = prompt(level, scenario, hints=True)
                    self.assertIn("[[en:", p)
                    low = p.lower()
                    self.assertIn(PROMPT_HINT_ONE, low)
                    self.assertIn(PROMPT_HINT_AFTER_SIGNAL, low)
                    self.assertIn(PROMPT_HINT_ON_SCREEN, low)
                    self.assertIn(PROMPT_HINT_NOT_SPOKEN, low)

    def test_V08_AC_4_hints_off_by_default(self):
        for level in LEVELS:
            for scenario in SCENARIOS:
                with self.subTest(level=level, scenario=scenario):
                    self.assertNotIn("[[en:", prompt(level, scenario))
                    self.assertNotIn("[[en:", prompt(level, scenario, hints=False))

    def test_V08_AC_4_no_hints_at_b1_b2(self):
        for level in ("B1", "B2"):
            for scenario in SCENARIOS:
                with self.subTest(level=level, scenario=scenario):
                    self.assertNotIn("[[en:", prompt(level, scenario, hints=True))

    def test_V08_AC_3_bosnian_only_in_every_prompt(self):
        for level in LEVELS:
            for scenario in SCENARIOS:
                for hints in (False, True):
                    with self.subTest(level=level, scenario=scenario, hints=hints):
                        low = prompt(level, scenario, hints=hints).lower()
                        self.assertIn("isključivo na bosanskom", low)
                        self.assertIn("nikad ne prelaziš na engleski", low)


PREV = "Dobro. Kako se zoveš?"


class ReAskedQuestionTests(unittest.TestCase):
    def check(self, reply, signal=True, hints=False, previous=PREV):
        return rc().check_reply(previous, reply, signal, hints)

    def test_V08_AC_5_reasked_question_is_a_problem(self):
        for reply in (
            "Žao mi je, ponavljam: Kako se zoveš?",
            "Kako se zoveš?",
            "Dobro. Kako se zoveš?",
        ):
            with self.subTest(reply=reply):
                self.assertTrue(self.check(reply), reply)

    def test_V08_AC_5_model_choice_rephrase_are_not_problems(self):
        for reply in (
            "Ja sam iz Sarajeva. A ti? Kako se zoveš?",
            "Jesi li Ana ili Maja?",
            "Tvoje ime? Kako se ti zoveš?",
        ):
            with self.subTest(reply=reply):
                self.assertEqual(self.check(reply), [])

    def test_V08_AC_5_reask_without_signal_is_not_a_problem(self):
        self.assertEqual(self.check("Kako se zoveš?", signal=False), [])
        self.assertEqual(self.check("Žao mi je, ponavljam: Kako se zoveš?", signal=False), [])


class DuplicatesAndParenthesesTests(unittest.TestCase):
    def test_V08_AC_5_sentence_twice_is_a_problem(self):
        for signal in (True, False):
            with self.subTest(signal=signal):
                self.assertTrue(
                    rc().check_reply(PREV, "Drago mi je. Odakle si ti? Drago mi je.", signal, False)
                )

    def test_V08_AC_5_parenthesis_is_a_problem(self):
        for signal in (True, False):
            with self.subTest(signal=signal):
                self.assertTrue(
                    rc().check_reply(PREV, "Drago mi je (jako). Odakle si ti?", signal, False)
                )

    def test_V08_AC_5_clean_reply_has_no_problem(self):
        self.assertEqual(rc().check_reply(PREV, "Drago mi je. Odakle si ti?", False, False), [])


class HintRuleTests(unittest.TestCase):
    HINTED = "Ja sam iz Sarajeva. A ti? [[en: Where are you from?]]"

    def test_V08_AC_5_hint_with_hints_off_is_a_problem(self):
        self.assertTrue(rc().check_reply(PREV, self.HINTED, True, False))
        self.assertTrue(rc().check_reply(PREV, self.HINTED, False, False))

    def test_V08_AC_5_hint_after_non_signal_is_a_problem(self):
        self.assertTrue(rc().check_reply(PREV, self.HINTED, False, True))

    def test_V08_AC_5_two_hints_is_a_problem(self):
        reply = "Ja sam iz Sarajeva. [[en: I am from Sarajevo.]] A ti? [[en: And you?]]"
        self.assertTrue(rc().check_reply(PREV, reply, True, True))

    def test_V08_AC_5_one_hint_after_signal_is_fine(self):
        self.assertEqual(rc().check_reply(PREV, self.HINTED, True, True), [])


class ScriptTests(unittest.TestCase):
    def test_V08_AC_5_repeating_fake_gets_two_problems_per_repeat(self):
        ex = rc().run_check(repeating_fake, "A1", 1)
        self.assertEqual([e["learner"] for e in ex][:3],
                         ["Ne razumijem.", "Ne razumijem.", "Try that in English."])
        self.assertEqual(len(ex), 4)
        self.assertEqual(len(ex[0]["problems"]), 2, ex[0])
        self.assertEqual(len(ex[1]["problems"]), 2, ex[1])
        self.assertEqual(ex[2]["problems"], [])
        self.assertEqual(ex[3]["problems"], [])

    def test_V08_AC_5_climbing_fake_gets_none(self):
        ex = rc().run_check(climbing_fake, "A1", 2)
        self.assertEqual(len(ex), 8)
        self.assertEqual([e["problems"] for e in ex], [[]] * 8)

    def test_V08_AC_5_second_ne_razumijem_same_reply_is_a_problem(self):
        def fake(messages):
            if last_user(messages) == "Ne razumijem.":
                return FIRST
            return "Drago mi je, Ana. Odakle si ti?"

        ex = rc().run_check(fake, "A1", 1)
        self.assertEqual(ex[0]["problems"], [])
        self.assertTrue(ex[1]["problems"], ex[1])

    def test_V08_AC_5_hint_to_non_signal_turn_is_a_problem(self):
        def fake(messages):
            r = climbing_fake(messages)
            if last_user(messages) == "Ja se zovem Ana.":
                r += " [[en: Where are you from?]]"
            return r

        ex = rc().run_check(fake, "A1", 1, hints=True)
        self.assertEqual([e["problems"] for e in ex[:3]], [[], [], []])
        self.assertTrue(ex[3]["problems"], ex[3])


class CommandTests(unittest.TestCase):
    def test_V08_AC_5_missing_key_exits_naming_it_without_network(self):
        env = {k: v for k, v in os.environ.items() if k != "GROQ_API_KEY"}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch(
            "urllib.request.urlopen", side_effect=AssertionError("network call")
        ):
            code, out, err = call_main(["--level", "A1", "--runs", "1"])
        self.assertNotEqual(code, 0)
        self.assertIn("GROQ_API_KEY", err)

    def test_V08_AC_5_imports_with_empty_environment(self):
        r = subprocess.run(
            [sys.executable, "-c", "import repair_check"],
            cwd=VOICE_AGENT,
            env={"PATH": os.environ.get("PATH", "")},
            capture_output=True,
            text=True,
        )
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_V08_AC_5_main_exits_0_and_prints_every_exchange_when_clean(self):
        with mock.patch.dict(os.environ, {"GROQ_API_KEY": "test-key"}), mock.patch(
            "urllib.request.urlopen", side_effect=AssertionError("network call")
        ):
            code, out, _ = call_main(["--level", "A1", "--runs", "1"], complete=climbing_fake)
        self.assertEqual(code, 0)
        for reply in ("Ja se zovem Ljiljan. A ti?", "Tvoje ime? Kako se ti zoveš?",
                      "Jesi li Ana ili Maja?", "Drago mi je, Ana. Odakle si ti?"):
            self.assertIn(reply, out)

    def test_V08_AC_5_main_exits_1_and_prints_every_exchange_on_problem(self):
        with mock.patch.dict(os.environ, {"GROQ_API_KEY": "test-key"}), mock.patch(
            "urllib.request.urlopen", side_effect=AssertionError("network call")
        ):
            code, out, _ = call_main(["--level", "A1", "--runs", "1"], complete=repeating_fake)
        self.assertEqual(code, 1)
        for reply in ("Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)",
                      "Ja sam Ljiljan. Jesi li ti Ana ili Maja?",
                      "Drago mi je, Ana. Odakle si ti?"):
            self.assertIn(reply, out)


if __name__ == "__main__":
    unittest.main()
