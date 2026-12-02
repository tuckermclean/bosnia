# V10 — tutor-hint-channel

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V05, V08, V09 | none | S |

**Owns:** `voice-agent/session_options.py`
**Resolves:** #82

## Purpose

A beginner who is stuck gets a short English hint as text, while the voice stays Bosnian (issue #82). V08 lets
the model add one marked `[[en: …]]` hint at A1 and A2 when hints are on, and V09 strips every marked hint
before TTS and the transcript and collects its text. This node turns the learner's setting on and sends the
hints to the app.

- **Setting.** The learner's English-hints setting reaches the agent as the boolean `hints` in the room
  metadata, next to `level` and `scenario` (B20). When the metadata has no boolean `hints`, the agent uses the
  app's default: on at A1, off from A2 up.
- **Prompt.** The agent's instructions are `build_system_prompt(level, scenario, hints)` (V08).
- **Hints.** A hint is published only for a reply that was played. The agent runs with preemptive generation
  (`preemptive_generation` with `preemptive_tts`, V05), so a reply can be generated, and its `tts_node` run, and
  then dropped when the learner keeps talking; a hint published as text streams through would show for a reply
  nobody heard. In livekit-agents 1.6.4 a reply is added to the conversation (`conversation_item_added`, an
  assistant message) only once it has been played, in full or in part, and for a reply played to the end its
  text is the model's own, hints included (V09). So, on `conversation_item_added` for an assistant message,
  with hints on, the agent publishes each marked hint of the message's text to the room as UTF-8 JSON
  `{"type": "hint", "text": "<the hint>", "reply": "<the reply's cleaned speech text>"}`, reliably, on the data
  topic `lk.tutor.hint`. `reply` is the text the transcript shows for that reply, so the app (A16) can put the
  hint under it. With hints off, nothing is published, and the hint is still never spoken.

The metadata reading and the message are a pure module, `voice-agent/session_options.py`, so they have keyless
tests; `agent.py` only calls it.

## Tests

`voice-agent/tests/test_session_options.py` (unittest, standard library only, no key, no network), in V02's test
folder.

- **Default.** `read_hints({}, "A1")` is true; `read_hints({}, level)` is false for A2, B1 and B2; the level is
  read in any case and with spaces, as `build_system_prompt` reads it.
- **Setting.** `read_hints({"hints": True}, "B1")` is true and `read_hints({"hints": False}, "A1")` is false; a
  `hints` that is not a boolean (`"yes"`, `1`, `null`) is ignored and the default applies.
- **Message.** `HINT_TOPIC` is `"lk.tutor.hint"`; `hint_message("What's your name?", "Kako se zoveš?")` is UTF-8
  JSON that decodes to `{"type": "hint", "text": "What's your name?", "reply": "Kako se zoveš?"}`, with Bosnian
  letters kept as they are.
- **Messages of a reply.** `hint_messages(text)` takes an assistant message's text and returns one message per
  marked hint, in order, each with the reply's cleaned speech (V09's `clean_reply`): for
  "**Kako** se zoveš? [[en: What's your name?]]" one message with text "What's your name?" and reply
  "Kako se zoveš?"; for a text with two hints, two; for a text with no hint, or an interrupted reply's cleaned
  text, none.
- **Purity.** Importing `session_options` needs no env var and no LiveKit package (principle 5).

Today `session_options.py` does not exist.

## Changes

- `voice-agent/session_options.py`: new, standard library only apart from V09's `speech_text`: `HINT_TOPIC`,
  `read_hints(meta, level)`, `hint_message(text, reply) -> bytes` and `hint_messages(text) -> list[bytes]`.
- `voice-agent/agent.py` (V05, V09): `entrypoint` reads `hints = read_hints(meta, level)` and builds the
  instructions with `build_system_prompt(level, scenario, hints)`. Its `conversation_item_added` handler, for an
  assistant message and with `hints` on, publishes each of `hint_messages(text)` on `HINT_TOPIC`
  (`room.local_participant.publish_data(..., reliable=True, topic=HINT_TOPIC)`) in a task of its own; with
  `hints` off it publishes nothing. Nothing is published from `tts_node` or as text streams. A failed publish is
  logged and does not end the reply or the call.
- `voice-agent/tests/test_session_options.py`: new, the cases above.

## Gate

- **V10-AC-1** — The agent's hints setting is the metadata's boolean `hints`, else on at A1 and off from A2 up, and a non-boolean value is ignored. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_session_options)` (the default and setting cases).
- **V10-AC-2** — A hint message is UTF-8 JSON `{type: "hint", text, reply}` on the topic `lk.tutor.hint`; an assistant message's text gives one message per marked hint, in order, with its cleaned speech as `reply`, and none without a hint; the module imports with no env var and no LiveKit package. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_session_options)` (the message, messages-of-a-reply and purity cases).
- **V10-AC-3** — `agent.py` builds the prompt with the hints setting, and publishes hints only from `conversation_item_added` for an assistant message (a reply that was played), as `hint_messages` of its text on `lk.tutor.hint`, only when hints are on, never from `tts_node` or a streaming reply; a failed publish does not end the call. *Verify:* the reviewer reads the diff of `voice-agent/agent.py` against livekit-agents 1.6.4's `AgentActivity` (where the assistant message is added), and CI's voice-agent job (`python -m py_compile *.py` and the tests).

## Risks

- `agent.py` imports LiveKit, so the wiring has no test (V05). The issue's acceptance, "with hints on, an English
  request gets a Bosnian reply plus an on-screen English hint, and no English is spoken; with hints off, no hint
  appears", is the owner's post-merge browser check (OD7) once B20 and A16 are merged too.
- Until B20 is merged the metadata carries no `hints`, so every call uses the level's default.
- `reply` is the cleaned text of the whole reply, the text the transcript shows for a reply played to the end;
  A16 pairs a hint with a line whose text is `reply` or its start.
- A reply interrupted part way reaches the history as the cleaned text that was played (V09), so its hint is
  not published. The hint comes at the end of the reply, after the speech, so the learner who interrupted has
  not reached it.
- A hint shows once its reply has been played, not while it is spoken.
- The app's interrupt message on `lk.interrupt` is still not read (V05); this node adds a topic the agent sends
  on, not one it reads.
