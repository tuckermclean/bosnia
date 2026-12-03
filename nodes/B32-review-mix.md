# B32 — review-mix

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B29, B30, B31 | A23 | M |

**Owns:** `backend/test/review-mix.test.ts`
**Resolves:** #103

## Purpose

Stage 4 of SPEC.md's "Adaptive sessions". B31's sessions practise the current skill only, so earlier words still
never come back. This node mixes them in, and adds the review-only practice session that falls out of the same
assembler:

- **Review candidates.** For a learner, the pool items (words and sentences, B27) of their completed skills (crown 1
  or more), other than the session's skill, that are due or weak (B29); an item of a completed skill with no memory
  row counts as due, from the time its skill was crowned. Ordered: due ones by `next_due`, oldest first, then the
  weak ones by strength, lowest first, ties by pool order.
- **Mixed in.** `POST /api/sessions {skillId}` passes the candidates to the assembler (B30), which takes
  `round(sessionLength × reviewShare)` of them (three of twelve by default); with fewer, it takes them all and the
  skill fills the rest; with none, the session is as before.
- **Practice.** `POST /api/sessions {kind: "practice"}` assembles a session of review candidates only (`reviewShare`
  taken as 1, no current skill): the due and weak items across completed skills, and when there are fewer than the
  session's length, the oldest seen items of completed skills after them. It is stored with `kind` `practice` and
  no skill, read, answered and graded like any session (B31), and completed with xp, hearts and the streak, but no
  crown and no unlock. A learner with no completed skill is answered 409 "Nothing to practise yet".
- The plan records each review exercise's skill (`skillId` on the exercise), so the app can tell where it came from.

## Tests

`backend/test/review-mix.test.ts` (vitest, PGlite through `createTestDb()`, the app from the test helpers, an in-test
course of three skills with pools, memory rows written through B29's functions, fixed times).

- **Candidates.** With skill one crowned, two of its words due, one weak and the rest not due, the candidates are the
  two due (oldest first), then the weak one; an unseen item of skill one is a candidate; skill two's items, not
  crowned, are not.
- **Mixed in.** A session of skill two has three exercises of skill one's candidates and nine of skill two, each
  review exercise carrying `skillId` one; with one candidate, one review exercise and eleven of skill two; with skill
  one not crowned, none.
- **Practice.** A practice session has only items of crowned skills, due and weak first; it is `kind` `practice`
  with no skill; answering and completing give xp, hearts and the streak and change no crown or unlock.
- **Nothing to practise.** A learner with no crowned skill gets 409 with that message.
- **Unchanged.** B31's session test passes unchanged.

The test fails on `main`: there are no review candidates and no practice kind.

## Changes

- `backend/src/routes/sessions.ts` (B31): the candidates, the practice kind and its completion.
- `backend/src/services/memory.ts` (B29): the candidate query, if it reads the table.
- `backend/src/services/assembler.ts` (B30): `skillId` on review exercises and the practice fill of oldest seen items.
- `backend/test/review-mix.test.ts`: new.

## Gate

- **B32-AC-1** — Review candidates are the due and weak pool items of the learner's crowned skills other than the session's, unseen ones counting as due, due ones oldest first then weak ones weakest first. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the candidates case).
- **B32-AC-2** — A skill session takes `round(sessionLength × reviewShare)` review exercises from the candidates, fewer when there are fewer, none without, each marked with its skill. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the mixed in case).
- **B32-AC-3** — A practice session is made of crowned skills' items only, completes with xp, hearts and streak and no crown or unlock, and is 409 for a learner with no crowned skill. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the practice and nothing to practise cases).
- **B32-AC-4** — `backend/test/sessions.test.ts` and `backend/test/assembler.test.ts` pass unchanged, and the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts test/assembler.test.ts`; CI's evidence in the PR.

## Risks

- A learner with many completed skills and no memory (carried over from before B26) has every item due at once; the
  candidates are capped per session, so review spreads over sessions.
- Practice gives xp for review, which some may see as farming; it costs hearts like any session.
