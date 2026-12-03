# A21 — auth-form-messages

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A04 | none | S |

**Owns:** `app/__tests__/auth-form-messages.test.tsx`
**Resolves:** #99

## Purpose

The sign-in and sign-up screens (`app/app/(auth)/`, A04) show an `ApiError`'s message as it is. `apiRequest` in
`app/src/api/client.ts` (A03) takes that message from the body's `error`, and the backend answers every request
its zod schemas refuse with 400 `{"error":"Validation error","issues":[…]}` (B10). So a learner who signs in with
a malformed email, or signs up with an email the backend does not accept, reads the bare "Validation error",
which says neither what is wrong nor what to do. Until B24, a sign-in with a password under 8 characters did the
same.

With this node, neither screen shows "Validation error". A 400 on sign in shows "Check your email and password."
A 400 on sign up says what is wrong, read from the body's `issues` (the `ApiError`'s `body`), each a zod issue
with a `path` and a `code`:

| The 400's issues name | Sign up shows |
|---|---|
| `email` | "That email address isn't valid." |
| `password`, code `too_small` | "The password needs at least 8 characters." |
| `password`, code `too_big` | "The password can have at most 256 characters." |
| none of these (no `issues`, or other paths) | "Check your email and password." |

When the issues name both fields, sign up shows the email sentence, then the password sentence, in one error
text. An `ApiError` of any other status (401 "Invalid email or password", 409 "Email already registered", 429
"Too Many Requests") still shows its message, and a network error and a failure on the device still show the
messages they show today (A04, A11). The sign-up rule that keeps the button disabled until the password has 8
characters (A04-AC-4) stays.

## Tests

`app/__tests__/auth-form-messages.test.tsx` (jest-expo, no key, no network), set up as
`app/__tests__/web-auth.test.tsx` is: `expo-secure-store` mocked, `globalThis.fetch` a jest mock that answers
each request with a status and a JSON body, and the two real route files rendered with `renderRouter`. Each case
fills both fields (a password of 8 or more characters on sign up, so the button is enabled), presses the button
and waits for the error text.

- **Sign in, 400.** Login answered 400 `{"error":"Validation error","issues":[{"code":"too_small","path":["password"],"message":"…"}]}`
  shows "Check your email and password.", and no text on the screen contains `Validation error`.
- **Sign in, 400 without issues.** Login answered 400 `{"error":"Validation error"}` shows the same sentence.
- **Sign in, other statuses.** Login answered 401 `{"error":"Invalid email or password"}` shows
  "Invalid email or password", and 429 `{"error":"Too Many Requests"}` shows "Too Many Requests".
- **Sign up, invalid email.** Register answered 400 with one issue, path `["email"]` and code `invalid_format`,
  shows "That email address isn't valid.", and no text contains `Validation error`.
- **Sign up, short password.** Register answered 400 with one issue, path `["password"]` and code `too_small`,
  shows "The password needs at least 8 characters."
- **Sign up, long password.** Register answered 400 with one issue, path `["password"]` and code `too_big`, shows
  "The password can have at most 256 characters."
- **Sign up, both.** Register answered 400 with an `email` issue and a `password` `too_small` issue shows one
  error text that contains "That email address isn't valid." before "The password needs at least 8 characters."
- **Sign up, no usable issues.** Register answered 400 `{"error":"Validation error"}`, and one answered 400 with
  an issue whose path is `["name"]`, each show "Check your email and password."
- **Sign up, other statuses.** Register answered 409 `{"error":"Email already registered"}` shows
  "Email already registered".

Today the sign-in 400 cases and the sign-up 400 cases fail: each screen shows "Validation error". The other-status
cases pass and must keep passing.

## Changes

- `app/app/(auth)/sign-in.tsx`: an `ApiError` with status 400 sets the error to "Check your email and password.";
  any other `ApiError` keeps its message. The network and device messages do not change.
- `app/app/(auth)/sign-up.tsx`: an `ApiError` with status 400 sets the error from its body's `issues` by the table
  above; any other `ApiError` keeps its message. The network and device messages and the 8-character rule do not
  change.
- Reading the issues may live in the sign-up screen or in a small exported helper in `app/src/api/` (A03), for
  example next to `ApiError`; `ApiError`, `apiRequest` and their behaviour for the other screens do not change.
- `app/__tests__/auth-form-messages.test.tsx`: new, the cases above.

## Gate

- **A21-AC-1** — On sign in, a 400 shows "Check your email and password.", with or without `issues`, and the screen shows no text containing `Validation error`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/auth-form-messages.test.tsx)`.
- **A21-AC-2** — On sign up, a 400 shows what is wrong as the table in Purpose gives it from the issues' paths and codes: the email sentence, the password sentence for `too_small` or `too_big`, both in one text with the email's first, or "Check your email and password." when no issue names either field; no text contains `Validation error`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/auth-form-messages.test.tsx)`.
- **A21-AC-3** — An `ApiError` of any status other than 400 still shows its own message on both screens (401, 409 and 429 tested). *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/auth-form-messages.test.tsx)`, and `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/web-auth.test.tsx __tests__/auth-navigation.test.tsx)` passes unchanged.
- **A21-AC-4** — The app suite, with its existing tests unchanged, and `(cd app && npx tsc --noEmit)` pass. *Verify:* CI's app job on the node's PR.

## Risks

- The sign-up sentences depend on the backend's zod issues keeping `path` and `code` as zod 4 gives them
  (`backend/package.json` pins `zod` ^4). A change to the issue shape falls back to "Check your email and
  password.", which is vague but never "Validation error".
- A04-AC-3 says both screens show an `ApiError`'s message; for a 400 they now show this node's sentences instead.
  A04 is imported, so its spec is history and stays as written; the A11 pins of A04-AC-3 use a 401 and a 409 and
  keep passing.
- The 429 still shows the backend's "Too Many Requests" (B19). A friendlier sentence for it is not this node's
  work.
- Other screens that show an `ApiError`'s message (lessons, pronunciation, the tutor) can still show
  "Validation error" for a 400 of their own; issue #99 is about the auth screens only.
