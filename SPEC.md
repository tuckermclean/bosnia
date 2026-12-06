# SPEC: Ljiljan (bosanski)

## What this is
This monorepo holds Ljiljan, which teaches Bosnian through three features: a gamified lesson engine (skill
tree, lessons, hearts, streaks), a pronunciation grader that scores a recorded phrase, and a real-time Bosnian
voice tutor. Its packages:

- `app/`: the Expo (React Native + TypeScript) client;
- `backend/`: the Fastify + Drizzle API (auth, courses, progress, pronunciation, tutor sessions); it calls
  Groq for pronunciation grading and mints the short-lived LiveKit room tokens for tutor sessions;
- `content/`: the TypeScript curriculum pipeline (CEFR blueprint, generation, validation, `bs-BA` TTS,
  native-speaker review export and import) and the generated curriculum it commits;
- `voice-agent/`: the Python LiveKit worker that runs the voice tutor; it reads the LiveKit, Groq and Azure
  keys itself (the same Secret as the backend);
- `deploy/` and `.github/`: Kubernetes manifests, CI and the release image build.

Two request paths: auth, lessons, progress and pronunciation go app → backend; the voice tutor goes
app → LiveKit → voice agent, with a room token the app first gets from the backend.

**Scope.** The web app comes first: the Expo web build served with the backend on the same origin. Native
builds come later; there is no app-store work. **Non-goals:** writing and reviewing the Bosnian content is the
owner's work, not nodes; nodes change the pipeline and its tooling, never the curriculum data.

## Principles
Every change respects these.
1. Keys stay server-side: no key in the client. The backend and the voice agent hold the Groq, LiveKit and
   Azure keys; the app gets only short-lived LiveKit room tokens from the backend. The content pipeline uses
   the owner's Azure and Anthropic/OpenAI keys on the owner's machine.
2. Azure `bs-BA` voice authenticity comes before latency.
3. Content stays `unreviewed` until a native speaker signs off.
4. Tests and local dev need no Docker and no keys (PGlite locally and in tests).
5. Voice-agent modules import with zero env vars set.
6. Dependencies are pinned and bumped deliberately.
7. A missing key fails clearly. The backend answers a 503 that tells the client the feature is unavailable
   (e.g. "pronunciation is unavailable"), not the variable's name, and its server log names the missing key;
   a script or the voice agent exits non-zero naming the missing key.
8. Web first.

## State
**Done.** The lesson engine, auth with refresh-token rotation, progress sync, pronunciation scoring by
transcript, the tutor session endpoint, the voice agent, the curriculum pipeline and its review tooling, CI,
the release image build and the Kubernetes manifests. The A1→B2 curriculum is generated and committed
(`content/generated/`, 29 skills); all of it is `unreviewed`. The baseline gate run (see `docs/graph.yaml`), a
local run on Node 20 and Python 3.13 (see OD9), passes: backend 51 tests, content 26, app 25, voice-agent 9;
nothing is known red.

**Known gaps and stale docs** (for later nodes):
- `content/README.md` and `FOLLOWUPS.md` still say the curriculum is "A1 only".
- `content/README.md` documents `npm run seed-a1`, which no package script defines; B13 removes that line,
  and a hygiene node is still to remove `content/scripts/seed-a1.ts`.
- `DEPLOY.md` §4 documents `npm run db:migrate -w @bosanski/backend`, whose script runs `src/db/migrate.ts`, a
  file that does not exist, and `db:generate`, which runs `drizzle-kit` with no `drizzle.config.ts`. B13
  removes both scripts, has §4 say the schema comes only from `initSchema()` on boot, and adds a test that
  every script `DEPLOY.md` and `content/README.md` name exists.
- Requests the client gets wrong are answered 500, not a 4xx: a malformed JSON body, an unsupported content
  type, a `POST /api/pronunciation` that is not multipart, and the second of two concurrent sign-ups with one
  email. B16 answers each with its 4xx and keeps every other error at 500.
- `backend/package.json`'s `start` script and `main` point at `dist/index.js`, but the build emits the server
  entrypoint at `dist/src/index.js`, so `npm start -w @bosanski/backend` fails. B14 points both at the emitted
  file and adds a test that checks them and the Dockerfile's `CMD` against `backend/tsconfig.json`.
