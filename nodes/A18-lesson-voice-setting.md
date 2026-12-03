# A18 — lesson-voice-setting

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A04, A05, A06, A07, B18 | A19, A20, A22 | M |

**Owns:** `app/__tests__/lesson-voice.test.tsx`
**Resolves:** #84

## Purpose

`ListenChoose` (A06) and `RecordExercise` (A05, through A06's `Speak`) play an exercise's one `audioUrl`. With C09
and B22, an exercise's payload also carries `audio: [{voice, url}, …]`, one entry per voice: today the Azure voices
`bs-BA-VesnaNeural` (female) and `bs-BA-GoranNeural` (male). Hearing both speakers is better listening practice
than hearing one.

This node lets the learner choose the lesson voice and has the lesson play it:

- **The setting.** Profile (A07) gets a "Settings" section, headed "Settings", between the stats and "Log out". It
  holds "Lesson voice" with three options: "Alternate" (the default), "Female voice" and "Male voice", each a
  pressable with the radio role and its selected state, and a line that says Alternate plays the female and the
  male voice in turn. The choice lives in a store under `app/src/state/` (A04) and is saved on the device under
  the setting name `lessonVoice` (below); a missing or unknown saved value reads as Alternate.
- **Loaded on first use.** The store reads the saved value itself the first time a screen uses the setting
  (Profile, `ListenChoose` or `Speak`), so no boot code loads it. An exercise rendered before the read finishes
  plays the saved voice once it is read.
- **Kept across a sign-out.** Signing out (`logout`, A04) clears the tokens only: the setting, in the store and on
  the device, is unchanged, and the next learner on the device gets it.
- **One per-device settings pattern.** `app/src/state/deviceSettings.ts`, with `deviceSettings.web.ts`, is the
  app's one way to keep a setting on the device: `getDeviceSetting(name)` and `setDeviceSetting(name, value)` read
  and write a string under the key `ljiljan.setting.<name>`, in the store the tokens use (`expo-secure-store` on
  native, `localStorage` on web, as `tokenStorage`, A03, does). `clearTokens` and `logout` never touch a
  `ljiljan.setting.` key.
- **Beside English hints (A16).** Issue #82's A16 (spec PR #85) adds an "English hints" switch to Profile, its
  choice kept on the device from `app/src/features/tutor/hintsSetting.ts`. The two settings coexist through
  separate keys and one Profile section: neither reads, writes or clears the other's key, and both show in the
  Settings section, Lesson voice first. Whichever of A16 and A18 is built second follows this: if A16 is on `main`
  when A18 is built, A18 moves A16's switch and caption into the Settings section and leaves `hintsSetting.ts`
  unchanged; if A18 is there first, A16 puts its switch in the section and keeps its choice through
  `deviceSettings` under its own name. A18's Profile case mocks the device store as one in-memory map of every key
  and finds the options by label and role, not by position, so it passes with or without the English hints switch.
- **The app's own labels.** The setting's labels are the app's own: Alternate, Female voice, Male voice. The app
  never shows a model or voice name to the user; the payload's `voice` field is an internal id the app maps to
  female or male.
- **The voices.** `app/src/utils/voices.ts` (A05's folder) maps each known voice id to `female` or `male`; an
  unknown voice id has neither gender.
- **The choice of audio.** For an exercise, the candidates are the `audio` entries whose `url` is playable
  (`isPlayableAudioUrl`), in the payload's order; a payload without `audio` has its `audioUrl` as the one candidate
  when it is playable. The wanted gender is the setting's, or for Alternate the female voice for the exercise's
  even slot and the male voice for its odd slot. The exercise plays the first candidate of the wanted gender, else
  the first candidate, else nothing ("Audio not available yet", as today). No fallback logs an error.
- **The slot.** An exercise's slot is its position among the lesson's exercises that have reference audio (an
  `audio` list or an `audioUrl`), counted from 0 in lesson order. `LessonRunnerScreen` gives it to the exercise
  through `ExerciseRenderer`; an exercise rendered on its own has slot 0. So with Alternate and both voices
  playable, a lesson's audio exercises take the female and the male voice in turn.
- `ExercisePayload` (`app/src/types/api.ts`, A03) gains `audio?: { voice: string; url: string }[]`.

The voice tutor's voice stays the deployment's `AZURE_TTS_VOICE` (V03); this setting chooses the lesson audio only.

## Tests

No test uses a key or the network (principle 4). The test mocks `expo-audio`'s `useAudioPlayer` and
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
- **Profile.** With `expo-secure-store` mocked as one in-memory map of every key, the Profile screen shows a
  "Settings" heading and the three options with Alternate selected; pressing "Male voice" selects it, the store
  holds the male setting, and the map's only new or changed key is `ljiljan.setting.lessonVoice`; a fresh store
  loaded from the saved value holds it again; a saved value that is not one of the three loads as Alternate.
- **Loaded on first use.** With a fresh store, `male` saved under `ljiljan.setting.lessonVoice` and Profile never
  rendered, `ListenChoose` with both voices ends with its player on the male URL.
- **Sign-out.** With the setting at male and tokens saved, `useAuthStore`'s `logout` leaves the store at male
  and `ljiljan.setting.lessonVoice` in the map, while the token keys are gone.

`lesson-voice.test.tsx` fails on `main`: there is no setting and the lesson plays only `audioUrl`.

## Changes

- `app/src/types/api.ts` (A03): the `audio` field above.
- `app/src/utils/voices.ts` (A05): new; the voice id to gender map and the choice of audio for an exercise, its
  setting and its slot.
- `app/src/state/` (A04): new, `deviceSettings.ts` and `deviceSettings.web.ts` (the per-device settings above) and
  the lesson-voice store (`alternate`, `female`, `male`), which saves through them and loads itself on first use.
  `authStore.ts`, `app/app/_layout.tsx` and `app/src/api/tokenStorage*.ts` do not change.
- `app/app/(tabs)/profile.tsx` (A07): the "Settings" section above, between the stats and "Log out", with "Lesson
  voice" in it, and A16's "English hints" switch and caption moved into it if A16 is on `main`.
- `app/src/features/lesson/` (A06): `LessonRunnerScreen` computes each exercise's slot and passes it through
  `ExerciseRenderer` (`types.ts` gains the optional prop); `ListenChoose` and `Speak` play the chosen URL.
- `app/src/features/pronunciation/RecordExercise.tsx` (A05): unchanged unless `Speak` cannot hand it the chosen URL
  through its `audioUrl` prop.
- `app/__tests__/lesson-voice.test.tsx`: new, the cases above.
- B18's `app/__tests__/reference-audio.test.tsx`, A16's `app/__tests__/tutor-hints.test.tsx` and
  `app/src/features/tutor/hintsSetting.ts` if they exist, the existing app tests, `backend/`, `content/`, `voice-agent/`,
  `app/package.json` (no new dependency) and the out-of-scope folders do not change.

## Gate

- **A18-AC-1** — Profile shows a "Settings" section with a "Lesson voice" setting of "Alternate" (selected by default), "Female voice" and "Male voice"; pressing one selects it and saves it on the device under `ljiljan.setting.lessonVoice` and no other new key; a fresh store reads it back, and a missing or unknown saved value reads as Alternate. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the Profile case).
- **A18-AC-2** — With Alternate and both voices playable, a lesson's audio exercises play the female and the male voice in turn, in lesson order, starting with the female voice. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the lesson, Alternate case).
- **A18-AC-3** — With "Female voice" or "Male voice", `ListenChoose` and `Speak` play only that voice's URL. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the fixed voices case).
- **A18-AC-4** — When the wanted voice is a placeholder or missing, the exercise plays the first playable entry, or none with "Audio not available yet"; a payload with only `audioUrl`, or with an unknown voice id, plays its playable URL under each setting; no case logs a `console.error`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the fallback, old payloads and unknown voice cases).
- **A18-AC-5** — A saved setting is read on first use, without Profile being rendered, and the exercise plays the saved voice; signing out leaves the setting in the store and on the device and removes the tokens. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-voice.test.tsx)` (the loaded on first use and sign-out cases).
- **A18-AC-6** — B18's `app/__tests__/reference-audio.test.tsx`, A06's `ListenChoose` test and, when it exists, A16's `app/__tests__/tutor-hints.test.tsx` pass unchanged; `app/package.json`, `backend/`, `content/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/reference-audio.test.tsx src/features/lesson/exercises/__tests__/ListenChoose.test.tsx)`, with `__tests__/tutor-hints.test.tsx` added when it exists; the reviewer diffs those paths with `main`; CI's evidence in the PR.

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
- No test checks that a voice name stays off the screen: the app's own labels are a rule of this spec, which the
  reviewer reads against the diff.
- A16's spec (PR #85) says only that its choice is kept "in the store the tokens use"; the rule above for the two
  settings binds A18, and A16 follows it if it is built second. Until both are built, Profile's Settings section
  holds whichever setting is there.
- An exercise rendered before the saved setting is read may create its player with the default voice's URL and
  switch once the read finishes; a read from the device store is quick, so a learner should not hear it.
