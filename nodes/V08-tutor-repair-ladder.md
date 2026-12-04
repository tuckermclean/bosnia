# V08 — tutor-repair-ladder

| Track | Deps | Unlocks | Size |
|---|---|---|---|
| now | V02, V03 | V10, V11, V12, V13 | M |

**Owns:** `voice-agent/repair_check.py`
**Resolves:** #82

## Purpose

A true beginner reaches a dead end with the voice tutor within three turns (issue #82, a first live call at A1).
Rule 1 of the prompt (`voice-agent/prompts.py`, V02) forbids English, and its only fallback is "simplify, slow
down and repeat" ("pojednostavi bosanski, uspori i ponovi"). When the learner said "ne razumijem" and then asked
for English, the tutor answered "Žao mi je, ponavljam: Kako se zoveš? (Kako se zoveš?)" both times: the same
question, with the same Bosnian a second time in the parentheses where the model wanted an English gloss.

This node changes the prompt in two ways and adds a check that runs it against a real model:

- **Repair ladder.** In place of "repeat", a Bosnian-only ladder the tutor climbs, one step per reply, when the
  learner signals that they don't understand ("ne razumijem", "molim?", "sporije", "ponovi", a request in
  English, or an answer that doesn't fit the question). `prompts.py` exports the four steps' examples, in order,
  as `REPAIR_LADDER_EXAMPLES`:
  1. answer the question first, as a model the learner can copy: "Ja sam iz Sarajeva. A ti? Odakle si ti?";
  2. rephrase with fewer and more common words, or break the sentence into parts: "Tvoj grad? Koji je tvoj grad?";
  3. offer a closed choice: "Jesi li iz Sarajeva ili iz Mostara?";
  4. give the start of the answer and let the learner finish it: "Ja sam iz …".
  The tutor never says a sentence word for word more than once, never says the same text twice in one reply,
  and writes no parentheses. The gentle correction of rule 3 stays. The tutor's name and gender in the prompt
  do not change here; they are left to issue #84's follow-up, so the examples name no one.
- **Hints.** `build_system_prompt(level, scenario=None, hints=False)`. With `hints` true at A1 or A2, the
  prompt allows at most one short English hint per reply, in the marked form `[[en: …]]` at the end of the
  reply, only after a signal of not understanding or a request in English, and tells the tutor that the hint is
  shown on screen and never spoken. Without `hints`, or at B1 and B2, the prompt has no hint rule. The voice
  stays Bosnian either way: V09 strips every marked hint before TTS, and V10 sends it to the app.

`voice-agent/repair_check.py` is the eval the issue asks for. It plays a scripted A1 exchange against a chat
model and checks each tutor reply. The script: the tutor asks "Kako se zoveš?", the learner answers
"Ne razumijem." twice, then "Try that in English.", each a signal of not understanding, and then
"Ja se zovem Ana.", which is not one. The repeat the issue complains about is a reply that, after a signal,
asks a question of the tutor's previous reply again without first modelling an answer, offering a choice or
rephrasing; the check catches it as a reply that contains a sentence, or the end of one, equal to a question of
the previous reply, and has no other new sentence. It is keyless in the tests (a fake model); the owner's run
against Groq with a key is a post-merge check (OD7), recorded on the issue.

## Tests

`voice-agent/tests/test_repair_ladder.py` (unittest, standard library only, no key, no network), in V02's test
folder. `test_prompts.py` (V02) is not changed.

- **Ladder.** `REPAIR_LADDER_EXAMPLES` is the tuple of the four examples above, in order. For each of A1, A2, B1
  and B2 (with and without a scenario), the prompt contains each of `REPAIR_LADDER_EXAMPLES` in that order, the
  list of signals ("ne razumijem", "molim", "sporije", English), and the rules against a word-for-word repeat,
  the same text twice in a reply, and parentheses; it no longer contains "uspori i ponovi".
- **Hints.** With `hints=True`, the A1 and A2 prompts contain `[[en:` and the words that limit it to one hint
  after a signal; with `hints=False` (the default) no prompt contains `[[en:`, and the B1 and B2 prompts contain
  none even with `hints=True`. The Bosnian-only phrases V02-AC-1 checks are in every prompt.
- **Re-asked question.** `repair_check.check_reply(previous, reply, signal, hints)` returns a list of problems.
  Sentences are split at `.`, `!` and `?` and compared without case, punctuation or extra spaces, after the
  reply's marked hints are taken out; a question is a sentence that ends with `?`. With `signal` true:
  - after "Dobro. Kako se zoveš?", the reply "Žao mi je, ponavljam: Kako se zoveš?" is a problem (a sentence
    whose end is the previous question, and no other new sentence), and so are "Kako se zoveš?" and
    "Dobro. Kako se zoveš?";
  - "Ja sam iz Sarajeva. A ti? Kako se zoveš?" (a new sentence that models an answer), "Jesi li Ana ili
    Maja?" (a choice) and "Tvoje ime? Kako se ti zoveš?" (a rephrasing) are not;
  - with `signal` false, re-asking the previous question is not a problem.
- **Duplicates and parentheses.** A reply with one sentence twice is a problem, and so is a reply with a
  parenthesis, whatever `signal` is.
- **Hint rules.** With `hints` false, any `[[en:` in a reply is a problem. With `hints` true, a `[[en:` in a
  reply to a turn that is not a signal is a problem, and so is a reply with more than one `[[en:`; one hint after
  a signal is not.
- **Script.** `run_check(complete, level, runs, hints=False)` plays the script through a `complete(messages) ->
  str` callable, checks each reply with the previous tutor reply and whether the learner's turn was a signal, and
  returns every exchange with its problems. A fake that answers each "Ne razumijem." with "Žao mi je, ponavljam:
  Kako se zoveš? (Kako se zoveš?)" gets two problems for each of those replies (the re-asked question and the
  parenthesis); a fake that climbs the ladder gets none; a second "Ne razumijem." answered with the first reply
  again is a problem; with `hints=True`, a fake that adds a `[[en: …]]` to its reply to "Ja se zovem Ana." gets a
  problem for it.
