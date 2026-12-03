# B31 — session-api

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B05, B07, B10, B26, B27, B29, B30 | A22, B32, B33 | L |

**Owns:** `backend/src/routes/sessions.ts`, `backend/test/sessions.test.ts`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions". The assembler (B30) makes a plan; the app needs it served, kept, graded
and counted. A session lives on the server: it has an id and a stored plan, so a reload resumes the same session,
answers are graded against the stored plan, and progress comes from those grades.

- **The table.** `learning_sessions` (Drizzle schema and DDL, B03): `id`, `user_id`, `skill_id` (null for B32's
  practice), `kind` (`skill`), `seed`, `plan` (jsonb), `created_at`, `completed_at` (null until completed).
- **`POST /api/sessions {skillId}`**, signed in: an unknown skill is 404, a locked one 403 (B07's
  `isSkillUnlocked`), a skill without pool items 409. Otherwise the server reads the skill's pool items, the
  neighbours' and the instructions (B27), the learner's memory (B29), the settings (B28) and the time, draws a random
  32-bit seed, assembles the plan (B30, no review candidates yet), stores the session and answers `201` with
  `{session}`: `id`, `kind`, `skillId`, `reviewStatus` (the skill's), `exercises` (each `{id: "<sessionId>:<index>",
  index, type, payload, itemIds}`) and `answers` (`[]`).
- **`GET /api/sessions/:id`**: the learner's own session as stored, with `answers` (`[{index, correct}]`); another
  learner's or an unknown id is 404.
- **`POST /api/sessions/:id/answers {index, answer}`**: grades the raw answer against the stored exercise:
  `multiple_choice` and `listen_choose` `{choice}`, right when it equals the payload's `answer`; `word_bank`
  `{tiles}`, right when the tiles joined by spaces equal the `answer` (A06's `WordBank` rule); `match_pairs`
  `{attempts: [{bs, en}]}` in the order tried, right when no attempt pairs two cards of different pairs, and each
  word right when its first attempt was; `speak` `{}`, right when the learner's latest pronunciation attempt with
  that exercise id (B08's table) scored 60 or more. The first answer of an index is recorded in `answer_results`
  (B26: session id, exercise id, item ids, the raw answer, `correct`) and updates memory (B29, per word for match
  pairs); the reply is `{correct, expected}` (`expected` the payload's answer, or the pairs). Another answer of the
  same index records nothing and gets the first reply. An index out of range or an answer of the wrong shape is 400,
  a completed session 409, someone else's 404.
- **`POST /api/sessions/:id/complete`**: counts the recorded grades: `correct`, `wrong` (answered wrong) and `total`
  (the plan's length). As `lesson-complete` does (B07): hearts regenerate, then lose one per wrong answer; xp gains
  10 per correct one; the streak counts the day. The session is passed at 60 % of `total` or more. A skill is
  complete when it has `completeSessions` passed sessions of the learner and every word of the skill has a correct
  recorded result of the learner (a session's or a fixed lesson's). When a passed session completes a skill whose
  crown is 0, the crown becomes 1 and the next skill unlocks (B07's bookkeeping, shared, not copied); a passed
  session of a skill already crowned raises the crown by one, up to 5. The reply is `{stats, passed, skillComplete,
  crownLevel, unlockedSkillIds}`; a second complete is 409.
- **The lesson mode.** `GET /api/courses` (B07) answers `lessonMode` (`fixed` or `sessions`, B28's setting) next to
  `courses`. `buildApp` (B10) reads the settings once, so an invalid one stops the boot with the variable named, and
  registers the routes. The fixed lessons' routes and `lesson-complete` are unchanged.

## Tests

`backend/test/sessions.test.ts` (vitest, PGlite through `createTestDb()`, the app from the test helpers, an in-test
course with pools seeded by B27's seed; the pronunciation fake for speak).

- **Create.** A new learner's session of the first skill is 201 with an id, `kind` `skill`, the plan's exercises with
  ids `<id>:<index>` and today's payload fields, and `answers` `[]`; a locked skill is 403, an unknown one 404, a skill
  without pool items 409; without a token 401.
- **Same session.** `GET` gives the stored plan unchanged, twice, and after answers lists them; another learner gets 404.
- **Grading.** One exercise of each type is answered right and wrong with the raw shapes above and gets the right
  verdicts and `expected`; a match pairs with one wrong attempt is wrong and updates its four words each with its
  own result; a speak exercise is right after a pronunciation attempt scored 60 on its id and wrong without one.
- **Once per index.** A second answer to an index gets the first reply and adds no row; an out-of-range index and a
  wrong shape are 400.
- **Recorded.** Each first answer stores an `answer_results` row with the session id and the raw answer, and memory
  rows change (B29).
- **Complete.** Eight right and four wrong of twelve: xp +80, hearts −4 after regeneration, the streak counted,
  `passed` true; a second complete is 409; answering after it is 409.
- **Skill completion.** With `SKILL_COMPLETE_SESSIONS=2`: one passed session leaves the crown at 0; a second passed
  one, with every word answered right once, sets crown 1 and unlocks the next skill; a third raises the crown to 2;
  a second passed session with a word never right does not crown; a failed session never does.
- **Lesson mode.** `GET /api/courses` answers `lessonMode` `fixed` with `LESSON_MODE=fixed` and `sessions` with
  `LESSON_MODE=sessions` (the default is B28's, not asserted here); `buildApp` with `SESSION_LENGTH=0` throws naming it.

The test fails on `main`: the routes and the table do not exist.

## Changes

- `backend/src/routes/sessions.ts`: new, the four routes and the grading.
- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the table.
- `backend/src/routes/progress.ts` (B07): the crown and unlock bookkeeping moved into a shared function that
  `lesson-complete` and session complete both call; `lesson-complete`'s behaviour is unchanged.
- `backend/src/routes/courses.ts` (B07): `lessonMode`.
- `backend/src/app.ts` (B10): the settings read and the routes registered.
- `backend/test/sessions.test.ts`: new. `backend/test/progress.test.ts`, `backend/test/integration.test.ts` and the
  other frozen tests do not change.

## Gate

- **B31-AC-1** — `POST /api/sessions` stores and returns a session of the plan B30 assembles for an unlocked skill, with exercise ids `<id>:<index>`, and answers 401, 403, 404 and 409 as above. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the create case).
- **B31-AC-2** — `GET /api/sessions/:id` returns the stored plan unchanged with the answers so far, and 404 to anyone else. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the same session case).
- **B31-AC-3** — Answers are graded on the server from the stored plan for every type (speak by the learner's pronunciation attempt on the exercise id at 60 or more, match pairs per word), recorded once per index with the raw answer, and update memory. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the grading, once per index and recorded cases).
- **B31-AC-4** — Completing applies xp, hearts and streak from the server's grades, once. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the complete case).
- **B31-AC-5** — A skill is crowned and the next unlocked after `SKILL_COMPLETE_SESSIONS` passed sessions with every word answered right once, and each later passed session raises the crown up to 5. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the skill completion case).
- **B31-AC-6** — `GET /api/courses` answers `lessonMode`, and an invalid learning setting stops `buildApp` naming it. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the lesson mode case).
- **B31-AC-7** — `backend/test/progress.test.ts`, `backend/test/integration.test.ts`, `backend/test/streak-utc.test.ts` and `backend/test/answer-results.test.ts` pass unchanged; the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/progress.test.ts test/integration.test.ts test/streak-utc.test.ts test/answer-results.test.ts`; CI's evidence in the PR.

## Risks

- The answer is in the payload, so the app shows feedback at once; grading on the server guards progress and memory
  against a wrong tally, not against a learner reading the payload.
- An abandoned session is never completed: its answers count for memory, not for xp, hearts or the streak.
- A speak exercise whose pronunciation upload failed is graded wrong.
- This node is large; its routes share one test file and could be split into create and read, answers, and complete
  if the build needs it.
