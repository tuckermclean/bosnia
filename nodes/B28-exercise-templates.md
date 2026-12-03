# B28 — exercise-templates

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B27, B01, B03, R02 | B29, B30 | M |

**Owns:** `backend/src/learning-settings.ts`, `backend/src/services/exercise-templates.ts`, `backend/test/exercise-templates.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". A session's exercises are not written by anyone: each is built from pool
items (B27) by a template, so the only Bosnian a learner sees is the reviewed pool. This node writes the
templates and the one module of learning settings; nothing calls them yet (B30 and B31 do).

- **Kinds.** Each kind has an exercise type, a tier (SPEC.md's design, 1 easiest), a role and an instruction key
  (C11's `INSTRUCTION_KEYS`):

  | Kind | Type | Tier | Role | Key | From |
  |---|---|---|---|---|---|
  | `word_meaning` | `multiple_choice`, `bs->en` | 1 | recognition | `translate` | a word |
  | `word_listen` | `listen_choose` | 1 | recognition | `listen` | a word with a playable recording |
  | `match` | `match_pairs` | 2 | recognition | `match` | four words |
  | `word_produce` | `multiple_choice`, `en->bs` | 2 | production | `choose_word` | a word |
  | `word_say` | `speak` | 2 | production | `say` | a word |
  | `sentence_meaning` | `multiple_choice`, `bs->en` | 3 | recognition | `translate_sentence` | a sentence |
  | `sentence_listen` | `listen_choose` | 3 | recognition | `listen` | a sentence with a playable recording |
  | `sentence_build` | `word_bank`, `en->bs` | 4 | production | `build` | a sentence |
  | `sentence_say` | `speak` | 4 | production | `say` | a sentence |

  A playable recording is an `audio` entry whose url is `http://` or `https://`.
