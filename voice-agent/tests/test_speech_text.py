"""Unit tests for speech_text (V09): the tutor's reply cleaner.

Runnable from voice-agent/ with:

    python -m unittest tests.test_speech_text

Standard library only, no key, no network, no LiveKit.

`speech_text` is imported per test (see `_st`), so that while the module does
not exist each test reports its own ERROR instead of the whole file crashing.

Streaming comparison. The spec says the cleaner's output for a reply is the
same whatever the chunk boundaries, and that the whole-reply result has runs
of spaces collapsed and is trimmed. A streaming cleaner emits pieces, and
what separates two pieces (a leading space on the next piece, or a trailing
one on the last) is its own business. So the streamed total (every push()
result followed by flush(), concatenated) is compared with `clean_reply(...)
.speech` after both are whitespace-normalised (runs of whitespace collapsed
to one space, trimmed). Words, marks and punctuation must match exactly; a
missing separator ("Dobro došli!Kako") still fails.
"""

from __future__ import annotations

import importlib
import os
import subprocess
import sys
import unittest

VOICE_AGENT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, VOICE_AGENT_DIR)


def _st():
    return importlib.import_module("speech_text")


def _norm(text):
    return " ".join(text.split())


MARKDOWN_MULTILINE = "# Naslov\n- jabuka\n- kruška\n1. prvo\n2. drugo"
MARKDOWN_WORDS = "Naslov jabuka kruška prvo drugo"

# (input, expected speech, expected hints)
PAREN_CASES = [
    (
        "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)",
        "Žao mi je, ponavljam: Kako se zoveš?",
        [],
    ),
    ("Ja sam Ana (ana).", "Ja sam Ana.", []),
    ("Ja sam Ana (iz Sarajeva).", "Ja sam Ana iz Sarajeva.", []),
]
MARKDOWN_CASES = [
    ("**Dobro** došli! _Kako_ si?", "Dobro došli! Kako si?", []),
]
HINT_CASES = [
    (
        "Kako se zoveš? [[en: What's your name?]]",
        "Kako se zoveš?",
        ["What's your name?"],
    ),
    (
        "Kako se zoveš? [[en: What's your name?]] Ja sam Ana. [[en: I am Ana.]]",
        "Kako se zoveš? Ja sam Ana.",
        ["What's your name?", "I am Ana."],
    ),
    ("Dobro. [[en: Good", "Dobro.", ["Good"]),
]
REPEAT_CASES = [
    ("Kako se zoveš? Kako se zoveš?", "Kako se zoveš?", []),
]
ENGLISH_CASES = [
    ("Try that in English. Kako se zoveš?", "Kako se zoveš?", [], "Try that in English."),
    ("Kako se zoveš? What's your name?", "Kako se zoveš?", [], "What's your name?"),
]
BOSNIAN_KEPT = [
    "Kako se zoveš?",
    "Ja sam Ana, a ti?",
    "Hotel je blizu.",
    "OK, dobro.",
    "Super, idemo dalje!",
    "To je on.",
]
EMPTY_CASES = [
    ("", "", []),
    ("[[en: Hello]]", "", ["Hello"]),
]

# Every whole-reply case with a fixed expected result.
ALL_CASES = (
    PAREN_CASES
    + MARKDOWN_CASES
    + HINT_CASES
    + REPEAT_CASES
    + [(t, s, h) for (t, s, h, _d) in ENGLISH_CASES]
    + [(t, t, []) for t in BOSNIAN_KEPT]
    + EMPTY_CASES
)


def _stream(st, chunks):
    """Feed chunks to a fresh ReplyCleaner; return (total speech, cleaner)."""
    rc = st.ReplyCleaner()
    out = []
    for c in chunks:
        out.append(rc.push(c))
    out.append(rc.flush())
    return "".join(out), rc


