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
inside a marker or parenthesis, and holds the rest. It cuts the reply at every
such sentence end, each decided by the text up to it and one character after,
and cleans the pieces in order, so the pieces, and the output, are the same
whatever the chunk boundaries. It keeps the cleaned text it has seen (before
the sentence filters), so a later parenthesis can be compared with it, and the
last sentence, so a repeat can be dropped. ``clean_reply`` runs the same code
(one push and a flush).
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
try say speak speaking talk tell ask answer repeat listen hear
read write learn learning practice practise lesson word words sentence
sentences question questions mean means meaning translate translation
english language name names call called your
want need know think help give make going come get got see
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
# A marker opener. Its spaces never include a newline, so an opener can never
# straddle a sentence end: whether a sentence end is inside a marker is known
# from the text up to it.
_OPEN = r"\[\[[ \t]*en[ \t]*:"
_MARKER_OPEN_RE = re.compile(_OPEN, re.IGNORECASE)
_HINT_RE = re.compile(_OPEN + r"(.*?)\]\]", re.IGNORECASE | re.DOTALL)
_UNCLOSED_HINT_RE = re.compile(_OPEN + r"(.*)\Z", re.IGNORECASE | re.DOTALL)
_PAREN_RE = re.compile(r"\(([^()]*)\)")
_LIST_RE = re.compile(r"^[ \t]*(?:[-*•]|\d+\.)[ \t]+", re.MULTILINE)
_HEADING_RE = re.compile(r"^[ \t]*#+[ \t]*", re.MULTILINE)
_EMPHASIS_RE = re.compile(r"\*+|__+|(?<!\w)_|_(?!\w)|`+")
_SPACE_BEFORE_PUNCT_RE = re.compile(r"(?<=[^\W_])[ \t]+(?=[.,!?;:…])")
# A sentence end: end punctuation followed by whitespace, or a newline.
# Closing quotes, emphasis and backticks stay with the sentence they close.
_CLOSERS = "\"'”’“»«*_`"
_QUOTES = "\"'”’“„»«"
_BOUNDARY_RE = re.compile(r"[.!?…]+[" + _CLOSERS + r"]*(?=\s)|(?=\n)")
_SENTENCE_END_RE = re.compile(r"[.!?…]+[" + _CLOSERS + r"]*(?=\s)")
# A marker opener cut off at the very end of a reply.
_PARTIAL_OPEN_RE = re.compile(r"\[\[[ \t]*(?:e(?:n[ \t]*)?)?\Z", re.IGNORECASE)
_LINE_NUMBER_RE = re.compile(r"\n[ \t]*\d+\Z")
_SPACE_RE = re.compile(r"\s")
# Stands for a removed hint until the line-start marks are decided, so that a
# hint is not blank space there ("[[en: …]] 5. lekcija" keeps its "5.").
_HINT_MARK = ""
_MASK = "\0"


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


def _split_sentences(line: str) -> list:
    """Split at end punctuation (and its closers) followed by whitespace."""
    parts = []
    start = 0
    for m in _SENTENCE_END_RE.finditer(line):
        parts.append(line[start:m.end()])
        start = m.end()
    parts.append(line[start:])
    return parts


def _cuts(text: str, lead: str) -> list:
    """The safe sentence ends in ``text``, as indexes into it.

    A safe sentence end is one outside any marker (closed or open) and
    outside any parenthesis, and not the "1." of a list mark at the start of a
    line. ``lead`` is "\n" when ``text`` starts a line. Each end is decided by
    the text up to it and the one character after it, so the ends of a reply
    are the same whatever its chunks.
    """
    masked = list(text)
    pos = 0
    for m in _HINT_RE.finditer(text):
        masked[m.start():m.end()] = _MASK * (m.end() - m.start())
        pos = m.end()
    opener = _MARKER_OPEN_RE.search(text, pos)
    if opener is not None:
        masked[opener.start():] = _MASK * (len(text) - opener.start())
    masked = "".join(masked)
    depth_at = [0] * (len(masked) + 1)
    depth = 0
    for i, ch in enumerate(masked):
        if ch == "(":
            depth += 1
        elif ch == ")" and depth:
            depth -= 1
        depth_at[i + 1] = depth
    cuts = []
    for m in _BOUNDARY_RE.finditer(masked):
        p = m.end()
        if p == 0 or depth_at[p]:
            continue
        if (
            m.group() == "."
            and masked[p] in " \t"
            and _LINE_NUMBER_RE.search(lead + masked[:m.start()])
        ):
            continue  # the "1." of a list mark
        if cuts and cuts[-1] == p:
            continue
        cuts.append(p)
    return cuts


