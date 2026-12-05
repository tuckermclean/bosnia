"""Tests for V12: repair_check's live run (User-Agent, 429 retries, a failed
request reported as that exchange's error) and two more checks on the
tutor's reply (a repair step after a fine answer, the learner's name as the
tutor's).

unittest, standard library only: no key, no network. `urllib.request.urlopen`
is patched in every test that builds a Groq `complete`, and the waits go to a
recording fake `sleep`. `repair_check` is imported lazily inside each test so
that, before the implementation exists, every test reports its own FAIL/ERROR
line rather than one loader crash.
"""

from __future__ import annotations

import contextlib
import email.message
import io
import json
import os
import sys
import unittest
import urllib.error
from unittest import mock

VOICE_AGENT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, VOICE_AGENT)

KEY = "test-secret-key"
MODEL = "test-model"
MESSAGES = [{"role": "user", "content": "Zdravo"}]


def _headers(**kw):
    msg = email.message.Message()
    for name, value in kw.items():
        msg[name.replace("_", "-")] = value
    return msg


def _http_error(code, body="", headers=None):
    return urllib.error.HTTPError(
        "https://api.groq.com/openai/v1/chat/completions",
        code,
        "Error",
        headers if headers is not None else email.message.Message(),
        io.BytesIO(body.encode("utf-8")),
    )


def _e429(retry_after=None, name="retry-after"):
    h = email.message.Message()
    if retry_after is not None:
        h[name] = retry_after
    return _http_error(429, "rate limited", h)


class _Resp:
    def __init__(self, content):
        self._raw = json.dumps({"choices": [{"message": {"content": content}}]}).encode("utf-8")

    def read(self, *a):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _Net:
    """A fake urlopen: each call takes the next outcome (an exception to raise
    or a string to answer with as the 200's content) and records the request."""

    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.requests = []
        self.sleeps = []

    def urlopen(self, req, *args, **kwargs):
        self.requests.append(req)
        out = self.outcomes.pop(0)
        if isinstance(out, BaseException):
            raise out
        return _Resp(out)

    def sleep(self, seconds):
        self.sleeps.append(seconds)

    def complete(self, rc):
        return rc._groq_complete(MODEL, KEY, sleep=self.sleep)


def _run(outcomes):
    """Build a complete over a fake net and call it once.
    Returns (net, reply, error)."""
    import repair_check as rc

    net = _Net(outcomes)
    with mock.patch("urllib.request.urlopen", net.urlopen):
        complete = net.complete(rc)
        try:
            return net, complete(list(MESSAGES)), None
        except rc.GroqError as exc:
            return net, None, exc


class UserAgentTest(unittest.TestCase):
    def test_V12_AC_1_request_has_user_agent_bearer_key_and_json_body(self):
        net, reply, err = _run(["Zdravo, Ana."])
        self.assertIsNone(err)
        self.assertEqual(reply, "Zdravo, Ana.")
        self.assertEqual(len(net.requests), 1)
        import repair_check as rc

        req = net.requests[0]
        self.assertEqual(req.full_url, rc.GROQ_URL)
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertEqual(headers.get("user-agent"), "ljiljan-repair-check")
        self.assertEqual(headers.get("authorization"), "Bearer " + KEY)
        body = json.loads(req.data.decode("utf-8"))
        self.assertEqual(body["messages"], MESSAGES)


