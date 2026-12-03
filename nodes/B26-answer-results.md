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
  `speak`, the `targetPhrase`. The ids are distinct, in vocab order; an exercise with no match gets `itemIds: []`.
- **The table.** `answer_results`: `id`, `user_id`, `exercise_id`, `session_id` (null for a fixed lesson; B31's
  sessions fill it), `item_ids` (jsonb list), `correct`, `answer` (jsonb, null for a fixed lesson) and
  `answered_at`, in the Drizzle schema and the DDL (B03).
- **The route.** `POST /api/progress/answer {exerciseId, correct}`, signed in: an unknown exercise is answered 404,
  an exercise of a locked skill 403 (B07's `isSkillUnlocked`), a malformed body 400; otherwise one row is recorded
  with the exercise's `itemIds` and the answer is `200 {recorded: true}`. It changes no xp, hearts, streak or
  progress: `lesson-complete` still does that.
- **The lesson runner.** `LessonRunnerScreen` (A06) posts `{exerciseId, correct}` each time an exercise reports its
  result, without waiting for it: a failed post is not retried, shows nothing and does not stop the run, and the
  end of the run posts `lesson-complete` as today. `app/src/api/progress.ts` (A03) gains `recordAnswer`.

## Tests

`backend/test/answer-results.test.ts` (vitest, PGlite through `createTestDb()` from `backend/test/helpers.ts`, the
app built as the other route tests build it). It seeds a small in-test course whose skill has vocab and one
exercise of each type.

- **Item ids.** After the seed, each exercise's payload has the `itemIds` the matching rule gives: a multiple
  choice `en->bs` by its answer, a `bs->en` one by its English answer, the match pairs' words, the word bank's
  answer, the listen and speak target phrases; a case difference and a trailing `?` still match; an exercise whose
  strings match no vocab item has `[]`; a word of another skill is never matched.
- **Recorded.** A signed-in learner's `POST /api/progress/answer` for an exercise of the first skill answers 200
  and stores one row with the user, the exercise, the item ids, `correct`, a null session and an answer time; two
  posts store two rows.
- **Refused.** An unknown exercise is 404, an exercise of a locked skill 403, a body without `correct` 400, and no
  token 401; none stores a row.
- **No side effects.** The learner's xp, hearts, streak and skill progress are unchanged by the posts.

`app/__tests__/lesson-answers.test.tsx` (jest-expo, the API mocked). It renders `LessonRunnerScreen` on a two-exercise
lesson.

- **Posted per answer.** Answering the first exercise right and the second wrong posts `{exerciseId, correct: true}`
  then `{exerciseId, correct: false}` with each exercise's id, and `lesson-complete` once at the end, as today.
- **A failure is quiet.** With `recordAnswer` rejecting, the run still reaches its end screen, no error text is
  shown and `lesson-complete` is still posted.

Both fail on `main`: the seed writes no `itemIds`, the route and the table do not exist, and the runner posts no
answer.

## Changes

- `backend/scripts/seed-course.ts` (B06): `itemIds` on every exercise's payload, by the rule above.
- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the `answer_results` table; `ExercisePayload` gains
  `itemIds?: string[]`.
- `backend/src/routes/progress.ts` (B07): `POST /api/progress/answer`.
- `app/src/features/lesson/LessonRunnerScreen.tsx` (A06): the post per answer.
- `app/src/api/progress.ts`, `app/src/types/api.ts` (A03): `recordAnswer` and its types; `ExercisePayload` gains
  `itemIds?: string[]`.
- The new tests above. The exercise components, `lesson-complete`, the frozen tests and the out-of-scope folders do
  not change.

## Gate

- **B26-AC-1** — The seed gives every exercise `itemIds`, the distinct pool ids of its own skill's vocab items its answer-side strings match after normalising, in vocab order, or `[]`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/answer-results.test.ts` (the item ids case).
- **B26-AC-2** — `POST /api/progress/answer` records one `answer_results` row per call with the user, exercise, item ids, `correct`, a null session and the time, and answers `200 {recorded: true}`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/answer-results.test.ts` (the recorded case).
- **B26-AC-3** — An unknown exercise is 404, a locked skill's exercise 403, a malformed body 400 and a missing token 401, with no row stored, and no post changes xp, hearts, streak or skill progress. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/answer-results.test.ts` (the refused and no side effects cases).
- **B26-AC-4** — The lesson runner posts `{exerciseId, correct}` for each answered exercise in order and `lesson-complete` once at the end. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-answers.test.tsx)` (the posted per answer case).
- **B26-AC-5** — A failing answer post shows nothing, is not retried and does not stop the run or `lesson-complete`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-answers.test.tsx)` (the failure case).
- **B26-AC-6** — `backend/test/progress.test.ts`, `backend/test/auto-seed.test.ts`, `backend/test/integration.test.ts` and the exercise component tests pass unchanged; the four `CI` jobs and the typechecks pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/progress.test.ts test/auto-seed.test.ts test/integration.test.ts`; CI's evidence in the PR.

## Risks

- The text match is a heuristic: a multiple-choice prompt that names the word but whose answer is a sentence gets no
  item, and two vocab items with one text both match. The rows are evidence for memory, not grades.
- Answers of a fixed lesson are graded by the client (OD8); a crafted post records a wrong result for its own user
  only.
- A learner offline loses those answers' rows; the lesson's xp and progress are unaffected.
- The table grows by one row per answer; there is no pruning yet.
