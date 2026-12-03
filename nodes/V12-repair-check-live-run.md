# V12 — repair-check-live-run

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V02, V08 | none | S |

**Owns:** no new path: it changes `voice-agent/repair_check.py` (V08) and adds a test file in V02's
`voice-agent/tests/`.
**Resolves:** #93

## Purpose

The owner's post-merge check of V08 (OD7), `python repair_check.py` with a Groq key, cannot finish a run (issue
#93):

- **403.** Groq's API sits behind Cloudflare, which refuses urllib's default `Python-urllib/3.x` User-Agent with
  `HTTP Error 403` and the body `error code: 1010`. With any explicit User-Agent the same key and request get a
  200. The content pipeline already sends one (`ljiljan-content-pipeline`, `content/src/synthesize-audio.ts`).
- **429.** A second run straight after the first hits Groq's per-minute token limit, `HTTP Error 429: Too Many
  Requests`, and `repair_check.py` ends with a traceback.
- **A repair step after a fine answer.** In a live run, after the learner answered properly ("Ja se zovem
  Ana.", not a signal), the tutor replied with a bare sentence starter, "Ja sam iz … .": it kept climbing the
  ladder instead of carrying on the conversation. The check does not flag it.
- **The learner's name as the tutor's.** In the live run of 2026-12-03 the tutor said "Ja sam Ana. A ti? Kako
  se zoveš?": it gave itself the name the learner gives in the script's last turn. The check does not flag it.

This node sends a User-Agent on every request, retries a 429, reports a request that still fails as that
exchange's error, flags a sentence starter or a closed choice (the ladder's fourth and third steps) in a
reply to a turn that is not a signal, and flags a reply in which the tutor gives Ana, the learner's name, as its
own.

The issue's third point, the default model `llama-3.3-70b-versatile` that Groq no longer serves, is issue #77's,
whose follow-up makes `repair_check.py` default to the voice agent's new default model. This node does not
change `DEFAULT_MODEL`.

## Tests

`voice-agent/tests/test_repair_check_live.py` (unittest, standard library only, no key, no network), in V02's
test folder; `urllib.request.urlopen` is patched in every test that builds a Groq `complete`, and the waits go to
a recording fake `sleep`. `test_repair_ladder.py` (V08) is not changed.

- **User-Agent.** The `complete` that `_groq_complete(model, api_key)` returns sends one request to Groq's chat
  completions URL whose `User-Agent` header is `ljiljan-repair-check`, with the key as a bearer token and a JSON
  body, and returns the reply's content.
- **429.** A 429 whose `retry-after` header is `7` and then a 200: `complete` returns the 200's reply and the
  fake `sleep` got `[7]`. A 429 with no `retry-after`, three times, then a 200: the waits are `[1, 2, 4]`. A
  `retry-after` of `600` waits 60. Mixed headers: a 429 with `retry-after` `7`, a 429 with none, then a 200: the
  waits are `[7, 2]`; a 429 with none, a 429 with `retry-after` `7`, a 429 with `retry-after` `abc`, then a 200:
  the waits are `[1, 7, 4]`. Four 429s in a row: four requests, three waits, and `complete` raises
  `repair_check.GroqError` whose message names 429.
- **Other failures.** A 403 with the body `error code: 1010` raises `GroqError` after one request, with no
  wait, and its message holds `403` and `error code: 1010`; a 500 whose body is 200 `x` followed by `TAIL` raises
  `GroqError` whose message holds `500` and the 200 `x` and not `TAIL`; a network error (`urllib.error.URLError`) raises
  `GroqError` too. No message holds the key (`test-secret-key` in the tests).
- **Reported, not raised.** With a fake model that raises `GroqError` at its second call, `run_check(fake, "A1",
  2)` returns the first run's first exchange as usual, its second exchange with an empty reply and the problem
  `error: <message>`, no other exchange of the first run, and the second run's four exchanges. `main` with that
  fake prints the error, exits 1 and writes no `Traceback`.
- **Repair step after a fine answer.** `check_reply(previous, reply, signal=False, hints)` flags a reply with a
  sentence starter (an ellipsis, `…` or `...`, outside a marked hint), such as "Ja sam iz … .", and a reply with
  a closed choice (a question with the word "ili"), such as "Da li se zoveš Emir ili Lejla?". With `signal`
  true neither is a problem: "Jesi li iz Sarajeva ili iz Mostara?" and "Ja sam iz …" are clean. "Drago mi je,
  Ana. Odakle si ti?" is clean with `signal` false. `run_check` with a fake that answers "Ja se zovem Ana." with
  "Ja sam iz … ." gets a problem on that exchange.
- **The learner's name as the tutor's.** `check_reply` flags "Ja sam Ana. A ti? Kako se zoveš?", "Ja se zovem
  Ana." and "Zovem se Ana, a ti?", with `signal` true and false. "Drago mi je, Ana. Odakle si ti?", "Jesi li Ana
  ili Maja?", "Ja sam Ljiljan. A ti?" and "Ja sam Anamarija." are not flagged for it. `run_check` with a fake
  that answers the first "Ne razumijem." with "Ja sam Ana. A ti? Kako se zoveš?" gets the problem on that
  exchange.

Today `_groq_complete` sends urllib's default User-Agent, an HTTP error raises out of `run_check` and `main`,
`GroqError` does not exist, and neither a starter or a choice after a turn that is not a signal nor the tutor
calling itself Ana is a problem.

## Changes

- `voice-agent/repair_check.py` (V08):
  - `_groq_complete(model, api_key, sleep=time.sleep)`: every request sends `User-Agent: ljiljan-repair-check`
    with the existing headers. On a 429 it waits the `retry-after` header's seconds (read without regard to
    case, at most 60) or, when the header is absent or not a number, the fallback wait, and tries again, at most
    three times. The fallback wait of the n-th retry is 1, 2, 4 s by retry number, whatever the earlier retries
    waited. A 429 after the last try, any other HTTP error, or a network error or timeout raises `GroqError` with
    the status and the start of the response body, its first 200 characters (or the network error), never the
    key.
  - `GroqError` (exception), new.
  - `run_check`: a `GroqError` from `complete` is recorded as that exchange, with an empty reply and the
    problem `error: <message>`, and ends that run; the next run starts as usual. Other exceptions are not caught.
  - `check_reply`: with `signal` false, a reply with an ellipsis outside a marked hint, or a question with the
    word "ili", gets the problem that it climbs the repair ladder after a turn that is not a signal. With any
    `signal`, a reply whose normalised text (`_norm`) contains `ja sam ana`, `ja se zovem ana` or `zovem se ana`
    as whole words gets the problem that the tutor uses the learner's name as its own.
  - The script (`FIRST_QUESTION`, `SCRIPT`), `DEFAULT_MODEL`, the options and the exit codes do not change. The
    docstring says that 429s are retried and a failed request is reported as an error.
- `voice-agent/tests/test_repair_check_live.py`: new, the cases above.

## Gate

- **V12-AC-1** — Every request `repair_check.py` sends to Groq carries the header `User-Agent: ljiljan-repair-check`, with the key as a bearer token and a JSON body. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_check_live)` (the User-Agent case).
- **V12-AC-2** — On a 429, the Groq `complete` waits the `retry-after` header's seconds (at most 60) or, without a usable header, the fallback wait of the n-th retry, 1, 2, 4 s by retry number whatever the earlier retries waited, retries at most three times, and returns the reply of a later success. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_check_live)` (the 429 cases).
- **V12-AC-3** — A 429 after the last retry, any other HTTP error and a network error raise `GroqError` naming the status (and, for an HTTP error, the start of the body, its first 200 characters), never the key; `run_check` records it as that exchange's `error: …` problem with an empty reply, ends that run and plays the next; and `main` prints it and exits 1 without a traceback. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_check_live)` (the other failures and reported cases).
- **V12-AC-4** — After a learner turn that is not a signal, `check_reply` flags a reply with a sentence starter (an ellipsis outside a marked hint) or a closed choice (a question with the word "ili"); after a signal it flags neither. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_check_live)` (the repair step cases).
- **V12-AC-5** — V08's tests pass unchanged, with the same script. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)`, and the reviewer reads the diff of `voice-agent/tests/test_repair_ladder.py`, which is empty, and of `SCRIPT` and `FIRST_QUESTION` in `repair_check.py`, which do not change.
- **V12-AC-6** — `check_reply` flags a reply whose normalised text contains `ja sam ana`, `ja se zovem ana` or `zovem se ana` as whole words (the tutor using the learner's name as its own), whatever `signal` is, and flags no reply that only addresses or names the learner. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_check_live)` (the learner's name cases).