- **Command.** `main([...])` with `GROQ_API_KEY` unset exits non-zero and its error names `GROQ_API_KEY`,
  without a network call; importing `repair_check` with no env var set works (principle 5); with a fake
  `complete`, `main` exits 0 when no exchange has a problem and 1 when one has, and prints every exchange.

Today `REPAIR_LADDER_EXAMPLES`, the `hints` argument and `repair_check.py` do not exist, and the prompt says
"uspori i ponovi".

## Changes

- `voice-agent/prompts.py` (V02): exports `REPAIR_LADDER_EXAMPLES`; rule 1 keeps "isključivo na bosanskom" and
  "nikad ne prelaziš na engleski" and replaces its "simplify, slow down and repeat" sentence with the ladder, its
  signals, its examples taken from `REPAIR_LADDER_EXAMPLES`, and the rules against repeating; the A1 guidance's
  "ponovi ključne riječi" points to the ladder; `build_system_prompt` gets `hints: bool = False` and appends the
  hint rule only with `hints` at A1 or A2. The tutor's name and the prompt's gendered forms are not changed. The
  module docstring says the wording is unreviewed, as today.
- `voice-agent/repair_check.py`: new, standard library only (Groq's OpenAI-compatible chat completions over
  `urllib.request`), importable with no env var set: `check_reply`, `run_check` and `main`.
  `python repair_check.py [--level A1] [--runs 5] [--model M] [--hints]`: the model is `--model`, else
  `GROQ_LLM_MODEL`, else V03's default; a missing `GROQ_API_KEY` exits 2 naming it (principle 7); it prints each
  exchange and its problems and exits 1 if any exchange has one.
- `voice-agent/README.md` (V01) is not changed; the script's docstring says how to run it.
- `voice-agent/tests/test_repair_ladder.py`: new, the cases above.

## Gate

- **V08-AC-1** — At every level, with or without a scenario, the prompt gives the four-step repair ladder in order (model answer, simpler rephrasing, closed choice, sentence start), with the examples `prompts.py` exports as `REPAIR_LADDER_EXAMPLES` and the signals that start it, and no longer tells the tutor to repeat. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the ladder cases).
- **V08-AC-2** — At every level, the prompt forbids saying a sentence word for word more than once, saying the same text twice in one reply, and parentheses. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the ladder cases).
- **V08-AC-3** — The prompt keeps the Bosnian-only rule, and V02's prompt tests pass unchanged. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder tests.test_prompts)` (the hints cases' Bosnian-only check and V02's file), and the reviewer reads the diff of `voice-agent/tests/test_prompts.py`, which is empty.
- **V08-AC-4** — With `hints=True` at A1 or A2, the prompt allows at most one marked `[[en: …]]` hint per reply, only after a signal of not understanding or a request in English, and says it is shown and not spoken; without `hints`, or at B1 or B2, no prompt mentions `[[en:`. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the hints cases).
- **V08-AC-5** — `repair_check.py` flags a reply that, after a signal, contains a question of the previous reply (or a sentence ending in it) and no other new sentence, including "Žao mi je, ponavljam: Kako se zoveš?" after "Dobro. Kako se zoveš?"; flags a reply with a sentence twice or a parenthesis; flags a `[[en:` with hints off, a `[[en:` after a turn that is not a signal, and more than one `[[en:` in a reply; passes replies that model an answer, offer a choice or rephrase; imports with no env var set; and exits non-zero naming `GROQ_API_KEY` when it is unset. *Verify:* `(cd voice-agent && python3 -m unittest tests.test_repair_ladder)` (the re-asked question, duplicates and parentheses, hint rules, script and command cases).

## Risks

- The tests check the prompt's words and the check's logic, not how a model behaves with the prompt. The
  issue's acceptance "at A1, ne razumijem never gets back the same sentence" is shown by the owner's run of
  `python repair_check.py --level A1` with a Groq key after merge (OD7), recorded on the issue; a model that
  still repeats is a prompt change in a later node, not a red gate.
- The check is the simple version: a reply that puts a new filler sentence before the same question ("Žao mi je.
  Kako se zoveš?") is not flagged. The owner reads the printed exchanges of the post-merge run as well.
- `repair_check.py` uses V03's default model when `GROQ_LLM_MODEL` is unset; issue #77 reports that default
  (`llama-3.3-70b-versatile`) is no longer served, so until #77 is built the check needs `--model` or the env var.
- Silence after a question is a signal in the issue, but the model sees no turn for silence: the agent sends the
  LLM nothing until the learner speaks. It is out of scope here; issue #89 is its follow-up.
- The Bosnian wording and the examples are unreviewed (principle 3), like the rest of the prompt.
- The prompt still calls the tutor Ljiljan, in masculine forms, while the app says Ljilja; issue #84's
  follow-up decides the name and voice.
