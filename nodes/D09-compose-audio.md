# D09 — compose-audio

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B18, D07, D08, D06, R02 | C09, D13 | S |

**Owns:** `backend/test/compose-audio.test.ts`
**Resolves:** #73

## Purpose

With B18, the seed builds each exercise's reference-audio URL from `AUDIO_BASE_URL` and the manifest's file
names, but nothing serves the files. The compose stack (D07) serves only the web export and proxies `/api` and
`/health`, its backend has no `AUDIO_BASE_URL`, and the README says only that reference audio is a placeholder
(OD4). The owner has an Azure key (issue #72) and runs the stack on one host.

This node has the stack serve the synthesized files at `https://<DOMAIN>/audio/`:

- **Caddy serves the audio folder.** The `web` service mounts the checkout's `content/audio-out/` read-only at a
  folder outside the export's root. The Caddyfile answers `/audio/<name>.mp3` from that folder with
  `file_server`, which gives an `.mp3` the content type `audio/mpeg`. Every other path under `/audio/` (a missing
  file, `manifest.json`, a folder) answers 404, never the export's `index.html`. Basic auth covers `/audio/` like
  the rest of the app when it is on (D08): the browser sends the credentials it cached for the page with the
  app's same-origin audio requests.
- **The backend's default.** The `backend` service's `AUDIO_BASE_URL` is `${AUDIO_BASE_URL:-https://${DOMAIN}/audio}`:
  the stack's own address unless `compose/.env` sets another.
- **The documented command.** The README's single-host section gives the steps the owner runs once, on the host,
  with only Docker installed: a `docker run` of `node:22` over the checkout, with `compose/.env`'s
  `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION`, that runs `npm ci` and `npm run audio -w @bosanski/content`. It
  writes the `.mp3` files to `content/audio-out/`, which Caddy serves at once, and updates
  `content/audio-out/manifest.json`. Then `docker compose up -d --build backend`, since the backend image holds the
  manifest (B11), and the reseed command D07 documents, which upserts each exercise's `audioUrl`. The `.mp3` files
  are ignored by git (R03) and never committed; the updated manifest is the owner's to commit or keep.

The `Images` workflow's `compose-stack` job (D07, D08) places a small sample `.mp3` in `content/audio-out/` before
the boot and fetches it through Caddy. The Kubernetes path (`deploy/`, `DEPLOY.md`) does not change.

## Tests

`backend/test/compose-audio.test.ts` (vitest; no Docker, no key, no network). It reads `compose/` relative to the
test file, as D07's test does: `compose/compose.yaml` parsed with the `yaml` package, `compose/Caddyfile` and
`compose/.env.example` as text.

- **Mount.** `web`'s volumes mount `../content/audio-out` read-only (`:ro`, or `read_only: true` in the long form)
  at a container folder that is not `/srv` and not under it.
- **Default.** `backend`'s environment sets `AUDIO_BASE_URL` to `${AUDIO_BASE_URL:-https://${DOMAIN}/audio}`.
- **Caddy.** The site block has a handle for `/audio/*` placed before the catch-all `handle {`. Its block names
  the mount's container folder as the root, has `file_server`, limits what it serves to paths ending in `.mp3`,
  and has no `try_files`.
- **Settings.** `compose/.env.example` names `AUDIO_BASE_URL`.

The test fails on `main` today: `web` mounts no audio folder, `backend` has no `AUDIO_BASE_URL` and the Caddyfile
has no `/audio/` handle. D07's `backend/test/compose-stack.test.ts` and D08's
`backend/test/compose-basic-auth.test.ts` keep passing unchanged.

## Changes

- `compose/compose.yaml`: `web` mounts `../content/audio-out` read-only at a folder outside `/srv` (e.g. `/audio`);
  `backend`'s environment sets `AUDIO_BASE_URL: ${AUDIO_BASE_URL:-https://${DOMAIN}/audio}`. The header comment
  mentions the audio folder. Nothing else changes.
- `compose/Caddyfile`: a handle for `/audio/*`, before the catch-all handle, that strips the `/audio` prefix (e.g.
  `handle_path`), serves `*.mp3` from the mounted folder with `file_server`, and answers 404 for anything else. The
  header comment says so. The basic-auth snippets, the `/api/*` and `/health` handles and the catch-all do not
  change.
- `compose/.env.example`: a commented `AUDIO_BASE_URL` line in the backend section: the address the lesson audio is
  served from, `https://<DOMAIN>/audio` by default, set only to host the files elsewhere. The comment on the Azure
  settings says they also synthesize the lesson audio (README).
- `README.md`, the single-host stack section:
  - a "Lesson audio" item with the steps above: the `docker run` command, which reads the two Azure settings from
    `compose/.env`, mounts the checkout and leaves the files it writes owned by the host user (e.g.
    `--user "$(id -u):$(id -g)"` with a writable `HOME`); the backend rebuild; the reseed; that the `.mp3` files
    stay out of git; that a run synthesizes only what the manifest lacks a file for, so a second run is cheap; and
    how to check one file (`curl -I https://<domain>/audio/<hash>.mp3` answers 200 with `audio/mpeg`, with `-u`
    when basic auth is on);
  - the known limits say reference audio is a placeholder until those steps are run, instead of placeholder
    (OD4).
- `FOLLOWUPS.md`: the "Reference audio is a placeholder" item says the seed builds the URLs from `AUDIO_BASE_URL`
  and the compose stack serves the files once synthesized, with the README's steps; the Kubernetes path still
  has no host for them.
- `.github/workflows/images.yml`, the `compose-stack` job:
  - before the boot, a step writes a small sample file (a few bytes are enough; Caddy does not decode it) as
    `content/audio-out/<name>.mp3`;
  - after the existing checks through Caddy, with basic auth off: `GET /audio/<name>.mp3` answers 200 with a
    `Content-Type` of `audio/mpeg` and the file's bytes; `GET /audio/missing.mp3` and `GET /audio/manifest.json`
    answer 404; `docker compose exec -T backend printenv AUDIO_BASE_URL` prints `https://localhost/audio`;
  - in the basic-auth step, after its existing checks: `GET /audio/<name>.mp3` answers 401 without credentials
    and 200 with them.

  A failing check names the path, the status and the header it got. The job's other steps and checks, and the
  workflow's other two jobs, do not change.
- `backend/test/compose-audio.test.ts`: new, the cases above.
- `backend/`, `content/`, `app/`, `deploy/`, `DEPLOY.md`, `ci.yml`, `release.yml`, the Dockerfiles and the
  existing compose tests do not change.

## Gate

- **D09-AC-1** — `compose.yaml` mounts `../content/audio-out` read-only into `web` outside `/srv`, and sets `backend`'s `AUDIO_BASE_URL` to `${AUDIO_BASE_URL:-https://${DOMAIN}/audio}`; `compose/.env.example` names `AUDIO_BASE_URL`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-audio.test.ts` (the mount, default and settings cases).
- **D09-AC-2** — The Caddyfile answers `/audio/*` from the mounted folder with `file_server`, only for paths ending in `.mp3`, without a `try_files` fallback, in a handle placed before the catch-all. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-audio.test.ts` (the Caddy case).
- **D09-AC-3** — On the node's pull request, the `Images` workflow's `compose-stack` job serves a sample file through Caddy: `/audio/<name>.mp3` answers 200 with `Content-Type: audio/mpeg` and the file's bytes; `/audio/missing.mp3` and `/audio/manifest.json` answer 404; the backend's `AUDIO_BASE_URL` is `https://localhost/audio`; with basic auth on, `/audio/<name>.mp3` answers 401 without credentials and 200 with them. The job's existing checks still pass. The PR records the job's outcome, the outcomes of the workflow's other two jobs and the run's URL. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned (the workflow's own run, not a test).
- **D09-AC-4** — The README's single-host section documents the lesson-audio steps (the Docker-only synthesis command with the Azure settings from `compose/.env`, the backend rebuild, the reseed, the check with `curl`), says the `.mp3` files are not committed, and its known limits no longer call the audio a placeholder unconditionally; `compose/.env.example` and `FOLLOWUPS.md` agree with it. *Verify:* the reviewer reads the three against `compose/`, `content/src/synthesize-audio.ts` and `backend/scripts/seed-course.ts`.
- **D09-AC-5** — `backend/test/compose-stack.test.ts` and `backend/test/compose-basic-auth.test.ts` pass unchanged. The `compose-stack` job uses no secret, logs in nowhere and pushes nothing. The workflow's other two jobs, `ci.yml`, `release.yml`, `backend/`, `content/`, `app/`, `deploy/` and `DEPLOY.md` are unchanged. The four `CI` jobs and the backend's typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-stack.test.ts test/compose-basic-auth.test.ts`; the reviewer diffs those files with `main` (`grep -n 'secrets\.\|login-action\|push: true' .github/workflows/images.yml` prints nothing); CI's evidence in the PR.

## Risks

- No real synthesis runs in CI (principle 4). The owner's first run of the README's command with the Azure key, a
  lesson whose audio plays in a browser on the real host, and a check with basic auth on are post-merge checks the
  owner records (OD7).
- The committed manifest is all placeholders, and the backend image bakes in the manifest of the checkout it was
  built from. Until the owner runs the synthesis, rebuilds the backend and reseeds, every exercise keeps a
  placeholder, whatever `AUDIO_BASE_URL` says.
- The synthesis rewrites `content/audio-out/manifest.json` and may rewrite skill files and `course.json` in
  `content/generated/` (C06), so the host's checkout shows changes, and a later `git pull` can conflict with an
  uncommitted manifest. The README says what to do with them.
- A different `AZURE_TTS_VOICE` in `compose/.env` (the voice agent's optional setting) changes every hash, so the
  synthesis would make a new file for every text and restamp the skill files. The README's command uses the
  default voice unless the owner means to change it.
- Compose reads a nested default (`${AUDIO_BASE_URL:-https://${DOMAIN}/audio}`) only in Compose v2; the README
  already requires it, and the CI job checks the value the backend gets.
- The audio folder is a bind mount of the checkout, so a `git clean -fdx` or a fresh clone deletes the files;
  running the command again restores them (a run synthesizes each missing file, B18).
- With basic auth on, the app's `<audio>` requests rely on the browser sending the cached basic credentials to the
  same origin; a native build later would need another rule.
