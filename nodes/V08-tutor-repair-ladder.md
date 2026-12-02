# V08 — tutor-repair-ladder

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V02, V03 | V10 | M |

**Owns:** `voice-agent/repair_check.py`
**Resolves:** #82

## Purpose

A true beginner reaches a dead end with the voice tutor within three turns (issue #82, a first live call at A1).
Rule 1 of the prompt (`voice-agent/prompts.py`, V02) forbids English, and its only fallback is "simplify, slow
down and repeat" ("pojednostavi bosanski, uspori i ponovi"). When the learner said "ne razumijem" and then asked
for English, the tutor answered "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)" both times: the same
question, with the same Bosnian a second time in the parentheses where the model wanted an English gloss.

This node changes the prompt in three ways and adds a check that runs it against a real model:

- **Repair ladder.** In place of "repeat", a Bosnian-only ladder the tutor climbs, one step per reply, when the
  learner signals that they don't understand ("ne razumijem", "molim?", "sporije", "ponovi", a request in
  English, or an answer that doesn't fit the question):
  1. answer the question first, as a model the learner can copy ("Ja se zovem Ljilja. A ti? Kako se ti zoveš?");
  2. rephrase with fewer and more common words, or break the sentence into parts;
  3. offer a closed choice ("Jesi li dobro ili umorna?");
  4. give the start of the answer and let the learner finish it ("Ja se zovem …").
  The tutor never says a sentence word for word more than once in a row, never says the same text twice in one
  reply, and writes no parentheses. The gentle correction of rule 3 stays.
- **The tutor's name.** The prompt calls the tutor Ljiljan and the app calls it Ljilja (A08, A13). The tutor is
  **Ljilja**, with feminine forms in the prompt, matching the app and the default `bs-BA-VesnaNeural` voice
  (V03); the product keeps the name Ljiljan. Changing the app's strings instead would change merged tests (A13).
- **Hints.** `build_system_prompt(level, scenario=None, hints=False)`. With `hints` true at A1 or A2, the
  prompt allows at most one short English hint per reply, in the marked form `[[en: …]]` at the end of the
  reply, only after a signal of not understanding or a request in English, and tells the tutor that the hint is
  shown on screen and never spoken. Without `hints`, or at B1 and B2, the prompt has no hint rule. The voice
  stays Bosnian either way: V09 strips every marked hint before TTS, and V10 sends it to the app.

`voice-agent/repair_check.py` is the eval the issue asks for. It plays a scripted A1 exchange against a chat
model (the tutor asks "Kako se zoveš?", the learner answers "Ne razumijem." twice, then "Try that in English.")
and checks each tutor reply. It is keyless in the tests (a fake model); the owner's run against Groq with a key is
a post-merge check (OD7), recorded on the issue.

## Tests

`voice-agent/tests/test_repair_ladder.py` (unittest, standard library only, no key, no network), in V02's test
folder. `test_prompts.py` (V02) is not changed.

- **Ladder.** `prompts.py` exports `REPAIR_LADDER_EXAMPLES`, the four steps' examples in order. For each of A1,
  A2, B1 and B2 (with and without a scenario), the prompt contains the four examples in that order, the list of
  signals ("ne razumijem", "molim", "sporije", English), and the rules against a word-for-word repeat, the same
  text twice in a reply, and parentheses; it no longer contains "uspori i ponovi".
- **Name.** Every prompt contains "Ljilja" and not "Ljiljan".
- **Hints.** With `hints=True`, the A1 and A2 prompts contain `[[en:` and the words that limit it to one hint
  after a signal; with `hints=False` (the default) no prompt contains `[[en:`, and the B1 and B2 prompts contain
  none even with `hints=True`. The Bosnian-only phrases V02-AC-1 checks are in every prompt.
- **Check.** `repair_check.check_reply(previous, reply)` returns a list of problems: the reply says nothing but
  sentences of the previous tutor reply (compared without case, punctuation or extra spaces), the reply has one
  sentence twice, or the reply has a parenthesis. `run_check(complete, level, runs)` plays the script through a
  `complete(messages) -> str` callable and returns every exchange with its problems. A fake that answers
  "Ne razumijem." with "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)" gets problems on both counts; a
  fake that climbs the ladder gets none, and a second "Ne razumijem." answered with the first reply again is a
  problem.
- **Command.** `main([...])` with `GROQ_API_KEY` unset exits non-zero and its error names `GROQ_API_KEY`,
  without a network call; importing `repair_check` with no env var set works (principle 5); with a fake
  `complete`, `main` exits 0 when no exchange has a problem and 1 when one has, and prints every exchange.

Today `REPAIR_LADDER_EXAMPLES`, the `hints` argument and `repair_check.py` do not exist, and the prompt says
"Ljiljan" and "uspori i ponovi".

## Changes

- `voice-agent/prompts.py` (V02): rule 1 keeps "isključivo na bosanskom" and "nikad ne prelaziš na engleski"
  and replaces its "simplify, slow down and repeat" sentence with the ladder (`REPAIR_LADDER_EXAMPLES`) and the
  rules against repeating; the base prompt names the tutor Ljilja, in feminine forms; the A1 guidance's "ponovi
  ključne riječi" points to the ladder; `build_system_prompt` gets `hints: bool = False` and appends the hint
  rule only with `hints` at A1 or A2. The module docstring says the wording is unreviewed, as today.
- `voice-agent/repair_check.py`: new, standard library only (Groq's OpenAI-compatible chat completions over
  `urllib.request`), importable with no env var set. `python repair_check.py [--level A1] [--runs 5] [--model M]
  [--hints]`: the model is `--model`, else `GROQ_LLM_MODEL`, else V03's default; a missing `GROQ_API_KEY` exits 2
  naming it (principle 7); it prints each exchange and its problems and exits 1 if any exchange has one.
- `voice-agent/README.md` (V01) is not changed; the script's docstring says how to run it.
- `voice-agent/tests/test_repair_ladder.py`: new, the cases above.

## Gate

- **V08-AC-1** — At every level, with or without a scenario, the prompt gives the four-step repair ladder in order (model answer, simpler rephrasing, closed choice, sentence start) with the signals that start it, and no longer tells the tutor to repeat. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the ladder cases).
- **V08-AC-2** — At every level, the prompt forbids saying a sentence word for word more than once, saying the same text twice in one reply, and parentheses. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the ladder cases).
- **V08-AC-3** — The prompt names the tutor Ljilja and never Ljiljan, keeps the Bosnian-only rule, and V02's prompt tests pass unchanged. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder tests.test_prompts)` (the name case and V02's file), and the reviewer reads the diff of `voice-agent/tests/test_prompts.py`, which is empty.
- **V08-AC-4** — With `hints=True` at A1 or A2, the prompt allows at most one marked `[[en: …]]` hint per reply, only after a signal of not understanding or a request in English, and says it is shown and not spoken; without `hints`, or at B1 or B2, no prompt mentions `[[en:`. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the hints cases).
- **V08-AC-5** — `repair_check.py` flags a reply that only repeats the previous tutor sentence, a reply with a sentence twice and a reply with a parenthesis, passes a reply that climbs the ladder, imports with no env var set, and exits non-zero naming `GROQ_API_KEY` when it is unset. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the check and command cases).

## Risks

- The tests check the prompt's words and the check's logic, not how a model behaves with the prompt. The
  issue's acceptance "at A1, ne razumijem never gets back the same sentence" is shown by the owner's run of
  `python repair_check.py --level A1` with a Groq key after merge (OD7), recorded on the issue; a model that
  still repeats is a prompt change in a later node, not a red gate.
- `repair_check.py` uses V03's default model when `GROQ_LLM_MODEL` is unset; issue #77 reports that default
  (`llama-3.3-70b-versatile`) is no longer served, so until #77 is built the check needs `--model` or the env var.
- Silence after a question is a signal in the issue, but the model sees no turn for silence: the agent sends the
  LLM nothing until the learner speaks. The ladder covers silence only if a later node makes the agent prompt the
  model after a pause.
- The Bosnian wording, the feminine forms and the examples are unreviewed (principle 3), like the rest of the
  prompt.
- Renaming the tutor in the prompt leaves V02's Purpose, which is history, saying "Ljiljan".
