# C11 — sentence-pool

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | C02, C05, C06, C07 | B27, C12 | M |

**Owns:** `content/test/sentence-pool.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". A skill's material today is its vocab and one fixed lesson. Sessions
(B30) need, per skill, a pool of sentences for the word-bank and translation exercises, and a few Bosnian exercise
instructions, all of it going through the native-speaker review like the rest of the course.

This node adds them to the course contract and to the tools around it; it writes no content:

- **The schema** (`content/src/schema.ts`, C02). `SkillSchema` gains an optional `sentences` list of
  `{bs, en, words, audioHash?}`: `bs` and `en` non-empty, `words` a non-empty list of the vocab texts the sentence
  practises (a sentence may use an inflected form, `kafu` for the vocab item `kafa`; `words` names `kafa`). `CourseSchema`
  gains an optional `instructions` record from a key (`translate`, `translate_sentence`, `choose_word`,
  `listen`, `match`, `build`, `say`) to `{bs, en}`. Everything else, `lessons` included, is unchanged, so today's
  committed course parses as before.
- **Pool ids**, one exported function: a vocab item's is `<skillId>-vocab-<n>`, a sentence's
  `<skillId>-sentence-<n>` (`n` its position from 1), an instruction's `instruction-<key>`.
- **Validation** (`content/src/validate.ts`, C05). Errors: a blank `bs` or `en`; a sentence whose `words` holds a
  text that is not the `bs` of a vocab item of its skill or of an earlier skill in course order; a sentence that
  repeats another of its skill (same `bs` after trimming and lower-casing). Warnings, which keep the report `ok`: a skill without sentences, and a vocab item of a skill with sentences
  that is in fewer than two of them. The diacritic check reads the sentences too.
- **Audio** (`content/src/synthesize-audio.ts`, C06 with C09's voices). Every sentence's `bs` is synthesized and
  stamped (`audioHash`) like a vocab item, once per voice of the voice list; instructions are not spoken.
- **Review** (`content/src/export-review.ts`, `content/src/apply-review.ts`, C07). The export adds one row per
  sentence (`<skillId>-sentence-<n>`, its `bs` and `en`, `words` in the notes) after the skill's vocab rows, and one per instruction
  (`instruction-<key>`) in a unit's file only for the first unit; `apply-review` applies a row's correction to the
  item its id names (plain value the Bosnian, `en:` the English), and an instruction's when applying the first
  unit. Every existing row and id is unchanged.

## Tests

`content/test/sentence-pool.test.ts` (vitest, in-test courses, a temporary `CONTENT_DATA_ROOT`, the synthesis in
its dry run).

- **Schema.** A course with sentences and instructions parses; one without either parses; a sentence with an empty
  `words`, or an instruction without `bs`, is rejected.
- **Pool ids.** The function gives `a1-u1-s1-vocab-3`, `a1-u1-s1-sentence-2` and `instruction-build` for those items.
- **Validation.** A sentence whose `words` names a text of a later skill, or a text that is no vocab item, is an
  error naming its pool id; a duplicate sentence is an error; a skill without sentences, and a word in only one
  sentence, are warnings with the report still `ok`; a sentence of the earlier skill's word is fine.
- **Audio.** A dry run over a course with two sentences and two voices records each sentence's text once per voice
  and stamps its `audioHash`; instructions get no entry.
- **Review.** The export of a unit with sentences has one row per sentence under its pool id after the vocab rows;
  the first unit's file has the instruction rows and the second's none; `apply-review` with a correction to a
  sentence's Bosnian and to an instruction's English writes them to the skill file and to `course.json`.

The test fails on `main`: the schema strips `sentences`, and nothing exports, validates or synthesizes them.

## Changes

- `content/src/schema.ts` (C02): the two optional fields and the pool-id function.
- `content/src/validate.ts` (C05), `content/src/synthesize-audio.ts` (C06), `content/src/export-review.ts`,
  `content/src/apply-review.ts` (C07): as above.
- `content/test/sentence-pool.test.ts`: new. `content/generated/` and `content/audio-out/` are not changed (out of
  scope): the owner's generation run (C12) fills the pools.

## Gate

- **C11-AC-1** — `CourseSchema` keeps a skill's `sentences` and the course's `instructions`, rejects an empty `words` or an instruction without `bs`, and accepts a course without either. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the schema case).
- **C11-AC-2** — Pool ids are `<skillId>-vocab-<n>`, `<skillId>-sentence-<n>` and `instruction-<key>`. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the pool ids case).
- **C11-AC-3** — The validator reports a sentence word that is no vocab item of its skill or an earlier one, and a duplicate sentence, as errors naming the pool id, and a skill without sentences or a word in fewer than two as warnings. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the validation case).
- **C11-AC-4** — The synthesis records and stamps every sentence once per voice and no instruction. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the audio case).
- **C11-AC-5** — The review export has a row per sentence and per instruction under their pool ids, and `apply-review` applies their corrections. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the review case).
- **C11-AC-6** — The committed course still parses and validates with no error, and the content tests pass unchanged; the four `CI` jobs and the content typecheck pass. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/validate.test.ts test/synthesize-audio.test.ts test/audio-voices.test.ts`; CI's evidence in the PR.

## Risks

- Positional ids hold only while lists are append-only; a hand edit that removes or reorders a sentence moves
  learner memory and audio to another item. The validator cannot see that; C12 never reorders.
- `words` is the generator's claim: no check proves that a sentence really uses a listed word, because Bosnian
  inflects it. A wrong list makes a sentence eligible too early (B30); the reviewer sees `words` in the export's notes.
- Instructions live on the first unit's review file, so their sign-off goes with that unit's.