class RetryTest(unittest.TestCase):
    def test_V12_AC_2_retry_after_7_then_200(self):
        net, reply, err = _run([_e429("7"), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [7])
        self.assertEqual(len(net.requests), 2)

    def test_V12_AC_2_retry_after_header_read_without_regard_to_case(self):
        net, reply, err = _run([_e429("7", name="Retry-After"), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [7])

    def test_V12_AC_2_no_retry_after_waits_1_2_4(self):
        net, reply, err = _run([_e429(), _e429(), _e429(), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [1, 2, 4])
        self.assertEqual(len(net.requests), 4)

    def test_V12_AC_2_retry_after_600_waits_60(self):
        net, reply, err = _run([_e429("600"), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [60])

    def test_V12_AC_2_mixed_header_then_none_waits_7_2(self):
        net, reply, err = _run([_e429("7"), _e429(), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [7, 2])

    def test_V12_AC_2_mixed_none_7_abc_waits_1_7_4(self):
        net, reply, err = _run([_e429(), _e429("7", name="Retry-After"), _e429("abc"), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [1, 7, 4])

    def test_V12_AC_2_four_429s_raise_groqerror_naming_429(self):
        net, reply, err = _run([_e429(), _e429(), _e429(), _e429()])
        self.assertIsNotNone(err)
        self.assertIn("429", str(err))
        self.assertEqual(len(net.requests), 4)
        self.assertEqual(len(net.sleeps), 3)
        self.assertNotIn(KEY, str(err))


class OtherFailuresTest(unittest.TestCase):
    def test_V12_AC_3_403_raises_groqerror_after_one_request_no_wait(self):
        net, reply, err = _run([_http_error(403, "error code: 1010")])
        self.assertIsNotNone(err)
        self.assertEqual(len(net.requests), 1)
        self.assertEqual(net.sleeps, [])
        self.assertIn("403", str(err))
        self.assertIn("error code: 1010", str(err))
        self.assertNotIn(KEY, str(err))

    def test_V12_AC_3_500_message_holds_first_200_chars_of_body_only(self):
        net, reply, err = _run([_http_error(500, "x" * 200 + "TAIL")])
        self.assertIsNotNone(err)
        self.assertIn("500", str(err))
        self.assertIn("x" * 200, str(err))
        self.assertNotIn("TAIL", str(err))
        self.assertNotIn(KEY, str(err))

    def test_V12_AC_3_network_error_raises_groqerror(self):
        net, reply, err = _run([urllib.error.URLError("connection refused")])
        self.assertIsNotNone(err)
        self.assertNotIn(KEY, str(err))


def _fake_raising_at_second_call(rc):
    calls = []

    def fake(messages):
        calls.append(list(messages))
        n = len(calls)
        if n == 2:
            raise rc.GroqError("HTTP 429: too many requests")
        return f"Odgovor {n}."

    return fake, calls


class ReportedTest(unittest.TestCase):
    def test_V12_AC_3_run_check_records_groqerror_as_that_exchange(self):
        import repair_check as rc

        fake, calls = _fake_raising_at_second_call(rc)
        exchanges = rc.run_check(fake, "A1", 2)
        self.assertEqual(len(exchanges), 1 + 1 + 4)
        self.assertEqual(exchanges[0]["learner"], "Ne razumijem.")
        self.assertEqual(exchanges[0]["reply"], "Odgovor 1.")
        self.assertEqual(exchanges[1]["learner"], "Ne razumijem.")
        self.assertEqual(exchanges[1]["reply"], "")
        problems = exchanges[1]["problems"]
        self.assertEqual(len(problems), 1)
        self.assertTrue(problems[0].startswith("error: "))
        self.assertIn("HTTP 429: too many requests", problems[0])
        # the first run ends there; the second run plays its four exchanges
        self.assertEqual(
            [e["learner"] for e in exchanges[2:]],
            ["Ne razumijem.", "Ne razumijem.", "Try that in English.", "Ja se zovem Ana."],
        )
        self.assertEqual(len(calls), 2 + 4)

    def test_V12_AC_3_main_prints_the_error_exits_1_without_traceback(self):
        import repair_check as rc

        fake, _ = _fake_raising_at_second_call(rc)
        out, err = io.StringIO(), io.StringIO()
        code = None
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = rc.main(["--runs", "2"], complete=fake)
            except SystemExit as exc:
                code = exc.code
        text = out.getvalue() + err.getvalue()
        self.assertEqual(code, 1)
        self.assertIn("HTTP 429: too many requests", text)
        self.assertNotIn("Traceback", text)


class RepairStepTest(unittest.TestCase):
    PREV = "Kako se zoveš?"

    def test_V12_AC_4_sentence_starter_flagged_after_non_signal(self):
        import repair_check as rc

        self.assertTrue(rc.check_reply(self.PREV, "Ja sam iz … .", False, False))
        self.assertTrue(rc.check_reply(self.PREV, "Ja sam iz ... .", False, False))

    def test_V12_AC_4_closed_choice_flagged_after_non_signal(self):
        import repair_check as rc

        self.assertTrue(rc.check_reply(self.PREV, "Da li se zoveš Emir ili Lejla?", False, False))

    def test_V12_AC_4_neither_flagged_after_signal(self):
        import repair_check as rc

        self.assertEqual(
            rc.check_reply(self.PREV, "Jesi li iz Sarajeva ili iz Mostara?", True, False), []
        )
        self.assertEqual(rc.check_reply(self.PREV, "Ja sam iz …", True, False), [])

    def test_V12_AC_4_plain_reply_clean_after_non_signal(self):
        import repair_check as rc

        self.assertEqual(
            rc.check_reply(self.PREV, "Drago mi je, Ana. Odakle si ti?", False, False), []
        )

    def test_V12_AC_4_run_check_flags_starter_after_ja_se_zovem_ana(self):
        import repair_check as rc

        def fake(messages):
            if messages[-1]["content"] == "Ja se zovem Ana.":
                return "Ja sam iz … ."
            return f"Reply {len(messages)}."

        exchanges = rc.run_check(fake, "A1", 1)
        self.assertEqual(len(exchanges), 4)
        self.assertEqual(exchanges[3]["learner"], "Ja se zovem Ana.")
        self.assertTrue(exchanges[3]["problems"])


class LearnerNameTest(unittest.TestCase):
    PREV = "Kako se zoveš?"

    def test_V12_AC_6_tutor_claiming_the_name_is_flagged_either_signal(self):
        import repair_check as rc

        for reply in (
            "Ja sam Ana. A ti? Kako se zoveš?",
            "Ja se zovem Ana.",
            "Zovem se Ana, a ti?",
        ):
            for signal in (True, False):
                with self.subTest(reply=reply, signal=signal):
                    self.assertTrue(rc.check_reply(self.PREV, reply, signal, False))

    def test_V12_AC_6_addressing_or_naming_the_learner_is_not_flagged(self):
        import repair_check as rc

        for reply in (
            "Drago mi je, Ana. Odakle si ti?",
            "Ja sam Ljiljan. A ti?",
            "Ja sam Anamarija.",
        ):
            for signal in (True, False):
                with self.subTest(reply=reply, signal=signal):
                    self.assertEqual(rc.check_reply(self.PREV, reply, signal, False), [])
        # a closed choice is a repair-step problem after a non-signal, so only after a signal
        self.assertEqual(rc.check_reply(self.PREV, "Jesi li Ana ili Maja?", True, False), [])

    def test_V12_AC_6_run_check_flags_the_name_on_the_first_exchange(self):
        import repair_check as rc

        calls = []

        def fake(messages):
            calls.append(1)
            if len(calls) == 1:
                return "Ja sam Ana. A ti? Kako se zoveš?"
            return f"Reply {len(calls)}."

        exchanges = rc.run_check(fake, "A1", 1)
        self.assertEqual(exchanges[0]["learner"], "Ne razumijem.")
        self.assertTrue(exchanges[0]["problems"])


class MoreRetryTest(unittest.TestCase):
    def test_V12_AC_2_fractional_retry_after_is_a_number(self):
        net, reply, err = _run([_e429("1.5"), "ok"])
        self.assertIsNone(err)
        self.assertEqual(reply, "ok")
        self.assertEqual(net.sleeps, [1.5])

    def test_V12_AC_2_AC_3_unusable_retry_after_does_not_crash(self):
        import math

        for value in ("-5", "nan"):
            with self.subTest(retry_after=value):
                net, reply, err = _run([_e429(value), "ok"])
                self.assertIsNone(err)
                self.assertEqual(reply, "ok")
                self.assertEqual(len(net.sleeps), 1)
                for wait in net.sleeps:
                    self.assertTrue(math.isfinite(wait))
                    self.assertGreaterEqual(wait, 0)
                    self.assertLessEqual(wait, 60)


class MoreFailuresTest(unittest.TestCase):
    def test_V12_AC_3_message_holds_exactly_the_first_200_characters(self):
        net, reply, err = _run([_http_error(500, "x" * 200 + "§" + "TAIL")])
        self.assertIsNotNone(err)
        self.assertIn("x" * 200, str(err))
        self.assertNotIn("§", str(err))
        self.assertNotIn("TAIL", str(err))

    def test_V12_AC_3_other_exceptions_are_not_caught(self):
        import repair_check as rc

        calls = []

        def fake(messages):
            calls.append(1)
            if len(calls) == 2:
                raise RuntimeError("boom")
            return "Odgovor."

        with self.assertRaises(RuntimeError):
            rc.run_check(fake, "A1", 2)


class MoreRepairStepTest(unittest.TestCase):
    PREV = "Kako se zoveš?"

    def test_V12_AC_4_ellipsis_inside_a_marked_hint_is_not_a_problem(self):
        import repair_check as rc

        plain = rc.check_reply(
            self.PREV, "Drago mi je. Odakle si ti? [[en: I am from Sarajevo.]]", False, True
        )
        for dots in ("…", "..."):
            with self.subTest(dots=dots):
                got = rc.check_reply(
                    self.PREV, f"Drago mi je. Odakle si ti? [[en: I am from {dots}]]", False, True
                )
                self.assertEqual(got, plain)

    def test_V12_AC_4_ili_counts_only_in_a_question(self):
        import repair_check as rc

        self.assertEqual(
            rc.check_reply(self.PREV, "Kafa ili čaj, svejedno mi je.", False, False), []
        )

    def test_V12_AC_4_ili_counts_only_as_a_whole_word(self):
        import repair_check as rc

        self.assertEqual(rc.check_reply(self.PREV, "Jesi li iz Ilidže?", False, False), [])


if __name__ == "__main__":
    unittest.main()
