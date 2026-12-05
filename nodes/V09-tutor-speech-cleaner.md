# V09 — tutor-speech-cleaner

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V02, V05 | V10, V11, V13 | M |

**Owns:** `voice-agent/speech_text.py`
**Resolves:** #82

## Purpose

The voice agent (`voice-agent/agent.py`, V05) sends the LLM's reply to the Azure `bs-BA` TTS and to the call's
transcript as the model wrote it. In the first live call (issue #82) the tutor's reply "Kako se zoveš? (Kako se
zoveš?)" was read aloud twice, and issue #77 reports that `openai/gpt-oss-120b` puts `**bold**` around words,
which the voice can read out. The prompt already asks for no markdown and V08 asks for no parentheses, but a
prompt is not a guarantee, and V08's marked hints (`[[en: …]]`) must never reach the voice at all.

This node adds a pure, streaming text cleaner, `voice-agent/speech_text.py`, and has the agent run every reply
through it on the way to TTS and on the way to the app's transcript. It takes #77's markdown point; #77 keeps its
model and start-up check. From each reply it removes:

- **marked hints**: every `[[en: …]]`, whose text it collects (trimmed, in order) for V10 to send to the app; an
  unclosed marker at the end of a reply is removed and its text collected;
- **markdown**: emphasis markers (`**`, `__`, `*`, `_`), heading marks (`#`), list markers at the start of a line
  (`-`, `*`, `•`, `1.`) and backticks, keeping the words;
- **parentheses**: a parenthesis whose text matches the end of the text before it (case, punctuation and spaces
  ignored) is removed with its text, so "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)" loses the whole
  parenthesis; any other parenthesis keeps its text without the brackets;
- **repeats**: a sentence that is the same as the sentence right before it;
- **English outside a hint**: a sentence in which at least two words, and at least half of the words, are on the
  module's English word list. The list holds no word that is also a common Bosnian word (`a`, `i`, `to`, `on`,
  `ne`, `da`, `je`, `se`, `ti`, `ja`, `mi`, `pa`, `sad`, `hotel`, `super`, `ok` and the like), so a Bosnian
  sentence with one loanword stays.

It collapses runs of spaces and trims the result. Text arrives from the LLM in chunks, so the cleaner works on a
stream: it lets text out up to the last sentence end that is not inside an open marker or parenthesis and holds
the rest, and keeps what it has let out so that a later parenthesis can be compared with it. Its output for a
reply is the same whatever the chunk boundaries. The agent logs each removed English sentence at info level.

**Where the cleaner runs (livekit-agents 1.6.4, checked against its source).** In the STT, LLM and TTS pipeline,
the LLM's text goes to `Agent.tts_node` for the voice and, separately, to `Agent.transcription_node`, whose
output is forwarded to the session's transcription text output (`session.output.transcription`, which room I/O
sets to the transcript synchronizer's text output, ahead of the room). The assistant message added to the chat
context, and passed to `conversation_item_added`, is the text forwarded from `transcription_node`
(`voice/agent_activity.py`, `forwarded_text`; `voice/generation.py`, `_ForwardOutput.forwarded_text`), or, for a
reply interrupted part way, the synchronizer's transcript of what was played. Cleaning in `transcription_node`
would therefore also clean the chat history and what V04's turn logger records. So the agent:

- cleans in `tts_node`, so the voice gets the cleaned text;
- wraps the session's transcription text output in a `TextOutput` (livekit's `io.TextOutput`, with the original
  as `next_in_chain`) that cleans each reply's text before passing it on, so the transcript the app shows is
  cleaned too;
- leaves `transcription_node` as it is, so the chat history keeps the model's own text for a reply played to
  the end, hints included: the model knows it gave a hint, and V10 reads the hints from there. A reply
  interrupted part way goes into the history as the synchronizer's transcript, which is the cleaned text, with
  no hint.

## Tests

`voice-agent/tests/test_speech_text.py` (unittest, standard library only, no key, no network), in V02's test
folder.

- **Whole replies.** `clean_reply(text)` returns the speech text and the hints:
  - "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)" → "Žao mi je, ponavljam: Kako se zoveš?", and
    "Ja sam Ana (ana)." → "Ja sam Ana.";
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
- `voice-agent/agent.py` (V05): the tutor is an `Agent` subclass whose `tts_node` passes each reply's text
  stream through a new `ReplyCleaner` before the default `tts_node`, and logs each removed English sentence.
  After `session.start`, the session's transcription output is replaced by a `TextOutput` wrapper around it that
  passes each reply's text through a `ReplyCleaner` (a new one after each `flush()`) before the original. The
  agent does not override `transcription_node`, so the chat history keeps the model's own text. Nothing else in
  the session changes.
- `voice-agent/tests/test_speech_text.py`: new, the cases above.

## Gate

- **V09-AC-1** — The cleaner removes markdown, list and heading marks, a parenthesis whose text matches the end of the text before it (case, punctuation and spaces ignored), a sentence repeated right after itself, and the brackets of any other parenthesis, and keeps the words. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the whole-reply cases).
- **V09-AC-2** — The cleaner removes every marked `[[en: …]]` hint, closed or not, from the speech and returns the hints' text in order. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the hint cases).
- **V09-AC-3** — An English sentence outside a hint is removed, and the listed Bosnian sentences, including ones with a loanword or a word English shares, are kept. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the English and Bosnian cases).
- **V09-AC-4** — Fed in chunks split anywhere, the streaming cleaner gives the same speech and hints as the whole-reply cleaner and lets finished sentences out before the reply ends; the module imports with no env var and no LiveKit package. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_speech_text)` (the streaming and purity cases).
- **V09-AC-5** — `agent.py` passes every reply through a `ReplyCleaner` in `tts_node` and in a wrapper around the session's transcription text output, does not override `transcription_node`, so the chat history keeps the model's own text, and logs removed English. *Verify:* the reviewer reads the diff of `voice-agent/agent.py` against livekit-agents 1.6.4's `Agent.tts_node`, `io.TextOutput`, room I/O's transcription output and `AgentActivity`'s assistant message (`forwarded_text`), and CI's voice-agent job (`python -m py_compile *.py` and the tests).

## Risks

- `agent.py` imports LiveKit, so its wiring has no test (V05); a real call is the owner's post-merge check
  (OD7): no markdown, parentheses or hint text is heard, and the transcript shows the same clean text.
- The English detection is a word list. It misses English made of words it doesn't list and can drop a Bosnian
  sentence made of words it does; the Bosnian cases above pin the known false positives. The model is told to
  speak only Bosnian, so this is a net under the prompt, not the main defence.
- Holding text to a sentence end delays the first audio by at most the first sentence, which the `bs-BA` TTS
  already waits for when it streams by sentence.
- The turn logger (V04) logs the chat history's text, so for a reply played to the end it logs the model's own
  text, markers and markdown included.
- The wiring rests on livekit-agents 1.6.4's internals (the transcription output chain and where the assistant
  message comes from). A version bump must check them again.
