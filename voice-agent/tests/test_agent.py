"""Pin tests for agent.py (V05-AC-1..V05-AC-7), under a stub of `livekit`.

agent.py imports `livekit.agents` at the top and the package's tests use the
standard library only, so these tests import agent.py with a stdlib stub of the
`livekit` package. The stub is installed first on sys.meta_path (it wins over a
real installed livekit) and removed again, with every module it or agent.py
added, when the module's tests finish.

The stub serves any `livekit` / `livekit.*` module. In a stub module an unknown
lowercase attribute is a stub submodule and any other unknown attribute is a
stub class (accepts any arguments, can be subclassed), so new imports in
agent.py do not need a change here.

Signatures mirror livekit-agents 1.6.4 where agent.py touches them:
Agent(instructions=...), AgentSession(...), AgentSession.on(event) used as a
decorator, `async AgentSession.start(agent=, room=)`, `session.output.transcription`
as a plain attribute that can be read and replaced, silero.VAD.load(...),
JobContext.connect(auto_subscribe=) / add_shutdown_callback / proc.userdata.
"""

from __future__ import annotations

import asyncio
import importlib
import importlib.abc
import importlib.machinery
import json
import os
import sys
import types
import unittest
from types import SimpleNamespace
from unittest import mock

_PKG_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _Stub:
    """Base of every stub class: records its constructor arguments."""

    def __init__(self, *args, **kwargs):
        self.args = args
        self.kwargs = kwargs

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        value = _Stub()
        object.__setattr__(self, name, value)
        return value


class _Agent(_Stub):
    def __init__(self, instructions=None, *args, **kwargs):
        super().__init__(instructions, *args, **kwargs)
        self.instructions = instructions


class _AgentSession(_Stub):
    instances: list = []

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.handlers = {}
        self.started = []
        self.output = SimpleNamespace(transcription=_Stub(), audio=_Stub())
        _AgentSession.instances.append(self)

    def on(self, event, callback=None):
        def register(fn):
            self.handlers.setdefault(event, []).append(fn)
            return fn

        return register(callback) if callback is not None else register

    async def start(self, agent=None, *, room=None, **kwargs):
        self.started.append({"agent": agent, "room": room, **kwargs})


class _VAD(_Stub):
    loads: list = []

    @classmethod
    def load(cls, *args, **kwargs):
        cls.loads.append((args, kwargs))
        vad = cls()
        vad.load_args = args
        vad.load_kwargs = kwargs
        return vad


class _AutoSubscribe:
    AUDIO_ONLY = "audio_only"
    SUBSCRIBE_ALL = "subscribe_all"
    VIDEO_ONLY = "video_only"
    AUDIO_ONLY_NONE = "none"


class _StubModule(types.ModuleType):
    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        if name[:1].islower() or name[:1] == "_":
            value = importlib.import_module(f"{self.__name__}.{name}")
        else:
            value = type(name, (_Stub,), {})
        setattr(self, name, value)
        return value

    def __call__(self, *args, **kwargs):
        return _Stub(*args, **kwargs)


_EXPLICIT = {
    "livekit.agents": {
        "Agent": _Agent,
        "AgentSession": _AgentSession,
        "AutoSubscribe": _AutoSubscribe,
    },
    "livekit.plugins.silero": {"VAD": _VAD},
}


class _StubFinder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, fullname, path=None, target=None):
        if fullname == "livekit" or fullname.startswith("livekit."):
            return importlib.machinery.ModuleSpec(
                fullname, self, is_package=True
            )
        return None

    def create_module(self, spec):
        module = _StubModule(spec.name)
        module.__path__ = []
        for key, value in _EXPLICIT.get(spec.name, {}).items():
            setattr(module, key, value)
        return module

    def exec_module(self, module):
        pass


def _is_ours(name, module) -> bool:
    if name == "livekit" or name.startswith("livekit."):
        return True
    path = getattr(module, "__file__", None)
    return bool(path) and os.path.dirname(os.path.abspath(path)) == _PKG_DIR


