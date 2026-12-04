# C09 — voice-list-synthesis

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | C06, B18, C01, R02, D07, D09 | C10, C11 | S |

**Owns:** `content/test/audio-voices.test.ts`
**Resolves:** #84

## Purpose

`synthesizeAudio` (C06, with B18's file-name manifest) synthesizes each text in one voice: `AZURE_TTS_VOICE`, by
default `bs-BA-VesnaNeural`, read when the module is imported. Azure has a second Bosnian neural voice,
`bs-BA-GoranNeural`. A learner who hears a female and a male speaker gets better listening practice than one who
hears a single voice. The app's voice setting (A18) and the seed's list of voices (B22) need a manifest that holds
each text in both voices.

This node has the synthesis read a list of voices and record every text once per voice:

- **The voice list.** `AZURE_TTS_VOICES` holds voice ids separated by commas, for example
  `bs-BA-VesnaNeural,bs-BA-GoranNeural`. Each id is trimmed; empty items and repeats are dropped; the order is kept.
  When it is unset, or empty after that, the list is the one voice of `AZURE_TTS_VOICE`, or `bs-BA-VesnaNeural`
  when that is unset too, so a single-voice setup works as it does today. The list is read when `synthesizeAudio`
  runs, not when the module is imported. Its override (`SynthEnv`) takes an optional `voices` list that replaces
  the environment's.
- **One entry per text and voice.** For each text (a vocab item's `bs`, a `listen_choose` or `speak` exercise's
  `targetPhrase`) and each voice of the list, the hash is `contentHash(text, voice)`, and the entry is made or kept
  by B18's rules: a keyed run synthesizes a missing pair to `<hash>.mp3` and records the file name; a dry run
  records a new pair as `PLACEHOLDER://<hash>.mp3`. The manifest's entry stays `{url, text, voice}`. The counts of
  synthesized and cached are per text and voice.
- **Files already in the folder are adopted.** With the key and region, a pair with no manifest entry, or with a
  `PLACEHOLDER://` entry, whose `<hash>.mp3` already exists in the audio folder (`AUDIO_DIR`) is recorded with its
  file name and counted as cached, with no request. The file name is the hash of its text and voice, so a file
  made by hand or by an earlier run that lost its manifest is the right audio. (The owner's test host has all 386
  texts in both voices in `content/audio-out/`, synthesized by hand, without manifest entries for the second voice.)
- **`audioHash` is the first voice's.** The vocab item or exercise keeps one `audioHash`: the hash of its text in
  the first voice of the list. With the default list it is the same hash as today. The seed (B22) finds the other
  voices' entries in the manifest by the text of that entry, so the skill files and `course.json` carry no new field
  and the course schema (C02) does not change.

The voice agent's `AZURE_TTS_VOICE` (V03) is a separate setting and is unchanged: the tutor's voice stays one per
deployment. This node changes no voice-agent, backend or app code.

## Tests

`content/test/audio-voices.test.ts` (vitest). Like B18's `audio-file-names.test.ts`, it sets `CONTENT_DATA_ROOT` to
a temporary folder before importing the module, writes one skill file there with two vocab items and a `speak`
exercise, and calls `synthesizeAudio` with an override: a made-up key and region and a fake `fetchImpl` that
records each request's SSML and answers 200 with a few bytes. It sets and restores `AZURE_TTS_VOICES` and
`AZURE_TTS_VOICE` around the cases that read them.

- **Two voices.** With `voices: ["bs-BA-VesnaNeural", "bs-BA-GoranNeural"]` over an empty manifest, each text is
  requested once per voice (the SSML's `<voice name="…">` names it), both `<hash>.mp3` files are written, and the
  manifest has an entry `{url: "<hash>.mp3", text, voice}` for each text and voice. Each vocab item's and the
  exercise's `audioHash` is `contentHash(text, "bs-BA-VesnaNeural")`.
- **Rerun.** A second run with the same list sends no request and counts every text and voice as cached.
- **Adoption.** With the Vesna entries in the manifest and their files present, and the Goran files present in
  `audio-out/` with no entries (and, for one text, a `PLACEHOLDER://` Goran entry), a two-voice run sends no
  request, records each Goran entry with its file name and counts it as cached.
- **The environment's list.** With no `voices` override, `AZURE_TTS_VOICES` set to
  `" bs-BA-VesnaNeural , bs-BA-GoranNeural,,bs-BA-VesnaNeural"` gives the two voices in that order; with it unset
  and `AZURE_TTS_VOICE` set to `bs-BA-GoranNeural`, one voice, Goran; with both unset, one voice, Vesna.
- **Dry run.** Without the key and region, a two-voice run sends no request and records a
  `PLACEHOLDER://<hash>.mp3` entry for each text and voice.

The test fails on `main`: the run synthesizes one voice only and reads no voice list.

## Changes

- `content/src/synthesize-audio.ts` (C06): the voice list above; one entry per text and voice; the adoption of an
  existing file on a keyed run; `audioHash` from the first voice; `SynthEnv` gains `voices?: string[]`. The header
  comment says what the manifest records per voice and names `AZURE_TTS_VOICES`. B18's rules for an entry (file
  names, placeholders, missing files, the dry run) are unchanged.
- `content/README.md` (C01): the keys paragraph names `AZURE_TTS_VOICES`, its default, and that each text is
  recorded once per voice.
- `README.md` (R02), the single-host section's lesson-audio steps (D09): the synthesis command passes
  `AZURE_TTS_VOICES` from `compose/.env` too, and the steps say that a run with two voices records both and that
  files already in `content/audio-out/` are adopted without a request.
- `compose/.env.example` (D07): a commented `AZURE_TTS_VOICES=bs-BA-VesnaNeural,bs-BA-GoranNeural` line beside the
  Azure settings, saying it chooses the voices of the lesson audio only; the tutor keeps `AZURE_TTS_VOICE`.
- `content/test/audio-voices.test.ts`: new, the cases above.
- `content/src/schema.ts`, `content/test/synthesize-audio.test.ts`, B18's `content/test/audio-file-names.test.ts`,
  `voice-agent/`, `backend/`, `app/` and the out-of-scope folders do not change.

## Gate

- **C09-AC-1** — A keyed run with the voices Vesna and Goran requests each text once per voice, writes both `<hash>.mp3` files, and records a `{url: "<hash>.mp3", text, voice}` entry for each text and voice. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-voices.test.ts` (the two voices case).
- **C09-AC-2** — Every vocab item's and exercise's `audioHash` is the hash of its text in the first voice of the list. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-voices.test.ts` (the two voices case), and `npm run test -w @bosanski/content -- --maxWorkers=2 test/synthesize-audio.test.ts` passes unchanged.
- **C09-AC-3** — A second keyed run with the same voices sends no request and counts every text and voice as cached. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-voices.test.ts` (the rerun case).
- **C09-AC-4** — On a keyed run, a text and voice with no manifest entry or a `PLACEHOLDER://` entry, whose `<hash>.mp3` is already in the audio folder, is recorded with its file name and counted as cached, with no request. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-voices.test.ts` (the adoption case).
- **C09-AC-5** — Without a `voices` override, the list is `AZURE_TTS_VOICES` (trimmed, empty items and repeats dropped, order kept), else `AZURE_TTS_VOICE` alone, else `bs-BA-VesnaNeural` alone. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-voices.test.ts` (the environment's list case).
- **C09-AC-6** — A run without the key and region with two voices sends no request and records a `PLACEHOLDER://<hash>.mp3` entry for each text and voice. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-voices.test.ts` (the dry run case).
- **C09-AC-7** — `content/README.md`, the README's lesson-audio steps and `compose/.env.example` name `AZURE_TTS_VOICES`, its default, and that it chooses the lesson audio's voices and not the tutor's. *Verify:* the reviewer reads the three against `content/src/synthesize-audio.ts`.
- **C09-AC-8** — B18's `content/test/audio-file-names.test.ts` and C06's `content/test/synthesize-audio.test.ts` pass unchanged; `content/src/schema.ts`, `voice-agent/`, `backend/`, `app/` and the out-of-scope folders are unchanged; the four `CI` jobs and the content typecheck pass. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-file-names.test.ts test/synthesize-audio.test.ts`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- No real Azure request is made in a test (principle 4). The owner's keyed run with two voices on the test host is
  the real check; there it should adopt the hand-made files and synthesize nothing.
- Adoption trusts a file's name: a `<hash>.mp3` left half-written by an interrupted run, or a file of a few bytes,
  is recorded as the audio. Deleting the file makes the next keyed run synthesize it again.
- The adoption of a `PLACEHOLDER://` entry's existing file narrows B18's rule that a placeholder entry is
  synthesized: it still is when its file is missing. B18's test makes its placeholder cases with no files; if it
  places a file for one, that test and this node disagree, and the node stops and asks.
- The manifest never drops an entry: a voice removed from the list keeps its entries, and the seed (B22) still
  offers that voice.
- Until C09 is built, a keyed run follows B18's rule: every `PLACEHOLDER://` entry is synthesized again, even
  when its `<hash>.mp3` is already in `content/audio-out/`. On the owner's test host that resynthesizes every
  Vesna text whose committed entry is still a placeholder, over the hand-made file. It is harmless (the same text
  and voice, inside Azure's free tier), and a keyed run after C09 adopts those files instead.
- Two voices double the synthesis (about 9,000 characters for the current 386 texts), well inside Azure's free tier.
- `content/generated/` and `content/audio-out/` stay out of scope: a node may change this code but never run it
  against them.