- A missing Groq or LiveKit key gives a 500 from `/api/pronunciation` and `/api/tutor/session`, not
  principle 7's 503, and the backend's logger is off, so no server log names the missing key or any 500's
  cause. B15 answers 503 naming the feature, logs the missing settings, and turns the server's logger on.
- A07's home test, `app/app/(tabs)/__tests__/home.test.tsx`, sits in expo-router's routes folder, so the route
  context reads it as the route `(tabs)/__tests__/home.test` and the app bundles load it. A10 moves it to
  `app/__tests__/` and adds an app test that fails when a test file lands under `app/app/`.
- B07-AC-2's streak test backdates `lastActive` by 25 hours from the real clock, so it fails when the backend
  suite runs between 00:00 and 01:00 UTC, and no test pins that streaks count UTC days rather than the host's.
  B17 puts the streak tests on a fixed clock and adds cases across a UTC midnight and under a non-UTC time zone.
- The app has no web build and the repository no single-host deployment. `app/package.json` lacks
  `react-dom` and `react-native-web` and has no export script; on web, `expo-secure-store` has no
  implementation, so storing the tokens throws and sign-in reports it as a connection problem (OD1); the
  pronunciation upload appends React Native's `{ uri, name, type }` part, which a browser's `FormData` turns into
  a string; and the tutor screen loads `@livekit/react-native`, which needs native WebRTC, and goes blank. A11
  adds the web export, `localStorage` tokens on web and honest sign-in errors; A12 uploads the recording as a
  `Blob` on web; A13 runs the tutor in the browser on `livekit-client`; D07 adds a Docker Compose stack in
  `compose/` that serves the web build and the backend on one HTTPS origin.
- `useTutorSession` (`app/src/hooks/useTutor.ts`) leaves react-query's `refetchOnReconnect` on, so when the
  browser comes back online mid-call it requests a new tutor session, a new room and token, and the call
  component hands the new token to `LiveKitRoom`. A14 makes the session one-shot and tests a reconnect.
- With `BASIC_AUTH=on`, the compose stack's Caddy asks for the basic credentials on every path but `/health`,
  so it answers the app's Bearer API calls with its own 401 and the app stops working after sign-in, and
  nothing stops an empty `DOMAIN`. D08 lets `/api/*` calls with a Bearer token through to the backend, keeps
  register, login and refresh behind basic auth, guards `DOMAIN`, and has the `Images` job sign in through
  Caddy with basic auth on.
- Register, login and refresh have no rate limit (OD3), and Fastify's `trustProxy` is off, so behind Caddy or
  an ingress `request.ip` is the proxy's address. B19 limits the three routes per client address, trusts
  `X-Forwarded-For` only from the proxies' addresses, and reads the limit, the window and those addresses from
  env settings.
- Every lesson's reference audio is silent. The committed manifest records only `PLACEHOLDER://` URLs; a
  synthesis run with the Azure key records a path relative to `content/` and counts the placeholders as cached;
  the seed copies the manifest's URL unchanged; nothing serves the audio files (OD4). B18 has the manifest record
  file names, synthesizes the placeholders on a keyed run and builds the URLs from `AUDIO_BASE_URL`; D09 has the
  compose stack serve the files at `/audio/` and documents the synthesis command.
