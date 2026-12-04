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

- **The stage.** `content/src/generate-pool.ts` exports `runGeneratePool({provider?, skillId?, force?}):
  Promise<{written, failed}>` (`written` and `failed` the skill ids, `provider` C03's `LLMProvider`, by default
  the live one). The CLI is `npm run generate-pool -w @bosanski/content -- [skillId] [--force]` and runs after
  `generate`. Without a live provider (`hasLiveProvider()`, C03) it exits 1 before any call; an unknown `skillId`
  exits 1. `POOL_SENTENCES_PER_SKILL` is read when the function is called, default 24; a value that is not a
  positive integer makes the run throw an error naming it.
- **Per skill**, in course order (or the one named): `missing` is `POOL_SENTENCES_PER_SKILL` minus the sentences the
  skill has; a skill with none missing makes no call (unless `--force`, below). The draft call gives the skill's
  level, theme, grammar focus and vocab, the earlier skills' vocab, the skill's existing sentences (so it writes no
  duplicate) and its fixed lesson's Bosnian phrases (which it may reuse with a gloss). The vocab is listed verbatim,
  and the prompt asks that `words` copy vocab texts verbatim. It asks for `missing` new sentences of 2 to 6 words at
  A1 and longer from A2 up, each with its natural English and the vocab texts it practises in `words`, every vocab
  word of the skill in at least two sentences, in ijekavian standard Bosnian with full diacritics.
