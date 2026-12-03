# B21 — tutor-translate

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B02, B04, B09, B10, B20, R02 | none | M |

**Owns:** `backend/test/tutor-translate.test.ts`
**Resolves:** #82

## Purpose

Issue #82 asks for tap to translate in the voice call's transcript: the learner taps a tutor line and sees its
English under it (A17). Translation needs an LLM, and the keys stay server-side (principle 1), so the backend
answers it. The backend already holds the Groq key and calls Groq for pronunciation (`backend/src/services/
groq.ts`, B04); it has no chat model setting and no translate route.

This node adds `POST /api/tutor/translate`:

- signed in (B05's `requireAuth`); body `{text}`, a non-empty string of at most 500 characters once trimmed;
  answer `{translation}`, the text in natural English;
- limited per user with `@fastify/rate-limit`, the plugin B19 adds and registers in `buildApp` with
  `global: false` (spec PR #80, issue #74), not a limiter of this node's own: the route carries the plugin's
  route-level config, keyed by the signed-in user's id and counted after authentication, so a request without a
  token is a 401 and is not counted. The server allows 30 translations per user per minute, counted in memory per
  backend process (like OD3's per-pod limits); over the limit the answer is the plugin's 429 with `Retry-After`,
  as B19's routes answer, and other users are not affected. As with B19's auth limit, `buildApp(deps)` without
  options limits nothing; the limit comes from `buildApp`'s options, which `serverOptions(settings)` fills;
- translated by a `Translator` (`translate(text) -> Promise<string>`) in `AppDeps`, so tests use a fake. The real
  one, `createGroqTranslator()`, asks a Groq chat model (`GROQ_TRANSLATE_MODEL`, default `openai/gpt-oss-120b`,
  the model issue #77 found working) to translate the Bosnian to English and answer with the translation only;
- failures: a missing `GROQ_API_KEY`, or no translator in `AppDeps`, answers 503 "translation is unavailable"
  through B15's `FeatureUnavailableError` (principle 7); a provider error or an empty answer is a 502 with
  "translation failed"; a bad body is a 400. The key is checked when a translation is asked for, as the
  transcriber checks it, not when the translator is made: `createGroqTranslator("")` returns a translator, so
  the server boots without `GROQ_API_KEY` and only translation is unavailable.

The app (A17) caches each line's translation for the call, so the route caches nothing.

## Tests

`backend/test/tutor-translate.test.ts` (vitest, PGlite, a fake translator, no key, no network). The fake is
added to `backend/test/helpers.ts` next to the existing fakes.

- **Translate.** A signed-in `POST /api/tutor/translate` with `{text: "Kako se zoveš?"}` answers 200
  `{translation: "What's your name?"}` from the fake, which got the trimmed text.
- **Auth.** Without a token: 401, and the fake is not called.
- **Body.** No `text`, an empty or whitespace `text`, a non-string, and 501 characters: 400 each, the fake not
  called.
- **Limit.** With the app built with a translate limit of `max` per window in its options (a small `max`, as
  B19's tests use), the same user's `max + 1`th request within the window is a 429 with `Retry-After` and the
  fake is not called for it; another user's request at that moment is a 200; a request without a token is a 401
  and uses none of the count; after the window (moved on as B19's tests move it), the first user gets a 200
  again. `buildApp(deps)` without options answers more than 30 requests from one user with no 429, and
  `serverOptions` of the default settings limits translate to 30 per user per minute.
- **Failures.** A fake that throws answers 502 "translation failed"; one that returns an empty string answers 502;
  an app built without a translator answers 503 with "translation is unavailable" and no setting's name.
- **No key.** `createGroqTranslator("")` returns without throwing; its `.translate("Kako se zoveš?")` rejects
  with B15's `FeatureUnavailableError` naming `GROQ_API_KEY`, without a network call (`groq-sdk` mocked and
  counted, as in `missing-keys.test.ts`); an app built with `translator: createGroqTranslator("")` builds and
  answers a signed-in translate with 503 "translation is unavailable" and no setting's name.
- **Settings.** `env.GROQ_TRANSLATE_MODEL` defaults to `openai/gpt-oss-120b` and is read from the environment.

Today the route does not exist (404).

## Changes

- `backend/src/services/groq.ts` (B04): a `Translator` interface and `createGroqTranslator(apiKey =
  env.GROQ_API_KEY, model = env.GROQ_TRANSLATE_MODEL)`. Like `createGroqTranscriber`, it never throws when it is
  made; its `translate()` checks the key first (`missingSettings`, then `FeatureUnavailableError("translation",
  ...)`) and only then calls `groq-sdk`'s chat completions with a short system prompt and temperature 0.
- `backend/src/deps.ts` (B04): `AppDeps` gets an optional `translator`.
- `backend/src/routes/tutor.ts` (B09, B20): the translate route, with `@fastify/rate-limit`'s route-level config
  when the app has a translate limit (keyed by the user's id, run after `requireAuth`).
- `backend/src/app.ts` (B10, B19): `BuildAppOptions` gets a translate limit (`max`, window) next to B19's auth
  limit; `buildApp` registers the plugin when either is set; `serverOptions(settings)` sets the translate limit
  to 30 per minute. No new dependency: B19 adds `@fastify/rate-limit`.
- `backend/src/index.ts` (B10): passes `createGroqTranslator()` in the app's deps; it builds the app with
  `serverOptions(env)` as B19 has it.
- `backend/src/env.ts` (B02): `GROQ_TRANSLATE_MODEL`, default `openai/gpt-oss-120b`.
- `.env.example` (R02): `GROQ_TRANSLATE_MODEL` with its default and a one-line comment.
- `backend/test/helpers.ts` (B04): `fakeTranslator(...)`.
- `backend/test/tutor-translate.test.ts`: new, the cases above.
- No new dependency (principle 6): `groq-sdk` is already one, and B19 adds `@fastify/rate-limit`.

## Gate

- **B21-AC-1** — A signed-in `POST /api/tutor/translate` with a Bosnian `text` answers `{translation}` from the translator; without a token it is a 401 and a bad body is a 400, neither calling the translator. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts` (the translate, auth and body cases).
- **B21-AC-2** — Through `@fastify/rate-limit` as B19 registers it, a user's `max + 1`th translation within the window is a 429 with `Retry-After` and no translator call, other users are not limited, a request without a token is not counted, the user can translate again after the window, `buildApp(deps)` without options limits nothing, and the server's options limit translate to 30 per user per minute. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts` (the limit cases), and the reviewer reads the diff of `backend/src/app.ts` and `backend/src/routes/tutor.ts` for the plugin's route config and no limiter of the node's own.
- **B21-AC-3** — A provider error or an empty translation is a 502 "translation failed", and a missing Groq key or translator is a 503 "translation is unavailable" that names no setting; `createGroqTranslator("")` does not throw, its `translate()` rejects with `FeatureUnavailableError` naming `GROQ_API_KEY` without a network call, and an app with that translator builds (principle 7). *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts` (the failure and no-key cases).
- **B21-AC-4** — The real translator uses `GROQ_TRANSLATE_MODEL` (default `openai/gpt-oss-120b`), which `.env.example` documents, the server passes it in the app's deps, and the existing backend tests and typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts test/tutor.test.ts test/missing-keys.test.ts` (the settings case and the existing files), the reviewer reads the diffs of `backend/src/index.ts` and `.env.example`, `npm run typecheck -w @bosanski/backend` and CI's backend job.

## Risks

- The real Groq call has no test (it needs a key). Whether a translation comes back "within a couple of seconds"
  is the owner's post-merge check on the deployed stack (OD7).
- The limit is per process, so with two backend replicas a user can make up to twice the limit; it is there to
  stop a runaway client, not to meter use.
- The limit rests on B19 (spec PR #80, not yet on `main`): its dependency, its `buildApp` options and
  `serverOptions`. B21 is not built before B19 is merged; if B19's design changes before then, the limit
  follows it.
- Groq retires models (issue #77); `GROQ_TRANSLATE_MODEL` lets the owner move without a release, and a retired
  model shows as a 502 on every translation until it does. The compose and Kubernetes examples (D07, D03) do not
  list the setting, so they use the default.
- The route translates any text a signed-in user sends, not only the tutor's lines, within the limit.
