# B31 — session-api

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B05, B07, B10, B26, B27, B29, B30 | A22, B32, B33 | L |

**Owns:** `backend/src/routes/sessions.ts`, `backend/test/sessions.test.ts`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions". The assembler (B30) makes a plan; the app needs it served, kept, graded
and counted. A session lives on the server: it has an id and a stored plan, so a reopened session resumes, answers
are graded against the stored plan, and progress comes from those grades.

- **The table.** `learning_sessions` (Drizzle schema and DDL, B03): `id` (text), `user_id`, `skill_id` (null for
  B32's practice), `kind` (`skill` or `practice`), `seed` (`bigint`: mulberry32's seed is a 32-bit unsigned
  integer), `plan` (jsonb), `result` (jsonb, null until completed), `created_at` and `completed_at` (null until
  completed), with an index on `user_id`. A partial unique index on `answer_results (session_id, exercise_id)` where
  `session_id` is not null (B26's table) keeps one result per exercise of a session.
- **The session shape.** Create, read and the app share it: `{id, kind, skillId, reviewStatus, exercises, answers,
  completedAt}`, where `exercises` are `{id: "<sessionId>:<index>", index, type, payload, itemIds}` and `answers` are
  `[{index, correct}]` in index order. It never carries the seed, the exercises' template kinds or their
  `sourceIds`.
- **Review status.** A session's `reviewStatus` is `reviewed` only when every id in the `itemIds` and the
  `sourceIds` (B28) of every exercise of its stored plan is a pool row (B27) whose `review_status` is `reviewed`;
  otherwise, an id without a pool row included, it is `unreviewed`. So a neighbour's `en->bs` choice, a `wordAudio`
  text or an instruction prompt that is not reviewed makes the session `unreviewed`, and the app shows the
  "unreviewed content" tag (OD10).
- **`POST /api/sessions {skillId}`**, signed in: a body without a non-empty string `skillId` is 400, an unknown skill
  404, a locked one 403 (B07's `isSkillUnlocked`), a skill without pool items 409. Otherwise the server reads the
  skill's pool items, the neighbours' and the instructions (B27), the learner's memory (B29), the settings and one
  `now`, draws a random 32-bit unsigned seed, assembles the plan (B30, no review candidates yet), stores the session
  and answers `201` with `{session}` (`answers` `[]`, `completedAt` null). Every press creates a new session;
  sessions never expire, and an earlier one resumes only when it is reopened by its id.
- **`GET /api/sessions/:id`**: `200` with `{session}`, the learner's own session as stored with its answers so far
  and `completedAt`; another learner's or an unknown id is 404.
- **`POST /api/sessions/:id/answers`**, body `{index, answer}`: `index` an integer ≥ 0, and `answer` one of
  `{choice: string}`, `{tiles: string[]}` (at least one), `{attempts: {bs, en}[]}` (at least one) or `{}`, the one
  its exercise's type takes. It grades the answer against the stored exercise:
  - `multiple_choice` and `listen_choose`: right when `choice === answer`;
  - `word_bank`: right when `tiles.join(' ').trim() === answer.trim()`: case, č/ć/š/ž/đ and punctuation all count,
    as A06's `WordBank` does today;
  - `match_pairs`: `attempts` in the order tried; right when no attempt pairs two cards of different pairs. Each
    word is right when its first attempt is, a word's first attempt being the first attempt whose `bs` is that
    word's; `item_correct` (B26) holds those results in `item_ids` order;
  - `speak`: right when the learner's latest pronunciation attempt (B08's table) with that exercise id and the
    exercise's `targetPhrase`, made before the post, scored 60 or more.

  The first answer of an index is recorded in `answer_results` (B26: session id, exercise id, item ids,
  `item_correct` for match pairs and null otherwise, the raw answer, `correct`) and updates memory (B29's
  `recordMemory`), with one `now`, in one transaction; the reply is `200 {correct, expected}` (`expected` the
  payload's `answer` for multiple choice, listen and word bank, its `pairs` for match pairs, and its
  `targetPhrase` for speak). Another answer of the same index, including one that loses a race on the unique index,
  records nothing and gets the first reply. The route checks, in this order: no token 401; an unknown session or
  someone else's 404; an index out of range or an answer of the wrong shape 400; a completed session 409.
- **`POST /api/sessions/:id/complete`**: a session with no recorded answer is 409 "No answers yet". Otherwise, in one
  transaction, `UPDATE learning_sessions SET completed_at = <now> WHERE id = $1 AND completed_at IS NULL RETURNING
  id` claims the session, and the stats are applied: it counts the recorded grades, `correct`, `wrong` (answered
  wrong) and `total` (the plan's length); as `lesson-complete` does (B07), hearts regenerate, then lose one per wrong
  answer, xp gains 10 per correct one, and the streak counts the day. The session is passed at 60 % of `total` or
  more. A skill is complete when it has `completeSessions` passed sessions of the learner and every word of the skill
  has a correct recorded result of the learner (a session's or a fixed lesson's, reading `item_correct[i] ??
  correct`). When a passed session completes a skill whose crown is 0, the crown becomes 1 and the next skill unlocks
  (B07's bookkeeping, shared, not copied); a passed session of a skill already crowned raises the crown by one, up
  to 5. The reply, `200 {stats, passed, correct, wrong, total, skillComplete, crownLevel, unlockedSkillIds}`, is
  stored as the row's `result`. A second complete, or one that loses the claim, applies nothing and replays the
  stored result with `200`.
- **The lesson mode.** `GET /api/courses` (B07) answers `lessonMode` (`fixed` or `sessions`, B28's setting) next to
  `courses`. `BuildAppOptions` (B10) gains `learningSettings`, defaulting to `loadLearningSettings(process.env)`, read
  once by `buildApp`, so an invalid one stops the boot with the variable named; `buildApp` registers the routes. The
  fixed lessons' routes and `lesson-complete` are unchanged. The session routes work in either `LESSON_MODE`.

## Tests

`backend/test/sessions.test.ts` (vitest; PGlite through `createTestDb()` from `backend/src/db/client.ts`; `buildApp`
with `fakeTranscriber` and `fakeMinter` from `backend/test/helpers.ts`; an in-test course with pools seeded by B27's
seed; the clock through `vi.useFakeTimers({toFake: ["Date"]})` and `vi.setSystemTime`, as
`backend/test/progress.test.ts` does). Every session in this file is of a skill while no other skill of the learner
is crowned, so B32's review candidates leave its plans unchanged.

- **Create.** A new learner's session of the first skill is 201 with an id, `kind` `skill`, `completedAt` null,
  `answers` `[]`, and exercises with ids `<id>:<index>` and today's payload fields; its exercises equal
  `assembleSession` re-run on the same inputs with the row's stored seed and the same fixed time; the reply has no
  seed, no template kinds and no `sourceIds`; two presses give two sessions; a body `{}` is 400, a locked skill
  403, an unknown one 404, a skill without pool items 409; without a token 401.
- **Same session.** `GET` gives the stored plan unchanged, twice, and after answers lists them with `completedAt`;
  another learner gets 404.
- **Grading.** One exercise of each type is answered right and wrong with the raw shapes above and gets the right
  verdicts and `expected` (a speak's is its `targetPhrase`); a word bank with the right words in other case or
  without the final punctuation is wrong; a match pairs with one wrong attempt is wrong and records `item_correct`
  with that word's first attempt false and the others true, and its four words' memory each with its own result; a
  speak exercise is right after a pronunciation attempt scored 60 on its id, wrong without one and wrong when the
  only attempt was made after the post.
- **Once per index.** A second answer to an index gets the first reply and adds no row; two answers to one index
  sent at once store one row and both get its reply; an out-of-range index, a negative one, `{tiles: []}` and a
  `choice` for a word bank are 400; the checks run in order: another learner's malformed answer is 404, a malformed
  answer to a completed session 400, a valid one 409, and any answer without a token 401.
- **Recorded.** Each first answer stores an `answer_results` row with the session id, the raw answer and the
  exercise id `<id>:<index>`, and memory rows change (B29).
- **Complete.** Eight right and four wrong of twelve: xp +80, hearts −4 after regeneration, the streak counted,
  `passed` true, `correct` 8, `wrong` 4, `total` 12; a second complete replays the same reply with 200 and changes
  no stat; two completes sent at once apply the stats once; answering after it is 409; a complete with no answer is
  409 "No answers yet".
- **Skill completion.** With `SKILL_COMPLETE_SESSIONS=2`: one passed session leaves the crown at 0; a second passed
  one, with every word answered right once (one of them only in a match pairs' `item_correct`), sets crown 1 and
  unlocks the next skill; a third raises the crown to 2; a second passed session with a word never right does not
  crown; a failed session never does.
- **Review status.** With the skill and its neighbours reviewed, a session is `reviewed` when the instructions are
  reviewed and `unreviewed` when they are not (its prompts use them); with the instructions reviewed, a session whose
  plan shows an `en->bs` choice of an unreviewed neighbour is `unreviewed`.
- **Lesson mode.** `GET /api/courses` answers `lessonMode` `fixed` and `sessions` with `learningSettings` of each
  mode, and the session routes answer in both (the default is B28's, not asserted here); `buildApp` with
  `SESSION_LENGTH=0` in `process.env` and no `learningSettings` throws naming it.

The test fails on `main`: the routes and the table do not exist.

## Changes

- `backend/src/routes/sessions.ts`: new, the four routes and the grading.
- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the table, its index, and the partial unique index on
  `answer_results`.
- `backend/src/routes/progress.ts` (B07): the crown and unlock bookkeeping moved into a shared function that
  `lesson-complete` and session complete both call; `lesson-complete`'s behaviour is unchanged.
- `backend/src/routes/courses.ts` (B07): `lessonMode`.
- `backend/src/app.ts` (B10): `learningSettings` in `BuildAppOptions`, read once, and the routes registered.
- `backend/test/sessions.test.ts`: new. `backend/test/progress.test.ts`, `backend/test/integration.test.ts` and the
  other frozen tests do not change.

## Gate

- **B31-AC-1** — `POST /api/sessions` stores and returns a new session of the plan B30 assembles for an unlocked skill (re-running B30 with the stored seed and time gives its exercises), with exercise ids `<id>:<index>` and no seed, template kinds or source ids, and answers 400, 401, 403, 404 and 409 as above. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the create case).
- **B31-AC-2** — `GET /api/sessions/:id` returns 200 with the stored plan unchanged, the answers so far and `completedAt`, and 404 to anyone else. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the same session case).
- **B31-AC-3** — Answers are graded on the server from the stored plan for every type by the rules above (speak by the learner's latest pronunciation attempt on the exercise id before the post at 60 or more, match pairs per word into `item_correct`), recorded once per index even under concurrent posts with the raw answer, and update memory; the route checks 401, 404, 400, then 409, and `expected` is the answer, the pairs or the `targetPhrase`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the grading, once per index and recorded cases).
- **B31-AC-4** — Completing applies xp, hearts and streak from the server's grades once, replies with `correct`, `wrong` and `total`, replays the stored result with 200 on a second complete, and is 409 with no answer. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the complete case).
- **B31-AC-5** — A skill is crowned and the next unlocked after `SKILL_COMPLETE_SESSIONS` passed sessions with every word answered right once (`item_correct[i] ?? correct`), and each later passed session raises the crown up to 5. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the skill completion case).
- **B31-AC-6** — `GET /api/courses` answers `lessonMode`, the session routes work in either mode, and an invalid learning setting stops `buildApp` naming it. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the lesson mode case).
- **B31-AC-7** — A session's `reviewStatus` is `reviewed` only when every `itemIds` and `sourceIds` id of its plan is a reviewed pool row. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts` (the review status case).
- **B31-AC-8** — `backend/test/progress.test.ts`, `backend/test/integration.test.ts`, `backend/test/streak-utc.test.ts` and `backend/test/answer-results.test.ts` pass unchanged; the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/progress.test.ts test/integration.test.ts test/streak-utc.test.ts test/answer-results.test.ts`; CI's evidence in the PR.

## Risks

- The answer is in the payload, so the app shows feedback at once; grading on the server guards progress and memory
  against a wrong tally, not against a learner reading the payload.
- An abandoned session is never completed: its answers count for memory, not for xp, hearts or the streak. Sessions
  are never deleted; the table grows by one row per press.
- A speak exercise whose pronunciation upload failed is graded wrong.
- This node is large; its routes share one test file and could be split into create and read, answers, and complete
  if the build needs it.