- **The reply contract.** The draft call and the review call (which reviews the draft as C04's self-review does) go
  through `generateJSON` (C03) with `maxTokens: 8192`, and each returns `{"sentences": [{bs, en, words}]}`, new
  sentences only. Repeats, of an existing sentence or within the reply (same `bs` after C11's normalisation), are
  dropped, and of the rest the first `missing` are kept; fewer are accepted, and a rerun fills the rest. The kept
  list, appended to the skill, is checked with `SkillSchema` and C11's `validateSentences`. A kept list with any
  error, a provider error or a draft that does not parse fails the attempt. A review reply that does not parse, or
  whose kept list has an error, is set aside and the draft's kept list is used. A failed attempt is retried once;
  two failed attempts leave the skill unchanged, and it is reported in `failed`.
- **Append-only.** The kept sentences are appended to the skill file's `sentences`; an existing sentence, the vocab
  and the lessons are never changed, so pool ids stay. Appending any sentence sets the skill's `reviewStatus` to
  `unreviewed`, so new Bosnian is never served as reviewed (principle 3); a skill with nothing appended keeps its
  status. `--force` appends up to `POOL_SENTENCES_PER_SKILL` more sentences to each skill, after the existing ones,
  even when it has its target.
- **Instructions.** When `instructions.json` (C11's `INSTRUCTIONS_PATH`) is missing, one call writes it: the reply is
  `{<key>: {bs, en}}` with all seven of C11's `INSTRUCTION_KEYS`, each a short Bosnian imperative with its English,
  with the same retry rule (a reply that does not parse or lacks a key fails the attempt). The file is written with
  `reviewStatus` `unreviewed`. Instructions are written only when the file is missing: an existing file, with or
  without `--force`, gets no call and is not changed.
- **The exit.** The stage writes every skill that succeeded, reassembles `course.json` (C04's `assembleCourse`,
  which C11 makes copy the instructions) and exits non-zero when any skill or the instructions failed.
- **Docs.** `content/README.md` (C01) adds the stage to the pipeline's steps, before `audio` and `export-review`,
  with its usage line, and names `POOL_SENTENCES_PER_SKILL`; `content/package.json` (C01) gains the `generate-pool`
  script.

## Tests

`content/test/generate-pool.test.ts` (vitest, a temporary `CONTENT_DATA_ROOT` with an in-test blueprint and skill
files, a scripted fake provider passed to `runGeneratePool`; no key, no network).

- **Fills the gap.** With `POOL_SENTENCES_PER_SKILL=4` and a reviewed skill with one sentence, a run appends three
  sentences after it, keeps the first unchanged, sets the skill's `reviewStatus` to `unreviewed`, and the prompt sent
  names the skill's vocab verbatim and its grammar focus; the calls pass `maxTokens: 8192`.
- **Fewer accepted, more cut.** A reply with two new sentences of the three missing appends two, and a rerun asks
  for one; a reply with five appends the first three.
- **Cached.** A second run makes no LLM call and changes no file; a skill with nothing appended keeps its status.
- **Append-only under --force.** With `--force` and a full skill, the new sentences come after the existing ones,
  nothing existing changes and nothing is removed; an existing `instructions.json` is not called for or changed.
- **Duplicates dropped.** A reply that repeats an existing sentence with other case, or repeats one of its own,
  gets the repeat dropped.
- **Instructions once.** Without `instructions.json`, one call writes the file with all seven keys and `reviewStatus`
  `unreviewed`; a second run makes none; a reply lacking a key is retried and, failing twice, writes no file and
  makes the stage exit non-zero.
- **A bad reply.** A skill whose two drafts both fail C11's errors (a `words` text that is no vocab), or whose
  provider throws twice, is left unchanged and listed in `failed`, the other skills are written, and the stage
  exits non-zero.
- **Self-review fallback.** A review reply that is not JSON, and one whose list has a C11 error, keep the validated
  draft.
- **Settings and arguments.** `POOL_SENTENCES_PER_SKILL=0` and `=abc` make `runGeneratePool` reject naming the
  variable; an unknown `skillId` makes it reject naming the id before any call; the CLI, run as a child process with
  no provider key in its environment, exits 1 without writing a file.
- **Reassembled.** `course.json` holds the new sentences after the run.
- **The script.** `content/package.json` has `generate-pool`, and the README names it, its usage and
  `POOL_SENTENCES_PER_SKILL`.

The test fails on `main`: there is no `generate-pool` stage.

## Changes

- `content/src/generate-pool.ts`: new, the stage, its CLI entry and its prompts.
- `content/package.json`, `content/README.md` (C01): the script and the docs.
- `content/test/generate-pool.test.ts`: new. C04's skill generation and its prompt do not change;
  `content/generated/` does not change (out of scope).

## Gate

- **C12-AC-1** — A run appends at most the missing number of sentences (`POOL_SENTENCES_PER_SKILL`, default 24) to each skill, keeping the first ones of a longer reply and accepting fewer, drops repeats, leaves every existing sentence, the vocab and the lessons unchanged, and sets a skill it appended to `unreviewed`. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the fills the gap, fewer accepted, append-only and duplicates cases).
- **C12-AC-2** — A second run makes no LLM call, and instructions are written once, with all seven keys, only when `instructions.json` is missing. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the cached and instructions once cases).
- **C12-AC-3** — A skill whose attempts fail twice (a C11 error, a provider error or an unparsable draft) is left unchanged and reported, the others are written, and the stage exits non-zero. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the bad reply case).
- **C12-AC-4** — A review reply that does not parse or has a C11 error keeps the draft, and `course.json` holds the new sentences afterwards. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the fallback and reassembled cases).
- **C12-AC-5** — An invalid `POOL_SENTENCES_PER_SKILL` throws naming it, and an unknown skill or no live provider exits 1 before any call. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the settings and arguments case).
- **C12-AC-6** — `content/package.json` defines `generate-pool` and the README names the stage, its usage and `POOL_SENTENCES_PER_SKILL`; the content tests pass unchanged and the four `CI` jobs pass. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/generate-pool.test.ts` (the script case); CI's evidence in the PR.

## Risks

- The pools' quality is the LLM's until the native-speaker review; they are `unreviewed` like the rest (principle 3).
  Appending to a reviewed skill marks the whole skill unreviewed until its unit is reviewed again.
- A full run is 29 skills of two calls each, about the cost of one `generate` run; the owner pays it.
- `words` is the model's claim (C11's risk); the prompt asks for verbatim copies and the reviewer sees it.
- `generate --force` (C04) rewrites a skill file and resets its pool and ids. Never run it on a skill with
  sentences.
