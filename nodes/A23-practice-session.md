# A23 — practice-session

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A07, A22, B32 | none | S |

**Owns:** `app/__tests__/practice-session.test.tsx`
**Resolves:** #103

## Purpose

Stage 5 of SPEC.md's "Adaptive sessions". The server can assemble a review-only practice session across completed
skills (B32), and the app can run a session (A22), but nothing starts one. This node puts a Practice button on the
Learn tab:

- **The button.** Above the skill path (A07), a "Practice" button with the caption "Review words from the skills you
  have finished", shown when at least one skill of the course has a crown of 1 or more, in either lesson mode. No
  crowned skill, no button.
- **Starting.** Pressing it posts `POST /api/sessions {kind: "practice"}` and opens the session screen (A22) on the new
  id; a 409 shows "Nothing to practise yet.", any other failure "Couldn't start a session.", and the Learn tab
  stays.
- The session screen runs it as any session; a practice session's summary shows no crown or unlock (B32 sends none).
- `app/src/api/` (A03) gains the practice call.

## Tests

`app/__tests__/practice-session.test.tsx` (jest-expo, `renderRouter`, the API mocked).

- **Shown.** With a crowned skill the Learn tab shows "Practice"; with none it does not, in both lesson modes.
- **Starts.** Pressing it posts `{kind: "practice"}` and lands on `/session/<id>`.
- **Failures.** A 409 shows "Nothing to practise yet."; a network failure "Couldn't start a session."; both stay on
  the Learn tab.

The test fails on `main`: there is no Practice button.

## Changes

- `app/src/features/home/` (A07): the button.
- `app/src/api/`, `app/src/hooks/` (A03): the practice call.
- `app/__tests__/practice-session.test.tsx`: new.

## Gate

- **A23-AC-1** — The Learn tab shows a Practice button exactly when a skill has a crown, in either lesson mode. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/practice-session.test.tsx)` (the shown case).
- **A23-AC-2** — Pressing it starts a practice session and opens the session screen; a 409 and other failures show their messages and stay. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/practice-session.test.tsx)` (the starts and failures cases).
- **A23-AC-3** — `app/__tests__/home.test.tsx` and `app/__tests__/session-runner.test.tsx` pass unchanged; the four `CI` jobs and the app typecheck pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/home.test.tsx __tests__/session-runner.test.tsx)`; CI's evidence in the PR.

## Risks

- The button shows for a learner whose crowned skills have nothing due; the session then takes their oldest seen
  items (B32), so it is never empty.
