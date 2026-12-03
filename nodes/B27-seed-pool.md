# B27 — seed-pool

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B06, B18, B22, C11 | B28, B31 | M |

**Owns:** `backend/test/seed-pool.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". The seed (B06) writes the course's units, skills, lessons and exercises;
the vocab exists only inside the fixed exercises' strings, and C11's sentences and instructions not at all. The
assembler (B30) and learner memory (B29) work on pool items, so the database needs them, each with its audio.

- **The raw types.** In `backend/scripts/seed-course.ts`, `RawSkill` gains optional `vocab` (`{bs, en,
  audioHash?}[]`) and `sentences` (`{bs, en, words, audioHash?}[]`), and `RawCourse` gains optional `instructions`
  (C11's `{reviewStatus, items}`); an absent field means none. So the frozen `backend/test/seed-audio-url.test.ts`,
  which seeds skills without `vocab`, seeds as before.
- **The table.** `pool_items` (Drizzle schema and DDL, B03), in the DDL:
  `pool_items (id text PRIMARY KEY, skill_id text REFERENCES skills(id), kind text NOT NULL, order_index integer
  NOT NULL, bs text NOT NULL, en text NOT NULL, words jsonb NOT NULL DEFAULT '[]', audio jsonb NOT NULL DEFAULT '[]',
  review_status text NOT NULL DEFAULT 'unreviewed')`. `id` is the pool id (C11); `skill_id` is null for an
  instruction; `kind` is `word`, `sentence` or `instruction`; `order_index` is `n`, from 1, for a word or a sentence,
  and for an instruction its key's position in C11's `INSTRUCTION_KEYS`, from 1; `words` is the list of the vocab
  pool ids a sentence practises (`[]` otherwise); `audio` is a list of `{voice, url}`; `review_status` is the
  skill's for a word or a sentence, and the course's `instructions.reviewStatus` for an instruction.
- **The seed.** `seedCourse` upserts by id a row for each vocab item (`<skillId>-vocab-<n>`), each sentence
  (`<skillId>-sentence-<n>`) and each instruction (`instruction-<key>`) of the course, the upsert setting every
  column, and deletes the pool rows whose id the course no longer has, so the table is the course's pool.
- **Sentence words.** A sentence's `words` texts become the pool ids of the vocab items they name, by C11's rule: a
  text names a vocab item when both are equal after B26's normalisation (trimmed, lower-cased, leading and trailing
  `. , ! ? ; : … " ' „ “ ”` removed, runs of spaces made one), and resolves to the first match in its own skill, else
  in the nearest earlier skill in course order (units, then skills, as they stand in `course.json`). A text found
  nowhere is left out; the ids keep the order of the texts, without repeats.
- **Audio by text.** An item's `audio` is ordered as B22 orders an exercise's voices: the entry of the item's
  `audioHash` first when it has one with a manifest entry, then the other voices' entries for that text (manifest
  entries whose `text` is exactly the item's `bs` and whose `voice` is another), by voice id, as B22 does; other
  entries of the first entry's voice are left out. Without an `audioHash` entry, the entries whose `text` is exactly
  the item's `bs`, the first of each voice in the manifest's order, by voice id. Each url is built by B18's rule
  (`AUDIO_BASE_URL`, placeholders kept); an item with none gets `[]`. Instructions get `[]`. So `audioUrl` and A18's
  alternation pick the same voice for a text in a lesson and in a session.
- **What stays.** The returned counts of units, skills, lessons and exercises, and their rows, are as before;
  `audioHits` and `audioMisses` still count exercises only; the result gains `poolItems`, the number of pool rows
  written. A course without sentences or instructions gets the word rows only, and a course without `vocab` none.

## Tests

`backend/test/seed-pool.test.ts` (vitest, PGlite through `createTestDb()` from `backend/src/db/client.ts`; an in-test
course and manifest).

- **Rows.** A course of two skills, one with two sentences, and the seven instructions with `reviewStatus`
  `reviewed` gets one row per vocab item, sentence and instruction with the ids, kinds, `order_index` (from 1; an
  instruction's by `INSTRUCTION_KEYS`), texts and review status above (the instructions `reviewed` while the skills
  are `unreviewed`), and `poolItems` equal to their number; `audioHits` and `audioMisses` equal those of the same
  course seeded without its vocab and sentences.
- **Sentence words.** A sentence listing a word of its skill and one of the earlier skill gets both pool ids; a
  text that differs from a vocab item by case and a trailing `!` names it; a text in both its own and an earlier
  skill resolves to its own; a text found nowhere is left out.
- **Audio.** An item whose `audioHash` is Goran's entry, with a Vesna entry and a second Goran entry for its exact
  text, gets Goran's `audioHash` entry then Vesna, and not the second Goran entry; an item without an `audioHash`
  gets both by voice id; B18's URLs under a base and placeholders without one; an item whose text differs by case
  gets `[]`.
- **Upsert.** Seeding again after a sentence's text, words and the skill's review status changed updates every
  column of that row and adds no other; seeding a course with one sentence fewer deletes that sentence's row and no
  other.
- **What stays.** The counts of units, skills, lessons and exercises equal the course's, and a course without
  sentences gets word rows only.

The test fails on `main`: there is no `pool_items` table.

## Changes

- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the table.
- `backend/scripts/seed-course.ts` (B06, with B22's voice order): the rows, the audio lookup (one manifest index by
  text, shared with the exercises' lookup) and `poolItems` in the result; its raw types gain `vocab`, `sentences`
  and `instructions`.
- `backend/test/seed-pool.test.ts`: new. The routes, `content/` and the out-of-scope folders do not change.

## Gate

- **B27-AC-1** — The seed upserts, setting every column, one `pool_items` row per vocab item, sentence and instruction with its pool id, kind, `order_index`, texts and review status (an instruction's from `instructions.reviewStatus`), and returns their number as `poolItems`; a pool row the course no longer has is deleted. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts` (the rows and upsert cases).
- **B27-AC-2** — A sentence's `words` are the pool ids of the vocab items its texts name after normalising, its own skill first, then the nearest earlier skill, unknown texts left out. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts` (the sentence words case).
- **B27-AC-3** — An item's `audio` is its `audioHash` entry first when it has one, then the other voices' entries whose manifest text equals its `bs` exactly, by voice id, as B22 does, with B18's URL rule. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts` (the audio case).
- **B27-AC-4** — The seed's counts, `audioHits`, `audioMisses` and the lesson and exercise rows are unchanged, and `backend/test/auto-seed.test.ts`, `backend/test/integration.test.ts`, `backend/test/seed-audio-url.test.ts` and `backend/test/seed-audio-voices.test.ts` pass unchanged; the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts test/auto-seed.test.ts test/integration.test.ts test/seed-audio-url.test.ts test/seed-audio-voices.test.ts`; CI's evidence in the PR.

## Risks

- Deleting a removed item's row leaves its learner memory rows (B29) pointing at nothing; they are ignored. Since
  generation is append-only (C12), only a hand edit removes an item.
- Audio by exact text misses a sentence synthesized before a correction; the next synthesis run and reseed fix it.
