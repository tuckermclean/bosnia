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
- **Hints.** When a reply ends, each hint its cleaner collected is published to the room, with hints on, as UTF-8
  JSON `{"type": "hint", "text": "<the hint>", "reply": "<the reply's cleaned speech text>"}`, reliably, on the
  data topic `lk.tutor.hint`. `reply` is the text the transcript shows for that reply, so the app (A16) can put
  the hint under it. With hints off, nothing is published, and the hint is still never spoken.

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
- **Purity.** Importing `session_options` needs no env var and no LiveKit package (principle 5).

Today `session_options.py` does not exist.

## Changes

- `voice-agent/session_options.py`: new, standard library only: `HINT_TOPIC`, `read_hints(meta, level)` and
  `hint_message(text, reply) -> bytes`.
- `voice-agent/agent.py` (V05, V09): `entrypoint` reads `hints = read_hints(meta, level)` and builds the
  instructions with `build_system_prompt(level, scenario, hints)`. When a reply's `tts_node` stream ends, the
  agent publishes `hint_message(hint, speech)` for each collected hint on `HINT_TOPIC`
  (`room.local_participant.publish_data(..., reliable=True, topic=HINT_TOPIC)`) when `hints` is on, and nothing
  when it is off. A failed publish is logged and does not end the reply or the call.
- `voice-agent/tests/test_session_options.py`: new, the cases above.

## Gate

- **V10-AC-1** — The agent's hints setting is the metadata's boolean `hints`, else on at A1 and off from A2 up, and a non-boolean value is ignored. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_session_options)` (the default and setting cases).
- **V10-AC-2** — A hint message is UTF-8 JSON `{type: "hint", text, reply}` on the topic `lk.tutor.hint`, and the module imports with no env var and no LiveKit package. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_session_options)` (the message and purity cases).
- **V10-AC-3** — `agent.py` builds the prompt with the hints setting, publishes each collected hint with its reply's cleaned text on `lk.tutor.hint` only when hints are on, and a failed publish does not end the call. *Verify:* the reviewer reads the diff of `voice-agent/agent.py`, and CI's voice-agent job (`python -m py_compile *.py` and the tests).

## Risks

- `agent.py` imports LiveKit, so the wiring has no test (V05). The issue's acceptance, "with hints on, an English
  request gets a Bosnian reply plus an on-screen English hint, and no English is spoken; with hints off, no hint
  appears", is the owner's post-merge browser check (OD7) once B20 and A16 are merged too.
- Until B20 is merged the metadata carries no `hints`, so every call uses the level's default.
- `reply` is the cleaned text of the whole reply. If the learner interrupts the tutor, the transcript shows only
  what was spoken, which is the start of `reply`; A16 pairs a hint with a line whose text is `reply` or its start.
- The app's interrupt message on `lk.interrupt` is still not read (V05); this node adds a topic the agent sends
  on, not one it reads.
