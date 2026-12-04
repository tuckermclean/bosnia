"""Tests for node V11: served LLM model default and the start-up model check.

V11-AC-1 (defaults), AC-3 (check_models), AC-4 (subcommands, start-up, purity),
AC-6 (fetch_model_ids). Standard library only; no key, no network.

`model_check` is imported lazily so that, before it exists, each case fails on
its own instead of the whole module failing to load.
"""

from __future__ import annotations

import http.client
import io
import json
import logging
import os
import subprocess
import sys
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

VOICE = Path(__file__).resolve().parent.parent

REQUIRED = {
    "LIVEKIT_URL": "wss://placeholder.invalid",
    "LIVEKIT_API_KEY": "placeholder-lk-key",
    "LIVEKIT_API_SECRET": "placeholder-lk-secret",
    "AZURE_SPEECH_KEY": "placeholder-az",
    "AZURE_SPEECH_REGION": "placeholder-region",
    "GROQ_API_KEY": "placeholder-groq-key",
}
KEY = "placeholder-secret-key-8f3a1c"
NEW_DEFAULT = "openai/gpt-oss-120b"
STT = "whisper-large-v3-turbo"


def _mc():
    import model_check

    return model_check


def _cfg(**env):
    import config

    with patch.dict(os.environ, {**REQUIRED, **env}, clear=True):
        return config.load_config()


class FakeList:
    """list_models(provider, api_key) fake: records calls, returns or raises."""

    def __init__(self, ids=None, exc=None):
        self.ids = ids if ids is not None else {}
        self.exc = exc
        self.calls = []

    def __call__(self, provider, api_key):
        self.calls.append((provider, api_key))
        if self.exc is not None:
            raise self.exc
        return list(self.ids.get(provider, [])) if isinstance(self.ids, dict) else list(self.ids)


class Defaults(unittest.TestCase):
    def test_v11_ac_1_defaults_with_required_settings_only(self):
        cfg = _cfg()
        self.assertEqual(cfg.groq_llm_model, NEW_DEFAULT)
        self.assertEqual(cfg.groq_stt_model, STT)

    def test_v11_ac_1_default_constant(self):
        import config

        self.assertEqual(config.DEFAULT_GROQ_LLM_MODEL, NEW_DEFAULT)

    def test_v11_ac_1_env_var_still_wins(self):
        self.assertEqual(_cfg().groq_llm_model, NEW_DEFAULT)
        self.assertEqual(_cfg(GROQ_LLM_MODEL="some/other-model").groq_llm_model, "some/other-model")

    def test_v11_ac_1_repair_check_default_is_the_constant(self):
        import config
        import repair_check

        self.assertEqual(repair_check.DEFAULT_MODEL, config.DEFAULT_GROQ_LLM_MODEL)


