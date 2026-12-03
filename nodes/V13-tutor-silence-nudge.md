# V13 — tutor-silence-nudge

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V05, V08, V02, V03, V01, D03 | none | S |

**Owns:** `voice-agent/silence_nudge.py`
**Resolves:** #89

## Purpose

Issue #82 lists silence after the tutor's question as a sign that a beginner is stuck, one that should start the
repair ladder (V08). The voice agent (V05) never shows the model a silent turn: the LLM is called only when the
learner speaks, so a learner who says nothing after "Kako se zoveš?" gets nothing back (issue #89).

This node makes the tutor take the next step of the ladder, once, when the learner stays silent after a
question:

- **When.** The tutor's last played reply asked a question (a `?` in its text, marked `[[en: …]]` hints taken
  out), and then for the pause the tutor is not speaking or thinking and the learner is not speaking: the agent
  state is `listening` and the user state is `listening` or `away` for the whole pause. Any other state
  cancels the wait, and the next time both are silent the pause starts again from zero. A reply that asked no
  question starts no wait.
- **Once.** After a nudge, no other nudge comes until the learner's next turn (a user message added to the
  conversation), even though the nudge reply itself asks a question.
- **What the model gets.** The nudge is `session.generate_reply(instructions=…)` with no `user_input`, so no
  learner turn is invented in the history or the turn log. The instructions, in Bosnian like the prompt, say that
  the learner has said nothing for the pause after the question, that this is a sign that the learner does not
  understand, and to take the next step of the repair ladder, in Bosnian only, without saying the question
  again word for word.
- **Setting.** The pause is `TUTOR_SILENCE_SECONDS` on the worker: unset or empty, 8 seconds; a positive number,
  that many seconds; `0` or `off`, no nudge at all; anything else, the default.

In livekit-agents 1.6.4 (`voice-agent/requirements.txt`) the session emits `agent_state_changed`
(`initializing`, `idle`, `listening`, `thinking`, `speaking`), `user_state_changed` (`speaking`, `listening`,
`away`) and `conversation_item_added` (a reply only once it has been played, in full or in part). Its own
`user_away_timeout` (default 15 s) sets the user state to `away` once both sides are silent; the agent keeps that
default and counts `away` as silent, so a pause set above 15 s still fires. The wait itself is the agent's, in a
pure module that takes the event loop's `call_later`, so its timing has keyless tests without a clock.

## Tests

`voice-agent/tests/test_silence_nudge.py` (unittest, standard library only, no key, no network), in V02's test
folder. The timing tests give `SilenceWatch` a fake `call_later` that records each delay and returns a handle
with `cancel()`, and fire the recorded callback by hand.

- **Setting.** `read_silence_seconds(None)` and `read_silence_seconds("")` are `DEFAULT_SILENCE_SECONDS`, which
  is `8.0`; `"12"` is `12.0` and `"2.5"` is `2.5`; `"0"`, `"off"` and `" OFF "` are `None`; `"-3"`, `"soon"` and
  `"nan"` are the default.
- **Question.** `asks_question("Kako se zoveš?")` and `asks_question("Dobro. Kako se zoveš? [[en: What's your
  name?]]")` are true; `asks_question("Bravo! Tako je.")` and `asks_question("Dobro. [[en: Is that right?]]")`
  (the only `?` is in a hint) are false.
- **Fires after a question.** After `reply("Kako se zoveš?")`, `agent_state("listening")` and the user state
  `listening`, one wait is scheduled with the configured delay; firing it calls `on_silence` once. The order of
  the three events does not matter. The same holds with the user state `away`, and with no `user_state` call
  at all (the watch starts, as the session does, with the agent `initializing` and the user `listening`).
- **Not while speaking.** With a wait scheduled, `agent_state("speaking")` or `agent_state("thinking")` cancels
  it, and so does `user_state("speaking")`; no wait is scheduled while either holds. When both are silent again,
  a new wait is scheduled with the full delay.
- **No question.** After `reply("Bravo! Tako je.")` with both sides silent, no wait is scheduled.
- **Once.** After a nudge has fired, `reply("Jesi li Ana ili Maja?")` (the nudge reply) with both sides silent
  schedules no wait. After `learner_turn()` and a new reply that asks a question, a wait is scheduled again.
- **Off.** With the delay `None`, no event schedules a wait.
- **Instructions.** `nudge_instructions(8.0)` contains `8`, `znak da učenik ne razumije` (the prompt's own words
  for a signal, V08), `ljestvic` (the repair ladder), `bosansk` and `od riječi do riječi`, and no `[[en:`.
- **Config.** With the required variables of `config.load_config()` set to placeholders (`unittest.mock.patch.dict`
  on `os.environ`), `silence_seconds` is `8.0` with `TUTOR_SILENCE_SECONDS` unset, `12.0` with `"12"` and `None`
  with `"off"`.
- **Purity.** Importing `silence_nudge` needs no env var and loads no `livekit` module (principle 5).

Today `silence_nudge.py`, `TUTOR_SILENCE_SECONDS` and `VoiceAgentConfig.silence_seconds` do not exist.

