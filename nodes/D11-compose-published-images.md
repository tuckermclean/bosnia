# D11 — compose-published-images

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | D07, D06, R02 | D13 | S |

**Owns:** `backend/test/compose-images.test.ts`
**Resolves:** #76

## Purpose

`Release` (`.github/workflows/release.yml`, D02) publishes `ghcr.io/<owner>/ljiljan-backend` and
`ghcr.io/<owner>/ljiljan-voice-agent` on every merge to `main`, tagged `latest`, `sha-<7>` and, on a `v*` tag,
semver. The images are public. But the compose stack (D07) gives those two services only `build:`, so
`docker compose up -d --build` builds all three images on the host, which takes minutes and a large share of a
small host's memory. To boot the stack briefly, test it and throw it away (issue #72), the owner wants it to
run the published images.

This node makes the published images the default:

- **`compose/compose.yaml`.** `backend` runs
  `image: ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-backend:${IMAGE_TAG:-latest}` and `voice-agent` runs
  `image: ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-voice-agent:${IMAGE_TAG:-latest}`, with no `build:`.
  `postgres` and `web` do not change: the web image inlines the public origin, so it is not published (D07)
  and still builds on the host. Compose cannot read the checked-out commit, so the default tag is `latest`;
  `IMAGE_TAG=sha-<7>` pins the images to one commit of `main`.
