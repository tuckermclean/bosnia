# A22 — session-runner

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A04, A06, A07, A18, A20, B31 | A23, A27, A28 | M |

**Owns:** `app/app/session/`, `app/src/features/session/`, `app/__tests__/session-runner.test.tsx`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions". The server assembles, keeps and grades sessions (B31); the app has only the
fixed lesson runner (A06), opened from a skill on the Learn tab (A07). This node runs sessions in the app, when the
server's lesson mode says so:

- **The lesson mode.** `getCourses` (`app/src/api/courses.ts`, A03) still returns `Course[]`, and records the
  response's `lessonMode` in a zustand store, `app/src/state/lessonModeStore.ts` (A04's folder); a missing or unknown
  value reads `fixed`.
- **Opening a skill.** `handleSelectSkill` in `app/app/(tabs)/home.tsx` (A07) reads that store. With `sessions`,
  pressing an unlocked skill calls `sessionsApi.create({skillId})` directly, not through `useMutation`, and on
  success `router.push`es `/session/<id>`; a failure shows "Couldn't start a session." with the skill still
  pressable. Skill presses are disabled while the post is pending. A skill press starts a session whatever the
  learner's hearts, 0 included. With `fixed`, the skill opens its first lesson, as today (A07-AC-6). So Home adds no
  react-query hook, and `app/__tests__/home.test.tsx`, which renders `HomeScreen` without a `QueryClientProvider`,
  passes unchanged.
- **The session screen**, the route `app/app/session/[id].tsx`, renders `app/src/features/session/`. It loads
  `GET /api/sessions/:id`; a failure shows "Couldn't load this session." with a "Go back" button. A session with
  `completedAt` shows "This session is finished." with a "Back to Home" button. Otherwise it shows the exercises in
  order with A06's components through `ExerciseRenderer`, the hearts and the progress bar, as the lesson runner
  does, and the "unreviewed content" tag when the session's `reviewStatus` is `unreviewed`. Each exercise is shown
  as the `Exercise` the components take (`app/src/types/api.ts`): `id` is `<sessionId>:<index>`, `lessonId` the
  session id, `orderIndex` its index, `type` and `payload` the session exercise's, and `reviewStatus` the session's.
  `Speak` sends that `id` with the pronunciation attempt, and B31 grades speak by it. The renderer is keyed
  `${sessionId}-${index}`, so each exercise remounts and A19's autoplay (issue #98) plays once per opening. The
  screen passes each exercise's voice slot (A18's prop) by A20's rule: its position, counted from 0, among the
  session's exercises that have `audio`, `audioUrl` or `wordAudio`. The ✕ button goes back, or replaces the route
  with `/(tabs)/home` when there is no history. `app/app/_layout.tsx` is unchanged.
- **Answers.** The five components gain an optional `onAnswer(answer)` with B31's raw shape. `MultipleChoice`,
  `ListenChoose` and `WordBank` call it on Check (`{choice}`, `{choice}`, `{tiles}`). `MatchPairs`, which now records
  its attempts in the order tried, calls it with `{attempts}` on Continue, before `onComplete`; `Speak` calls it with
  `{}` on Continue, before `onComplete`. Their `onComplete({correct})` and its tests are unchanged. The session
  screen posts each answer to `POST /api/sessions/:id/answers` with its index. On `onComplete`, it waits for that
  index's post to settle: Continue shows busy, for at most 10 s. It counts the server's `correct` for the hearts and
  the tally, or the component's own result when the post failed or timed out. A timed-out post is not cancelled: it
  keeps running, its late reply changes nothing on screen, and the answer counts as failed for the end's re-post (B31
  answers a repeat with the first reply). The screen does not call B26's `recordAnswer`.
- **Hearts.** A session starts with the progress's hearts minus this session's recorded wrong answers. At 0 hearts
  it shows "Out of hearts", and posts complete only if at least one exercise was answered.
- **Resume.** A session whose `answers` are not empty opens at its first unanswered exercise, with the answered ones
  counted; a session with every exercise answered and no `completedAt` goes straight to completion.
- **The end.** At the last exercise or out of hearts, the screen first re-posts, once each, the answers whose post
  failed, then posts `POST /api/sessions/:id/complete` once, and shows the summary: "Session complete!" when
  `passed`, "Not quite there" when not, "Out of hearts" at 0 hearts; "Crown level {n}" when the reply's
  `crownLevel` is 1 or more; and "Unlocked: {titleEn}" for each unlocked skill. A failed complete shows "Couldn't
  save your progress." with a "Try again" button that posts complete again. The summary's "Try Again" button (as
  the lesson runner's) posts a new session of the same kind and skill and `router.replace`s to it; its "Back to
  Home" button replaces the route with `/(tabs)/home`. Progress and courses are refetched (as A03-AC-9 does for a
  lesson).
- `app/src/api/sessions.ts`, exported as `sessionsApi` from `app/src/api/index.ts`, and `app/src/hooks/` (A03) gain
  the four session calls (`create`, `get`, `answer`, `complete`) and their types; `app/src/types/api.ts` gains
  `lessonMode` and the session types.

## Tests