class Check(unittest.TestCase):
    def test_v11_ac_3_both_groq_models_listed_no_error_no_warning_one_call(self):
        mc = _mc()
        fake = FakeList([NEW_DEFAULT, STT, "other"])
        warnings = mc.check_models(_cfg(), fake)
        self.assertEqual(warnings, [])
        self.assertEqual([c[0] for c in fake.calls], ["groq"])

    def test_v11_ac_3_groq_llm_model_not_listed_names_setting(self):
        import config

        mc = _mc()
        fake = FakeList(["listed-model-a", STT])
        with self.assertRaises(config.ConfigError) as cm:
            mc.check_models(_cfg(GROQ_LLM_MODEL="missing/model-x"), fake)
        msg = str(cm.exception)
        self.assertIn("GROQ_LLM_MODEL", msg)
        self.assertIn("missing/model-x", msg)
        self.assertIn("listed-model-a", msg)

    def test_v11_ac_3_groq_stt_model_not_listed_names_setting(self):
        import config

        mc = _mc()
        fake = FakeList([NEW_DEFAULT, "listed-model-b"])
        with self.assertRaises(config.ConfigError) as cm:
            mc.check_models(_cfg(GROQ_STT_MODEL="missing-stt"), fake)
        self.assertIn("GROQ_STT_MODEL", str(cm.exception))

    def test_v11_ac_3_openai_model_not_listed_names_setting(self):
        import config

        mc = _mc()
        fake = FakeList({"groq": [NEW_DEFAULT, STT], "openai": ["gpt-other"]})
        env = {"LLM_PROVIDER": "openai", "OPENAI_API_KEY": "placeholder-openai-key",
               "OPENAI_LLM_MODEL": "gpt-missing"}
        with self.assertRaises(config.ConfigError) as cm:
            mc.check_models(_cfg(**env), fake)
        self.assertIn("OPENAI_LLM_MODEL", str(cm.exception))
        self.assertIn("openai", [c[0] for c in fake.calls])

    def test_v11_ac_3_each_selected_provider_asked_once(self):
        mc = _mc()
        fake = FakeList({"groq": [STT], "openai": ["gpt-4.1-mini"]})
        env = {"LLM_PROVIDER": "openai", "OPENAI_API_KEY": "placeholder-openai-key"}
        mc.check_models(_cfg(**env), fake)
        self.assertEqual(sorted(c[0] for c in fake.calls), ["groq", "openai"])

    def test_v11_ac_3_unselected_stt_provider_not_checked(self):
        mc = _mc()
        fake = FakeList([NEW_DEFAULT])  # no whisper listed: must not matter
        env = {"STT_PROVIDER": "deepgram", "DEEPGRAM_API_KEY": "placeholder-dg"}
        self.assertEqual(mc.check_models(_cfg(**env), fake), [])
        self.assertEqual([c[0] for c in fake.calls], ["groq"])

    def test_v11_ac_3_rejected_names_api_key_setting_not_value(self):
        import config

        mc = _mc()
        fake = FakeList(exc=mc.ModelListRejected("rejected"))
        with self.assertRaises(config.ConfigError) as cm:
            mc.check_models(_cfg(GROQ_API_KEY=KEY), fake)
        self.assertIn("GROQ_API_KEY", str(cm.exception))
        self.assertNotIn(KEY, str(cm.exception))

    def test_v11_ac_3_unavailable_warns_naming_provider(self):
        mc = _mc()
        fake = FakeList(exc=mc.ModelListUnavailable("down"))
        warnings = mc.check_models(_cfg(), fake)
        self.assertTrue(warnings)
        self.assertTrue(any("groq" in w.lower() for w in warnings))


class FakeResponse:
    def __init__(self, body):
        self.body = body if isinstance(body, bytes) else body.encode()

    def read(self, *a):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeUrlopen:
    def __init__(self, body=None, exc=None):
        self.body = body
        self.exc = exc
        self.requests = []

    def __call__(self, req, *a, **kw):
        self.requests.append(req)
        if self.exc is not None:
            raise self.exc
        return FakeResponse(self.body)


def _http_error(code, body):
    return urllib.error.HTTPError(
        "https://example.invalid/models", code, "err", {}, io.BytesIO(body.encode())
    )


class _Capture(logging.Handler):
    def __init__(self):
        super().__init__(logging.DEBUG)
        self.records = []

    def emit(self, record):
        self.records.append(record)


