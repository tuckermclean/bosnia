# B28 — exercise-templates

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B27, B01, R02 | B29, B30, B33 | M |

**Owns:** `backend/src/learning-settings.ts`, `backend/src/services/exercise-templates.ts`, `backend/test/exercise-templates.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". A session's exercises are not written by anyone: each is built from pool
items (B27) by a template, so the only Bosnian a learner sees is the reviewed pool. This node writes the
templates and the one module of learning settings; nothing calls them yet (B30 and B31 do).

- **Kinds.** Each kind has an exercise type, a tier (SPEC.md's design, 1 easiest) and a role:

  | Kind | Type | Tier | Role | From |
  |---|---|---|---|---|
  | `word_meaning` | `multiple_choice`, `bs->en` | 1 | recognition | a word |
  | `word_listen` | `listen_choose` | 1 | recognition | a word with a playable recording |
  | `match` | `match_pairs` | 2 | recognition | four words |
  | `word_produce` | `multiple_choice`, `en->bs` | 2 | production | a word |
  | `word_say` | `speak` | 2 | production | a word |
  | `sentence_meaning` | `multiple_choice`, `bs->en` | 3 | recognition | a sentence |
  | `sentence_listen` | `listen_choose` | 3 | recognition | a sentence with a playable recording |
  | `sentence_build` | `word_bank`, `en->bs` | 4 | production | a sentence |
  | `sentence_say` | `speak` | 4 | production | a sentence |

  A playable recording is an `audio` entry whose url is `http://` or `https://`.
