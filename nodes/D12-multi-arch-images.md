# D12 — multi-arch-images

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | D02, D06, B11, V07 | none | S |

**Owns:** `backend/test/image-platforms.test.ts`
**Resolves:** #76

## Purpose

`Release` (`.github/workflows/release.yml`, D02) builds the backend image (B11) and the voice-agent image (V07)
for the runner's platform only, linux/amd64. On an arm64 host (Apple Silicon, Graviton, Ampere) the compose
stack's published images (D11) run under emulation or not at all.

This node has `Release` build and push both images for `linux/amd64` and `linux/arm64`, as one manifest list per
tag, with QEMU (`docker/setup-qemu-action@v3`) and the buildx builder it already sets up. Tags, labels, the
login and the cache scopes do not change. After each push, `Release` inspects the digest it pushed
(`docker buildx imagetools inspect`) and fails unless the manifest list names both platforms, so a missing
platform is a failed `Release` run, not something found later on a host.

A multi-platform build fails as a whole: if the arm64 half breaks, that commit of `main` gets no image at all,
amd64 included, and only `Release` would show it. So the `Images` workflow's two image jobs (D06) build both
platforms too, with `push: false`, and a pull request that breaks the arm64 build fails there. The owner chose
this on issue #76 (<https://github.com/tuckermclean/bosnia/issues/76#issuecomment-7381979466>): "Q3 a: PRs build
both platforms (`push: false`) in `images.yml`."

The `compose-stack` job (D07) builds for the runner only: it boots the images, and a runner boots its own
platform.

## Tests

`backend/test/image-platforms.test.ts` (vitest; no Docker, no key, no network). It parses
`.github/workflows/release.yml` and `.github/workflows/images.yml` with the `yaml` package (a backend
devDependency, D05), relative to the test file.

- **Release.** `release.yml`'s `build-backend` and `build-voice-agent` jobs each have a
  `docker/build-push-action` step whose `platforms` lists exactly `linux/amd64` and `linux/arm64` (a
  comma-separated string or a YAML list, in any order), and a `docker/setup-qemu-action` step before it. Each
  still has `push: true`, its `context`, `file` and cache scope as before (`.`, `backend/Dockerfile`, `backend`;
  `voice-agent`, `voice-agent/Dockerfile`, `voice-agent`), and `tags` from the metadata step. The build step has
  an `id`, and a later step of the same job names that step's `outputs.digest` (in its `run` or its `env`), runs
  `docker buildx imagetools inspect`, and names both `linux/amd64` and `linux/arm64` in its `run`.
- **Images.** `images.yml`'s `build-backend` and `build-voice-agent` jobs each have a `docker/build-push-action`
  step with the same two platforms, `push: false`, the same context, file and cache scope as `release.yml`'s
  matching job, and a `docker/setup-qemu-action` step before it.
- **Compose boot.** No step of `images.yml`'s `compose-stack` job names `linux/arm64`.

The test fails on `main` today: no build step names a platform.

## Changes

- `.github/workflows/release.yml`, in both build jobs:
  - a `docker/setup-qemu-action@v3` step before `docker/setup-buildx-action@v3`;
  - the build-and-push step gets an `id` (`build`) and `platforms: linux/amd64,linux/arm64`;
  - a new step after it, **Check the pushed platforms**: with the digest in its `env`
    (`DIGEST: ${{ steps.build.outputs.digest }}`), it runs `docker buildx imagetools inspect` on
    `ghcr.io/<lowercase owner>/ljiljan-<name>@$DIGEST` (the owner from the job's `owner` step) and exits non-zero
    unless the output lists both `linux/amd64` and `linux/arm64`; a failure names the image, the digest and the
    platform it did not find, and the output is printed in the log either way.

  The header comment says the images are published for both platforms as one manifest list, checked after each
  push. Triggers, permissions, the `test` job, the metadata and login steps, tags, labels and caches do not
  change.
- `.github/workflows/images.yml`: the same QEMU step and `platforms` line in `build-backend` and
  `build-voice-agent`, still `push: false`. The header comment says the PR builds both platforms because a
  broken arm64 build would stop all publishing from `main`. The `compose-stack` job does not change.
- `backend/Dockerfile` (B11) and `voice-agent/Dockerfile` (V07) change only if the arm64 build needs it (for
  example a step that fetches an amd64-only binary); the node's PR says what changed and why. Today neither
  names an architecture, and both start `FROM` multi-platform official images (`node:22-slim`,
  `python:3.11-slim`).
- `README.md`'s CI/CD section and `DEPLOY.md` do not change; the platforms are recorded in the workflows'
  comments.
- `backend/test/image-platforms.test.ts`: new, the cases above.

## Gate

- **D12-AC-1** — `release.yml` builds and pushes each of the two images for `linux/amd64` and `linux/arm64` in one build step, with QEMU set up before it, and its contexts, Dockerfiles, tags and cache scopes are as before; the build step has an `id`, and a step after it runs `docker buildx imagetools inspect` on the pushed digest and fails unless both `linux/amd64` and `linux/arm64` are listed. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/image-platforms.test.ts` (the release case).
- **D12-AC-2** — `images.yml`'s two image jobs build the same two platforms with `push: false`, QEMU set up before, and the same contexts, Dockerfiles and cache scopes as `release.yml`; the `compose-stack` job builds for the runner only. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/image-platforms.test.ts` (the images and compose boot cases).
- **D12-AC-3** — On the node's pull request, the `Images` workflow's two image jobs build both images for `linux/amd64` and `linux/arm64` and succeed (each job's log names both platforms), and the `compose-stack` job passes. The PR records the three jobs' outcomes, their durations and the run's URL. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned (the workflow's own run, not a test).
- **D12-AC-4** — `images.yml` still uses no secret and pushes nothing; `ci.yml`, `compose/`, `deploy/` and `DEPLOY.md` are unchanged, and a change to either Dockerfile is explained in the PR. The four `CI` jobs and the backend's typecheck pass. *Verify:* the reviewer reads the diff (`grep -n 'secrets\.\|login-action\|push: true' .github/workflows/images.yml` prints nothing), and CI's evidence in the PR.

## Risks

- `Release` runs only after a merge, so its inspect step first runs on `main`, after the images are pushed: a
  manifest list without both platforms fails that `Release` run, but its tags (`latest` included) already point
  at it. The PR's `Images` run, which builds both platforms, is the evidence before the merge; the static test
  checks the inspect step's shape, not its run.
- Building arm64 under QEMU is slow: several minutes more per image job on each pull request and in `Release`.
  Native arm64 runners or a matrix with a merge step would be faster; they are not this node's work.
- The voice agent's Python dependencies (`livekit-agents` and its plugins, `onnxruntime` for Silero VAD) must
  have `linux/aarch64` wheels for Python 3.11, or pip builds them from source under emulation, which is slow or
  fails. The PR's arm64 build shows which.
- The arm64 images are built, not run: nothing boots them on an arm64 machine in CI. The owner's first boot on an
  arm64 host is a post-merge check.
- The GitHub Actions cache now holds layers for two platforms per scope, so it fills faster and older entries are
  evicted sooner.
- `docker/setup-qemu-action` is a major tag, not a pinned commit, like the other `docker/*` actions
  (principle 6).