- **`compose/compose.build.yaml`.** A new override file that gives `backend` and `voice-agent` the `build:`
  that `compose.yaml` had (D07's contexts and Dockerfiles) and `pull_policy: build`, so Compose builds them
  from the checkout and never pulls them. It is switched on by one line in `compose/.env`,
  `COMPOSE_FILE=compose.yaml:compose.build.yaml`, which Compose reads from the project folder's `.env`.
- **The `Images` workflow's `compose-stack` job** (D07) writes that line into the `compose/.env` it makes, so
  it builds and boots the pull request's own backend, never a published image. It also checks the two modes
  with `docker compose config`, and that the backend container it boots runs an image built on the runner.
- **The README** explains both modes, the `sha-<7>` tag and `docker compose pull`.

**Owner's approval.** D07-AC-2's *Verify* names the cases of `backend/test/compose-stack.test.ts`, so that
test's lines are frozen. Two of its cases, `backend builds from backend/Dockerfile with the repository root as
its context` and `voice-agent builds from voice-agent/Dockerfile in voice-agent/`, read the build from
`compose.yaml` and fail once it leaves that file. On 2026-12-03 the owner was asked where the published images
go and answered, on issue #76
(<https://github.com/tuckermclean/bosnia/issues/76#issuecomment-7381979466>): "Q1 a: the published images go in
`compose.yaml` and the builds move to `compose.build.yaml`. I approve changing D07-AC-2's two build cases to
read the build from `compose.build.yaml`." The approval covers only those two cases, and in each only its
`buildOf(service(...))` line: `backend/test/compose-stack.test.ts:208` (`backend`) and `:227` (`voice-agent`)
change to read the service's `build:` from `compose/compose.build.yaml` instead of `compose/compose.yaml`. The
two cases keep their names and their assertions. These two lines are the only lines of the file that change or
are removed; a helper that reads the override is added as new lines only. The node's PR quotes this approval.

## Tests

`backend/test/compose-images.test.ts` (vitest; no Docker, no key, no network). It reads `compose/` and
`.github/workflows/images.yml` relative to the test file and parses `compose/compose.yaml`,
`compose/compose.build.yaml` and the workflow with the `yaml` package, as D07's test does; it reads
`compose/.env.example` as text.

- **Published by default.** In `compose.yaml`, `backend`'s `image` is
  `ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-backend:${IMAGE_TAG:-latest}` and `voice-agent`'s is
  `ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-voice-agent:${IMAGE_TAG:-latest}`; neither has a `build` key.
  `web` still has its `build`, and `postgres` still runs `postgres:16`.
- **The build override.** `compose.build.yaml` has a `services` mapping with exactly `backend` and
  `voice-agent`. `backend` builds with the repository root as its context and `backend/Dockerfile`;
  `voice-agent` with `voice-agent/` as its context and `voice-agent/Dockerfile` (paths resolved against
  `compose/`, each Dockerfile existing). Each has `pull_policy: build`. The override sets nothing else on them
  (no `image`, `environment` or `ports`) and has no `volumes` or `networks` of its own.
- **Settings.** `compose/.env.example` names `IMAGE_OWNER` with the value `tuckermclean`, `IMAGE_TAG`
  (commented out or empty, so the default `latest` holds), and a commented-out
  `COMPOSE_FILE=compose.yaml:compose.build.yaml` line.
- **The CI boot builds.** In `images.yml`, the `compose-stack` job's step that writes `compose/.env` sets
  `COMPOSE_FILE` to `compose.yaml:compose.build.yaml` (or the job's `env` does), and no step of the job runs
  `docker compose pull` or passes `--pull always`.

D07's two build cases, changed as approved, read `compose.build.yaml`. The new test and those two cases fail on
`main` today, where `compose.build.yaml` does not exist and `compose.yaml` has the builds. D07's other cases,
D08's `backend/test/compose-basic-auth.test.ts` and D09's `backend/test/compose-audio.test.ts` keep passing
unchanged.

## Changes

- `compose/compose.yaml`: `backend` and `voice-agent` lose `build:` and gain the `image:` lines above. The
  header comment says that the two services run the published images, how to pin a tag, and that the
  `COMPOSE_FILE` line in `.env` builds them from the checkout. Nothing else changes.
- `compose/compose.build.yaml`: new. A header comment says what it is for and how it is switched on; then
  `backend` with `build: { context: .., dockerfile: backend/Dockerfile }` and `voice-agent` with
  `build: { context: ../voice-agent, dockerfile: Dockerfile }`, each with `pull_policy: build`. It is a
  Compose file, not a Caddyfile, and holds no `basic_auth` text (D08's test reads every file under `compose/`
  but `compose.yaml`, the `web.Dockerfile` files and env files as Caddyfile text).
- `compose/.env.example`: a new "Images" section: `IMAGE_OWNER=tuckermclean` (the lowercase GHCR owner of the
  published images; a fork sets its own), `IMAGE_TAG` commented out with `latest` as the default and how to pin
  the checked-out commit (`sha-$(git rev-parse --short=7 HEAD)`, a commit of `main` that `Release` has
  published), and `# COMPOSE_FILE=compose.yaml:compose.build.yaml` with a comment that uncommenting it builds the
  backend and voice agent from the checkout. The rest of the file does not change.
- `README.md`, the single-host stack section:
  - a new **Images** item: the backend and voice agent run the images `Release` publishes, `latest` by
    default; `IMAGE_TAG=sha-<7>` pins one commit (the shell one-liner above); a checkout that is not on `main`
    or not yet published needs the local build; the `COMPOSE_FILE` line in `compose/.env` builds both from the
    checkout, after which `docker compose up -d --build` builds them;
  - **Start** says that `docker compose up -d --build` pulls the backend and voice-agent images and builds
    only `web` unless the local build is on;
  - **Update** becomes `git pull`, `docker compose pull`, then `docker compose up -d --build`;
  - **Lesson audio**: the published backend image holds the manifest committed on `main`, so the step that
    rebuilds the backend after a synthesis run needs the local build on (or the updated manifest committed and
    published);
  - the rest of the README does not change.
- `.github/workflows/images.yml`, the `compose-stack` job:
  - the step that writes `compose/.env` also writes `COMPOSE_FILE=compose.yaml:compose.build.yaml`, so every
    `docker compose` command run in `compose/` builds the backend from the PR's checkout;
  - a new step, before the boot, in `compose/`: with the override,
    `docker compose config --format json` gives `backend` and `voice-agent` a `build`; with
    `COMPOSE_FILE=compose.yaml` (the default), it gives each the image
    `ghcr.io/tuckermclean/ljiljan-<name>:latest` and no `build`. A failing check names the service and what it
    found;
  - the boot step saves its `docker compose up` output, and after the boot a check that the running backend
    container's image was built on the runner, not pulled: the saved output names
    `ghcr.io/tuckermclean/ljiljan-backend:latest` as `Built` and pulls no `ljiljan-` image, and the running
    backend container's image ID equals the ID of the local `ghcr.io/tuckermclean/ljiljan-backend:latest`. (A
    "no `RepoDigests`" check does not work: under the containerd image store a locally built image has a
    `RepoDigests` entry too);
  - the job's other steps and checks, and the workflow's other two jobs, do not change.
- `backend/test/compose-stack.test.ts` (D07): lines 208 and 227, the two build cases' `buildOf(service(...))`
  lines, as approved above, plus the added lines of a helper that reads the override; no other line changes
  or is removed.
- Spec amendment in the node's PR: D07-AC-2's *Verify* says its two build cases read
  `compose/compose.build.yaml` since D11.
