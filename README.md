# Ljiljan — learn Bosnian 🌼

A mobile app for learning **Bosnian**: a Duolingo-style gamified lesson engine, an **AI pronunciation grader** that listens and scores you, and a **real-time Bosnian voice tutor** you can actually talk to.

Named for the *zlatni ljiljan* (golden lily), a Bosnian national symbol. Original branding — not affiliated with Duolingo.

## Monorepo layout

| Package        | Stack                        | Responsibility |
|----------------|------------------------------|----------------|
| `app/`         | Expo (React Native + TS)     | The mobile client: skill tree, lessons, pronunciation UI, voice-tutor call screen. |
| `backend/`     | Fastify + Drizzle + Postgres | API, auth, progress sync, and the server-side proxy for the AI APIs (keys never ship to the client). |
| `voice-agent/` | Python + LiveKit Agents      | The real-time full-duplex Bosnian voice tutor (VAD → STT → LLM → Azure `bs-BA` TTS). |
| `content/`     | TypeScript pipeline          | Generates the CEFR A1→B2 Bosnian curriculum + reference audio + native-speaker review tooling. |

## How the pieces fit

```
                 ┌─────────────┐   POST /api/pronunciation        ┌────────────┐
  ┌──────────┐   │             │──(audio)────────────────────────▶│  Groq      │
  │  app     │──▶│  backend    │◀─(transcript)────────────────────│  Whisper   │
  │ (Expo)   │   │  (Fastify)  │   scorePronunciation() → 0–100    └────────────┘
  │          │   │             │
  │          │   │             │   POST /api/tutor/session → LiveKit token
  │          │   └─────────────┘
  │          │        │ join room (LiveKit)         ┌──────────────┐
  │          │········│·····························▶│ voice-agent  │  Azure bs-BA TTS
  └──────────┘   real-time voice (WebRTC)           │ (LiveKit)    │  fast LLM brain
                                                     └──────────────┘
  content/ ──(course.json + audio manifest)──▶ backend seed ──▶ Postgres ──▶ /api/courses
```

## Key decisions & honest caveats
- **AI keys stay server-side.** The app only ever talks to `backend/`; the backend holds Groq/LiveKit/Azure secrets.
- **Pronunciation scoring is coarse.** Whisper emits clean text and can silently "correct" a mispronunciation, so transcript-vs-target scoring is a useful-but-approximate signal. A phoneme forced-alignment upgrade is a future phase. The scoring core is pure and unit-tested (`backend/src/services/scoring.ts`).
- **Bosnian voice authenticity > raw latency.** We chose a streaming STT→LLM→Azure `bs-BA` TTS pipeline over a native speech-to-speech model, because the tutor is the voice learners imitate.
- **Generated content ships `unreviewed`.** The curriculum is AI/hand-generated and flagged until a native Bosnian speaker signs off; `content/` emits a review export and an apply-back importer for exactly that.

## Local development
No Docker required — the backend uses **PGlite** (in-process Postgres) locally and for tests; set `DATABASE_URL` to use a real Postgres in production. Copy `.env.example` → `.env` and fill in keys for the features you want to exercise.

```bash
npm install                 # installs backend + content workspaces
npm test -w @bosanski/backend
npm run dev -w @bosanski/backend
```

The local backend allows the Expo web dev server (`http://localhost:8081`) to call it from a
browser by default. Another dev origin (a LAN address, another port) goes in `CORS_ORIGINS` in
`.env`, which then replaces the default.

See each package's own README for its run instructions.

## CI/CD & Deployment
Every push/PR runs the full test suite for all four packages
(`.github/workflows/ci.yml`). Every push to `main` and every `v*` tag builds
`backend/` and `voice-agent/` into container images and pushes them to GHCR
(`.github/workflows/release.yml`) — gated on those same tests passing. `app/`
ships separately via EAS Build, not a container.

See **[`DEPLOY.md`](./DEPLOY.md)** for taking a released image to a
Kubernetes cluster against your own HA Postgres — secrets, manifests, the
curriculum seed Job, schema bootstrapping, and the JWT-secret boot guard.