_saved = {}
_finder = None
_inserted_path = False
agent = None  # the imported agent.py, set by setUpModule


def setUpModule():
    global _finder, _inserted_path, agent
    _saved["before"] = dict(sys.modules)
    _saved["livekit"] = {
        k: v for k, v in sys.modules.items() if k == "livekit" or k.startswith("livekit.")
    }
    for key in _saved["livekit"]:
        del sys.modules[key]
    _saved["agent"] = sys.modules.pop("agent", None)
    _finder = _StubFinder()
    sys.meta_path.insert(0, _finder)
    if _PKG_DIR not in sys.path:
        sys.path.insert(0, _PKG_DIR)
        _inserted_path = True
    _AgentSession.instances.clear()
    _VAD.loads.clear()

    config = importlib.import_module("config")
    spy = mock.Mock(wraps=config.load_config)
    with mock.patch.dict(os.environ, {}, clear=True), mock.patch.object(
        config, "load_config", spy
    ):
        agent = importlib.import_module("agent")
    _saved["import_load_config_calls"] = spy.call_count


def tearDownModule():
    global agent
    agent = None
    if _finder in sys.meta_path:
        sys.meta_path.remove(_finder)
    before = _saved["before"]
    for name in list(sys.modules):
        if name not in before and _is_ours(name, sys.modules[name]):
            del sys.modules[name]
    for name in [n for n in sys.modules if n == "livekit" or n.startswith("livekit.")]:
        del sys.modules[name]
    sys.modules.update(_saved["livekit"])
    if _saved["agent"] is not None:
        sys.modules["agent"] = _saved["agent"]
    if _inserted_path and _PKG_DIR in sys.path:
        sys.path.remove(_PKG_DIR)


def _cfg(**over):
    from config import AzureTTSConfig, LiveKitConfig, VoiceAgentConfig

    values = dict(
        livekit=LiveKitConfig(url="wss://x", api_key="k", api_secret="s"),
        azure_tts=AzureTTSConfig(
            speech_key="az-key", speech_region="westeurope", voice="bs-BA-GoranNeural"
        ),
        stt_provider="groq",
        llm_provider="groq",
        groq_api_key="groq-key",
        groq_stt_model="stt-model",
        groq_llm_model="llm-model",
        deepgram_api_key="dg-key",
        openai_api_key="oa-key",
        openai_llm_model="oa-model",
        default_level="A2",
        backend_turns_url=None,
        backend_turns_token=None,
    )
    values.update(over)
    return VoiceAgentConfig(**values)


class _FakeTurnLogger:
    instances: list = []

    def __init__(self, *args, **kwargs):
        self.args = args
        self.kwargs = kwargs
        self.turns = []
        self.closed = False
        _FakeTurnLogger.instances.append(self)

    def log_turn(self, role, text, **kwargs):
        self.turns.append((role, text, kwargs))

    async def aclose(self):
        self.closed = True


def _ctx(job_metadata=None, room_metadata=None, userdata=None, room_name="room-1"):
    shutdown = []
    connects = []

    async def connect(*args, **kwargs):
        connects.append((args, kwargs))

    ctx = SimpleNamespace(
        job=SimpleNamespace(metadata=job_metadata),
        room=SimpleNamespace(name=room_name, metadata=room_metadata),
        proc=SimpleNamespace(userdata={} if userdata is None else userdata),
        connect=connect,
        add_shutdown_callback=shutdown.append,
    )
    ctx.shutdown = shutdown
    ctx.connects = connects
    return ctx


