# A25 — lesson-tap-to-hear

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A06, A20 | none | M |

**Owns:** `app/__tests__/lesson-tap-to-hear.test.tsx`
**Resolves:** #144

## Purpose

A20 gives each Bosnian string of A06's `MultipleChoice`, `WordBank` and `MatchPairs` that has a playable `wordAudio`
entry a speaker (`WordSpeaker`, labelled `Play <text>`) beside it, which plays the string and changes nothing else.
A learner expects to hear a word by tapping the word itself, and a speaker on every choice, tile and card clutters
the exercise and doubles every target.

This node makes the tap on a Bosnian item play it, and removes the speakers beside choices, tiles and cards:

- **Multiple choice.** Pressing a choice selects it, as today, and plays it when its text has a playable entry. A
  prompt with a playable entry (a Bosnian prompt, bs->en) keeps its one speaker, `Play <prompt>`, and pressing the
  prompt's text plays it too; neither selects a choice. A prompt without one has no speaker and its text plays
  nothing.
- **Word bank.** Pressing a tile moves it, as today (from the bank to the answer line, or back), and plays its word
  when the word has a playable entry. After Check, the correct answer plays as A20 has it (once, from the Check
  press, when "Play audio automatically" is on), and the feedback keeps A20's speaker for the answer.
- **Match pairs.** Pressing a Bosnian card selects it, as today (and matches it, or counts a wrong attempt, as
  today), and plays it when its text has a playable entry. An English card plays nothing.
- **Every press of a Bosnian item plays it.** A press that today does nothing (a choice or a tile after Check, a
  card already matched, a card during the wrong-match flash) still plays the item, and changes no selection, tile,
  match or wrong-attempt count. So, as with A20's speakers, a learner can hear any Bosnian choice, tile or card
  before and after Check.
- **No speaker beside an item.** No choice, tile or card renders a `Play <text>` button. The only `Play <text>`
  buttons of these exercises are the multiple-choice prompt's and the word bank's answer in the feedback.
- **Whatever the setting.** A press plays whatever "Play audio automatically" (A19) says; the setting governs only
  the play on open and the answer after Check. Nothing plays when an exercise opens, as A20 has it.
- **One sound at a time.** A press switches the exercise's one player (A20's `useWordAudio`) to the pressed string
  and plays it from the start, so it replaces whatever was playing; pressing the same item again plays it again
  from the start.
- **No recording.** An item with no `wordAudio` item, or with only placeholder entries, is selected or moved as today
  and plays nothing; an exercise without a playable entry creates no player source, as A20 has it; no press logs a
  `console.error`.
- **The voice.** A press plays the URL A20's `useWordAudio` chooses: the Lesson voice's entry (A18), else the first
  playable entry, in the exercise's slot (A20's rule, unchanged).

A20's spec and test are history; this node supersedes the speakers of A20-AC-1. A20's test
(`app/__tests__/lesson-word-audio.test.tsx`) finds and presses those speakers throughout, so its frozen lines that do
so change to the new behaviour (Changes); that needs the owner's `Frozen lines approved at <head>` in the node's
PR.

## Tests

No test uses a key or the network (principle 4). The test mocks `expo-audio` as A20's does: `useAudioPlayer`
records each source it gets and returns one player per mount whose `play`, `seekTo` and `replace` are spies,
recording each `replace` source; the URL a `play` plays is the player's latest source at that call. It mocks
`expo-secure-store` as one in-memory map of every key, as A18's and A20's tests do, and uses fixture payloads whose
`wordAudio` entries have a female and a male URL (`https://example.test/audio/<name>.mp3`).

`app/__tests__/lesson-tap-to-hear.test.tsx` (jest-expo):

- **Multiple choice, Bosnian choices.** An en->bs exercise with an English prompt, whose choices `zdravo` and
  `hvala` have items and whose choice `molim` has none: no `Play <text>` button is rendered; pressing `choice-hvala`
  selects it (Check enabled) and plays hvala's URL; pressing `choice-molim` selects it and plays nothing.
- **Multiple choice, Bosnian prompt.** A bs->en exercise whose prompt has an item and whose choices are English:
  exactly one `Play <prompt>` button; pressing the prompt's text, and then the button, each play the prompt's URL
  and select no choice; pressing an English choice selects it and plays nothing.
