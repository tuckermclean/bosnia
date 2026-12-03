# D13 — compose-proxy-mode

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | D11, D07, D08, D09, D06, R02, B19 | none | M |

**Owns:** `backend/test/compose-proxy-mode.test.ts`
**Resolves:** #76

## Purpose

The compose stack's Caddyfile (D07) has the site `{$DOMAIN}`, so Caddy always gets its own certificate and
redirects HTTP to HTTPS. Behind a tunnel or proxy that terminates TLS itself (a Cloudflare Tunnel), Caddy's
redirect sends every request back to HTTPS, which the tunnel turns into HTTP again: the browser loops. Issue #72
works around it with a hand edit of `compose.yaml` and the `Caddyfile`.

Behind such a tunnel, Caddy's peer is the tunnel's local end. `cloudflared` on the host reaches the published
port through Docker, so Caddy sees the Docker bridge's gateway, a private address, as every client. Caddy puts
that address in `X-Forwarded-For`, and B19's limiter keys register, login and refresh on it: every learner would
share one count, and ten sign-ins a minute would cover the whole site (the owner's comment on issue #76).

This node adds a proxy mode, one setting in `compose/.env`:

- **`BEHIND_PROXY=on`.** Caddy serves `DOMAIN` over plain HTTP on port 80: no certificate, no redirect, no
  HTTPS listener for it. The Caddyfile's site block does not change: its address line stays `{$DOMAIN} {`, and
  the routing (`/api/*` and `/health` to the backend, `/audio/` from the audio folder, the export with its
  `index.html` fallback) and basic auth (`BASIC_AUTH`, D08's rule) stay inline in it, so both modes use that one
  block. The mode changes only the address Caddy reads into it: `web`'s start command sets `DOMAIN` to
  `http://` followed by its value inside the container when `BEHIND_PROXY` is `on`, then runs Caddy as the
  `caddy:2` image does, and Caddy serves a site address with the `http://` scheme over plain HTTP on port 80.
  The web build still uses `https://${DOMAIN}`: the tunnel serves HTTPS to the browser.
- **The client address in that mode.** Caddy trusts peers in the private ranges (`trusted_proxies static
  private_ranges`) and takes the client address from their `CF-Connecting-IP` header
  (`client_ip_headers CF-Connecting-IP`). The backend gets that address as the rightmost address of
  `X-Forwarded-For` (if Caddy's default does not put it there, `header_up X-Forwarded-For {client_ip}` on the
  proxies does), so B19's limiter, which trusts the Caddy container's private address, counts each tunnel
  client apart. A peer outside the private ranges is never trusted, so a client that reaches port 80 directly
  from the internet cannot pick its own key.
- **`BEHIND_PROXY=off`**, the default (also when unset): everything is as today, and Caddy ignores
  `CF-Connecting-IP`.

The README documents a throwaway test through a Cloudflare Quick Tunnel. The node's PR comments on issue #72
with the `compose/.env` lines that replace that issue's hand edits of `compose.yaml` and the `Caddyfile`
(`DOMAIN`, `BEHIND_PROXY=on`, `BASIC_AUTH=on` with its user and hash, and D11's image settings), and links the
comment in the PR.

**Why this shape.** Three frozen tests fix the Caddyfile's site line and `web`'s `DOMAIN`:
- D09-AC-2's cases (`audioHandle()`, `backend/test/compose-audio.test.ts:130-142`) take the first line of
  `compose/Caddyfile` that starts with `{$DOMAIN}` and has a `{` (the regex at line 132), and need the
  `/audio/*` handle inside that block's own text (lines 134-136);
- D07-AC-4's site case (`backend/test/compose-stack.test.ts:294`) needs the same line;
- D08-AC-2 (`backend/test/compose-basic-auth.test.ts:109`) needs `web`'s `DOMAIN` in `compose.yaml` to be
  exactly `${DOMAIN:?<message>}`.

A site line with a scheme or port chosen by the mode, or a `{$DOMAIN} { import app }` site that imports the
routing from a snippet, fails D09's three cases; a mode-chosen `DOMAIN` value in `compose.yaml` fails D08's.
So the scheme is added when the container starts, after Compose has read `DOMAIN`, and no line of D07's, D08's
or D09's tests changes.

**The owner's approval is not used.** On 2026-12-03 the owner approved, on issue #76
(<https://github.com/tuckermclean/bosnia/issues/76#issuecomment-7381979466>, "Q2: approve"), changing D07-AC-4's
one site-address line, `backend/test/compose-stack.test.ts:294`, to accept a site address with a mode-chosen
scheme or port. This shape keeps that line as it is: line 294 does not change, and no line of
`backend/test/compose-stack.test.ts`, `backend/test/compose-basic-auth.test.ts` or
`backend/test/compose-audio.test.ts` changes.

## Tests

`backend/test/compose-proxy-mode.test.ts` (vitest; no Docker, no key, no network). It reads `compose/` relative
to the test file as D07's test does: `compose/compose.yaml` parsed with the `yaml` package, and
`compose/Caddyfile` with every other file under `compose/` that the Caddyfile could import, and
`compose/.env.example`, as text, with `#` comments stripped from the Caddyfile text.

- **The setting.** `web`'s environment sets `BEHIND_PROXY` to `${BEHIND_PROXY:-off}`, and
  `compose/.env.example` has `BEHIND_PROXY=off`.
- **The start command.** `web`'s `command` (a list or a string) runs `/bin/sh -c` with a script that names
  `$$BEHIND_PROXY`, `on`, `http://` and `$$DOMAIN` (the `$` doubled, so Compose leaves them to the container's
  shell), assigns and exports `DOMAIN`, and ends with `exec caddy run --config /etc/caddy/Caddyfile --adapter
  caddyfile`.
- **The switch.** The main Caddyfile reads `{$BEHIND_PROXY:off}`, so an unset setting is the default mode.
- **One site block.** The Caddyfile has exactly one site block (a top-level block that is neither a snippet
  `(name)` nor the global options block), and its address line is `{$DOMAIN} {`; no site address in the
  Caddyfile text has the `http://` scheme or the port `:80`. Across the Caddyfile text, each of these appears
  exactly once, inside that block: the import of `basic_auth_{$BASIC_AUTH:off}`, the `/api/*` handle, the
  `/health` handle, the `/audio/*` handle and the `try_files {path} /index.html` line. Both modes therefore use
  the same routing and the same basic auth.
- **The client address.** The Caddyfile text names `trusted_proxies` with `static private_ranges` and
  `client_ip_headers` with `CF-Connecting-IP`, both outside the site block.

The test fails on `main` today: nothing reads `BEHIND_PROXY` and `web` has no start command. D07's
`backend/test/compose-stack.test.ts`, D08's `backend/test/compose-basic-auth.test.ts`, D09's
`backend/test/compose-audio.test.ts` and D11's `backend/test/compose-images.test.ts` keep passing unchanged.

## Changes

- `compose/Caddyfile`: the `{$DOMAIN} {` site block (`encode`, the basic-auth import, the handles and their
  order), the basic-auth snippets and D08's rule do not change. Added before the site block: a snippet
  `(proxy_on)` holding `servers { trusted_proxies static private_ranges` and
  `client_ip_headers CF-Connecting-IP }`, an empty snippet `(proxy_off)`, and a global options block, the
  file's first block (snippet definitions do not count), holding `import proxy_{$BEHIND_PROXY:off}`. So the
  `servers` options apply in the proxy mode only, and a value other than `on` or `off` names no snippet and Caddy
  refuses to start. Any other form is fine if D07's, D08's and D09's cases, the static test and the CI checks
  below hold. The header comment states the two modes, that the `http://` scheme comes from `web`'s start
  command, what the proxy mode trusts and why.
- `compose/compose.yaml`, `web`:
  - its environment gains `BEHIND_PROXY: ${BEHIND_PROXY:-off}`;
  - it gains the start command, for example
    `command: ["/bin/sh", "-c", "if [ \"$$BEHIND_PROXY\" = on ]; then DOMAIN=\"http://$$DOMAIN\"; export DOMAIN; fi; exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]`:
    the `caddy:2` image's own command (which has `/bin/sh`) behind the mode switch, with `exec` so Caddy stays
    the container's first process and gets its stop signal.

  `DOMAIN: ${DOMAIN:?…}`, the build argument `https://${DOMAIN}`, the volumes and the ports (80 and 443) do not
  change.
- `compose/.env.example`, the Web section: `BEHIND_PROXY=off` with a comment: `on` serves `DOMAIN` over plain HTTP
  on port 80 for a tunnel or proxy that terminates TLS (no certificate, no redirect), keys the rate limit on the
  tunnel's `CF-Connecting-IP`, and is exactly `on` or `off`. The comment on `DOMAIN` says that behind a tunnel it
  is the tunnel's public host name.
- `README.md`, the single-host stack section:
  - a **Behind a tunnel or proxy** item: what `BEHIND_PROXY=on` does; that the web build still uses
    `https://<domain>`; that Caddy then trusts `CF-Connecting-IP` from private-range peers, so the auth rate
    limit counts each client apart behind Cloudflare; that the host's port 80 then answers plain HTTP to
    anyone who reaches it directly; and that after changing the mode or the Caddyfile, `web` is recreated
    (`docker compose up -d --force-recreate web`), not reloaded with `caddy reload`;
  - a **Throwaway test through a Cloudflare Quick Tunnel** item, in order: run
    `cloudflared tunnel --url http://localhost:80` and note the `https://<name>.trycloudflare.com` host it
    prints; in `compose/.env` set `DOMAIN` to that host (without `https://`), `BEHIND_PROXY=on` and, since the
    host is public, `BASIC_AUTH=on` with a user and hash; `docker compose up -d --build` in `compose/`; open
    `https://<host>/`; tear down with `docker compose down -v` and stop `cloudflared`. A new quick tunnel has a
    new host, so the next test needs `web` rebuilt;
  - the rest of the README does not change.
- `.github/workflows/images.yml`, the `compose-stack` job: new checks after the existing ones, each failure naming
  the path, the status and the header it got:
  - **Default mode ignores the header.** With `BEHIND_PROXY` off and basic auth off, `POST /api/auth/refresh`
    with an unknown refresh token, sent with a different `CF-Connecting-IP` each time over HTTPS: within 11
    requests one is answered 429 (Caddy ignores the header, so all count as one client).
  - **Proxy mode.** `web` recreated with `BEHIND_PROXY=on` and basic auth off: `http://localhost/health` answers
    200 `{"ok":true}` with no `Location` header; `/` and `/sign-in` answer 200 with the export's `index.html`;
    `/api/courses` without a token answers the backend's 401; `/audio/ci-sample.mp3` answers 200 with
    `audio/mpeg`; and a TLS request to `https://localhost/health` gets no answer (curl fails), so no
    certificate is served.
  - **Two tunnel clients.** In proxy mode, 11 `POST /api/auth/login` with a wrong password and
    `CF-Connecting-IP: 198.51.100.1`: the first 10 answer 401 and the 11th 429; then one with
    `CF-Connecting-IP: 198.51.100.2` answers 401, not 429.
  - **Proxy mode with basic auth.** `web` recreated with `BEHIND_PROXY=on` and basic auth on: over plain HTTP,
    `/` answers 401 without credentials and 200 with them; `/health` 200 without them; a login with the basic
    credentials answers a token pair; `/api/courses` with only that Bearer token answers 200; `/api/auth/login`
    with only a Bearer token answers 401 with `WWW-Authenticate: Basic`.

  The job's existing steps and checks, its teardown and the workflow's other two jobs do not change.
- `backend/test/compose-stack.test.ts` (D07), `backend/test/compose-basic-auth.test.ts` (D08) and
  `backend/test/compose-audio.test.ts` (D09): no line changes.
- `backend/test/compose-proxy-mode.test.ts`: new, the cases above.
- `backend/src/`, `app/`, `compose/web.Dockerfile`, `deploy/`, `DEPLOY.md`, `ci.yml` and `release.yml` do not
  change.

## Gate

- **D13-AC-1** — `web` gets `BEHIND_PROXY` (default `off`), `compose/.env.example` names it, the Caddyfile reads it as `{$BEHIND_PROXY:off}`, and `web`'s start command sets `DOMAIN` to `http://$DOMAIN` when it is `on`, then runs `caddy run --config /etc/caddy/Caddyfile --adapter caddyfile` with `exec`. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-proxy-mode.test.ts` (the setting, start command and switch cases), and D07's settings case in `test/compose-stack.test.ts`.
- **D13-AC-2** — The Caddyfile has one site block, `{$DOMAIN} {`, holding the routing and the basic-auth import once each, and no site address with `http://` or `:80`; the proxy mode's `trusted_proxies static private_ranges` and `client_ip_headers CF-Connecting-IP` are outside that block. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-proxy-mode.test.ts` (the site block and client address cases).
- **D13-AC-3** — D07's, D08's, D09's and D11's tests pass, and no line of `backend/test/compose-stack.test.ts` (line 294 included), `backend/test/compose-basic-auth.test.ts` or `backend/test/compose-audio.test.ts` changes. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/compose-stack.test.ts test/compose-basic-auth.test.ts test/compose-audio.test.ts test/compose-images.test.ts`, and the reviewer checks that `git diff main -- backend/test/compose-stack.test.ts backend/test/compose-basic-auth.test.ts backend/test/compose-audio.test.ts` prints nothing.
- **D13-AC-4** — On the node's pull request, the `compose-stack` job's existing checks pass in the default mode, where requests with different `CF-Connecting-IP` values count as one client. In proxy mode, `/health` answers 200 `{"ok":true}` over plain HTTP with no redirect, `/`, `/sign-in`, `/api/courses` and the sample audio answer as in the default mode, and no certificate is served on 443. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned (the workflow's own run, not a test).
- **D13-AC-5** — On the node's pull request, in proxy mode, the 11th login inside a minute with `CF-Connecting-IP: 198.51.100.1` is answered 429 and a login with `CF-Connecting-IP: 198.51.100.2` right after is not. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned.
- **D13-AC-6** — On the node's pull request, in proxy mode with basic auth on, `/` answers 401 without the credentials and 200 with them, `/health` 200 without them, a Bearer call to `/api/courses` 200, and login with only a Bearer token Caddy's 401. The PR records the job's outcome, the outcomes of the workflow's other two jobs and the run's URL. *Verify:* the `Images` run on the PR's head commit, recorded in the PR; unpinned.
- **D13-AC-7** — The README's single-host section has the proxy-mode item and the Cloudflare Quick Tunnel walkthrough (`cloudflared tunnel --url http://localhost:80`, `DOMAIN` set to the trycloudflare host, `BEHIND_PROXY=on`, basic auth on, `docker compose up -d --build`, teardown with `docker compose down -v`), and `compose/.env.example`'s comments say what the mode does. The node's PR links its comment on issue #72 that gives the `compose/.env` lines replacing that issue's hand edits. *Verify:* the reviewer reads both against `compose/Caddyfile` and `compose/compose.yaml`, and reads the linked comment.
- **D13-AC-8** — The `compose-stack` job uses no secret, logs in nowhere and pushes nothing; the workflow's other two jobs, `backend/src/`, `app/`, `compose/web.Dockerfile`, `deploy/`, `DEPLOY.md`, `ci.yml` and `release.yml` are unchanged. The four `CI` jobs and the backend's typecheck pass. *Verify:* the reviewer diffs those files with `main` (`grep -n 'secrets\.\|login-action\|push: true' .github/workflows/images.yml` prints nothing), and CI's evidence in the PR.

## Risks

- A real tunnel is not checked in CI. The owner records a post-merge check through a Cloudflare Quick Tunnel
  (OD7): the app loads at the trycloudflare host with no redirect loop, sign-in works with basic auth on, and
  two clients on different networks are counted apart. CI sends `CF-Connecting-IP` from the runner itself.
- The `http://` scheme exists only in the environment of the process the start command runs. A `caddy adapt`
  or `caddy reload` run by hand with `docker compose exec web` reads the container's own `DOMAIN`, without the
  scheme, and would switch a running proxy-mode Caddy to HTTPS. The README says to recreate `web` instead.
- The start command replaces the `caddy:2` image's default command. If a later image changes how Caddy is run
  or drops `/bin/sh`, `web` stops starting, which the `compose-stack` job's boot catches.
- `cloudflared` passes the public host name as `Host` by default; a tunnel set to rewrite it would reach no
  site, since Caddy matches `DOMAIN`. The README's walkthrough uses the defaults.
- In proxy mode the host's port 80 serves the site over plain HTTP to anyone who reaches it, and basic auth
  credentials sent there travel unencrypted. A client on the host's own private network reaches Caddy from a
  private address, which proxy mode trusts, so it can set its own `CF-Connecting-IP` and pick its rate-limit
  key. Binding port 80 to `127.0.0.1` is not this node's work; the README says the mode is for a tunnel.
- `private_ranges` trusts every private address, not only the tunnel's end; a narrower `trusted_proxies` would
  need the bridge gateway's address, which Docker chooses per network.
- A proxy other than Cloudflare sends the client address in another header (`X-Real-IP`, `X-Forwarded-For`);
  behind it the limiter counts every client as one. The mode names Cloudflare's header only.
- D10 (an open spec PR for issue #67) also changes the Caddyfile's basic-auth matcher, the README's basic-auth
  item and the `compose-stack` job; whichever is built second merges the other's change.
- The CI checks send 11 logins from one `CF-Connecting-IP` and up to 11 refreshes from the runner; B19's
  60-second window must not hold earlier requests of the same key that push a check over its count.
