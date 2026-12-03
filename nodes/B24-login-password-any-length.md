# B24 — login-password-any-length

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B05, B10 | none | S |

**Owns:** `backend/test/login-password-length.test.ts`
**Resolves:** #99

## Purpose

Signing in with a password shorter than 8 characters is answered 400 `{"error":"Validation error","issues":[…]}`
instead of 401 `{"error":"Invalid email or password"}`, and the app shows the bare "Validation error".

- `backend/src/routes/auth.ts` (B05) parses the bodies of both `POST /api/auth/register` and
  `POST /api/auth/login` with one `credentials` schema, whose password is `z.string().min(8).max(256)`. On login
  a short password fails that parse, so the error handler (B10) answers the zod error with 400 before the
  credentials are looked at. The answer also tells a caller that the rule is 8 characters, which login has no
  reason to say: it is a rule for choosing a password, not for checking one.
- A password of 8 or more characters that is wrong is answered 401, so the status of a failed sign-in depends on
  the length of the guess.

With this node, login reads its body with a schema of its own: a valid email and a password of 1 to 256
characters. The 256-character upper bound stays, as the guard against the Argon2 cost of a pathologically long
input; an empty or missing password and a malformed email are still answered 400 by the zod branch. A password
of 1 to 7 characters goes through the same path as any other: the user is looked up, the password is verified
with Argon2 against the user's hash (or the dummy hash for an unknown email, B05-AC-8), and a mismatch is
answered 401 `{"error":"Invalid email or password"}`. Register keeps its `min(8).max(256)` password and answers a
short password 400, as today.

## Tests

`backend/test/login-password-length.test.ts` (vitest, PGlite through `createTestDb`, the fakes of
`backend/test/helpers.ts`, no key, no network). Each case builds the app with `buildApp(deps)` and no options, so
no rate limit applies, and registers its user over HTTP, as `backend/test/auth.test.ts` does.

- **Short password, registered email.** After registering `short@example.com` with `correct-password`, a login
  with the password `1234567` (7 characters) is answered 401 with the body `{"error":"Invalid email or password"}`
  exactly: no `issues`, and the body does not contain `Validation`.
- **Short password, unknown email.** A login for `nobody@example.com`, never registered, with the password `abc`
  is answered 401 with the same body.
- **One character.** A login for the registered email with the password `x` is answered 401 with the same body.
- **Same answer as a long wrong password.** For the registered email, a login with `1234567` and a login with
  `totally-wrong-password` are answered with the same status and the same body.
- **Argon2 still runs.** With `@node-rs/argon2`'s `verify` wrapped in a call counter, as the B05-AC-8 pin in
  `backend/test/auth.test.ts` does, a login with a 7-character password calls it once, for a registered email and
  for an unknown one.
- **The bounds that stay.** A login with the password `""` and a login with no `password` field are answered 400;
  a login with a 257-character password is answered 400; a login with the email `not-an-email` and an 8-character
  password is answered 400.
- **A short password that is right.** Login is not the place the 8-character rule is enforced, so a user whose
  stored hash is of a short password signs in: the test inserts a `users` row whose `passwordHash` is
  `hashPassword("short1")` (`backend/src/services/auth.ts`) and a `user_stats` row for it, and a login with
  `short1` is answered 200 with an access token and a refresh token.
- **Register keeps the rule.** `POST /api/auth/register` with a 7-character password is answered 400, and no
  `users` row is created for the email.

Today the first five cases and the short-password-that-is-right case fail: each login is answered 400. The last
two cases pass and must keep passing.

## Changes

- `backend/src/routes/auth.ts`: login parses its body with its own schema,
  `z.object({ email: z.string().email(), password: z.string().min(1).max(256) })`; register keeps the existing
  `credentials` schema with `min(8).max(256)`. The comment on the upper bound stays with both schemas. The login
  handler's lookup, its dummy-hash verify for an unknown email and its 401 do not change, nor do refresh, `/me`
  or the rate-limit config B19 put on the routes.
- `backend/test/login-password-length.test.ts`: new, the cases above.

## Gate

- **B24-AC-1** — A login with a password of 1 to 7 characters is answered 401 `{"error":"Invalid email or password"}` with no `issues`, both for a registered email and for one never registered, the same answer as a wrong password of 8 or more characters. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/login-password-length.test.ts`.
- **B24-AC-2** — A login with a short password runs one Argon2 verification, against the user's hash or the dummy hash, before it answers, so its timing matches any other failed login. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/login-password-length.test.ts`.
- **B24-AC-3** — Login still answers 400 for an empty or missing password, a password over 256 characters and a malformed email. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/login-password-length.test.ts`.
- **B24-AC-4** — A user whose stored password is shorter than 8 characters signs in with it: login answers 200 with an access token and a refresh token. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/login-password-length.test.ts`.
- **B24-AC-5** — Register still answers a password under 8 characters with 400 and creates no user. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/login-password-length.test.ts`.
- **B24-AC-6** — The backend suite, with its existing tests unchanged, and `npm run typecheck -w @bosanski/backend` pass. *Verify:* CI's backend job on the node's PR.

## Risks

- No user can hold a password under 8 characters today, since register refuses one, so B24-AC-4 needs a row
  written straight to the database. It pins that login checks the password against the hash and nothing else; it
  does not make short passwords possible to choose.
- A 400 on login now means a malformed request (an empty password, a bad email, an over-long password), not a
  short guess. The app's sign-in screen shows its own message for any 400 (A21), so the learner sees neither
  "Validation error" nor the zod issues.
- The 401 for a short password costs an Argon2 verification, where the 400 cost none. B19's per-address limit on
  login bounds that cost as it does for any other guess.
- B05's spec records one `credentials` schema for both routes and says nothing of short passwords on login; it is
  imported, so it is history and stays as written.
