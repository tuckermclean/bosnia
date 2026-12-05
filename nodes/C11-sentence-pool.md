# C11 — sentence-pool

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | C02, C04, C05, C06, C07, C09 | B27, C12 | M |

**Owns:** `content/test/sentence-pool.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". A skill's material today is its vocab and one fixed lesson. Sessions
(B30) need, per skill, a pool of sentences for the word-bank and translation exercises, and a few Bosnian exercise
instructions, all of it going through the native-speaker review like the rest of the course.

This node adds them to the course contract and to the tools around it; it writes no content:

- **The schema** (`content/src/schema.ts`, C02). `SkillSchema` gains an optional `sentences` list of
  `{bs, en, words, audioHash?}`: `bs` and `en` non-empty, `words` a non-empty list of the vocab texts the sentence
  practises (a sentence may use an inflected form, `kafu` for the vocab item `kafa`; `words` names `kafa`).
  `INSTRUCTION_KEYS` is the exported list `translate`, `translate_sentence`, `choose_word`, `listen`, `match`,
  `build`, `say`, in that order. `InstructionsSchema` is `{reviewStatus, items}`, where `items` maps each of the seven
  keys to `{bs, en}`, both non-empty: all seven keys are required and an unknown key is rejected (zod 4's
  `z.record` over an enum makes every key required, but the rejection of an unknown key is asserted either way).
  `CourseSchema` gains an optional `instructions` of that shape. Everything else, `lessons` included, is
  unchanged, so today's committed course parses as before.
- **Where instructions live.** `content/generated/instructions.json` (`INSTRUCTIONS_PATH` in `content/src/paths.ts`,
  C02), shaped `InstructionsSchema`. `assembleCourse` (`content/src/generate.ts`, C04) rebuilds `course.json` as
  `{language, units}` on every `generate`, `audio`, `apply-review` and `generate-pool` run, so instructions cannot
  live in `course.json` alone: when the file exists, `assembleCourse` copies it into the course's `instructions`
  (its `reviewStatus` and `items`); without it the course has no `instructions`. C12 writes the file.
- **Pool ids**, exported from `schema.ts`: `poolItemId(kind, skillId, n)` gives `<skillId>-vocab-<n>` for `kind`
  `vocab` and `<skillId>-sentence-<n>` for `sentence` (`n` the position from 1); `instructionPoolId(key)` gives
  `instruction-<key>`.
- **A `words` text names a vocab item** when both are equal after normalising (trimmed, lower-cased, leading and
  trailing `. , ! ? ; : … " ' „ “ ”` removed, runs of spaces made one; B26's rule). It resolves to the first match
  in its own skill, else in the nearest earlier skill in course order (units, then skills, as they stand in
  `course.json`).
- **Validation** (`content/src/validate.ts`, C05). `validateSentences(course, skillId)` returns the
  `ValidationIssue`s of one skill's sentences, and `validateCourse` adds them for every skill. Errors, each naming
  the sentence's pool id: a blank `bs` or `en`; a `words` text that names no vocab item of its skill or of an
  earlier skill; a sentence that repeats another of its skill (same `bs` after the normalisation above). Warnings,
  which keep the report `ok`: a skill without sentences, and a vocab item of a skill with sentences that is in
  fewer than two of them. The course-wide diacritic check reads the sentences too.
- **Audio** (`content/src/synthesize-audio.ts`, C06 with C09's voices). Every sentence's `bs` is synthesized and
  stamped (`audioHash`) like a vocab item, once per voice of the voice list; instructions are not spoken.
- **Review export** (`content/src/export-review.ts`, C07). Rows go into both the unit's `.md` and its `.csv`. Each
  sentence gets one row after its skill's vocab rows: id `<skillId>-sentence-<n>`, its `bs` and `en`, and the
  notes `sentence · words: kafa, mlijeko` (its `words`, joined by `, `). The first unit is the blueprint's unit with
  the lowest `order`, which is `course.json`'s `units[0]` (`assembleCourse` sorts units by `order`). Its files (and
  only its files) get one row per instruction, after the skills' rows, in `INSTRUCTION_KEYS` order: id
  `instruction-<key>`, its `bs` and `en`, the notes `instruction · <key>`. `buildReviewRows(unit, instructions?)`
  takes them in its second parameter, `instructions` (the course's `{reviewStatus, items}`): `exportReview` passes
  the course's `instructions` for the first unit and nothing for the others, and without it the function gives no
  instruction row. A course without sentences or instructions exports exactly the rows it exports today.
- **Apply review** (`content/src/apply-review.ts`, C07). It handles `instruction-*` rows before it derives a skill id
  (`extractSkillId` would skip them): a plain correction replaces the instruction's `bs`, an `en:` one its `en`, in
  `instructions.json`. Applying the first unit's export (`course.json`'s `units[0]`) sets the file's `reviewStatus`
  to `reviewed`, as it sets the unit's skills', whether or not a row of it was corrected. Without
  `instructions.json`, `apply-review` changes no instructions: it skips `instruction-*` rows and creates no file. A
  sentence row's correction applies to the sentence its id names: a plain value its `bs`, `en:` its `en`, and
  `words:` replaces its `words` with the comma-separated texts after the prefix, each trimmed. Every existing row and
  id is unchanged.

## Tests

`content/test/sentence-pool.test.ts` (vitest, in-test courses, a temporary `CONTENT_DATA_ROOT`, the synthesis in
its dry run).

- **Schema.** A course with sentences and instructions parses; one without either parses; a sentence with an empty
  `words`, an instruction without `bs`, an `items` missing a key and an `items` with an unknown key are rejected.
