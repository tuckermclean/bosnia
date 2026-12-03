# C12 — pool-generation

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | C11, C01, C03, C04 | none | M |

**Owns:** `content/src/generate-pool.ts`, `content/test/generate-pool.test.ts`
**Resolves:** #103

## Purpose

Stage 2 of SPEC.md's "Adaptive sessions". C11 gives each skill an optional sentence pool and the course optional
Bosnian instructions, but nothing writes them. The owner generates the curriculum on their own machine with their
keys (principle 1); this node adds the stage they run for the pools. The content itself is the owner's: the node
commits none.

- **The stage.** `npm run generate-pool -w @bosanski/content [skillId] [--force]` runs after `generate`. For each
  skill of the blueprint in course order (or the one named), it asks the LLM (C03) for the skill's missing
  sentences: `POOL_SENTENCES_PER_SKILL` (env, default 24) minus the sentences it has. The prompt gives the skill's
  level, theme, grammar focus and vocab, the earlier skills' vocab, the skill's existing sentences (so it writes no
  duplicate) and its fixed lesson's Bosnian phrases (which it may reuse with a gloss). It asks for sentences of
  2 to 6 words at A1 and longer from A2 up, each with its natural English, the vocab texts it practises in
  `words`, every vocab word of the skill in at least two sentences, and ijekavian standard Bosnian with full
  diacritics. A second call reviews the draft as C04's self-review does; a review that does not parse keeps the draft.
- **Append-only.** The new sentences are appended to the skill file's `sentences`; an existing sentence, the vocab,
  the lessons and the review status are never changed, so pool ids stay. A skill that already has enough sentences
  makes no call, unless `--force`, which still only appends up to the target, after the existing ones. A
  sentence the reply repeats (same `bs` after trimming and lower-casing) is dropped.
- **Instructions.** When the course has no `instructions` (or with `--force`), one call writes them for C11's keys,
  each a short Bosnian imperative with its English; with them present, it makes no call.
- **Validated before writing.** Each skill's result must pass `SkillSchema` and C11's sentence errors, or the skill
  is retried once and then reported and left unchanged; the stage exits non-zero when any skill failed, after
  writing the others.
- **Reassembled.** `course.json` is reassembled from the skill files at the end (C04's `assembleCourse`).
- **Docs.** `content/README.md` (C01) adds the stage to the pipeline's steps, before `audio` and `export-review`,
  and names `POOL_SENTENCES_PER_SKILL`; `content/package.json` (C01) gains the `generate-pool` script.

## Tests

`content/test/generate-pool.test.ts` (vitest, a temporary `CONTENT_DATA_ROOT` with an in-test blueprint and skill
files, a scripted fake provider; no key, no network).

- **Fills the gap.** With `POOL_SENTENCES_PER_SKILL=4` and a skill with one sentence, a run appends three sentences
  after it, keeps the first unchanged, and the prompt sent names the skill's vocab and grammar focus.
- **Cached.** A second run makes no LLM call and changes no file.
- **Append-only under --force.** With `--force` and a full skill, nothing existing changes and nothing is removed.
- **Duplicates dropped.** A reply that repeats an existing sentence with other case gets that sentence dropped.
- **Instructions once.** A course without instructions gets one call and every key of C11; a second run makes none.
- **A bad reply.** A skill whose two replies both fail C11's errors (a `words` text that is no vocab) is left
  unchanged, the other skills are written, and the stage reports it and exits non-zero.
- **Self-review fallback.** A review reply that is not JSON keeps the validated draft.
- **Reassembled.** `course.json` holds the new sentences after the run.
- **The script.** `content/package.json` has `generate-pool`, and the README names it and `POOL_SENTENCES_PER_SKILL`.

The test fails on `main`: there is no `generate-pool` stage.

## Changes

- `content/src/generate-pool.ts`: new, the stage and its prompts.
- `content/package.json`, `content/README.md` (C01): the script and the docs.
- `content/test/generate-pool.test.ts`: new. C04's skill generation and its prompt do not change;
  `content/generated/` does not change (out of scope).

## Gate

- **C12-AC-1** — A run appends exactly the missing number of sentences (`POOL_SENTENCES_PER_SKILL`, default 24) to each skill, leaves every existing sentence, the vocab, the lessons and the review status unchanged, and drops repeats. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the fills the gap, append-only and duplicates cases).
- **C12-AC-2** — A second run, and instructions already present, make no LLM call. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the cached and instructions once cases).
- **C12-AC-3** — A skill whose replies fail validation twice is left unchanged and reported, the others are written, and the stage exits non-zero. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the bad reply case).
- **C12-AC-4** — A self-review that does not parse keeps the draft, and `course.json` holds the new sentences afterwards. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the fallback and reassembled cases).
- **C12-AC-5** — `content/package.json` defines `generate-pool` and the README names the stage and `POOL_SENTENCES_PER_SKILL`; the content tests pass unchanged and the four `CI` jobs pass. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the script case); CI's evidence in the PR.

## Risks

- The pools' quality is the LLM's until the native-speaker review; they are `unreviewed` like the rest (principle 3).
- A full run is 29 skills of two calls each, about the cost of one `generate` run; the owner pays it.
- `words` is the model's claim (C11's risk); the prompt asks for it and the reviewer sees it.