## Risks

- The tests use a fake `urlopen`; that Groq answers 200 with the User-Agent and how a real 429 looks are shown by
  the owner's run of `python repair_check.py --runs 2` with a Groq key after merge (OD7), recorded on the issue.
- Until issue #77's follow-up is built, `DEFAULT_MODEL` is a model Groq no longer serves, so the owner's run
  needs `--model` or `GROQ_LLM_MODEL`. That follow-up changes `DEFAULT_MODEL` and the docstring of the same
  file; neither node depends on the other, so the one built second brings in the other's change.
- The repair-step rule is a heuristic. After a fine answer, a closed choice can be fair conversation ("Voliš li
  kafu ili čaj?") and an ellipsis can be style; both are flagged, and the owner reads the printed exchanges.
- The script keeps "Ja se zovem Ana." (V08's tests use that line), and the learner gives the name only in the
  script's last turn. A reply earlier in a run cannot have taken "Ana" from the learner, but the model can still
  pick it, as in the live run of 2026-12-03, and the reply to the last turn sees it; V12-AC-6 flags the tutor
  giving that name as its own in any reply. The rule matches three phrasings only: another way of claiming the
  name ("Moje ime je Ana") is not flagged. The prompt names the tutor Ljiljan and its examples name no one; the
  tutor's name is left to issue #84's follow-up.
- A run of `--runs 5` can wait up to about four minutes when every request hits the limit.
