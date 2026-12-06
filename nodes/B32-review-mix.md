# B32 — review-mix

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B29, B30, B31 | A23, B33 | M |

**Owns:** `backend/test/review-mix.test.ts`
**Resolves:** #103

## Purpose

Stage 4 of SPEC.md's "Adaptive sessions". B31's sessions practise the current skill only, so earlier words still
never come back. This node mixes them in, and adds the review-only practice session that falls out of the same
assembler:

- **Review candidates.** For a learner, the pool items (words and sentences, B27) of their completed skills (crown 1
  or more), other than the session's skill, that are due, unseen or weak (B29). A sentence is a candidate only when
  every pool id of its `words` is seen (has a memory row). Ordered in three groups: first the seen due items (an item
  both due and weak is here), by `next_due`, oldest first, then pool order; then the unseen items (no memory row),
  by their skill's course order, then pool position, words before sentences; then the weak items that are not due,
  by strength, lowest first, then pool order. There is no crowned-at time, so unseen items take no `next_due`.
- **Mixed in.** `POST /api/sessions {skillId}` passes the candidates to the assembler (B30), with the pool of each
  candidate's skill and its neighbours (for distractors), and B30 takes `min(round(sessionLength × reviewShare),
  candidates)` of them (three of twelve by default); with fewer, the skill fills the rest; with none, the session is
  as before.
- **Practice.** The create body is `{skillId}` or `{kind: "practice"}`; both, or neither, is 400.
  `POST /api/sessions {kind: "practice"}` calls B30's `assembleSession` with `skillId: null`, `reviewCandidates` the
  candidates across completed skills followed by the other seen items of completed skills (oldest `last_seen` first,
  then pool order), and the settings with `reviewShare` 1. So `r` is `min(sessionLength, that list's length)` and
  there is no current skill. B32 changes the assembler so that with `skillId` null the top-up runs over the review
  items taken, in their order, by B30's rule (its `match` built with the first of the four words' own skill's
  context), after the review exercises and drawing in that order, until the plan has `sessionLength` exercises; the
  session is shorter if it is still short. It is stored with `kind` `practice` and no skill, read, answered and
  graded like any session (B31), and completed with xp, hearts and the streak, but no crown and no unlock: its reply
  has `crownLevel: null`, `skillComplete: false` and `unlockedSkillIds: []`. A learner with no completed skill is
  answered 409 "Nothing to practise yet".
- **Review status.** B31's rule covers review exercises too: a session is `reviewed` only when every `itemIds` and
  `sourceIds` id of its plan, the review exercises' included, is a reviewed pool row.
- **The review exercise's skill.** The plan records each review exercise's skill (`skillId` on the exercise, its
  items' skill), and the session shape (B31) carries it on those exercises, after `itemIds`; the current skill's
  exercises carry no `skillId`, so B31's shape is unchanged for a session without review. The app reads none of it
  (A22, A23).
- The session routes work in either `LESSON_MODE`.

## Tests

`backend/test/review-mix.test.ts` (vitest; PGlite through `createTestDb()` from `backend/src/db/client.ts`;
`buildApp` with `fakeTranscriber` and `fakeMinter` from `backend/test/helpers.ts`; an in-test course of three skills
with pools; memory rows written through B29's functions; fixed times through `vi.useFakeTimers({toFake: ["Date"]})`
and `vi.setSystemTime`).

- **Candidates.** With skill one crowned, two of its words due (one of them also weak), one weak and not due, two
  unseen, and the rest not due, the candidates are the two due (oldest first), then the two unseen in pool order,
  then the weak one; an unseen sentence of skill one whose words are not all seen is not a candidate; skill two's
  items, not crowned, are not.
- **Mixed in.** A session of skill two has three exercises of skill one's candidates and nine of skill two, each
  review exercise carrying `skillId` one in the create reply and the skill's own exercises none; with one candidate,
  one review exercise and eleven of skill two; with skill one not crowned, none.
- **Practice.** A practice session has only items of crowned skills, the candidates first, then the other seen items,
  oldest first; it is `kind` `practice` with no skill; answering and completing give xp, hearts and the streak,
  change no crown or unlock, and reply `crownLevel` null, `skillComplete` false and `unlockedSkillIds` `[]`; with a
  crowned skill of three words, the session is filled by the top-up and is shorter than twelve.
- **Body.** `{skillId, kind: "practice"}` and `{}` are 400.
- **Review status.** A session of a reviewed skill with an unreviewed skill's review exercise is `unreviewed`; with
  both skills reviewed, `reviewed`.
- **Nothing to practise.** A learner with no crowned skill gets 409 with that message.
- **Unchanged.** B31's session test passes unchanged.

The test fails on `main`: there are no review candidates and no practice kind.

## Changes

- `backend/src/routes/sessions.ts` (B31): the candidates and their skills' pools, the practice kind, its body rule
  and its completion, and the session's review status.
- `backend/src/services/memory.ts` (B29): the candidate query, if it reads the table.
- `backend/src/services/assembler.ts` (B30): `skillId` on review exercises, and a practice session (no current skill)
  filled with the oldest seen items, then B30's top-up.
- `backend/test/review-mix.test.ts`: new.

## Gate

- **B32-AC-1** — Review candidates are the due, unseen and weak pool items of the learner's crowned skills other than the session's (a sentence only when its words are seen): seen due ones oldest first, then unseen ones by course order and pool position, then weak ones weakest first. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the candidates case).
- **B32-AC-2** — A skill session takes `min(round(sessionLength × reviewShare), candidates)` review exercises from the candidates, none without, each marked with its skill. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the mixed in case).
- **B32-AC-3** — A practice session is made of crowned skills' items only, filled by B30's top-up when short, completes with xp, hearts and streak and no crown or unlock (`crownLevel` null), is 400 for a body with both or neither of `skillId` and `kind`, and is 409 for a learner with no crowned skill. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the practice, body and nothing to practise cases).
- **B32-AC-4** — `backend/test/sessions.test.ts` and `backend/test/assembler.test.ts` pass unchanged, and the four `CI` jobs pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/sessions.test.ts test/assembler.test.ts`; CI's evidence in the PR.
- **B32-AC-5** — A session's `reviewStatus` is `reviewed` only when every `itemIds` and `sourceIds` id of its plan, the review exercises' included, is reviewed. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/review-mix.test.ts` (the review status case).

## Risks

- A learner with many completed skills and no memory (carried over from before B26) has every item of them unseen,
  so every one is a candidate at once; the candidates are capped per session, so review spreads over sessions in
  course order.
- Practice gives xp for review, which some may see as farming; it costs hearts like any session.
