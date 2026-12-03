# A19 — lesson-autoplay

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A04, A05, A06, A07, A18 | A20 | M |

**Owns:** `app/__tests__/lesson-autoplay.test.tsx`
**Resolves:** #98

## Purpose

A lesson is mostly silent. Of its exercise types, only `listen_choose` (A06's `ListenChoose`) and `speak` (A06's
`Speak`, through A05's `RecordExercise`) have reference audio, and they play it only when the learner presses the
play button. For a beginner, hearing every Bosnian phrase is the point.

This node has those two exercises play their phrase by themselves, behind one setting:

- **The setting.** Profile's "Settings" section (A18) gets a switch, "Play audio automatically", after "Lesson
  voice": a pressable with the switch role and its checked state, and a caption that says it plays each phrase
  when an exercise opens and the answer after Check, and that tapping a word always plays it. It is on by
  default. The choice lives in a store under `app/src/state/` (A04) and is saved through A18's `deviceSettings`
  under the setting name `autoplayAudio`, as `on` or `off`; a missing or unknown saved value reads as on. Like
  A18's lesson voice, the store reads the saved value itself the first time a screen uses it (Profile,
  `ListenChoose` or `Speak`), and signing out (`logout`, A04) leaves it unchanged.
- **Autoplay on open.** With the setting on, a `listen_choose` or `speak` exercise whose chosen reference URL (A18's
  choice of audio) is playable calls its player's `play` once when it opens, without a press: once the stored
  setting and lesson voice have been read and the player reports it is loaded (`useAudioPlayerStatus`'s
  `isLoaded`). It plays once per opening: a re-render or a later status change does not play it again. The play
  button replays it from the start, as today. `RecordExercise` gains an optional `autoPlay` prop (off by default),
  which `Speak` passes; the pronunciation recording is unchanged.
- **The answer after Check.** With the setting on, pressing Check in a `listen_choose` exercise plays its phrase
  again from the start, once, whether the choice was right or wrong; the play button still replays it. The play
  is called from the Check press itself.
- **The setting off.** Nothing plays by itself: no play on open and none on Check. The play button works as today.
- **Web.** A browser may refuse to play audio before the learner has interacted with the page. On web, the
  autoplay on open is attempted only when `navigator.userActivation.hasBeenActive` is true, or when the browser has
  no `navigator.userActivation`; otherwise the exercise shows its play button as today and plays nothing. Every
  play this node starts by itself is guarded: an error thrown by `play`, or a promise it returns that rejects, is
  caught and logs nothing (no `console.error`, no unhandled rejection); the play button stays enabled and plays on
  a press. The learner's press of Continue, which opens the next exercise, is normally the interaction that lets
  the browser play it.
- **Placeholders.** An exercise without a playable URL plays nothing and shows "Audio not available yet", as today.

Tap to hear in the other three exercise types, and their answer after Check, are A20's; it uses this setting.

## Tests

No test uses a key or the network (principle 4). The test mocks `expo-audio`: `useAudioPlayer` records each source
it gets and returns a player whose `play`, `seekTo` and `replace` are spies; `useAudioPlayerStatus` returns a
status whose `isLoaded` each case sets. It mocks `expo-secure-store` as one in-memory map of every key, as A18's
test does, and uses fixture payloads with a female and a male entry (`https://example.test/audio/<name>.mp3`).

`app/__tests__/lesson-autoplay.test.tsx` (jest-expo):

- **Profile.** The Settings section shows "Play audio automatically" as a switch, checked, after "Lesson voice";
  pressing it unchecks it, and the map's only new or changed key is `ljiljan.setting.autoplayAudio`, holding `off`;
  a fresh store loaded from the map reads off; a saved value other than `on` or `off` reads as on.
- **Autoplay on open.** With the setting on and the player loaded, `ListenChoose` and `Speak` each call `play` once
  without a press, and the player's source at that call is the chosen URL; a re-render and a further status update
  call no more `play`; pressing the play button seeks to 0 and calls `play` again.
- **Not before loaded.** With `isLoaded` false, no `play` is called; when the status turns loaded, one is.
- **Settings read first.** With fresh stores and `off` saved, no `play` is called at any point, through the read
  and the load. With fresh stores, `male` saved as the lesson voice and the autoplay setting missing, the one
  `play` happens with the male URL as the player's source and no `play` happens on the female URL.
- **The setting off.** With `off`, neither exercise plays on open, Check in `ListenChoose` plays nothing, and the
  play buttons are enabled and play on a press.
- **The answer after Check.** With the setting on, pressing Check in `ListenChoose` after the right choice, and
  after a wrong one, seeks to 0 and calls `play` once more.
- **Placeholders.** With only `PLACEHOLDER://` URLs, no `play` is called, "Audio not available yet" is shown and no
  `console.error` is logged.
