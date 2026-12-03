# B25 — cors-allowlist

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B02, B10, B19, R02, D04, D07 | none | S |

**Owns:** `backend/test/cors-allowlist.test.ts`
**Resolves:** #75

## Purpose

OD2: `backend/src/app.ts` (B10) registers `@fastify/cors` with `origin: true`, so every origin gets an
`Access-Control-Allow-Origin` that echoes it, and a page on any site can call the API from a learner's browser.
The web app does not need that: the compose stack (D07) serves the web build and the API from one origin,
through Caddy, and the native app sends no `Origin` header.

This node implements OD2's default. The server process allows cross-origin requests only from the origins listed
in a `CORS_ORIGINS` setting:

| `CORS_ORIGINS` | Allowed origins |
|---|---|
| a comma-separated list, e.g. `https://bosanski.example, http://localhost:19006` | exactly those, compared as strings |
| unset or empty, `DATABASE_URL` set (production) | none: the backend answers no cross-origin request |
| unset or empty, no `DATABASE_URL` (a local backend on PGlite) | the Expo web dev server, `http://localhost:8081` |

An entry is an origin: `http://` or `https://`, a host, and an optional `:port`, with no path, no trailing slash,
no query and no wildcard. A value with any other entry stops the boot with an error that names `CORS_ORIGINS`,
because such an entry would never match a browser's `Origin` header. Empty entries (`a,,b`, a trailing comma)
are dropped. A value whose entries are all empty (e.g. `CORS_ORIGINS=","`) counts as empty, so the default
applies. An unset or empty value in production is not an error: it falls back to same-origin only, as OD2
says, so a stack without the setting still works for its own origin.

An allowed origin's requests get `Access-Control-Allow-Origin: <origin>`, and its preflight (`OPTIONS` with
`Access-Control-Request-Method`) succeeds with the requested method and headers allowed (the app sends
`Authorization` and `Content-Type`). No `Access-Control-Allow-Credentials` header: the app authenticates with a
bearer token, not a cookie. Any other origin's requests get no `Access-Control-Allow-Origin`, its
preflight included, so the browser refuses them. CORS is enforced by the browser: the backend still answers a
request from a disallowed origin as it would without the header, and a request with no `Origin` header (a
same-origin `GET`, the native app, `curl`) is answered as today.

The compose stack sets `CORS_ORIGINS` to `https://<DOMAIN>` unless `compose/.env` sets it, like
`AUDIO_BASE_URL`. That origin is the stack's own, so it changes nothing for the web app; it makes the allowed
origin explicit.

`buildApp(deps)` without the new option keeps `origin: true`, so B10-AC-7's pinned tests in
`backend/test/dep-pins.test.ts` and `backend/test/integration.test.ts`, which build the app without options and
check that any origin is echoed, stay as they are. The server process never builds the app without it.
`serverOptions(settings)` (B19) does not change: B19's tests pin its result for its three settings exactly.

## Tests

`backend/test/cors-allowlist.test.ts` (vitest, PGlite through `createTestDb`, the fakes of `helpers.ts`, no key,
no network). Requests go through `app.inject`, except the server-process cases.

- **An allowed origin.** With `corsOrigins: ["https://allowed.example", "http://localhost:8081"]`, a request
  carrying `Origin: https://allowed.example` to `GET /health` (200), `GET /api/courses` without a token (401) and
  `POST /api/auth/login` with a registered learner (200) carries `Access-Control-Allow-Origin:
  https://allowed.example`; the same for `http://localhost:8081`. A preflight `OPTIONS /api/auth/login` with that
  `Origin`, `Access-Control-Request-Method: POST` and `Access-Control-Request-Headers: authorization,
  content-type` answers a 2xx status with `Access-Control-Allow-Origin: https://allowed.example`, an
  `Access-Control-Allow-Methods` that includes `POST` and an `Access-Control-Allow-Headers` that includes
  `authorization` and `content-type` (case-insensitive). None of these answers, the preflight included, carries
  an `Access-Control-Allow-Credentials` header.
- **A disallowed origin.** With the same list, requests carrying `Origin: https://evil.example`, `Origin:
  http://allowed.example` (another scheme), `Origin: https://allowed.example:8443` (another port) and `Origin:
  https://sub.allowed.example` carry no `Access-Control-Allow-Origin` header, on `GET /health`, `GET /api/courses`
  and `POST /api/auth/login`, and on a preflight `OPTIONS /api/auth/login` as above. `GET /health` is still
  answered 200 `{"ok":true}` and the login 200: the header is withheld, the answer is not.