class _AgentTestCase(unittest.TestCase):
    cfg = None

    def setUp(self):
        _AgentSession.instances.clear()
        _VAD.loads.clear()
        _FakeTurnLogger.instances.clear()
        cfg = self.cfg or _cfg()
        for patcher in (
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(agent, "load_config", mock.Mock(return_value=cfg)),
            mock.patch.object(agent, "TurnLogger", _FakeTurnLogger),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_entry(self, ctx):
        asyncio.run(agent.entrypoint(ctx))
        return _AgentSession.instances[-1]

    @staticmethod
    def item(role, text):
        return SimpleNamespace(role=role, text_content=text)

    @staticmethod
    def emit(session, item):
        for handler in session.handlers["conversation_item_added"]:
            handler(SimpleNamespace(item=item))


class SttLlmProviderTests(_AgentTestCase):
    def test_v05_ac_1_stt_groq_default_with_bosnian_and_model(self):
        stt = agent.build_stt(_cfg())
        from livekit.plugins import groq

        self.assertIsInstance(stt, groq.STT)
        self.assertEqual(stt.kwargs["language"], "bs")
        self.assertEqual(stt.kwargs["model"], "stt-model")
        self.assertEqual(stt.kwargs["api_key"], "groq-key")

    def test_v05_ac_1_stt_deepgram_when_selected(self):
        stt = agent.build_stt(_cfg(stt_provider="deepgram"))
        from livekit.plugins import deepgram, groq

        self.assertIsInstance(stt, deepgram.STT)
        self.assertNotIsInstance(stt, groq.STT)
        self.assertEqual(stt.kwargs["language"], "bs")
        self.assertEqual(stt.kwargs["api_key"], "dg-key")

    def test_v05_ac_1_stt_unknown_provider_raises_value_error(self):
        with self.assertRaises(ValueError):
            agent.build_stt(_cfg(stt_provider="nope"))

    def test_v05_ac_1_llm_groq_default(self):
        llm = agent.build_llm(_cfg())
        from livekit.plugins import groq

        self.assertIsInstance(llm, groq.LLM)
        self.assertEqual(llm.kwargs["model"], "llm-model")
        self.assertEqual(llm.kwargs["api_key"], "groq-key")

    def test_v05_ac_1_llm_openai_when_selected(self):
        llm = agent.build_llm(_cfg(llm_provider="openai"))
        from livekit.plugins import groq, openai

        self.assertIsInstance(llm, openai.LLM)
        self.assertNotIsInstance(llm, groq.LLM)
        self.assertEqual(llm.kwargs["model"], "oa-model")
        self.assertEqual(llm.kwargs["api_key"], "oa-key")

    def test_v05_ac_1_llm_unknown_provider_raises_value_error(self):
        with self.assertRaises(ValueError):
            agent.build_llm(_cfg(llm_provider="nope"))


class TtsTests(_AgentTestCase):
    def test_v05_ac_2_tts_is_azure_bs_ba_with_configured_voice(self):
        tts = agent.build_tts(_cfg())
        from livekit.plugins import azure

        self.assertIsInstance(tts, azure.TTS)
        self.assertEqual(tts.kwargs["language"], "bs-BA")
        self.assertEqual(tts.kwargs["voice"], "bs-BA-GoranNeural")
        self.assertEqual(tts.kwargs["speech_key"], "az-key")
        self.assertEqual(tts.kwargs["speech_region"], "westeurope")

    def test_v05_ac_2_tts_is_azure_whatever_the_stt_and_llm_providers(self):
        from livekit.plugins import azure

        tts = agent.build_tts(_cfg(stt_provider="deepgram", llm_provider="openai"))
        self.assertIsInstance(tts, azure.TTS)
        self.assertEqual(tts.kwargs["language"], "bs-BA")


class MetadataTests(_AgentTestCase):
    def _levels(self, ctx):
        session = self.run_entry(ctx)
        self.emit(session, self.item("user", "zdravo"))
        (turn_logger,) = _FakeTurnLogger.instances
        (_, _, kwargs) = turn_logger.turns[0]
        return session, kwargs["level"], kwargs["scenario"]

    def test_v05_ac_3_job_metadata_gives_level_and_scenario(self):
        ctx = _ctx(job_metadata=json.dumps({"level": "B1", "scenario": "cafe"}))
        _, level, scenario = self._levels(ctx)
        self.assertEqual((level, scenario), ("B1", "cafe"))

    def test_v05_ac_3_room_metadata_used_when_job_metadata_missing(self):
        ctx = _ctx(job_metadata="", room_metadata=json.dumps({"level": "B2", "scenario": "directions"}))
        _, level, scenario = self._levels(ctx)
        self.assertEqual((level, scenario), ("B2", "directions"))

    def test_v05_ac_3_job_metadata_wins_over_room_metadata(self):
        ctx = _ctx(
            job_metadata=json.dumps({"level": "B1"}),
            room_metadata=json.dumps({"level": "B2", "scenario": "cafe"}),
        )
        _, level, scenario = self._levels(ctx)
        self.assertEqual((level, scenario), ("B1", None))

    def test_v05_ac_3_missing_metadata_falls_back_to_default_level(self):
        _, level, scenario = self._levels(_ctx(job_metadata=None, room_metadata=None))
        self.assertEqual((level, scenario), ("A2", None))

    def test_v05_ac_3_unparsable_metadata_falls_back_without_failing(self):
        with self.assertLogs("voice-agent", level="WARNING"):
            _, level, scenario = self._levels(_ctx(job_metadata="{not json"))
        self.assertEqual((level, scenario), ("A2", None))

    def test_v05_ac_3_non_object_metadata_falls_back_without_failing(self):
        for raw in ("[1, 2]", '"B2"', "7", "null"):
            with self.subTest(raw=raw):
                _FakeTurnLogger.instances.clear()
                _, level, scenario = self._levels(_ctx(job_metadata=raw))
                self.assertEqual((level, scenario), ("A2", None))

    def test_v05_ac_3_metadata_without_level_keeps_scenario_and_default_level(self):
        ctx = _ctx(job_metadata=json.dumps({"scenario": "introductions"}))
        _, level, scenario = self._levels(ctx)
        self.assertEqual((level, scenario), ("A2", "introductions"))


class InstructionsTests(_AgentTestCase):
    def test_v05_ac_4_instructions_are_the_system_prompt_for_level_and_scenario(self):
        from prompts import build_system_prompt

        ctx = _ctx(job_metadata=json.dumps({"level": "B1", "scenario": "cafe"}))
        session = self.run_entry(ctx)
        (started,) = session.started
        self.assertEqual(started["agent"].instructions, build_system_prompt("B1", "cafe"))
        self.assertIs(started["room"], ctx.room)

    def test_v05_ac_4_instructions_without_scenario_use_default_level(self):
        from prompts import build_system_prompt

        session = self.run_entry(_ctx())
        (started,) = session.started
        self.assertEqual(started["agent"].instructions, build_system_prompt("A2", None))


class TurnLoggingTests(_AgentTestCase):
    def setUp(self):
        super().setUp()
        ctx = _ctx(job_metadata=json.dumps({"level": "B1", "scenario": "cafe"}), room_name="room-xyz")
        self.session = self.run_entry(ctx)
        (self.logger,) = _FakeTurnLogger.instances
        self.ctx = ctx

    def test_v05_ac_5_turn_logger_built_with_room_name_and_backend_settings(self):
        _FakeTurnLogger.instances.clear()
        cfg = _cfg(backend_turns_url="http://b/turns", backend_turns_token="tok")
        with mock.patch.object(agent, "load_config", mock.Mock(return_value=cfg)):
            self.run_entry(_ctx(room_name="room-abc"))
        (turn_logger,) = _FakeTurnLogger.instances
        self.assertEqual(turn_logger.kwargs["session_id"], "room-abc")
        self.assertEqual(turn_logger.kwargs["backend_url"], "http://b/turns")
        self.assertEqual(turn_logger.kwargs["backend_token"], "tok")

    def test_v05_ac_5_user_and_assistant_messages_are_logged_with_level_and_scenario(self):
        self.emit(self.session, self.item("user", "dobar dan"))
        self.emit(self.session, self.item("assistant", "zdravo"))
        self.assertEqual(
            self.logger.turns,
            [
                ("user", "dobar dan", {"level": "B1", "scenario": "cafe"}),
                ("assistant", "zdravo", {"level": "B1", "scenario": "cafe"}),
            ],
        )

    def test_v05_ac_5_other_roles_are_not_logged(self):
        for role in ("system", "developer", None):
            self.emit(self.session, self.item(role, "tekst"))
        self.emit(self.session, SimpleNamespace(type="function_call", name="x"))
        self.assertEqual(self.logger.turns, [])

    def test_v05_ac_5_empty_text_is_not_logged(self):
        self.emit(self.session, self.item("user", ""))
        self.emit(self.session, self.item("assistant", None))
        self.assertEqual(self.logger.turns, [])

    def test_v05_ac_5_shutdown_closes_the_turn_logger(self):
        (callback,) = self.ctx.shutdown
        asyncio.run(callback())
        self.assertTrue(self.logger.closed)


class TurnHandlingTests(_AgentTestCase):
    def test_v05_ac_6_session_turn_handling_values(self):
        session = self.run_entry(_ctx())
        turn_handling = session.kwargs["turn_handling"]
        self.assertEqual(turn_handling["interruption"], {"enabled": True, "min_duration": 0.3})
        self.assertEqual(turn_handling["endpointing"], {"min_delay": 0.3, "max_delay": 2.5})
        self.assertEqual(
            turn_handling["preemptive_generation"],
            {"enabled": True, "preemptive_tts": True},
        )

    def test_v05_ac_6_prewarm_loads_vad_once_into_userdata(self):
        proc = SimpleNamespace(userdata={})
        agent.prewarm(proc)
        self.assertEqual(len(_VAD.loads), 1)
        args, kwargs = _VAD.loads[0]
        self.assertEqual(args, ())
        self.assertEqual(kwargs, {"min_speech_duration": 0.05, "min_silence_duration": 0.4})
        self.assertIsInstance(proc.userdata["vad"], _VAD)

    def test_v05_ac_6_entrypoint_uses_the_prewarmed_vad_without_loading_again(self):
        vad = object()
        session = self.run_entry(_ctx(userdata={"vad": vad}))
        self.assertIs(session.kwargs["vad"], vad)
        self.assertEqual(_VAD.loads, [])

    def test_v05_ac_6_entrypoint_loads_a_vad_when_prewarm_did_not_run(self):
        session = self.run_entry(_ctx())
        self.assertIsInstance(session.kwargs["vad"], _VAD)
        self.assertEqual(len(_VAD.loads), 1)

    def test_v05_ac_6_entrypoint_connects_audio_only(self):
        ctx = _ctx()
        self.run_entry(ctx)
        ((_, kwargs),) = ctx.connects
        self.assertEqual(kwargs["auto_subscribe"], _AutoSubscribe.AUDIO_ONLY)


class ImportAndConfigTests(_AgentTestCase):
    def test_v05_ac_7_import_with_no_env_vars_works_and_loads_no_config(self):
        self.assertIsNotNone(agent)
        self.assertEqual(_saved["import_load_config_calls"], 0)

    def test_v05_ac_7_entrypoint_calls_load_config(self):
        self.run_entry(_ctx())
        agent.load_config.assert_called_once()

    def test_v05_ac_7_entrypoint_fails_on_invalid_settings_when_the_job_starts(self):
        from config import ConfigError

        agent.load_config.side_effect = ConfigError("missing")
        with self.assertRaises(ConfigError):
            asyncio.run(agent.entrypoint(_ctx()))
        self.assertEqual(_AgentSession.instances, [])


if __name__ == "__main__":
    unittest.main()