class WholeReplyTests(unittest.TestCase):
    def test_ac1_parentheses(self):
        st = _st()
        for text, speech, hints in PAREN_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)

    def test_ac1_emphasis_markers(self):
        st = _st()
        for text, speech, hints in MARKDOWN_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)

    def test_ac1_heading_and_list_marks_removed_words_kept(self):
        st = _st()
        r = st.clean_reply(MARKDOWN_MULTILINE)
        self.assertEqual(_norm(r.speech), MARKDOWN_WORDS)
        for mark in ("#", "- ", "1.", "2."):
            self.assertNotIn(mark, r.speech)

    def test_ac1_bullet_and_star_list_marks_removed(self):
        st = _st()
        r = st.clean_reply("* jedan\n• dva\n`tri`")
        self.assertEqual(_norm(r.speech), "jedan dva tri")
        for mark in ("*", "•", "`"):
            self.assertNotIn(mark, r.speech)

    def test_ac1_repeated_sentence(self):
        st = _st()
        for text, speech, hints in REPEAT_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)

    def test_ac2_hints_removed_and_collected_in_order(self):
        st = _st()
        for text, speech, hints in HINT_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)
                self.assertNotIn("[[", r.speech)
                self.assertNotIn("en:", r.speech)

    def test_ac2_empty_and_hint_only_replies_give_empty_speech(self):
        st = _st()
        for text, speech, hints in EMPTY_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)

    def test_ac3_english_sentence_removed_and_reported(self):
        st = _st()
        for text, speech, hints, dropped in ENGLISH_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)
                self.assertEqual(len(r.dropped_english), 1)
                self.assertIn(dropped, [_norm(d) for d in r.dropped_english])

    def test_ac3_bosnian_sentences_kept(self):
        st = _st()
        for text in BOSNIAN_KEPT:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, text)
                self.assertEqual(list(r.hints), [])
                self.assertEqual(list(r.dropped_english), [])


class StreamingTests(unittest.TestCase):
    def _check(self, st, text, speech, hints, chunks):
        total, rc = _stream(st, chunks)
        self.assertEqual(_norm(total), _norm(speech), f"chunks={chunks!r}")
        self.assertEqual(list(rc.hints), hints, f"chunks={chunks!r}")

    def test_ac4_every_two_chunk_split_matches_clean_reply(self):
        st = _st()
        for text, speech, hints in ALL_CASES:
            whole = st.clean_reply(text)
            self.assertEqual(whole.speech, speech)
            for i in range(len(text) + 1):
                with self.subTest(text=text, split=i):
                    self._check(st, text, whole.speech, list(whole.hints),
                                [text[:i], text[i:]])

    def test_ac4_one_character_at_a_time_matches_clean_reply(self):
        st = _st()
        for text, speech, hints in ALL_CASES:
            whole = st.clean_reply(text)
            with self.subTest(text=text):
                self._check(st, text, whole.speech, list(whole.hints), list(text))

    def test_ac4_markdown_lines_stream_like_whole_reply(self):
        st = _st()
        whole = st.clean_reply(MARKDOWN_MULTILINE)
        for i in range(len(MARKDOWN_MULTILINE) + 1):
            with self.subTest(split=i):
                total, _ = _stream(st, [MARKDOWN_MULTILINE[:i], MARKDOWN_MULTILINE[i:]])
                self.assertEqual(_norm(total), _norm(whole.speech))
        total, _ = _stream(st, list(MARKDOWN_MULTILINE))
        self.assertEqual(_norm(total), MARKDOWN_WORDS)

    def test_ac4_dropped_english_collected_when_streamed(self):
        st = _st()
        for text, _speech, _hints, dropped in ENGLISH_CASES:
            with self.subTest(text=text):
                _, rc = _stream(st, list(text))
                self.assertIn(dropped, [_norm(d) for d in rc.dropped_english])

    def test_ac4_finished_sentence_let_out_before_reply_ends(self):
        st = _st()
        rc = st.ReplyCleaner()
        out = rc.push("Dobro došli! Kako")
        self.assertIn("Dobro došli!", out)
        rest = rc.push(" si?") + rc.flush()
        self.assertEqual(_norm(out + rest), "Dobro došli! Kako si?")

    def test_ac4_open_hint_is_held_not_let_out(self):
        st = _st()
        rc = st.ReplyCleaner()
        out = rc.push("Dobro. [[en: Go")
        self.assertIn("Dobro.", out)
        self.assertNotIn("Go", out)
        self.assertNotIn("[[", out)
        out += rc.push("od") + rc.flush()
        self.assertEqual(_norm(out), "Dobro.")
        self.assertEqual(list(rc.hints), ["Good"])

    def test_ac4_parenthesis_compared_with_text_already_let_out(self):
        st = _st()
        rc = st.ReplyCleaner()
        out = rc.push("Kako se zoveš? ")
        out += rc.push("(Kako se")
        out += rc.push(" zoveš?)")
        out += rc.flush()
        self.assertEqual(_norm(out), "Kako se zoveš?")