- **Word bank.** Pressing a bank tile with an item moves it to the answer line and plays its word; pressing it in
  the answer line moves it back and plays it again; a tile without an item moves and plays nothing; no tile has a
  `Play <text>` button; after Check, the feedback has the answer's speaker.
- **Match pairs.** Pressing a Bosnian card with an item selects it and plays it; pressing an English card selects it
  and plays nothing; no card has a `Play <text>` button; an exercise completed without a wrong match reports
  `correct: true`.
- **After Check and matched.** In `MultipleChoice` and `WordBank` after Check, and on a matched card in `MatchPairs`,
  pressing a Bosnian item plays its URL and changes no selection, tile or match; an exercise completed after such
  presses reports the same `correct` as without them.
- **Autoplay off.** With "Play audio automatically" off, presses on a choice, a tile and a card each play, and
  Check plays nothing.
- **One sound at a time.** Pressing one Bosnian item and then another plays the first URL and then the second, with
  a `seekTo(0)` before each play and one player for the exercise; pressing the same item twice plays its URL twice,
  each from the start.
- **No recording.** A payload whose items are all `PLACEHOLDER://` URLs, and one without `wordAudio`: pressing each
  item does its normal action, plays nothing and creates no player source.
- **The voice.** With "Male voice", a press on a choice, a tile and a card plays the male URL; with "Female voice",
  the female URL.

Every case checks that nothing logged a `console.error`. `lesson-tap-to-hear.test.tsx` fails on `main`: the
choices, tiles and cards have speakers and play nothing when pressed.

## Changes

