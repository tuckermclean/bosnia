"""Per-call session options and the hint message (V10).

Reads the learner's hints setting from the session metadata and builds the
messages the agent publishes on `HINT_TOPIC`, one per English hint of a tutor
reply. Standard library only, apart from `speech_text`; importable with no
environment variable and without the livekit package.
"""

from __future__ import annotations

import json
from typing import Any

import speech_text

HINT_TOPIC = "lk.tutor.hint"


def read_hints(meta: Any, level: Any) -> bool:
    """Whether hints are on: the metadata's boolean `hints`, else on at A1 only."""
    if isinstance(meta, dict):
        value = meta.get("hints")
        if isinstance(value, bool):
            return value
    return isinstance(level, str) and level.strip().upper() == "A1"


def hint_message(text: str, reply: str) -> bytes:
    """One hint message: UTF-8 JSON with the hint text and the spoken reply."""
    return json.dumps(
        {"type": "hint", "text": text, "reply": reply}, ensure_ascii=False
    ).encode("utf-8")


def hint_messages(text: str) -> list[bytes]:
    """The hint messages for one reply's text, in order; none without a hint."""
    cleaned = speech_text.clean_reply(text)
    return [hint_message(hint, cleaned.speech) for hint in cleaned.hints]