class PurityTests(unittest.TestCase):
    def test_ac4_imports_with_no_env_var_and_no_livekit(self):
        code = (
            "import sys, importlib.abc\n"
            "sys.path.insert(0, sys.argv[1])\n"
            "class Block(importlib.abc.MetaPathFinder):\n"
            "    def find_spec(self, name, path=None, target=None):\n"
            "        if name == 'livekit' or name.startswith('livekit.'):\n"
            "            raise ImportError('livekit blocked: ' + name)\n"
            "sys.meta_path.insert(0, Block())\n"
            "import speech_text\n"
            "assert not any(m == 'livekit' or m.startswith('livekit.')"
            " for m in sys.modules), 'livekit was imported'\n"
            "assert speech_text.clean_reply('Dobro.').speech == 'Dobro.'\n"
        )
        proc = subprocess.run(
            [sys.executable, "-I", "-c", code, VOICE_AGENT_DIR],
            env={},
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)


# Second RED: hint and parenthesis spans, line-start marks, Bosnian words, spacing.
HINT_SPAN_CASES = [
    (
        "Ja sam Ana. [[en: I am Ana. And you?]] A ti?",
        "Ja sam Ana. A ti?",
        ["I am Ana. And you?"],
    ),
    (
        "Kako se zoveš? [[en: What's your name? Tell me.]]",
        "Kako se zoveš?",
        ["What's your name? Tell me."],
    ),
]
PAREN_SPAN_CASES = [
    ("Ja sam Ana (iz Sarajeva. Iz Bosne).", "Ja sam Ana iz Sarajeva. Iz Bosne.", []),
    ("Ja sam Ana (). Dobro.", "Ja sam Ana. Dobro.", []),
]
ORDINAL_CASES = [
    ("Odlično! 5. lekcija je gotova.", "Odlično! 5. lekcija je gotova.", []),
    ("Dobro. 3. mjesto je moje.", "Dobro. 3. mjesto je moje.", []),
]
BOSNIAN_WORD_CASES = [
    ("One su same.", "One su same.", []),
    ("Ten je lijep.", "Ten je lijep.", []),
]
SPACING_CASES = [
    ("Dobro [[en: Good]]. Kako si?", "Dobro. Kako si?", ["Good"]),
    ("Dobro.[[en: Good.]]Kako si?", "Dobro. Kako si?", ["Good."]),
    ("Zovem se Ana_Marija.", "Zovem se Ana_Marija.", []),
]
SECOND_CASES = HINT_SPAN_CASES + PAREN_SPAN_CASES + ORDINAL_CASES + BOSNIAN_WORD_CASES + SPACING_CASES
DASH_AFTER_SENTENCE = "Dobro. - Kako si?"


class SecondRedWholeTests(unittest.TestCase):
    def test_ac2_closed_hint_with_sentence_end_removed_whole(self):
        st = _st()
        for text, speech, hints in HINT_SPAN_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)
                self.assertEqual(list(r.dropped_english), [])

    def test_ac1_parenthesis_with_sentence_end_keeps_text_without_brackets(self):
        st = _st()
        for text, speech, hints in PAREN_SPAN_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)
                self.assertNotIn("(", r.speech)
                self.assertNotIn(")", r.speech)

    def test_ac1_list_marks_only_at_line_start(self):
        st = _st()
        for text, speech, hints in ORDINAL_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)

    def test_ac1_dash_after_sentence_keeps_words(self):
        st = _st()
        r = st.clean_reply(DASH_AFTER_SENTENCE)
        self.assertIn("Dobro.", r.speech)
        self.assertIn("Kako si?", r.speech)

    def test_ac3_common_bosnian_words_not_english(self):
        st = _st()
        for text, speech, hints in BOSNIAN_WORD_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.dropped_english), [])

    def test_ac1_spacing_around_removed_spans_and_underscore_in_word(self):
        st = _st()
        for text, speech, hints in SPACING_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(_norm(r.speech), speech)
                self.assertEqual(list(r.hints), hints)
        self.assertEqual(st.clean_reply("Dobro [[en: Good]]. Kako si?").speech,
                         "Dobro. Kako si?")
        self.assertEqual(st.clean_reply("Zovem se Ana_Marija.").speech,
                         "Zovem se Ana_Marija.")


