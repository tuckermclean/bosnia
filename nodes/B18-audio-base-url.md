# B18 — audio-base-url

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B06, C06, C01, B01, A05, A06 | A18, B22, B23, B27, C09, C10, D09 | S |

**Owns:** `content/test/audio-file-names.test.ts`, `backend/test/seed-audio-url.test.ts`, `app/__tests__/reference-audio.test.tsx`
**Resolves:** #73

## Purpose

Every listen-and-repeat item is silent today. All entries of the committed `content/audio-out/manifest.json` are
`PLACEHOLDER://<hash>.mp3`. A run of `npm run audio -w @bosanski/content` with the Azure key (C06) records
`audio-out/<hash>.mp3`, a path relative to the content package. The seed (B06) copies the entry's `url` into each
exercise's `audioUrl` unchanged. The app plays only `http(s)` URLs (`isPlayableAudioUrl`, A05), so neither form
plays (`SPEC.md`, OD4). A keyed run also synthesizes nothing over the committed manifest: a placeholder entry
counts as cached (C06's risks).

This node takes OD4's default. The manifest records file names, not URLs: a synthesized text's entry has the
`url` `<hash>.mp3`, a bare file name. A text that was never synthesized keeps its `PLACEHOLDER://<hash>.mp3`
entry. The seed builds each exercise's `audioUrl` from an `AUDIO_BASE_URL` setting, so the same manifest works
wherever the files are hosted:

| Manifest entry's `url` | `AUDIO_BASE_URL` set | `AUDIO_BASE_URL` unset or empty |
|---|---|---|
| a file name, `<hash>.mp3` | `<AUDIO_BASE_URL>/<hash>.mp3` | `PLACEHOLDER://<hash>.mp3` |
| a relative path, `audio-out/<hash>.mp3` (an older keyed run) | `<AUDIO_BASE_URL>/<hash>.mp3` (its last segment) | `PLACEHOLDER://<hash>.mp3` |
| `PLACEHOLDER://<hash>.mp3` | unchanged | unchanged |
| an absolute `http://` or `https://` URL | unchanged | unchanged |

Trailing slashes of `AUDIO_BASE_URL` are dropped, so the URL has one `/` before the file name. A placeholder entry
stays a placeholder even with `AUDIO_BASE_URL` set: its text has no file anywhere, and an `https` URL would give
the app a play button that fails. The manifest's distinction between a file name and a placeholder is what makes
this possible.

`synthesizeAudio` with the Azure key and region treats an entry as cached only when its `url` is a file name (or
an older `audio-out/` path) and that file exists in the audio folder (`AUDIO_DIR`, C02). A placeholder entry, or a
file-name entry whose file is missing (the files are not in git, so a fresh checkout has none), is synthesized
again and recorded with its file name. A dry run (no key) keeps every existing entry as it is, a file-name entry
included, and records a new text as a placeholder, as today.

The app already plays an `http(s)` URL and skips a placeholder (A05, A06); this node changes no app code. An app
test pins that behaviour, so the URL the seed builds is the one the app plays.

The compose stack's hosting of the files, its default `AUDIO_BASE_URL` and the documented synthesis command are
D09's. The Kubernetes path (`deploy/`, D03) does not set `AUDIO_BASE_URL`, so it keeps serving placeholders.

## Tests

No test uses a key, Docker or the network (principle 4).

`content/test/audio-file-names.test.ts` (vitest). Like C06's test, it sets `CONTENT_DATA_ROOT` to a temporary
folder before importing the module, writes one skill file there, and calls `synthesizeAudio` with an override: a
made-up key and region and a fake `fetchImpl` that records each request and answers 200 with a few bytes.

- **File names.** A keyed run over an empty manifest writes `<hash>.mp3` in the temporary `audio-out/` with the
  fake's bytes, for each new text, and records each entry with the `url` `<hash>.mp3` (no folder, no scheme).
- **Placeholders are synthesized.** A keyed run over a manifest whose entries are all `PLACEHOLDER://<hash>.mp3`
  sends one request per entry, counts them as synthesized, not cached, and records each with its file name.
- **Missing files are synthesized.** A keyed run over a manifest of file-name entries synthesizes the entries
  whose file is missing from `audio-out/`, and counts the ones whose file exists as cached without a request.
- **Dry run keeps file names.** A run without the key over a manifest with a file-name entry keeps that entry
  unchanged, makes no request, and records a new text as `PLACEHOLDER://<hash>.mp3`.

`backend/test/seed-audio-url.test.ts` (vitest, PGlite through `createTestDb()` from `backend/test/helpers.ts`). It
seeds a small in-test course with exercises whose `audioHash` values point at manifest entries of each form in
the table above, and reads the exercises' payloads back from the database.

- **Base URL.** With `audioBaseUrl` `https://audio.example.test/audio/`, a file-name entry's exercise gets
  `https://audio.example.test/audio/<hash>.mp3`, and an `audio-out/<hash>.mp3` entry's the same form.
- **No base URL.** With no `audioBaseUrl`, and with an empty one, a file-name entry's exercise gets
  `PLACEHOLDER://<hash>.mp3`.
- **Placeholders and absolute URLs.** A `PLACEHOLDER://` entry's exercise keeps its URL with and without a base;
  an `https://` entry's keeps its URL.
- **Counts.** The audio hits and misses are counted as before: an `audioHash` with no manifest entry gets no
  `audioUrl` and counts as a miss.
- **Environment.** `maybeAutoSeed`, with `CONTENT_DIR` pointing at a temporary folder that holds a small
  `generated/course.json` and an `audio-out/manifest.json` with a file-name entry, and `AUDIO_BASE_URL` set, seeds
  the exercise with the URL built from it; with `AUDIO_BASE_URL` unset, with the placeholder. (`CONTENT_DIR` is read
  when the module is imported, so the test sets it first and imports the module afresh, e.g. with
  `vi.resetModules()`.)

`app/__tests__/reference-audio.test.tsx` (jest-expo). It mocks `expo-audio`'s `useAudioPlayer` and
`useAudioPlayerStatus`, records the source each `useAudioPlayer` call gets, and renders `ListenChoose` (A06) and
`RecordExercise` (A05) with an exercise's `audioUrl`.

- **An https URL plays.** With `https://example.test/audio/<hash>.mp3`, `useAudioPlayer` gets that URL, the play
  button is enabled, and pressing it calls the player's `play`.
- **A placeholder is skipped.** With `PLACEHOLDER://<hash>.mp3`, `useAudioPlayer` gets `null`, the play button is
  disabled, "Audio not available yet" is shown, pressing it calls no `play`, and the render logs no
  `console.error`.

The content and backend tests fail on `main` today: a keyed run records `audio-out/<hash>.mp3` and counts a
placeholder entry as cached, and `seedCourse` copies the manifest's `url` unchanged. The app test passes on
`main`: it pins behaviour that already exists.

## Changes

- `content/src/synthesize-audio.ts` (C06):
  - a synthesized text's manifest entry gets the `url` `<hash>.mp3`;
  - with the key and region, an entry counts as cached only when its `url` is a file name (or an `audio-out/`
    path) whose file exists in `AUDIO_DIR`; otherwise the text is synthesized and its entry replaced;
  - a dry run keeps every existing entry and records a new text as `PLACEHOLDER://<hash>.mp3`, as today;
  - the header comment says what the manifest records.
- `backend/scripts/seed-course.ts` (B06): `seedCourse(db, course, manifest = {}, options = {})` takes an
  optional `audioBaseUrl` and builds each exercise's `audioUrl` by the table above; an existing caller that passes
  three arguments keeps working. The CLI passes `process.env.AUDIO_BASE_URL`. The header comment names the
  setting.
- `backend/src/auto-seed.ts` (B06): `maybeAutoSeed` passes `process.env.AUDIO_BASE_URL` to `seedCourse`.
- `backend/README.md` (B01): where it describes the seed's `CONTENT_DIR`, it describes `AUDIO_BASE_URL`: the
  address the synthesized files are served from; unset, every exercise keeps a placeholder.
- `content/README.md` (C01): the `npm run audio` row and the keys paragraph say that the manifest records file
  names, that a run with the Azure key synthesizes the placeholder entries and the entries whose file is
  missing, that the `.mp3` files land in `audio-out/` and are not committed, and that the seed builds the URLs
  from `AUDIO_BASE_URL`.
- `content/test/audio-file-names.test.ts`, `backend/test/seed-audio-url.test.ts`,
  `app/__tests__/reference-audio.test.tsx`: new, the cases above.
- `content/src/schema.ts` (the manifest's schema stays `{url, text, voice}`), `content/audio-out/` and
  `content/generated/` (out of scope), `content/test/synthesize-audio.test.ts`, the app's code, `compose/`,
  `deploy/` and `DEPLOY.md` do not change.

## Gate

- **B18-AC-1** — A run of `synthesizeAudio` with the Azure key and region writes each new text's audio to `<hash>.mp3` in the audio folder and records the entry with the `url` `<hash>.mp3`, a bare file name. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-file-names.test.ts` (the file names case).
- **B18-AC-2** — With the key and region, a `PLACEHOLDER://` entry, and a file-name entry whose file is missing from the audio folder, are synthesized and recorded with their file name; a file-name entry whose file exists counts as cached and sends no request. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-file-names.test.ts` (the placeholders and missing files cases).
- **B18-AC-3** — A run without the key keeps every existing manifest entry unchanged, makes no request, and records a new text as `PLACEHOLDER://<hash>.mp3`. *Verify:* `npm run test -w @bosanski/content -- --maxWorkers=2 test/audio-file-names.test.ts` (the dry run case), and `npm run test -w @bosanski/content -- --maxWorkers=2 test/synthesize-audio.test.ts` passes unchanged.
- **B18-AC-4** — With an `audioBaseUrl`, `seedCourse` gives an exercise whose manifest entry is a file name (or an `audio-out/` path) the `audioUrl` `<base without trailing slashes>/<hash>.mp3`; with none or an empty one, `PLACEHOLDER://<hash>.mp3`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-url.test.ts` (the base URL and no base URL cases).
- **B18-AC-5** — `seedCourse` keeps a `PLACEHOLDER://` entry's URL and an absolute `http(s)` entry's URL unchanged, with or without a base, and counts audio hits and misses as before. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-url.test.ts` (the placeholders and absolute URLs and counts cases).
- **B18-AC-6** — `maybeAutoSeed` and the seed CLI build the URLs from the `AUDIO_BASE_URL` setting, and keep the placeholder when it is unset. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/seed-audio-url.test.ts` (the environment case, for `maybeAutoSeed`); the reviewer reads the CLI's call against it.
- **B18-AC-7** — The app hands an `https` reference URL to the audio player and plays it on a press, and skips a `PLACEHOLDER://` URL: no player source, a disabled button showing "Audio not available yet", no `play` call and no `console.error`; in both `ListenChoose` and `RecordExercise`. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/reference-audio.test.tsx)`.
- **B18-AC-8** — `backend/README.md` describes `AUDIO_BASE_URL`, and `content/README.md` says what the manifest records, what a keyed run synthesizes and that the audio files are not committed. *Verify:* the reviewer reads both against the code.
- **B18-AC-9** — The existing tests pass unchanged: `content/test/synthesize-audio.test.ts`, `backend/test/auto-seed.test.ts` and `backend/test/integration.test.ts`; the app's code, `content/src/schema.ts`, `compose/`, `deploy/` and the out-of-scope folders are unchanged; the four `CI` jobs and the typechecks pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/auto-seed.test.ts test/integration.test.ts`; the reviewer diffs those paths with `main`; CI's evidence in the PR.

## Risks

- No real Azure request is made in a test (principle 4): the fake `fetchImpl` stands in for it. The owner's first
  keyed run (D09's documented command) is the real check.
- The committed manifest stays all placeholders until the owner runs the synthesis and commits the manifest
  (`content/audio-out/` is out of scope for nodes). Until then every exercise keeps a placeholder, whatever
  `AUDIO_BASE_URL` says.
- A manifest whose entries name files that the host serving `AUDIO_BASE_URL` does not have (a committed manifest
  deployed without its files) gives `https` URLs that answer 404. The app's play button then does nothing. The
  manifest cannot know where the files were copied.
- The manifest is still written only at the end of a run (C06's risks): a keyed run that fails part-way keeps the
  `.mp3` files it wrote but not their entries, so the next run synthesizes them again.
- Checking each file's existence on a keyed run reads the audio folder once per cached entry; with a few hundred
  entries this is negligible.
- The seed's URL rule is applied when the seed runs: a change of `AUDIO_BASE_URL` needs a reseed (the seed
  upserts, B06).
