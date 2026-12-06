import asyncio
import json
import struct

import pytest

from app.services import storage
from app.services import websocket_handlers


class FakeWebSocket:
    def __init__(self, messages, events=None):
        self.messages = list(messages)
        self.sent = []
        self.events = events

    async def accept(self):
        pass

    async def send_json(self, payload):
        self.sent.append(payload)
        if (
            payload.get("type") in {"recording_paused", "recording_stopped"}
            and self.events is not None
        ):
            self.events.append("acknowledged")

    async def receive(self):
        await asyncio.sleep(0)
        return self.messages.pop(0)


@pytest.mark.parametrize(
    ("control_type", "ack_type"),
    [
        ("PAUSE_RECORDING", "recording_paused"),
        ("STOP_RECORDING", "recording_stopped"),
    ],
)
def test_recording_control_finishes_speech_and_saves_before_translation(
    monkeypatch,
    control_type,
    ack_type,
):
    events = []
    monkeypatch.setattr(websocket_handlers.storage, "create_session", lambda *_args: 42)
    monkeypatch.setattr(
        websocket_handlers.storage,
        "get_session",
        lambda *_args: {
            "id": 42,
            "sourceLanguage": "en",
            "targetLanguages": ["English"],
            "segments": [
                {
                    "id": 1,
                    "transcript": "Final sentence",
                    "translations": {},
                    "createdAt": "2026-12-05T12:00:00+00:00",
                }
            ],
        },
    )
    monkeypatch.setattr(
        websocket_handlers.storage,
        "save_segment",
        lambda *_args: events.append("saved"),
    )

    async def fake_transcribe_pcm(*_args, **kwargs):
        events.append("transcribed")
        if kwargs.get("with_metadata"):
            return {
                "text": "Final sentence",
                "language": "en",
                "language_probability": 0.99,
            }
        return "Final sentence"

    async def fake_translate_languages(*_args, **_kwargs):
        events.append("translated")
        return {"English": "Final sentence"}

    def fake_detect_risk(_text):
        events.append("analyzed")
        return {
            "risk_level": "low",
            "risk_score": 0,
            "risk_categories": [],
            "ambiguity": False,
            "ambiguous_terms": [],
            "uncertainty": False,
            "attribution_risk": False,
            "escalatory_language": False,
        }

    monkeypatch.setattr(websocket_handlers, "transcribe_pcm", fake_transcribe_pcm)
    monkeypatch.setattr(websocket_handlers, "translate_languages", fake_translate_languages)
    monkeypatch.setattr(websocket_handlers, "detect_risk", fake_detect_risk)
    monkeypatch.setattr(
        websocket_handlers,
        "create_transcript_pdf",
        lambda **_kwargs: events.append("pdf_created") or b"%PDF-test",
    )
    monkeypatch.setattr(
        websocket_handlers.storage,
        "save_meeting_transcript",
        lambda **_kwargs: events.append("meeting_saved") or 99,
    )

    speech_frame = struct.pack("<512h", *([8192] * 512))
    socket = FakeWebSocket(
        [
            {
                "type": "websocket.receive",
                "text": json.dumps(
                    {
                        "type": "SESSION_START",
                        "user_id": 7,
                        "source_language": "en",
                        "target_languages": ["English"],
                    }
                ),
            },
            {"type": "websocket.receive", "bytes": speech_frame},
            {"type": "websocket.receive", "bytes": speech_frame},
            {
                "type": "websocket.receive",
                "text": json.dumps({"type": control_type}),
            },
            {"type": "websocket.disconnect", "code": 1000},
        ],
        events=events,
    )

    asyncio.run(websocket_handlers.build_websocket_endpoint(None)(socket, 7))

    message_types = [message.get("type") for message in socket.sent]
    assert "final_transcript" in message_types
    assert "risk_analysis" in message_types
    assert ack_type in message_types
    assert events.index("analyzed") < events.index("saved")
    assert events.index("saved") < events.index("translated")
    assert message_types.index("risk_analysis") < message_types.index(ack_type)
    if control_type == "STOP_RECORDING":
        assert events.index("pdf_created") < events.index("meeting_saved")
        assert events.index("meeting_saved") < events.index("acknowledged")
        assert message_types.index(ack_type) > 0
    else:
        assert "pdf_created" not in events
        assert "meeting_saved" not in events


def test_session_history_includes_saved_transcript_segments(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "sessions.sqlite")
    storage.initialize()

    session_id = storage.create_session("en", ["Hindi"], user_id=7)
    storage.save_segment(session_id, "Final sentence", {"Hindi": "अनुवाद"})

    sessions = storage.get_sessions_by_user(7)

    assert sessions[0]["segments"] == [
        {
            "id": 1,
            "transcript": "Final sentence",
            "translations": {"Hindi": "अनुवाद"},
                "riskAnalysis": None,
            "createdAt": sessions[0]["segments"][0]["createdAt"],
        }
    ]


def test_silence_auto_finalizes_without_pause_or_stop(monkeypatch):
    events = []
    monkeypatch.setattr(websocket_handlers.storage, "create_session", lambda *_args: 42)
    monkeypatch.setattr(
        websocket_handlers.storage,
        "save_segment",
        lambda *_args: events.append("saved"),
    )

    async def fake_transcribe_pcm(*_args, **kwargs):
        if kwargs.get("with_metadata"):
            return {
                "text": "Automatically finalized speech",
                "language": "en",
                "language_probability": 0.99,
            }
        return "Automatically finalized speech"

    async def fake_translate_languages(*_args, **_kwargs):
        return {"English": "Automatically finalized speech"}

    def fake_detect_risk(_text):
        events.append("analyzed")
        return {
            "risk_level": "low",
            "risk_score": 0,
            "risk_categories": [],
            "ambiguity": False,
            "ambiguous_terms": [],
            "uncertainty": False,
            "attribution_risk": False,
            "escalatory_language": False,
        }

    monkeypatch.setattr(websocket_handlers, "transcribe_pcm", fake_transcribe_pcm)
    monkeypatch.setattr(websocket_handlers, "translate_languages", fake_translate_languages)
    monkeypatch.setattr(websocket_handlers, "detect_risk", fake_detect_risk)

    speech_frame = struct.pack("<512h", *([8192] * 512))
    socket = FakeWebSocket(
        [
            {
                "type": "websocket.receive",
                "text": json.dumps(
                    {
                        "type": "SESSION_START",
                        "user_id": 7,
                        "source_language": "en",
                        "target_languages": ["English"],
                    }
                ),
            },
            {"type": "websocket.receive", "bytes": speech_frame},
            {"type": "websocket.receive", "bytes": speech_frame},
            *(
                {"type": "websocket.receive", "bytes": bytes(1024)}
                for _ in range(24)
            ),
            {"type": "websocket.disconnect", "code": 1000},
        ]
    )

    asyncio.run(websocket_handlers.build_websocket_endpoint(None)(socket, 7))

    message_types = [message.get("type") for message in socket.sent]
    assert "final_transcript" in message_types
    assert "risk_analysis" in message_types
    assert not {"recording_paused", "recording_stopped"}.intersection(message_types)
    assert events.index("analyzed") < events.index("saved")
