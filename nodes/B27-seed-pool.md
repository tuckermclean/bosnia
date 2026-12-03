# B27 — seed-pool

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B06, B18, C11 | B28, B31 | M |

**Owns:** `backend/test/seed-pool.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". The seed (B06) writes the course's units, skills, lessons and exercises;
the vocab exists only inside the fixed exercises' strings, and C11's sentences and instructions not at all. The
assembler (B30) and learner memory (B29) work on pool items, so the database needs them, each with its audio.

- **The table.** `pool_items` (Drizzle schema and DDL, B03): `id` (the pool id, C11), `skill_id` (null for an
  instruction), `kind` (`word`, `sentence` or `instruction`), `order_index` (the position in its list), `bs`, `en`,
  `words` (jsonb list of the vocab pool ids a sentence practises, `[]` otherwise), `audio` (jsonb list of
  `{voice, url}`) and `review_status` (the skill's; an instruction takes the first unit's first skill's).
- **The seed.** `seedCourse` upserts by id a row for each vocab item (`<skillId>-vocab-<n>`), each sentence
  (`<skillId>-sentence-<n>`) and each instruction (`instruction-<key>`) of the course, and deletes the pool rows
  whose id the course no longer has, so the table is the course's pool. A sentence's `words` texts
  become the pool ids of those vocab items, found in its skill and then in earlier skills in course order; a text
  found nowhere is left out.
- **Audio by text.** An item's `audio` holds one `{voice, url}` per voice whose manifest entry has exactly the item's
  `bs` as `text`, ordered by voice id, each url built by B18's rule (`AUDIO_BASE_URL`, placeholders kept); an item
  with none gets `[]`. Instructions get `[]`.
- **What stays.** The returned counts of units, skills, lessons and exercises, and their rows, are as before; the
  result gains `poolItems`, the number of pool rows written. A course without sentences or instructions gets the
  word rows only.

## Tests

`backend/test/seed-pool.test.ts` (vitest, PGlite through `createTestDb()`; an in-test course and manifest).

- **Rows.** A course of two skills, one with two sentences, and two instructions gets one row per vocab item,
  sentence and instruction with the ids, kinds, order, texts and review status above, and `poolItems` equal to
  their number.
- **Sentence words.** A sentence listing a word of its skill and one of the earlier skill gets both pool ids; a
  text found nowhere is left out.
- **Audio.** An item with Vesna and Goran entries for its exact text gets both, ordered by voice id, with B18's URLs
  under a base and placeholders without one; an item whose text differs by case gets `[]`.
- **Upsert.** Seeding again after a sentence's text changed updates that row and adds no other; seeding a course
  with one sentence fewer deletes that sentence's row and no other.
- **What stays.** The counts of units, skills, lessons and exercises equal the course's, and a course without
  sentences gets word rows only.

The test fails on `main`: there is no `pool_items` table.

## Changes

- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the table.
- `backend/scripts/seed-course.ts` (B06): the rows, the audio lookup (one manifest index by text, shared with the
  exercises' lookup) and `poolItems` in the result; its raw types gain `sentences` and `instructions`.
- `backend/test/seed-pool.test.ts`: new. The routes, `content/` and the out-of-scope folders do not change.

## Gate

- **B27-AC-1** — The seed upserts one `pool_items` row per vocab item, sentence and instruction with its pool id, kind, order, texts and review status, and returns their number as `poolItems`; a pool row the course no longer has is deleted. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts` (the rows and upsert cases).
- **B27-AC-2** — A sentence's `words` are the pool ids of the vocab items its texts name, in its skill then earlier skills, unknown texts left out. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts` (the sentence words case).
- **B27-AC-3** — An item's `audio` is one entry per voice whose manifest text equals its `bs` exactly, ordered by voice id, with B18's URL rule. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts` (the audio case).
- **B27-AC-4** — The seed's counts and the lesson and exercise rows are unchanged, and `backend/test/auto-seed.test.ts`, `backend/test/integration.test.ts`, `backend/test/seed-audio-url.test.ts` and `backend/test/seed-audio-voices.test.ts` pass unchanged; the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-pool.test.ts test/auto-seed.test.ts test/integration.test.ts test/seed-audio-url.test.ts test/seed-audio-voices.test.ts`; CI's evidence in the PR.

## Risks

- Deleting a removed item's row leaves its learner memory rows (B29) pointing at nothing; they are ignored. Since
  generation is append-only (C12), only a hand edit removes an item.
- Audio by exact text misses a sentence synthesized before a correction; the next synthesis run and reseed fix it.
