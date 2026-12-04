# D10 — compose-token-route-variants

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | D08, D07, D06, R02 | none | S |

**Owns:** `backend/test/compose-token-routes.test.ts`
**Resolves:** #67

## Purpose

With `BASIC_AUTH=on`, the compose stack's Caddy (D08) lets an `/api/*` request that carries
`Authorization: Bearer …` past basic auth, unless its path is one of the routes that answer without a token:
`/api/auth/register`, `/api/auth/login` and `/api/auth/refresh` (`compose/Caddyfile`, the `basic_auth_on`
snippet). The Caddyfile names those three by their exact paths. So Caddy lets a Bearer request to
`/api/auth/login/` or `/api/auth/login;x` through as "not a token route", and forwards it to the backend.

No bypass exists today: the backend's Fastify runs with `ignoreTrailingSlash` and `useSemicolonDelimiter` off,
so those paths answer 404 (issue #67). If either option is turned on later, or the router changes, a Bearer
request to such a variant would reach a token route without the basic credentials, and anyone could register.

This node makes the rule independent of the backend router's options. With `BASIC_AUTH=on`, a request whose
path begins with one of the three token routes, followed by anything (`/`, `;`, any other suffix), needs the
basic credentials whatever its `Authorization` header holds, as the exact paths do today. A path that differs
from a token route only in case, or by a doubled slash, needs them too. A Bearer call to any other `/api/`
path, `/api/auth/me` included, still passes Caddy and goes to the backend.

D08's test (`backend/test/compose-basic-auth.test.ts`) checks that each token route is named, by its exact
path, in the matcher that the `basic_auth` directive uses. That test stays unchanged, so the matcher keeps
naming the exact paths, and the patterns that cover the variants are added next to them. A new backend test
checks the patterns against the backend's token routes. The `Images` workflow's `compose-stack` job sends each
variant to the running stack with only a Bearer token and expects Caddy's 401.

## Tests

`backend/test/compose-token-routes.test.ts` (vitest; no Docker, no key, no network). It reads `compose/` and
`backend/src/` relative to the test file, as D08's test does: `compose/Caddyfile` and every other file under
`compose/` that the Caddyfile could import as text, skipping `compose.yaml`, the `web.Dockerfile` files and
env files, with comments stripped.

- **Token routes.** The test collects every route that `backend/src/routes/*.ts` and `backend/src/app.ts`
  register under `/api/` without `requireAuth` in that call's options, as D08's test does. The set is not
  empty, and today it is `/api/auth/register`, `/api/auth/login` and `/api/auth/refresh`.
- **Protected patterns.** In the matcher that the `basic_auth` directive of the `basic_auth_on` snippet uses,
  the test finds the block that names the `Authorization` header on `Bearer`. The protected patterns are the
  arguments of that block's `not path …` lines, and the pattern of its `not path_regexp [<name>] <pattern>`
  lines. A `path` pattern matches as Caddy's `path` matcher does: case-insensitively, exactly when it has no
  `*`, by prefix for `<p>*`, by suffix for `*<s>` and by substring for `*<m>*`. A `path_regexp` pattern is
  compiled as a JavaScript regular expression (a leading `(?i)` read as the `i` flag) and matches when it finds
  a match in the path.
- **Variants covered.** For each token route `R`, each of `R`, `R/`, `R;x`, `R/x` and `R` in uppercase is
  matched by at least one protected pattern. A failure names the route, the variant and the patterns found.
- **Other routes open.** `/api/auth/me` and `/api/courses` are matched by no protected pattern, so a Bearer call
  to them still passes Caddy.

The test fails on `main` today: the protected patterns are the three exact paths, which match no `R/`, `R;x`
or `R/x`. D08's `backend/test/compose-basic-auth.test.ts`, D07's `backend/test/compose-stack.test.ts` and D09's
`backend/test/compose-audio.test.ts` keep passing unchanged.

## Changes

- `compose/Caddyfile`, the `basic_auth_on` snippet's matcher: the Bearer exclusion's `not path` line keeps the
  three exact paths and adds a prefix pattern for each, e.g.
  `not path /api/auth/register /api/auth/login /api/auth/refresh /api/auth/register* /api/auth/login* /api/auth/refresh*`.
  A `not path_regexp` line in the same block is the alternative if the `compose-stack` job shows that a prefix
  pattern misses a variant (a doubled slash, say). The header comment states the rule: the token routes and
  every path that begins with one of them stay behind basic auth, whatever else the request carries, so the rule
  does not rest on how the backend's router treats a trailing slash, a `;`, case or doubled slashes. The
  `basic_auth_off` snippet, the handles and everything else do not change.
- `compose/.env.example`, the comment on `BASIC_AUTH`, and `README.md`, the single-host section's basic-auth
  item: the sign-in routes are covered together with any path that begins with one of them. The rest of both
  files does not change.
- `.github/workflows/images.yml`, the `compose-stack` job's basic-auth step: after the existing check that
  register, login and refresh with only a Bearer token answer Caddy's 401, a new check sends, for each of the
  three routes, `POST` with only `Authorization: Bearer <access token>` (and the JSON body the existing check
  sends) to the route with a trailing slash (`/api/auth/login/`), with `;x` appended (`/api/auth/login;x`),
  with its last slash doubled (`/api/auth//login`) and in uppercase (`/API/AUTH/LOGIN`). Each answers 401 with a
  `WWW-Authenticate: Basic` header. A failing check names the path, the status and the header it got, through
  the step's `expect` helper. The step's other checks, the job's other steps and the workflow's other two jobs
  do not change.
- `backend/test/compose-token-routes.test.ts`: new, the cases above.
- `backend/test/compose-basic-auth.test.ts`, `backend/test/compose-stack.test.ts`,
  `backend/test/compose-audio.test.ts`, `compose/compose.yaml`, `backend/src/`, `app/`, `deploy/`, `DEPLOY.md`,
  `ci.yml` and `release.yml` do not change.

## Gate

- **D10-AC-1** — With `BASIC_AUTH=on`, the patterns that the Caddyfile's Bearer exclusion keeps behind basic auth match, for every `/api/` route that the backend registers without `requireAuth`, the route itself, the route with a trailing `/`, with `;x` appended, with `/x` appended and in uppercase, and match neither `/api/auth/me` nor `/api/courses`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-token-routes.test.ts`.
- **D10-AC-2** — On the node's pull request, the `Images` workflow's `compose-stack` job runs with basic auth on, and its existing checks still pass. For each of `/api/auth/register`, `/api/auth/login` and `/api/auth/refresh`, a `POST` with only a Bearer token to the route with a trailing slash, with `;x` appended, with its last slash doubled and in uppercase each answers 401 with a `WWW-Authenticate: Basic` header. The PR records the job's outcome, the outcomes of the workflow's other two jobs and the run's URL. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned (the workflow's own run, not a test).
- **D10-AC-3** — The Caddyfile's header comment, the README's basic-auth item and `compose/.env.example`'s `BASIC_AUTH` comment state that the sign-in routes and every path that begins with one of them need the basic credentials. *Verify:* the reviewer reads the three against `compose/Caddyfile`.
- **D10-AC-4** — `backend/test/compose-basic-auth.test.ts`, `backend/test/compose-stack.test.ts` and `backend/test/compose-audio.test.ts` pass unchanged. The `compose-stack` job uses no secret, logs in nowhere and pushes nothing. The `Images` workflow's other two jobs, `compose/compose.yaml`, `ci.yml`, `release.yml`, `backend/src/`, `app/`, `deploy/` and `DEPLOY.md` are unchanged. The four `CI` jobs and the backend's typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-basic-auth.test.ts test/compose-stack.test.ts test/compose-audio.test.ts`; the reviewer diffs those files with `main` (`grep -n 'secrets\.\|login-action\|push: true' .github/workflows/images.yml` prints nothing); and CI's evidence in the PR.

## Risks

- A prefix pattern also protects any later route whose path begins with a token route's (a
  `/api/auth/refresh-all`, say): a Bearer call to it would need the basic credentials, as the README's rule
  says. The other-routes case checks only `/api/auth/me` and `/api/courses`.
- Caddy's `path` matcher is case-insensitive; `path_regexp` is case-sensitive unless the pattern starts with
  `(?i)`. Whether a prefix pattern covers a doubled slash depends on how Caddy's `path` matcher treats repeated
  slashes. The static test does not model either for `path_regexp` beyond the `(?i)` flag, and does not check a
  doubled slash at all; the `compose-stack` job checks both against the running Caddy.
- Percent-encoded variants (`/api/auth/%6Cogin`) and paths with a doubled slash elsewhere (`/api//auth/login`)
  are not checked.
- The variant requests that Caddy rejects never reach the backend, so they do not count against the
  rate limits of register, login and refresh (B19).
- `@fastify/cors`'s `OPTIONS *` route can still be reached with any Bearer value and returns no data. D08's
  Risks cover routes registered other than by `app.get|post|…`; this node does not change it.
- The browser is not checked in CI: the `compose-stack` job checks the rule with `curl`.
