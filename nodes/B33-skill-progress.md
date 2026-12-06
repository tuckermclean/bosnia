# B33 — skill-progress

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B07, B10, B28, B31, B32 | A28 | M |

**Owns:** `backend/src/services/skill-progress.ts`, `backend/test/skill-progress.test.ts`
**Resolves:** #158

## Purpose

In `LESSON_MODE=sessions`, a skill completes only when the learner has passed `SKILL_COMPLETE_SESSIONS` sessions of
it and has answered every word of it right once (B31). The session `complete` reply says only `passed` and
`skillComplete`, so a learner who passes two sessions of a skill whose words are not all learned sees "passed", the
next skill stays locked, and nothing says why. This node gives the server one count of a skill's progress toward
completion, decides completion from it, and serves it to the app (A28 shows it):

- **The count.** `backend/src/services/skill-progress.ts` exports one function that returns a learner's progress on
  a skill, `{wordsLearned, wordsTotal, sessionsPassed, sessionsRequired}`:
  - `wordsTotal`: the skill's pool items (B27) of kind `word`;
  - `wordsLearned`: those of them with at least one correct recorded result of the learner in `answer_results`
    (B26), from a session or a fixed lesson, reading `item_correct[i] ?? correct` for each id of `item_ids`;
  - `sessionsPassed`: the learner's sessions of the skill whose stored result is passed;
  - `sessionsRequired`: `SKILL_COMPLETE_SESSIONS` (B28's `completeSessions`).

  The rule of B31 reads these numbers: a skill whose crown is 0 is complete when `sessionsPassed >=
  sessionsRequired` and `wordsLearned === wordsTotal`. The module exports that test as well, and nothing else in
  the backend counts passed sessions or learned words for completion: B31's `isSkillComplete` in
  `backend/src/routes/sessions.ts` gives way to it.
- **Session complete.** `POST /api/sessions/:id/complete` of a skill session computes the skill's progress after this
  session: its answers are counted, and so is the session itself when it is passed. With a crown of 0,
  `skillComplete` is `passed` and the rule met by those numbers; with a crown of 1 or more, it stays as B31 has it
  (`passed`). The reply gains one key, `progress`, those four numbers; a practice session (B32) answers `progress:
  null`. The reply is still stored as the row's `result`, so a second complete replays the same `progress`. Every
  other key, the crown and unlock bookkeeping and the stats are unchanged.
- **The progress endpoint.** `GET /api/progress` (B07), which the Learn tab reads, gains `sessionProgress`: a list of
  `{skillId, wordsLearned, wordsTotal, sessionsPassed, sessionsRequired}`, one per started skill of the learner whose
  crown is 0 (no `user_skill_progress` row, or crown 0), in course order. A skill is started when the learner has a
  session of it with at least one recorded answer. A learner with none gets `[]`. The list is the same in both
  lesson modes. `stats` and `skillProgress` are unchanged. `progressRoutes` takes the learning settings, which
  `buildApp` (B10) passes as it does to the session routes.

**Owner's approval.** The `complete` reply's exact key list is asserted by two frozen test lines:
`backend/test/sessions.test.ts` line 1233 (B31) and `backend/test/review-mix.test.ts` line 530 (B32), both
`expect(Object.keys(body).sort()).toEqual(["correct", "crownLevel", "passed", "skillComplete", "stats", "total",
"unlockedSkillIds", "wrong"])`. On 2026-12-06 the owner was asked whether the reply may gain `progress` and those two
lists may gain its name, and answered on issue #158: "Q1 (a). The session complete reply gains `progress:
{wordsLearned, wordsTotal, sessionsPassed, sessionsRequired}` (null for a practice session). B33 may add "progress"
to the two frozen key lists, backend/test/sessions.test.ts:1233 (B31) and backend/test/review-mix.test.ts:530 (B32);
nothing else in those tests changes." The approval covers only those two lines, each gaining `"progress"` in its
sorted place (`["correct", "crownLevel", "passed", "progress", "skillComplete", "stats", "total", "unlockedSkillIds",
"wrong"]`). No other line of either file changes. The node's PR quotes this approval, lists the two lines as its
frozen test lines changed, and needs the owner's `Frozen lines approved at <head>` on the PR as for any frozen line.

## Tests

`backend/test/skill-progress.test.ts` (vitest; PGlite through `createTestDb()`; `buildApp` with `fakeTranscriber`
and `fakeMinter` from `backend/test/helpers.ts`; an in-test course with pools seeded by B27's seed, as
`backend/test/sessions.test.ts` builds one; the clock through `vi.useFakeTimers({toFake: ["Date"]})`). Sessions are
answered through the routes; a fixed lesson's result is a recorded `answer_results` row without a session.

- **The count.** On a skill of four words: a new learner has `{wordsLearned: 0, wordsTotal: 4, sessionsPassed: 0,
  sessionsRequired: 2}`. A word answered right in a session, one right only in a match pairs' `item_correct`, one
  right only in a fixed lesson's row and one only ever answered wrong give `wordsLearned` 3; a sentence answered right
  adds nothing; another learner's answers and sessions add nothing. A passed session counts in `sessionsPassed`, a
  failed one and an uncompleted one do not. With `SKILL_COMPLETE_SESSIONS=3`, `sessionsRequired` is 3.
- **Complete.** A first passed session of a skill replies `progress` with `sessionsPassed` 1 (this session counted)
  and the words learned so far, and `skillComplete` false; a failed one replies `sessionsPassed` without it; the
  session that meets the rule replies `skillComplete` true, crown 1, the unlock, and a `progress` with `sessionsPassed
  >= sessionsRequired` and `wordsLearned === wordsTotal`. A second complete replays the same `progress`. A practice
  session replies `progress: null`.
- **No drift.** For a skill of crown 0, over the cases of passed and failed sessions, with every word learned or one
  word never right, under `SKILL_COMPLETE_SESSIONS` 1, 2 and 3, the reply's `skillComplete` equals `passed &&
  progress.sessionsPassed >= progress.sessionsRequired && progress.wordsLearned === progress.wordsTotal`.
- **The progress endpoint.** A new learner's `sessionProgress` is `[]`; a created session without an answer adds
  nothing; after one answer the skill is listed with the four numbers of the count; after the skill is crowned it is
  no longer listed; two started skills are listed in course order; the reply keeps `stats` and `skillProgress` as
  before, and lists the same in `fixed` and `sessions` mode.

The test fails on `main`: the module does not exist, the reply has no `progress` and the endpoint no
`sessionProgress`.

## Changes

- `backend/src/services/skill-progress.ts`: new, the count and the rule.
- `backend/src/routes/sessions.ts` (B31): complete reads the count, decides `skillComplete` from it and replies with
  `progress`; `isSkillComplete` is removed.
- `backend/src/routes/progress.ts` (B07): `sessionProgress` on `GET /api/progress`; `progressRoutes` takes the
  learning settings.
- `backend/src/app.ts` (B10): passes the learning settings to `progressRoutes`.
- `backend/test/sessions.test.ts` (B31) line 1233 and `backend/test/review-mix.test.ts` (B32) line 530: `"progress"`
  added to the key list, under the owner's approval above; nothing else in them changes.
- `backend/test/skill-progress.test.ts`: new. `backend/test/progress.test.ts`, `backend/test/learner-memory.test.ts`,
  `backend/test/integration.test.ts`, `backend/test/answer-results.test.ts` and the other frozen tests do not change.

## Gate

- **B33-AC-1** — The count returns `wordsTotal` (the skill's pool words), `wordsLearned` (those with a correct recorded result of the learner, `item_correct[i] ?? correct`, from a session or a fixed lesson), `sessionsPassed` (the learner's passed sessions of the skill) and `sessionsRequired` (`SKILL_COMPLETE_SESSIONS`). *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/skill-progress.test.ts` (the count case).
- **B33-AC-2** — `POST /api/sessions/:id/complete` of a skill session replies `progress` with the skill's four numbers after the session (this session counted when passed), replayed by a second complete, and a practice session replies `progress: null`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/skill-progress.test.ts` (the complete case).
- **B33-AC-3** — For a skill of crown 0, the reply's `skillComplete` equals `passed` and the rule met by its `progress` (`sessionsPassed >= sessionsRequired` and `wordsLearned === wordsTotal`), under `SKILL_COMPLETE_SESSIONS` 1, 2 and 3. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/skill-progress.test.ts` (the no drift case).
- **B33-AC-4** — `GET /api/progress` answers `sessionProgress` with the four numbers per started skill of crown 0, in course order, `[]` for a learner with none, the same in both lesson modes, and keeps `stats` and `skillProgress`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/skill-progress.test.ts` (the progress endpoint case).
- **B33-AC-5** — `backend/test/sessions.test.ts` and `backend/test/review-mix.test.ts` pass with only their key-list lines (1233 and 530) changed to add `"progress"`, under the owner's approval quoted in Purpose and the owner's `Frozen lines approved at <head>` on the PR; `backend/test/progress.test.ts`, `backend/test/learner-memory.test.ts`, `backend/test/integration.test.ts` and `backend/test/answer-results.test.ts` pass unchanged; the four `CI` jobs and the backend typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts test/review-mix.test.ts test/progress.test.ts test/learner-memory.test.ts test/integration.test.ts test/answer-results.test.ts`; the reviewer diffs the two frozen files with `main` (only those two lines); CI's evidence in the PR.

## Risks

- A session completed before this node has a stored `result` without `progress`, so its replayed complete has no
  `progress` key; the app reads a missing one as `null` (A28).
- `GET /api/progress` now reads each started skill's pool and the learner's recorded results; a learner with many
  started skills makes it slower. Only uncrowned skills are counted, so a learner has few at a time.
- A skill crowned through the fixed lessons may have words never answered right; it is not listed, and its sessions
  keep B31's rule for crowned skills (passed is complete).