- **A lesson.** `LessonRunnerScreen`, with A03's lesson and progress hooks mocked, runs a `listen_choose` then a
  `speak` exercise: the first plays once on open; after Check and Continue, the second's reference plays once on
  open.
- **Web.** With `Platform.OS` `web`: when `navigator.userActivation.hasBeenActive` is false, no `play` is called on
  open and the play button is enabled and plays on a press; when it is true, `play` is called once on open; when
  `play` throws, and when it returns a rejected promise, no `console.error` is logged, no unhandled rejection
  occurs, and the play button is enabled and calls `play` again on a press.
- **Sign-out.** With the setting off and tokens saved, `useAuthStore`'s `logout` leaves the store off and
  `ljiljan.setting.autoplayAudio` in the map, while the token keys are gone.

`lesson-autoplay.test.tsx` fails on `main`: there is no setting and nothing plays without a press.

## Changes

- `app/src/state/` (A04): the autoplay store (`on`, `off`), saved through `deviceSettings` (A18) and loaded on
  first use. `authStore.ts`, `app/app/_layout.tsx` and `app/src/api/tokenStorage*.ts` do not change.
- `app/app/(tabs)/profile.tsx` (A07): the "Play audio automatically" switch and caption in the Settings section,
  after Lesson voice.
- `app/src/features/lesson/` (A06): `ListenChoose` plays on open and on Check as above; `Speak` passes
  `autoPlay` to `RecordExercise`. A small helper there (or in `app/src/utils/`, A05) starts a play by itself: it
  checks web's user activation and catches a thrown error or a rejected promise; A20 uses it too.
- `app/src/features/pronunciation/RecordExercise.tsx` (A05): the optional `autoPlay` prop.
- `app/__tests__/lesson-autoplay.test.tsx`: new, the cases above.
- B18's `app/__tests__/reference-audio.test.tsx`, A18's `app/__tests__/lesson-voice.test.tsx`, the existing tests
  under `app/src/features/`, `app/package.json` (no new dependency), `backend/`, `content/`, `voice-agent/` and the
  out-of-scope folders do not change.

## Gate

- **A19-AC-1** — Profile's Settings section shows a "Play audio automatically" switch, on by default, after "Lesson voice"; pressing it saves `off` under `ljiljan.setting.autoplayAudio` and no other new key; a fresh store reads it back, a missing or unknown value reads as on, and signing out leaves it in the store and on the device. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-autoplay.test.tsx)` (the Profile and sign-out cases).
- **A19-AC-2** — With the setting on, `ListenChoose` and `Speak` play their chosen playable URL once when they open, once the player is loaded, without a press; a re-render or status update plays nothing more, and the play button replays it from the start. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-autoplay.test.tsx)` (the autoplay on open, not before loaded and a lesson cases).
- **A19-AC-3** — The autoplay waits for the stored settings: with `off` saved, nothing plays at any point, and with a saved lesson voice the one play is on that voice's URL. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-autoplay.test.tsx)` (the settings read first case).
- **A19-AC-4** — With the setting on, pressing Check in `ListenChoose` plays its phrase again once from the start, after a right and after a wrong choice. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-autoplay.test.tsx)` (the answer after Check case).
- **A19-AC-5** — With the setting off, nothing plays on open or on Check, and the play buttons play on a press; with only placeholder URLs nothing plays and no `console.error` is logged. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-autoplay.test.tsx)` (the setting off and placeholders cases).
- **A19-AC-6** — On web, no autoplay is attempted before the page has had a user activation, and a `play` that throws or rejects logs no `console.error` and leaves no unhandled rejection; in each case the play button stays enabled and plays on a press. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-autoplay.test.tsx)` (the web case).
- **A19-AC-7** — B18's `app/__tests__/reference-audio.test.tsx`, A18's `app/__tests__/lesson-voice.test.tsx` and the existing tests under `app/src/features/` pass unchanged; `app/package.json`, `backend/`, `content/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/reference-audio.test.tsx __tests__/lesson-voice.test.tsx src/features/lesson/exercises/__tests__/ListenChoose.test.tsx)`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- No test plays real audio: expo-audio is mocked. A lesson heard in a browser and on a device, with the setting on
  and off, is a post-merge check the owner records (OD7).
- expo-audio's web player calls the audio element's `play()` without returning or handling its promise. A browser
  that refuses a play after the page has had an interaction (Safari can, outside the press itself) prints an
  uncaught rejection from expo-audio in its console, which the app cannot catch; the app itself logs nothing and the
  play button still works. The play after Check is called from the press, which every browser allows.
- `navigator.userActivation` is missing from older browsers; there the autoplay is attempted and may be refused as
  above.
- On a host whose manifest is all placeholders (the committed one until the owner runs the synthesis), nothing
  plays, as today.
- The setting is kept per device, not per account, as A18's is.
- Autoplay waits for the player to report it is loaded, so on a slow connection the phrase starts late.
