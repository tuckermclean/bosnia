"""Start-up check (V11): are the configured models served to the configured keys?

Standard library only; importing it reads no environment variable and imports
nothing from livekit. `agent.py` runs `run_startup_check` before `cli.run_app`
for the subcommands that run the worker.
"""

from __future__ import annotations

import http.client
import json
import logging
import sys
import urllib.error
import urllib.request
from collections.abc import Callable

import config

logger = logging.getLogger("model_check")

WORKER_SUBCOMMANDS = ("start", "dev", "console", "connect")
_URLS = {
    "groq": "https://api.groq.com/openai/v1/models",
    "openai": "https://api.openai.com/v1/models",
}
_KEY_SETTING = {"groq": "GROQ_API_KEY", "openai": "OPENAI_API_KEY"}


class ModelListRejected(Exception):
    """The provider rejected the API key."""


class ModelListUnavailable(Exception):
    """The model list could not be fetched (network, rate limit, 5xx, ...)."""


def fetch_model_ids(provider: str, api_key: str, timeout: float = 10.0) -> list[str]:
    try:
        req = urllib.request.Request(
            _URLS[provider],
            headers={"Authorization": f"Bearer {api_key}", "User-Agent": "ljiljan-voice-agent"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise ModelListRejected(f"{provider} rejected the API key (HTTP 401)") from None
        if e.code == 403:
            try:
                body = e.read(200).decode("utf-8", "replace")
            except Exception:
                body = ""
            if not body.startswith("error code:"):
                raise ModelListRejected(f"{provider} rejected the API key (HTTP 403)") from None
        raise ModelListUnavailable(f"{provider} model list unavailable (HTTP {e.code})") from None
    except ValueError:
        # http.client refuses a header value with a newline; its message holds the key.
        raise ModelListRejected(f"{provider} API key is not a valid header value") from None
    except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as e:
        raise ModelListUnavailable(f"{provider} model list unavailable ({type(e).__name__})") from None
    try:
        data = json.loads(raw)
        return [str(item["id"]) for item in data["data"]]
    except (ValueError, KeyError, TypeError):
        raise ModelListUnavailable(f"{provider} model list is not the expected JSON") from None


def check_models(cfg: config.VoiceAgentConfig, list_models: Callable[[str, str], list[str]]) -> list[str]:
    """Return warnings, or raise config.ConfigError for a rejected key or unlisted model."""
    wanted: dict[str, list[tuple[str, str]]] = {}
    keys: dict[str, str] = {}
    if cfg.llm_provider == "groq":
        wanted.setdefault("groq", []).append(("GROQ_LLM_MODEL", cfg.groq_llm_model))
    if cfg.stt_provider == "groq":
        wanted.setdefault("groq", []).append(("GROQ_STT_MODEL", cfg.groq_stt_model))
    if cfg.llm_provider == "openai":
        wanted.setdefault("openai", []).append(("OPENAI_LLM_MODEL", cfg.openai_llm_model))
    keys["groq"] = cfg.groq_api_key or ""
    keys["openai"] = cfg.openai_api_key or ""

    warnings: list[str] = []
    for provider, models in wanted.items():
        try:
            ids = list_models(provider, keys[provider])
        except ModelListRejected:
            raise config.ConfigError(
                f"{_KEY_SETTING[provider]} was rejected by {provider}; check the key."
            ) from None
        except ModelListUnavailable as e:
            warnings.append(f"could not fetch the {provider} model list ({e}); starting without the model check")
            continue
        for setting, model in models:
            if model not in ids:
                raise config.ConfigError(
                    f"{setting}={model!r} is not served by {provider}; "
                    f"listed models include: {', '.join(ids[:20])}"
                )
    return warnings


def runs_worker(argv: list[str]) -> bool:
    return len(argv) > 1 and argv[1] in WORKER_SUBCOMMANDS


def run_startup_check(argv, list_models, err=None) -> int:
    if err is None:
        err = sys.stderr
    if not runs_worker(argv):
        return 0
    try:
        cfg = config.load_config()
        for w in check_models(cfg, list_models):
            logger.warning(w)
    except config.ConfigError as e:
        print(str(e), file=err)
        return 1
    return 0