class SecondRedStreamingTests(unittest.TestCase):
    def _check(self, st, whole, chunks):
        total, rc = _stream(st, chunks)
        self.assertEqual(_norm(total), _norm(whole.speech), f"chunks={chunks!r}")
        self.assertEqual(list(rc.hints), list(whole.hints), f"chunks={chunks!r}")

    def test_ac4_second_cases_every_two_chunk_split(self):
        st = _st()
        for text, speech, hints in SECOND_CASES:
            whole = st.clean_reply(text)
            with self.subTest(text=text, whole=True):
                self.assertEqual(_norm(whole.speech), speech)
            for i in range(len(text) + 1):
                with self.subTest(text=text, split=i):
                    self._check(st, whole, [text[:i], text[i:]])

    def test_ac4_second_cases_one_character_at_a_time(self):
        st = _st()
        for text, speech, hints in SECOND_CASES:
            whole = st.clean_reply(text)
            with self.subTest(text=text):
                self.assertEqual(_norm(whole.speech), speech)
                self._check(st, whole, list(text))

    def test_ac4_dash_after_sentence_streams_like_whole_reply(self):
        st = _st()
        text = DASH_AFTER_SENTENCE
        whole = st.clean_reply(text)
        for i in range(len(text) + 1):
            with self.subTest(split=i):
                self._check(st, whole, [text[:i], text[i:]])
        with self.subTest(split="chars"):
            self._check(st, whole, list(text))
        self.assertIn("Dobro.", whole.speech)
        self.assertIn("Kako si?", whole.speech)


MORE_FINE_START = ["More je more.", "Fine stvari i more.", "Start je fine."]
NESTED_PAREN_CASES = [
    ("Ja sam (iz (Mostara)). Dobro.", "Ja sam iz Mostara. Dobro."),
    ("Ja sam (iz (Mostara)).", "Ja sam iz Mostara."),
]
SPACE_BOUNDARY = "Da. ... Ne."


class ThirdRedTests(unittest.TestCase):
    def test_ac3_more_fine_start_are_bosnian(self):
        st = _st()
        for text in MORE_FINE_START:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, text)
                self.assertEqual(list(r.dropped_english), [])

    def test_ac1_nested_parentheses_lose_all_brackets(self):
        st = _st()
        for text, speech in NESTED_PAREN_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertNotIn("(", r.speech)
                self.assertNotIn(")", r.speech)
                self.assertEqual(_norm(r.speech), speech)

    def test_ac4_third_cases_stream_like_whole_reply(self):
        st = _st()
        texts = [SPACE_BOUNDARY] + [t for t, _ in NESTED_PAREN_CASES] + MORE_FINE_START
        for text in texts:
            whole = st.clean_reply(text)
            splits = [[text[:i], text[i:]] for i in range(len(text) + 1)]
            for chunks in splits + [list(text)]:
                with self.subTest(text=text, chunks=chunks):
                    total, rc = _stream(st, chunks)
                    self.assertEqual(_norm(total), _norm(whole.speech))
                    self.assertEqual(list(rc.hints), list(whole.hints))


PAREN_HISTORY_CASES = [
    ("Can you say Sarajevo? (Sarajevo)", ""),
    ("Can you say Sarajevo? (Sarajevo) Dobro je. Hvala.", "Dobro je. Hvala."),
]
PAREN_HISTORY_AMBIGUOUS = "Dobro. Try again. (dobro) Kako si? Ja sam dobro."
GLUED_PAREN = "Kako se zoveš? (Kako se zoveš?)Ja sam Ana. Hvala."
FOURTH_STREAM_TEXTS = (
    [t for t, _ in PAREN_HISTORY_CASES]
    + [PAREN_HISTORY_AMBIGUOUS, GLUED_PAREN,
       "[[en: Good.]] 5. lekcija je gotova. Bravo.",
       "* jedan\n\u2022 dva\n`tri`"]
)


class FourthRedTests(unittest.TestCase):
    def test_ac1_parenthesis_matched_against_text_before_it(self):
        st = _st()
        for text, speech in PAREN_HISTORY_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(_norm(r.speech), speech)
                self.assertEqual(list(r.dropped_english),
                                 ["Can you say Sarajevo?"])
        r = st.clean_reply(PAREN_HISTORY_AMBIGUOUS)
        self.assertNotIn("Try again.", r.speech)
        self.assertIn("Kako si? Ja sam dobro.", _norm(r.speech))

    def test_ac1_removed_parenthesis_does_not_glue_words(self):
        st = _st()
        r = st.clean_reply(GLUED_PAREN)
        self.assertNotIn("zoveš?Ja", r.speech)
        self.assertEqual(_norm(r.speech), "Kako se zoveš? Ja sam Ana. Hvala.")

    def test_ac4_fourth_cases_stream_like_whole_reply(self):
        st = _st()
        for text in FOURTH_STREAM_TEXTS:
            whole = st.clean_reply(text)
            splits = [[text[:i], text[i:]] for i in range(len(text) + 1)]
            for chunks in splits + [list(text)]:
                with self.subTest(text=text, chunks=chunks):
                    total, rc = _stream(st, chunks)
                    self.assertEqual(_norm(total), _norm(whole.speech))
                    self.assertEqual(list(rc.hints), list(whole.hints))
                    self.assertEqual(list(rc.dropped_english),
                                     list(whole.dropped_english))


