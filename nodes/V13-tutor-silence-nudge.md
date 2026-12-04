# V13 — tutor-silence-nudge

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V05, V08, V09, V10, V02, V03, V01, D03, D07 | none | S |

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
  state is `listening` and the user state is `listening` or `away` for the whole pause. A change of the user
  state between `listening` and `away` during a wait neither cancels nor restarts it. Any other state cancels
  the wait, and the next time both are silent the pause starts again from zero. A reply that asked no question
  starts no wait.
- **Once.** After a nudge, no other nudge comes until the learner's next turn (a user message added to the
  conversation), even though the nudge reply itself asks a question.
- **What the model gets.** The nudge is `session.generate_reply(instructions=…)` with no `user_input`, so no
  learner turn is invented in the history or the turn log. The instructions, in Bosnian like the prompt, say that
  the learner has said nothing for the pause after the question, that this is a sign that the learner does not
  understand, and to take the next step of the repair ladder, in Bosnian only, without saying the question
  again word for word.
- **Closing sessions and interruptions.** The nudge (`on_silence`) catches a `RuntimeError` from
  `generate_reply` and logs it, never raising. It passes no `allow_interruptions`, so the nudge keeps the
  session's interruption setting, and a learner who starts speaking as it fires cuts it off like any other reply.
- **Setting.** The pause is `TUTOR_SILENCE_SECONDS` on the worker: unset or empty, 8 seconds, with no warning; a
  positive finite number, that many seconds; `0`, `0.0` (any zero) or `off`, no nudge at all; `inf`, `nan`, a
  negative number or a non-number, the default (8), with a warning in the log naming the value.

**livekit-agents 1.6.4 (`voice-agent/requirements.txt`), checked against its source.** Paths are under
`livekit/agents/voice/`; a version bump re-checks these lines.

- **States and events.** `events.py` lines 296–297 define `UserState` (`speaking`, `listening`, `away`) and
  `AgentState` (`initializing`, `idle`, `listening`, `thinking`, `speaking`). `agent_session.py` emits
  `agent_state_changed` from `_update_agent_state` (line 1609), `user_state_changed` from `_update_user_state`
  (line 1668) and `conversation_item_added` from `_conversation_item_added` (lines 1731–1738), for a reply only
  once it has been played, in full or in part.
- **Away.** `user_away_timeout` defaults to 15 s (`agent_session.py` line 247). The session's own away timer
  (`_set_user_away_timer`, lines 1577–1593, a `call_later`) runs only while the agent and the user are both
  `listening` (lines 1657–1659 and 1701–1703), and sets the user state to `away` when it ends; a final transcript
  while `away` sets it back to `listening` (lines 1724–1727). The agent keeps that default, counts `away` as
  silent and does not restart its wait on that change, so a pause set above 15 s fires on time.
- **The nudge.** `AgentSession.generate_reply` (`agent_session.py` line 1200) with `instructions` and no
  `user_input` adds no user message; the instructions go into a copy of the chat context as a system message for
  that one reply (`agent_activity.py` lines 2687 and 2693–2694). With no `allow_interruptions`, the reply's
  `SpeechHandle` takes the agent's interruption setting (`agent_activity.py` lines 1330–1334). `generate_reply`
  raises `RuntimeError` when the session is not running or is closing (`agent_session.py` lines 1232 and 1244),
  and `_schedule_speech` raises one while speech scheduling is draining (`agent_activity.py` lines 1467–1471).

The wait itself is the agent's, in a pure module that takes the event loop's `call_later`, so its timing has
keyless tests without a clock.

## Tests

`voice-agent/tests/test_silence_nudge.py` (unittest, standard library only, no key, no network), in V02's test
folder. The timing tests give `SilenceWatch` a fake `call_later` that records each delay and returns a handle
with `cancel()`, and fire the recorded callback by hand.