- `app/src/features/lesson/` (A06; `useWordAudio.ts` and `WordSpeaker.tsx` are A20's work there):
  `MultipleChoice`, `WordBank` and `MatchPairs` play a Bosnian item on its press through `useWordAudio`'s `play`,
  and render no `WordSpeaker` for a choice, a tile or a card; `MultipleChoice`'s prompt text plays on a press and
  keeps its `WordSpeaker`; `WordBank`'s feedback keeps its answer's `WordSpeaker`. A press that today does nothing
  (after Check, on a matched card, during the wrong flash) only plays. `useWordAudio`'s choice of URL, its one
  player and its answer after Check do not change.
- `app/__tests__/lesson-tap-to-hear.test.tsx`: new, the cases above.
- `app/__tests__/lesson-word-audio.test.tsx` (A20): only the lines that find, count or press a speaker of a choice,
  a tile or a card (`speaker(...)`, `maybeSpeaker(...)` and the `Play <word>` role queries for those strings, and the
  `allSpeakers()` counts), and the expectations that such a press selects, moves or matches nothing, change: they
  find or press the item itself (`choice-<text>`, `bank-<key>`, `built-<key>`, `match-bs-<i>`) and expect A25's
  behaviour, and a case's name changes with them; and, in the answer-after-Check cases, the
  `expect(mockPlay).not.toHaveBeenCalled()` after the choice or tile presses becomes
  `mockPlay.mockClear(); mockPlaySources = [];` (the owner's answer of 2026-12-05 on issue #144). The prompt's and
  the feedback's speakers, the voice, the slots, the answer after Check, nothing on open and the no-recording cases
  keep every other line. These are frozen lines
  (A20's RED commit): the node's PR lists them and needs the owner's `Frozen lines approved at <head>`.
- `nodes/A20-lesson-word-audio.md`: A20-AC-1's *Verify* becomes `superseded by A25-AC-1, A25-AC-2, A25-AC-3,
  A25-AC-4`.
- A06's tests under `app/src/features/lesson/`, B18's `app/__tests__/reference-audio.test.tsx`, A18's
  `app/__tests__/lesson-voice.test.tsx`, A19's `app/__tests__/lesson-autoplay.test.tsx`, B26's
  `app/__tests__/lesson-answers.test.tsx`, `app/src/types/api.ts`, `app/src/utils/`, `app/package.json` (no new
  dependency), `backend/`, `content/`, `voice-agent/` and the out-of-scope folders do not change.

## Gate

- **A25-AC-1** — In `MultipleChoice`, pressing a choice selects it as today and, when its text has a playable entry, plays its URL; no choice has a `Play <text>` button; a prompt with a playable entry has exactly one `Play <prompt>` button, and pressing it or the prompt's text plays the prompt's URL and selects no choice. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the multiple choice, Bosnian choices and Bosnian prompt cases).
- **A25-AC-2** — In `WordBank`, pressing a tile moves it as today, from the bank or from the answer line, and plays its word when it has a playable entry; no tile has a `Play <text>` button; after Check the feedback keeps the answer's speaker. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the word bank case).
- **A25-AC-3** — In `MatchPairs`, pressing a Bosnian card selects it as today and plays it when it has a playable entry, an English card plays nothing, no card has a `Play <text>` button, and an exercise completed without a wrong match reports `correct: true`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the match pairs case).
- **A25-AC-4** — After Check in `MultipleChoice` and `WordBank`, and on a matched card in `MatchPairs`, pressing a Bosnian item plays it and changes no selection, tile, match or result. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the after Check and matched case).
- **A25-AC-5** — With "Play audio automatically" off, a press on a choice, a tile and a card still plays, and Check plays nothing. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the autoplay off case).
- **A25-AC-6** — A press while another string plays switches the exercise's one player to the new string's URL and plays it from the start (a `seekTo(0)` before the play), and a second press of the same item plays it again from the start. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the one sound at a time case).
- **A25-AC-7** — An item without a playable entry, or in a payload without `wordAudio`, does its normal action on a press and plays nothing, the exercise creates no player source, and no case logs a `console.error`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the no recording case; every case's `console.error` check).
- **A25-AC-8** — A press plays the Lesson voice's entry, male or female. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)` (the voice case).
- **A25-AC-9** — A20's `app/__tests__/lesson-word-audio.test.tsx` passes with only the lines named in Changes changed, under the owner's `Frozen lines approved at <head>` in the PR; A06's tests under `app/src/features/lesson/`, `app/__tests__/reference-audio.test.tsx`, `app/__tests__/lesson-voice.test.tsx`, `app/__tests__/lesson-autoplay.test.tsx` and `app/__tests__/lesson-answers.test.tsx` pass unchanged; `app/package.json`, `backend/`, `content/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-word-audio.test.tsx __tests__/reference-audio.test.tsx __tests__/lesson-voice.test.tsx __tests__/lesson-autoplay.test.tsx __tests__/lesson-answers.test.tsx src/features/lesson/exercises/__tests__/MultipleChoice.test.tsx src/features/lesson/exercises/__tests__/WordBank.test.tsx src/features/lesson/exercises/__tests__/MatchPairs.test.tsx)`; the reviewer diffs those paths with `main` (for `lesson-word-audio.test.tsx`, only the lines of Changes, and the approval is in the PR); CI's evidence in the PR.
- **A25-AC-10** — After the node's amendment to A20's spec (A20-AC-1 superseded by A25-AC-1 to A25-AC-4), both spec checkers print `PROBLEMS 0`. *Verify:* `python3 -I <plugin dir>/skills/node/check-regime.py` and `python3 -I <plugin dir>/skills/node/check-coverage.py` from the repository root.

## Risks

- No test plays real audio: expo-audio is mocked. Tapping words in a browser and on a device is a post-merge check
  the owner records (OD7). A tap is a user activation, so a browser allows its play.
- The node changes frozen lines of A20's test. Without the owner's `Frozen lines approved at <head>` on the node's PR,
  it cannot merge; a change beyond the lines Changes names needs a new approval.
- A press after Check, on a matched card or during the wrong flash plays and does nothing else. Today these items
  are `disabled`, which stops the press; the node makes them take the press and keep their state, so they look
  checked or matched as before. If the owner would rather such items stay silent, a multiple-choice answer can no
  longer be heard again after Check: the choices are its only Bosnian strings.
- The word bank's speaker for the answer in the feedback stays: the issue removes only the speakers beside choices,
  tiles and cards, and the finished sentence has no other control that plays it.
- Without the speakers, a learner who only wants to hear a choice, tile or card selects or moves it too. In a word
  bank, hearing a tile means moving it and tapping it again to move it back.
- Which strings have a recording is B23's and C10's: against a manifest of placeholders, nothing plays on a tap,
  as today.
- A22's session screen runs these components, so sessions get tap to hear with no change of its own.