## Single-host stack (Docker Compose)
`compose/` runs the whole product on one machine without a cluster: Postgres,
the backend, the voice agent and a `web` service (Caddy serving the Expo web
export and the lesson audio, and reverse-proxying `/api` and `/health` to the backend, so the app and
the API share one HTTPS origin). Only Caddy publishes ports (80 and 443). The
Kubernetes path in [`DEPLOY.md`](./DEPLOY.md) is unchanged and stays the
production path.

- **Prerequisites.** Docker with Compose v2; a DNS name pointing at the host
  with ports 80 and 443 open (Caddy gets a certificate for it; browsers allow
  the microphone only on a secure origin), or `localhost` with Caddy's local
  certificate.
- **Images.** The backend and voice agent run the images `Release` publishes
  to GHCR (`ghcr.io/tuckermclean/ljiljan-backend` and `ljiljan-voice-agent`),
  tagged `latest` by default, so only `web` builds on the host. `latest` is the
  newest image from `main`, not your checkout's commit: pin one commit with
  `IMAGE_TAG=sha-<7>` in `compose/.env` (the first 7 hex digits of a commit of
  `main` that `Release` has published); from the repository root,
  `echo "IMAGE_TAG=sha-$(git rev-parse --short=7 HEAD)" >> compose/.env` writes
  the checked-out commit's tag. A checkout that is not on `main`, or not
  yet published, needs the local build: uncomment
  `COMPOSE_FILE=compose.yaml:compose.build.yaml` in `compose/.env`, after which
  `docker compose up -d --build` builds both from the checkout under the same `ghcr.io/...:latest` names, so
  after turning the override off run `docker compose pull` to go back to the
  published images. A fork sets
  `IMAGE_OWNER`. The published images are built for linux/amd64 and linux/arm64.
- **Configure.** `cp compose/.env.example compose/.env`, then fill it in: the
  Postgres password, the two JWT secrets (`openssl rand -hex 32`; the backend
  refuses the placeholders), `DOMAIN`, and the provider and LiveKit keys you
  want. `compose/.env` is ignored by git.
- **Start.** In `compose/`: `docker compose up -d --build`. It pulls the backend
  and voice-agent images and builds only `web`, unless the local build is on.
  The first build of the web image takes a few minutes. The backend creates its schema on boot and
  seeds the course when the database is empty (`AUTO_SEED=true`).
- **Check.** `curl https://<domain>/health` answers `{"ok":true}` (add `-k`
  for `localhost`).
- **Reseed.** `docker compose run --rm backend node backend/dist/scripts/seed-course.js`.
- **Update.** `git pull`, `docker compose pull`, then `docker compose up -d --build`. The public
  origin is baked into the web image, so a new `DOMAIN` needs the `web` image
  rebuilt (`docker compose build web`).
