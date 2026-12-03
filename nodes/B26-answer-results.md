# B26 — answer-results

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B06, B07, A03, A06 | B29, B31 | M |

**Owns:** `backend/test/answer-results.test.ts`, `app/__tests__/lesson-answers.test.tsx`
**Resolves:** #103

## Purpose

Stage 1 of SPEC.md's "Adaptive sessions". Lesson results are recorded per lesson today (`lesson_attempts`, B07):
nothing says which answers a learner got right, or which words they were about. Learner memory (B29) needs every
answer against the pool items it exercises, and the earlier those results are recorded, the more of an existing
learner's history the switch can carry over.

This node records every checked answer of a fixed lesson, with nothing changed for the learner:

- **The items of a fixed exercise.** The seed (B06) gives each exercise's payload `itemIds`: the pool ids
  (`<skillId>-vocab-<n>`, `n` the vocab item's position in its skill from 1, the id the review export uses) of the
  vocab items of the exercise's own skill that it exercises. A vocab item is one when its text equals, after
  normalising both (trimmed, lower-cased, leading and trailing punctuation `. , ! ? ; : … " ' „ “ ”` removed,
  inner runs of spaces made one): for `multiple_choice`, the `answer` (by the item's `bs`, or by its `en` when the
  direction is `bs->en`); for `match_pairs`, any pair's `bs`; for `word_bank`, the `answer`; for `listen_choose` and
  `speak`, the `targetPhrase`. A multiple choice with no `translationDirection` matches by `bs`. The ids are
  distinct, in vocab order; an exercise with no match gets `itemIds: []`.
- **The table.** `answer_results`: `id`, `user_id`, `exercise_id`, `session_id` (null for a fixed lesson; B31's
  sessions fill it), `item_ids` (jsonb list), `item_correct` (jsonb list of booleans parallel to `item_ids`, or
  null), `correct`, `answer` (jsonb, null for a fixed lesson) and `answered_at`, in the Drizzle schema and the DDL
  (B03). `item_correct` null means each item takes `correct`; B31 fills it for match pairs, and every reader of a
  row's per-item result (B29's memory and backfill, B31's completion rule) reads `item_correct[i] ?? correct`.
  `exercise_id` is text with no foreign key, because sessions store `<sessionId>:<index>` there (B31). This node
  adds every column the later nodes need: no later node migrates the table.
- **The route.** `POST /api/progress/answer`, body `z.object({exerciseId: z.string().min(1), correct: z.boolean()})`.
  The checks run in this order: no or a bad token 401, a body that fails the schema 400, an unknown exercise 404,
  an exercise of a locked skill 403 (B07's `isSkillUnlocked`). Otherwise one row is recorded with the exercise's
  `payload.itemIds` (`[]` for an exercise whose payload has none, such as one inserted without the seed) and
  `item_correct` null, and the answer is `200 {recorded: true}`. It changes no xp, hearts, streak or progress:
  `lesson-complete` still does that.
- **The lesson runner.** `LessonRunnerScreen` (A06) wraps the `onComplete` it passes to `ExerciseRenderer`: before
  calling the runner's own handler, it calls `void progressApi.recordAnswer({exerciseId, correct}).catch(() => {})`.
  So the post fires when the exercise reports its result (on Continue), without waiting for it, through no
  react-query hook: a failed post is not retried, shows nothing and does not stop the run, and the end of the run
  posts `lesson-complete` as today. `app/src/api/progress.ts` (A03) gains `recordAnswer`.

## Tests

`backend/test/answer-results.test.ts` (vitest, PGlite through `createTestDb()` from `backend/src/db/client.ts`, and
`buildApp` with `fakeTranscriber` and `fakeMinter` from `backend/test/helpers.ts`). It seeds a small in-test course
whose skill has vocab and one exercise of each type.

- **Item ids.** After the seed, each exercise's payload has the `itemIds` the matching rule gives: a multiple
  choice `en->bs` by its answer, a `bs->en` one by its English answer, the match pairs' words, the word bank's
  answer, the listen and speak target phrases; a multiple choice without a direction by its `bs`; a case difference
  and a trailing `?` still match; an exercise whose strings match no vocab item has `[]`; a word of another skill is
  never matched.
- **Recorded.** A signed-in learner's `POST /api/progress/answer` for an exercise of the first skill answers 200
  and stores one row with the user, the exercise, the item ids, `correct`, a null `item_correct`, a null session
  and an answer time; two posts store two rows; an exercise inserted directly without `itemIds` stores `[]`.
- **Refused.** An unknown exercise is 404, an exercise of a locked skill 403, a body without `correct` or with an
  empty `exerciseId` 400, and no token 401; none stores a row. The order holds: no token with a bad body is 401, a
  bad body for an unknown exercise 400, an unknown exercise 404 before any lock check.
- **No side effects.** The learner's xp, hearts, streak and skill progress are unchanged by the posts.

`app/__tests__/lesson-answers.test.tsx` (jest-expo, `@/api` mocked, so `progressApi.recordAnswer` is a mock). It
renders `LessonRunnerScreen` on a two-exercise lesson.

- **Posted per answer.** Answering the first exercise right and the second wrong posts `{exerciseId, correct: true}`
  then `{exerciseId, correct: false}` with each exercise's id, and `lesson-complete` once at the end, as today.
- **A failure is quiet.** With `recordAnswer` rejecting, the run still reaches its end screen, no error text is
  shown and `lesson-complete` is still posted.

Both fail on `main`: the seed writes no `itemIds`, the route and the table do not exist, and the runner posts no
answer.

## Changes

- `backend/scripts/seed-course.ts` (B06): `itemIds` on every exercise's payload, by the rule above.
- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the `answer_results` table with `item_correct`;
  `ExercisePayload` gains `itemIds?: string[]`.
- `backend/src/routes/progress.ts` (B07): `POST /api/progress/answer`.
- `app/src/features/lesson/LessonRunnerScreen.tsx` (A06): the wrapped `onComplete` that posts each answer.
- `app/src/api/progress.ts`, `app/src/types/api.ts` (A03): `recordAnswer` and its types; `ExercisePayload` gains
  `itemIds?: string[]`.
- The new tests above. The exercise components, `lesson-complete`, the frozen tests and the out-of-scope folders do
  not change.

## Gate

- **B26-AC-1** — The seed gives every exercise `itemIds`, the distinct pool ids of its own skill's vocab items its answer-side strings match after normalising, in vocab order, or `[]`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/answer-results.test.ts` (the item ids case).
- **B26-AC-2** — `POST /api/progress/answer` records one `answer_results` row per call with the user, exercise, item ids (`[]` when the payload has none), `correct`, a null `item_correct`, a null session and the time, and answers `200 {recorded: true}`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/answer-results.test.ts` (the recorded case).
- **B26-AC-3** — The checks run 401, then 400, then 404, then 403 (a missing token, a body failing the schema, an unknown exercise, a locked skill's exercise), with no row stored, and no post changes xp, hearts, streak or skill progress. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/answer-results.test.ts` (the refused and no side effects cases).
- **B26-AC-4** — The lesson runner posts `{exerciseId, correct}` for each answered exercise in order and `lesson-complete` once at the end. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-answers.test.tsx)` (the posted per answer case).
- **B26-AC-5** — A failing answer post shows nothing, is not retried and does not stop the run or `lesson-complete`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-answers.test.tsx)` (the failure case).
- **B26-AC-6** — `backend/test/progress.test.ts`, `backend/test/auto-seed.test.ts`, `backend/test/integration.test.ts` and the exercise component tests (`MultipleChoice`, `WordBank`, `MatchPairs` and `ListenChoose` under `app/src/features/lesson/exercises/__tests__/`) pass unchanged; the four `CI` jobs and the typechecks pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/progress.test.ts test/auto-seed.test.ts test/integration.test.ts`; `(cd app && npx jest --maxWorkers=2 --runTestsByPath src/features/lesson/exercises/__tests__/MultipleChoice.test.tsx src/features/lesson/exercises/__tests__/WordBank.test.tsx src/features/lesson/exercises/__tests__/MatchPairs.test.tsx src/features/lesson/exercises/__tests__/ListenChoose.test.tsx)`; CI's evidence in the PR.

## Risks

- The text match is a heuristic: a multiple-choice prompt that names the word but whose answer is a sentence gets no
  item, and two vocab items with one text both match. The rows are evidence for memory, not grades.
- Answers of a fixed lesson are graded by the client (OD8); a crafted post records a wrong result for its own user
  only.
- A learner offline loses those answers' rows; the lesson's xp and progress are unaffected.
- The table grows by one row per answer; there is no pruning yet.