- **Setting.** `read_silence_seconds(None)` and `read_silence_seconds("")` are `DEFAULT_SILENCE_SECONDS`, which
  is `8.0`, and log no warning; `"12"` is `12.0` and `"2.5"` is `2.5`; `"0"`, `"0.0"`, `"off"` and `" OFF "` are
  `None`; `"-3"`, `"soon"`, `"inf"` and `"nan"` are the default, each with a warning (`assertLogs` on the
  module's logger) whose message contains the value.
- **Question.** `asks_question("Kako se zoveš?")` and `asks_question("Dobro. Kako se zoveš? [[en: What's your
  name?]]")` are true; `asks_question("Bravo! Tako je.")` and `asks_question("Dobro. [[en: Is that right?]]")`
  (the only `?` is in a hint) are false.
- **Fires after a question.** After `reply("Kako se zoveš?")`, `agent_state("listening")` and the user state
  `listening`, one wait is scheduled with the configured delay; firing it calls `on_silence` once. The order of
  the three events does not matter. The same holds with the user state `away`, and with no `user_state` call
  at all (the watch starts, as the session does, with the agent `initializing` and the user `listening`).
- **Away.** With a wait scheduled and the user `listening`, `user_state("away")` neither cancels the pending
  wait nor schedules another; firing it calls `on_silence` once. The same holds for `away` back to `listening`.
- **Not while speaking.** With a wait scheduled, `agent_state("speaking")` or `agent_state("thinking")` cancels
  it, and so does `user_state("speaking")`; no wait is scheduled while either holds. When both are silent again,
  a new wait is scheduled with the full delay.
- **No question.** After `reply("Bravo! Tako je.")` with both sides silent, no wait is scheduled.
- **Once.** After a nudge has fired, `reply("Jesi li Ana ili Maja?")` (the nudge reply) with both sides silent
  schedules no wait. After `learner_turn()` and a new reply that asks a question, a wait is scheduled again.
- **Off.** With the delay `None`, no event schedules a wait.
- **Instructions.** `nudge_instructions(8.0)` contains `8`, `znak da učenik ne razumije` (the prompt's own words
  for a signal, V08), `ljestvic` (the repair ladder), `bosansk` and `od riječi do riječi`, and no `[[en:`.
- **The nudge call.** `nudge_callback(generate_reply, 8.0)` returns a callable taking no arguments; calling it
  calls the fake `generate_reply` once with only the keyword `instructions`, equal to `nudge_instructions(8.0)`
  (no `user_input`, no `allow_interruptions`). With a fake that raises `RuntimeError("AgentSession is closing,
  cannot use generate_reply()")`, calling it returns normally and logs the error (`assertLogs`).
- **Config.** With the required variables of `config.load_config()` set to placeholders (`unittest.mock.patch.dict`
  on `os.environ`), `silence_seconds` is `8.0` with `TUTOR_SILENCE_SECONDS` unset, `12.0` with `"12"` and `None`
  with `"off"`.
- **Purity.** Importing `silence_nudge` needs no env var and loads no `livekit` module (principle 5).

Today `silence_nudge.py`, `TUTOR_SILENCE_SECONDS` and `VoiceAgentConfig.silence_seconds` do not exist.

## Changes

- `voice-agent/silence_nudge.py`: new, standard library only: `DEFAULT_SILENCE_SECONDS`,
  `read_silence_seconds(raw)` (logging a warning for a value it replaces with the default),
  `asks_question(text)`, `nudge_instructions(seconds)`, `nudge_callback(generate_reply, seconds)` and
  `SilenceWatch(delay, on_silence, call_later)` with `agent_state(state)`, `user_state(state)`, `reply(text)`
  and `learner_turn()`. The watch starts with the agent state `initializing` and the user state `listening`,
  the session's own initial states, keeps at most one pending wait, schedules it when the conditions of the
  Purpose become true, cancels it when they stop being true, and leaves it alone on a change between
  `listening` and `away`. The callback of `nudge_callback` calls `generate_reply(instructions=
  nudge_instructions(seconds))` and catches and logs a `RuntimeError`.
- `voice-agent/config.py` (V03): `VoiceAgentConfig.silence_seconds: float | None`, from
  `read_silence_seconds(TUTOR_SILENCE_SECONDS)`.
- `voice-agent/agent.py` (V05, and V09's and V10's changes to it): `entrypoint` builds a `SilenceWatch` with
  `cfg.silence_seconds`, the running loop's `call_later` and `nudge_callback(session.generate_reply,
  cfg.silence_seconds)` as `on_silence`, and feeds it from `agent_state_changed` and `user_state_changed` (their
  `new_state`), and from the existing `conversation_item_added` handler (an assistant message's text to
  `reply`, a user message with text to `learner_turn`). The session options, `user_away_timeout` and the
  interruption settings included, do not change.
- `voice-agent/README.md` (V01): a `TUTOR_SILENCE_SECONDS` row in the variables table (default 8, `0` or `off`
  turns the nudge off).
- `deploy/backend-secret.example.yaml` (D03): `TUTOR_SILENCE_SECONDS` added commented out with a one-line note,
  next to `TUTOR_DEFAULT_LEVEL`, as its header lists every setting the voice agent reads.
- `compose/.env.example` (D07): `# TUTOR_SILENCE_SECONDS=8` in the optional voice-agent block, next to
  `# TUTOR_DEFAULT_LEVEL=A1`, with a one-line note (`0` or `off` turns the nudge off).