- **Payloads** have today's exercise shape (`prompt`, `promptEn`, `translationDirection`, `answer`, `choices`,
  `pairs`, `targetPhrase`, `audio`, `audioUrl`). Multiple choice: the answer is the item's `en` (`bs->en`) or `bs`
  (`en->bs`), with up to three distractors of the same field. Listen and choose: the `targetPhrase` is the item's
  `bs`, the answer its `en`, with up to three English distractors. Match pairs: the four words' `bs` and `en`. Word
  bank: the answer is the sentence's `bs`, its tiles the sentence split on spaces plus two distractor tiles (three
  for six tokens or more), none equal to a sentence token ignoring case. Speak: the `targetPhrase` is the item's
  `bs`. `audio` is the item's list, `audioUrl` its first url (listen and speak). Multiple choice, match pairs and word
  bank carry `wordAudio: [{text, audio}]` for each of their Bosnian strings that is a pool item's `bs` with
  recordings (issue #98's shape). The choices and tiles are shuffled.
- **Prompts.** A prompt is the instruction of its kind (C11's keys: `translate`, `choose_word`, `listen`, `match`,
  `say`, `translate_sentence`, `build`), `bs` for `prompt` and `en` for `promptEn`, followed by `: ` and the item's
  text where the kind shows one (the `bs` for meaning kinds, the `en` for produce and build kinds). Without the
  instruction in the pool, `prompt` is the English one.
- **Distractors** come from the items of the same kind (words or sentences) of the same skill, then of the skill
  before and the skill after it in course order: never the answer's own text (compared trimmed and lower-cased),
  never two with one text. A word whose skill and neighbours give no distractor gets no multiple-choice or listen
  kind; tiles come from the skill's other sentences and words.
- **Bosnian from the pool only.** Every Bosnian string of a payload is a pool item's `bs`, a space-separated token of
  one, or an instruction's `bs` followed by one of those.
- **Seeded.** All choice goes through one PRNG (`createRng(seed)`, 32-bit, mulberry32), so a template given the same
  item, pool and seed gives the same payload.
- **Settings** (`backend/src/learning-settings.ts`): `loadLearningSettings(env)` returns `lessonMode`
  (`LESSON_MODE`: `fixed` or `sessions`, default `fixed`), `sessionLength` (`SESSION_LENGTH`, an integer 4 to 30,
  default 12), `reviewShare` (`SESSION_REVIEW_SHARE`, 0 to 1, default 0.25), `newItems` (`SESSION_NEW_ITEMS`, 1 to 10,
  default 4) and `completeSessions` (`SKILL_COMPLETE_SESSIONS`, 1 to 10, default 2). An unset or empty variable
  takes its default; any other invalid value throws an error naming the variable. `.env.example` (R02) and
  `backend/README.md` (B01) list them with their defaults.

## Tests

`backend/test/exercise-templates.test.ts` (vitest; in-memory pool items of three skills, with and without
instructions and recordings; no database).

- **Each kind.** For a word and a sentence, each kind's type, tier, role, item ids and payload fields are as in the
  table and the payload rules: the right answer among the choices exactly once, four pairs for `match`, the tiles
  holding every sentence token and the distractor count, the audio fields for listen and speak.
- **Prompts.** With the instructions, `prompt` is `<instruction bs>: <text>` and `promptEn` the English one; without
  them, `prompt` is the English one.
- **Distractors.** Taken from the same skill first, then the neighbours; never the answer's text in other case; a
  skill and neighbours with a single word give that word no multiple-choice or listen kind.
- **Listen needs a recording.** An item whose audio is only placeholders gets no listen kind.
- **Pool strings only.** For every kind over the fixture, each Bosnian string of the payload is a pool `bs`, a token
  of one, or an instruction followed by one.
- **wordAudio.** A multiple choice `en->bs` lists each choice that has recordings, with its audio list.
- **Seeded.** The same item, pool and seed give equal payloads; over 20 seeds the choice order of one exercise
  differs at least once.
- **Settings.** No variables give the numeric defaults and a lesson mode of `fixed` or `sessions` (which one is
  not asserted here: B33 switches it and pins it); each variable is read; `SESSION_LENGTH=3`, `LESSON_MODE=adaptive` and
  `SESSION_REVIEW_SHARE=2` each throw an error naming the variable; an empty value takes the default.

The test fails on `main`: neither module exists.

## Changes

- `backend/src/services/exercise-templates.ts`, `backend/src/learning-settings.ts`: new.
- `.env.example` (R02), `backend/README.md` (B01): the settings.
- `backend/test/exercise-templates.test.ts`: new. No route, table or app file changes.

## Gate

- **B28-AC-1** — Each kind builds its type, tier, role, item ids and today's payload shape from a word or sentence, with the answer among the choices once, four match pairs, word-bank tiles holding the sentence plus the distractor tiles, and the item's audio on listen and speak. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the each kind and wordAudio cases).
- **B28-AC-2** — Prompts are the pool's instruction followed by the item's text, or the English instruction without one. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the prompts case).
- **B28-AC-3** — Distractors come from the same skill, then the neighbours, never repeat the answer's text, and a kind without a distractor or a playable recording is not built. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the distractors and listen cases).
- **B28-AC-4** — Every Bosnian string of every payload comes from the pool. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the pool strings case).
- **B28-AC-5** — The same item, pool and seed give the same payload, and seeds vary it. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the seeded case).
- **B28-AC-6** — `loadLearningSettings` gives the defaults, reads each variable and throws on an invalid value naming the variable; `.env.example` and the backend README list the settings. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/exercise-templates.test.ts` (the settings case); the default lesson mode `fixed` is unpinned (the reviewer reads it; B33 pins the switched default); the reviewer reads the docs.
- **B28-AC-7** — The four `CI` jobs and the backend typecheck pass. *Verify:* CI's evidence in the PR.

## Risks

- A distractor from a neighbouring skill may be a word the learner has not met; it is only ever a wrong choice.
- Two words with the same English (`hello` for `zdravo` and `dobar dan`) could make a `bs->en` question ambiguous;
  distractors never share the answer's text, but a homonymous gloss with different text (`hello / good day`) can
  still appear. The review export shows the glosses.
- Word-bank tiles split on spaces keep punctuation on the last token (`si?`), as the fixed lessons' tiles do.
