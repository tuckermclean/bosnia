"""The tutor's silence nudge (V13): after a tutor question the learner leaves
unanswered, the tutor takes the next step of the repair ladder by itself.

Standard library only: no LiveKit and no environment variable is touched at
import time. `agent.py` feeds a `SilenceWatch` from the session's events and
hands it `asyncio`'s `call_later`.
"""

from __future__ import annotations

import logging
import math
import re
from collections.abc import Callable
from typing import Any

logger = logging.getLogger("voice-agent")

DEFAULT_SILENCE_SECONDS = 8.0

# An English hint `[[en: ...]]`; one still open at the end counts as hint text.
_HINT_RE = re.compile(r"\[\[\s*en\s*:.*?(?:\]\]|\Z)", re.IGNORECASE | re.DOTALL)


def read_silence_seconds(raw: str | None) -> float | None:
    """The pause from `TUTOR_SILENCE_SECONDS`; None turns the nudge off."""
    if raw is None or not raw.strip():
        return DEFAULT_SILENCE_SECONDS
    text = raw.strip()
    if text.lower() == "off":
        return None
    try:
        value = float(text)
    except ValueError:
        value = math.nan
    if not math.isfinite(value) or value < 0:
        logger.warning(
            "ignoring TUTOR_SILENCE_SECONDS=%r; using %s seconds",
            raw,
            DEFAULT_SILENCE_SECONDS,
        )
        return DEFAULT_SILENCE_SECONDS
    if value == 0:
        return None
    return value


def asks_question(text: str) -> bool:
    """True when the reply, outside its English hints, holds a `?`."""
    return "?" in _HINT_RE.sub("", text)


def _number(seconds: float) -> str:
    return f"{seconds:g}"


def nudge_instructions(seconds: float) -> str:
    return (
        f"Učenik već {_number(seconds)} sekundi nije ništa rekao nakon tvog pitanja. "
        "Ta šutnja je znak da učenik ne razumije. Nemoj čekati dalje: popni se "
        "na sljedeći korak ljestvice popravka, samo na bosanskom jeziku "
        "(primjer odgovora, jednostavnije pitanje, izbor između dvije mogućnosti "
        "ili početak rečenice). Ne ponavljaj prethodno pitanje od riječi do riječi."
    )


def nudge_callback(
    generate_reply: Callable[..., Any], seconds: float
) -> Callable[[], None]:
    """The `on_silence` callback: one `generate_reply(instructions=...)`."""

    def nudge() -> None:
        try:
            generate_reply(instructions=nudge_instructions(seconds))
        except RuntimeError as exc:  # e.g. the session is closing
            logger.error("could not nudge the learner: %s", exc)

    return nudge


class SilenceWatch:
    """Schedules one wait after a played tutor question, cancels it when
    anyone speaks, and calls `on_silence` when it ends."""

    def __init__(
        self,
        delay: float | None,
        on_silence: Callable[[], None],
        call_later: Callable[..., Any],
    ) -> None:
        self._delay = delay
        self._on_silence = on_silence
        self._call_later = call_later
        self._agent = "initializing"
        self._user = "listening"
        self._question = False
        self._nudged = False
        self._handle: Any = None

    def _cancel(self) -> None:
        if self._handle is not None:
            self._handle.cancel()
            self._handle = None

    def _maybe_wait(self) -> None:
        if (
            self._delay is None
            or self._handle is not None
            or not self._question
            or self._agent != "listening"
            or self._user not in ("listening", "away")
        ):
            return
        self._handle = self._call_later(self._delay, self._fire)

    def _fire(self) -> None:
        self._handle = None
        self._question = False
        self._nudged = True
        self._on_silence()

    def reply(self, text: str) -> None:
        self._question = (
            self._delay is not None and not self._nudged and asks_question(text)
        )
        if not self._question:
            self._cancel()
        self._maybe_wait()

    def learner_turn(self) -> None:
        self._nudged = False
        self._question = False
        self._cancel()

    def agent_state(self, state: str) -> None:
        self._agent = state
        if state != "listening":
            self._cancel()
        else:
            self._maybe_wait()

    def user_state(self, state: str) -> None:
        self._user = state
        if state == "speaking":
            self._cancel()
        else:
            self._maybe_wait()