- `backend/test/compose-images.test.ts`: new, the cases above.
- `release.yml`, `ci.yml`, the Dockerfiles, the Caddyfile, `deploy/` and `DEPLOY.md` do not change.

## Gate

- **D11-AC-1** — `compose/compose.yaml` runs `backend` and `voice-agent` from `ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-<name>:${IMAGE_TAG:-latest}` with no `build`, and `web` and `postgres` are as before. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-images.test.ts` (the published-by-default case).
- **D11-AC-2** — `compose/compose.build.yaml` builds `backend` from `backend/Dockerfile` with the repository root as its context and `voice-agent` from `voice-agent/Dockerfile` in `voice-agent/`, each with `pull_policy: build`, and sets nothing else; D07's two build cases read the build from it, with their names and assertions unchanged: of `backend/test/compose-stack.test.ts`, only lines 208 and 227 change and nothing is removed. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-images.test.ts test/compose-stack.test.ts` (the build override case and D07's two build cases), and the reviewer reads the diff of `compose-stack.test.ts` against the approval.
- **D11-AC-3** — `compose/.env.example` names `IMAGE_OWNER` (`tuckermclean`), `IMAGE_TAG` (unset, so `latest`) and a commented-out `COMPOSE_FILE=compose.yaml:compose.build.yaml`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-images.test.ts` (the settings case), and D07's settings case in `test/compose-stack.test.ts`.
- **D11-AC-4** — The `compose-stack` job turns the build override on in the `compose/.env` it writes and pulls no image of the backend or the voice agent. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-images.test.ts` (the CI boot case).
- **D11-AC-5** — On the node's pull request, the `compose-stack` job's `docker compose config` check shows the published images and no build for `backend` and `voice-agent` by default and their builds with the override, the backend container it boots runs the image the boot built (the boot's output names `ghcr.io/tuckermclean/ljiljan-backend:latest` as built and pulls no `ljiljan-` image, and the container's image ID is that image's), and the job's existing checks pass. The PR records the job's outcome, the outcomes of the workflow's other two jobs and the run's URL. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned (the workflow's own run, not a test).
- **D11-AC-6** — The README's single-host section has the Images item (the published images, `latest`, the `sha-<7>` pin, the `COMPOSE_FILE` line for a local build), Start and Update as above, and the Lesson audio step's note on the local build. *Verify:* the reviewer reads the section against `compose/`.
- **D11-AC-7** — D07's other cases, `backend/test/compose-basic-auth.test.ts` and `backend/test/compose-audio.test.ts` pass unchanged. The `compose-stack` job uses no secret, logs in nowhere and pushes nothing; the workflow's other two jobs, `release.yml`, `ci.yml`, the Dockerfiles, `deploy/` and `DEPLOY.md` are unchanged. The four `CI` jobs and the backend's typecheck pass. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-basic-auth.test.ts test/compose-audio.test.ts`; the reviewer diffs those files with `main` (`grep -n 'secrets\.\|login-action\|push: true' .github/workflows/images.yml` prints nothing); and CI's evidence in the PR.

## Risks

- `latest` is the newest image `Release` published from `main`, not the checkout's commit. A checkout ahead of
  `main` (a branch, a local edit) or behind it runs a backend that does not match its `compose/` and `web`,
  unless the tag is pinned or the local build is on. The README says so; Compose cannot express the checked-out
  commit.
- A `latest` image already on the host is not refreshed by `docker compose up`; the README's Update item runs
  `docker compose pull`.
- The default `IMAGE_OWNER` names this repository's GHCR owner. A fork that publishes its own images sets its
  own; one that does not uses the local build.
- The images must stay public for a keyless pull. Making them private is a repository setting the owner
  controls; the stack would then need a `docker login ghcr.io` on the host, which the README does not cover.
- The published backend image holds the course and the manifest committed on `main` (B11), so a synthesis run
  on the host reaches the seed only through the local build or a commit; the README's lesson-audio step says
  so.
- Until D12 is merged the published images are linux/amd64 only, so an arm64 host runs them under emulation or
  needs the local build.
- `COMPOSE_FILE` in `compose/.env` applies only to `docker compose` run in `compose/` without `-f`; the
  workflow's steps that pass `-f compose/compose.yaml` from the repository root (`cp`, `exec`) reach the running
  containers by the project name and do not build.
- D07's test reads every file under `compose/` it does not skip as Caddyfile text, `compose.build.yaml`
  included; it names no Caddy placeholder, so D07's settings case finds nothing new in it.
