# A15 — tutor-call-route

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A01, A04, A08, A09, A13 | none | S |

**Owns:** `app/app/tutor-call.tsx`, `app/__tests__/tutor-route.test.tsx`
**Resolves:** #81

## Purpose

On web, **Start conversation** on the Tutor tab does nothing: no navigation, no error, and no request reaches
the backend (issue #81). Two route files share the URL `/tutor`: the Tutor tab, `app/app/(tabs)/tutor.tsx`
(A08; a group such as `(tabs)` adds no path segment), and the full-screen call, `app/app/tutor.tsx` (A08), which
the root stack in `app/app/_layout.tsx` (A04) declares as `<Stack.Screen name="tutor">`. The tab's
`router.push('/tutor')` resolves to the tab it is already on, so the call screen never opens. The tutor's tests
mock `expo-router` (A08's `voice-tutor.test.tsx`, A13's `web-voice-tutor.test.tsx`) or stub both routes (A09's
`auth-navigation.test.tsx`), so none of them sees the clash. The owner found it testing the deploy; a local build
with the call screen renamed gets past the button.

This node gives the call screen a URL of its own: the route file becomes `app/app/tutor-call.tsx`, the root
stack declares `tutor-call` with today's options, and the tab opens `/tutor-call`. The tab keeps `/tutor`. The
call screen's behaviour (A08, A13) does not change, only its file name and URL. A new app test checks that no two
route files share a URL, and that the button on the real Tutor tab reaches the call screen through expo-router's
`renderRouter`.

## Tests

`app/__tests__/tutor-route.test.tsx` (jest-expo, no key, no network), outside `app/app/` (A10).

- **Route table.** The URL of every route file under `app/app/` (`.ts` or `.tsx`, not a `_layout`), with group
  segments such as `(tabs)` dropped and a trailing `index` read as its folder, is different from every other
  file's. The test may compute it from the files on disk, or take it from expo-router's own route table if
  that is reachable in jest. A failure names the files that share a URL.
- **Call route.** `app/app/tutor-call.tsx` exists and `app/app/tutor.tsx` does not.
- **Start conversation.** `renderRouter` (`expo-router/testing-library`) gets a route map with the real root
  layout (`app/app/_layout.tsx`), the real tab layout (`app/app/(tabs)/_layout.tsx`) and the real Tutor tab
  (`app/app/(tabs)/tutor.tsx`); every other route the root stack and the tab bar declare, the call screen
  (`tutor-call`) among them, is a stub screen that renders its own text, so the test does not load LiveKit or
  A08's call screen. The API client and the native modules are mocked as in A09's test (`authApi.me` resolves
  with a user, so the boot lands signed in). The test opens the Tutor tab and presses **Start conversation**:
  the app's pathname is `/tutor-call` and the call stub is shown.

Today the route-table case fails (`tutor.tsx` and `(tabs)/tutor.tsx` share `/tutor`), the call-route case fails,
and the start-conversation case fails (the push goes to `/tutor` and the call stub never shows).

## Changes

- `app/app/tutor.tsx` (A08) moves to `app/app/tutor-call.tsx`, unchanged apart from comments that name its path.
- `app/app/_layout.tsx` (A04): `<Stack.Screen name="tutor-call" …>`, with today's options (a full-screen modal
  that slides from the bottom). Nothing else in the layout changes.
- `app/app/(tabs)/tutor.tsx` (A08): **Start conversation** calls `router.push('/tutor-call')`, and the comment
  that names the call's route names the new one.
- `app/src/features/tutor/__tests__/voice-tutor.test.tsx` (A08) and `app/__tests__/web-voice-tutor.test.tsx`
  (A13) load the call screen from `app/app/tutor-call` in place of `app/app/tutor`. No case is renamed, removed
  or changed otherwise.
- `app/__tests__/auth-navigation.test.tsx` (A09): the route map's stub for the call screen is keyed
  `tutor-call` in place of `tutor`, so the map matches the route files. No case changes.
- `app/src/features/tutor/VoiceCallLive.tsx` and `VoiceCallLive.web.tsx` (A08): comments that name
  `app/tutor.tsx` name `app/tutor-call.tsx`.
- `app/README.md` (A01): the voice-tutor note names `app/tutor-call.tsx` for the call screen.
- `app/__tests__/tutor-route.test.tsx`: new, the cases above.

## Gate

- **A15-AC-1** — No two route files under `app/app/` resolve to the same URL once group segments are dropped; the call screen is `app/app/tutor-call.tsx` and `app/app/tutor.tsx` is gone. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-route.test.tsx)` (the route-table and call-route cases).
- **A15-AC-2** — On the real Tutor tab, pressing **Start conversation** navigates to `/tutor-call` and shows the call screen, not the tab. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-route.test.tsx)` (the start-conversation case).
- **A15-AC-3** — The root stack declares the call as `tutor-call` with today's options (a full-screen modal that slides from the bottom) and no screen named `tutor`, and no file under `app/` still names `app/tutor.tsx` or pushes `/tutor` for the call. *Verify:* the reviewer reads the diff of `app/app/_layout.tsx` and `app/app/(tabs)/tutor.tsx`, and `grep -rn "app/tutor'\|app/tutor\.tsx\|push('/tutor')" app --include=*.ts --include=*.tsx --include=*.md --exclude-dir=node_modules --exclude=tutor-route.test.tsx` prints nothing (the excluded file is this node's own test, whose call-route case names `app/app/tutor.tsx` only to check that it is gone).
- **A15-AC-4** — The call screen's existing tests, the shell's navigation tests and the routes-folder test still pass with only their load path or stub key changed, and the app's typecheck passes. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath src/features/tutor/__tests__/voice-tutor.test.tsx __tests__/web-voice-tutor.test.tsx __tests__/auth-navigation.test.tsx __tests__/routes-folder.test.ts)`, the reviewer reads those files' diffs, `(cd app && npx tsc --noEmit)` and CI's app job.

## Risks

- jest-expo resolves for a native platform, so the start-conversation case runs the router in memory, not a
  browser. Whether the button opens the call on the deployed web build is part of the owner's post-merge browser
  check (OD7), with the checks A13 and A14 name.
- A bookmark or link to `/tutor` now opens the Tutor tab, not the call; the call starts only from the tab's
  button, which asks for a new session anyway.
- `renderRouter` needs the shell's native-module mocks; the test repeats A09's mocks rather than sharing them,
  since A09's test file is not a helper.
- The route-table case computes URLs itself if expo-router's table is not reachable in jest; it then knows only
  groups and `index`, which are the only special segments `app/app/` uses today.
