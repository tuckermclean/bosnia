# A17 — tutor-translate-ui

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A08, A16 | none | M |

**Owns:** `app/__tests__/tutor-translate.test.tsx`
**Resolves:** #82

## Purpose

Issue #82 asks that every tutor line in the call's transcript get a translate control: tapping it shows an
English translation under the line. The backend answers `POST /api/tutor/translate` with `{text}` →
`{translation}` (B21). A16 renders the transcript of both call components through the shared `TutorTranscript`.

This node adds the control to `TutorTranscript`:

- each tutor line has a **Translate** control (accessibility label "Translate", testID `translate-button`);
- tapping it asks `tutorApi.translateTutorLine(text)` for the line's text and shows "Translating…", then the
  English under the line, below any hint (testID `tutor-translation`);
- each text is translated at most once per call: tapping again hides or shows the translation without a request,
  and another line with the same text reuses it; the cache lives in the call's state and goes with the call;
- a failure shows a quiet "Couldn't translate" under that line; tapping again tries again; the call, its status
  and its other lines carry on, and no error screen is shown.

## Tests

`app/__tests__/tutor-translate.test.tsx` (jest-expo, no key, no network). `@/api`'s tutor client is mocked as
each case sets; the call components are mocked as in A16's tests.

- **Client.** `translateTutorLine("Kako se zoveš?")` posts `{text: "Kako se zoveš?"}` to `/tutor/translate`
  through the API client and returns the answer's `translation`.
- **Translate.** `TutorTranscript` with two lines: pressing the first line's control shows "Translating…", then
  the mocked "What's your name?" under that line and not under the other.
- **Cache.** Pressing it again hides the translation and a third press shows it, with one request in all; a
  second line with the same text shows the translation with no new request.
- **Failure.** A rejected request shows "Couldn't translate" under the line, the other lines and the call stay as
  they were, and pressing again makes a new request that can succeed.
- **Calls.** The web call component (by its file) and the native one show the control on each tutor line.

Today `TutorTranscript` has no control and the client has no translate call.

## Changes

- `app/src/api/tutor.ts` and `app/src/types/api.ts` (A03): `translateTutorLine(text)` and its request and
  response types.
- `app/src/features/tutor/TutorTranscript.tsx` (A16): the control, the states above and the per-call cache.
- `app/src/features/tutor/VoiceCallLive.tsx` and `VoiceCallLive.web.tsx` (A08, A16): only what the transcript
  needs to keep its cache for the call, if anything.
- `app/__tests__/tutor-translate.test.tsx`: new, the cases above.

## Gate

- **A17-AC-1** — The API client posts a line's text to `/tutor/translate` and returns its `translation`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-translate.test.tsx)` (the client case).
- **A17-AC-2** — Pressing a tutor line's Translate control shows the English under that line, in both call components. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-translate.test.tsx)` (the translate and calls cases).
- **A17-AC-3** — Each text is translated at most once per call: toggling and a second line with the same text make no new request. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-translate.test.tsx)` (the cache cases).
- **A17-AC-4** — A failed translation shows "Couldn't translate" under its line, leaves the call and its other lines as they were, and can be retried. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-translate.test.tsx)` (the failure case).
- **A17-AC-5** — The hints tests and the call's existing tests pass, and the app typecheck passes. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-hints.test.tsx src/features/tutor/__tests__/voice-tutor.test.tsx __tests__/web-voice-tutor.test.tsx)`, `(cd app && npx tsc --noEmit)` and CI's app job.

## Risks

- "Tapping translate shows English within a couple of seconds" depends on Groq's latency and is the owner's
  post-merge check on the deployed stack (OD7).
- A line that is still being spoken grows after a tap; its translation covers the text at the tap, and the
  control offers a new translation once the text has changed.
- A translation is a model's English, unreviewed; it is shown as an aid, not as course content.
