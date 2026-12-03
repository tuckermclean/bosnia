# A16 — tutor-hints-ui

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | A03, A07, A08, A13, A15 | A17 | M |

**Owns:** `app/__tests__/tutor-hints.test.tsx`
**Resolves:** #82

## Purpose

Issue #82: a beginner who is stuck gets a short English hint as text while the tutor's voice stays Bosnian. The
voice agent publishes each hint on the LiveKit data topic `lk.tutor.hint` as JSON `{type: "hint", text, reply}`,
where `reply` is the cleaned text of the tutor's reply the hint belongs to (V10), and it gives hints only when
the session's `hints` setting is on (B20 puts it in the room metadata). Today the app has no such setting, its
session request sends only the level (`useTutorSession`, A03), and the call's transcript card
(`VoiceCallLive.tsx`, A08; `VoiceCallLive.web.tsx`, A13) lists only the tutor's transcribed lines. The Tutor tab
says Ljilja "will simplify her language for beginners instead of switching to English".

This node adds the app's side:

- **Setting.** **English hints** on the Profile tab (`app/app/(tabs)/profile.tsx`, A07): a switch with a caption
  that says hints are short English text on screen in the voice tutor and that the tutor always speaks Bosnian.
  The prompt gives hints only at A1 and A2 (V08), so the switch is shown only when the learner's level (from
  `deriveLearnerLevel`, A08) is A1 or A2; from B1 up Profile shows no switch and the setting is off, whatever was
  stored. At A1 and A2 its value is the learner's own choice when they have made one, else the level's default:
  on at A1, off at A2. The choice is kept on the device in the store the tokens use (SecureStore on native,
  `localStorage` on web), so it survives a restart; no new dependency.
- **Session.** Both call components send the setting's value as `hints` with the session request
  (`useTutorSession(level, scenario, hints)` → `tutorApi.startTutorSession({level, scenario, hints})`). The call
  reads the setting before it asks for the session, so it asks once, as A14 requires.
- **Hints in the transcript.** A shared component, `TutorTranscript`, renders the transcript card for both call
  components: each tutor line, and under it the hints that belong to it, marked as English (testID
  `tutor-hint`). Each call component subscribes to `lk.tutor.hint` (`useDataChannel` from
  `@livekit/components-react`) and ignores a message that is not JSON or not of type `hint`. A hint belongs to the
  newest tutor line whose text, with spaces collapsed and trimmed, is the hint's `reply` or a non-empty start of
  it (an interrupted reply shows only its start); a hint whose line has not appeared yet is held until it does.
  With hints off the agent sends none, so none shows.
- **Tutor tab.** The tip on `app/app/(tabs)/tutor.tsx` (A08) says the call is in Bosnian and that, when the
  learner is stuck, short English hints appear on screen, which they can turn off in Profile. It no longer says
  "instead of switching to English".

## Tests

`app/__tests__/tutor-hints.test.tsx` (jest-expo, no key, no network). The device store, the API client (`@/api`)
and the courses hook are mocked as each case sets; `@livekit/components-react` and `@livekit/react-native` are
mocked as in A13's and A08's tests, with `useDataChannel` recording its topic and callback.

- **Default and choice.** With no stored choice the setting is on at A1 and off at A2, B1 and B2; a stored on or
  off wins at A1 and A2; at B1 and B2 the setting is off even with a stored on; setting it writes the choice to
  the store, and a new render reads it back.
- **Profile.** At A1 and A2 the Profile tab shows the **English hints** switch with the caption; at A1 with no
  choice it is on; pressing it stores off and shows off. At B1 and B2 no switch or caption is shown.
- **Session.** Rendering a call component (web, by its file, and native) with the setting on sends
  `startTutorSession` a request with `hints: true`, and with it off `hints: false`, including at B1 with a stored
  on; the request is sent once, after the setting is read.
- **Transcript.** `TutorTranscript` with lines and hints shows each hint under its line; a hint whose `reply`
  extends a shorter line's text goes under that line; a hint that arrives before its line is shown once the line
  appears; without hints no `tutor-hint` element is rendered.
- **Data topic.** In each call component, a message on `lk.tutor.hint` delivered through the `useDataChannel`
  mock shows its text under the matching tutor line; a malformed message and a message of another type show
  nothing and do not throw.
- **Tutor tab.** The tab's text says hints appear on screen and no longer contains "instead of switching to
  English".

Today the setting, the `hints` request field, `TutorTranscript` and the subscription do not exist.

## Changes

