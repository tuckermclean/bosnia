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

`assembleSession(input)` takes the current skill's pool items (words and sentences), the neighbouring skills' items
(for distractors), the instructions, the learner's states of those items (B29's `loadMemory`), a list of review
candidates (pool items of other skills with their states; empty until B32), the settings (B28), the time and a
32-bit seed, and returns a plan: an ordered list of exercises, each with its kind, type, tier, role, item ids and
payload (B28).

- **Size.** `n` is `sessionLength`; `r` is `round(n × reviewShare)` when there are review candidates, else 0; the
  current skill gets `n − r`.
- **The current skill's items**, in this order: weak items (B29), then due ones, by `next_due`; then new words (no
  state) in pool order, at most `newItems`; then the other seen items, oldest `last_seen` first. A sentence is
  eligible only when every word of its `words` is seen (has a state) or belongs to another skill.
- **Exercises per item.** A new word gets two: a recognition kind and a production kind. A seen item gets one: a
  recognition kind at strength 1 or 2, a production kind from 3. Among the kinds an item can have (B28), the seed
  picks. Items are taken in the order above until the current skill's count is reached. With too few items, exercises of
  the taken items are added until the count is reached: first one `match` of four words that each have a
  recognition exercise (at most one per session), then, item by item in the same order and round after round, one
  exercise of a kind the item does not have yet in the plan; when no item has a kind left, the session is shorter.
- **Review exercises.** The first `r` candidates, as given (B32 orders them), get one exercise each, by the same
  strength rule.
- **Order.** The exercises are sorted by tier, ties in seeded order. Then, from the start, where an exercise has the
  same type as the one before it, the nearest later exercise of another type is moved up before it, unless that
  would put a production exercise ahead of its item's recognition in this session; if none can move, the two stay.
  So every new word is recognised before it is produced, a type repeats only where nothing else fits, and the
  difficulty rises.
- **Deterministic.** The same input gives the same plan; nothing reads a clock or `Math.random`.

## Tests

`backend/test/assembler.test.ts` (vitest; fixture pools of 12 words and 8 sentences in two skills, with memory
states and fixed times; no database).

- **A first session.** With no memory: 12 exercises (settings default, no candidates), the first four words of the
  pool only, each with a recognition then a later production exercise, no sentence; the four remaining exercises
  are one `match` of those four words and three more exercises of kinds they do not have yet.
- **Weak and due first.** With memory marking two words weak and one due, those three come first among the items, and
  only `newItems` new words appear.
- **Sentences.** A sentence is in no plan until each of its words has a state; then it can be.
- **Strength.** A seen word at strength 2 gets a recognition kind, at 4 a production kind.
- **Review share.** With six candidates and `reviewShare` 0.25, three exercises are candidates' and nine the skill's;
  with none, all twelve are the skill's.
- **Order.** Over 200 seeds on the fixture: every new word's recognition comes before its production; no two
  neighbours share a type where the plan has another type that could move there; the mean tier of the last third is
  above that of the first third.
- **Pinned.** For one fixture and seed `12345`, the plan's kinds and item ids equal a list written in the test.
- **Deterministic.** The same input twice gives equal plans; another seed a different plan.
- **Small pool.** A skill of three words gives a plan of at most twelve exercises, with no item more than twice.

The test fails on `main`: there is no assembler.

## Changes

- `backend/src/services/assembler.ts`: new.
- `backend/test/assembler.test.ts`: new. B28's and B29's modules are used, not changed.

## Gate

- **B30-AC-1** — A session has `sessionLength` exercises, `round(n × reviewShare)` of them review when there are candidates, otherwise all the current skill's, and fewer only when the pool is too small. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the first session, review share and small pool cases).
- **B30-AC-2** — Weak items, then due ones, then at most `newItems` new words, then the oldest seen are taken; a sentence only once its words are seen. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the weak and due first and sentences cases).
- **B30-AC-3** — A new word gets a recognition and a production exercise; a seen item one, recognition at strength 1 or 2 and production from 3. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the first session and strength cases).
- **B30-AC-4** — Every new word's recognition precedes its production, no type repeats where another fits, and difficulty rises (the last third's mean tier above the first's), over 200 seeds. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the order case).
- **B30-AC-5** — The same input and seed give the same plan, pinned for seed `12345`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/assembler.test.ts` (the pinned and deterministic cases).
- **B30-AC-6** — The four `CI` jobs and the backend typecheck pass. *Verify:* CI's evidence in the PR.

## Risks

- The pinned plan changes with any change of the order rules or the PRNG; that is its purpose, and a later node
  that changes them supersedes B30-AC-5.
- Twelve exercises with four new words introduce a skill's twelve words over about three sessions, where one fixed
  lesson used some of them once. The settings tune it.
- "Difficulty rises" is the tier order, not a measure of the learner; a review item of tier 1 can follow tier 4
  only where the type rule moved it.
