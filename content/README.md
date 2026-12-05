# @bosanski/content — Bosnian curriculum pipeline

Generates the Ljiljan course as a **canonical JSON artifact** (`generated/course.json`) plus reference-audio manifest and native-speaker review tooling. The backend ingests this JSON via its `seed` script — this package never touches a database.

## Pipeline stages

| Command | What it does |
|---|---|
| `npm run blueprint` | Generate the CEFR **A1→B2** skeleton (units/skills per level) → `generated/blueprint.json`. Idempotent (`-- --force` to regenerate). |
| `npm run generate` | Per-skill: vocab, phrases, grammar tip, all 5 exercise types → `generated/skills/<id>.json`, then assemble `generated/course.json`. **Resumable** — skips skills already on disk. |
| `npm run generate-pool` | Grow each skill's sentence pool up to `POOL_SENTENCES_PER_SKILL` (default 24) and write the Bosnian exercise instructions once (when `generated/instructions.json` is missing), then reassemble `course.json`. Append-only; a skill it appends to becomes `unreviewed`. Usage: `npm run generate-pool -w @bosanski/content -- [skillId] [--force]` (`--force` appends up to the target again even to a full skill). Needs a provider key; exits non-zero when a skill or the instructions failed. |
| `npm run validate` | Schema-validate, dedup vocab across skills, hygiene checks (diacritics, one correct answer, targetPhrase present). Non-zero exit on hard failures. |
| `npm run audio` | Azure `bs-BA` TTS, once per voice and by exact text, for each vocab item, each listen and speak target phrase, and the Bosnian strings of the multiple-choice, word-bank and match-pairs exercises → `audio-out/` + `manifest.json`. The manifest records file names (`<hash>.mp3`); the seed builds the URLs from `AUDIO_BASE_URL`. A run with the Azure key adopts, without a request, a text and voice with no entry or a placeholder entry whose `<hash>.mp3` is already in `audio-out/` (recorded with its file name), and synthesizes the other placeholder entries and the entries whose file is missing; the `.mp3` files land in `audio-out/` and are not committed. **Dry-run (`PLACEHOLDER://` entries) when `AZURE_SPEECH_KEY` is unset.** |
| `npm run export-review` | Emit `review-export/<unit>.md` + `.csv` for the native-speaker review. |
| `npm run apply-review` | Apply the reviewer's CSV corrections and flip items `unreviewed → reviewed`. |
| `npm test` / `npm run typecheck` | Offline tests (MockProvider, no network) + typecheck. |

## Generating the full course
The committed content is **A1 only** and hand-authored (no LLM key was present at build time), flagged `reviewStatus: "unreviewed"`. To generate the full A1→B2 course:

```bash
export ANTHROPIC_API_KEY=...   # or OPENAI_API_KEY — the LLM brain is pluggable
export AZURE_SPEECH_KEY=... AZURE_SPEECH_REGION=...   # optional, for real audio
npm run blueprint -w @bosanski/content
npm run generate  -w @bosanski/content
npm run generate-pool -w @bosanski/content -- [skillId] [--force]
npm run validate  -w @bosanski/content
npm run audio     -w @bosanski/content
npm run export-review -w @bosanski/content   # hand this to the native speaker
# ...reviewer fills the CSV correction column...
npm run apply-review -w @bosanski/content -- <unitId>
```

## Environment
`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` (pick one), `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`; optional `AZURE_TTS_VOICES` (comma-separated, default `bs-BA-VesnaNeural`; each text is recorded once per voice; it chooses the lesson audio's voices, not the tutor's, and falls back to `AZURE_TTS_VOICE` when unset), optional `POOL_SENTENCES_PER_SKILL` (positive integer, default 24: the sentences each skill's pool is filled to by `generate-pool`), optional `CONTENT_DATA_ROOT` (override the `generated/`+`audio-out/` output root).

The manifest (`audio-out/manifest.json`) records file names (`<hash>.mp3`), and a placeholder for a text never synthesized. A run with the Azure key adopts, without a request, a text and voice with no entry or a placeholder entry whose `<hash>.mp3` is already in `audio-out/` (recorded with its file name), and synthesizes the other placeholder entries and the entries whose file is missing; the `.mp3` files land in `audio-out/` and are not committed. The seed builds the audio URLs from `AUDIO_BASE_URL`.

> ⚠️ All generated Bosnian is **unreviewed** until a native speaker signs off. Correctness is expected to need a review pass — that's what `export-review`/`apply-review` are for.
