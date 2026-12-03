# A22 — session-runner

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A06, A07, B31 | A23, B33 | M |

**Owns:** `app/app/session/`, `app/src/features/session/`, `app/__tests__/session-runner.test.tsx`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions". The server assembles, keeps and grades sessions (B31); the app has only the
fixed lesson runner (A06), opened from a skill on the Learn tab (A07). This node runs sessions in the app, when the
server's lesson mode says so:

- **Opening a skill.** `GET /api/courses`'s `lessonMode` (B31) is read with the courses. With `sessions`, pressing an
  unlocked skill posts `POST /api/sessions {skillId}` and opens the session screen on the new id; a failure shows
  "Couldn't start a session." with the skill still pressable. With `fixed` (or no `lessonMode`), the skill opens its
  first lesson, as today (A07-AC-6).
- **The session screen**, the route `app/app/session/[id].tsx`, renders `app/src/features/session/`: it loads
  `GET /api/sessions/:id` and shows the session's exercises in order with A06's components, hearts and progress
  bar, as the lesson runner does, and the "unreviewed content" tag when the session's `reviewStatus` is `unreviewed`.
  Each exercise is shown as the `Exercise` the components take (`id`, `type`, `payload`, `orderIndex` its index).
- **Answers.** The five components gain an optional `onAnswer(answer)`, called once when the learner checks, with
  B31's raw shape (`{choice}`, `{tiles}`, `{attempts}` or `{}` for speak, after the pronunciation result). Their
  `onComplete({correct})` and its tests are unchanged. The session screen posts each answer to
  `POST /api/sessions/:id/answers` and counts the server's `correct`, not the component's, for hearts and the
  tally; when the post fails, it counts the component's own result and the run goes on.
- **Resume.** A session whose `answers` are not empty opens at its first unanswered exercise, with the answered ones
  counted; a session with every exercise answered goes straight to completion.
- **The end.** At the last exercise or out of hearts, the screen posts `POST /api/sessions/:id/complete` once and shows
  the pass or fail summary as the lesson runner does, with the new crown and an unlocked skill when the reply has
  them; progress and courses are refetched (as A03-AC-9 does for a lesson).
- `app/src/api/` and `app/src/hooks/` (A03) gain the four session calls and their types.

## Tests

`app/__tests__/session-runner.test.tsx` (jest-expo, expo-router's `renderRouter`, the API mocked).

- **Mode.** With `lessonMode` `sessions`, pressing an unlocked skill posts `POST /api/sessions` with its id and lands
  on `/session/<id>`; with `fixed`, it lands on the first lesson's route, as today; a locked skill does nothing.
- **Start failure.** A rejected session post shows "Couldn't start a session." and stays on the Learn tab.
- **Runs.** A two-exercise session renders the first exercise; answering posts its raw answer to the answers route;
  the next exercise follows.
- **The server's verdict counts.** A choice the component calls right but the server answers `correct: false` costs a
  heart and is counted wrong.
- **A failed answer post** counts the component's own result and the run continues.
- **Resume.** A session with one of three answered opens at the second exercise.
- **The end.** The last answer posts `complete` once and shows the summary; out of hearts does the same.
- **onAnswer.** Each of the five components calls `onAnswer` once on Check with its raw shape, and a component
  without the prop behaves as before.

The test fails on `main`: there is no session screen, and a skill always opens its lesson.

## Changes

- `app/app/session/[id].tsx`, `app/src/features/session/`: new.
- `app/src/features/lesson/exercises/` (A06): the optional `onAnswer` in the five components and `ExerciseComponentProps`.
- `app/src/features/home/` (A07): the skill press by lesson mode.
- `app/src/api/`, `app/src/hooks/`, `app/src/types/api.ts` (A03): the session calls, `lessonMode` and the types.
- `app/__tests__/session-runner.test.tsx`: new. The lesson runner, its route and the exercise component tests do
  not change.

## Gate

- **A22-AC-1** — With `lessonMode` `sessions` an unlocked skill starts a session and opens its screen; with `fixed` or none it opens its first lesson; a failed start shows "Couldn't start a session.". *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the mode and start failure cases).
- **A22-AC-2** — The session screen runs the session's exercises with A06's components, posts each raw answer and counts the server's verdict, or the component's when the post fails. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the runs, verdict and failed post cases).
- **A22-AC-3** — A reloaded session resumes at its first unanswered exercise. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the resume case).
- **A22-AC-4** — The end of a session or running out of hearts posts `complete` once and shows the summary. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the end case).
- **A22-AC-5** — The five components report the raw answer through an optional `onAnswer`, and their existing tests pass unchanged. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx src/features/lesson/exercises/__tests__/MultipleChoice.test.tsx src/features/lesson/exercises/__tests__/WordBank.test.tsx src/features/lesson/exercises/__tests__/MatchPairs.test.tsx src/features/lesson/exercises/__tests__/ListenChoose.test.tsx)`.
- **A22-AC-6** — No test file lands under `app/app/`, and the four `CI` jobs and the app typecheck pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/routes-folder.test.ts)`; CI's evidence in the PR.

## Risks

- Until B33, a learner sees sessions only on a server run with `LESSON_MODE=sessions`.
- The lesson audio of issue #98 (A19, A20) and the voice setting (A18) read the payload and the exercise's slot; they
  work in the session screen only if it passes the slot as the lesson runner does. Whichever of them and this node is
  built second passes it.
- A learner offline mid-session counts the component's verdicts locally; the server's grades, which progress uses,
  lack those answers.
