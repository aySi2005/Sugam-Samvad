from app.services import translation


def test_google_rate_limit_uses_mymemory_translation(monkeypatch):
    calls = []

    class RateLimitedGoogle:
        def __init__(self, **kwargs):
            calls.append(("google", kwargs))

        def translate(self, _text):
            raise RuntimeError("429 too many requests")

    class SuccessfulMyMemory:
        def __init__(self, **kwargs):
            calls.append(("mymemory", kwargs))

        def translate(self, _text):
            return "こんにちは、元気ですか？"

    monkeypatch.setattr(translation, "GoogleTranslator", RateLimitedGoogle)
    monkeypatch.setattr(translation, "MyMemoryTranslator", SuccessfulMyMemory)
    monkeypatch.setattr(translation.time, "sleep", lambda _seconds: None)

    result = translation.translate_text("नमस्ते, आप कैसे हैं?", "Japanese", "hi")

    assert result == "こんにちは、元気ですか？"
    assert calls[-1] == (
        "mymemory",
        {"source": "hindi", "target": "japanese"},
    )


def test_translation_failure_does_not_return_source_as_translation(monkeypatch):
    class FailedProvider:
        def __init__(self, **_kwargs):
            pass

        def translate(self, _text):
            raise RuntimeError("provider unavailable")

    monkeypatch.setattr(translation, "GoogleTranslator", FailedProvider)
    monkeypatch.setattr(translation, "MyMemoryTranslator", FailedProvider)

    result = translation.translate_text("Hello there", "Hindi", "en")

    assert result == ""