- **The module's exports** (`backend/src/services/exercise-templates.ts`):
  - `PoolItem`, the type of B27's row in camelCase: `{id, skillId, kind, orderIndex, bs, en, words, audio,
    reviewStatus}`.
  - `TemplateContext`: `{skill, previous, next, instructions}`, where `skill` is the item's own skill's word and
    sentence items in pool order, `previous` and `next` those of its neighbours (`[]` at either end of the course),
    and `instructions` the instruction items. A neighbour is the previous and the next skill in course order: units
    by `order`, then skills by `order`, across unit boundaries.
  - `KINDS`: the table above, in its order, as `{kind, type, translationDirection?, tier, role, key}`.
  - `kindsFor(item, ctx)`: the kinds of the table, in table order, that `buildExercise` can build for the item on
    its own: word kinds for a word, sentence kinds for a sentence, never `match` (it is never an item's own kind).
    It draws nothing.
  - `buildExercise(kind, items, ctx, rng)`: `{kind, type, tier, role, itemIds, sourceIds, payload}`, or `null` when
    the kind cannot be built from those items. `items` is one item, or four words for `match`. `itemIds` is
    `[wordId]` for a word kind, the four ids for `match`, and `[sentenceId]` for a sentence kind. `sourceIds` is
    below.
  - `createRng(seed)` and `shuffle(list, rng)`, below.
- **Payloads** have today's exercise shape (`prompt`, `promptEn`, `translationDirection`, `answer`, `choices`,
  `pairs`, `targetPhrase`, `audio`, `audioUrl`, `wordAudio`).
  - Multiple choice: the answer is the item's `en` (`bs->en`) or `bs` (`en->bs`); `choices` is the answer and its
    distractors (below), shuffled.
  - Listen and choose: the `targetPhrase` is the item's `bs`, the answer its `en`, `choices` the answer and its
    English distractors, shuffled.
  - Match pairs: `pairs` are the four words' `{bs, en}` in the order given; the four `bs` texts are distinct and the
    four `en` texts are distinct, compared case-insensitively, or the kind is not built.
  - Word bank: the answer is the sentence's `bs`; the tiles go in `choices`: the sentence's space tokens and the
    distractor tiles (below), shuffled.
  - Speak: the `targetPhrase` is the item's `bs`.
  - `audio` is the item's list and `audioUrl` its first playable url (absent when none is playable), on listen and
    speak.
  - Multiple choice, match pairs and word bank carry `wordAudio: [{text, audio}]`: one entry, in order of first
    appearance, for each Bosnian string of the payload (an `answer`, a choice, a pair's `bs`, a tile) that equals
    exactly the `bs` of an item of `ctx` (`skill`, `previous` or `next`) with a playable recording, with the `audio`
    of the first such item in that order (`skill`, then `previous`, then `next`, each in pool order).
    `ExercisePayload` (`backend/src/db/schema.ts`, B03) gains
    `wordAudio?: {text: string; audio: {voice: string; url: string}[]}[]` (issue #98's shape).
- **Prompts.** A kind's prompt uses its key's instruction. With the instruction in `ctx.instructions`, `prompt` is
  its `bs` and `promptEn` its `en`, each followed by `: ` and the item's text where the kind shows one: the `bs` for
  `word_meaning` and `sentence_meaning`, the `en` for `word_produce` and `sentence_build`; listen, match and say kinds
  show none. Without the instruction, `prompt` is the key's English fallback, followed in the same way, and
  `promptEn` is omitted. The fallbacks: `translate` "Translate", `translate_sentence` "Translate the sentence",
  `choose_word` "Choose the Bosnian word", `listen` "Listen and choose", `match` "Match the pairs", `build` "Build the
  sentence", `say` "Say it".
- **Distractors** (multiple choice and listen). The candidates are the other items of the same item kind (words, or
  sentences) of the item's own skill, shuffled by the rng, then those of the previous skill, shuffled, then those of
  the next, shuffled (three shuffles, always in that order, each of the whole list). The distractors are the first 3
  candidates whose text in the answer's field (`en` or `bs`), trimmed and lower-cased, differs from the answer's and
  from each one taken before. A kind is built with at least 1 distractor; with none it is not built, and `kindsFor`
  leaves it out.
- **Distractor tiles** (word bank). The candidates are the space tokens of the skill's other sentences, in pool
  order, then the space tokens of its words' `bs`, in pool order, kept as they are (punctuation kept), without a
  token equal, ignoring case, to a token of the sentence or to an earlier candidate. They are shuffled by the rng,
  and the first 2 are taken (3 for a sentence of six tokens or more); fewer when there are fewer.
- **Bosnian from the pool only.** The Bosnian fields of a payload are `prompt`, `answer` and `choices` (for `en->bs`
  and the word bank), `pairs[].bs`, `targetPhrase` and `wordAudio[].text`. Each is a pool item's `bs` or a space
  token of one, except `prompt`, which is an instruction's `bs` or an English fallback, alone or followed by `: ` and
  a pool item's `bs` or `en`.
- **Source ids.** `sourceIds` names everything Bosnian the payload shows, so B31 can tag a session by what it shows,
  not only by its own items. The payload's Bosnian strings are those of the fields above, with a `prompt` counted as
  the text after its `: ` (when that text is a `bs`). `sourceIds` holds, without repeats, the id of every item of
  `ctx` (`skill`, then `previous`, then `next`, each in pool order) whose `bs` equals one of those strings exactly,
  or, for a word-bank tile, has a space token equal to it; then `instruction-<key>` when `prompt` uses the kind's
  instruction (none for an English fallback). It may repeat ids of `itemIds`. It is kept on the plan (B30) and
  never sent to the app (B31).
- **Seeded.** All choice goes through one PRNG, mulberry32, exported as `createRng(seed)`:

  ```ts
  export function createRng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  ```

  `shuffle(list, rng)` returns a new list, shuffled by Fisher–Yates from the last index down: for `i` from
  `length − 1` to 1, `j = floor(rng() · (i + 1))`, swap `i` and `j`. `buildExercise` draws in this order: the
  distractors' three shuffles (or the tiles' shuffle), then the choices' shuffle; match pairs and speak draw nothing.
  A caller passes one rng for a whole session (B30), not a seed per template, so a template given the same items,
  context and rng state gives the same payload.
- **Settings** (`backend/src/learning-settings.ts`): `loadLearningSettings(env)` returns a `LearningSettings` with
  `lessonMode` (`LESSON_MODE`: `fixed` or `sessions`, default `fixed`), `sessionLength` (`SESSION_LENGTH`, an integer
  4 to 30, default 12), `reviewShare` (`SESSION_REVIEW_SHARE`, a decimal 0 to 1, default 0.25), `newItems`
  (`SESSION_NEW_ITEMS`, an integer 1 to 10, default 4), `completeSessions` (`SKILL_COMPLETE_SESSIONS`, an integer 1 to
  10, default 2), `memoryScheme` (`MEMORY_SCHEME`: `leitner`, the only value for now, default `leitner`) and
  `leitnerIntervalsDays: number[]` (`LEITNER_INTERVALS_DAYS`: exactly five comma-separated non-negative integers,
  default `0,1,3,7,16`). An integer matches `/^\d+$/` after trimming; the share matches `/^\d+(\.\d+)?$/` after
  trimming; every range includes its ends. Parsing follows `backend/src/env.ts` (B02): a zod schema in which an
  unset or empty variable takes its default, and any other invalid value throws an error naming the variable.
  `.env.example` (R02) and `backend/README.md` (B01) list them with their defaults.

## Tests

`backend/test/exercise-templates.test.ts` (vitest; in-memory pool items of three skills in two units, with and
without instructions and recordings; no database).

- **Each kind.** For a word and a sentence, each kind's type, tier, role, item ids and payload fields are as in the
  table and the payload rules: the right answer among the choices exactly once, four pairs for `match`, the tiles
  holding every sentence token and the distractor count, the audio fields for listen and speak, `audioUrl` the first
  playable url when the first entry is a placeholder.
- **Match.** Four words of which two share a `bs` ignoring case, or two share an `en`, give `null`.
- **Prompts.** With the instructions, `prompt` is `<instruction bs>: <text>` and `promptEn` `<instruction en>:
  <text>`, with the text of the table's rule and none for listen, match and say; without them, `prompt` is the
  English fallback followed the same way and there is no `promptEn`.
- **Distractors.** Taken from the same skill first, then the previous skill, then the next, across a unit boundary;
  never the answer's text in other case, never two with one text; a skill and neighbours with a single word give that
  word no multiple-choice or listen kind in `kindsFor`, and `buildExercise` gives `null` for them.
- **Tiles.** A sentence of four tokens gets two distractor tiles from the skill's other sentences and words, none
  equal ignoring case to a sentence token, with their punctuation kept; one of six tokens gets three; a skill with
  too few candidates gives fewer.
- **Listen needs a recording.** An item whose audio is only placeholders gets no listen kind.
- **Pool strings only.** For every kind over the fixture, each Bosnian field of the payload is a pool `bs`, a token of
  one, or for `prompt` an instruction or fallback followed by a pool text.
- **wordAudio.** A multiple choice `en->bs` lists each choice that has a playable recording in `ctx`, with its audio
  list, and no choice without one; a string equal to the `bs` of an item outside `ctx` (in no skill of the context)
  gets no entry.
- **Source ids.** A `word_produce` (`en->bs`) whose distractor is a word of the previous skill lists that word's id
  in `sourceIds`, with the answer's own id; a `word_meaning` (`bs->en`, English choices) lists only its own item and
  its instruction; a word bank lists the items its distractor tiles come from; a prompt with the instruction adds
  `instruction-<key>`, and one with the English fallback none.
- **The PRNG.** `createRng(12345)`'s first three values equal a list written in the test, computed from the code
  above; `shuffle` with an rng stub that returns a scripted sequence gives the Fisher–Yates result written in the
  test; `buildExercise("word_meaning", …)` with a recording stub draws the three distractor shuffles and then the
  choice shuffle, and the numbers of draws equal the lengths the rule gives.
- **Seeded.** The same items, context and seed give equal payloads; over 20 seeds the choice order of one exercise
  differs at least once.
- **Settings.** No variables give the numeric defaults, `memoryScheme` `leitner`, `leitnerIntervalsDays`
  `[0, 1, 3, 7, 16]` and a lesson mode of `fixed` or `sessions` (which one is not asserted here: the switch pins
  it); each variable is read, the ends of every range accepted; `SESSION_LENGTH=3`, `SESSION_LENGTH=12.5`,
  `LESSON_MODE=adaptive`, `SESSION_REVIEW_SHARE=2`, `SESSION_REVIEW_SHARE=NaN`, `MEMORY_SCHEME=fsrs`,
  `LEITNER_INTERVALS_DAYS=0,1,3,7` and `LEITNER_INTERVALS_DAYS=0,1,-3,7,16` each throw an error naming the variable;
  an empty value takes the default.

The test fails on `main`: neither module exists.

## Changes

- `backend/src/services/exercise-templates.ts`, `backend/src/learning-settings.ts`: new.
- `backend/src/db/schema.ts` (B03): `wordAudio` on `ExercisePayload`.
- `.env.example` (R02), `backend/README.md` (B01): the settings.
- `backend/test/exercise-templates.test.ts`: new. No route, table or app file changes.

## Gate

- **B28-AC-1** — Each kind builds its type, tier, role, item ids and today's payload shape from a word, four words or a sentence, with the answer among the choices once, four match pairs with distinct texts, word-bank tiles in `choices` holding the sentence plus the distractor tiles, the item's audio and first playable url on listen and speak, and `wordAudio` for the Bosnian strings with recordings. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the each kind, match, tiles and wordAudio cases).
- **B28-AC-2** — Prompts are the pool's instruction for the kind's key followed by the item's text where the kind shows one, with `promptEn`, or the English fallback without `promptEn`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the prompts case).
- **B28-AC-3** — Distractors come from the same skill, then the previous, then the next in course order, never repeat the answer's text, and a kind without a distractor or a playable recording is not built. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the distractors and listen cases).
- **B28-AC-4** — Every Bosnian field of every payload comes from the pool, and `sourceIds` names every item of the context and the instruction it comes from (a neighbour's `en->bs` choice included). *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the pool strings and source ids cases).
- **B28-AC-5** — `createRng` is mulberry32, `shuffle` is Fisher–Yates from the last index down, `buildExercise` draws distractors then the choice shuffle, and the same items, context and seed give the same payload while seeds vary it. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the PRNG and seeded cases).
- **B28-AC-6** — `loadLearningSettings` gives the defaults (`memoryScheme` and `leitnerIntervalsDays` included), reads each variable and throws on an invalid value naming the variable; `.env.example` and the backend README list the settings. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the settings case); the default lesson mode `fixed` is unpinned (the reviewer reads it; the switch pins the new default); the reviewer reads the docs.
- **B28-AC-7** — The four `CI` jobs and the backend typecheck pass. *Verify:* CI's evidence in the PR.

## Risks

- A distractor from a neighbouring skill may be a word the learner has not met; it is only ever a wrong choice.
- Two words with the same English (`hello` for `zdravo` and `dobar dan`) could make a `bs->en` question ambiguous;
  distractors never share the answer's text, but a homonymous gloss with different text (`hello / good day`) can
  still appear. The review export shows the glosses.
- Word-bank tiles split on spaces keep punctuation on the last token (`si?`), as the fixed lessons' tiles do.
- B23 (issue #98, planned in spec PR #100) also gives `ExercisePayload` a `wordAudio` of the same shape; whichever is
  built second keeps the one field.
