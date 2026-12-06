import asyncio
from types import SimpleNamespace

import pytest

from app.services import transcription, translation
from app.services.audio_pipeline import LANGUAGES, translate_languages
from app.services.languages import LANGUAGE_NAMES
from app.services.session_websocket import SessionConnectionManager
from app.services.websocket_handlers import ALLOWED_SOURCE_LANGUAGES


def test_language_count_is_10():
    assert len(LANGUAGES) == 10
    assert LANGUAGES == [
        "English",
        "Hindi",
        "French",
        "Arabic",
        "Spanish",
        "Russian",
        "Italian",
        "Japanese",
        "German",
        "Hebrew",
    ]


@pytest.mark.parametrize("source_code", LANGUAGE_NAMES)
def test_translate_languages_routes_to_every_target(monkeypatch, source_code):
    class Google:
        def __init__(self, *, source, target):
            self.source = source
            self.target = target

        def translate(self, _text):
            return f"{self.source} to {self.target}"

    monkeypatch.setattr(translation, "GoogleTranslator", Google)
    text = "Sample meeting transcript"
    translations = asyncio.run(
        translate_languages(text, source_code)
    )
    google_source = "iw" if source_code == "he" else source_code
    assert translations == {
        name: text if code == source_code else f"{google_source} to {'iw' if code == 'he' else code}"
        for code, name in LANGUAGE_NAMES.items()
    }


@pytest.mark.parametrize("code", LANGUAGE_NAMES)
def test_remote_transcription_handles_manual_and_auto_language(monkeypatch, tmp_path, code):
    audio_path = tmp_path / "test.wav"
    audio_path.write_bytes(b"test audio")
    name = LANGUAGE_NAMES[code]

    def transcribe(*, model, language, response_format, file):
        assert model == "whisper-large-v3-turbo"
        assert language in (code, None)
        assert response_format == "verbose_json"
        assert file[1].read() == b"test audio"
        return SimpleNamespace(text=f"Sample transcript in {name}", language=name.lower())

    client = SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=transcribe)))
    monkeypatch.setattr(transcription, "_groq_client", client)
    monkeypatch.setattr(transcription, "_model", None)

    assert code in ALLOWED_SOURCE_LANGUAGES
    assert SessionConnectionManager.languages_match(name, code)
    for source in (code, "auto"):
        result = transcription.transcribe_audio(audio_path, with_metadata=True, language=source)
        assert result["language"] == code
        assert result["text"] == f"Sample transcript in {name}"


def test_legacy_hebrew_code_routes_like_hebrew():
    assert SessionConnectionManager.languages_match("iw", "he")
    assert SessionConnectionManager.normalize_translations({"iw": "ישן", "he": "שלום"}) == {
        "he": "שלום",
    }
