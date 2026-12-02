# B22 — seed-audio-voices

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B06, B18, B03 | none | S |

**Owns:** `backend/test/seed-audio-voices.test.ts`
**Resolves:** #84

## Purpose

`seedCourse` (B06, with B18's `AUDIO_BASE_URL` rule) gives each exercise one reference-audio URL, `audioUrl`, from
the manifest entry of its `audioHash`. With C09 the manifest holds each text once per voice (Vesna and Goran),
while the exercise keeps the one `audioHash` of the first voice. The app's voice setting (A18) needs every voice's
URL.

This node has the seed give each exercise with reference audio a list of its voices:

- **`audio`.** For an exercise whose `audioHash` has a manifest entry, the payload gets
  `audio: [{voice, url}, …]`: first the entry of its `audioHash`, then every other manifest entry with the same
  `text` and another `voice`, ordered by voice id. Each `url` is built from its entry by B18's table (a file name
  becomes `<AUDIO_BASE_URL>/<file>`, or `PLACEHOLDER://<hash>.mp3` without a base; a placeholder or an absolute
  URL stays as it is). A voice whose text was never synthesized keeps its placeholder in the list; the app skips
  it (A05's `isPlayableAudioUrl`).
- **`audioUrl` is kept.** `audioUrl` is the first entry's `url`, the value B18 gives it, so a client that reads
  only `audioUrl` keeps working.
- **Misses as before.** An exercise without an `audioHash`, or whose `audioHash` has no manifest entry, gets neither
  field; the hit and miss counts are unchanged (one per exercise with an `audioHash`).
- **Voice ids are internal.** The `voice` field holds the manifest's voice id (e.g. `bs-BA-GoranNeural`), which the
  app maps to its own label and never shows (A18). No other payload field carries a voice id.

The seed reads the voices from the manifest, so it needs no voice setting of its own. `ExercisePayload`
(`backend/src/db/schema.ts`, B03) gains the optional `audio` field; the lesson route (B07) returns the payload as
stored, so the app gets the list with no route change.

## Tests

`backend/test/seed-audio-voices.test.ts` (vitest, PGlite through `createTestDb()` from `backend/test/helpers.ts`). It
seeds a small in-test course and manifest and reads the exercises' payloads back from the database.

- **Two voices.** An exercise whose `audioHash` is its text's Vesna entry, with a Goran entry for the same text,
  both file names, and `audioBaseUrl` `https://audio.example.test/audio`, gets `audio` with the Vesna then the
  Goran entry, each `{voice, url: "https://audio.example.test/audio/<hash>.mp3"}`, and `audioUrl` equal to the
  first `url`.
- **The stamped voice first.** An exercise whose `audioHash` is the Goran entry gets the Goran entry first and
  `audioUrl` from it.
- **One voice.** An exercise whose text has one entry gets a one-item `audio` list and the same `audioUrl` as
  B18 gives it.
- **Placeholders.** A text whose Goran entry is `PLACEHOLDER://<hash>.mp3` keeps that URL in the list, with and
  without a base; with no base, the file-name entries are placeholders too (B18's rule).
- **Misses and counts.** An exercise without an `audioHash`, and one whose `audioHash` is not in the manifest, get no
  `audio` and no `audioUrl`; the returned hit and miss counts are one per exercise with an `audioHash`, as before.
- **Other texts stay apart.** An entry for another text, in either voice, is in no other exercise's list.
- **Voice ids.** The only payload strings holding `Vesna` or `Goran` are the `audio` entries' `voice` fields.

The test fails on `main`: the seed writes no `audio` field.

## Changes

- `backend/scripts/seed-course.ts` (B06): the `audio` list and `audioUrl` as above, with the manifest indexed by
  text once per seed. The header comment says what the payload carries per voice. `seedCourse`'s signature and the
  CLI and `maybeAutoSeed` callers are unchanged.
- `backend/src/db/schema.ts` (B03): `ExercisePayload` gains `audio?: { voice: string; url: string }[]`. The table
  and the DDL do not change (the payload is `jsonb`).
- `backend/test/seed-audio-voices.test.ts`: new, the cases above.
- B18's `backend/test/seed-audio-url.test.ts`, `backend/test/auto-seed.test.ts`, `backend/test/integration.test.ts`,
  the routes, `content/`, `app/` and the out-of-scope folders do not change.

## Gate

- **B22-AC-1** — An exercise whose text has manifest entries in two voices gets `audio` with one `{voice, url}` per voice, its `audioHash`'s entry first and the rest ordered by voice id, each `url` built by B18's rule from `audioBaseUrl`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-voices.test.ts` (the two voices and stamped voice first cases).
- **B22-AC-2** — `audioUrl` is the first `audio` entry's `url`; an exercise with one voice gets a one-item list and the `audioUrl` B18 gives it. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-voices.test.ts` (the two voices and one voice cases), and `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-url.test.ts` passes unchanged.
- **B22-AC-3** — A voice whose entry is a `PLACEHOLDER://` URL keeps it in the list, with and without a base. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-voices.test.ts` (the placeholders case).
- **B22-AC-4** — An exercise without an `audioHash` or with one the manifest lacks gets no `audio` and no `audioUrl`, the hit and miss counts are as before, and another text's entries are in no exercise's list but its own. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-voices.test.ts` (the misses and counts and other texts cases).
- **B22-AC-5** — Voice ids appear in a seeded payload only as the `audio` entries' `voice` fields. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-voices.test.ts` (the voice ids case).
- **B22-AC-6** — `backend/test/seed-audio-url.test.ts`, `backend/test/auto-seed.test.ts` and `backend/test/integration.test.ts` pass unchanged; the routes, `content/`, `app/` and the out-of-scope folders are unchanged; the four `CI` jobs and the backend typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-url.test.ts test/auto-seed.test.ts test/integration.test.ts`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- The list holds whatever voices the manifest has for a text, including a voice no longer in C09's list: the
  manifest never drops an entry.
- The other voices are found by the `audioHash` entry's `text`. A text changed in a skill file without a new
  synthesis run keeps its old `audioHash` and so its old voices, as `audioUrl` does today.
- The committed manifest is all Vesna placeholders until the owner runs the synthesis with two voices and commits
  it (`content/audio-out/` is out of scope), so every exercise has a one-voice list until then.
- The payload grows by one entry per voice; with two voices that is negligible.
- A change of the manifest or of `AUDIO_BASE_URL` needs a reseed (the seed upserts, B06).