## Changes

- `voice-agent/silence_nudge.py`: new, standard library only: `DEFAULT_SILENCE_SECONDS`,
  `read_silence_seconds(raw)`, `asks_question(text)`, `nudge_instructions(seconds)` and
  `SilenceWatch(delay, on_silence, call_later)` with `agent_state(state)`, `user_state(state)`, `reply(text)`
  and `learner_turn()`. The watch starts with the agent state `initializing` and the user state `listening`,
  the session's own initial states, keeps at most one pending wait, schedules it when the conditions of the
  Purpose become true, and cancels it when they stop being true.
- `voice-agent/config.py` (V03): `VoiceAgentConfig.silence_seconds: float | None`, from
  `read_silence_seconds(TUTOR_SILENCE_SECONDS)`.
- `voice-agent/agent.py` (V05): `entrypoint` builds a `SilenceWatch` with `cfg.silence_seconds` and the running
  loop's `call_later`, and feeds it from `agent_state_changed` and `user_state_changed` (their `new_state`), and
  from the existing `conversation_item_added` handler (an assistant message's text to `reply`, a user message
  with text to `learner_turn`). Its `on_silence` calls `session.generate_reply(instructions=
  nudge_instructions(cfg.silence_seconds))` with no `user_input`; an error is logged and does not end the call.
  The session options, `user_away_timeout` included, do not change.
- `voice-agent/README.md` (V01): a `TUTOR_SILENCE_SECONDS` row in the variables table (default 8, `0` or `off`
  turns the nudge off).
- `deploy/backend-secret.example.yaml` (D03): `TUTOR_SILENCE_SECONDS` added commented out with a one-line note,
  next to `TUTOR_DEFAULT_LEVEL`, as its header lists every setting the voice agent reads.
- `voice-agent/tests/test_silence_nudge.py`: new, the cases above.

## Gate

- **V13-AC-1** — `TUTOR_SILENCE_SECONDS` sets the pause: unset or empty is 8 seconds, a positive number is that many seconds, `0` or `off` (any case, with spaces) turns the nudge off, and any other value is the default; `load_config()` exposes it as `silence_seconds`. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the setting and config cases).
- **V13-AC-2** — After a played reply that asks a question, once the tutor is listening and the learner is listening or away, one wait of the configured pause is scheduled, whatever the order of the events, and its end calls the nudge once; a reply with a `?` only inside a marked hint, or with none, schedules nothing. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the question, fires-after-a-question and no-question cases).
- **V13-AC-3** — The tutor speaking or thinking, or the learner speaking, cancels a pending wait and schedules none, and the next silence waits the full pause again; with the setting off, nothing is ever scheduled. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the not-while-speaking and off cases).
- **V13-AC-4** — After a nudge, no further wait is scheduled until the learner's next turn, even when the nudge reply asks a question; after that turn and a new question it is scheduled again. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the once case).
- **V13-AC-5** — The nudge's instructions name the pause, call the silence a sign that the learner does not understand, ask for the next step of the repair ladder in Bosnian and forbid repeating the question word for word, with no `[[en:`; `silence_nudge` imports with no env var and no LiveKit module. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the instructions and purity cases).
- **V13-AC-6** — `agent.py` feeds the watch from `agent_state_changed`, `user_state_changed` and `conversation_item_added`, nudges with `session.generate_reply(instructions=nudge_instructions(...))` and no `user_input`, keeps the session's other options, and a failed nudge does not end the call; the README and the Secret template list `TUTOR_SILENCE_SECONDS`. *Verify:* the reviewer reads the diff of `voice-agent/agent.py`, `voice-agent/README.md` and `deploy/backend-secret.example.yaml` against livekit-agents 1.6.4's `AgentSession` (its state events and `generate_reply`), and CI's voice-agent job (`python -m py_compile *.py` and the tests).

## Risks

- `agent.py` imports LiveKit, so the wiring has no test (V05). The issue's acceptance, "after the tutor's
  question and a silence, the tutor takes the next step of the ladder in Bosnian, once, without the learner
  speaking", is the owner's live call after merge (OD7), as is whether 8 seconds feels right for a beginner.
- The user state comes from Silero VAD (V05): background noise that VAD takes for speech restarts the pause, and
  a long noisy room may never nudge. Speech that STT turns into no text adds no learner turn, so a learner
  nudged once is not nudged again until they say something that is transcribed.
- A learner who interrupts the question part way leaves a cleaned, cut reply in the history; if it still has
  its `?`, the silence after it is a nudge like any other.
- The tests check the instructions' words, not what a model does with them; the reply is the model's, under the
  same prompt and the same repair-ladder rules as every other reply. `repair_check.py` (V08) plays no silence.
- With hints on (V10), the prompt allows a hint after a sign of not understanding, and the instructions call the
  silence one, so a nudge reply may carry an on-screen hint.
- The pause is per worker, not per learner; a per-learner setting would go through the room metadata as `hints`
  does (B20, V10), in a later node.
