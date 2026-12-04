# B19 — auth-rate-limit

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B02, B05, B10, B01, R01, R02, D04, D07 | B21, B25, D13 | S |

**Owns:** `backend/test/auth-rate-limit.test.ts`
**Resolves:** #74

## Purpose

OD3: register, login and refresh have no rate limit, so on a public address anyone can register without limit
or guess passwords without limit. Today the compose stack's basic auth (D08) is the only thing in front of them.

- `backend/src/routes/auth.ts` (B05) declares `POST /api/auth/register`, `/login` and `/refresh` with no limit.
- `backend/src/app.ts` (B10) creates Fastify with `trustProxy` off, so behind Caddy (D07) or a Kubernetes
  ingress (D03, D04) `request.ip` is the proxy's address: a limit keyed on it would count every learner together.
  Turning `trustProxy` fully on would be as wrong the other way: any client that reaches the backend could pick
  its own key by sending `X-Forwarded-For`.
- `backend/src/env.ts` (B02) has no setting for a limit or for the proxy's addresses.

This node puts `@fastify/rate-limit` on those three routes and on no other. Each route allows `max` requests per
client address per window, counted on its own, whatever the answer (success, 400, 401 or 409): a guessed password
counts as much as a good one. The request after that, inside the window, is answered 429
`{"error":"Too Many Requests"}` with a `Retry-After` header, in whole seconds, until the window ends; after it the
route answers as before. The counters are in memory, per backend process (OD3's default: no shared store).

The client address is `request.ip`, with Fastify's `trustProxy` set to the trusted proxies' addresses only: a
request whose socket address is a trusted proxy is keyed by the address that proxy put in `X-Forwarded-For` (the
rightmost address that is not itself trusted), and a request from any other address is keyed by its socket
address, whatever `X-Forwarded-For` it carries. Caddy and ingress-nginx replace a client's `X-Forwarded-For` with
the address they see, so an address a client adds through them does not change its key.

The server reads three settings, documented in both env examples, the README and `DEPLOY.md`:

| Setting | Default | Meaning |
|---|---|---|
| `AUTH_RATE_LIMIT_MAX` | `10` | requests per client address per window, for each of the three routes |
| `AUTH_RATE_LIMIT_WINDOW_SECONDS` | `60` | the window |
| `TRUSTED_PROXIES` | `uniquelocal` | comma-separated addresses, CIDR ranges or the names `loopback`, `linklocal` and `uniquelocal` whose `X-Forwarded-For` is trusted; `none` trusts no address |

`uniquelocal` is the private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), where the compose
stack's Caddy and a cluster's ingress controller reach the backend from; a public client's address is never in
them. A value of `AUTH_RATE_LIMIT_MAX` or `AUTH_RATE_LIMIT_WINDOW_SECONDS` that is not a positive whole number
stops the boot with an error that names the setting.

`buildApp(deps)` without options limits nothing and trusts no proxy, as today, so the existing route tests, which
register and sign in many times from one address, stay as they are (OD3: switchable off in tests). The server
process builds the app with options made from its settings.

## Tests

`backend/test/auth-rate-limit.test.ts` (vitest, PGlite through `createTestDb`, the fakes of `helpers.ts`, no key,
no network). Each case builds its own app, so no counter carries over between cases. Requests go through
`app.inject` with its `remoteAddress` option as the socket address. A small `max` (e.g. 3) keeps the cases short;
the window cases use a short window and wait it out, or a fake clock.

- **The limit.** With `authRateLimit: { max, timeWindowMs }`, for each of register, login and refresh: `max`
  requests from one address are answered as without a limit (a mix of successes and failures: a 200 login and a
  401 wrong password, a 200 refresh and a 401 unknown token, a 200 sign-up, a 409 duplicate and a 400 bad body),
  and the next one inside the window is answered 429 `{"error":"Too Many Requests"}` with a `Retry-After` header
  that is a whole number of seconds, at least 1 and at most the window. Using up one route leaves the other two
  their own `max`.
- **The window.** After the window has passed, the same address's next request to the route is answered as
  without a limit (a valid login 200).
- **Addresses.** After one address has used up login, a login from another address is answered 200.
- **Trusted proxies.** With `trustProxy: ["10.0.0.0/8"]`:
  - from socket address `10.0.0.2` (a proxy), requests carrying `X-Forwarded-For: 198.51.100.1` and requests
    carrying `X-Forwarded-For: 198.51.100.2` are counted apart: using up the first leaves the second its `max`;
  - from `10.0.0.2`, `X-Forwarded-For: 192.0.2.50, 198.51.100.1` and `X-Forwarded-For: 192.0.2.99, 198.51.100.1`
    share one counter (the key is `198.51.100.1`, the address the proxy added);
  - from socket address `203.0.113.5` (not a proxy), requests with a different `X-Forwarded-For` each time, and
    with none, share one counter: the `max + 1`th is answered 429;
  - with no `trustProxy` option, the same holds for `10.0.0.2`: its `X-Forwarded-For` is ignored.
