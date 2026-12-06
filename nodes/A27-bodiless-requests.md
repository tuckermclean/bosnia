# A27 — bodiless-requests

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A01, A03, A22 | none | S |

**Owns:** `app/__tests__/bodiless-requests.test.ts`
**Resolves:** #155

## Purpose

Finishing a session in the app always shows "Couldn't save your progress.", and **Try again** fails the same way, so
a session is never completed and earns no XP, streak or crown. A03's `doFetch` (`app/src/api/client.ts`) sets
`Content-Type: application/json` on every request that has no `formData`, including one with no body. A22's
`sessionsApi.complete(id)` posts `/api/sessions/:id/complete` with no body, and Fastify (B10's server) refuses a
`POST` whose content type is `application/json` and whose body is empty: its JSON parser answers 400
(`FST_ERR_CTP_EMPTY_JSON_BODY`, which the backend's error handler sends as `{"error":"Bad Request"}`) before the
route's handler or its auth runs. The same `POST` without the header is answered 200 with the result. A fixed
lesson's `lesson-complete` sends a body and is not affected. Today `sessionsApi.complete` is the app's only call
that sends a `POST`, `PUT`, `PATCH` or `DELETE` with no body; any later one would fail the same way.

With this node, `doFetch` sends `Content-Type: application/json` only when it sends a JSON body (a request with a
`body` other than `undefined` and no `formData`). A request with neither `body` nor `formData` carries no
`Content-Type`, and a `formData` request still carries none set by the client, as A03 and A12 have it. The method,
the URL, the JSON body, the `Authorization` header, the 401 refresh-and-retry and the error mapping stay as A03 has
them.

A test that only asserts on the headers a mocked `fetch` receives would not have caught this, because the failure
is the server's answer to those headers. The new test drives the app's real client (`@/api`, with `doFetch`
unmocked) against a real Fastify instance: the test's `fetch` hands each request, unchanged, to the instance's
`inject` and returns its reply. Fastify becomes an app devDependency, pinned at the version the backend runs, so
the instance parses requests as the backend's server does.

## Tests

`app/__tests__/bodiless-requests.test.ts` (jest-expo, no key, no network, principle 4). `expo-secure-store` is
mocked as an in-memory map (as `app/__tests__/web-auth.test.tsx` mocks it), holding an access and a refresh token.

The test builds one Fastify instance (`fastify` from the app's devDependencies) with its default content-type
parsers: no `addContentTypeParser`, no `removeContentTypeParser`. Its routes, under `/api` as `apiUrl` builds
them, answer with what they received: `{ contentType, body, authorization }`, where `contentType` is the
request's `content-type` header or `null` and `body` is the parsed body or `null`. The routes are
`POST /api/sessions/:id/complete`, `POST /api/sessions/:id/answers`, `POST /api/progress/lesson-complete`,
`POST /api/tutor/session`, `POST /api/auth/login`, `POST /api/auth/refresh` (answering a new token pair), and
`POST`, `PUT`, `PATCH` and `DELETE` on one probe path. The test assigns `globalThis.fetch` (A24's way of mocking
it) to a function that passes the URL's path and query, the method, the headers and the body of each call to the
instance's `inject` unchanged, and returns a response with the reply's status and body text. A case that needs a
401 sets the route to answer 401 to the first access token.

- **Complete.** `sessionsApi.complete('s1')` resolves with the route's reply, and the route saw no content type,
  no body and `Bearer <access token>`. Today it rejects with an `ApiError` of status 400.
- **Every method without a body.** `api.post(path)`, `api.put(path)`, `api.patch(path)` and `api.del(path)` on the
  probe path, and `apiRequest(path, { method: 'POST' })`, each resolve with the route's reply, which saw no content
  type and no body. Today the `POST`, `PUT`, `PATCH` and `DELETE` calls reject with a 400.
- **The retry.** `sessionsApi.complete('s1')` whose first answer is a 401 refreshes once through
  `/api/auth/refresh` and retries with the new token; the retry reaches the route with no content type and the call
  resolves with its reply.
- **Bodies unchanged.** `sessionsApi.answer('s1', <answer>)`, `progressApi.completeLesson(<payload>)`,
  `tutorApi.startTutorSession()` (which posts `{}`), `authApi.login(<credentials>)`, `api.post(path, {})` and
  `api.put(path, { a: 1 })` each reach their route with the content type `application/json` and a parsed body equal
  to what was sent.
- **Every bodiless call is covered.** For each function in `app/src/api/` that sends a `POST`, `PUT`, `PATCH` or
  `DELETE` without a body (today `sessionsApi.complete` alone), the test has a case like **Complete**.

Today the complete, method and retry cases fail; the bodies case passes and must keep passing.

## Changes

- `app/src/api/client.ts` (A03): `doFetch` sets `Content-Type: application/json` only when `options.formData` is
  unset and `options.body` is not `undefined`. Nothing else in the client changes.
- `app/package.json` (A01): `devDependencies` gains `fastify`, pinned exactly at the version the root
  `package-lock.json` resolves for the backend's `fastify` (`5.10.0` today). Its `jest` key, scripts and other
  dependencies do not change.
- `app/package-lock.json` (A01): the entries `npm install` in `app/` adds for `fastify` and its dependencies; no
  package already in the lockfile changes version.
- `app/__tests__/bodiless-requests.test.ts`: new, the cases above.

## Gate

- **A27-AC-1** — With `@/api` and `doFetch` unmocked and `fetch` handing each request unchanged to a Fastify instance's `inject` (default content-type parsers), `sessionsApi.complete('s1')` resolves with the route's reply, and the route saw no `content-type`, no body and `Bearer <access token>`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/bodiless-requests.test.ts)`.
- **A27-AC-2** — Through the same instance, `api.post`, `api.put` and `api.patch` without a body, `api.del`, and `apiRequest(path, { method: 'POST' })` each resolve with the route's reply, which saw no `content-type` and no body. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/bodiless-requests.test.ts)`.
- **A27-AC-3** — A bodiless `sessionsApi.complete` answered 401 refreshes once and retries with the new token; the retry reaches the route with no `content-type` and the call resolves with its reply. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/bodiless-requests.test.ts)`.
- **A27-AC-4** — Calls with a JSON body (`sessionsApi.answer`, `progressApi.completeLesson`, `tutorApi.startTutorSession()`, `authApi.login`, `api.post(path, {})`, `api.put(path, { a: 1 })`) reach the route with `content-type: application/json` and a parsed body equal to what was sent. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/bodiless-requests.test.ts)`.
- **A27-AC-5** — Every function in `app/src/api/` that sends a `POST`, `PUT`, `PATCH` or `DELETE` without a body has a case in the new test that runs it through the Fastify instance as in A27-AC-1. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/bodiless-requests.test.ts)`; the reviewer lists the calls of `api.post`, `api.put`, `api.patch`, `api.del` and `apiRequest` in `app/src/api/` and finds each bodiless one in the test.
- **A27-AC-6** — `app/package.json` lists `fastify` in `devDependencies` at exactly the version the root `package-lock.json` resolves for the backend's `fastify`, and nothing else in it changes; `app/package-lock.json` adds `fastify` and its dependencies and changes no existing package's version. *Verify:* the reviewer diffs both files with `main`; the `app` job of `CI` (`npm ci`, `npx tsc --noEmit`, `npx jest`) passes, CI's evidence in the PR.
- **A27-AC-7** — The existing app tests pass with no line changed, among them A03's, A12's, A22's and A24's; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath src/api/__tests__/client.test.ts __tests__/web-pronunciation.test.ts __tests__/session-runner.test.tsx __tests__/fetch-stub.test.ts __tests__/web-auth.test.tsx __tests__/tutor-session.test.tsx)`; the reviewer diffs every existing app test file with `main`; CI's evidence in the PR.

## Risks

- Fastify runs inside the jest-expo environment. If the preset's environment or resolver cannot load it, the new
  test file may set jest's `node` environment in its docblock; the client under test is still the app's own code.
  Under jest, `inject`'s `light-my-request` loads `cookie` 2.x, which ships ESM only and is not transformed (the
  `node` environment does not help); the test stubs `cookie` with `jest.mock`, which `inject` uses only to
  serialise its `cookies` option, which the test does not set. Fastify's parsers and routing stay real.
- The Fastify in the test parses as the backend's does only while the two versions match. The pin makes a backend
  bump that leaves the app behind visible in review; it does not catch it by itself.
- `inject` sends a bodiless request without a `content-length` header, where a browser sends `content-length: 0`;
  Fastify runs its JSON parser on both, and answers both 400 when the content type is `application/json`.
- A `DELETE` with a JSON content type and no body is answered 400 by Fastify 5.10.0 like the other methods (the
  RED run showed it); the content-type assertion would still show that case red if a later Fastify let it through.
- The added devDependency grows the app's install in CI; it is not bundled into the app.
