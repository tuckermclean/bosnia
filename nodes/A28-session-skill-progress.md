# A28 — session-skill-progress

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A07, A22, A23, B33 | none | M |

**Owns:** `app/__tests__/session-skill-progress.test.tsx`
**Resolves:** #158

## Purpose

In `LESSON_MODE=sessions`, a skill completes after `SKILL_COMPLETE_SESSIONS` passed sessions with every word answered
right once (B31), and each session brings in at most `SESSION_NEW_ITEMS` new words. The app shows none of it: a
learner who passed two sessions of a skill at 12/12 saw "Session complete!" twice, the next skill stayed locked, and
nothing said that 4 of its 10 words were still to come. The server now sends the skill's progress (B33); this node
shows it, without computing B31's rule in the app:

- **Types.** `app/src/types/api.ts` (A03) gains `SkillSessionProgress` `{wordsLearned, wordsTotal, sessionsPassed,
  sessionsRequired}`; `SessionCompleteResponse` gains an optional `progress: SkillSessionProgress | null`, and
  `ProgressResponse` an optional `sessionProgress: ({skillId} & SkillSessionProgress)[]`. A missing one reads as
  `null` or `[]`, so a reply from an older server, or a session completed before B33, shows no progress.
- **The session summary** (`app/src/features/session/`, A22). When the `complete` reply has a non-null `progress` and
  the skill had no crown before the session (the reply's `crownLevel` is 0, or 1 with `skillComplete` true), the
  summary shows, under "{correct} / {total} correct":
  - "{wordsLearned} of {wordsTotal} words learned";
  - "{sessionsPassed} of {sessionsRequired} sessions passed", while `sessionsPassed < sessionsRequired`;
  - when `skillComplete` is false, what is left: "One more session to finish this skill" when one passed session is
    missing, "{n} more sessions to finish this skill" when `n` (2 or more) are; "1 new word to go" or "{w} new words
    to go" when `w = wordsTotal − wordsLearned` is 1 or more; and, when neither applies (every word learned and
    enough sessions passed, but this session was not passed), "One more session to finish this skill";
  - when `skillComplete` is true, no "to go" line: the crown and the unlocked skills show as today ("Crown level
    {n}", "Unlocked: {titleEn}").

  A practice session (`progress` null) and a session of an already crowned skill show the summary as today.
- **The Learn path** (`app/app/(tabs)/home.tsx`, `app/src/features/home/`, A07). When the lesson mode (A22's
  `lessonModeStore`, read with its hook so the path follows it) is `sessions`, each unlocked skill with crown 0 that
  has an entry in the progress reply's `sessionProgress` shows "{wordsLearned}/{wordsTotal}" under its title, with
  the testID `skill-progress-<skillId>` and the accessibility label "{wordsLearned} of {wordsTotal} words learned".
  An unstarted skill (no entry) and a crowned one show no count; a crowned one shows its crown level as today. With
  `fixed`, the path is as today. Home reads the progress it already fetches, so it adds no react-query hook and
  `app/__tests__/home.test.tsx` passes unchanged. The session screen already refetches progress after `complete`
  (A22), so the path shows the new count on return.
- Fixed lessons (`LESSON_MODE=fixed`) and the lesson runner do not change.

## Tests

`app/__tests__/session-skill-progress.test.tsx` (jest-expo, expo-router's `renderRouter`, `@/api` mocked, as
`app/__tests__/session-runner.test.tsx` and `app/__tests__/practice-session.test.tsx` do).

- **Summary, not complete.** A passed session replying `progress` `{6, 10, 2, 2}`, `skillComplete` false, crown 0
  shows "6 of 10 words learned" and "4 new words to go", and no "sessions passed" or "One more session" line; `{10,
  10, 1, 2}` shows "10 of 10 words learned", "1 of 2 sessions passed" and "One more session to finish this skill";
  a failed session replying `{3, 10, 0, 2}` shows "0 of 2 sessions passed", "2 more sessions to finish this skill" and
  "7 new words to go"; a failed one replying `{10, 10, 2, 2}` shows "One more session to finish this skill"; `{9, 10,
  2, 2}` shows "1 new word to go".
- **Summary, complete.** A session replying `progress` `{10, 10, 2, 2}`, `skillComplete` true, crown 1 and an unlocked
  skill shows "10 of 10 words learned", "Crown level 1" and "Unlocked: <titleEn>", and no "to go" line.
- **No progress.** A practice session (`progress` null), a reply without `progress`, and a passed session of a skill
  at crown 2 show no "words learned", "sessions passed" or "to go" line.
- **The path.** In `sessions` mode, with `sessionProgress` `[{skillId: s1, wordsLearned: 6, wordsTotal: 10, …}]`,
  the Learn tab shows "6/10" under s1 with its accessibility label, nothing under an unstarted unlocked s2, and a
  crowned s0 shows "Level 1/5" and no count; in `fixed` mode with the same reply, and in `sessions` mode with a reply
  without `sessionProgress`, no count shows.

The test fails on `main`: the summary and the path show no progress.

## Changes

- `app/src/types/api.ts` (A03): the progress types.
- `app/src/features/session/SessionRunnerScreen.tsx` (A22, A23): the summary's progress lines.
- `app/app/(tabs)/home.tsx` (A07, A23), `app/src/features/home/SkillPath.tsx`, `app/src/features/home/SkillNode.tsx`
  (A07): the count under a started skill in `sessions` mode, passed down from the progress reply.
- `app/__tests__/session-skill-progress.test.tsx`: new. `app/__tests__/home.test.tsx`,
  `app/__tests__/session-runner.test.tsx`, `app/__tests__/practice-session.test.tsx` and
  `app/src/features/home/__tests__/` do not change.

## Gate

- **A28-AC-1** — A skill session's summary shows "{wordsLearned} of {wordsTotal} words learned", and "{sessionsPassed} of {sessionsRequired} sessions passed" while fewer than required, from the `complete` reply's `progress`, when the skill had no crown before; with `skillComplete` true it shows the crown and unlock with no "to go" line. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-skill-progress.test.tsx)` (the summary, not complete and summary, complete cases).
- **A28-AC-2** — An incomplete skill's summary says what is left: "One more session to finish this skill" or "{n} more sessions to finish this skill", and "1 new word to go" or "{w} new words to go", by the rules above. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-skill-progress.test.tsx)` (the summary, not complete case).
- **A28-AC-3** — A practice session, a reply without `progress` and a session of an already crowned skill show no progress lines. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-skill-progress.test.tsx)` (the no progress case).
- **A28-AC-4** — In `sessions` mode the Learn path shows "{wordsLearned}/{wordsTotal}" under each unlocked, uncrowned skill listed in `sessionProgress`, and nothing under an unstarted or crowned skill; in `fixed` mode, or without `sessionProgress`, no count shows. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-skill-progress.test.tsx)` (the path case).
- **A28-AC-5** — `app/__tests__/home.test.tsx`, `app/__tests__/session-runner.test.tsx`, `app/__tests__/practice-session.test.tsx` and `app/src/features/home/__tests__/skill-open.test.tsx` pass unchanged; the four `CI` jobs and the app typecheck pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/home.test.tsx __tests__/session-runner.test.tsx __tests__/practice-session.test.tsx src/features/home/__tests__/skill-open.test.tsx)`; CI's evidence in the PR.

## Risks

- The numbers are as of the last progress fetch: the path refreshes when the session screen refetches progress after
  `complete`, not while a session runs.
- "Words learned" counts words answered right once; a word later answered wrong still counts, as B31's rule does.
- A learner sees the counts only on a server run with `LESSON_MODE=sessions`, until the switch to sessions (OD10).