class Fetch(unittest.TestCase):
    def _fetch(self, provider, fake):
        mc = _mc()
        with patch("urllib.request.urlopen", fake):
            return mc.fetch_model_ids(provider, KEY)

    def _headers(self, req):
        return {k.lower(): v for k, v in req.header_items()}

    def _check_request(self, provider, url):
        body = json.dumps({"data": [{"id": "m1"}, {"id": "m2"}, {"id": "m3"}]})
        fake = FakeUrlopen(body=body)
        ids = self._fetch(provider, fake)
        self.assertEqual(ids, ["m1", "m2", "m3"])
        self.assertEqual(len(fake.requests), 1)
        req = fake.requests[0]
        self.assertEqual(req.full_url, url)
        h = self._headers(req)
        self.assertEqual(h.get("authorization"), f"Bearer {KEY}")
        self.assertEqual(h.get("user-agent"), "ljiljan-voice-agent")

    def test_v11_ac_6_groq_request_and_ids(self):
        self._check_request("groq", "https://api.groq.com/openai/v1/models")

    def test_v11_ac_6_openai_request_and_ids(self):
        self._check_request("openai", "https://api.openai.com/v1/models")

    def _expect(self, exc_name, error, code_label):
        mc = _mc()
        handler = _Capture()
        root = logging.getLogger()
        old_level = root.level
        root.addHandler(handler)
        root.setLevel(logging.DEBUG)
        try:
            with self.assertRaises(getattr(mc, exc_name), msg=code_label) as cm:
                self._fetch("groq", FakeUrlopen(exc=error))
        finally:
            root.removeHandler(handler)
            root.setLevel(old_level)
        self.assertNotIn(KEY, str(cm.exception))
        for rec in handler.records:
            self.assertNotIn(KEY, rec.getMessage())

    def test_v11_ac_6_401_rejected(self):
        self._expect("ModelListRejected", _http_error(401, '{"error":{"message":"Invalid API Key"}}'), "401")

    def test_v11_ac_6_403_json_error_rejected(self):
        self._expect("ModelListRejected", _http_error(403, '{"error":{"message":"forbidden"}}'), "403 json")

    def test_v11_ac_6_403_cloudflare_unavailable(self):
        self._expect("ModelListUnavailable", _http_error(403, "error code: 1010"), "403 cf")

    def test_v11_ac_6_429_unavailable(self):
        self._expect("ModelListUnavailable", _http_error(429, '{"error":"rate"}'), "429")

    def test_v11_ac_6_500_unavailable(self):
        self._expect("ModelListUnavailable", _http_error(500, "boom"), "500")

    def test_v11_ac_6_urlerror_unavailable(self):
        self._expect("ModelListUnavailable", urllib.error.URLError("no route"), "urlerror")

    def test_v11_ac_6_timeout_unavailable(self):
        self._expect("ModelListUnavailable", TimeoutError("timed out"), "timeout")

    def test_v11_ac_6_success_logs_no_key(self):
        mc = _mc()
        handler = _Capture()
        root = logging.getLogger()
        old_level = root.level
        root.addHandler(handler)
        root.setLevel(logging.DEBUG)
        try:
            with patch("urllib.request.urlopen", FakeUrlopen(body='{"data":[{"id":"m1"}]}')):
                mc.fetch_model_ids("groq", KEY)
        finally:
            root.removeHandler(handler)
            root.setLevel(old_level)
        for rec in handler.records:
            self.assertNotIn(KEY, rec.getMessage())


class _ReadRaises(FakeResponse):
    def __init__(self, exc):
        super().__init__(b"")
        self.exc = exc

    def read(self, *a):
        raise self.exc


class _UrlopenReadRaises:
    def __init__(self, exc):
        self.exc = exc

    def __call__(self, req, *a, **kw):
        return _ReadRaises(self.exc)


class FetchSurvives(unittest.TestCase):
    """V11-AC-6: no error from the fetch may escape as anything but ModelList*."""

    def _logged(self, call, accepted):
        mc = _mc()
        handler = _Capture()
        root = logging.getLogger()
        old_level = root.level
        root.addHandler(handler)
        root.setLevel(logging.DEBUG)
        try:
            with self.assertRaises(tuple(getattr(mc, n) for n in accepted)) as cm:
                call(mc)
        finally:
            root.removeHandler(handler)
            root.setLevel(old_level)
        self.assertNotIn(KEY, str(cm.exception))
        for rec in handler.records:
            self.assertNotIn(KEY, rec.getMessage())

    def _urlopen_raises(self, exc, accepted=("ModelListUnavailable",)):
        def call(mc):
            with patch("urllib.request.urlopen", FakeUrlopen(exc=exc)):
                mc.fetch_model_ids("groq", KEY)

        self._logged(call, accepted)

    def test_v11_ac_6_incomplete_read_from_urlopen_unavailable(self):
        self._urlopen_raises(http.client.IncompleteRead(b""))

    def test_v11_ac_6_bad_status_line_unavailable(self):
        self._urlopen_raises(http.client.BadStatusLine("garbage"))

    def test_v11_ac_6_incomplete_read_from_body_unavailable(self):
        def call(mc):
            fake = _UrlopenReadRaises(http.client.IncompleteRead(b'{"data":'))
            with patch("urllib.request.urlopen", fake):
                mc.fetch_model_ids("groq", KEY)

        self._logged(call, ("ModelListUnavailable",))

    def test_v11_ac_6_invalid_header_value_error_no_key_leak(self):
        self._urlopen_raises(
            ValueError(f"Invalid header value b'Bearer {KEY}\\n'"),
            ("ModelListRejected", "ModelListUnavailable"),
        )

    def test_v11_ac_6_key_with_newline_real_urlopen_no_connection(self):
        def boom(*a, **kw):
            raise AssertionError("a connection was attempted")

        def call(mc):
            with patch("http.client.HTTPConnection.connect", boom), patch(
                "http.client.HTTPSConnection.connect", boom
            ), patch("socket.create_connection", boom):
                mc.fetch_model_ids("groq", KEY + "\n")

        self._logged(call, ("ModelListRejected", "ModelListUnavailable"))


