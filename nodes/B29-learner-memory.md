# B29 — learner-memory

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B03, B01, B07, B26, B28 | B30, B31, B32 | M |

**Owns:** `backend/src/services/memory.ts`, `backend/scripts/backfill-memory.ts`, `backend/test/learner-memory.test.ts`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions" (moved up from stage 4, because "new and weak first" needs it). B26 records
every answer against its pool items, but nothing says how well a learner knows an item or when it should come
back. This node keeps that, per learner and pool item:

- **The table.** `learner_items` (Drizzle schema and DDL, B03): `user_id`, `item_id` (primary key together),
  `strength` (1 to 5), `last_seen`, `next_due`, `last_promoted` (a UTC date `YYYY-MM-DD`, or null) and `recent` (the
  last five results, oldest first, as a string of `1` and `0`). `item_id` has no foreign key, because the seed
  (B27) deletes the pool rows of removed items; a row whose item is gone is ignored.
- **The scheme**, one interface in `backend/src/services/memory.ts`. `ItemState` is `{strength: number, lastSeen:
  Date, nextDue: Date, lastPromoted: string | null, recent: string}`. A scheme has `initial()`, `update(state,
  correct, at)`, `isDue(state, now)` and `isWeak(state)`. `getMemoryScheme(settings)` returns the scheme that B28's
  `settings.memoryScheme` names (`leitner`, the only value for now), built with `settings.leitnerIntervalsDays`; a
  learner's state is read and written only through it, so FSRS can replace it.
- **Leitner.** A first answer starts from `initial()`, strength 1. A correct answer raises the strength by one, up
  to 5, and sets `last_promoted` to the answer's UTC date, unless `last_promoted` already is that date, in which case
  it changes neither. A wrong answer sets the strength to 1 and leaves `last_promoted` unchanged. Each answer sets
  `last_seen` to its time, appends to `recent` (keeping the last five) and sets `next_due` to `last_seen` plus
  `leitnerIntervalsDays[strength − 1]` × 86 400 000 ms: an exact instant, not a UTC midnight. Due: `next_due` is not
  after now. Weak: strength 1 or 2, or at least two `0` in `recent`.
- **Updated from every answer.** `recordMemory(tx, userId, itemIds, itemCorrect, correct, at)` updates the row of
  each item of an answer's `item_ids` inside the caller's transaction, item `i` with `itemCorrect?.[i] ?? correct`
  (B26's `item_correct`); an item id with no pool row is skipped. B26's fixed-lesson route calls it, and B31's
  session answers call the same function. The route takes one `now`, writes it as the row's `answered_at` and
  passes it as `at`, so the live update and a backfill of the same row agree.
- **Backfill.** `backfillMemory(db): Promise<{users, rows}>` rebuilds `learner_items` from `answer_results`, per
  user, replacing that user's rows, reading the results ordered by `answered_at`, then `id`, each with its own
  `answered_at` and `item_correct[i] ?? correct`; so a rerun gives the same rows. `npm run backfill-memory -w
  @bosanski/backend` runs it and prints the users and rows written. It runs only by hand: no boot or seed calls it.
  `backend/package.json` (B01) gains the script; the README names it.
- **Read for the assembler.** `loadMemory(db, userId, itemIds)` returns a `Map` from item id to `ItemState` for
  those items, with no entry for an unseen one.

## Tests

`backend/test/learner-memory.test.ts` (vitest; the scheme with fixed times; PGlite through `createTestDb()` from
`backend/src/db/client.ts`, and `buildApp` with `fakeTranscriber` and `fakeMinter` for the route; the route's clock
through `vi.useFakeTimers({toFake: ["Date"]})` and `vi.setSystemTime`, as `backend/test/progress.test.ts` does).

- **Leitner.** A first correct answer gives strength 2, `last_promoted` its UTC date and `next_due` exactly
  86 400 000 ms after `last_seen`; a second correct one the same UTC day keeps strength 2 and `next_due` from the
  new `last_seen`; one the next UTC day (even an hour later across midnight) gives 3 and three days on; a wrong
  answer gives 1, keeps `last_promoted` and sets `next_due` equal to `last_seen`; strength stops at 5; `recent`
  keeps the last five.
- **Due and weak.** `isDue` is true at `next_due` and after, false a millisecond before; `isWeak` is true at strength
  2, false at 3 with `recent` `11011`, true at 3 with `11001` and with `00011`.
- **Scheme from settings.** `getMemoryScheme` with `leitnerIntervalsDays` `[0, 2, 4, 8, 16]` gives `next_due` two
  days on after a first correct answer.
- **From the route.** B26's `POST /api/progress/answer` for an exercise with two items creates both rows with
  `last_seen` equal to the row's `answered_at`; a wrong answer after sets them to strength 1; an item id without a
  pool row gets no row.
- **Per item.** `recordMemory` with `itemCorrect` `[true, false]` and `correct` false raises the first item and
  sets the second to 1; with `itemCorrect` null both take `correct`.
- **Backfill.** Results recorded through the route, one with `item_correct`, with memory rows deleted, are rebuilt
  by `backfillMemory` to the rows the answers gave live, and it returns the users and rows; two results with one
  `answered_at` are applied in `id` order; a second run gives the same rows.
- **loadMemory** returns the seen items' states and no entry for an unseen one.

The test fails on `main`: the table, the scheme and the script do not exist.

## Changes

- `backend/src/services/memory.ts`, `backend/scripts/backfill-memory.ts`: new.
- `backend/src/db/schema.ts`, `backend/src/db/ddl.ts` (B03): the table.
- `backend/src/routes/progress.ts` (B07): B26's answer route takes one `now` and updates memory.
- `backend/package.json`, `backend/README.md` (B01): the script.
- `backend/test/learner-memory.test.ts`: new. B26's test passes unchanged; B28's settings module is read, not
  changed.

## Gate

- **B29-AC-1** — Leitner raises the strength by one per correct answer at most once per UTC day, up to 5, sets it to 1 on a wrong answer without changing `last_promoted`, keeps the last five results and sets `next_due` to `last_seen` plus `leitnerIntervalsDays[strength − 1]` days as an exact instant. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the Leitner case).
- **B29-AC-2** — Due is `next_due` not after now; weak is strength 1 or 2 or at least two misses in the last five. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the due and weak case).
- **B29-AC-3** — `getMemoryScheme(settings)` gives the scheme of `memoryScheme` with the settings' intervals. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the scheme from settings case).
- **B29-AC-4** — Every recorded answer updates the rows of its items with a pool row, in the same transaction, each item with `item_correct[i] ?? correct` and the answer's own time. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the from the route and per item cases).
- **B29-AC-5** — `backfillMemory` rebuilds each user's rows from `answer_results`, in `answered_at` then `id` order, to what live updates give, and a rerun changes nothing; `backend/package.json` has `backfill-memory`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts` (the backfill case).
- **B29-AC-6** — `loadMemory` returns the seen items' states only; `backend/test/answer-results.test.ts` and `backend/test/progress.test.ts` pass unchanged; the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/learner-memory.test.ts test/answer-results.test.ts test/progress.test.ts`; CI's evidence in the PR.

## Risks

- Fixed-lesson answers are client-graded (OD8); a learner can only mislead their own memory.
- One promotion per day means drilling an item many times in a day does not schedule it far out; that is intended.
- The table has a row per learner and item seen: at most about 1,000 per learner on today's course.