- A beginner who doesn't understand the voice tutor hears the same sentence again: the prompt forbids English
  and its only fallback is to simplify and repeat; a reply's markdown and parenthetical repeats reach the
  `bs-BA` voice; and the call has no hint or translation. V08 gives the prompt a Bosnian repair ladder, V09
  cleans every reply before speech and the transcript, B20, V10 and A16 add on-screen English hints behind a
  Profile setting at A1 and A2, and B21 and A17 add tap to translate. Silence after a question is not a signal
  the model sees (issue #89). The prompt's tutor name, Ljiljan where the app says Ljilja, is left to issue #84's
  follow-up. V08's live check, `repair_check.py`, cannot finish a run against Groq: Groq refuses urllib's default
  User-Agent (a 403, `error code: 1010`) and a 429 ends the run with a traceback; V12 sends a User-Agent, retries
  a 429 and flags a repair step after a turn that is not a signal and a reply in which the tutor calls itself Ana,
  the learner's name.
- The voice agent's default `GROQ_LLM_MODEL`, `llama-3.3-70b-versatile`, is no longer served by Groq (issue
  #77), so with the default settings the tutor fails at its first reply, and nothing checks the keys or models at
  start-up: `load_config()` runs only when a call is dispatched. V11 makes `openai/gpt-oss-120b` the default and
  has a worker exit at start, naming the setting, when a key is missing or rejected or a selected model is not
  served.
- Every reference clip is in one voice, `AZURE_TTS_VOICE` (default `bs-BA-VesnaNeural`), and the learner cannot
  choose another. C09 has the synthesis record each text in every voice of `AZURE_TTS_VOICES` (Vesna and Goran);
  B22 has the seed give each exercise every voice's URL; A18 adds a Lesson voice setting on Profile (alternate,
  female, male) with the app's own labels. The voice tutor's voice stays one per deployment.
- A lesson is mostly silent: only the listen-and-choose and speak exercises have audio, and only on a press,
  though the manifest records every vocabulary item and target phrase. B23 has the seed give the
  multiple-choice, word-bank and match-pairs exercises a URL list per Bosnian string with a recording
  (`wordAudio`); A19 adds a "Play audio automatically" setting (on by default) that plays the listen and speak
  phrase when the exercise opens and after Check; A20 gives each recorded Bosnian string a speaker and plays the
  correct answer after Check, in the Lesson voice.
- A20's speakers sit beside each choice, tile and card, and tapping the word itself plays nothing (issue #144). A25
  makes a tap on a Bosnian choice, tile or card play it as well as doing what it does today, and removes those
  speakers; a Bosnian multiple-choice prompt keeps its one speaker.