- **No origin allowed.** With `corsOrigins: []`, no request carries `Access-Control-Allow-Origin`, whatever its
  `Origin` (`http://localhost:8081` included), preflights included.
- **No `Origin` header.** With `corsOrigins: ["https://allowed.example"]`, `GET /health`, a sign-up
  (`POST /api/auth/register`), a login and `GET /api/auth/me` with its token, all without an `Origin` header, are
  answered as without the option (200 each) and carry no `Access-Control-Allow-Origin`.
- **Without the option.** `buildApp(deps)` without `corsOrigins` echoes `Origin: https://anything.example` in
  `Access-Control-Allow-Origin`, as B10-AC-7's pins say.
- **The setting.** With `process.env` set before a fresh import of `backend/src/env.ts` (`vi.resetModules`), its
  exported `corsOrigins` is:
  - `["https://a.example", "http://localhost:19006"]` for `CORS_ORIGINS` `" https://a.example ,http://localhost:19006,"`;
  - `["http://localhost:8081"]` with `CORS_ORIGINS` unset, with it empty, and with it `","`, and `DATABASE_URL`
    unset;
  - `[]` with `CORS_ORIGINS` unset, with it empty, and with it `","`, and `DATABASE_URL` set to a Postgres URL;
  - the list given, whatever `DATABASE_URL` is, when `CORS_ORIGINS` is set;
  and the import throws an error whose message names `CORS_ORIGINS` for each of `https://a.example/`,
  `https://a.example/app`, `https://a.example?x=1`, `*`, `a.example`, `ftp://a.example` and
  `https://a.example, *`.
- **The server process.** The backend server is started as B10-AC-6's test starts it (`tsx src/index.ts`, no
  `DATABASE_URL`, a free port), once with `CORS_ORIGINS=https://allowed.example` and once with `CORS_ORIGINS`
  empty. In the first, `GET /health` with `Origin: https://allowed.example` carries that origin in
  `Access-Control-Allow-Origin` and with `Origin: http://localhost:8081` carries none; in the second,
  `http://localhost:8081` gets the header and `https://anything.example` none. Each server is stopped after its
  case, as B10-AC-6's test stops it.
- **The compose stack.** `compose/compose.yaml`'s backend service sets `CORS_ORIGINS` to
  `${CORS_ORIGINS:-https://${DOMAIN}}`; `compose/.env.example` names `CORS_ORIGINS`.
- **The docs.** The root `.env.example` has a `CORS_ORIGINS=` line (the R02-AC-4 pin in
  `backend/test/env.test.ts` checks it too); `README.md` names `CORS_ORIGINS` and `http://localhost:8081`;
  `DEPLOY.md` names `CORS_ORIGINS`; `FOLLOWUPS.md` no longer contains `CORS allowlist`.

## Changes

- `backend/src/env.ts`: `CORS_ORIGINS`, a string, unset and empty both meaning the default. It exports
  `corsOrigins: string[]`, the list resolved by the table above (split on commas, trimmed, empty entries
  dropped; a value with no entry left takes the default by `isLocalDb`), and throws an error naming `CORS_ORIGINS` when an entry is not an
  `http(s)` origin. The other settings do not change.
- `backend/src/app.ts`: `BuildAppOptions` gains `corsOrigins?: string[]`. Present, `@fastify/cors` allows only
  those origins (an empty list allows none); absent, it keeps `origin: true`. The preflight keeps the plugin's
  answer for an allowed origin. `credentials` stays off, so no answer carries
  `Access-Control-Allow-Credentials`. `serverOptions` and `ServerSettings` do not change; `buildApp` stays
  synchronous.
- `backend/src/index.ts`: builds the app with `{ ...serverOptions(env), corsOrigins }`, the list from
  `env.ts`. Its boot and failure handling do not change.
- `compose/compose.yaml`: the backend service's `environment` gains
  `CORS_ORIGINS: ${CORS_ORIGINS:-https://${DOMAIN}}`.
