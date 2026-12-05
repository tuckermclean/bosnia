# A26 — lesson-tap-to-hear-a11y

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A06, A20, A25 | none | S |

**Owns:** `app/__tests__/lesson-tap-to-hear-a11y.test.tsx`
**Resolves:** #150

## Purpose

A25 makes a press on a Bosnian choice, tile or card play it, and a press on a Bosnian multiple-choice prompt's text
play the prompt. Two things a screen reader announces do not follow, and two of the tests that pin the behaviour
pass whatever the code does:

- **The prompt.** In `MultipleChoice` (A06), the prompt's text sits in a `Pressable` with no role and no label, beside
  the prompt's speaker (`Play <prompt>`, A20's `WordSpeaker`). A screen reader announces the text as plain text that
  happens to act. A prompt with a playable entry becomes one button: the pressable that holds the prompt's text has
  the button role and the label `Play <prompt>`, and it is the exercise's only `Play <prompt>` button (A25-AC-1
  allows exactly one), so the speaker and the text are one target. A prompt without a playable entry (an English
  prompt, en->bs) plays nothing on a press, so its text sits in no button and no `Play <prompt>` button exists,
  as today.
- **The state after Check.** The choices (`MultipleChoice`), tiles (`WordBank`) and cards (`MatchPairs`) report
  `accessibilityState.disabled` after Check, or once matched, though A25 makes such a press still play. An item
  whose press plays (a choice or tile whose text has a playable entry; a Bosnian card whose text has one) reports
  no `disabled` state after Check or once matched. An item whose press does nothing then (no playable entry, an
  English card) keeps reporting `disabled`, as today. Before Check, and on unmatched cards, nothing changes. The
  choices' `selected` state, the looks of checked and matched items, and what every press does stay as A25 has
  them.
- **An English card plays nothing (A25-AC-3).** A25's test checks it only with English texts that have no
  `wordAudio` item, so dropping `MatchPairs`' `item.side === 'bs'` guard passes it. A case whose fixture has a
  playable `wordAudio` item for an English card's text closes that gap.
- **Nothing on open (A20-AC-2).** A20's case asserts that nothing plays when an exercise opens, but not that the
  exercise has a player source at all, so for `WordBank` and `MatchPairs` it would pass with no word audio wired.
  An added line asserts a non-null player source before the no-play assertions.

## Tests

No test uses a key or the network (principle 4). The new test mocks `expo-audio` and `expo-secure-store` as A25's
does (one player per mount whose `play`, `seekTo` and `replace` are spies; one in-memory map of every key), with
fixture payloads whose `wordAudio` entries have a female and a male URL (`https://example.test/audio/<name>.mp3`).

`app/__tests__/lesson-tap-to-hear-a11y.test.tsx` (jest-expo):

- **The prompt is a button.** A bs->en exercise whose prompt has an item: exactly one button named
  `Play <prompt>`, and the prompt's text is inside it (`within(button).getByText(prompt)`); pressing it plays the
  prompt's URL and selects no choice. An en->bs exercise whose English prompt has no item: no `Play <prompt>`
  button, and no element with the button role contains the prompt's text.
- **Disabled only when silent.** `MultipleChoice` with a choice that has an item and one that has none: before
  Check neither reports `disabled`; after Check the first reports no `disabled` state and the second reports
  `disabled: true`. `WordBank` with a tile that has an item and one that has none, one of each in the bank and in
  the answer line: after Check the tiles with an item report no `disabled` state and the others `disabled: true`.
  `MatchPairs` with a Bosnian card that has an item and one that has none: once each pair is matched, the first
  Bosnian card reports no `disabled` state, the second and both English cards `disabled: true`; an unmatched card
  reports no `disabled` state.

Every case checks that nothing logged a `console.error`. The file fails on `main`: the prompt's pressable has no
role or label, and every choice and tile reports `disabled` after Check, every matched card once matched.

Added cases and lines in merged nodes' tests (added lines only; no existing line changes):

- `app/__tests__/lesson-tap-to-hear.test.tsx` (A25): a match-pairs case whose fixture's `wordAudio` has a playable
  item for an English card's text as well as for the Bosnian cards: pressing that English card alone, and then
  as the second card of a match, plays nothing (`mockPlaySources` unchanged by those presses), while its Bosnian
  partner plays; no `console.error`.
- `app/__tests__/lesson-word-audio.test.tsx` (A20): in the `Nothing on open` case, one added line,
  `expect(nonNullSources().length).toBeGreaterThan(0);`, after the exercise opens and before the no-play
  assertions. The case runs over the three exercises, so `MultipleChoice` gets the check too; its fixture has a
  playable prompt.

## Changes

- `app/src/features/lesson/exercises/MultipleChoice.tsx` (A06): the prompt with a playable entry is one pressable
  with the button role and the label `Play <prompt>` holding the prompt's text (the speaker merged into it, or
  equivalent), so the exercise has one `Play <prompt>` button; a prompt without one has no button role. Choices
  report `disabled` after Check only when their text has no playable entry.
- `app/src/features/lesson/exercises/WordBank.tsx` and `MatchPairs.tsx` (A06): tiles after Check, and matched cards,
  report `disabled` only when a press plays nothing (no playable entry; an English card).