- **Other routes.** With the limit on and login used up from an address, that address's `GET /health`,
  `GET /api/auth/me` with its token, and `GET /api/courses` with its token are answered 200, and more than `max`
  requests to each of them inside the window are never answered 429.
- **Off by default.** `buildApp(deps)` without options answers `3 × max` logins from one address with no 429.
- **The server's options.** `serverOptions(settings)` (exported by `backend/src/app.ts`) with the defaults
  returns `logger: SERVER_LOGGER`, `authRateLimit: { max: 10, timeWindowMs: 60000 }` and
  `trustProxy: ["uniquelocal"]`; with `TRUSTED_PROXIES` `"none"` it returns no trusted proxy; with
  `"10.1.2.3, 172.20.0.0/16"` it returns `["10.1.2.3", "172.20.0.0/16"]`. An app built with
  `serverOptions` of the defaults answers the 11th login from one address inside a minute with 429, and keys a
  request from `172.18.0.3` by its `X-Forwarded-For`.
- **The settings.** With `process.env` set before a fresh import of `backend/src/env.ts` (`vi.resetModules`): unset,
  the three settings take their defaults; `AUTH_RATE_LIMIT_MAX=25` and `AUTH_RATE_LIMIT_WINDOW_SECONDS=120` are read
  as numbers; `AUTH_RATE_LIMIT_MAX` of `0`, `-1`, `1.5` or `ten`, and `AUTH_RATE_LIMIT_WINDOW_SECONDS` of `0`, make
  the import throw an error whose message names the setting.
- **The docs.** The root `.env.example`, `compose/.env.example`, `README.md` and `DEPLOY.md` each name
  `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_SECONDS` and `TRUSTED_PROXIES`; `FOLLOWUPS.md` no longer
  contains `No auth rate-limiting yet`, and the README no longer says register, login and refresh have no rate
  limit.

## Changes

- `backend/package.json` and `package-lock.json`: `@fastify/rate-limit` (the major version for Fastify 5) as a
  dependency of the backend.
- `backend/src/env.ts`: `AUTH_RATE_LIMIT_MAX` and `AUTH_RATE_LIMIT_WINDOW_SECONDS`, positive whole numbers with
  the defaults 10 and 60, and `TRUSTED_PROXIES`, a string with the default `uniquelocal` (unset or empty both
  mean the default).
- `backend/src/app.ts`: `BuildAppOptions` gains `trustProxy?: string[]`, passed to Fastify (absent: no proxy
  trusted, as today), and `authRateLimit?: { max: number; timeWindowMs: number }` (absent: no limit). With
  `authRateLimit`, `buildApp` registers `@fastify/rate-limit` with `global: false`, so only routes that ask for it
  are limited, keyed by `request.ip`, before the auth routes are declared. The 429 goes through the existing
  error handler's 4xx branch (B16), which answers `{"error":"Too Many Requests"}`; the `Retry-After` header the
  plugin sets stays on the reply. It exports `serverOptions(settings)`, which maps the three settings to
  `{ logger: SERVER_LOGGER, trustProxy, authRateLimit }` (`none` gives no `trustProxy`; a list is split on commas
  and trimmed). `buildApp` stays synchronous.
- `backend/src/routes/auth.ts`: register, login and refresh carry the route-level rate-limit config when the app
  has one; `/api/auth/me` does not. The handlers do not change.
- `backend/src/index.ts`: builds the app with `serverOptions(env)` in place of `{ logger: SERVER_LOGGER }`. Its
  boot and failure handling do not change.
- `.env.example` (root): the three settings with their defaults and one comment each (the R02-AC-4 pin in
  `backend/test/env.test.ts` already checks that every setting `env.ts` reads has a line).
- `compose/.env.example`: the three settings, commented out with their defaults, in the backend section, saying
  the default `TRUSTED_PROXIES` covers the stack's Caddy.
- `README.md`: the single-host stack's "Known limits" says register, login and refresh allow 10 requests per
  minute per client address each (the settings and where to set them), counted in the backend's memory;
  registration is still open, so basic auth stays the advice on a public address. Any other sentence that says
  there is no rate limit changes with it.