# Fifth RED: closers (quotes, emphasis, backtick) between the end punctuation and
# the whitespace end a sentence; the words love, take, said, like are not English
# markers; a hint opener cut off at the very end of a reply is not spoken.
CLOSER_CASES = [
    ("**Bravo!** Sada probaj ovo.", "Bravo! Sada probaj ovo.", [], []),
    (
        "Ka\u017ee: \u201eKako se zove\u0161?\u201c Polako, bez \u017eurbe.",
        "Ka\u017ee: \u201eKako se zove\u0161?\u201c Polako, bez \u017eurbe.",
        [],
        [],
    ),
    (
        'Odli\u010dno! "Ja sam Ana." Now you try it.',
        'Odli\u010dno! "Ja sam Ana."',
        [],
        ["Now you try it."],
    ),
    (
        "Ka\u017ee se \u201eDobar dan.\u201c That is good day.",
        "Ka\u017ee se \u201eDobar dan.\u201c",
        [],
        ["That is good day."],
    ),
    (
        "Ka\u017ee se \u00bbDobar dan.\u00ab That is good day.",
        "Ka\u017ee se \u00bbDobar dan.\u00ab",
        [],
        ["That is good day."],
    ),
    (
        "Ka\u017ee se 'Dobar dan.' That is good day.",
        "Ka\u017ee se 'Dobar dan.'",
        [],
        ["That is good day."],
    ),
    (
        "Ka\u017ee se _Dobar dan._ That is good day.",
        "Ka\u017ee se Dobar dan.",
        [],
        ["That is good day."],
    ),
    (
        "Ka\u017ee se `Dobar dan.` That is good day.",
        "Ka\u017ee se Dobar dan.",
        [],
        ["That is good day."],
    ),
    (
        "**Kako se zove\u0161?** Kako se zove\u0161? Dobro.",
        "Kako se zove\u0161? Dobro.",
        [],
        [],
    ),
    (
        "Dobro. \u201eDobro.\u201c Kako si?",
        "Dobro. \u201eDobro.\u201c Kako si?",
        [],
        [],
    ),
]
LIKE_CASES = [
    "Hello, Like!",
    "Hi, Like!",
    "Hello, Said!",
    "Thanks, Take!",
    "Hello, Love!",
]
OPENER_CASES = [
    ("Dobro. [[en", "Dobro."),
    ("Dobro. [[en:", "Dobro."),
    ("Dobro. [[e", "Dobro."),
    ("Dobro. [[", "Dobro."),
    ("Dobro. [[en ", "Dobro."),
    ("Dobro. [[ en", "Dobro."),
]
FIFTH_STREAM_TEXTS = (
    [t for t, _s, _h, _d in CLOSER_CASES]
    + [t for t, _s in OPENER_CASES]
    + LIKE_CASES
)