- A replay of a skill is identical: each of the 29 skills has one fixed lesson of six exercises, which use only
  some of its 10 to 12 words, and nothing records which words a learner knows, so earlier words never come back.
  "Adaptive sessions" below plans a reviewed pool per skill and sessions assembled on the server with review of
  older words (issue #103, OD10, settled): B26, C11, C12, B27 to B32, A22 and A23; the switch to sessions by
  default waits for every skill's sentence pool.
- Finishing a session always fails with "Couldn't save your progress." (issue #155): the app's API client sends
  `Content-Type: application/json` on a request with no body, and Fastify answers A22's bodiless
  `POST /api/sessions/:id/complete` 400 before its handler runs. A27 sends the header only with a JSON body and
  tests the app's client against a real Fastify instance.
- The compose stack builds the backend and voice-agent images on the host although `Release` publishes them;
  the published images are linux/amd64 only; and Caddy always gets its own certificate and redirects to HTTPS,
  which loops behind a tunnel that terminates TLS, where every client would also share one auth rate-limit count.
  D11 has the stack run the published images by default with a local-build override that the `Images` job
  always uses; D12 publishes and PR-builds both images for linux/amd64 and linux/arm64; D13 adds
  `BEHIND_PROXY=on`, plain HTTP for `DOMAIN` that keys clients by `CF-Connecting-IP`, and a Cloudflare Quick
  Tunnel walkthrough.
- The deferred work in `FOLLOWUPS.md`: tutor turn persistence and session end, refresh-token reuse detection,
  the CORS allowlist, auth rate limiting, placeholder reference audio, coarse pronunciation scoring.

**Priorities**, in this order:
1. repository hygiene and broken docs;
2. dependencies;
3. the web build, a CORS allowlist and web hosting;
4. auth hardening;
5. the web voice tutor, tutor turns and reference audio;
6. migrations, graceful shutdown and tests for the review tool;
7. phoneme-level pronunciation scoring, later.

The `FOLLOWUPS.md` items are part of this list. No forge issue tracks this work yet: the owner opens an issue
for what should be built, and triage fits it into the graph as a planned node.

## Architecture
The app calls the backend's `/api` routes. The backend stores users, progress and tutor sessions in Postgres
(PGlite when `DATABASE_URL` is unset), creates its schema on boot (`initSchema()`), and seeds the course from
`content/generated/course.json` and the audio manifest (automatically in local dev, by a Job in production).
Pronunciation: the app uploads audio, the backend transcribes it with Groq Whisper and scores the transcript
against the target. The tutor: the backend mints a LiveKit room token, the app connects to LiveKit directly
with it (not through the backend), and the voice agent joins the room, runs VAD, STT, an LLM and Azure
`bs-BA` TTS, and logs each turn. The content pipeline runs on the owner's machine, outside the deployed
services, under the owner's keys. CI runs each package's typecheck (py_compile for the voice agent) and tests;
the release workflow builds the backend and voice-agent images after the same checks.

## The regime
The graph (`docs/graph.yaml`) holds the gate (the four test suites, and the failures they already have:
none), the paths out of scope (`content/generated/`, `content/audio-out/`, `app/assets/`) and the nodes. The
adoption is over: its six areas (`repo-root`, `content-pipeline`, `backend`, `app`, `voice-agent`, `deploy`)
were mapped, foundations first, into the imported nodes R01–R03, C01–C08, B01–B11, A01–A08, V01–V07 and
D01–D04, which own every tracked file outside the out-of-scope paths and the spec files. New work enters as a
forge issue that triage turns into a planned node.

## Adaptive sessions
A skill is a pool of material that goes through the review pipeline, and every session, the first one included, is
assembled on the server from it: the same words in a different order, through different exercises, with review of
older words. No LLM call runs while a learner practises. The fixed lessons keep working until the switch (OD10),
which a later spec PR plans once every skill has a sentence pool. This section is the design; the node specs hold
the criteria.

**1. The pool.** Per skill, in the course contract (C11):
- *Words:* the skill's `vocab` (bs, en, audio) as today; pool id `<skillId>-vocab-<n>`, the id the review export
  already gives it.
- *Sentences:* an optional `sentences` list of `{bs, en, words}`, where `words` lists the vocab texts (of this skill
  or an earlier one) the sentence uses; pool id `<skillId>-sentence-<n>`. The target is 24 per skill
  (`POOL_SENTENCES_PER_SKILL`), about two per word, so each word reaches a learner in more than one sentence.
- *Instructions:* seven Bosnian exercise instructions, one `{bs, en}` per key (`translate`, `translate_sentence`,
  `choose_word`, `listen`, `match`, `build`, `say`; e.g. "Prevedi", "Sastavi rečenicu"); pool id `instruction-<key>`.
  They live in `content/generated/instructions.json` (`{reviewStatus, items}`), which `assembleCourse` copies into
  `course.json`, because it rebuilds `course.json` from the skill files. Without them a prompt is the English
  instruction.

A `words` text names a vocab item when both are equal after B26's normalisation (trimmed, lower-cased, leading and
trailing `. , ! ? ; : … " ' „ “ ”` removed, runs of spaces made one). It resolves to the first match in its own
skill, else in the nearest earlier skill in course order (units, then skills, in `course.json`). C12's prompt lists
the vocab verbatim and asks for verbatim copies.

Pool ids are positions, and the lists are append-only: a correction changes an item in place and generation only
appends, so learner memory and audio stay attached to an item. Word exercises (multiple choice both ways, match
pairs, listen and choose, speak) and sentence exercises (word bank, translation multiple choice, listen and
choose, speak) are templates over pool items (B28), with distractors from the same skill, then its neighbours in
course order, so no Bosnian string outside the pool reaches a learner and nothing per exercise needs review.
`npm run generate-pool` (C12), a stage after `generate`, writes each skill's missing sentences from its vocab,
grammar focus and earlier skills' vocab, with a self-review pass, cached and resumable like C04, and the
instructions once; appending a sentence to a skill sets the skill's review status back to `unreviewed`. The
validator checks each sentence (its words are vocab of its skill or an earlier one, no duplicate), and the
course-wide diacritic check reads them;
`export-review` adds a row per sentence and per instruction under those ids and `apply-review` applies them, the
sign-off per unit as today. *Trade-off:* about 700 sentences to review on top of 342 words; a smaller pool
repeats sooner. A skill without sentences gets word exercises only.

**2. Learner memory (B29).** A `learner_items` row per learner and pool item: strength (Leitner box 1 to 5), last
seen, next due and the last five results. Every recorded answer updates the rows of the items it exercises: a
correct answer moves the item up one box, at most once per UTC day; a wrong one puts it back in box 1; next due
is last seen plus the box's interval (0, 1, 3, 7, 16 days). An item is due when next due has passed (an unseen
item of a completed skill is a review candidate after the seen due ones, B32) and weak when it is in box 1 or 2 or
has at least two misses among its last five.
The scheme is one interface chosen by `MEMORY_SCHEME` (`leitner`), so FSRS can replace it. *Trade-off:* Leitner
schedules coarsely but is discrete, testable and has no ease factor to tune, unlike SM-2. Answers are recorded per
exercise from stage 1 (B26, `answer_results`): a fixed lesson posts each one when the exercise reports its result,
on Continue (graded by the client, OD8); a session's are graded on the server. A row's `item_correct` holds a
per-item result where one exercise grades its items apart (match pairs); otherwise each item takes `correct`.

