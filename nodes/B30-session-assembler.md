# B30 — session-assembler

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B28, B29 | B31, B32 | M |

**Owns:** `backend/src/services/assembler.ts`, `backend/test/assembler.test.ts`
**Resolves:** #103

## Purpose

Stage 3 of SPEC.md's "Adaptive sessions". With the templates (B28) and learner memory (B29), something must choose a
session's items and exercises and put them in order. This node is that choice, as a pure function, so tests pin
its output from a seed; B31 stores and serves it.

- **The input.** `assembleSession(input)` takes:
  - `skillId`: the current skill's id (B32 adds `null`, for a practice session with no current skill);
  - `pool`: a `Map` from skill id to that skill's word and sentence `PoolItem`s (B28), holding the current skill,
    its neighbours, and each review candidate's skill and its neighbours (for distractors);
  - `skillOrder`: every skill id in course order (units by `order`, then skills by `order`), from which a skill's
    neighbours are found;
  - `instructions`: the instruction items;
  - `memory`: B29's `loadMemory` map of the learner's states of those items;
  - `reviewCandidates`: pool items of other skills, in the order B32 gives them (`[]` until B32);
  - `settings`: B28's `LearningSettings`;
  - `now`: the time, a `Date`;
  - `seed`: a 32-bit unsigned integer.

  It returns the plan: an ordered list of `{kind, type, tier, role, itemIds, sourceIds, payload}` (B28's
  `buildExercise`). `sourceIds` stays on the plan for B31's review status; B31 never sends it to the app.
  Due and weak are B29's `getMemoryScheme(settings)`'s `isDue(state, now)` and `isWeak(state)`.
- **Pool order** is a skill's words by `orderIndex`, then its sentences by `orderIndex`. A sentence is eligible
  when every pool id of its `words` is in `memory` (seen) or belongs to another skill (an earlier one, C11): an
  earlier skill's words count as seen.
- **Size.** `n` is `sessionLength`; `r` is `min(Math.round(n × reviewShare), reviewCandidates.length)` (JavaScript's
  `Math.round`, so 2.5 rounds to 3); the current skill gets `c = n − r`.
- **The current skill's items**, in this order:
  1. weak items, by strength, then pool order;
  2. due items that are not weak, by `next_due`, then pool order;
  3. new words (no state), in pool order;
  4. eligible sentences with no state, in pool order (new words and these together are at most `newItems`);
  5. the other seen items, by `last_seen`, oldest first, then pool order.
- **Exercises per item.** A new word gets two: a recognition, then a production. An eligible sentence with no state
  gets one recognition. A seen item gets one: a recognition at strength 1 or 2, a production from 3. An item with
  no state outside the current skill (a review candidate) gets a recognition. An item whose role has no kind in
  B28's `kindsFor` takes the other role (a word with no recognition kind gets production only, and a new one then
  gets one exercise). `match` is never an item's own kind.
- **Budget.** Items are taken in the order above while the current skill has fewer than `c` exercises. When a new
  word needs two and only one is left, it is skipped and the scan goes on to the next item that needs one. With
  too few items, exercises of the taken items are added until `c` is reached: first one `match` of the first four
  taken words, in item order, that each have a recognition exercise (at most one per session, and none when B28
  builds none), then, item by item in the same order and round after round, one exercise of the top-up kind: one of
  the item's `kindsFor` kinds that is not yet in the plan for that item, of either role (below); when no item has a
  kind left, the session is shorter.
- **Review exercises.** The first `r` candidates, in the given order, get one exercise each, by the same rule, built
  with their own skill's context.
- **Draws.** One rng, B28's `createRng(seed)`, serves the whole session and is passed to every `buildExercise`;
  nothing reads a clock or `Math.random`. The draws come in this order: for each exercise as the plan is built
  (the current skill's items in the order above, a new word's recognition before its production, then the top-up,
  then the review exercises), the kind pick, then `buildExercise`'s own draws (distractors, then the choice
  shuffle); then the order step's shuffle below. The kind pick is `kinds[floor(rng() · kinds.length)]`, where
  `kinds` is, in `KINDS` order:
  - for an item's own exercise, the item's `kindsFor` kinds of the role it takes;
  - for a top-up exercise, the item's `kindsFor` kinds not yet in the plan for it, of both roles.

  The top-up's `match` makes no kind pick: its kind is fixed, and only its own `buildExercise` draws.
