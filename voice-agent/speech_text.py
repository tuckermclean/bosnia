"""Clean the tutor's reply before it is spoken or shown (V09).

A pure, streaming text cleaner. Standard library only: importing this module
needs no environment variable and no LiveKit package.

From each reply it removes:

* marked hints ``[[en: ...]]``, whose text is collected (trimmed, in order); an
  unclosed marker at the end of a reply is removed and its text collected;
* markdown: emphasis (``**``, ``__``, ``*``, ``_``), heading marks (``#``), list
  markers at the start of a line (``-``, ``*``, a bullet, ``1.``) and backticks,
  keeping the words;
* parentheses: one whose text matches the end of the text before it (case,
  punctuation and spaces ignored) goes with its text; any other keeps its text
  without the brackets;
* a sentence that equals the sentence right before it;
* an English sentence outside a hint: at least two words, and at least half of
  its words, on ``ENGLISH_WORDS``, recorded in ``dropped_english``.

Runs of spaces are collapsed and the result is trimmed. Text arrives in chunks,
so ``ReplyCleaner`` lets text out only up to the last sentence end that is not
inside an open marker or parenthesis, and holds the rest. It keeps what it let
out, so a later parenthesis or repeated sentence can be compared with it. The
output for a reply is the same whatever the chunk boundaries, and
``clean_reply`` runs the same code (one push and a flush), so the two cannot
diverge.
"""

from __future__ import annotations

import re
from typing import NamedTuple

# Common English words. A word that is also a common Bosnian word is left out
# on purpose (one, same, ten, as, go, be, or, are, at, a, i, to, on, ne, da, je, se, ti, ja, mi, pa, sad, hotel, super,
# ok, no, so, do, me, let, most, more, fine, start, put, red, sit, van ...), so that a
# Bosnian sentence with a loanword is never taken for English.
ENGLISH_WORDS = frozenset("""
the and but if then than because of in by for from with about into over
under between through up down out off again further once is am was were
been being have has had having does did doing will would shall should can
could may might must it its he him his she her hers we us our ours they them
their theirs you your yours this that these those what which who whom whose
when where why how all any both each few other some such only own too
very just also not nor don't doesn't didn't isn't aren't wasn't weren't won't
wouldn't can't couldn't shouldn't haven't hasn't hadn't i'm i'll i've i'd
you're you'll you've you'd he's she's it's we're we'll we've they're they'll
they've that's what's who's where's how's there's here's let's
hello hi hey yes yeah please thank thanks sorry welcome bye goodbye good great
nice well okay morning evening night today tomorrow yesterday now here
there then always never sometimes often soon later
try say said speak speaking talk tell ask answer repeat listen hear
read write learn learning practice practise lesson word words sentence
sentences question questions mean means meaning translate translation
english language name names call called your
want need know think like love help give take make going come get got see
look find use used say show begin finish
please correct wrong right understand understood sure maybe
two three four five six seven eight nine first second third
little much many less lot lots big small new old long short
really actually probably already still even
my myself yourself himself herself ourselves themselves
people person man woman friend friends family
want wanted going gonna
let's yes
""".split())

_WORD_RE = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)*")
_MARKER_OPEN_RE = re.compile(r"\[\[\s*en\s*:", re.IGNORECASE)
_HINT_RE = re.compile(r"\[\[\s*en\s*:(.*?)\]\]", re.IGNORECASE | re.DOTALL)
_UNCLOSED_HINT_RE = re.compile(r"\[\[\s*en\s*:(.*)\Z", re.IGNORECASE | re.DOTALL)
_PAREN_RE = re.compile(r"\(([^()]*)\)")
_LIST_RE = re.compile(r"^[ \t]*(?:[-*•]|\d+\.)[ \t]+", re.MULTILINE)
_HEADING_RE = re.compile(r"^[ \t]*#+[ \t]*", re.MULTILINE)
_EMPHASIS_RE = re.compile(r"\*+|__+|(?<!\w)_|_(?!\w)|`+")
_SPACE_BEFORE_PUNCT_RE = re.compile(r"(?<=[^\W_])[ \t]+(?=[.,!?;:…])")
# A sentence end: end punctuation followed by whitespace, or a newline.
_BOUNDARY_RE = re.compile(r"[.!?…]+(?=\s)|(?=\n)")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?…])\s+")
_LINE_NUMBER_RE = re.compile(r"\n[ \t]*\d+\Z")


class CleanedReply(NamedTuple):
    """The result of cleaning one reply."""

    speech: str
    hints: list
    dropped_english: list


def _key(text: str) -> str:
    """Case, punctuation and spaces ignored."""
    return "".join(ch for ch in text.lower() if ch.isalnum())


