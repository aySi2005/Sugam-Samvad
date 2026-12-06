import asyncio
import json

from fastapi import WebSocketDisconnect
import pytest

from app.services import meeting_workspace, session_websocket


@pytest.fixture(autouse=True)
def room_settings(monkeypatch):
    monkeypatch.setattr(meeting_workspace, "room_state", lambda _id: {
        "options": meeting_workspace.ROOM_DEFAULTS, "glossary": [], "active": True,
    })
    monkeypatch.setattr(meeting_workspace, "prune_expired", lambda _id: None)


class FakeWebSocket:
    def __init__(self, message=None):
        self.message = message
        self.sent = []
        self.accepted = False
        self.closed = False

    async def accept(self):
        self.accepted = True

    async def close(self, **_kwargs):
        self.closed = True

    async def send_json(self, message):
        self.sent.append(message)

    async def receive_text(self):
        if self.message is not None:
            message = self.message
            self.message = None
            return json.dumps(message)
        raise WebSocketDisconnect(code=1000)


def test_interpretation_is_translated_and_delivered_once(monkeypatch):
    manager = session_websocket.SessionConnectionManager()
    monkeypatch.setattr(session_websocket, "connection_manager", manager)
    monkeypatch.setattr(
        session_websocket.storage,
        "get_interpretation_session",
        lambda _code: {"id": 12, "title": "Test room"},
    )
    monkeypatch.setattr(
        session_websocket.storage,
        "get_session_interpretations",
        lambda _session_id: [],
    )
    monkeypatch.setattr(
        session_websocket.storage,
        "get_session_participants",
        lambda _session_id: [
            {"id": 1, "participantLanguage": "en"},
            {"id": 2, "participantLanguage": "en"},
        ],
    )
    saved_interpretation = {}

    def save_interpretation(**kwargs):
        saved_interpretation.update(kwargs)
        return 37

    monkeypatch.setattr(session_websocket.storage, "save_interpretation", save_interpretation)
    translated_inputs = []

    async def fake_translate_for_session(text, source_language, session_id):
        translated_inputs.append((text, source_language, session_id))
        return {
            "English": "name alias",
            "en": "canonical translation",
            "Hindi": "नमस्ते",
        }

    monkeypatch.setattr(session_websocket, "translate_for_session", fake_translate_for_session)

    sender = FakeWebSocket(
        {
            "type": "interpretation",
            "transcript": "Hello there",
            "sourceLanguage": "en",
            "translations": {"English": "untrusted client fallback"},
        }
    )
    receiver = FakeWebSocket()
    participant_info = {"id": 1, "name": "Sender", "language": "en"}

    async def run_session():
        await manager.connect(
            12,
            2,
            receiver,
            {"id": 2, "name": "Receiver", "language": "en"},
        )
        await session_websocket.handle_session_websocket(
            websocket=sender,
            session_code="SS-TEST12",
            participant_id=1,
            participant_info=participant_info,
            vad_model=None,
        )

    asyncio.run(run_session())

    received_messages = [
        message
        for message in receiver.sent
        if message.get("type") == "interpretation_received"
    ]
    assert translated_inputs == [("Hello there", "en", 12)]
    assert len(received_messages) == 1
    assert received_messages[0]["translation"] == "canonical translation"
    assert set(saved_interpretation["translations"]) == {"en", "hi"}


def test_translate_for_session_uses_active_target_languages(monkeypatch):
    manager = session_websocket.SessionConnectionManager()
    manager.active_connections[12] = {1: object(), 2: object()}
    manager.participant_map = {
        1: (12, {"name": "Sender", "language": "en"}),
        2: (12, {"name": "Listener", "language": "hi"}),
    }
    monkeypatch.setattr(session_websocket, "connection_manager", manager)
    translated_targets = []

    def fake_translate(text, target_language, source_language):
        translated_targets.append(target_language)
        return f"{target_language}: {text}"

    monkeypatch.setattr(session_websocket, "translate_text", fake_translate)
    result = asyncio.run(session_websocket.translate_for_session("Hello", "en", 12))

    assert result == {"en": "Hello", "hi": "Hindi: Hello"}
    assert translated_targets == ["Hindi"]


def test_failed_translation_does_not_send_original_as_target_language(monkeypatch):
    manager = session_websocket.SessionConnectionManager()
    monkeypatch.setattr(session_websocket, "connection_manager", manager)
    monkeypatch.setattr(
        session_websocket.storage,
        "get_interpretation_session",
        lambda _code: {"id": 12, "title": "Test room"},
    )
    monkeypatch.setattr(
        session_websocket.storage,
        "get_session_interpretations",
        lambda _session_id: [],
    )
    monkeypatch.setattr(
        session_websocket.storage,
        "get_session_participants",
        lambda _session_id: [
            {"id": 1, "participantLanguage": "en"},
            {"id": 2, "participantLanguage": "hi"},
        ],
    )
    monkeypatch.setattr(
        session_websocket.storage,
        "save_interpretation",
        lambda **_kwargs: 38,
    )

    async def unavailable_translation(_text, source_language, _session_id):
        return {source_language: "Original English text", "hi": ""}

    monkeypatch.setattr(session_websocket, "translate_for_session", unavailable_translation)
    sender = FakeWebSocket(
        {
            "type": "interpretation",
            "transcript": "Original English text",
            "sourceLanguage": "en",
        }
    )
    receiver = FakeWebSocket()

    async def run_session():
        await manager.connect(12, 2, receiver, {"id": 2, "name": "Receiver", "language": "hi"})
        await session_websocket.handle_session_websocket(
            websocket=sender,
            session_code="SS-TEST12",
            participant_id=1,
            participant_info={"id": 1, "name": "Sender", "language": "en"},
            vad_model=None,
        )

    asyncio.run(run_session())

    received = [message for message in receiver.sent if message.get("type") == "interpretation_received"]
    unavailable = [message for message in receiver.sent if message.get("type") == "translation_unavailable"]
    assert received == []
    assert len(unavailable) == 1
    assert unavailable[0]["targetLanguage"] == "hi"


def test_stale_socket_cleanup_does_not_remove_replacement():
    manager = session_websocket.SessionConnectionManager()
    old_socket = FakeWebSocket()
    new_socket = FakeWebSocket()
    participant_info = {"id": 1, "name": "Participant", "language": "en"}

    async def connect_sockets():
        await manager.connect(12, 1, old_socket, participant_info)
        await manager.connect(12, 1, new_socket, participant_info)

    asyncio.run(connect_sockets())

    assert old_socket.closed
    assert manager.disconnect(1, old_socket) is False
    assert manager.active_connections[12][1] is new_socket
    assert manager.disconnect(1, new_socket) is True