- `compose/.env.example`: `CORS_ORIGINS`, commented out, in the backend section, saying the default is
  `https://<DOMAIN>` (the stack's own origin) and that a set value replaces it.
- `.env.example` (root): `CORS_ORIGINS=` with a comment: comma-separated origins allowed to call the API from a
  browser; blank allows `http://localhost:8081` on a local backend and no other origin in production.
- `README.md`: in "Local development", that the local backend allows the Expo web dev server
  (`http://localhost:8081`) by default and that another dev origin (a LAN address, another port) goes in
  `CORS_ORIGINS`; in the single-host stack section, that `CORS_ORIGINS` defaults to `https://<DOMAIN>`.
- `DEPLOY.md`: in the backend section, `CORS_ORIGINS` (set in the backend's Secret or `env`): unset, the backend
  answers no cross-origin request, which suits the native app (it sends no `Origin`) and a web build served
  from the backend's own origin; a web build served from another origin needs that origin listed.
- `FOLLOWUPS.md`: the "#15 — CORS allowlist" item goes.
- `backend/test/cors-allowlist.test.ts`: new, the cases above.

## Gate

- **B25-AC-1** — With `corsOrigins` given, a request from a listed origin carries `Access-Control-Allow-Origin` with that origin, and its preflight answers a 2xx status that allows the requested method and the `authorization` and `content-type` headers; neither carries `Access-Control-Allow-Credentials`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`.
- **B25-AC-2** — A request from any origin not listed (another host, scheme, port or subdomain; any origin when the list is empty) carries no `Access-Control-Allow-Origin`, its preflight included, and is otherwise answered as without the header. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`.
- **B25-AC-3** — A request with no `Origin` header is answered as without the option and carries no `Access-Control-Allow-Origin`; `buildApp(deps)` without `corsOrigins` still echoes any origin. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`.
- **B25-AC-4** — `env.ts` reads `CORS_ORIGINS` into `corsOrigins`: the listed origins, trimmed, empty entries dropped; unset, empty or with only empty entries (`","`), `[]` with `DATABASE_URL` set and `["http://localhost:8081"]` without; an entry that is not an `http(s)` origin with no path makes the import throw an error naming `CORS_ORIGINS`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`.
- **B25-AC-5** — The server process builds the app with the `corsOrigins` of its settings: started with `CORS_ORIGINS` set, it allows the listed origin and not `http://localhost:8081`; started locally with it empty, it allows `http://localhost:8081` and no other origin. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`, and the reviewer reads `backend/src/index.ts`.
- **B25-AC-6** — The compose stack's backend gets `CORS_ORIGINS` from `compose/.env`, `https://<DOMAIN>` by default, and `compose/.env.example` names it. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`.
- **B25-AC-7** — The root `.env.example`, `README.md` and `DEPLOY.md` name `CORS_ORIGINS`, the README names the local default `http://localhost:8081`, and `FOLLOWUPS.md` no longer lists the CORS allowlist as deferred. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/cors-allowlist.test.ts`, and the reviewer reads the changed prose.
- **B25-AC-8** — The backend suite, with its existing tests unchanged (B10-AC-7's and B19's pins included), and `npm run typecheck -w @bosanski/backend` pass. *Verify:* CI's backend job on the node's PR.

## Risks

- CORS is enforced by browsers only. It stops another site's page from reading the API's answers in a learner's
  browser; it does not stop `curl`, a script or the native app, and it is not authentication. Registration
  stays open, so the README's basic-auth advice for a public address does not change here; when to turn basic
  auth off is the owner's call (issue #72).
- `buildApp` keeps `origin: true` when the option is absent, so a caller that forgets the option allows every
  origin. The only production caller is `backend/src/index.ts`, and the server-process cases catch a server
  built without it.
- Origins are compared as strings. Browsers send the scheme and host in lower case and drop a default port, so
  an entry written `https://Example.com` or `https://example.com:443` never matches; the boot check refuses a
  path or trailing slash but not those. The README and the env examples show the exact form.
- The local default covers the Expo web dev server on `localhost:8081` only. A browser on another machine of the
  LAN (`http://192.168.x.x:8081`) or another port needs `CORS_ORIGINS` in `.env`, which then replaces the
  default; the README says so.
- A deployment that serves a web build from an origin other than the backend's, with `CORS_ORIGINS` unset,
  gets a web app whose API calls all fail in the browser. `DEPLOY.md` says to list that origin. The Kubernetes
  manifests in `deploy/` do not change: the cluster serves no web build today.
