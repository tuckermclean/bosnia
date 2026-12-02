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
- limited per user: 30 translations in any minute, counted in memory per backend process (like OD3's per-pod
  limits); the 31st answers 429 with a message to try again shortly, and other users are not affected;
- translated by a `Translator` (`translate(text) -> Promise<string>`) in `AppDeps`, so tests use a fake. The real
  one, `createGroqTranslator()`, asks a Groq chat model (`GROQ_TRANSLATE_MODEL`, default `openai/gpt-oss-120b`,
  the model issue #77 found working) to translate the Bosnian to English and answer with the translation only;
- failures: a missing `GROQ_API_KEY`, or no translator in `AppDeps`, answers 503 "translation is unavailable"
  through B15's `FeatureUnavailableError` (principle 7); a provider error or an empty answer is a 502 with
  "translation failed"; a bad body is a 400.

The app (A17) caches each line's translation for the call, so the route caches nothing.

## Tests

`backend/test/tutor-translate.test.ts` (vitest, PGlite, a fake translator, no key, no network). The fake is
added to `backend/test/helpers.ts` next to the existing fakes.

- **Translate.** A signed-in `POST /api/tutor/translate` with `{text: "Kako se zoveš?"}` answers 200
  `{translation: "What's your name?"}` from the fake, which got the trimmed text.
- **Auth.** Without a token: 401, and the fake is not called.
- **Body.** No `text`, an empty or whitespace `text`, a non-string, and 501 characters: 400 each, the fake not
  called.
- **Limit.** The same user's 31st request within a minute is a 429 and the fake is not called for it; another
  user's request at that moment is a 200; with the clock moved on a minute (fake timers), the first user gets a
  200 again.
- **Failures.** A fake that throws answers 502 "translation failed"; one that returns an empty string answers 502;
  an app built without a translator answers 503 with "translation is unavailable" and no setting's name;
  `createGroqTranslator("")` throws B15's `FeatureUnavailableError` naming `GROQ_API_KEY` without a network call.
- **Settings.** `env.GROQ_TRANSLATE_MODEL` defaults to `openai/gpt-oss-120b` and is read from the environment.

Today the route does not exist (404).

## Changes

- `backend/src/services/groq.ts` (B04): a `Translator` interface and `createGroqTranslator(apiKey =
  env.GROQ_API_KEY, model = env.GROQ_TRANSLATE_MODEL)`, which checks the key like the transcriber and calls
  `groq-sdk`'s chat completions with a short system prompt and temperature 0.
- `backend/src/deps.ts` (B04): `AppDeps` gets an optional `translator`.
- `backend/src/routes/tutor.ts` (B09, B20): the translate route, with the per-user limit kept in the route's
  closure, so each built app has its own counts.
- `backend/src/index.ts` (B10): passes `createGroqTranslator()` in the app's deps.
- `backend/src/env.ts` (B02): `GROQ_TRANSLATE_MODEL`, default `openai/gpt-oss-120b`.
- `.env.example` (R02): `GROQ_TRANSLATE_MODEL` with its default and a one-line comment.
- `backend/test/helpers.ts` (B04): `fakeTranslator(...)`.
- `backend/test/tutor-translate.test.ts`: new, the cases above.
- No new dependency (principle 6): `groq-sdk` is already one.

## Gate

- **B21-AC-1** — A signed-in `POST /api/tutor/translate` with a Bosnian `text` answers `{translation}` from the translator; without a token it is a 401 and a bad body is a 400, neither calling the translator. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts` (the translate, auth and body cases).
- **B21-AC-2** — A user's 31st translation within a minute is a 429 without a translator call, other users are not limited, and the user can translate again after the minute. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts` (the limit cases).
- **B21-AC-3** — A provider error or an empty translation is a 502 "translation failed", and a missing Groq key or translator is a 503 "translation is unavailable" that names no setting. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts` (the failure cases).
- **B21-AC-4** — The real translator uses `GROQ_TRANSLATE_MODEL` (default `openai/gpt-oss-120b`), which `.env.example` documents, the server passes it in the app's deps, and the existing backend tests and typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-translate.test.ts test/tutor.test.ts test/missing-keys.test.ts` (the settings case and the existing files), the reviewer reads the diffs of `backend/src/index.ts` and `.env.example`, `npm run typecheck -w @bosanski/backend` and CI's backend job.

## Risks

- The real Groq call has no test (it needs a key). Whether a translation comes back "within a couple of seconds"
  is the owner's post-merge check on the deployed stack (OD7).
- The limit is per process, so with two backend replicas a user can make up to twice the limit; it is there to
  stop a runaway client, not to meter use.
- Groq retires models (issue #77); `GROQ_TRANSLATE_MODEL` lets the owner move without a release, and a retired
  model shows as a 502 on every translation until it does. The compose and Kubernetes examples (D07, D03) do not
  list the setting, so they use the default.
- The route translates any text a signed-in user sends, not only the tutor's lines, within the limit.