- `app/src/features/tutor/hintsSetting.ts` (with a `.web.ts` if the store differs): read and write the learner's
  choice, the level's default (on at A1, off at A2, off from B1 up whatever is stored), and a hook that gives the
  effective value, whether the switch applies at the level, and whether it has been read.
- `app/src/features/tutor/TutorTranscript.tsx`: new shared transcript card (lines, paired hints), with the
  pairing rule above as an exported function.
- `app/src/features/tutor/VoiceCallLive.tsx` and `VoiceCallLive.web.tsx` (A08, A13, A15): read the setting, pass
  `hints` to `useTutorSession`, subscribe to `lk.tutor.hint`, and render `TutorTranscript`. The rest of each call
  (status, mute, interrupt, end call, failures) does not change.
- `app/src/hooks/useTutor.ts`, `app/src/api/tutor.ts` and `app/src/types/api.ts` (A03): an optional `hints` in
  `TutorSessionRequest` and a third `useTutorSession` argument, in the query key; the hook stays one-shot (A14)
  and can be held until the setting is read.
- `app/app/(tabs)/profile.tsx` (A07): the switch and caption, shown at A1 and A2.
- `app/app/(tabs)/tutor.tsx` (A08, A15): the tip's text.
- `app/__tests__/web-voice-tutor.test.tsx` (A13) and `app/src/features/tutor/__tests__/voice-tutor.test.tsx`
  (A08): their LiveKit mocks get `useDataChannel`, and they mock the hints setting if needed. The session-level
  assertions, `toHaveBeenCalledWith('B1')` in A13-AC-1's "requests the session for the level it is given" and
  A08-AC-6's "requests a session for the level it is given", are relaxed to check only the level argument (the
  hook now also gets `scenario` and `hints`); the owner approved this change to the two frozen lines (issue #82).
  No case is renamed, removed or changed otherwise.
- `app/__tests__/tutor-hints.test.tsx`: new, the cases above.

## Gate

- **A16-AC-1** — At A1 and A2 the English-hints setting is the learner's stored choice, else on at A1 and off at A2; from B1 up it is off whatever is stored; a choice is kept on the device across renders. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-hints.test.tsx)` (the default-and-choice cases).
- **A16-AC-2** — At A1 and A2, Profile shows an **English hints** switch with its caption, showing the effective value, and pressing it stores the opposite; from B1 up, Profile shows no switch. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-hints.test.tsx)` (the profile case).
- **A16-AC-3** — Both call components send the setting as `hints` in a single tutor session request, after the setting is read. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-hints.test.tsx)` (the session cases).
- **A16-AC-4** — A hint received on `lk.tutor.hint` shows under the tutor line whose text is its `reply` or the start of it, in both call components, a hint before its line waits for it, a malformed message shows nothing, and without hints no hint is shown. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-hints.test.tsx)` (the transcript and data-topic cases).
- **A16-AC-5** — The Tutor tab says English hints appear on screen and no longer says Ljilja will not switch to English. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath __tests__/tutor-hints.test.tsx)` (the tutor-tab case).
- **A16-AC-6** — The call's, the web call's and the session hook's existing tests pass with at most their mocks extended and the session-level assertions of A08-AC-6 (`voice-tutor.test.tsx`) and A13-AC-1 (`web-voice-tutor.test.tsx`) relaxed to check only the level argument, and the app typecheck passes. *Verify:* `(cd app && npx jest --maxWorkers=2 --runTestsByPath src/features/tutor/__tests__/voice-tutor.test.tsx __tests__/web-voice-tutor.test.tsx __tests__/tutor-session.test.tsx __tests__/routes-folder.test.ts)`, the reviewer reads those test files' diffs, `(cd app && npx tsc --noEmit)` and CI's app job.

## Risks

- The tests mock LiveKit, so they pin the wiring. A hint seen in a real call needs V10 and B20 merged, and is the
  owner's post-merge browser check (OD7).
- `useDataChannel` comes from `@livekit/components-react`; the native call joins with `@livekit/react-native`'s
  `LiveKitRoom`, whose room context the hook must see. The native call is not run outside jest (A08).
- The setting is per device, not per account (B20).
- The pairing compares text, so two tutor lines with the same text put a hint under the newer one.
- A15 (issue #81, spec merged, node PR #86 open) moves the call route to `app/app/tutor-call.tsx`, changes
  **Start conversation** in `app/app/(tabs)/tutor.tsx` and edits comments in the two call components, files this
  node edits too; A16 depends on A15, so it is built on A15's result.
- The switch is hidden from B1 up; a learner who drops back to A2 finds their stored choice again.
