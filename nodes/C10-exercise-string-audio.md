# C10 — exercise-string-audio

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | C06, C09, B18, C01 | none | S |

**Owns:** `content/test/exercise-string-audio.test.ts`
**Resolves:** #101

## Purpose

`synthesizeAudio` (C06, with B18's file names and C09's voice list) records two kinds of text: each vocab item's
`bs` and each `listen_choose` or `speak` exercise's `targetPhrase`. The multiple-choice, word-bank and match-pairs
exercises hold Bosnian strings too, and the seed's word lookup (B23, issue #98) finds a recording for a string only
when the manifest has an entry with exactly that text. Against today's committed course, no multiple-choice prompt
has one, about a third of the word-bank tiles and a quarter of the word-bank answers do, and most en->bs choices
and every match-pairs card do: 234 of the 435 distinct strings have no recording.

This node has the synthesis record those strings too:

- **The strings.** For each `multiple_choice` exercise: its `prompt`, and each of its `choices` unless its
  `translationDirection` is `bs->en` (its choices are English). For each `word_bank` exercise: each of its
  `choices` (the tiles) and its `answer`. For each `match_pairs` exercise: each pair's `bs`, never its `en`. This is
  the list of strings B23 looks up. No other field is added: not `promptEn`, not a word bank's or match pairs'
  `prompt`, not a `listen_choose` exercise's `prompt` or `choices`.
- **Exact text.** Each string is recorded with its exact text: no trimming, no change of case, no change of
  punctuation. `Odakle si` (a multiple-choice choice) and `Odakle si?` (a vocab item) are two texts with two
  recordings, because the seed matches on exact text and the punctuation changes the spoken intonation. There is no
  shared normalisation; on today's course it would save 8 of the 234 strings, about 100 characters.
- **One entry per text and voice.** Each string goes through the same rule as every other text: for each voice of
  the list (C09), the hash is `contentHash(text, voice)`, and the entry is made, kept, adopted or synthesized by
  B18's and C09's rules. A string already seen in the run (a vocab word that is also a tile, a choice in two
  exercises) is requested once and counted as cached, as C06 does for a repeated text. The counts of synthesized
  and cached stay per text and voice.
- **No `audioHash` for them.** The vocab items and the `listen_choose` and `speak` exercises keep their `audioHash`
  (the first voice's hash, C09). The multiple-choice, word-bank and match-pairs exercises get no `audioHash` and no
  new field: the seed finds their recordings by the manifest entry's `text`, so the skill files, `course.json` and
  the course schema (C02) do not change.

The owner's host then needs one more keyed synthesis run (about 3,300 characters per voice on today's course) and
a reseed. This node changes no backend, app or voice-agent code.

## Tests

`content/test/exercise-string-audio.test.ts` (vitest). Like C09's `audio-voices.test.ts`, it sets
`CONTENT_DATA_ROOT` to a temporary folder before importing the module, writes one skill file there and calls
`synthesizeAudio` with an override: a made-up key and region, `voices: ["bs-BA-VesnaNeural", "bs-BA-GoranNeural"]`
and a fake `fetchImpl` that records each request's SSML and answers 200 with a few bytes. The skill has vocab
`zdravo`, `hvala` and `Koliko košta?`; a `speak` exercise with `targetPhrase` `Laku noć`; a `multiple_choice`
exercise (en->bs) with prompt `Kako se kaže 'hello'?` and choices `zdravo`, `molim` and `dobar dan`; a
`multiple_choice` exercise with `translationDirection` `bs->en`, prompt `Šta znači 'hvala'?` and choices
`thank you` and `please`; a `word_bank` exercise with tiles `Koliko`, `košta`, `je` and answer `Koliko košta`; and a
`match_pairs` exercise with pairs `{bs: "zdravo", en: "hello"}` and `{bs: "jedan", en: "one"}`.

