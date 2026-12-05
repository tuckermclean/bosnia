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


# ---------------------------------------------------------------------------
# V09-AC-5: the speech cleaner wired into agent.py.
#
# The stub above gives `TextOutput` as a bare stub class. These cases need the
# real behaviour of livekit-agents 1.6.4's `io.TextOutput` (label and
# next_in_chain, abstract capture_text and flush, on_attached/on_detached
# forwarded to next_in_chain), of `Agent.tts_node` (delegates to
# `Agent.default.tts_node(self, text, model_settings)`) and of the
# `session.output.transcription` property (the setter detaches the old sink and
# attaches the new one). So the class below installs faithful fakes of them in
# the stub modules and imports a fresh copy of agent.py against them; the first
# copy (the one the V05 pins use) is put back afterwards.
#
# `TextOutput` is served under every import path livekit 1.6.4 offers:
# `from livekit.agents.voice.io import TextOutput`, `from livekit.agents.voice
# import io` / `TextOutput`, `from livekit.agents import io` / `TextOutput`.
# ---------------------------------------------------------------------------
import abc
import inspect
import logging


class _FakeTextOutput(abc.ABC):
    """Mirror of livekit.agents.voice.io.TextOutput (1.6.4)."""

    def __init__(self, *, label, next_in_chain):
        self.__label = label
        self.__next_in_chain = next_in_chain

    @property
    def label(self):
        return self.__label

    @property
    def next_in_chain(self):
        return self.__next_in_chain

    @abc.abstractmethod
    async def capture_text(self, text):
        ...

    @abc.abstractmethod
    def flush(self):
        ...

    def on_attached(self):
        if self.next_in_chain:
            self.next_in_chain.on_attached()

    def on_detached(self):
        if self.next_in_chain:
            self.next_in_chain.on_detached()


class _OriginalSink(_FakeTextOutput):
    """The session's transcription output as room I/O set it (what is wrapped)."""

    def __init__(self):
        super().__init__(label="original", next_in_chain=None)
        self.events = []

    async def capture_text(self, text):
        self.events.append(("text", text))

    def flush(self):
        self.events.append(("flush",))

    def on_attached(self):
        self.events.append(("attached",))

    def on_detached(self):
        self.events.append(("detached",))

    def texts(self):
        return "".join(e[1] for e in self.events if e[0] == "text")

    def flushes(self):
        return sum(1 for e in self.events if e[0] == "flush")


class _FakeOutput:
    """Mirror of AgentOutput.transcription: the setter detaches then attaches."""

    def __init__(self, sink):
        self._sink = sink
        self.audio = _Stub()

    @property
    def transcription(self):
        return self._sink

    @transcription.setter
    def transcription(self, sink):
        if sink is self._sink:
            return
        if self._sink:
            self._sink.on_detached()
        self._sink = sink
        if self._sink:
            self._sink.on_attached()


class _DefaultTtsNode:
    """Fake `Agent.default`: records what its tts_node is given, yields frames."""

    def __init__(self):
        self.calls = []
        self.received = []
        self.pulled_at_receipt = []
        self.pulled = 0

    async def tts_node(self, agent_obj, text, model_settings):
        self.calls.append((agent_obj, model_settings))
        async for piece in text:
            self.received.append(piece)
            self.pulled_at_receipt.append(self.pulled)
            yield "frame:" + piece


def _base_transcription_node(self, text, model_settings):
    return "base-transcription-node"


def _base_tts_node(self, text, model_settings):
    return _Agent.default.tts_node(self, text, model_settings)


async def _drain():
    for _ in range(30):
        await asyncio.sleep(0)