- **Basic auth.** Set `BASIC_AUTH=on` (the value is exactly `on` or `off`), `BASIC_AUTH_USER` and `BASIC_AUTH_HASH`
  (from `docker run --rm caddy:2 caddy hash-password`, each `$` written `$$`)
  in `compose/.env`, then `docker compose up -d web`. Basic auth then covers
  the app and the sign-in routes (`/api/auth/register`, `/api/auth/login`,
  `/api/auth/refresh`, and any path that begins with one of them): they need
  the basic credentials. A call to another
  `/api/` path with `Authorization: Bearer ...` (the app's calls after sign-in)
  goes to the backend, which checks the token. `/health` stays open. Only
  someone with the credentials can get a token, and the app works with basic
  auth on. Set it on a public address.
- **Behind a tunnel or proxy.** Set `BEHIND_PROXY=on` in `compose/.env` (the value is exactly `on` or `off`;
  `off` is the default) when a tunnel or proxy that terminates TLS, such as a Cloudflare Tunnel, sits in front.
  Caddy then serves `DOMAIN` over plain HTTP on port 80, with no certificate and no redirect (the redirect
  would loop behind the tunnel). The web build still uses `https://<domain>`: the tunnel serves HTTPS to the
  browser. Caddy trusts `CF-Connecting-IP` from peers in the private ranges, so the auth rate limit counts
  each client apart behind Cloudflare. The host's port 80 then answers plain HTTP to anyone who reaches it
  directly, so use the mode for a tunnel only. After changing the mode or the Caddyfile, recreate `web`
  (`docker compose up -d --force-recreate web`); do not reload it with `caddy reload`.
- **Throwaway test through a Cloudflare Quick Tunnel.** Run
  `cloudflared tunnel --url http://localhost:80` and note the `https://<name>.trycloudflare.com` host it
  prints. In `compose/.env` set `DOMAIN` to that host (without `https://`), `BEHIND_PROXY=on` and, since the
  host is public, `BASIC_AUTH=on` with a user and hash. Run `docker compose up -d --build` in `compose/`, then
  open `https://<host>/`. Tear down with `docker compose down -v` and stop `cloudflared`. A new quick tunnel
  has a new host, so the next test needs `web` rebuilt.
- **Lesson audio.** Once, on the host, with only Docker installed (needs
  `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` in `compose/.env`). From the
  repository root (the values in `compose/.env` are written without quotes, as
  `.env.example` has them):
  ```
  AZURE_SPEECH_KEY="$(sed -n 's/^AZURE_SPEECH_KEY=//p' compose/.env)" \
  AZURE_SPEECH_REGION="$(sed -n 's/^AZURE_SPEECH_REGION=//p' compose/.env)" \
  AZURE_TTS_VOICES="$(sed -n 's/^AZURE_TTS_VOICES=//p' compose/.env)" \
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e AZURE_SPEECH_KEY -e AZURE_SPEECH_REGION -e AZURE_TTS_VOICES \
    -v "$PWD":/work -w /work node:22 \
    sh -c 'npm ci && npm run audio -w @bosanski/content'
  ```
  It writes `<hash>.mp3` files to `content/audio-out/`, which Caddy serves at
  `https://<domain>/audio/` at once, and updates
  `content/audio-out/manifest.json` (it may also rewrite files in
  `content/generated/`). `AZURE_TTS_VOICES` in `compose/.env`
  (comma-separated, e.g. `bs-BA-VesnaNeural,bs-BA-GoranNeural`) chooses the
  voices of the lesson audio; a run with two voices records both for every
  text, and files already in `content/audio-out/` are adopted without a
  request. When the line is absent the value is empty and counts as unset: the
  command then uses `bs-BA-VesnaNeural`. A voice is part of every hash, so a new
  voice means a new file for every text. It chooses the lesson audio's voices
  only; the tutor keeps `AZURE_TTS_VOICE`. Then, in `compose/`,
  `docker compose up -d --build backend` (the backend image holds the
  manifest; the published image holds the one committed on `main`, so this step
  needs the local build on, or the updated manifest committed and published), and the reseed command above, which upserts each exercise's
  `audioUrl` (built from `AUDIO_BASE_URL`, `https://<domain>/audio` unless
  `compose/.env` sets another). The `.mp3` files are ignored by git and never
  committed; the changed manifest is yours to commit or keep, and a later
  `git pull` can conflict with it. A second run synthesizes only the texts
  without a file, so it is cheap; run it again after a fresh clone or
  `git clean -fdx`, which delete the files. Check one file:
  `curl -I https://<domain>/audio/<hash>.mp3` answers 200 with
  `Content-Type: audio/mpeg` (add `-k` for `localhost`, and `-u user:pass` when
  basic auth is on). Only `.mp3` paths are served; anything else under
  `/audio/` answers 404.
- **CORS.** `CORS_ORIGINS` defaults to `https://<DOMAIN>`, the stack's own origin;
  set it in `compose/.env` to allow other origins.
- **Known limits.** Register, login and refresh each allow 10 requests per
  minute per client address, counted in the backend's memory (set
  `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_SECONDS` and `TRUSTED_PROXIES`
  in `compose/.env`; the default `TRUSTED_PROXIES` covers Caddy). Registration
  is still open, so with basic auth off on a public address anyone can
  register: use basic auth there; the ports Docker or Podman publishes are not
  closed by the host firewall's INPUT rules, so a firewall does not make the
  stack private; reference audio is a
  placeholder until the lesson-audio steps above are run; there are no schema migrations (OD5), so a pull that
  changes the schema needs the tables changed by hand or a fresh volume
  (`docker compose down -v` also deletes the database and the certificates);
  the voice agent exits without its LiveKit settings and is restarted in a
  loop, which does not affect the rest of the stack.

The `Images` workflow boots `postgres`, `backend` and `web` from this folder
on each pull request (`localhost`, no keys).