- **Order.** The exercises are shuffled with B28's `shuffle`, then stably sorted by tier and, within a tier, a
  recognition before a production (so an item's recognition sorts before its production, as `match` does before a
  word's production in tier 2). Then one pass from the start: where an exercise has the same type as the one before
  it, the swap moves up before it the nearest later exercise of another type whose move puts no production ahead of a
  recognition sharing an item id with it (`match` included, so a word's production never moves ahead of a `match`
  holding that word); the exercises between keep their order and move one place down. If none qualifies, the two
  stay. The pass is a loop whose postcondition is the order test's predicate: every two neighbours of one type have
  no later exercise of another type that could move between them. So every new word is recognised before it is
  produced, a type repeats only where nothing else fits, and the difficulty rises.
- **Deterministic.** The same input gives the same plan.

## Tests

`backend/test/assembler.test.ts` (vitest; fixture pools of 12 words and 8 sentences in two skills, with memory
states and fixed times; no database).

- **A first session.** With no memory: 12 exercises (settings default, no candidates), the first four words of the
  pool only, each with a recognition then a later production exercise, no sentence; the four remaining exercises
  are one `match` of those four words and three more exercises of kinds they do not have yet.
- **Weak and due first.** With memory marking two words weak (strength 1 and 2) and one due, the two weak come
  first, strength 1 before 2, then the due one, and only `newItems` new items appear.
- **Two slots, one left.** With 11 one-exercise items ahead of the new words, the first new word is skipped and the
  next one-exercise item takes the last slot.
- **Sentences.** A sentence is in no plan until each of its words has a state; then, unseen, it takes one
  recognition exercise and counts against `newItems` with the new words.
- **Strength.** A seen word at strength 2 gets a recognition kind, at 4 a production kind; a word whose skill and
  neighbours give it no distractor and no playable recording gets production only.
- **Review share.** With six candidates and `reviewShare` 0.25, three exercises are candidates' and nine the skill's;
  with two candidates, two and ten; with none, all twelve are the skill's.
- **Order.** Over 200 seeds on the fixture: every new word's recognition comes before its production; no two
  neighbours share a type where the plan has another type that could move there; the mean tier of the last third is
  above that of the first third.
- **Pinned.** For one fixture and seed `12345`, the plan's kinds and item ids equal a list written in the test. The
  list is derived from the rules above and B28's (mulberry32, `shuffle`, the draw order, the top-up's kind pick and
  the swap), independently of the implementation: by hand, or by a scratch script outside the repository, with the
  derivation in the PR.
- **Deterministic.** The same input twice gives equal plans; another seed a different plan.
- **Source ids.** Every exercise of the plan carries B28's `sourceIds` for its items and context.
- **Small pool.** A skill of three words gives a plan of at most twelve exercises with no (item, kind) pair twice,
  every item's exercises of distinct kinds.

The test fails on `main`: there is no assembler.

## Changes

- `backend/src/services/assembler.ts`: new.
- `backend/test/assembler.test.ts`: new. B28's and B29's modules are used, not changed.

## Gate

- **B30-AC-1** — A session has `sessionLength` exercises, `min(round(n × reviewShare), candidates)` of them review, otherwise all the current skill's, and fewer only when the pool is too small. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the first session, review share and small pool cases).
- **B30-AC-2** — Weak items (by strength), then due ones (by `next_due`), then new words and then eligible unseen sentences, at most `newItems` together, then the oldest seen are taken, a new word needing two slots skipped when one is left. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the weak and due first, two slots and sentences cases).
- **B30-AC-3** — A new word gets a recognition and a production exercise, an unseen sentence one recognition, a seen item one (recognition at strength 1 or 2, production from 3), and an item without a kind of its role the other role. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the first session, sentences and strength cases).
- **B30-AC-4** — Every new word's recognition precedes its production, no type repeats where another fits, and difficulty rises (the last third's mean tier above the first's), over 200 seeds. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the order case).
- **B30-AC-5** — The same input and seed give the same plan, pinned for seed `12345` by a list derived from the rules (the top-up's kind pick and the swap included), and each exercise keeps B28's `sourceIds`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the pinned, deterministic and source ids cases).
- **B30-AC-6** — The four `CI` jobs and the backend typecheck pass. *Verify:* CI's evidence in the PR.

## Risks

- The pinned plan changes with any change of the order rules or the PRNG; that is its purpose, and a later node
  that changes them supersedes B30-AC-5.
- Twelve exercises with four new words introduce a skill's twelve words over about three sessions, where one fixed
  lesson used some of them once. The settings tune it.
- "Difficulty rises" is the tier order, not a measure of the learner; a review item of tier 1 can follow tier 4
  only where the type rule moved it.
