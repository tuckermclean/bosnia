# A18 — lesson-voice-setting

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A04, A05, A06, A07, B18 | none | M |

**Owns:** `app/__tests__/lesson-voice.test.tsx`, `app/__tests__/voice-names.test.tsx`
**Resolves:** #84

## Purpose

`ListenChoose` (A06) and `RecordExercise` (A05, through A06's `Speak`) play an exercise's one `audioUrl`. With C09
and B22, an exercise's payload also carries `audio: [{voice, url}, …]`, one entry per voice: today the Azure voices
`bs-BA-VesnaNeural` (female) and `bs-BA-GoranNeural` (male). Hearing both speakers is better listening practice
than hearing one.

This node lets the learner choose the lesson voice and has the lesson play it:

- **The setting.** Profile (A07) gets a "Lesson voice" section with three options: "Alternate" (the default),
  "Female voice" and "Male voice", each a pressable with the radio role and its selected state, and a line that
  says Alternate plays the female and the male voice in turn. The choice is kept on the device (in `localStorage`
  on web, in `expo-secure-store` on native, as the tokens are) and loaded when the app starts; a missing or unknown
  saved value reads as Alternate. It lives in a store under `app/src/state/` (A04); signing out does not reset it.
- **The voices.** `app/src/utils/voices.ts` (A05's folder) maps each known voice id to `female` or `male`. It is the
  only app file that names an Azure voice; an unknown voice id has neither gender.
- **The choice of audio.** For an exercise, the candidates are the `audio` entries whose `url` is playable
  (`isPlayableAudioUrl`), in the payload's order; a payload without `audio` has its `audioUrl` as the one candidate
  when it is playable. The wanted gender is the setting's, or for Alternate the female voice for the exercise's
  even slot and the male voice for its odd slot. The exercise plays the first candidate of the wanted gender, else
  the first candidate, else nothing ("Audio not available yet", as today). No fallback logs an error.
- **The slot.** An exercise's slot is its position among the lesson's exercises that have reference audio (an
  `audio` list or an `audioUrl`), counted from 0 in lesson order. `LessonRunnerScreen` gives it to the exercise
  through `ExerciseRenderer`; an exercise rendered on its own has slot 0. So with Alternate and both voices
  playable, a lesson's audio exercises take the female and the male voice in turn.
- **No Azure voice names on screen.** No text the app renders, and no accessibility label or hint, contains
  "Vesna" or "Goran". The app describes the voices only as the female and the male voice; the payload's `voice`
  field is an internal id the app maps to its own label and never shows.
- `ExercisePayload` (`app/src/types/api.ts`, A03) gains `audio?: { voice: string; url: string }[]`.

The voice tutor's voice stays the deployment's `AZURE_TTS_VOICE` (V03); this setting chooses the lesson audio only.

## Tests

No test uses a key or the network (principle 4). Both files mock `expo-audio`'s `useAudioPlayer` and
`useAudioPlayerStatus` and record the source each `useAudioPlayer` call gets, as B18's
`app/__tests__/reference-audio.test.tsx` does, and use fixture payloads with a female and a male entry
(`https://example.test/audio/<name>.mp3`).

`app/__tests__/lesson-voice.test.tsx` (jest-expo):

- **Lesson, Alternate.** `LessonRunnerScreen`, with A03's lesson and progress hooks mocked, runs a lesson of two
  `listen_choose` exercises and a `speak` exercise, each with both voices, with the setting at Alternate. The first
  audio exercise's player gets the female URL, the second's the male URL, the third's the female URL again.
- **Fixed voices.** With "Female voice", every audio exercise's player gets the female URL; with "Male voice", the
  male URL, in `ListenChoose` and in `Speak`'s `RecordExercise`.
- **Fallback.** With "Male voice" and the male entry a `PLACEHOLDER://` URL, the player gets the female URL and the
  play button is enabled; with both entries placeholders, the player gets `null` and "Audio not available yet" is
  shown; no case logs a `console.error`.
- **Old payloads.** A payload with only `audioUrl` (no `audio`) plays that URL under each setting.
- **Unknown voice.** An `audio` list whose only playable entry has an unknown voice id plays it under each setting.
- **Profile.** The Profile screen shows the three options with Alternate selected; pressing "Male voice" selects it
  and the store holds the male setting; a fresh store loaded from the saved value holds it again; a saved value
  that is not one of the three loads as Alternate.

`app/__tests__/voice-names.test.tsx` (jest-expo):

- **Rendered text.** It renders the Profile screen, `ListenChoose`, `Speak` and `LessonRunnerScreen` with payloads
  whose `audio` entries carry `bs-BA-VesnaNeural` and `bs-BA-GoranNeural` (playable and placeholder), under each of
  the three settings, and collects every rendered text and every `accessibilityLabel` and `accessibilityHint`. None
  contains "vesna" or "goran", in any case.
- **Sources.** No `.ts` or `.tsx` file under `app/src/` or `app/app/`, outside `__tests__/` folders, contains
  "vesna" or "goran" in any case, except `app/src/utils/voices.ts`.

`lesson-voice.test.tsx` fails on `main`: there is no setting and the lesson plays only `audioUrl`.
`voice-names.test.tsx` fails on `main` because it imports the setting's store; its checks pin that the names stay
internal once the voices exist.

## Changes

- `app/src/types/api.ts` (A03): the `audio` field above.
- `app/src/utils/voices.ts` (A05): new; the voice id to gender map and the choice of audio for an exercise, its
  setting and its slot.
- `app/src/state/` (A04): new, the lesson-voice store (`alternate`, `female`, `male`), saved on the device and
  loaded on start; `app/app/_layout.tsx` (A04) loads it at boot beside the auth hydration if the store does not load
  itself.
- `app/app/(tabs)/profile.tsx` (A07): the "Lesson voice" section above, between the stats and "Log out".
- `app/src/features/lesson/` (A06): `LessonRunnerScreen` computes each exercise's slot and passes it through
  `ExerciseRenderer` (`types.ts` gains the optional prop); `ListenChoose` and `Speak` play the chosen URL.
- `app/src/features/pronunciation/RecordExercise.tsx` (A05): unchanged unless `Speak` cannot hand it the chosen URL
  through its `audioUrl` prop.
- `app/__tests__/lesson-voice.test.tsx`, `app/__tests__/voice-names.test.tsx`: new, the cases above.
- B18's `app/__tests__/reference-audio.test.tsx`, the existing app tests, `backend/`, `content/`, `voice-agent/`,
  `app/package.json` (no new dependency) and the out-of-scope folders do not change.

## Gate

- **A18-AC-1** — Profile shows a "Lesson voice" setting with "Alternate" (selected by default), "Female voice" and "Male voice"; pressing one selects it, the choice is saved on the device and read back by a fresh store, and a missing or unknown saved value reads as Alternate. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the Profile case).
- **A18-AC-2** — With Alternate and both voices playable, a lesson's audio exercises play the female and the male voice in turn, in lesson order, starting with the female voice. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the lesson, Alternate case).
- **A18-AC-3** — With "Female voice" or "Male voice", `ListenChoose` and `Speak` play only that voice's URL. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the fixed voices case).
- **A18-AC-4** — When the wanted voice is a placeholder or missing, the exercise plays the first playable entry, or none with "Audio not available yet"; a payload with only `audioUrl`, or with an unknown voice id, plays its playable URL under each setting; no case logs a `console.error`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the fallback, old payloads and unknown voice cases).
- **A18-AC-5** — No rendered text, accessibility label or accessibility hint of Profile, `ListenChoose`, `Speak` or `LessonRunnerScreen`, under any setting, contains "Vesna" or "Goran" in any case. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/voice-names.test.tsx)` (the rendered text case).
- **A18-AC-6** — No source file under `app/src/` or `app/app/` outside `__tests__/` names an Azure voice except `app/src/utils/voices.ts`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/voice-names.test.tsx)` (the sources case).
- **A18-AC-7** — B18's `app/__tests__/reference-audio.test.tsx` and A06's `ListenChoose` test pass unchanged; `app/package.json`, `backend/`, `content/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/reference-audio.test.tsx src/features/lesson/exercises/__tests__/ListenChoose.test.tsx)`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- No test plays real audio: expo-audio is mocked. A lesson heard in a browser on the owner's host, in both voices,
  is a post-merge check the owner records (OD7).
- The voice map is a list in the app: a third voice in the manifest has no gender until the map names it, so it is
  played only as a fallback.
- The setting is kept per device, not per account: a learner on two devices sets it twice.
- Until the owner synthesizes and commits a two-voice manifest and reseeds (C09, B22, D09), every payload has one
  voice, and every setting plays the female voice.
- Alternate counts slots over the exercises that have reference audio; an exercise whose voices are all
  placeholders still takes a slot, so the next one may repeat a voice.
- The source check matches the two names as substrings in any case, so an unrelated word containing them under
  `app/src/` or `app/app/` would fail it; none does today.
