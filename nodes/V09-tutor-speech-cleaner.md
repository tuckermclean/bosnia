# V09 — tutor-speech-cleaner

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V02, V05 | V10 | M |

**Owns:** `voice-agent/speech_text.py`
**Resolves:** #82

## Purpose

The voice agent (`voice-agent/agent.py`, V05) sends the LLM's reply to the Azure `bs-BA` TTS and to the call's
transcript as the model wrote it. In the first live call (issue #82) the tutor's reply "Kako se zoveš? (Kako se
zoveš?)" was read aloud twice, and issue #77 reports that `openai/gpt-oss-120b` puts `**bold**` around words,
which the voice can read out. The prompt already asks for no markdown and V08 asks for no parentheses, but a
prompt is not a guarantee, and V08's marked hints (`[[en: …]]`) must never reach the voice at all.

This node adds a pure, streaming text cleaner, `voice-agent/speech_text.py`, and has the agent run every reply
through it on the way to TTS and on the way to the transcript. It takes #77's markdown point; #77 keeps its
model and start-up check. From each reply it removes:

- **marked hints**: every `[[en: …]]`, whose text it collects (trimmed, in order) for V10 to send to the app; an
  unclosed marker at the end of a reply is removed and its text collected;
- **markdown**: emphasis markers (`**`, `__`, `*`, `_`), heading marks (`#`), list markers at the start of a line
  (`-`, `*`, `•`, `1.`) and backticks, keeping the words;
- **parentheses**: a parenthesis whose text is the sentence just before it (case, punctuation and spaces
  ignored) is removed with its text; any other parenthesis keeps its text without the brackets;
- **repeats**: a sentence that is the same as the sentence right before it;
- **English outside a hint**: a sentence in which at least two words, and at least half of the words, are on the
  module's English word list. The list holds no word that is also a common Bosnian word (`a`, `i`, `to`, `on`,
  `ne`, `da`, `je`, `se`, `ti`, `ja`, `mi`, `pa`, `sad`, `hotel`, `super`, `ok` and the like), so a Bosnian
  sentence with one loanword stays.

It collapses runs of spaces and trims the result. Text arrives from the LLM in chunks, so the cleaner works on a
stream: it lets text out up to the last sentence end that is not inside an open marker or parenthesis and holds
the rest, and its output for a reply is the same whatever the chunk boundaries. The agent logs each removed
English sentence at info level.

## Tests

`voice-agent/tests/test_speech_text.py` (unittest, standard library only, no key, no network), in V02's test
folder.

- **Whole replies.** `clean_reply(text)` returns the speech text and the hints:
  - "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)" → "Žao mi je, ponavljam: Kako se zoveš?";
  - "**Dobro** došli! _Kako_ si?" → "Dobro došli! Kako si?"; a reply with `# ` and `- ` / `1. ` line starts
    loses the marks and keeps the words;
  - "Kako se zoveš? [[en: What's your name?]]" → "Kako se zoveš?" with the hint "What's your name?"; two markers
    give two hints in order; "Dobro. [[en: Good" (unclosed) → "Dobro." with the hint "Good";
  - "Ja sam Ana (iz Sarajeva)." → "Ja sam Ana iz Sarajeva.";
  - "Kako se zoveš? Kako se zoveš?" → "Kako se zoveš?";
  - "Try that in English. Kako se zoveš?" and "Kako se zoveš? What's your name?" → "Kako se zoveš?";
  - Bosnian kept as is: "Kako se zoveš?", "Ja sam Ana, a ti?", "Hotel je blizu.", "OK, dobro.",
    "Super, idemo dalje!", "To je on.";
  - an empty reply, or one that is only a hint, gives empty speech.
- **Streaming.** For each reply above, `ReplyCleaner` fed the reply split at every position into two chunks,
  and one character at a time, gives in total the same speech and hints as `clean_reply`; text before a finished
  sentence is let out before the reply ends.
- **Purity.** Importing `speech_text` needs no env var and no LiveKit package (principle 5).

Today `speech_text.py` does not exist.

## Changes

- `voice-agent/speech_text.py`: new, standard library only: `clean_reply(text) -> CleanedReply(speech, hints,
  dropped_english)` and the streaming `ReplyCleaner` (`push(chunk) -> str`, `flush() -> str`, `hints`,
  `dropped_english`).
- `voice-agent/agent.py` (V05): the tutor is an `Agent` subclass whose `tts_node` and `transcription_node`
  (livekit-agents 1.6.4) pass each reply's text stream through a new `ReplyCleaner` before the default node, so
  the `bs-BA` voice and the transcript the app shows get the cleaned text; each removed English sentence is
  logged. Nothing else in the session changes. The chat history keeps the model's own text.
- `voice-agent/tests/test_speech_text.py`: new, the cases above.

## Gate

- **V09-AC-1** — The cleaner removes markdown, list and heading marks, a parenthesis that repeats its sentence, a sentence repeated right after itself, and the brackets of any other parenthesis, and keeps the words. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the whole-reply cases).
- **V09-AC-2** — The cleaner removes every marked `[[en: …]]` hint, closed or not, from the speech and returns the hints' text in order. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the hint cases).
- **V09-AC-3** — An English sentence outside a hint is removed, and the listed Bosnian sentences, including ones with a loanword or a word English shares, are kept. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the English and Bosnian cases).
- **V09-AC-4** — Fed in chunks split anywhere, the streaming cleaner gives the same speech and hints as the whole-reply cleaner and lets finished sentences out before the reply ends; the module imports with no env var and no LiveKit package. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the streaming and purity cases).
- **V09-AC-5** — `agent.py` passes every reply through a `ReplyCleaner` before TTS and before the transcription output, and logs removed English. *Verify:* the reviewer reads the diff of `voice-agent/agent.py` against livekit-agents 1.6.4's `Agent.tts_node` and `Agent.transcription_node`, and CI's voice-agent job (`python -m py_compile *.py` and the tests).

## Risks

- `agent.py` imports LiveKit, so its wiring has no test (V05); a real call is the owner's post-merge check
  (OD7): no markdown, parentheses or hint text is heard, and the transcript shows the same clean text.
- The English detection is a word list. It misses English made of words it doesn't list and can drop a Bosnian
  sentence made of words it does; the Bosnian cases above pin the known false positives. The model is told to
  speak only Bosnian, so this is a net under the prompt, not the main defence.
- Holding text to a sentence end delays the first audio by at most the first sentence, which the `bs-BA` TTS
  already waits for when it streams by sentence.
- The turn logger (V04) still logs the model's own text, markers and markdown included.