`app/__tests__/session-runner.test.tsx` (jest-expo, expo-router's `renderRouter`, `@/api` mocked).

- **Mode.** With `lessonMode` `sessions` in the courses reply, pressing an unlocked skill calls
  `sessionsApi.create` with its id and lands on `/session/<id>`; with `fixed`, with none and with `adaptive`, it
  lands on the first lesson's route, as today; a locked skill does nothing; a second press while the first post is
  pending posts nothing; a skill pressed at 0 hearts starts a session.
- **Start failure.** A rejected session post shows "Couldn't start a session." and stays on the Learn tab.
- **Load.** A rejected `get` shows "Couldn't load this session." and "Go back"; a session with `completedAt` shows
  "This session is finished." and "Back to Home".
- **Runs.** A two-exercise session renders the first exercise; answering posts its raw answer with its index to the
  answers route; the next exercise follows, remounted. A speak exercise's pronunciation upload carries the exercise
  id `<sessionId>:<index>`.
- **The server's verdict counts.** A choice the component calls right but the server answers `correct: false` costs a
  heart and is counted wrong.
- **A failed or slow post** counts the component's own result and the run continues, the slow one after 10 s; at the
  end the failed answer, and the slow one whose reply came after the 10 s, are re-posted once each before
  `complete`.
- **Hearts.** A session with two recorded wrong answers starts with the progress's hearts minus two; reaching 0
  shows "Out of hearts" and posts `complete`; a session opened at 0 hearts with no answer posts no `complete`.
- **Resume.** A session with one of three answered opens at the second exercise.
- **The end.** The last answer posts `complete` once and shows "Session complete!" with "Crown level 1" and
  "Unlocked: <titleEn>" from the reply; a failed session shows "Not quite there"; a failed `complete` shows
  "Couldn't save your progress." and "Try again" posts it again; "Try Again" on the summary creates a new session of
  the same skill and replaces the route.
- **Slots.** In a session of three exercises where the second has no audio, the first and third get slots 0 and 1.
- **Exit.** ✕ goes back, and with no history lands on `/(tabs)/home`.
- **onAnswer.** `MultipleChoice`, `ListenChoose` and `WordBank` call `onAnswer` once on Check, `MatchPairs` with its
  attempts in order and `Speak` with `{}` once on Continue before `onComplete`, each with its raw shape; a component
  without the prop behaves as before.

The test fails on `main`: there is no session screen, and a skill always opens its lesson.

## Changes

- `app/app/session/[id].tsx`, `app/src/features/session/`: new.
- `app/src/features/lesson/exercises/` (A06): the optional `onAnswer` in the five components and
  `ExerciseComponentProps`, and `MatchPairs`' list of attempts; and an optional `busy` that shows their Continue
  busy while the session screen waits for an answer's post.
- `app/app/(tabs)/home.tsx` (A07): the skill press by lesson mode, with `sessionsApi.create` called directly.
- `app/src/state/lessonModeStore.ts` (A04): new, the lesson mode.
- `app/src/api/`, `app/src/hooks/`, `app/src/types/api.ts` (A03): `sessionsApi`, the session hooks, `lessonMode`
  recorded by `getCourses`, and the types.
- `app/__tests__/session-runner.test.tsx`: new. The lesson runner, its route, `app/app/_layout.tsx`,
  `app/__tests__/home.test.tsx` and the exercise component tests do not change.

## Gate

- **A22-AC-1** — With `lessonMode` `sessions` an unlocked skill starts a session (at any hearts, one post at a time) and opens its screen; with `fixed`, none or an unknown value it opens its first lesson; a failed start shows "Couldn't start a session.". *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the mode and start failure cases).
- **A22-AC-2** — The session screen runs the session's exercises with A06's components, each as an `Exercise` with `id` `<sessionId>:<index>`, `lessonId` the session id and the session's `reviewStatus`, keyed per index and with A20's slots, posts each raw answer and counts the server's verdict, or the component's when the post fails or takes over 10 s, and shows its load and finished states. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the load, runs, verdict, failed or slow post, slots and exit cases).
- **A22-AC-3** — A reopened session resumes at its first unanswered exercise, with hearts less its recorded wrong answers. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the resume and hearts cases).
- **A22-AC-4** — The end of a session or running out of hearts re-posts failed and timed-out answers once, posts `complete` once (not with no answer) and shows the summary texts above, with a retry for a failed save and a new session from "Try Again". *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx)` (the hearts and end cases).
- **A22-AC-5** — The five components report the raw answer through an optional `onAnswer` at the moments above, and their existing tests pass unchanged. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/session-runner.test.tsx src/features/lesson/exercises/__tests__/MultipleChoice.test.tsx src/features/lesson/exercises/__tests__/WordBank.test.tsx src/features/lesson/exercises/__tests__/MatchPairs.test.tsx src/features/lesson/exercises/__tests__/ListenChoose.test.tsx)` (the onAnswer case).
- **A22-AC-6** — Home adds no react-query hook: `app/__tests__/home.test.tsx` passes unchanged; no test file lands under `app/app/`; the four `CI` jobs and the app typecheck pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/home.test.tsx __tests__/routes-folder.test.ts)`; CI's evidence in the PR.

## Risks

- Until the switch (OD10), a learner sees sessions only on a server run with `LESSON_MODE=sessions`.
- The voice-slot rule comes from A20 (issue #98), a dep of this node; it is written out above as well, so the session
  screen and the lesson runner keep one rule.
- A learner offline mid-session counts the component's verdicts locally; the server's grades, which progress uses,
  lack those answers until the end's re-post.