- **Every string, every voice.** Over an empty manifest, the manifest after the run has an entry
  `{url: "<hash>.mp3", text, voice}` for each voice and each of: the vocab items, `Laku noć`, both multiple-choice
  prompts, `molim`, `dobar dan`, `Koliko`, `košta`, `je`, `Koliko košta` and `jedan`. It has no entry whose text is
  `thank you`, `please`, `hello` or `one`, nor any other exercise's `prompt` or `promptEn`. Each text is requested
  once per voice (the SSML names the voice), even `zdravo`, which is a vocab item, a choice and a pair's `bs`, and
  each `<hash>.mp3` is written. The skill holds 15 string occurrences, 13 distinct texts: the run makes 26 requests
  and returns `synthesized` 26 and `cached` 4 (`zdravo` again as a choice and as a pair, in both voices).
- **Exact text.** `Koliko košta` and `Koliko košta?` each have their own entries, in both voices, with those exact
  texts.
- **`audioHash`.** The vocab items and the `speak` exercise have `audioHash` equal to
  `contentHash(text, "bs-BA-VesnaNeural")`; the multiple-choice, word-bank and match-pairs exercises have no
  `audioHash` field.
- **Rerun.** A second keyed run makes 0 requests and returns `synthesized` 0 and `cached` 30 (15 occurrences × 2
  voices, repeats included).
- **Dry run.** Without the key and region, a run over an empty manifest sends no request, records a
  `PLACEHOLDER://<hash>.mp3` entry for each of the strings above in each voice and returns `synthesized` 26 and
  `cached` 4.

The test fails on `main`: the run records only the vocab items and target phrases.

## Changes

- `content/src/synthesize-audio.ts` (C06): after a skill's vocab items and target phrases, the strings above go
  through the same per-voice rule, with no `audioHash` stamped for them. The header comment lists the texts recorded.
  B18's and C09's rules for an entry (file names, placeholders, missing files, adoption, the voice list, the dry
  run) are unchanged.
- `content/README.md` (C01): the `npm run audio` row says which texts it records: each vocab item, each listen and
  speak target phrase, and the Bosnian strings of the multiple-choice, word-bank and match-pairs exercises, by exact
  text, once per voice.
- `content/test/exercise-string-audio.test.ts`: new, the cases above.
- `content/test/audio-file-names.test.ts` (B18): its skill has a `multiple_choice` exercise (`b18-u1-s1-l1-e4`,
  prompt `Kako se kaže hello?`, choices `zdravo` and `hvala`), whose prompt is now recorded and whose two choices,
  already vocab items, now count as cached. Exactly these lines change: both `texts` lists (about lines 92 and
  179) gain `"Kako se kaže hello?"`; the `3` of `requests` and `synthesized` at lines 285–286 and of `synthesized`
  at line 325 becomes `4`; the `cached` of `0` at line 256 becomes `2`, and of `3` at line 287 becomes `5`. These
  are frozen lines (B18's and C06's pins): the node's PR needs the owner's `Frozen lines approved at <head>`, and no
  other line of the file changes.
- `content/src/schema.ts`, `content/test/synthesize-audio.test.ts`, C09's `content/test/audio-voices.test.ts`,
  `backend/`, `app/`, `voice-agent/` and the out-of-scope folders do not change.

## Gate