- `voice-agent/tests/test_silence_nudge.py`: new, the cases above.

## Gate

- **V13-AC-1** — `TUTOR_SILENCE_SECONDS` sets the pause: unset or empty is 8 seconds with no warning, a positive finite number is that many seconds, `0`, `0.0` or `off` (any case, with spaces) turns the nudge off, and `inf`, `nan`, a negative number or a non-number is the default with a warning naming the value; `load_config()` exposes it as `silence_seconds`. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the setting and config cases).
- **V13-AC-2** — After a played reply that asks a question, once the tutor is listening and the learner is listening or away, one wait of the configured pause is scheduled, whatever the order of the events, and its end calls the nudge once; a reply with a `?` only inside a marked hint, or with none, schedules nothing. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the question, fires-after-a-question and no-question cases).
- **V13-AC-3** — The tutor speaking or thinking, or the learner speaking, cancels a pending wait and schedules none, and the next silence waits the full pause again; a change of the user state between `listening` and `away` during a wait neither cancels nor restarts it; with the setting off, nothing is ever scheduled. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the away, not-while-speaking and off cases).
- **V13-AC-4** — After a nudge, no further wait is scheduled until the learner's next turn, even when the nudge reply asks a question; after that turn and a new question it is scheduled again. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the once case).
- **V13-AC-5** — The nudge's instructions name the pause, call the silence a sign that the learner does not understand, ask for the next step of the repair ladder in Bosnian and forbid repeating the question word for word, with no `[[en:`; `silence_nudge` imports with no env var and no LiveKit module. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the instructions and purity cases).
- **V13-AC-6** — `agent.py` feeds the watch from `agent_state_changed`, `user_state_changed` and `conversation_item_added`, uses `nudge_callback(session.generate_reply, …)` as its `on_silence`, and keeps the session's other options, interruptions included; the README, the Secret template and `compose/.env.example` list `TUTOR_SILENCE_SECONDS`. *Verify:* the reviewer reads the diff of `voice-agent/agent.py`, `voice-agent/README.md`, `deploy/backend-secret.example.yaml` and `compose/.env.example` against livekit-agents 1.6.4's `AgentSession` (the lines the Purpose cites), and CI's voice-agent job (`python -m py_compile *.py` and the tests) and backend job (the D07 compose test still passes).
- **V13-AC-7** — The nudge calls `generate_reply` with only `instructions` (no `user_input`, no `allow_interruptions`), and a `RuntimeError` from it, as livekit raises while the session is closing, is caught and logged, never raised. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_silence_nudge)` (the nudge-call case).

## Risks

- `agent.py` imports LiveKit, so the wiring has no test (V05). The issue's acceptance, "after the tutor's
  question and a silence, the tutor takes the next step of the ladder in Bosnian, once, without the learner
  speaking", is the owner's live call after merge (OD7), as is whether 8 seconds feels right for a beginner.
- V09's and V10's changes to `agent.py` come first (V09's `tts_node` and transcription output, V10's hint
  reading in `entrypoint` and hint publishing in the `conversation_item_added` handler); this node builds on
  their version, adds the watch to `entrypoint` and to that handler, and leaves the hints as V10 has them.
- The user state comes from Silero VAD (V05): background noise that VAD takes for speech restarts the pause, and
  a long noisy room may never nudge. Speech that STT turns into no text adds no learner turn, so a learner
  nudged once is not nudged again until they say something that is transcribed.
- A learner who interrupts the question part way leaves a cleaned, cut reply in the history; if it still has
  its `?`, the silence after it is a nudge like any other.
- The tests check the instructions' words, not what a model does with them; the reply is the model's, under the
  same prompt and the same repair-ladder rules as every other reply. `repair_check.py` (V08) plays no silence.
- With hints on (V10), the prompt allows a hint after a sign of not understanding, and the instructions call the
  silence one, so a nudge reply may carry an on-screen hint.
- The line numbers cited in the Purpose are those of 1.6.4; a livekit-agents bump re-checks them, the away
  timer and `generate_reply`'s errors most of all.
- The pause is per worker, not per learner; a per-learner setting would go through the room metadata as `hints`
  does (B20, V10), in a later node.
