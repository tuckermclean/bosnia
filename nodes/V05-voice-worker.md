# V05 — voice-worker

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| done | V01, V02, V03, V04, B04, B09 | V06, V07, V09, V10, V11, V13 | M |

**Owns:** `voice-agent/agent.py`

## Purpose

Imported from the code. `voice-agent/agent.py` is the LiveKit Agents worker that runs the voice tutor
(`python agent.py dev` or `start`, through `cli.run_app` with `entrypoint` and `prewarm`). It reads no setting
at import time (principle 5); the Groq, Deepgram, OpenAI and Azure plugins are imported inside the builders,
Silero at the top.

- `build_stt(cfg)`: Groq STT (`cfg.groq_stt_model`, `language="bs"`), or Deepgram (`language="bs"`) when
  `STT_PROVIDER=deepgram`; another value raises `ValueError`.
- `build_llm(cfg)`: Groq (`cfg.groq_llm_model`), or OpenAI when `LLM_PROVIDER=openai`; another value
  raises `ValueError`.
- `build_tts(cfg)`: Azure TTS, always, with the configured voice, language `bs-BA` and the Azure key and region
  (principle 2 puts the Azure `bs-BA` voice before latency; only the voice is configurable).
- `prewarm(proc)` loads Silero VAD once per worker process (minimum speech 0.05 s, minimum silence 0.4 s).
- `entrypoint(ctx)` calls `load_config()` (V03), connects with audio-only subscription, and reads the job's
  metadata, else the room's, as JSON (B09 sets `{level, scenario}`); unparsable metadata (with a warning) and
  non-object metadata read as empty. The level defaults to `TUTOR_DEFAULT_LEVEL`, the scenario to none. It
  builds an `AgentSession` with the VAD (loaded again with defaults if prewarm did not run), STT, LLM and TTS,
  and turn handling: interruption on (minimum 0.3 s), endpointing 0.3–2.5 s, preemptive generation and TTS on.
  Each conversation item that is a user or assistant message with text is passed to a `TurnLogger` (V04) built
  with the room name as the session id and the backend turn settings; tool calls and empty items are skipped.
  The agent's instructions are `build_system_prompt(level, scenario)` (V02); shutdown closes the turn logger.

## Tests

None: the module imports `livekit.agents` at the top, and the package's tests use the standard library only.
CI's `python -m py_compile *.py` checks its syntax after installing the dependencies (V01). A real call needs
LiveKit, Groq and Azure keys and is checked by hand (OD7).

## Changes

none: imported

## Gate

