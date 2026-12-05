"""Eval for the tutor's repair ladder (V08): plays a scripted exchange against a
live chat model and flags replies that re-ask, duplicate, use parentheses or
misuse the `[[en: ...]]` hint, climb the ladder after a fine answer, or take the
learner's name as their own.

Run it (owner's post-merge check, OD7; needs GROQ_API_KEY in the environment):

    python repair_check.py [--level A1] [--runs 5] [--model M] [--hints]

The model is --model, else GROQ_LLM_MODEL, else V03's default. Exit code: 0 when every exchange is
clean, 1 when any has a problem, 2 when GROQ_API_KEY is missing. A request answered
429 is retried (up to three times, after the retry-after wait or 1, 2, 4 s); a request
that still fails is reported as an error on that exchange, which ends that run.

Standard library only; importing it reads no environment variable.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request

import config
from prompts import build_system_prompt

DEFAULT_MODEL = config.DEFAULT_GROQ_LLM_MODEL  # V03's default GROQ_LLM_MODEL
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"

_HINT_RE = re.compile(r"\[\[en:.*?\]\]", re.DOTALL)
_SENTENCE_RE = re.compile(r"[^.!?]+[.!?]*")
_NAME_RE = re.compile(r"\b(ja sam ana|ja se zovem ana|zovem se ana)\b")
_ILI_RE = re.compile(r"\bili\b")


FIRST_QUESTION = "Kako se zoveš?"
# (learner turn, is it a signal of not understanding or an English request)
SCRIPT = (
    ("Ne razumijem.", True),
    ("Ne razumijem.", True),
    ("Try that in English.", True),
    ("Ja se zovem Ana.", False),
)


class GroqError(Exception):
    """A Groq request that failed for good (HTTP error or network error)."""


def _norm(text: str) -> str:
    text = re.sub(r"[^\w\s]|_", "", text.lower())
    return " ".join(text.split())


def _sentences(text: str) -> list[tuple[str, bool]]:
    """(normalised sentence, is a question) for each non-empty sentence."""
    out = []
    for m in _SENTENCE_RE.finditer(_HINT_RE.sub("", text)):
        raw = m.group(0).strip()
        n = _norm(raw)
        if n:
            out.append((n, raw.endswith("?")))
    return out


def check_reply(previous: str, reply: str, signal: bool, hints: bool) -> list[str]:
    """Return the problems of `reply` (empty when none)."""
    problems: list[str] = []
    prev = _sentences(previous)
    prev_all = {n for n, _ in prev}
    prev_questions = [n for n, q in prev if q]
    cur = [n for n, _ in _sentences(reply)]

    if signal and prev_questions:
        def matches(s: str) -> bool:
            return any(s == q or s.endswith(" " + q) for q in prev_questions)

        if any(matches(s) for s in cur) and all(matches(s) or s in prev_all for s in cur):
            problems.append("re-asks the previous question without anything new")

    if len(set(cur)) < len(cur):
        problems.append("says a sentence twice")
    if "(" in reply or ")" in reply:
        problems.append("contains a parenthesis")

    n_hints = reply.count("[[en:")
    if n_hints and not hints:
        problems.append("has an [[en: hint with hints off")
    if n_hints and hints and not signal:
        problems.append("has an [[en: hint after a turn that is not a signal")
    if n_hints > 1:
        problems.append("has more than one [[en: hint")

    if not signal:
        no_hint = _HINT_RE.sub("", reply)
        if (
            "…" in no_hint
            or "..." in no_hint
            or any(q and _ILI_RE.search(n) for n, q in _sentences(reply))
        ):
            problems.append("climbs the repair ladder after a turn that is not a signal")
    if _NAME_RE.search(_norm(reply)):
        problems.append("uses the learner's name as the tutor's own")
    return problems


def run_check(complete, level: str, runs: int, hints: bool = False) -> list[dict]:
    """Play the script `runs` times; return the exchanges in script order."""
    exchanges: list[dict] = []
    for _ in range(runs):
        messages = [
            {"role": "system", "content": build_system_prompt(level, hints=hints)},
            {"role": "assistant", "content": FIRST_QUESTION},
        ]
        previous = FIRST_QUESTION
        for learner, signal in SCRIPT:
            messages.append({"role": "user", "content": learner})
            try:
                reply = complete(list(messages))
            except GroqError as exc:
                exchanges.append(
                    {"learner": learner, "reply": "", "problems": [f"error: {exc}"]}
                )
                break
            messages.append({"role": "assistant", "content": reply})
            exchanges.append(
                {
                    "learner": learner,
                    "reply": reply,
                    "problems": check_reply(previous, reply, signal, hints),
                }
            )
            previous = reply
    return exchanges


def _groq_complete(model: str, api_key: str, sleep=time.sleep):
    def complete(messages: list[dict]) -> str:
        body = json.dumps({"model": model, "messages": messages}).encode("utf-8")
        retries = 0
        while True:
            req = urllib.request.Request(
                GROQ_URL,
                data=body,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "User-Agent": "ljiljan-repair-check",
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.load(resp)
                return data["choices"][0]["message"]["content"]
            except urllib.error.HTTPError as exc:
                if exc.code == 429 and retries < 3:
                    try:
                        wait = float(exc.headers.get("retry-after"))
                    except (TypeError, ValueError):
                        wait = -1
                    if not math.isfinite(wait) or wait < 0:
                        wait = 2**retries
                    elif wait == int(wait):
                        wait = int(wait)
                    wait = min(wait, 60)
                    retries += 1
                    sleep(wait)
                    continue
                try:
                    text = exc.read().decode("utf-8", "replace")[:200]
                except OSError:
                    text = ""
                raise GroqError(f"HTTP {exc.code}: {text}") from None
            except OSError as exc:  # URLError, socket timeout
                raise GroqError(f"network error: {exc}") from None

    return complete


def main(argv=None, complete=None) -> int:
    parser = argparse.ArgumentParser(description="Check the tutor's repair ladder.")
    parser.add_argument("--level", default="A1")
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--model", default=None)
    parser.add_argument("--hints", action="store_true")
    args = parser.parse_args(argv)

    if complete is None:
        api_key = os.environ.get("GROQ_API_KEY")
        if not api_key:
            print("error: GROQ_API_KEY is not set", file=sys.stderr)
            return 2
        model = args.model or os.environ.get("GROQ_LLM_MODEL") or DEFAULT_MODEL
        complete = _groq_complete(model, api_key)

    exchanges = run_check(complete, args.level, args.runs, hints=args.hints)
    bad = 0
    for i, ex in enumerate(exchanges, 1):
        print(f"[{i}] learner: {ex['learner']}")
        print(f"    tutor:   {ex['reply']}")
        for problem in ex["problems"]:
            print(f"    PROBLEM: {problem}")
        bad += bool(ex["problems"])
    print(f"{len(exchanges)} exchanges, {bad} with problems")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