**3. The session assembler (B30, B31).** A pure function of the pool, the learner's memory, review candidates,
the settings and a stored seed:
- A session has `SESSION_LENGTH` (12) exercises: `round(12 × SESSION_REVIEW_SHARE)` (0.25: three) from review
  candidates when there are any (B32), the rest from the current skill.
- Current skill: weak items, then due ones, then up to `SESSION_NEW_ITEMS` (4) new words in pool order, then
  eligible unseen sentences in pool order (counted against the same `SESSION_NEW_ITEMS`), then the rest by oldest
  last seen. A new word gets a recognition and a later production exercise; a seen item one
  exercise, recognition in box 1 or 2, production from box 3. A sentence is eligible once each of its words is seen;
  an earlier skill's words count as seen.
- Tiers: 1 word recognition (multiple choice bs→en, listen and choose); 2 match pairs and word production (multiple
  choice en→bs, speak); 3 sentence recognition (listen and choose, multiple choice bs→en); 4 sentence production
  (word bank, speak). The plan is sorted by tier, ties by the seed; where two adjacent exercises share a type, the
  nearest later exercise of another type whose move puts no production ahead of a recognition sharing an item with
  it (a `match` included) moves up; if none qualifies, the two stay.
- On the server: `POST /api/sessions` stores `{id, user, skill, kind, seed, plan}` and returns the plan; `GET
  /api/sessions/:id` returns the same plan and the answers so far, so a reload resumes; `POST
  /api/sessions/:id/answers` grades the raw answer against the stored plan once (a speak exercise by the learner's
  pronunciation attempt for it, at 60 or more); `POST /api/sessions/:id/complete` applies the results. Tests pin a
  plan from a fixture pool and a seed.
- An exercise keeps today's shape (`prompt`, `promptEn`, `answer`, `choices`, `pairs`, `targetPhrase`, `audio`,
  `audioUrl`, and `wordAudio` as issue #98 adds it), so A06's five components, A18's voice choice and issue #98's
  lesson audio render it unchanged. The components gain an optional `onAnswer` that reports the raw answer.

**4. Progress (B31).** A skill is complete after `SKILL_COMPLETE_SESSIONS` (2) passed sessions of it (60 % or more
correct) once every word of the skill has been answered correctly at least once; that crowns it and unlocks the
next skill, and each later passed session raises the crown by one, up to 5, as a passed lesson does today. Xp (10
per correct answer), hearts (one per wrong answer) and the streak are applied at completion, as lesson-complete
does. The home path reads unlocked and crown as today. Existing learners keep their `user_skill_progress` rows (a
crowned skill counts as complete), their recorded answers are replayed into memory (`backfill-memory`, B29), and
the unseen items of their completed skills are review candidates, so review starts on them.

**5. Practice (B32, A23).** In scope, last: a review-only session across completed skills (due, unseen and weak
items, else the oldest seen), with xp, hearts and streak but no crown or unlock, from a Practice button on the
Learn tab.

**6. Audio.** The synthesis records every sentence in every voice of C09's list (C11); the seed gives each pool item
the audio list of its exact text, its `audioHash`'s voice first as B22 orders an exercise's voices (B27, B18's URL
rule), and the templates put it on the exercise, including `wordAudio`. So word audio keys on pool items; issue
#98's per-string lookup (B23) keeps serving the fixed lessons.