- **V05-AC-1** — The STT is Groq Whisper with language `bs` by default and Deepgram with `STT_PROVIDER=deepgram`; the LLM is Groq by default and OpenAI with `LLM_PROVIDER=openai`; an unknown provider raises `ValueError`. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_1_stt_groq_default_with_bosnian_and_model"), `voice-agent/tests/test_agent.py` ("test_v05_ac_1_stt_deepgram_when_selected"), `voice-agent/tests/test_agent.py` ("test_v05_ac_1_stt_unknown_provider_raises_value_error"), `voice-agent/tests/test_agent.py` ("test_v05_ac_1_llm_groq_default"), `voice-agent/tests/test_agent.py` ("test_v05_ac_1_llm_openai_when_selected"), `voice-agent/tests/test_agent.py` ("test_v05_ac_1_llm_unknown_provider_raises_value_error").
- **V05-AC-2** — The TTS is always Azure with language `bs-BA` and the configured voice. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_2_tts_is_azure_bs_ba_with_configured_voice"), `voice-agent/tests/test_agent.py` ("test_v05_ac_2_tts_is_azure_whatever_the_stt_and_llm_providers").
- **V05-AC-3** — The session's level and scenario come from the job's or room's JSON metadata; missing, unparsable or non-object metadata falls back to `TUTOR_DEFAULT_LEVEL` and no scenario without failing the call. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_3_job_metadata_gives_level_and_scenario"), `voice-agent/tests/test_agent.py` ("test_v05_ac_3_room_metadata_used_when_job_metadata_missing"), `voice-agent/tests/test_agent.py` ("test_v05_ac_3_job_metadata_wins_over_room_metadata"), `voice-agent/tests/test_agent.py` ("test_v05_ac_3_missing_metadata_falls_back_to_default_level"), `voice-agent/tests/test_agent.py` ("test_v05_ac_3_unparsable_metadata_falls_back_without_failing"), `voice-agent/tests/test_agent.py` ("test_v05_ac_3_non_object_metadata_falls_back_without_failing"), `voice-agent/tests/test_agent.py` ("test_v05_ac_3_metadata_without_level_keeps_scenario_and_default_level").
- **V05-AC-4** — The agent's instructions are `build_system_prompt(level, scenario)`. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_4_instructions_are_the_system_prompt_for_level_and_scenario"), `voice-agent/tests/test_agent.py` ("test_v05_ac_4_instructions_without_scenario_use_default_level").
- **V05-AC-5** — Every user and assistant message with text is passed to the turn logger with the session's level and scenario; other items are not. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_5_turn_logger_built_with_room_name_and_backend_settings"), `voice-agent/tests/test_agent.py` ("test_v05_ac_5_user_and_assistant_messages_are_logged_with_level_and_scenario"), `voice-agent/tests/test_agent.py` ("test_v05_ac_5_other_roles_are_not_logged"), `voice-agent/tests/test_agent.py` ("test_v05_ac_5_empty_text_is_not_logged"), `voice-agent/tests/test_agent.py` ("test_v05_ac_5_shutdown_closes_the_turn_logger").
- **V05-AC-6** — Interruption, endpointing and preemptive generation use the values above, and the VAD is loaded once per process in `prewarm`. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_6_session_turn_handling_values"), `voice-agent/tests/test_agent.py` ("test_v05_ac_6_prewarm_loads_vad_once_into_userdata"), `voice-agent/tests/test_agent.py` ("test_v05_ac_6_entrypoint_uses_the_prewarmed_vad_without_loading_again"), `voice-agent/tests/test_agent.py` ("test_v05_ac_6_entrypoint_loads_a_vad_when_prewarm_did_not_run"), `voice-agent/tests/test_agent.py` ("test_v05_ac_6_entrypoint_connects_audio_only").
- **V05-AC-7** — `agent.py` validates its settings only when a job starts (`load_config()` in `entrypoint`), not at import. *Verify:* `voice-agent/tests/test_agent.py` ("test_v05_ac_7_import_with_no_env_vars_works_and_loads_no_config"), `voice-agent/tests/test_agent.py` ("test_v05_ac_7_entrypoint_calls_load_config"), `voice-agent/tests/test_agent.py` ("test_v05_ac_7_entrypoint_fails_on_invalid_settings_when_the_job_starts").

## Risks

- `py_compile` checks syntax only: it does not import the module, so principle 5 (import with zero env vars) is
  not checked by CI for this file.
- A missing setting other than the three LiveKit ones raises `ConfigError` inside each job's `entrypoint`, not
  at worker start: the worker registers and takes jobs, and each call fails; principle 7 asks for a non-zero
  exit naming the key. (Without those three, livekit-agents itself refuses to start.)
- A level in the metadata other than A1–B2 makes `build_system_prompt` raise, and the call fails; the backend
  checks the level (B09), but job metadata or `TUTOR_DEFAULT_LEVEL` are not checked.
- The room metadata's shape is B04's `TutorRoomMetadata`; nothing checks that it matches what
  `_session_metadata` reads, so a change on either side shows up only in a real call.
- The app's interrupt button publishes `{"type":"interrupt"}` on the data topic `lk.interrupt` (A08); neither
  this module nor the pinned `livekit-agents` 1.6.4 handles that topic, so the agent ignores the message;
  speaking over the tutor still interrupts it (turn handling above).
- `STT_PROVIDER=deepgram` fails at the import of the plugin, which `requirements.txt` does not install (V01).
- The `turn_handling` options and event names depend on the pinned `livekit-agents` 1.6.4 API; no test pins
  them, so a version bump can break them unnoticed until a real call.