def _is_english(sentence: str) -> bool:
    words = _WORD_RE.findall(sentence.lower().replace("’", "'"))
    if len(words) < 2:
        return False
    english = sum(1 for w in words if w in ENGLISH_WORDS)
    return english >= 2 and english * 2 >= len(words)


class ReplyCleaner:
    """Clean one reply from a stream of chunks.

    ``push(chunk)`` returns the cleaned text that may be let out now,
    ``flush()`` the rest at the end of the reply. ``hints`` and
    ``dropped_english`` grow as the reply is processed. Use one cleaner per
    reply.
    """

    def __init__(self) -> None:
        self.hints: list = []
        self.dropped_english: list = []
        self._buf = ""
        self._emitted = ""  # cleaned text let out so far
        self._prev_sentence = ""  # key of the sentence right before
        self._line_start = True  # the held text starts a line

    def push(self, chunk: str) -> str:
        self._buf += chunk
        cut = self._safe_cut()
        if cut <= 0:
            return ""
        segment, self._buf = self._buf[:cut], self._buf[cut:]
        return self._process(segment, final=False)

    def flush(self) -> str:
        segment, self._buf = self._buf, ""
        return self._process(segment, final=True)

    def _safe_cut(self) -> int:
        """Index of the last sentence end outside any marker or bracket."""
        buf = self._buf
        limit = len(buf)
        masked = list(buf)
        pos = 0
        for m in _HINT_RE.finditer(buf):
            for i in range(m.start(), m.end()):
                masked[i] = "\0"
            pos = m.end()
        open_marker = _MARKER_OPEN_RE.search(buf, pos)
        if open_marker is not None:
            limit = open_marker.start()
        # A "[" that may still become a marker.
        if limit == len(buf) and buf.endswith("["):
            limit -= 1
        masked = "".join(masked)
        depth_at = [0] * (limit + 1)
        depth = 0
        for i in range(limit):
            ch = masked[i]
            if ch == "(":
                depth += 1
            elif ch == ")" and depth:
                depth -= 1
            depth_at[i + 1] = depth
        cut = 0
        lead = "\n" if self._line_start else "x"
        for m in _BOUNDARY_RE.finditer(masked, 0, limit):
            if depth_at[m.end()]:
                continue  # inside a parenthesis
            if masked[m.start():m.end()].startswith(".") and _LINE_NUMBER_RE.search(
                lead + masked[:m.start()]
            ):
                continue  # "1." of a list marker
            cut = m.end()
        return cut

    def _process(self, segment: str, final: bool) -> str:
        line_start = self._line_start
        if segment:
            self._line_start = segment.endswith("\n")
        # 1. hints
        def take(m):
            self.hints.append(m.group(1).strip())
            return " "
        text = _HINT_RE.sub(take, segment)
        if final:
            text = _UNCLOSED_HINT_RE.sub(take, text)
        # 2. markdown
        text = ("\n" if line_start else "x") + text
        text = _LIST_RE.sub("", text)
        text = _HEADING_RE.sub("", text)
        text = text[1:]
        text = _EMPHASIS_RE.sub("", text)
        # 3. parentheses, compared with the cleaned text before them
        text = self._parentheses(text)
        text = text.replace("(", "").replace(")", "")
        while "[[" in text or "]]" in text:  # stray marker brackets
            text = text.replace("[[", "").replace("]]", "")
        text = _SPACE_BEFORE_PUNCT_RE.sub("", text)
        # 4. sentences: repeats and English
        kept = []
        for line in text.split("\n"):
            for sentence in _SENTENCE_SPLIT_RE.split(line):
                sentence = " ".join(sentence.split())
                if not sentence:
                    continue
                key = _key(sentence)
                if key and key == self._prev_sentence:
                    continue
                if key:
                    self._prev_sentence = key
                if _is_english(sentence):
                    self.dropped_english.append(sentence)
                    continue
                kept.append(sentence)
        out = " ".join(kept)
        if out and self._emitted:
            out = " " + out
        self._emitted += out
        return out

    def _parentheses(self, text: str) -> str:
        # Innermost pairs first, until no pair is left.
        while _PAREN_RE.search(text):
            text = self._paren_pass(text)
        return text

    def _paren_pass(self, text: str) -> str:
        result = ""
        pos = 0
        for m in _PAREN_RE.finditer(text):
            before = result + text[pos:m.start()]
            inner = m.group(1)
            if _key(inner) and _key(self._emitted + before).endswith(_key(inner)):
                result = before.rstrip()
            else:
                result = before + inner
            pos = m.end()
        return result + text[pos:]


def clean_reply(text: str) -> CleanedReply:
    """Clean a whole reply: the speech text, the hints, the dropped English."""
    cleaner = ReplyCleaner()
    speech = cleaner.push(text) + cleaner.flush()
    return CleanedReply(speech.strip(), cleaner.hints, cleaner.dropped_english)