**7. What changes and what breaks.** Nothing breaks before the switch, and no node changes a frozen test line but the last one below:
- the course schema (C02) and the seed (B06) only gain fields, a table and the fixed exercises' item ids; the seed's
  counts, the lesson routes and lesson-complete (B07), OD8 for fixed lessons and B10's end-to-end test stay;
- A06's components gain `onAnswer`; their `onComplete({correct})` and its tests are unchanged; the lesson runner posts
  each answer (B26);
- A07-AC-6 (an unlocked skill opens its first lesson) holds while `LESSON_MODE` is `fixed`; it is superseded by
  A22-AC-1 when the sessions-default node merges;
- issue #98's B23, A19 and A20 and issue #101's C10, in flight, keep their criteria and work in sessions;
- the one exception, approved by the owner on issue #158: B33 adds `progress` to the session `complete` reply, so
  the reply's key list in B31's and B32's tests gains `"progress"` (those two lines only, quoted in B33).

Retiring means the app stops opening fixed lessons. They stay in the course data and the server routes for older
clients; removing them (C02's required `lessons`, B06's lesson rows, B07's routes, and the frozen tests that read
them in `content/test/validate.test.ts`, `backend/test/progress.test.ts`, `backend/test/integration.test.ts` and
`backend/test/auto-seed.test.ts`) is a later issue that needs the owner's approval of those test lines.

**8. Settings.** One module, `backend/src/learning-settings.ts` (B28), reads them from the environment with these
defaults, documented in `.env.example`: `LESSON_MODE` (`fixed`; `sessions` once the switch lands), `SESSION_LENGTH` (12),
`SESSION_REVIEW_SHARE` (0.25), `SESSION_NEW_ITEMS` (4), `SKILL_COMPLETE_SESSIONS` (2), `MEMORY_SCHEME` (`leitner`) and
`LEITNER_INTERVALS_DAYS` (`0,1,3,7,16`). An invalid value stops the boot and names the variable. `GET /api/courses`
tells the app the lesson mode. The pipeline's `POOL_SENTENCES_PER_SKILL` (24) is the content package's own.

**Stages.** Each ships on its own:
1. B26: per-exercise results; nothing changes for the learner.
2. C11, C12, B27, B28: the pool, its generation, review and seed, and the exercise templates.
3. B29, B30, B31, A22: learner memory (moved here from stage 4, since "new and weak first" needs it), the assembler
   and sessions of the current skill, behind `LESSON_MODE=sessions`, next to the fixed lessons.
4. B32: review of earlier skills mixed into each session, and practice sessions on the server.
5. A23: the Practice button; then the switch to sessions by default, a node that a later spec PR adds once every
   skill has a sentence pool (OD10).

## Node spec template
A node spec `nodes/<ID>-<name>.md` has the title `# <ID> — <name>`, the headings Purpose, Tests, Changes,
Gate and Risks, a header row `| Track | Deps | Unlocks | Size |`, an **Owns:** line, and criteria
`- **<ID>-AC-<n>** — … *Verify:* …`, numbered from 1 without gaps.

## Open decisions
Each has a default that holds until the owner decides otherwise.

- **OD1. Token storage on web.** `app/src/api/tokenStorage.ts` uses `expo-secure-store`, which has no web
  implementation. *Default:* on web, keep the tokens in `localStorage` behind the same `tokenStorage`
  functions; native keeps SecureStore. *Reason:* the web build will be same-origin and the access token is
  short-lived; httpOnly cookies would need a rework of the backend's auth. The real exposure is the 30-day
  refresh token (`backend/src/services/auth.ts`), which `localStorage` would also hold; rotation limits it.
- **OD2. CORS.** `backend/src/app.ts` registers `@fastify/cors` with `origin: true` (any origin). *Default:*
  the allowed origins come from a `CORS_ORIGINS` env var that lists them. Without it, a production backend
  answers no cross-origin request, since the web build will be served from the backend's own origin, and a
  local backend on PGlite accepts the Expo web dev server, `http://localhost:8081`. *Reason:* web first, same
  origin; dev keeps working without setup.
