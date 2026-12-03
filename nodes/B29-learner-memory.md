# B29 — learner-memory

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B01, B07, B26, B28, R02 | B30, B31, B32 | M |

**Owns:** `backend/src/services/memory.ts`, `backend/scripts/backfill-memory.ts`, `backend/test/learner-memory.test.ts`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions" (moved up from stage 4, because "new and weak first" needs it). B26 records
every answer against its pool items, but nothing says how well a learner knows an item or when it should come
back. This node keeps that, per learner and pool item:

- **The table.** `learner_items` (Drizzle schema and DDL, B03): `user_id`, `item_id` (primary key together),
  `strength` (1 to 5), `last_seen`, `next_due`, `last_promoted` (a UTC date, or null) and `recent` (the last five
  results, oldest first, as a string of `1` and `0`).
- **The scheme**, one interface in `backend/src/services/memory.ts`: `initial()`, `update(state, correct, at)`,
  `isDue(state, now)` and `isWeak(state)`. `MEMORY_SCHEME` (B28's settings module gains it; `leitner`, the only
  value for now) picks it, and a learner's state is read and written only through it, so FSRS can replace it.
- **Leitner.** A first answer starts at strength 1. A correct answer raises the strength by one, up to 5, unless the
  item was already raised on that UTC day; a wrong one sets it to 1. Each answer sets `last_seen` to its time,
  appends to `recent` (keeping five) and sets `next_due` to `last_seen` plus the interval of the strength:
  `LEITNER_INTERVALS_DAYS` (B28's module gains it; five non-negative numbers, default `0,1,3,7,16`). Due: `next_due`
  is not after now. Weak: strength 1 or 2, or two `0` in `recent`.
- **Updated from every answer.** Recording an answer (B26's fixed-lesson post, and B31's session answers through the
  same function) updates the row of each item of its `item_ids` in the same transaction; an item id with no pool
  row is skipped. A match-pairs result with per-item outcomes (B31) updates each item with its own.
- **Backfill.** `npm run backfill-memory -w @bosanski/backend` rebuilds `learner_items` from `answer_results` in
  answer order, per user, replacing that user's rows, so a rerun gives the same rows; it prints the users and rows
  written. `backend/package.json` (B01) gains the script; the README names it.
- **Read for the assembler.** `loadMemory(db, userId, itemIds)` returns the states of those items, with no entry for
  an unseen one.

## Tests

`backend/test/learner-memory.test.ts` (vitest; the scheme with fixed times; PGlite through `createTestDb()` for the
table, the route and the backfill).

- **Leitner.** A first correct answer gives strength 2 and `next_due` one day on; a second correct one the same UTC
  day keeps strength 2; one the next day gives 3 and three days on; a wrong answer gives 1 and `next_due` equal to
  `last_seen`; strength stops at 5; `recent` keeps the last five.
- **Due and weak.** `isDue` is true at `next_due` and after, false before; `isWeak` is true at strength 2, false at 3
  with `recent` `11011`, true at 3 with `11001`.
- **Intervals setting.** `LEITNER_INTERVALS_DAYS=0,2,4,8,16` changes the intervals; four numbers, a negative one, or
  `MEMORY_SCHEME=fsrs` throw naming the variable.
- **From the route.** B26's `POST /api/progress/answer` for an exercise with two items creates both rows; a wrong
  answer after sets them to strength 1; an item id without a pool row gets no row.
- **Backfill.** Results recorded with memory rows deleted are rebuilt by the script's function to the rows the
  answers gave live; a second run gives the same rows.
- **loadMemory** returns the seen items' states and no entry for an unseen one.

The test fails on `main`: the table, the scheme and the script do not exist.

## Changes

- `backend/src/services/memory.ts`, `backend/scripts/backfill-memory.ts`: new.
- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the table.
- `backend/src/routes/progress.ts` (B07): B26's answer route updates memory.
- `backend/src/learning-settings.ts` (B28): `MEMORY_SCHEME` and `LEITNER_INTERVALS_DAYS`; `.env.example` (R02) lists
  them.
- `backend/package.json`, `backend/README.md` (B01): the script.
- `backend/test/learner-memory.test.ts`: new. B26's test passes unchanged.

## Gate

- **B29-AC-1** — Leitner raises the strength by one per correct answer at most once per UTC day, up to 5, sets it to 1 on a wrong answer, keeps the last five results and sets `next_due` from the strength's interval. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the Leitner case).
- **B29-AC-2** — Due is `next_due` not after now; weak is strength 1 or 2 or two misses in the last five. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the due and weak case).
- **B29-AC-3** — `MEMORY_SCHEME` and `LEITNER_INTERVALS_DAYS` are read from B28's module with their defaults, and an invalid value throws naming the variable. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the intervals setting case).
- **B29-AC-4** — Every recorded answer updates the rows of its items with a pool row, in the same transaction. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the from the route case).
- **B29-AC-5** — The backfill rebuilds each user's rows from `answer_results` to what live updates give, and a rerun changes nothing; `backend/package.json` has `backfill-memory`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the backfill case).
- **B29-AC-6** — `loadMemory` returns the seen items' states only; `backend/test/answer-results.test.ts` and `backend/test/progress.test.ts` pass unchanged; the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts test/answer-results.test.ts test/progress.test.ts`; CI's evidence in the PR.

## Risks

- Fixed-lesson answers are client-graded (OD8); a learner can only mislead their own memory.
- One promotion per day means drilling an item many times in a day does not schedule it far out; that is intended.
- The table has a row per learner and item seen: at most about 1,000 per learner on today's course.