class ReplyCleaner:
    """Clean one reply from a stream of chunks.

    ``push(chunk)`` returns the cleaned text that may be let out now,
    ``flush()`` the rest at the end of the reply. ``hints`` and
    ``dropped_english`` grow as the reply is processed. Use one cleaner per
    reply.

    The raw reply is cut at every safe sentence end (see ``_cuts``) and each
    piece between two ends is cleaned in order by ``_process``. The ends do not
    depend on the chunks, so neither do the pieces nor the result.
    """

    def __init__(self) -> None:
        self.hints: list = []
        self.dropped_english: list = []
        self._buf = ""  # raw text after the last cut
        self._lead = "\n"  # "\n" when the held text starts a line
        self._history = ""  # key of the cleaned text before the sentence filters
        self._prev_sentence = ""  # key of the sentence right before
        self._emitted = False

    def push(self, chunk: str) -> str:
        if not chunk:
            return ""
        self._buf += chunk
        # A new sentence end needs a whitespace character after it.
        if not _SPACE_RE.search(chunk):
            return ""
        out = []
        start = 0
        for p in _cuts(self._buf, self._lead):
            out.append(self._process(self._buf[start:p], final=False))
            start = p
        self._buf = self._buf[start:]
        return "".join(out)

    def flush(self) -> str:
        segment, self._buf = self._buf, ""
        return self._process(segment, final=True)

    def _process(self, segment: str, final: bool) -> str:
        lead = self._lead
        if segment:
            self._lead = "\n" if segment.endswith("\n") else "x"
        # 1. hints
        def take(m):
            self.hints.append(m.group(1).strip())
            return _HINT_MARK
        text = _HINT_RE.sub(take, segment)
        if final:
            text = _UNCLOSED_HINT_RE.sub(take, text)
            text = _PARTIAL_OPEN_RE.sub("", text)
        # 2. markdown
        text = lead + text
        text = _LIST_RE.sub("", text)
        text = _HEADING_RE.sub("", text)
        text = text[1:].replace(_HINT_MARK, " ")
        text = _EMPHASIS_RE.sub("", text)
        # 3. parentheses, compared with the cleaned text before them
        text = self._parentheses(text)
        text = text.replace("(", "").replace(")", "")
        while "[[" in text or "]]" in text:  # stray marker brackets
            text = text.replace("[[", "").replace("]]", "")
        text = _SPACE_BEFORE_PUNCT_RE.sub("", text)
        self._history += _key(text)
        # 4. sentences: repeats and English
        kept = []
        for line in text.split("\n"):
            for sentence in _split_sentences(line):
                sentence = " ".join(sentence.split())
                if not sentence:
                    continue
                key = _key(sentence)
                # A quoted sentence is not a repeat of the bare one.
                same = key + "".join(ch for ch in sentence if ch in _QUOTES)
                if key and same == self._prev_sentence:
                    continue
                if key:
                    self._prev_sentence = same
                if _is_english(sentence):
                    self.dropped_english.append(sentence)
                    continue
                kept.append(sentence)
        out = " ".join(kept)
        if out and self._emitted:
            out = " " + out
        if out:
            self._emitted = True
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
            key = _key(inner)
            if key and (self._history + _key(before)).endswith(key):
                result = before + " "  # removed; a space keeps words apart
            else:
                result = before + inner
            pos = m.end()
        return result + text[pos:]


def clean_reply(text: str) -> CleanedReply:
    """Clean a whole reply: the speech text, the hints, the dropped English."""
    cleaner = ReplyCleaner()
    speech = cleaner.push(text) + cleaner.flush()
    return CleanedReply(speech.strip(), cleaner.hints, cleaner.dropped_english)