class _WiredCase(unittest.TestCase):
    """Base: a fresh agent.py imported against the faithful fakes."""

    @classmethod
    def setUpClass(cls):
        voice_io = importlib.import_module("livekit.agents.voice.io")
        voice = importlib.import_module("livekit.agents.voice")
        agents = importlib.import_module("livekit.agents")
        voice_io.TextOutput = _FakeTextOutput
        for holder in (voice, agents):
            holder.TextOutput = _FakeTextOutput
            holder.io = voice_io
        sys.modules["livekit.agents.io"] = voice_io
        cls._first_agent = sys.modules.get("agent")
        sys.modules.pop("agent", None)
        with mock.patch.dict(os.environ, {}, clear=True):
            cls.mod = importlib.import_module("agent")

    @classmethod
    def tearDownClass(cls):
        sys.modules.pop("agent", None)
        if cls._first_agent is not None:
            sys.modules["agent"] = cls._first_agent

    def setUp(self):
        _AgentSession.instances.clear()
        _FakeTurnLogger.instances.clear()
        self.default = _DefaultTtsNode()
        self.original = _OriginalSink()
        for patcher in (
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(self.mod, "load_config", mock.Mock(return_value=_cfg())),
            mock.patch.object(self.mod, "TurnLogger", _FakeTurnLogger),
            mock.patch.object(_Agent, "default", self.default, create=True),
            mock.patch.object(_Agent, "tts_node", _base_tts_node, create=True),
            mock.patch.object(
                _Agent, "transcription_node", _base_transcription_node, create=True
            ),
            mock.patch.object(
                _AgentSession, "start", self._start(self.original), create=True
            ),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    @staticmethod
    def _start(sink):
        async def start(session, agent=None, *, room=None, **kwargs):
            session.started.append({"agent": agent, "room": room, **kwargs})
            # Room I/O sets the transcription output while the session starts.
            session.output = _FakeOutput(sink)

        return start

    async def _enter(self):
        await self.mod.entrypoint(_ctx())
        session = _AgentSession.instances[-1]
        (started,) = session.started
        return session, started["agent"]

    @staticmethod
    async def _stream(chunks, state=None):
        for chunk in chunks:
            if state is not None:
                state.pulled += 1
            yield chunk

    async def _speak(self, agent_obj, chunks, settings=None):
        settings = settings if settings is not None else object()
        result = agent_obj.tts_node(self._stream(chunks, self.default), settings)
        if inspect.isawaitable(result):
            result = await result
        frames = []
        async for frame in result:
            frames.append(frame)
        return frames, settings


REPLY_CHUNKS = [
    "**Dobro** došli! ",
    "Kako si? [[en: How are ",
    "you?]] Try that in English.",
]
REPLY = "".join(REPLY_CHUNKS)


def _speech(text):
    from speech_text import clean_reply

    return clean_reply(text).speech


class TutorAgentTtsTests(_WiredCase):
    def test_v09_ac_5_agent_is_a_subclass_with_its_own_tts_node(self):
        async def go():
            return await self._enter()

        _, agent_obj = asyncio.run(go())
        self.assertIsInstance(agent_obj, _Agent)
        self.assertIsNot(type(agent_obj), _Agent)
        self.assertIsNot(type(agent_obj).tts_node, _base_tts_node)

    def test_v09_ac_5_tts_node_gives_the_default_node_the_cleaned_text(self):
        async def go():
            _, agent_obj = await self._enter()
            return agent_obj, await self._speak(agent_obj, REPLY_CHUNKS)

        agent_obj, (frames, settings) = asyncio.run(go())
        self.assertNotEqual(_speech(REPLY), REPLY)
        self.assertEqual("".join(self.default.received).strip(), _speech(REPLY))
        self.assertEqual(frames, ["frame:" + p for p in self.default.received])
        ((called_agent, called_settings),) = self.default.calls
        self.assertIs(called_agent, agent_obj)
        self.assertIs(called_settings, settings)

    def test_v09_ac_5_tts_node_lets_finished_sentences_out_before_the_reply_ends(self):
        chunks = ["**Dobro** došli! ", "Kako si? ", "Ja sam _Ana_. ", "Drago mi je."]

        async def go():
            _, agent_obj = await self._enter()
            await self._speak(agent_obj, chunks)

        asyncio.run(go())
        self.assertNotEqual(_speech("".join(chunks)), "".join(chunks))
        self.assertEqual("".join(self.default.received).strip(), _speech("".join(chunks)))
        self.assertLess(self.default.pulled_at_receipt[0], len(chunks))

    def test_v09_ac_5_each_reply_gets_a_fresh_cleaner_in_tts_node(self):
        chunks = ["**Dobro** došli! ", "Kako si?"]

        async def go():
            _, agent_obj = await self._enter()
            await self._speak(agent_obj, chunks)
            first = "".join(self.default.received)
            self.default.received.clear()
            await self._speak(agent_obj, chunks)
            return first, "".join(self.default.received)

        first, second = asyncio.run(go())
        self.assertNotEqual(_speech("".join(chunks)), "".join(chunks))
        self.assertEqual(first.strip(), _speech("".join(chunks)))
        self.assertEqual(second.strip(), _speech("".join(chunks)))
        self.assertNotEqual(second.strip(), "")

    def test_v09_ac_5_removed_english_is_logged_at_info_level(self):
        from speech_text import clean_reply

        dropped = clean_reply(REPLY).dropped_english
        self.assertTrue(dropped, "precondition: the reply holds an English sentence")

        async def go():
            _, agent_obj = await self._enter()
            await self._speak(agent_obj, REPLY_CHUNKS)

        with self.assertLogs("voice-agent", level="INFO") as logs:
            asyncio.run(go())
        for sentence in dropped:
            with self.subTest(sentence=sentence):
                hits = [r for r in logs.records if sentence in r.getMessage()]
                self.assertTrue(hits, f"no log record names {sentence!r}")
                self.assertTrue(any(r.levelno == logging.INFO for r in hits))
        spoken = "".join(self.default.received)
        for sentence in dropped:
            self.assertNotIn(sentence, spoken)


class TutorAgentTranscriptionTests(_WiredCase):
    def test_v09_ac_5_transcription_node_is_not_overridden(self):
        async def go():
            return await self._enter()

        _, agent_obj = asyncio.run(go())
        cls = type(agent_obj)
        self.assertIs(cls.transcription_node, _base_transcription_node)
        for klass in cls.__mro__:
            if klass is _Agent:
                break
            self.assertNotIn("transcription_node", vars(klass), klass)
        self.assertNotIn("transcription_node", vars(agent_obj))

    def test_v09_ac_5_transcription_output_is_wrapped_around_the_original(self):
        async def go():
            session, _ = await self._enter()
            return session.output.transcription

        wrapper = asyncio.run(go())
        self.assertIsNot(wrapper, self.original)
        self.assertIsInstance(wrapper, _FakeTextOutput)
        self.assertIs(wrapper.next_in_chain, self.original)

    def test_v09_ac_5_wrapper_passes_the_cleaned_text_then_flushes_the_original(self):
        async def go():
            session, _ = await self._enter()
            wrapper = session.output.transcription
            for chunk in REPLY_CHUNKS:
                await wrapper.capture_text(chunk)
            wrapper.flush()
            await _drain()

        asyncio.run(go())
        self.assertEqual(self.original.texts().strip(), _speech(REPLY))
        self.assertEqual(self.original.flushes(), 1)
        self.assertEqual(self.original.events[-1], ("flush",))

    def test_v09_ac_5_wrapper_starts_a_fresh_cleaner_after_each_flush(self):
        chunks = ["**Dobro** došli! ", "Kako si?"]

        async def go():
            session, _ = await self._enter()
            wrapper = session.output.transcription
            seen = []
            for _ in range(2):
                self.original.events.clear()
                for chunk in chunks:
                    await wrapper.capture_text(chunk)
                wrapper.flush()
                await _drain()
                seen.append((self.original.texts().strip(), self.original.flushes()))
            return seen

        seen = asyncio.run(go())
        expected = _speech("".join(chunks))
        self.assertNotEqual(expected, "".join(chunks))
        self.assertEqual(seen, [(expected, 1), (expected, 1)])

    def test_v09_ac_5_wrapper_keeps_the_original_attached(self):
        async def go():
            session, _ = await self._enter()
            return session.output.transcription

        wrapper = asyncio.run(go())
        # The session's setter detached the original and attached the wrapper.
        self.assertEqual(self.original.events, [("detached",), ("attached",)])
        wrapper.on_detached()
        self.assertEqual(self.original.events[-1], ("detached",))
        wrapper.on_attached()
        self.assertEqual(self.original.events[-1], ("attached",))

    def test_v09_ac_5_no_transcription_output_is_left_alone_without_failing(self):
        with mock.patch.object(_AgentSession, "start", self._start(None), create=True):

            async def go():
                session, _ = await self._enter()
                return session.output.transcription

            self.assertIsNone(asyncio.run(go()))


# ---------------------------------------------------------------------------
# V10: the hints setting and the hint channel (V10-AC-3).
# ---------------------------------------------------------------------------
class _V10Participant:
    def __init__(self, fail=False):
        self.fail = fail
        self.calls = []

    async def publish_data(self, payload, *args, **kwargs):
        self.calls.append((payload, args, kwargs))
        if self.fail:
            raise RuntimeError("publish failed")


def _v10_ctx(meta, participant=None):
    ctx = _ctx(job_metadata=json.dumps(meta))
    ctx.room.local_participant = participant if participant is not None else _V10Participant()
    return ctx


class V10InstructionsTests(_AgentTestCase):
    def test_v10_ac_3_instructions_use_the_hints_setting(self):
        from prompts import build_system_prompt

        ctx = _v10_ctx({"level": "A2", "scenario": "cafe", "hints": True})
        session = self.run_entry(ctx)
        (started,) = session.started
        self.assertEqual(
            started["agent"].instructions, build_system_prompt("A2", "cafe", True)
        )

    def test_v10_ac_3_instructions_hints_on_by_default_at_a1(self):
        from prompts import build_system_prompt

        session = self.run_entry(_v10_ctx({"level": "A1", "scenario": "cafe"}))
        (started,) = session.started
        self.assertEqual(
            started["agent"].instructions, build_system_prompt("A1", "cafe", True)
        )

    def test_v10_ac_3_instructions_hints_off_when_the_setting_is_false(self):
        from prompts import build_system_prompt

        session = self.run_entry(_v10_ctx({"level": "A1", "hints": False}))
        (started,) = session.started
        self.assertEqual(started["agent"].instructions, build_system_prompt("A1", None, False))


class V10HintPublishTests(_AgentTestCase):
    TOPIC = "lk.tutor.hint"

    def play(self, meta, items, participant=None):
        """Run the entrypoint, emit the items inside the running loop, let tasks finish."""
        participant = participant if participant is not None else _V10Participant()
        ctx = _v10_ctx(meta, participant)
        holder = {}

        async def go():
            await agent.entrypoint(ctx)
            session = _AgentSession.instances[-1]
            holder["session"] = session
            for item in items:
                self.emit(session, item)
            for _ in range(20):
                await asyncio.sleep(0)

        asyncio.run(go())
        return participant, _FakeTurnLogger.instances[-1]

    def expected(self, text):
        import session_options

        return [
            (m, {"reliable": True, "topic": self.TOPIC})
            for m in session_options.hint_messages(text)
        ]

    def published(self, participant):
        return [(c[0], c[2]) for c in participant.calls]

    def test_v10_ac_3_assistant_item_with_hints_on_publishes_each_hint_in_order(self):
        text = "Dobar dan! [[en: Good day.]] Kako si? [[en: How are you?]]"
        expected = self.expected(text)
        self.assertEqual(len(expected), 2)
        participant, _ = self.play(
            {"level": "A1", "hints": True}, [self.item("assistant", text)]
        )
        self.assertEqual(self.published(participant), expected)
        for payload, args, kwargs in participant.calls:
            self.assertIsInstance(payload, bytes)

    def test_v10_ac_3_assistant_item_without_a_hint_publishes_nothing(self):
        participant, logger = self.play(
            {"level": "A1", "hints": True}, [self.item("assistant", "Kako si?")]
        )
        self.assertEqual(participant.calls, [])
        self.assertEqual(len(logger.turns), 1)

    def test_v10_ac_3_nothing_is_published_with_hints_off(self):
        text = "Kako si? [[en: How are you?]]"
        participant, logger = self.play(
            {"level": "A1", "hints": False}, [self.item("assistant", text)]
        )
        self.assertEqual(participant.calls, [])
        self.assertEqual(len(logger.turns), 1)

    def test_v10_ac_3_nothing_is_published_by_default_from_a2_up(self):
        text = "Kako si? [[en: How are you?]]"
        participant, _ = self.play({"level": "B1"}, [self.item("assistant", text)])
        self.assertEqual(participant.calls, [])

    def test_v10_ac_3_a_user_item_publishes_nothing(self):
        participant, logger = self.play(
            {"level": "A1", "hints": True},
            [self.item("user", "Kako si? [[en: How are you?]]")],
        )
        self.assertEqual(participant.calls, [])
        self.assertEqual(len(logger.turns), 1)

    def test_v10_ac_3_nothing_is_published_without_an_item(self):
        participant, _ = self.play({"level": "A1", "hints": True}, [])
        self.assertEqual(participant.calls, [])

    def test_v10_ac_3_a_failed_publish_is_logged_and_does_not_end_the_call(self):
        text = "Dobar dan! [[en: Good day.]] Kako si? [[en: How are you?]]"
        participant = _V10Participant(fail=True)
        with self.assertLogs("voice-agent", level="WARNING"):
            participant, logger = self.play(
                {"level": "A1", "hints": True},
                [self.item("assistant", text), self.item("assistant", "Dobro.")],
                participant,
            )
        self.assertGreaterEqual(len(participant.calls), 1)
        self.assertEqual([t[1] for t in logger.turns], [text, "Dobro."])


class V13SilenceNudgeWiringTests(_AgentTestCase):
    """V13-AC-6 wiring evidence: entrypoint feeds the watch and nudges once."""

    PAUSE = 0.05

    def setUp(self):
        self.cfg = _cfg(silence_seconds=self.PAUSE)
        super().setUp()
        patcher = mock.patch.object(
            _AgentSession, "generate_reply", create=True
        )
        self.generate_reply = patcher.start()
        self.addCleanup(patcher.stop)

    @staticmethod
    def state(session, event, new_state):
        for handler in session.handlers[event]:
            handler(SimpleNamespace(new_state=new_state))

    def play(self, script):
        holder = {}

        async def go():
            await agent.entrypoint(_ctx(json.dumps({"level": "A1"})))
            session = _AgentSession.instances[-1]
            holder["session"] = session
            await script(session)

        asyncio.run(go())
        return holder["session"]

    def test_v13_ac_6_the_session_handlers_include_the_two_state_events(self):
        async def script(session):
            pass

        session = self.play(script)
        self.assertIn("agent_state_changed", session.handlers)
        self.assertIn("user_state_changed", session.handlers)
        self.assertIn("conversation_item_added", session.handlers)

    def test_v13_ac_6_a_silence_after_a_question_nudges_once(self):
        import silence_nudge

        async def script(session):
            self.state(session, "agent_state_changed", "speaking")
            self.emit(session, self.item("assistant", "Kako se zoveš?"))
            self.state(session, "agent_state_changed", "listening")
            self.state(session, "user_state_changed", "listening")
            await asyncio.sleep(self.PAUSE * 4)
            # the nudge reply asks a question too, but no second nudge follows
            self.state(session, "agent_state_changed", "speaking")
            self.emit(session, self.item("assistant", "Jesi li Ana ili Maja?"))
            self.state(session, "agent_state_changed", "listening")
            await asyncio.sleep(self.PAUSE * 4)

        self.play(script)
        self.generate_reply.assert_called_once_with(
            instructions=silence_nudge.nudge_instructions(self.PAUSE)
        )

    def test_v13_ac_6_the_learner_speaking_keeps_the_nudge_away(self):
        async def script(session):
            self.state(session, "agent_state_changed", "speaking")
            self.emit(session, self.item("assistant", "Kako se zoveš?"))
            self.state(session, "agent_state_changed", "listening")
            self.state(session, "user_state_changed", "speaking")
            await asyncio.sleep(self.PAUSE * 4)

        self.play(script)
        self.generate_reply.assert_not_called()

    def test_v13_ac_6_no_nudge_after_a_reply_without_a_question(self):
        async def script(session):
            self.state(session, "agent_state_changed", "speaking")
            self.emit(session, self.item("assistant", "Bravo! Tako je."))
            self.state(session, "agent_state_changed", "listening")
            await asyncio.sleep(self.PAUSE * 4)

        self.play(script)
        self.generate_reply.assert_not_called()


if __name__ == "__main__":
    unittest.main()
