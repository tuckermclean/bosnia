# A24 — app-fetch-stub

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A01, A03 | none | S |

**Owns:** `app/jest.setup.ts`, `app/__tests__/fetch-stub.test.ts`
**Resolves:** #137

## Purpose

`AGENTS.md` says no test uses the network, but nothing in the app's jest config guards the global `fetch`. Under
the installed `jest-expo` preset (A01's `jest` key in `app/package.json`) the preset's own setup file replaces it
with `expo/fetch` on a stubbed native module (`expo/src/winter`): that `fetch` opens no connection and resolves with
an empty response (no `status`), which A03's client turns into an `ApiError`. So an app test that renders a screen
calling the API client (A03) without mocking `@/api` or `fetch` gets a silent, meaningless answer instead of a
plain failure, and it would reach a real server if a later preset stopped replacing `fetch` with a stub. Since B26
the lesson runner posts each answered exercise with `void progressApi.recordAnswer(...).catch(() => {})`, so
`app/src/features/lesson/__tests__/lesson-runner.test.tsx`, `app/__tests__/lesson-voice.test.tsx` and
`app/__tests__/lesson-autoplay.test.tsx` call `fetch('http://localhost:3000/api/progress/answer')` for each
answer; the runner swallows the error and the suites pass.

With this node, `app/package.json`'s `jest` key has a `setupFiles` entry, `<rootDir>/jest.setup.ts`, which jest
runs in every app test file after the preset's own setup files. It sets `globalThis.fetch` to a function that
opens no connection and returns a rejected promise: an `Error` whose message names the requested URL and says
that the test did not mock `fetch`. A test that needs `fetch` mocks it as the app's tests do today (assigning
`globalThis.fetch`, or `jest.spyOn(globalThis, 'fetch')`), and gets its mock's answers. Through the API client the
rejection reaches the caller as A03's `NetworkError` with the stub's error as its `cause`, as an unreachable
backend does in the app, so the lesson runner's quiet post and every existing test behave as they do now. No
existing test line changes.

## Tests

`app/__tests__/fetch-stub.test.ts` (jest-expo, no key, no network). It does not mock `fetch`; `expo-secure-store`
is mocked (as `app/__tests__/web-auth.test.tsx` mocks it) so that the API client reads no token.

- **Rejects, naming the URL.** `fetch('http://localhost:3000/api/progress/answer', { method: 'POST' })` rejects
  with an `Error` whose message contains `http://localhost:3000/api/progress/answer`; so does a call with
  `new URL('http://localhost:3000/api/courses')`, whose message contains that address.
- **Through the API client.** `progressApi.recordAnswer({ exerciseId: 'e1', correct: true })` (A03, `@/api`
  unmocked) rejects with a `NetworkError` whose `cause` is an `Error` whose message contains
  `/api/progress/answer`.
- **A test's own mock wins.** After `globalThis.fetch = jest.fn().mockResolvedValue(<a 200 response>)` a call
  gets that response; after `jest.spyOn(globalThis, 'fetch').mockResolvedValue(<a 200 response>)` a call gets
  that response, and after `mockRestore()` a call rejects with the stub's error again.
- **Survives a mock reset.** After `jest.resetAllMocks()` a call still rejects with the stub's error.
- **The config.** `app/package.json`'s `jest.setupFiles` contains `<rootDir>/jest.setup.ts`, and its `preset` is
  still `jest-expo`.

Today the rejection, API-client, reset and config cases fail, and so does the spy case's last step (the stub after
`mockRestore()`): with no stub, the preset's `expo/fetch` resolves with an empty response, which the API client
turns into an `ApiError`. The case that assigns `globalThis.fetch` passes today and must keep passing.

## Changes

- `app/jest.setup.ts`: new. Sets `globalThis.fetch` to a plain function (not a `jest.fn`, so a reset of the mocks
  does not clear it) that returns a rejected promise, the `Error` naming the URL (a string, a `URL` or a
  `Request`'s `url`) and saying that the test did not mock `fetch`. It imports nothing from the app and opens no
  connection; it type-checks under the app's `strict` tsconfig.
- `app/package.json` (A01): the `jest` key gets `"setupFiles": ["<rootDir>/jest.setup.ts"]`. The preset, resolver,
  `testTimeout`, `transformIgnorePatterns`, dependencies and scripts do not change, so `app/package-lock.json`
  does not change.
- `app/__tests__/fetch-stub.test.ts`: new, the cases above.

## Gate

- **A24-AC-1** — In an app test that does not mock `fetch`, a call to the global `fetch` rejects with an `Error` whose message names the requested URL, for a string and for a `URL` argument, and still does after `jest.resetAllMocks()`; the stub opens no connection. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/fetch-stub.test.ts)`; the reviewer reads `app/jest.setup.ts` and finds no call to Node's `fetch`, `http` or a socket.
- **A24-AC-2** — With `@/api` and `fetch` unmocked, `progressApi.recordAnswer` rejects with a `NetworkError` whose `cause` is the stub's error naming `/api/progress/answer`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/fetch-stub.test.ts)`.
- **A24-AC-3** — A test's own `fetch` mock, assigned to `globalThis.fetch` or made with `jest.spyOn(globalThis, 'fetch')`, answers in place of the stub, and the stub answers again after the spy's `mockRestore()`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/fetch-stub.test.ts)`.
- **A24-AC-4** — `app/package.json`'s `jest` key keeps the `jest-expo` preset and lists `<rootDir>/jest.setup.ts` in `setupFiles`; nothing else in `app/package.json` or `app/package-lock.json` changes. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/fetch-stub.test.ts)`; the reviewer diffs the two files with `main`.
- **A24-AC-5** — The existing app tests pass with no line changed, among them the ones that render the lesson runner or mock `fetch`; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath src/features/lesson/__tests__/lesson-runner.test.tsx __tests__/lesson-voice.test.tsx __tests__/lesson-autoplay.test.tsx __tests__/lesson-answers.test.tsx src/api/__tests__/client.test.ts __tests__/web-auth.test.tsx __tests__/web-pronunciation.test.ts __tests__/auth-form-messages.test.tsx)`; the reviewer diffs every existing app test file with `main`; CI's evidence in the PR.

## Risks

- A test written later that needs `fetch` and forgets to mock it now fails with the stub's error instead of
  reaching a server; the error's message names the URL so the cause is plain.
- The stub replaces `fetch` only. `XMLHttpRequest`, `WebSocket` (LiveKit) and Node's `http` stay as they are; the
  app's tests mock LiveKit, and no app code uses the others directly today.
- A test that saves `globalThis.fetch` and puts it back afterwards (as `app/__tests__/web-pronunciation.test.ts`
  does) now puts back the stub, which is what it should get.
- Jest adds the project's `setupFiles` after the preset's; a later `jest-expo` or React Native preset that sets
  `fetch` in its own setup is overridden by this one, which is the intent.