class FifthRedClosersTests(unittest.TestCase):
    def test_ac1_ac3_closers_end_sentences_whole(self):
        st = _st()
        for text, speech, hints, dropped in CLOSER_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.hints), hints)
                self.assertEqual([_norm(d) for d in r.dropped_english], dropped)

    def test_ac4_closer_cases_stream_like_whole_reply(self):
        st = _st()
        for text, _s, _h, _d in CLOSER_CASES:
            whole = st.clean_reply(text)
            splits = [[text[:i], text[i:]] for i in range(len(text) + 1)]
            words = text.split(" ")
            by_word = [w + " " for w in words[:-1]] + words[-1:]
            for chunks in splits + [list(text), by_word]:
                with self.subTest(text=text, chunks=chunks):
                    total, rc = _stream(st, chunks)
                    self.assertEqual(_norm(total), _norm(whole.speech))
                    self.assertEqual(list(rc.hints), list(whole.hints))
                    self.assertEqual([_norm(d) for d in rc.dropped_english],
                                     [_norm(d) for d in whole.dropped_english])

    def test_ac4_bold_sentence_let_out_before_flush(self):
        st = _st()
        text = "**Bravo!** Sada probaj ovo."
        rc = st.ReplyCleaner()
        out = ""
        for piece in ["**Bravo!** ", "Sada ", "probaj ", "ovo."]:
            out += rc.push(piece)
        self.assertIn("Bravo!", out)
        self.assertNotIn("*", out)
        out += rc.flush()
        self.assertEqual(_norm(out), _norm(st.clean_reply(text).speech))

    def test_ac4_bold_sentence_let_out_with_prefix_before_flush(self):
        st = _st()
        rc = st.ReplyCleaner()
        out = rc.push("**Bravo!** Sada")
        self.assertIn("Bravo!", out)
        self.assertNotIn("*", out)
        out += rc.push(" probaj ovo.") + rc.flush()
        self.assertEqual(_norm(out), "Bravo! Sada probaj ovo.")

    def test_ac4_bold_sentence_let_out_one_char_at_a_time_before_flush(self):
        st = _st()
        rc = st.ReplyCleaner()
        out = ""
        for ch in "**Bravo!** Sada probaj ovo.":
            out += rc.push(ch)
            if "Bravo!" in out:
                break
        self.assertIn("Bravo!", out)

    def test_ac4_quoted_question_let_out_before_flush(self):
        st = _st()
        text = "Ka\u017ee: \u201eKako se zove\u0161?\u201c Polako, bez \u017eurbe."
        rc = st.ReplyCleaner()
        out = rc.push("Ka\u017ee: \u201eKako se zove\u0161?\u201c Polako")
        self.assertIn("Kako se zove\u0161?", out)
        out += rc.push(", bez \u017eurbe.") + rc.flush()
        self.assertEqual(_norm(out), _norm(st.clean_reply(text).speech))
        rc = st.ReplyCleaner()
        out = "".join(rc.push(w) for w in
                      ["Ka\u017ee: ", "\u201eKako ", "se ", "zove\u0161?\u201c ", "Polako, "])
        self.assertIn("Kako se zove\u0161?", out)

    def test_ac4_quoted_english_sentence_dropped_when_streamed(self):
        st = _st()
        text = 'Odli\u010dno! "Ja sam Ana." Now you try it.'
        rc = st.ReplyCleaner()
        out = rc.push(text[:-4]) + rc.push(text[-4:]) + rc.flush()
        self.assertEqual(_norm(out), 'Odli\u010dno! "Ja sam Ana."')
        self.assertEqual([_norm(d) for d in rc.dropped_english],
                         ["Now you try it."])


class FifthRedWordsTests(unittest.TestCase):
    def test_ac3_love_take_said_like_not_on_english_list(self):
        st = _st()
        words = getattr(st, "ENGLISH_WORDS", None)
        if words is None:
            self.skipTest("module exposes no English word list")
        for w in ("love", "take", "said", "like"):
            with self.subTest(word=w):
                self.assertNotIn(w, words)

    def test_ac3_sentences_with_love_take_said_like_are_kept(self):
        st = _st()
        for text in LIKE_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, text)
                self.assertEqual(list(r.dropped_english), [])


class FifthRedOpenerTests(unittest.TestCase):
    def test_ac2_cut_off_opener_at_end_is_not_spoken(self):
        st = _st()
        for text, speech in OPENER_CASES:
            with self.subTest(text=text):
                r = st.clean_reply(text)
                self.assertEqual(r.speech, speech)
                self.assertEqual(list(r.dropped_english), [])
        self.assertEqual(list(st.clean_reply("Dobro. [[en").hints), [])

    def test_ac4_cut_off_opener_is_not_spoken_when_streamed(self):
        st = _st()
        for text, speech in OPENER_CASES:
            for chunks in ([text], list(text),
                           [text[:-1], text[-1:]], [text[:7], text[7:]]):
                with self.subTest(text=text, chunks=chunks):
                    total, rc = _stream(st, chunks)
                    self.assertEqual(_norm(total), speech)
                    self.assertNotIn("[", total)

    def test_ac4_new_cases_every_two_chunk_split_and_by_char(self):
        st = _st()
        for text in LIKE_CASES + [t for t, _s in OPENER_CASES]:
            whole = st.clean_reply(text)
            splits = [[text[:i], text[i:]] for i in range(len(text) + 1)]
            for chunks in splits + [list(text)]:
                with self.subTest(text=text, chunks=chunks):
                    total, rc = _stream(st, chunks)
                    self.assertEqual(_norm(total), _norm(whole.speech))
                    self.assertEqual(list(rc.hints), list(whole.hints))


if __name__ == "__main__":
    unittest.main()