- `app/src/features/lesson/WordSpeaker.tsx` and `useWordAudio.ts` (A20's, in A06's folder): only if the merge
  needs them (e.g. a way to render the speaker's icon inside the prompt's pressable); `useWordAudio`'s choice of
  URL, its one player and its answer after Check do not change.
- `app/__tests__/lesson-tap-to-hear-a11y.test.tsx`: new, the cases above.
- `app/__tests__/lesson-tap-to-hear.test.tsx` (A25) and `app/__tests__/lesson-word-audio.test.tsx` (A20): the added
  case and line above, and nothing else.
- A06's tests under `app/src/features/lesson/`, `app/__tests__/reference-audio.test.tsx`,
  `app/__tests__/lesson-voice.test.tsx`, `app/__tests__/lesson-autoplay.test.tsx`,
  `app/__tests__/lesson-answers.test.tsx`, `app/src/types/api.ts`, `app/src/utils/`, `app/package.json` (no new
  dependency), `backend/`, `content/`, `voice-agent/` and the out-of-scope folders do not change.

## Gate

- **A26-AC-1** — In `MultipleChoice`, a prompt with a playable entry is inside exactly one button named `Play <prompt>`, and pressing it plays the prompt's URL and selects no choice; a prompt without one is inside no element with the button role and has no `Play <prompt>` button. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear-a11y.test.tsx)` (the prompt is a button case).
- **A26-AC-2** — After Check in `MultipleChoice` and `WordBank`, and once matched in `MatchPairs`, an item whose press plays (a choice or tile with a playable entry, a Bosnian card with one) reports no `disabled` state, and an item whose press plays nothing (no playable entry, an English card) reports `disabled: true`; before Check no choice or tile, and no unmatched card, reports `disabled`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear-a11y.test.tsx)` (the disabled only when silent case).
- **A26-AC-3** — `app/__tests__/lesson-tap-to-hear.test.tsx` has a match-pairs case in which an English card's text has a playable `wordAudio` item and pressing that card, alone and in a match, plays nothing; the case passes, and fails with `MatchPairs`' `item.side === 'bs'` guard on the play removed. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx)`; the mutation (the guard removed, the play made unconditional) run in a scratch copy as `AGENTS.md`'s mutation checks say, its failing output recorded in the PR.
- **A26-AC-4** — A20's `Nothing on open` case asserts a non-null player source (`nonNullSources().length > 0`) before asserting that nothing plays, for each of its exercises; it passes, and fails when no exercise gets a player source. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-word-audio.test.tsx)`; the mutation (`useWordAudio` always passing a null source to `useAudioPlayer`) run in a scratch copy as `AGENTS.md`'s mutation checks say, its failing output for `WordBank` and `MatchPairs` recorded in the PR.
- **A26-AC-5** — `app/__tests__/lesson-tap-to-hear.test.tsx` and `app/__tests__/lesson-word-audio.test.tsx` pass with only added lines (the reviewer's `Frozen test lines changed: none`); A06's tests under `app/src/features/lesson/`, `app/__tests__/reference-audio.test.tsx`, `app/__tests__/lesson-voice.test.tsx`, `app/__tests__/lesson-autoplay.test.tsx` and `app/__tests__/lesson-answers.test.tsx` pass unchanged; `app/package.json`, `backend/`, `content/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and `(cd app && npx tsc --noEmit)` pass. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/lesson-tap-to-hear.test.tsx __tests__/lesson-word-audio.test.tsx __tests__/reference-audio.test.tsx __tests__/lesson-voice.test.tsx __tests__/lesson-autoplay.test.tsx __tests__/lesson-answers.test.tsx src/features/lesson/exercises/__tests__/MultipleChoice.test.tsx src/features/lesson/exercises/__tests__/WordBank.test.tsx src/features/lesson/exercises/__tests__/MatchPairs.test.tsx)`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- No test runs a screen reader: the tests read the role, label and state props that VoiceOver and TalkBack (and a
  browser's accessibility tree) announce. Listening to the prompt, a checked choice and a matched card with a screen
  reader is a post-merge check the owner records (OD7).
- Merging the prompt's speaker into its text makes the whole prompt the button. A25-AC-1 and its frozen test allow
  exactly one `Play <prompt>` button, so a second, labelled pressable around the text beside the speaker would
  fail them; the merge, or an equivalent that keeps one button holding the text, is the way through.
- Tiles and cards have no button role today, and this node gives them none: the issue asks only that they stop
  announcing as disabled. A role for them, and a hint such as "plays the word", would be a node of their own.
- A choice or card announced as enabled after Check may suggest that a press changes the answer; it only plays, as
  A25 has it. The `selected` state and the checked and matched looks still tell the learner where they stand.
- A22's open PR (#148) touches `MultipleChoice.tsx` and `WordBank.tsx` too; whichever lands second resolves the
  overlap in its own branch.
- The added test case and line pass on `main`: they strengthen A25-AC-3's and A20-AC-2's tests, so their worth is
  shown by the mutations of A26-AC-3 and A26-AC-4, not by a RED run. The node's red target is its own test file.