class Subcommands(unittest.TestCase):
    def test_v11_ac_4_worker_subcommands_run_worker(self):
        mc = _mc()
        for sub in ("start", "dev", "console", "connect"):
            with self.subTest(sub=sub):
                self.assertTrue(mc.runs_worker(["agent.py", sub]))

    def test_v11_ac_4_other_argv_do_not_run_worker(self):
        mc = _mc()
        for argv in (
            ["agent.py", "download-files"],
            ["agent.py", "--help"],
            ["agent.py"],
            ["agent.py", "download-files", "start"],
        ):
            with self.subTest(argv=argv):
                self.assertFalse(mc.runs_worker(argv))


class Startup(unittest.TestCase):
    def _run(self, argv, fake, env):
        mc = _mc()
        err = io.StringIO()
        with patch.dict(os.environ, env, clear=True):
            code = mc.run_startup_check(argv, fake, err)
        return code, err.getvalue()

    def test_v11_ac_4_all_listed_returns_0(self):
        fake = FakeList([NEW_DEFAULT, STT])
        code, _ = self._run(["agent.py", "start"], fake, REQUIRED)
        self.assertEqual(code, 0)

    def test_v11_ac_4_model_not_listed_returns_1_naming_setting(self):
        fake = FakeList(["listed-model-a", STT])
        code, out = self._run(["agent.py", "start"], fake, REQUIRED)
        self.assertEqual(code, 1)
        self.assertIn("GROQ_LLM_MODEL", out)

    def test_v11_ac_4_rejected_returns_1_naming_api_key(self):
        mc = _mc()
        fake = FakeList(exc=mc.ModelListRejected("rejected"))
        code, out = self._run(["agent.py", "start"], fake, {**REQUIRED, "GROQ_API_KEY": KEY})
        self.assertEqual(code, 1)
        self.assertIn("GROQ_API_KEY", out)
        self.assertNotIn(KEY, out)

    def test_v11_ac_4_missing_key_returns_1_and_asks_nobody(self):
        env = {k: v for k, v in REQUIRED.items() if k != "GROQ_API_KEY"}
        fake = FakeList([NEW_DEFAULT, STT])
        code, out = self._run(["agent.py", "start"], fake, env)
        self.assertEqual(code, 1)
        self.assertIn("GROQ_API_KEY", out)
        self.assertEqual(fake.calls, [])

    def test_v11_ac_4_download_files_no_settings_returns_0_no_call(self):
        fake = FakeList([NEW_DEFAULT, STT])
        code, out = self._run(["agent.py", "download-files"], fake, {})
        self.assertEqual(code, 0)
        self.assertEqual(fake.calls, [])


class Purity(unittest.TestCase):
    def test_v11_ac_4_import_needs_no_env_and_no_livekit(self):
        code = (
            "import os, sys\n"
            "sys.path.insert(0, %r)\n"
            "sys.modules['livekit'] = None\n"
            "class Env(dict):\n"
            "    reads = []\n"
            "    def get(self, k, d=None):\n"
            "        Env.reads.append(k); return dict.get(self, k, d)\n"
            "    def __getitem__(self, k):\n"
            "        Env.reads.append(k); return dict.__getitem__(self, k)\n"
            "    def __contains__(self, k):\n"
            "        Env.reads.append(k); return dict.__contains__(self, k)\n"
            "os.environ = Env()\n"
            "import model_check\n"
            "assert not Env.reads, Env.reads\n"
            "assert 'livekit' not in [m for m in sys.modules if sys.modules[m] is not None]\n"
        ) % str(VOICE)
        proc = subprocess.run(
            [sys.executable, "-c", code], env={}, capture_output=True, text=True, timeout=60
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)


if __name__ == "__main__":
    unittest.main()
