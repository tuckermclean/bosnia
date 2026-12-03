# B23 — seed-word-audio

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B06, B18, B03, B22 | none | S |

**Owns:** `backend/test/seed-word-audio.test.ts`
**Resolves:** #98

## Purpose

Only the listen-and-choose and speak exercises carry reference audio: the seed (B06, B18, B22) gives an exercise
an `audioUrl` and an `audio` list from the manifest entry of its `audioHash`, and only those two types have one. The
multiple-choice, word-bank and match-pairs exercises carry Bosnian words and phrases with no audio, although the
manifest (C06) records every vocabulary item and target phrase of the course, in each voice C09 synthesizes. The
app's tap to hear and its answer after Check (A20) need those recordings on the payload.

This node has the seed give those three types a URL per Bosnian string, found by the manifest entry's `text`:

- **The strings looked up.** For `multiple_choice`: the `prompt`, and each of the `choices` unless the exercise's
  `translationDirection` is `bs->en` (its choices are English). For `word_bank`: each of the `choices` (the tiles)
  and the `answer` (the finished sentence). For `match_pairs`: each pair's `bs`, never its `en`. `listen_choose` and
  `speak` are not looked up: their phrase is their `audioHash`'s, as today.
- **The match.** A string matches the manifest entries whose `text` equals it exactly (same case, same
  punctuation, same spaces). A string with no such entry is left out.
- **`wordAudio`.** An exercise with at least one matched string gets
  `wordAudio: [{text, audio: [{voice, url}, …]}, …]`: one item per distinct matched string, in the order the
  strings are listed above (a string that occurs twice, such as a multiple-choice answer that is also a choice, has
  one item); each item's `audio` has one entry per voice of its text's manifest entries, ordered by voice id (the
  first entry in manifest order when a voice has two). Each `url` is built from its entry by B18's table, as B22's
  `audio` list is: a file name becomes `<AUDIO_BASE_URL>/<file>`, or `PLACEHOLDER://<hash>.mp3` without a base; a
  placeholder or an absolute URL stays as it is. A placeholder stays in the list; the app skips it (A05's
  `isPlayableAudioUrl`). An exercise with no matched string gets no `wordAudio` field.
- **Nothing else changes.** The `audioUrl`, the `audio` list and the hit and miss counts (one per exercise with an
  `audioHash`) are as B18 and B22 make them; the word lookups are not counted.

`ExercisePayload` (`backend/src/db/schema.ts`, B03) gains the optional `wordAudio` field; the lesson route (B07)
returns the payload as stored, so the app gets the list with no route change. The voice the app plays from each
list follows the learner's Lesson voice setting (A18, A20).

## Tests

`backend/test/seed-word-audio.test.ts` (vitest, PGlite through `createTestDb()` from `backend/test/helpers.ts`). It
seeds a small in-test course and manifest and reads the exercises' payloads back from the database. The manifest
holds texts in two voices (`bs-BA-VesnaNeural`, `bs-BA-GoranNeural`) as file names, with `audioBaseUrl`
`https://audio.example.test/audio`, unless a case says otherwise.

- **Multiple choice, en->bs.** An exercise whose choices are `zdravo`, `hvala` and `molim`, with entries for
  `zdravo` and `hvala` only, gets `wordAudio` with an item for `zdravo` and one for `hvala`, in that order, each
  with its two voices ordered by voice id and `https://audio.example.test/audio/<hash>.mp3` URLs, and no item for
  `molim`; its `answer` (`zdravo`) has no second item.
- **Multiple choice, bs->en.** An exercise with `translationDirection` `bs->en` whose prompt has an entry, and one of
  whose English choices equals a manifest text, gets an item for the prompt and none for any choice.
- **Word bank.** An exercise whose tiles `dobro` and `veče` and whose answer `dobro veče` have entries, and whose
  tile `noć` has none, gets items for `dobro`, `veče` and `dobro veče`, in the order tiles then answer.
- **Match pairs.** Each pair's `bs` with an entry gets an item; no pair's `en` does, even when it equals a manifest
  text.
- **Exact text.** A string that differs from a manifest text only in case (`Zdravo` against `zdravo`) or by a
  trailing `?` gets no item.