- **Pool ids.** `poolItemId("vocab", "a1-u1-s1", 3)` is `a1-u1-s1-vocab-3`, `poolItemId("sentence", "a1-u1-s1", 2)`
  is `a1-u1-s1-sentence-2` and `instructionPoolId("build")` is `instruction-build`; `INSTRUCTION_KEYS` is the seven
  keys in the order above.
- **Instructions file.** With `instructions.json` in the data root, `assembleCourse` writes a `course.json` whose
  `instructions` equal the file's; without it, `course.json` has none.
- **Validation.** Through `validateSentences`: a sentence whose `words` names a text of a later skill, or a text
  that is no vocab item, is an error naming its pool id; a `words` text that differs from a vocab item only by case
  and a trailing `?` is fine; a duplicate sentence is an error; a sentence naming an earlier skill's word is fine.
  Through `validateCourse`: a skill without sentences, and a word in only one sentence, are warnings with the report
  still `ok`; a course whose only diacritics are in a sentence passes the course-wide diacritic check.
- **Audio.** A dry run over a course with two sentences and two voices records each sentence's text once per voice
  and stamps its `audioHash`; instructions get no entry.
- **Review export.** The export of a unit with sentences has, in both the `.md` and the `.csv`, one row per sentence
  under its pool id after the vocab rows, with the notes `sentence · words: …`; the first unit's files have the
  seven instruction rows with the notes `instruction · <key>` and the second unit's none; a course without
  sentences or instructions exports the same rows as `buildReviewRows` gives for it on `main` (the test lists them).
- **Apply review.** `apply-review` with corrections to a sentence's Bosnian, to its `words` (`words: kafa, mlijeko`)
  and to an instruction's English writes the first two to the skill file and the third to `instructions.json`,
  sets the file's `reviewStatus` to `reviewed`, and `course.json`, reassembled, holds all three; applying the second
  unit's export leaves the file unchanged; with no `instructions.json`, an `instruction-*` row with a correction is
  skipped and no file is created. `buildReviewRows(unit)` without its second parameter gives no instruction row.

The test fails on `main`: the schema strips `sentences`, and nothing exports, validates or synthesizes them.

## Changes

- `content/src/schema.ts` (C02): the two optional fields, `InstructionsSchema`, `INSTRUCTION_KEYS`, `poolItemId` and
  `instructionPoolId`.
- `content/src/paths.ts` (C02): `INSTRUCTIONS_PATH`.
- `content/src/generate.ts` (C04): `assembleCourse` copies `instructions.json` into the course when it exists.
- `content/src/validate.ts` (C05), `content/src/synthesize-audio.ts` (C06), `content/src/export-review.ts`,
  `content/src/apply-review.ts` (C07): as above.
- `content/test/sentence-pool.test.ts`: new. `content/generated/` and `content/audio-out/` are not changed (out of
  scope): the owner's generation run (C12) fills the pools.

## Gate

- **C11-AC-1** — `CourseSchema` keeps a skill's `sentences` and the course's `instructions` (`{reviewStatus, items}`, all seven keys required, an unknown key rejected), rejects an empty `words` or an instruction without `bs`, and accepts a course without either. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the schema case).
- **C11-AC-2** — `poolItemId` and `instructionPoolId` give `<skillId>-vocab-<n>`, `<skillId>-sentence-<n>` and `instruction-<key>`, and `INSTRUCTION_KEYS` lists the seven keys in order. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the pool ids case).
- **C11-AC-3** — `assembleCourse` copies `content/generated/instructions.json` (`INSTRUCTIONS_PATH`) into `course.json`'s `instructions` when it exists, and writes none without it. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the instructions file case).
- **C11-AC-4** — `validateSentences` reports a `words` text that names no vocab item of its skill or an earlier one (after normalising), and a duplicate sentence, as errors naming the pool id, and `validateCourse` reports a skill without sentences or a word in fewer than two as warnings. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the validation case).
- **C11-AC-5** — The synthesis records and stamps every sentence once per voice and no instruction. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the audio case).
- **C11-AC-6** — The review export has, in the `.md` and the `.csv`, a row per sentence and per instruction under their pool ids with the notes above, and exports today's rows unchanged for a course without them. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the review export case).
- **C11-AC-7** — `apply-review` applies sentence corrections (Bosnian, `en:` and `words:`) to the skill file and instruction corrections to `instructions.json`, and marks the file `reviewed` with the first unit. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/sentence-pool.test.ts` (the apply review case).
- **C11-AC-8** — The committed course still parses and validates with no error, and the content tests pass unchanged; the four `CI` jobs and the content typecheck pass. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/validate.test.ts test/synthesize-audio.test.ts test/audio-voices.test.ts`; CI's evidence in the PR.

## Risks

- Positional ids hold only while lists are append-only; a hand edit that removes or reorders a sentence moves
  learner memory and audio to another item. The validator cannot see that; C12 never reorders.
- `generate --force` (C04) rewrites a skill file and resets its pool and ids. Never run it on a skill with
  sentences.
- `words` is the generator's claim: no check proves that a sentence really uses a listed word, because Bosnian
  inflects it. A wrong list makes a sentence eligible too early (B30); the reviewer sees `words` in the export's notes
  and corrects it with `words:`.
- Instructions live on the first unit's review file, so their sign-off goes with that unit's.
- C10 (issue #101, planned in spec PR #102) also changes the synthesis; it joins this node's deps once both are in
  the graph, so whichever is built second keeps both changes.