- **C10-AC-1** — A keyed run with the voices Vesna and Goran records a `{url: "<hash>.mp3", text, voice}` entry in each voice for each multiple-choice prompt, each multiple-choice choice unless the direction is `bs->en`, each word-bank tile and answer and each match pair's `bs`, and for no pair's `en`, no `bs->en` choice and no other prompt. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/exercise-string-audio.test.ts` (the every string, every voice case).
- **C10-AC-2** — Each text is requested once per voice in a run, however many vocab items and exercises carry it, and its `<hash>.mp3` is written; on the test's skill (15 string occurrences, 13 distinct texts) the first keyed run makes 26 requests and returns `synthesized` 26 and `cached` 4. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/exercise-string-audio.test.ts` (the every string, every voice case).
- **C10-AC-3** — A string is recorded with its exact text: one that differs from another text only in case or punctuation gets its own entries. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/exercise-string-audio.test.ts` (the exact text case).
- **C10-AC-4** — The vocab items and the `listen_choose` and `speak` exercises keep the first voice's `audioHash`; the multiple-choice, word-bank and match-pairs exercises get none. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/exercise-string-audio.test.ts` (the audioHash case).
- **C10-AC-5** — A second keyed run makes 0 requests and returns `synthesized` 0 and `cached` 30 on the test's skill (15 string occurrences × 2 voices, repeats included). *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/exercise-string-audio.test.ts` (the rerun case).
- **C10-AC-6** — A run without the key and region over an empty manifest sends no request, records a `PLACEHOLDER://<hash>.mp3` entry in each voice for each of these strings and returns `synthesized` 26 and `cached` 4 on the test's skill. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/exercise-string-audio.test.ts` (the dry run case).
- **C10-AC-7** — `content/README.md`'s `npm run audio` row and the header comment of `content/src/synthesize-audio.ts` list the texts the run records, as the code does. *Verify:* the reviewer reads the two against `content/src/synthesize-audio.ts`.
- **C10-AC-8** — C06's `content/test/synthesize-audio.test.ts` and C09's `content/test/audio-voices.test.ts` pass unchanged, and B18's `content/test/audio-file-names.test.ts` passes with only the lines named in Changes changed, under the owner's `Frozen lines approved at <head>` in the PR; `content/src/schema.ts`, `backend/`, `app/`, `voice-agent/` and the out-of-scope folders are unchanged; the four `CI` jobs and the content typecheck pass. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/synthesize-audio.test.ts test/audio-file-names.test.ts test/audio-voices.test.ts`; the reviewer diffs those paths with `main` (for `audio-file-names.test.ts`, only the lines of Changes, and the approval is in the PR); CI's evidence in the PR.

## Risks

- No real Azure request is made in a test (principle 4). The owner's keyed run on the test host is the real check:
  it should synthesize only the new strings (234 distinct ones on today's course, about 3,300 characters per voice,
  about 6,600 for Vesna and Goran, inside Azure's free tier) and adopt or keep every existing text.
- The multiple-choice prompts are whole questions in Bosnian with quoted English words (`Kako se kaže 'hello' na
  bosanskom?`) and, for some, a blank (`Ja ___ da je ovaj film odličan.`). The `bs-BA` voice reads the English word
  with Bosnian sounds, and how it reads `___` is not known. The node sends each string as it is; the owner listens
  to a few of these clips after the run. Changing what is sent for a blank or an English word would change the
  recorded text and is a separate issue.
- The list of strings is written twice: here in the content pipeline and in the seed's lookup (B23, in spec PR #100,
  not yet in the graph on `main`). The two packages share no code, so a change of one list without the other leaves
  strings without a recording or recordings never looked up. A string the seed looks up and the synthesis does not
  record just has no speaker; nothing fails.
- The seed side of the issue's acceptance ("the seed's `wordAudio` then covers every Bosnian string in the test
  course") follows from this node and B23-AC-1, which gives an item to every string with a manifest entry of the same
  text. No test runs the two together, because B23 is not on `main` yet.
- Exact text keeps near-duplicates: 8 strings on today's course differ from another text only in case or final
  punctuation (`Zovem se` and `Zovem se...`, `Koliko košta?` and `koliko košta`), about 100 characters per voice.
- A string edited in the native-speaker review gets a new entry on the next run; the old one stays (the manifest
  never drops an entry, C09), unused by the seed.
- `content/generated/` and `content/audio-out/` stay out of scope: a node may change this code but never run it
  against them. The committed manifest gets the new entries only when the owner runs the synthesis and commits it.