- **Placeholders and the base.** A text whose Goran entry is `PLACEHOLDER://<hash>.mp3` keeps that URL in its
  list, with and without a base; with no base, the file-name entries are placeholders too (B18's rule).
- **No match, other types and counts.** A multiple-choice exercise with no matched string has no `wordAudio`; a
  `listen_choose` and a `speak` exercise whose phrase and choices are manifest texts get no `wordAudio`, and their
  `audioUrl` and `audio` are as B22 gives them; the returned hit and miss counts are one per exercise with an
  `audioHash`, as before.

The test fails on `main`: the seed writes no `wordAudio` field.

## Changes

- `backend/scripts/seed-course.ts` (B06): the `wordAudio` list above, from the manifest indexed by `text` once per
  seed (the index B22 builds, if it has one), with each URL built by B18's rule. The header comment says what the
  payload carries per string. `seedCourse`'s signature and the CLI and `maybeAutoSeed` callers are unchanged.
- `backend/src/db/schema.ts` (B03): `ExercisePayload` gains
  `wordAudio?: { text: string; audio: { voice: string; url: string }[] }[]`. The table and the DDL do not change
  (the payload is `jsonb`).
- `backend/test/seed-word-audio.test.ts`: new, the cases above.
- B18's `backend/test/seed-audio-url.test.ts`, B22's `backend/test/seed-audio-voices.test.ts`,
  `backend/test/auto-seed.test.ts`, `backend/test/integration.test.ts`, the routes, `content/`, `app/` and the
  out-of-scope folders do not change.

## Gate

- **B23-AC-1** — A multiple-choice exercise gets a `wordAudio` item for its prompt and, unless its `translationDirection` is `bs->en`, for each choice whose exact text has a manifest entry, one item per distinct string in payload order; a word-bank exercise for each tile and its answer; a match-pairs exercise for each pair's `bs` and never its `en`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-word-audio.test.ts` (the multiple choice, word bank and match pairs cases).
- **B23-AC-2** — Each item's `audio` holds one `{voice, url}` per voice of its text's manifest entries, ordered by voice id, each `url` built by B18's rule from `audioBaseUrl`, a `PLACEHOLDER://` entry kept as it is with and without a base. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-word-audio.test.ts` (the multiple choice, en->bs and placeholders and the base cases).
- **B23-AC-3** — A string matches only a manifest `text` equal to it; a string without one has no item, and an exercise with no matched string has no `wordAudio`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-word-audio.test.ts` (the exact text and no match cases).
- **B23-AC-4** — `listen_choose` and `speak` exercises get no `wordAudio`, their `audioUrl` and `audio` and the hit and miss counts are unchanged. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-word-audio.test.ts` (the no match, other types and counts case), and `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-url.test.ts test/seed-audio-voices.test.ts` passes unchanged.
- **B23-AC-5** — `backend/test/auto-seed.test.ts` and `backend/test/integration.test.ts` pass unchanged; the routes, `content/`, `app/` and the out-of-scope folders are unchanged; the four `CI` jobs and the backend typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auto-seed.test.ts test/integration.test.ts`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- The manifest records the vocabulary items and target phrases, not every string of an exercise. Against today's
  committed course, every match-pairs card and most choices of an en->bs multiple-choice exercise match; no
  multiple-choice prompt does (the prompts are whole questions), and about a third of the word-bank tiles and a
  quarter of the answers do. Recording the rest is a change of the synthesis (C06, C09), not of this node.
- The match is exact: `Dobro jutro` and `dobro jutro` are different texts, so a string written with another case
  than its vocabulary entry gets no audio.
- An English string that equals a Bosnian manifest text (a loanword) would get audio in a multiple-choice exercise
  with no `translationDirection`; the curriculum gives most of them one.
- The committed manifest is all placeholders until the owner runs the synthesis and commits it
  (`content/audio-out/` is out of scope), so every item's URLs are placeholders and the app shows no speaker until
  then.
- The payload grows by one item per matched string and one entry per voice; with a handful of strings and two
  voices that is small.
- A change of the manifest or of `AUDIO_BASE_URL` needs a reseed (the seed upserts, B06).
