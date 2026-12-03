# B33 — sessions-default

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B01, B28, B31, R02, A22 | none | S |

**Owns:** `backend/test/lesson-mode-default.test.ts`
**Resolves:** #103

## Purpose

Stage 5 of SPEC.md's "Adaptive sessions": the switch. Until now a server runs sessions only with
`LESSON_MODE=sessions`, and the Learn tab opens the fixed lessons by default. This node makes sessions the default.
It waits for OD10: the owner builds it once every skill of the committed course has a sentence pool, synthesized,
and the owner has settled the decision.

- **The default.** `LESSON_MODE` (B28) defaults to `sessions`. `LESSON_MODE=fixed` keeps the fixed lessons, as before.
- **Retiring, not removing.** With `sessions`, the Learn tab opens sessions (A22); the fixed lessons are no longer
  opened by the app, but they stay in the course data, the seed, `GET /api/lessons/:id` and `lesson-complete` for
  older clients, and their tests stay as they are.
- **Superseded.** A07-AC-6 ("an unlocked one opens its first lesson") holds only with `LESSON_MODE=fixed`: this node
  marks its *Verify* superseded by A22-AC-1 in A07's spec.
- **Docs.** `.env.example` (R02) and `backend/README.md` (B01) give `sessions` as the default and say that `fixed`
  brings the fixed lessons back.

## Tests

`backend/test/lesson-mode-default.test.ts` (vitest; `loadLearningSettings` and the app from the test helpers).

- **Default.** With no `LESSON_MODE`, the settings' `lessonMode` is `sessions` and `GET /api/courses` answers it.
- **Fixed.** With `LESSON_MODE=fixed`, both say `fixed`.
- **Lessons still served.** With the default, a learner still opens the first lesson by `GET /api/lessons/:id` and
  completes it.
- **Docs.** `.env.example` and `backend/README.md` name `LESSON_MODE` with the default `sessions`.

The test fails on `main` (with B28 and B31 merged): the default is `fixed`.

## Changes

- `backend/src/learning-settings.ts` (B28): the default.
- `.env.example` (R02), `backend/README.md` (B01): the docs.
- `nodes/A07-home-profile.md`: A07-AC-6's *Verify* marked superseded by A22-AC-1.
- `backend/test/lesson-mode-default.test.ts`: new. No other test changes: B28's and B31's tests set `LESSON_MODE`
  where they read the mode and assert no default.

## Gate

- **B33-AC-1** — With no `LESSON_MODE` the lesson mode is `sessions`, in the settings and in `GET /api/courses`; `LESSON_MODE=fixed` gives `fixed`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/lesson-mode-default.test.ts` (the default and fixed cases).
- **B33-AC-2** — The fixed lessons are still served and completed by the server. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/lesson-mode-default.test.ts test/progress.test.ts test/integration.test.ts` (the lessons still served case; the others unchanged).
- **B33-AC-3** — `.env.example` and the backend README give `sessions` as the default, and A07-AC-6 is marked superseded by A22-AC-1. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/lesson-mode-default.test.ts` (the docs case); the reviewer reads A07's spec.
- **B33-AC-4** — The four `CI` jobs pass. *Verify:* CI's evidence in the PR.

## Risks

- Switched before the pools exist, skills have word exercises only (B30): no sentence work. OD10 holds the build
  for that reason.
- B28-AC-6 leaves the default `fixed` unpinned, so nothing stops a node from switching it early but this
  node's place in the graph and the review.
