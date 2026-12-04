"""Pins of imported-dep criteria that node V11 touches the files of.

V01-AC-1..3 (voice-agent/requirements.txt, voice-agent/README.md),
V03-AC-1..4 (voice-agent/config.py), D03-AC-1..2 (deploy/*.yaml, .gitignore).

Standard library only; no key, no network. V03-AC-4's GROQ_LLM_MODEL default
value is changed by V11 and is covered by V11's own tests, not here.
"""

from __future__ import annotations

import importlib.util
import os
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

VOICE = Path(__file__).resolve().parent.parent
ROOT = VOICE.parent
DEPLOY = ROOT / "deploy"

LIVEKIT = {
    "LIVEKIT_URL": "wss://placeholder.invalid",
    "LIVEKIT_API_KEY": "placeholder-lk-key",
    "LIVEKIT_API_SECRET": "placeholder-lk-secret",
}
AZURE = {"AZURE_SPEECH_KEY": "placeholder-az", "AZURE_SPEECH_REGION": "placeholder-region"}
BASE = {**LIVEKIT, **AZURE, "GROQ_API_KEY": "placeholder-groq"}


def _load_config_module():
    spec = importlib.util.spec_from_file_location("_v11_pin_config", VOICE / "config.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod  # dataclasses look the module up by name
    try:
        spec.loader.exec_module(mod)
    finally:
        sys.modules.pop(spec.name, None)
    return mod


def _cfg(env, **kw):
    import config

    with patch.dict(os.environ, env, clear=True):
        return config.load_config(**kw)


class _RecordingEnviron(dict):
    def __init__(self):
        super().__init__()
        self.reads = []

    def get(self, key, default=None):
        self.reads.append(key)
        return super().get(key, default)

    def __getitem__(self, key):
        self.reads.append(key)
        return super().__getitem__(key)

    def __contains__(self, key):
        self.reads.append(key)
        return super().__contains__(key)


class V03ConfigPins(unittest.TestCase):
    def test_v03_ac_1_import_reads_no_env_and_raises_nothing(self):
        rec = _RecordingEnviron()
        with patch.object(os, "environ", rec):
            _load_config_module()
        self.assertEqual(rec.reads, [])

    def test_v03_ac_1_import_with_empty_environment_raises_nothing(self):
        with patch.dict(os.environ, {}, clear=True):
            mod = _load_config_module()
        self.assertTrue(callable(mod.load_config))

    def test_v03_ac_2_missing_required_variable_names_it(self):
        import config

        required = [
            "LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET",
            "GROQ_API_KEY", "AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION",
        ]
        for name in required:
            with self.subTest(missing=name):
                env = {k: v for k, v in BASE.items() if k != name}
                with patch.dict(os.environ, env, clear=True):
                    with self.assertRaises(config.ConfigError) as cm:
                        config.load_config()
                self.assertIn(name, str(cm.exception))

    def test_v03_ac_2_config_error_is_a_runtime_error(self):
        import config

        self.assertTrue(issubclass(config.ConfigError, RuntimeError))

    def test_v03_ac_2_empty_required_variable_counts_as_missing(self):
        import config

        with patch.dict(os.environ, {**BASE, "AZURE_SPEECH_KEY": ""}, clear=True):
            with self.assertRaises(config.ConfigError) as cm:
                config.load_config()
        self.assertIn("AZURE_SPEECH_KEY", str(cm.exception))

    def test_v03_ac_3_deepgram_and_openai_keys_not_required_by_default(self):
        cfg = _cfg(BASE)
        self.assertIsNone(cfg.deepgram_api_key)
        self.assertIsNone(cfg.openai_api_key)

    def test_v03_ac_3_deepgram_key_required_when_stt_is_deepgram(self):
        import config

        env = {**BASE, "STT_PROVIDER": "deepgram"}
        with patch.dict(os.environ, env, clear=True):
            with self.assertRaises(config.ConfigError) as cm:
                config.load_config()
        self.assertIn("DEEPGRAM_API_KEY", str(cm.exception))
        cfg = _cfg({**env, "DEEPGRAM_API_KEY": "placeholder-dg"})
        self.assertEqual(cfg.deepgram_api_key, "placeholder-dg")

    def test_v03_ac_3_openai_key_required_when_llm_is_openai(self):
        import config

        env = {**BASE, "LLM_PROVIDER": "openai"}
        with patch.dict(os.environ, env, clear=True):
            with self.assertRaises(config.ConfigError) as cm:
                config.load_config()
        self.assertIn("OPENAI_API_KEY", str(cm.exception))
        cfg = _cfg({**env, "OPENAI_API_KEY": "placeholder-oa"})
        self.assertEqual(cfg.openai_api_key, "placeholder-oa")

    def test_v03_ac_3_no_groq_key_when_neither_provider_is_groq(self):
        env = {
            **LIVEKIT, **AZURE, "STT_PROVIDER": "deepgram",
            "DEEPGRAM_API_KEY": "placeholder-dg", "LLM_PROVIDER": "openai",
            "OPENAI_API_KEY": "placeholder-oa",
        }
        cfg = _cfg(env)
        self.assertIsNone(cfg.groq_api_key)

    def test_v03_ac_3_groq_key_required_when_either_provider_is_groq(self):
        import config

        env = {**LIVEKIT, **AZURE, "STT_PROVIDER": "deepgram", "DEEPGRAM_API_KEY": "x"}
        with patch.dict(os.environ, env, clear=True):
            with self.assertRaises(config.ConfigError) as cm:
                config.load_config()
        self.assertIn("GROQ_API_KEY", str(cm.exception))

    def test_v03_ac_3_no_livekit_settings_with_require_livekit_false(self):
        env = {**AZURE, "GROQ_API_KEY": "placeholder-groq"}
        cfg = _cfg(env, require_livekit=False)
        self.assertEqual(
            (cfg.livekit.url, cfg.livekit.api_key, cfg.livekit.api_secret), ("", "", "")
        )
        cfg = _cfg({**env, **LIVEKIT}, require_livekit=False)
        self.assertEqual(cfg.livekit.url, LIVEKIT["LIVEKIT_URL"])

    def test_v03_ac_4_unset_optional_settings_take_defaults(self):
        cfg = _cfg(BASE)
        self.assertEqual(cfg.azure_tts.voice, "bs-BA-VesnaNeural")
        self.assertEqual(cfg.azure_tts.language, "bs-BA")
        self.assertEqual(cfg.groq_stt_model, "whisper-large-v3-turbo")
        self.assertEqual(cfg.openai_llm_model, "gpt-4.1-mini")
        self.assertEqual(cfg.default_level, "A1")
        self.assertEqual((cfg.stt_provider, cfg.llm_provider), ("groq", "groq"))
        self.assertIsNone(cfg.backend_turns_url)
        self.assertIsNone(cfg.backend_turns_token)

    def test_v03_ac_4_empty_variable_counts_as_unset(self):
        unset = _cfg(BASE)
        empty_env = {
            **BASE,
            "AZURE_TTS_VOICE": "", "GROQ_STT_MODEL": "", "GROQ_LLM_MODEL": "",
            "OPENAI_LLM_MODEL": "", "TUTOR_DEFAULT_LEVEL": "", "STT_PROVIDER": "",
            "LLM_PROVIDER": "", "BACKEND_TURNS_URL": "", "BACKEND_TURNS_TOKEN": "",
        }
        empty = _cfg(empty_env)
        self.assertEqual(empty, unset)
        self.assertEqual(empty.groq_llm_model, unset.groq_llm_model)

    def test_v03_ac_4_set_values_are_taken_and_normalised(self):
        env = {
            **BASE,
            "AZURE_TTS_VOICE": "placeholder-voice", "GROQ_STT_MODEL": "placeholder-stt",
            "GROQ_LLM_MODEL": "placeholder-llm", "OPENAI_LLM_MODEL": "placeholder-oa-llm",
            "TUTOR_DEFAULT_LEVEL": "b2", "STT_PROVIDER": "GROQ", "LLM_PROVIDER": "Groq",
            "BACKEND_TURNS_URL": "https://placeholder.invalid/t",
            "BACKEND_TURNS_TOKEN": "placeholder-token",
        }
        cfg = _cfg(env)
        self.assertEqual(cfg.azure_tts.voice, "placeholder-voice")
        self.assertEqual(cfg.groq_stt_model, "placeholder-stt")
        self.assertEqual(cfg.groq_llm_model, "placeholder-llm")
        self.assertEqual(cfg.openai_llm_model, "placeholder-oa-llm")
        self.assertEqual(cfg.default_level, "B2")
        self.assertEqual((cfg.stt_provider, cfg.llm_provider), ("groq", "groq"))
        self.assertEqual(cfg.backend_turns_url, "https://placeholder.invalid/t")
        self.assertEqual(cfg.backend_turns_token, "placeholder-token")


class V01PackagePins(unittest.TestCase):
    def _requirements(self):
        return (VOICE / "requirements.txt").read_text(encoding="utf-8").splitlines()

    def test_v01_ac_1_livekit_packages_pinned_to_same_version_and_httpx_listed(self):
        active = [l.strip() for l in self._requirements() if l.strip() and not l.strip().startswith("#")]
        for pkg in (
            "livekit-agents", "livekit-plugins-silero", "livekit-plugins-groq",
            "livekit-plugins-openai", "livekit-plugins-azure",
        ):
            with self.subTest(pkg=pkg):
                self.assertIn(f"{pkg}==1.6.4", active)
        self.assertTrue(any(re.match(r"httpx\b", l) for l in active))

    def test_v01_ac_2_deepgram_plugin_not_installed_by_default(self):
        active = [l.strip() for l in self._requirements() if l.strip() and not l.strip().startswith("#")]
        self.assertFalse([l for l in active if "deepgram" in l.lower()])
        commented = [l for l in self._requirements() if l.lstrip().startswith("#") and "livekit-plugins-deepgram" in l]
        self.assertTrue(commented)

    def test_v01_ac_3_readme_test_command_is_the_gates(self):
        readme = (VOICE / "README.md").read_text(encoding="utf-8")
        self.assertIn("python -m unittest discover -s tests -t .", readme)


def _active_lines(text):
    return [l for l in text.splitlines() if l.strip() and not l.lstrip().startswith("#")]


class D03DeployPins(unittest.TestCase):
    def _resource_manifests(self):
        names = [
            "backend-deployment.yaml", "backend-secret.example.yaml",
            "backend-service.yaml", "seed-job.yaml", "voice-agent-deployment.yaml",
        ]
        return [DEPLOY / n for n in names]

    def test_d03_ac_1_namespace_yaml_creates_ljiljan(self):
        text = (DEPLOY / "namespace.yaml").read_text(encoding="utf-8")
        active = "\n".join(_active_lines(text))
        self.assertRegex(active, r"(?m)^kind: Namespace$")
        self.assertRegex(active, r"(?m)^  name: ljiljan$")

    def test_d03_ac_1_every_resource_is_in_the_ljiljan_namespace(self):
        for path in self._resource_manifests():
            with self.subTest(manifest=path.name):
                active = "\n".join(_active_lines(path.read_text(encoding="utf-8")))
                docs = [d for d in re.split(r"(?m)^---\s*$", active) if re.search(r"(?m)^kind:", d)]
                self.assertTrue(docs)
                for d in docs:
                    meta = re.search(r"(?ms)^metadata:\n((?:[ \t]+.*\n?)+)", d)
                    self.assertIsNotNone(meta)
                    self.assertRegex(meta.group(1), r"(?m)^  namespace: ljiljan\s*$")

    def test_d03_ac_1_ingress_ships_commented_out_in_the_ljiljan_namespace(self):
        text = (DEPLOY / "ingress.yaml").read_text(encoding="utf-8")
        self.assertEqual(_active_lines(text), [])
        self.assertIn("#   namespace: ljiljan", text)

    def test_d03_ac_2_secret_template_holds_placeholders_only(self):
        text = (DEPLOY / "backend-secret.example.yaml").read_text(encoding="utf-8")
        self.assertRegex(text, r"(?m)^kind: Secret$")
        values = re.findall(r'(?m)^  ([A-Z][A-Z0-9_]*): "(.*)"\s*$', text)
        self.assertTrue(values)
        by_name = dict(values)
        for name in (
            "JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET", "GROQ_API_KEY",
            "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "AZURE_SPEECH_KEY",
        ):
            with self.subTest(key=name):
                self.assertRegex(by_name[name], r"REPLACE")
        self.assertRegex(by_name["DATABASE_URL"], r"USER:PASSWORD@YOUR-")
        self.assertNotRegex(text, r"gsk_[A-Za-z0-9]{10,}")
        self.assertNotRegex(text, r"\bAPI[A-Za-z0-9]{10,}\b")
        self.assertNotRegex(text, r"[A-Za-z0-9+/]{40,}={0,2}")

    def test_d03_ac_2_filled_in_secret_is_gitignored(self):
        lines = [l.strip() for l in (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()]
        self.assertIn("deploy/backend-secret.yaml", lines)


if __name__ == "__main__":
    unittest.main()
