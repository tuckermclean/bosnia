"""Tests for session_options.py (V10-AC-1, V10-AC-2): the hints setting and the hint message.

Standard library only; no key, no network. The module is imported inside each
test, so a missing module is one error per test.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest

_PKG_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _so():
    if _PKG_DIR not in sys.path:
        sys.path.insert(0, _PKG_DIR)
    import session_options

    return session_options


def _decode(raw):
    return json.loads(raw.decode("utf-8"))


class HintsDefaultTests(unittest.TestCase):
    def test_v10_ac_1_default_is_on_at_a1(self):
        self.assertIs(_so().read_hints({}, "A1"), True)

    def test_v10_ac_1_default_is_off_from_a2_up(self):
        so = _so()
        for level in ("A2", "B1", "B2"):
            with self.subTest(level=level):
                self.assertIs(so.read_hints({}, level), False)

    def test_v10_ac_1_level_is_read_in_any_case_and_with_spaces(self):
        so = _so()
        for level in ("a1", " A1 ", "\ta1\n"):
            with self.subTest(level=level):
                self.assertIs(so.read_hints({}, level), True)
        for level in ("a2", " b1 ", "b2"):
            with self.subTest(level=level):
                self.assertIs(so.read_hints({}, level), False)


class HintsSettingTests(unittest.TestCase):
    def test_v10_ac_1_boolean_true_turns_hints_on_at_any_level(self):
        so = _so()
        for level in ("A1", "A2", "B1", "B2"):
            with self.subTest(level=level):
                self.assertIs(so.read_hints({"hints": True}, level), True)

    def test_v10_ac_1_boolean_false_turns_hints_off_at_any_level(self):
        so = _so()
        for level in ("A1", "A2", "B1", "B2"):
            with self.subTest(level=level):
                self.assertIs(so.read_hints({"hints": False}, level), False)

    def test_v10_ac_1_non_boolean_hints_is_ignored(self):
        so = _so()
        for value in ("yes", "true", "", 1, 0, 1.5, None, [], {}, ["x"]):
            with self.subTest(value=value):
                self.assertIs(so.read_hints({"hints": value}, "A1"), True)
                self.assertIs(so.read_hints({"hints": value}, "B1"), False)


class HintMessageTests(unittest.TestCase):
    def test_v10_ac_2_topic(self):
        self.assertEqual(_so().HINT_TOPIC, "lk.tutor.hint")

    def test_v10_ac_2_message_is_utf8_json_with_type_text_reply(self):
        raw = _so().hint_message("What's your name?", "Kako se zoveš?")
        self.assertIsInstance(raw, bytes)
        self.assertEqual(
            _decode(raw),
            {"type": "hint", "text": "What's your name?", "reply": "Kako se zoveš?"},
        )

    def test_v10_ac_2_bosnian_letters_are_kept_not_escaped(self):
        raw = _so().hint_message("Say: čćšđž", "Kako se zoveš? Šđčćž")
        self.assertIn("zoveš".encode("utf-8"), raw)
        self.assertIn("čćšđž".encode("utf-8"), raw)
        self.assertNotIn(b"\\u", raw)


class HintMessagesTests(unittest.TestCase):
    def test_v10_ac_2_one_message_for_one_hint(self):
        msgs = _so().hint_messages("**Kako** se zoveš? [[en: What's your name?]]")
        self.assertIsInstance(msgs, list)
        self.assertEqual(
            [_decode(m) for m in msgs],
            [{"type": "hint", "text": "What's your name?", "reply": "Kako se zoveš?"}],
        )
        self.assertIsInstance(msgs[0], bytes)

    def test_v10_ac_2_two_hints_give_two_messages_in_order(self):
        import speech_text

        text = "Dobar dan! [[en: Good day.]] Kako si? [[en: How are you?]]"
        reply = speech_text.clean_reply(text).speech
        self.assertTrue(reply)
        msgs = [_decode(m) for m in _so().hint_messages(text)]
        self.assertEqual(
            msgs,
            [
                {"type": "hint", "text": "Good day.", "reply": reply},
                {"type": "hint", "text": "How are you?", "reply": reply},
            ],
        )

    def test_v10_ac_2_reply_is_the_cleaned_speech_of_the_whole_text(self):
        import speech_text

        text = "**Zdravo** [[en: Hello]] kako si?"
        (msg,) = _so().hint_messages(text)
        self.assertEqual(_decode(msg)["reply"], speech_text.clean_reply(text).speech)
        self.assertNotIn("[[", _decode(msg)["reply"])
        self.assertNotIn("*", _decode(msg)["reply"])

    def test_v10_ac_2_no_hint_gives_no_message(self):
        so = _so()
        for text in ("Kako se zoveš?", "", "Dobar dan! Kako si?"):
            with self.subTest(text=text):
                self.assertEqual(so.hint_messages(text), [])

    def test_v10_ac_2_an_interrupted_replys_cleaned_text_gives_no_message(self):
        import speech_text

        cleaned = speech_text.clean_reply("**Kako** se zoveš? [[en: What's your name?]]").speech
        self.assertEqual(_so().hint_messages(cleaned), [])


class PurityTests(unittest.TestCase):
    def test_v10_ac_2_imports_with_no_env_var_and_no_livekit_package(self):
        code = (
            "import sys, importlib.abc\n"
            "class Block(importlib.abc.MetaPathFinder):\n"
            "    def find_spec(self, name, path=None, target=None):\n"
            "        if name == 'livekit' or name.startswith('livekit.'):\n"
            "            raise ImportError('livekit is blocked: ' + name)\n"
            "sys.meta_path.insert(0, Block())\n"
            "sys.path.insert(0, sys.argv[1])\n"
            "import session_options\n"
            "assert 'livekit' not in sys.modules\n"
            "assert session_options.HINT_TOPIC == 'lk.tutor.hint'\n"
            "print('imported')\n"
        )
        env = {}
        for key in ("SYSTEMROOT", "PATH"):
            if key in os.environ:
                env[key] = os.environ[key]
        proc = subprocess.run(
            [sys.executable, "-c", code, _PKG_DIR],
            env=env,
            cwd=_PKG_DIR,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("imported", proc.stdout)


if __name__ == "__main__":
    unittest.main()