- `FOLLOWUPS.md`: the "No auth rate-limiting yet" item goes; what stays deferred (a shared store across replicas)
  is said in one line.
- `DEPLOY.md`: in the backend or ingress section, the three settings (set in the backend's secret or `env`), that
  the limit is per pod, so the Deployment's two replicas allow up to twice `max` per window, and that a cluster
  whose ingress controller reaches pods from outside the private ranges must set `TRUSTED_PROXIES` to its
  addresses, or every learner shares one counter.
- `backend/test/auth-rate-limit.test.ts`: new, the cases above.

## Gate

- **B19-AC-1** — With a limit of `max` per window, the `max + 1`th request from one client address inside the window to `POST /api/auth/register`, `/api/auth/login` or `/api/auth/refresh` is answered 429 `{"error":"Too Many Requests"}` with a `Retry-After` header of whole seconds, at least 1 and at most the window; every request counts whatever its answer, and each of the three routes has its own count. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`.
- **B19-AC-2** — After the window has passed, the same address's next request to a limited route is answered as without the limit. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`.
- **B19-AC-3** — Different client addresses are counted separately: one address's used-up limit does not limit another's. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`.
- **B19-AC-4** — A request from a trusted proxy's address is keyed by the rightmost untrusted address in its `X-Forwarded-For`; a request from any other address, or with no proxy trusted, is keyed by its socket address whatever `X-Forwarded-For` it carries. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`.
- **B19-AC-5** — No other route is limited: with the auth routes used up, `GET /health`, `GET /api/auth/me` and `GET /api/courses` still answer 200 and are never answered 429; and `buildApp(deps)` without options limits nothing. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`.
- **B19-AC-6** — The server reads `AUTH_RATE_LIMIT_MAX` (default 10), `AUTH_RATE_LIMIT_WINDOW_SECONDS` (default 60) and `TRUSTED_PROXIES` (default `uniquelocal`, `none` for no proxy); a limit or window that is not a positive whole number stops the boot with an error naming the setting; `serverOptions(settings)` maps them to `buildApp`'s options, and the server process builds the app with `serverOptions(env)`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`, and the reviewer reads `backend/src/index.ts` for `serverOptions(env)`.
- **B19-AC-7** — The root `.env.example`, `compose/.env.example`, `README.md` and `DEPLOY.md` name the three settings; the README and `FOLLOWUPS.md` no longer say the auth routes have no rate limit; `DEPLOY.md` says the limit is per pod and when `TRUSTED_PROXIES` must be set. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auth-rate-limit.test.ts`, and the reviewer reads the changed prose.
- **B19-AC-8** — The backend suite, with its existing tests unchanged, and `npm run typecheck -w @bosanski/backend` pass. *Verify:* CI's backend job on the node's PR.

## Risks

- The counters live in each backend process's memory (OD3). The Kubernetes Deployment's two replicas allow up to
  twice `max` per window to a client whose requests are spread across both, and a restart resets the counts. A
  shared store (Redis, Postgres) is not this node's work.
- Learners behind one address (a school's NAT, a mobile carrier's CGNAT) share each route's count. Ten sign-ins a
  minute from one address is generous for a handful of learners, but not for a classroom signing in together; the
  setting raises it.
- The app (`app/src/api/client.ts`, A03) treats any failed refresh as a lost session: a 429 from
  `/api/auth/refresh` clears the tokens and signs the learner out. The app de-duplicates concurrent refreshes and
  refreshes only on a 401, so one learner does not come near the limit alone; a shared address could. Changing
  the app is not this node's work.
- `uniquelocal` trusts every private address, not only the proxy's: a client that reaches the backend directly
  from inside the same private network (another container on the compose network, another pod) can pick its own
  key. The compose stack publishes only Caddy's ports and the backend Service is cluster-internal, so a public
  client cannot. A cluster whose pods are addressed outside the private ranges (some use `100.64.0.0/10`) needs
  `TRUSTED_PROXIES` set, or every learner shares one count; `DEPLOY.md` says so.
- A second proxy in front of Caddy (a Cloudflare tunnel, a CDN) is the client Caddy sees, so every learner behind
  it shares one count, unless Caddy's own `trusted_proxies` is set for it. The Caddyfile does not change here.
- `@fastify/rate-limit` hooks the routes declared after it has loaded; `buildApp` registers it before the auth
  routes, and the tests catch a limited route that is not limited. Its other headers (`x-ratelimit-*`) are not
  pinned.
- The README's basic-auth advice stays: the limit slows password guessing and mass sign-up, but registration is
  still open to anyone. Turning basic auth off also waits for the CORS allowlist (OD2), which is not this node's
  work.
