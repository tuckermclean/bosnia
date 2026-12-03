# B20 — tutor-session-hints

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | B04, B09 | B21 | S |

**Owns:** `backend/test/tutor-hints.test.ts`
**Resolves:** #82

## Purpose

The learner's English-hints setting (issue #82) is chosen in the app (A16) and used by the voice agent (V10),
which reads the session's options from the LiveKit room metadata. `POST /api/tutor/session`
(`backend/src/routes/tutor.ts`, B09) accepts `level` and `scenario` and passes them to the minter
(`backend/src/services/livekit.ts`, B04), which writes them as the room's JSON metadata. A `hints` field in the
request is dropped today by the body schema.

This node lets the request carry the setting: an optional boolean `hints`, put in the room metadata next to the
level and scenario. A request without it keeps today's metadata, so the agent falls back to the level's default.
A `hints` that is not a boolean is a 400, like an unknown level. The session row is unchanged.

## Tests

`backend/test/tutor-hints.test.ts` (vitest, PGlite, `fakeMinter` from `backend/test/helpers.ts`, no key).

- **On and off.** A signed-in `POST /api/tutor/session` with `{level: "A1", hints: true}` answers 200 and the
  minter gets the metadata `{level: "A1", hints: true}`; with `hints: false`, `{level: "A1", hints: false}`;
  with a scenario too, the metadata has all three.
- **Absent.** With `{level: "A2"}` the minter's metadata has no `hints` key, as today.
- **Invalid.** `hints: "yes"` and `hints: 1` answer 400 and mint nothing.
- **Unchanged.** The session row has the same fields as today (no new column), and a request without auth is
  still a 401.

Today the schema drops `hints`, so the on-and-off cases fail and `hints: "yes"` is a 200.

## Changes

- `backend/src/routes/tutor.ts` (B09): the body schema gets `hints: z.boolean().optional()`; the route passes
  `hints` to the minter only when the request has it.
- `backend/src/services/livekit.ts` (B04): `TutorRoomMetadata` gets `hints?: boolean`, written into the room's
  JSON metadata as given. The real minter writes the metadata today only when it has a level or a scenario; it
  also writes it when it has a `hints`, so a request with only `hints` reaches the agent.
- `backend/test/tutor-hints.test.ts`: new, the cases above.

## Gate

- **B20-AC-1** — A tutor session request with a boolean `hints` puts it in the room metadata the minter gets, next to the level and scenario. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-hints.test.ts` (the on-and-off cases).
- **B20-AC-2** — A request without `hints` mints the same metadata as today, and a non-boolean `hints` is a 400 that mints nothing. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-hints.test.ts` (the absent and invalid cases).
- **B20-AC-3** — The real minter writes the room metadata when it has a level, a scenario or a `hints`, the session row and the existing tutor session tests are unchanged and pass, and the backend typecheck passes. *Verify:* `npm test -w @bosanski/backend -- --maxWorkers=2 test/tutor-hints.test.ts test/tutor.test.ts`, the reviewer reads the diff of `backend/src/services/livekit.ts`, `npm run typecheck -w @bosanski/backend` and CI's backend job.

## Risks

- The setting is not stored on the server: the app keeps it on the device (A16) and sends it with each session,
  like the level, so a learner on a second device sets it again.
- `services/livekit.ts`'s real minter needs LiveKit keys to reach a server; `tutor-hints.test.ts` checks it with
  `RoomServiceClient` mocked, as `dep-pins.test.ts` does, and that it writes the metadata, `hints` included, when
  `hints` is the only field is also checked by the reviewer in the diff (B20-AC-3).
