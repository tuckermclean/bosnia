# V11 — served-llm-model

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V01, V02, V03, V05, V08, V09, D03, D07 | none | S |

**Owns:** `voice-agent/model_check.py`
**Resolves:** #77

## Purpose

The voice agent's default LLM, `GROQ_LLM_MODEL` `llama-3.3-70b-versatile` (`voice-agent/config.py`, V03), is no
longer served to a current Groq key (issue #77, seen 2026-12-02): Groq's `GET /openai/v1/models` does not list
it and a chat completion with it answers 404, so with the default settings the tutor fails at its first reply.
`whisper-large-v3-turbo`, the default `GROQ_STT_MODEL`, is still listed. `openai/gpt-oss-120b` answered a
Bosnian prompt correctly in 0.17 s, and the test deployment runs with it; B21's translator uses it too.

The old name is also the default in `voice-agent/repair_check.py` (V08, `DEFAULT_MODEL`), and the docs name it:
the docstring of `voice-agent/agent.py` (V05), a comment in `config.py`, `voice-agent/README.md` and a comment in
`voice-agent/requirements.txt` (V01), `compose/.env.example` (D07) and `deploy/backend-secret.example.yaml`
(D03). The root `.env.example` names no LLM model and stays as it is.

Nothing checks at start-up that the configured models are served. `agent.py` calls `load_config()` only in
`entrypoint`, which runs when a call is dispatched to the worker, so a missing key also shows only at the first
call: the worker registers with LiveKit and looks healthy until then.

This node:

- makes `openai/gpt-oss-120b` the default `GROQ_LLM_MODEL`, as a constant `DEFAULT_GROQ_LLM_MODEL` in
  `config.py` that `repair_check.py` uses as its default too, and names it wherever the old default was named;
- adds a pure start-up check, `voice-agent/model_check.py`, that `agent.py` runs before `cli.run_app` for the
  subcommands that run the worker or a session (`start`, `dev`, `console` and `connect` in livekit-agents
  1.6.4; not `download-files` or `--help`). It loads the configuration, so a missing key fails there, asks each
  selected provider once for the models the key may use, and exits non-zero with a message naming the setting
  when the key is rejected or a selected model is not listed (principle 7).

The models checked are those of the selected providers: `GROQ_LLM_MODEL` when `LLM_PROVIDER=groq`,
`GROQ_STT_MODEL` when `STT_PROVIDER=groq` (one Groq request covers both), and `OPENAI_LLM_MODEL` when
`LLM_PROVIDER=openai`. Deepgram and Azure are not checked. When the model list cannot be fetched (a network
error, a timeout, a 5xx), the worker logs a warning naming the provider and starts: a provider's outage at a
pod's start must not turn into a crash loop.

Issue #77's markdown point (gpt-oss puts `**bold**` around words, which the voice can read out) is V09's: its
cleaner strips markdown from every reply on the way to TTS and to the transcript, and its tests include a reply
in `**bold**`. This node depends on V09, so the default moves to gpt-oss only once that cleaner is in place, and
its change to `agent.py` comes after V09's.

## Tests

`voice-agent/tests/test_model_check.py` (unittest, standard library only, no key, no network), in V02's test
folder. Settings come from `unittest.mock.patch.dict(os.environ, ..., clear=True)` with placeholder values, and
the model list from a fake `list_models(provider, api_key)` that records its calls and returns a fixed list of
ids or raises.

- **Defaults.** With the required settings only, `load_config().groq_llm_model` is `openai/gpt-oss-120b` and
  `groq_stt_model` is `whisper-large-v3-turbo`; with `GROQ_LLM_MODEL` set, that value. `repair_check.DEFAULT_MODEL`
  is `config.DEFAULT_GROQ_LLM_MODEL`.
- **Check.** `check_models(cfg, list_models)`:
  - both Groq models listed: no error, no warning, and one call, for `groq`;
  - `GROQ_LLM_MODEL` not listed: a `ConfigError` whose message names `GROQ_LLM_MODEL`, the model and at least
    one listed id; `GROQ_STT_MODEL` not listed: one naming `GROQ_STT_MODEL`;
  - `LLM_PROVIDER=openai` with its model not listed: a `ConfigError` naming `OPENAI_LLM_MODEL`, after a call for
    `openai`; `STT_PROVIDER=deepgram`, `LLM_PROVIDER=groq`: only `GROQ_LLM_MODEL` is checked;
  - the fake raises `ModelListRejected`: a `ConfigError` naming `GROQ_API_KEY` whose message does not contain
    the key's value;
  - the fake raises `ModelListUnavailable`: no error, and a warning naming the provider.
- **Subcommands.** `runs_worker(argv)` is true for `start`, `dev`, `console` and `connect`, and false for
  `download-files`, `--help` and no subcommand.
- **Start-up.** `run_startup_check(argv, list_models, err)`:
  - `["agent.py", "start"]` with every model listed returns 0;
  - with `GROQ_LLM_MODEL` not listed, returns 1 and writes a message naming it to `err`;
  - with the fake raising `ModelListRejected`, returns 1 and writes a message naming `GROQ_API_KEY`;
  - with `GROQ_API_KEY` unset, returns 1, writes a message naming it and makes no `list_models` call;
  - `["agent.py", "download-files"]` with no settings at all returns 0 and makes no call.
- **Purity.** Importing `model_check` needs no env var and no LiveKit package (principle 5).

Today `model_check.py` does not exist and `load_config()` defaults to `llama-3.3-70b-versatile`.

## Changes

- `voice-agent/config.py` (V03): `DEFAULT_GROQ_LLM_MODEL = "openai/gpt-oss-120b"`, the default of
  `GROQ_LLM_MODEL`; the comment that names the old model names it.
- `voice-agent/model_check.py`: new, standard library only, reads no env var at import:
  - `ModelListRejected` and `ModelListUnavailable` (exceptions);
  - `check_models(cfg, list_models) -> list[str]`: the warnings, or `config.ConfigError` as above;
  - `fetch_model_ids(provider, api_key, timeout=10.0) -> list[str]`: `GET https://api.groq.com/openai/v1/models`
    or `https://api.openai.com/v1/models` with `Authorization: Bearer <key>`, the `data[].id` of the answer; a
    401 or 403 raises `ModelListRejected`, any other failure `ModelListUnavailable`; it never logs the key;
  - `runs_worker(argv) -> bool`;
  - `run_startup_check(argv, list_models, err=sys.stderr) -> int`: 0 when `argv` does not run the worker; else
    `load_config()` and `check_models`, warnings logged, 0; a `ConfigError` written to `err`, 1.
- `voice-agent/agent.py` (V05): under `if __name__ == "__main__":`, `run_startup_check(sys.argv,
  fetch_model_ids)` before `cli.run_app`, and `sys.exit` with its code when it is not 0; the docstring names the
  new default. `entrypoint` keeps its own `load_config()`.
- `voice-agent/repair_check.py` (V08): `DEFAULT_MODEL` is `config.DEFAULT_GROQ_LLM_MODEL`; the docstring drops
  the note that issue #77 may require `--model`.
- `voice-agent/README.md` and `voice-agent/requirements.txt` (V01): the new default; the README says a worker
  exits at start when a key is missing or rejected or a selected model is not served, naming the setting.
- `compose/.env.example` (D07) and `deploy/backend-secret.example.yaml` (D03): the new default.
- `voice-agent/tests/test_model_check.py`: new, the cases above.

## Gate

- **V11-AC-1** — `load_config()` defaults `GROQ_LLM_MODEL` to `openai/gpt-oss-120b` (`config.DEFAULT_GROQ_LLM_MODEL`), still takes the env var when it is set, and `repair_check.py` defaults to the same constant. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_model_check)` (the defaults cases).
- **V11-AC-2** — No tracked file outside the spec files names `llama-3.3-70b-versatile`; the README, `requirements.txt`, `compose/.env.example`, `deploy/backend-secret.example.yaml` and `agent.py`'s docstring name `openai/gpt-oss-120b`, and the README describes the start-up check. *Verify:* `git grep -n 'llama-3.3-70b-versatile' -- ':!nodes/' ':!SPEC.md' ':!docs/'` prints nothing, and the reviewer reads the diffs of those files.
- **V11-AC-3** — `check_models` raises a `ConfigError` naming the setting when a selected model is not listed or the provider rejects the key (without the key's value), warns when the list cannot be fetched, asks each selected provider once and checks no model of an unselected provider. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_model_check)` (the check cases).
- **V11-AC-4** — `run_startup_check` returns 1 with a message naming the setting for a worker subcommand when a key is missing (asking no provider), a key is rejected or a model is not listed, returns 0 when every model is listed, and does nothing for `download-files`, `--help` or no subcommand; `model_check` imports with no env var and no LiveKit package. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_model_check)` (the subcommand, start-up and purity cases).
- **V11-AC-5** — `agent.py` runs `run_startup_check(sys.argv, fetch_model_ids)` before `cli.run_app` and exits with its code when it is not 0, and `fetch_model_ids` asks the provider's `/models` with the key as a bearer token, maps 401 and 403 to `ModelListRejected` and every other failure to `ModelListUnavailable`, and never logs the key. *Verify:* the reviewer reads the diffs of `voice-agent/agent.py` and `voice-agent/model_check.py`, and CI's voice-agent job (`python -m py_compile *.py` and the tests).

## Risks

- gpt-oss puts markdown in its replies; V09's cleaner, merged first, strips it before TTS. Until this node is
  merged, a deployment without `GROQ_LLM_MODEL` set still has no working tutor, which waits on V09.
- `openai/gpt-oss-120b` is a reasoning model. Groq returns its reasoning outside the message content, which the
  LiveKit Groq plugin reads, and one test prompt answered in 0.17 s, but its latency and Bosnian over a whole call
  are not measured: the owner's post-merge check (OD7) runs `latency_probe.py` and `repair_check.py` with the new
  default and records the result. If another model does better, `GROQ_LLM_MODEL` switches without a release.
- The check runs once, at start. A model retired while the worker runs still fails mid-call; the worker's next
  start then fails at once, naming it.
- A worker started while the provider's model list is unreachable starts unchecked, with a warning.
- A listed model can still refuse a request (rate limits, a model being retired); the check only proves the key
  may use it.
- `fetch_model_ids` has no keyless test (it needs the network); its mapping of answers is the reviewer's to read.
- Start-up now needs the full configuration and one request (at most 10 s) to the provider before the worker
  registers; `download-files`, which an image build may run, needs neither.
