# A20 — lesson-word-audio

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A05, A06, A18, A19 | A22, A25 | M |

**Owns:** `app/__tests__/lesson-word-audio.test.tsx`
**Resolves:** #98

## Purpose

The multiple-choice, word-bank and match-pairs exercises (A06's `MultipleChoice`, `WordBank` and `MatchPairs`) show
Bosnian words and phrases the learner never hears. With B23, their payloads carry
`wordAudio: [{text, audio: [{voice, url}, …]}, …]`: for each Bosnian string of the exercise that has a recording,
every voice's URL.

This node lets the learner tap a Bosnian string to hear it, and plays the correct answer after Check:

- **The voice.** A string's URL is chosen from its `wordAudio` item's `audio` list by A18's choice of audio: the
  playable entries (`isPlayableAudioUrl`), the wanted gender from the Lesson voice setting, else the first playable
  entry. A string has a speaker when its item has a playable entry, and none otherwise (no item, or only
  placeholders).
- **The slot.** For Alternate, an exercise's slot (A18) is its position among the lesson's exercises that have
  reference audio (an `audio` list or an `audioUrl`) or a `wordAudio` list, counted from 0 in lesson order. So the
  lesson's exercises with audio take the female and the male voice in turn, and every string of one exercise is
  in that exercise's voice. A lesson in which no exercise has `wordAudio` keeps A18's slots.
- **Speakers.** A speaker is a pressable with the button role and the label `Play <text>` (e.g. `Play zdravo`).
  Pressing it plays that string from the start and changes nothing else: it selects no choice, moves no tile,
  selects or matches no card and counts no wrong attempt. Speakers work before and after Check, whatever the
  autoplay setting.
  - `MultipleChoice`: one by the prompt, and one in each choice whose text has a playable entry.
  - `WordBank`: one on each tile, in the bank and in the built sentence; and after Check, one by the correct answer
    in the feedback.
  - `MatchPairs`: one on each Bosnian card; none on the English cards.
- **The answer after Check.** With A19's "Play audio automatically" on, pressing Check in `MultipleChoice` or
  `WordBank` plays the correct answer's string once, from the press itself, whether the learner was right or
  wrong, when that string has a playable entry; its speaker replays it. With the setting off, Check plays nothing.
  An answer without a recording plays nothing. `MatchPairs` has no Check: its cards' speakers are its audio.
- **Nothing on open.** These three exercises play nothing until a press.
- **Quiet failures.** A missing item, a placeholder or a refused play logs no `console.error`; a play goes through
  A19's guarded play helper.
- **One player.** An exercise plays its strings through one audio player, created only when it has a playable
  word-audio entry, so an exercise without `wordAudio` renders as today.
- `ExercisePayload` (`app/src/types/api.ts`, A03) gains
  `wordAudio?: { text: string; audio: { voice: string; url: string }[] }[]`. The app finds a string's item by its
  exact `text`.

## Tests

No test uses a key or the network (principle 4). The test mocks `expo-audio`: `useAudioPlayer` records each source
it gets and returns a player whose `play`, `seekTo` and `replace` are spies, recording each `replace` source; the
URL a `play` plays is the player's latest source at that call. It mocks `expo-secure-store` as one in-memory map
of every key, as A18's test does, and uses fixture payloads whose `wordAudio` entries have a female and a male URL
(`https://example.test/audio/<name>.mp3`).

`app/__tests__/lesson-word-audio.test.tsx` (jest-expo):

- **Multiple choice.** An exercise whose prompt and choices `zdravo` and `hvala` have items, and whose choice
  `molim` has none, shows speakers labelled `Play <prompt>`, `Play zdravo` and `Play hvala` and no `Play molim`;
  pressing `Play hvala` plays hvala's URL, and selects no choice (Check stays disabled).
- **Word bank.** Every tile with an item has a speaker in the bank and, once added, in the built sentence; pressing
  one plays its URL and moves no tile; after Check, the feedback has a speaker for the answer that plays the
  answer's URL.
- **Match pairs.** Each Bosnian card with an item has a speaker, and no English card has one; pressing speakers
  selects and matches nothing, and an exercise then completed without a wrong match reports `correct: true`.
- **No recording.** An item whose entries are all `PLACEHOLDER://` URLs, and a payload without `wordAudio`, show no
  speaker, create no player source and log no `console.error`.
- **The voice.** With "Female voice" every speaker plays the female URL, with "Male voice" the male URL, and an item
  with only a playable male entry plays it under each setting.
- **Slots.** `LessonRunnerScreen`, with A03's lesson and progress hooks mocked and the setting at Alternate, runs a
  multiple-choice exercise with `wordAudio`, a `listen_choose` and a `speak` exercise, each with both voices: the
  first's speakers play the female URL, the second's player gets the male URL, the third's the female URL.
- **The answer after Check.** With "Play audio automatically" on, pressing Check in `MultipleChoice` after the right
  choice, and after a wrong one, plays the answer's URL once; in `WordBank` it plays the answer sentence's URL once;
  with an answer without an item, Check plays nothing. With the setting off, Check plays nothing and the speakers
  still play.
- **Nothing on open.** Rendering each of the three exercises with `wordAudio` calls no `play`.

`lesson-word-audio.test.tsx` fails on `main`: the three exercises have no speakers and read no `wordAudio`.

## Changes

- `app/src/types/api.ts` (A03): the `wordAudio` field above.
- `app/src/utils/voices.ts` (A05, from A18): the choice of audio applies to a string's `audio` list as to an
  exercise's.
- `app/src/features/lesson/` (A06): `LessonRunnerScreen` counts the slot as above; `MultipleChoice`, `WordBank` and
  `MatchPairs` get the speakers and the answer after Check; a shared speaker component and word-audio hook there
  hold the one player and use A19's guarded play helper.
- `app/__tests__/lesson-word-audio.test.tsx`: new, the cases above.
- The existing tests under `app/src/features/lesson/` (A06's exercise tests among them), B18's
  `app/__tests__/reference-audio.test.tsx`, A18's `app/__tests__/lesson-voice.test.tsx`, A19's
  `app/__tests__/lesson-autoplay.test.tsx`, `app/package.json` (no new dependency), `backend/`, `content/`,
  `voice-agent/` and the out-of-scope folders do not change.

## Gate

- **A20-AC-1** — In `MultipleChoice`, `WordBank` and `MatchPairs`, every Bosnian string whose `wordAudio` item has a playable entry has a speaker labelled `Play <text>` (the prompt and choices; each tile in the bank and the built sentence; each Bosnian card), no English card has one, and pressing a speaker plays that string's URL and changes no selection, tile, match or wrong-attempt count. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-word-audio.test.tsx)` (the multiple choice, word bank and match pairs cases).
- **A20-AC-2** — A string without an item or with only placeholder entries has no speaker, a payload without `wordAudio` renders without speakers or a player source, nothing plays when an exercise opens, and no case logs a `console.error`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-word-audio.test.tsx)` (the no recording and nothing on open cases).
- **A20-AC-3** — A string plays the Lesson voice's entry, else its first playable entry; with Alternate, the lesson's exercises with reference audio or `wordAudio` take the female and the male voice in turn, in lesson order. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-word-audio.test.tsx)` (the voice and slots cases).
- **A20-AC-4** — With "Play audio automatically" on, Check in `MultipleChoice` and `WordBank` plays the correct answer's URL once, right or wrong, when it has a playable entry, and the word bank's feedback has a speaker for it; with the setting off, or no recording, Check plays nothing and the speakers still play. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-word-audio.test.tsx)` (the answer after Check and word bank cases).
- **A20-AC-5** — The existing tests under `app/src/features/lesson/`, B18's `app/__tests__/reference-audio.test.tsx`, A18's `app/__tests__/lesson-voice.test.tsx` and A19's `app/__tests__/lesson-autoplay.test.tsx` pass unchanged; `app/package.json`, `backend/`, `content/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/reference-audio.test.tsx __tests__/lesson-voice.test.tsx __tests__/lesson-autoplay.test.tsx src/features/lesson/exercises/__tests__/MultipleChoice.test.tsx src/features/lesson/exercises/__tests__/WordBank.test.tsx src/features/lesson/exercises/__tests__/MatchPairs.test.tsx)`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- No test plays real audio: expo-audio is mocked. Tapping words in a browser and on a device is a post-merge check
  the owner records (OD7).
- Which strings have a recording is B23's: against today's course, every match-pairs card and most choices of an
  en->bs multiple-choice exercise do, no multiple-choice prompt does, and only some word-bank tiles and answers do.
  A string without one shows no speaker; a bs->en multiple-choice exercise, whose answer is English, plays nothing
  on Check.
- On a host whose manifest is all placeholders (the committed one until the owner runs the synthesis), no speaker
  shows, as today.
- The slot counts every exercise with `wordAudio`, so with Alternate a listen-and-choose exercise may take another
  voice than it had under A18's count; the alternation itself holds.
- The speakers make the choices, tiles and cards a little wider; the layout on a narrow phone is part of the owner's
  check.
- A tap on a speaker while another string plays switches the player to the new string; nothing queues.