- **OD3. Auth rate limits.** Register, login and refresh have none. *Default:* `@fastify/rate-limit` on those
  three routes, 10 requests per minute per client IP, with Fastify's `trustProxy` set to the proxies' addresses
  so the client IP comes from the proxy's `X-Forwarded-For` (without it, behind an ingress, `request.ip` is the
  ingress's address, which would limit everyone together; with every address trusted, a client could pick its
  own key); in-memory per pod, switchable off in tests. *Reason:* the deployment runs two
  backend replicas and no shared store; a per-pod limit is coarse but needs no new infrastructure.
- **OD4. Reference audio URLs.** `content/src/synthesize-audio.ts` emits `PLACEHOLDER://<hash>.mp3` without an
  Azure key, and with one writes a relative `audio-out/<hash>.mp3`; the seed copies the manifest's URL into
  the course, and the app plays only `http(s)` URLs, so neither form plays. The audio files are not in git.
  *Default:* the manifest records file names; the seed builds each URL from an `AUDIO_BASE_URL` env var and
  keeps the placeholder when it is unset. *Reason:* the same manifest works locally and in production,
  wherever the files are hosted.
- **OD5. Schema migrations.** `initSchema()` only creates missing tables, and the `db:migrate` script points
  at a missing file. *Default:* drizzle-kit migrations in a tracked folder, applied by their own step (a Job
  before a rollout) under a Postgres advisory lock so two runners never apply at once; `initSchema()` stays
  for PGlite. *Reason:* two replicas boot at the same time; tests stay keyless and Docker-free.
- **OD6. Tutor turns endpoint auth.** `voice-agent/turn_logger.py` posts turns to `BACKEND_TURNS_URL` with an
  optional `BACKEND_TURNS_TOKEN`; the backend has no turns endpoint yet. *Default:* the endpoint requires a
  bearer service token equal to the backend's `BACKEND_TURNS_TOKEN`; a backend started without that token
  refuses every turn with a 503, so the missing setting shows. *Reason:* the agent writes for a user without
  the user's token.
- **OD7. Checking the live voice path.** A real voice round trip needs LiveKit, Groq and Azure keys, which
  tests may not use (principle 4). *Default:* voice-path nodes pin their behaviour with keyless tests; a real
  browser call is a post-merge check the owner records, not a merge criterion. *Reason:* principle 4 keeps
  keys out of CI.
- **OD8. Lesson results come from the client.** `backend/src/routes/progress.ts` accepts the app's
  `correctCount` and `total`. *Default:* accepted, clamped to the lesson's size (its exercise count), not
  regraded. *Reason:* a learning app with no stakes; regrading would need each attempt's answers on the server.
- **OD9. Runtime versions.** CI runs Node 22 and Python 3.11; the machine the loop's sessions run on has
  Node 20 and Python 3.13; the root `package.json` allows `node >=20`. *Default:* CI's versions are
  authoritative; a local run on other versions is advisory, and a difference between them is recorded in the
  node's CI evidence. *Reason:* CI is where the gate is judged.

- **OD10. Adaptive sessions.** Issue #103 retires the fixed lessons for sessions assembled from a reviewed pool.
  *Settled by the owner (PR #110):* the design in "Adaptive sessions" above, with these choices:
  1. Unreviewed pool items are served, with the "unreviewed content" tag, as lessons are today: a session is
     `reviewed` only when every pool item and instruction it shows is (B31).
  2. A skill is complete after 2 passed sessions, once every word of it has been answered correctly at least once.
  3. The pool target is 24 sentences per skill.
  4. Practice is in scope, as the last stage.
  5. After the switch, the fixed lessons stay in the course data and the server routes; removing them is a later
     issue.

  `LESSON_MODE` stays `fixed` until the sessions-default node, which a later spec PR adds once the owner has
  generated, committed and synthesized a sentence pool for every skill.
  *Reason:* the owner decided on pools, on-the-fly sessions, about 10 to 12 exercises and a quarter review (issue
  #103); the switch waits for content only the owner can produce.

## Conventions
- Branches `node/<ID>-<name>` for a node and `spec/<topic>` for a spec change.
- Sizes: S (under a day), M (two or three days), L (more; split it if you can).
- A node is done when its gate passes in CI on its PR and the PR is merged.
- Commit messages and PR descriptions use "issue #N" or "Refs #N" for issues; the loop closes issues once the
  nodes that build them are merged.
