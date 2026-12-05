from app.services import storage
from app.services.transcript_pdf import create_transcript_pdf


def test_meeting_transcript_and_multilingual_pdf_are_saved_and_retrievable(
    monkeypatch,
    tmp_path,
):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "meetings.sqlite")
    storage.initialize()

    user_id = 7
    session_id = storage.create_session("hi", ["English"], user_id)
    storage.save_segment(session_id, "नमस्ते", {"English": "Hello"})
    segments = [
        {
            "id": 1,
            "transcript": "नमस्ते",
            "translations": {"English": "Hello"},
            "createdAt": "2026-12-05T12:00:00+00:00",
        }
    ]
    pdf_bytes = create_transcript_pdf(
        title="Hindi meeting",
        source_language="hi",
        target_languages=["English"],
        segments=segments,
        created_at="2026-12-05T12:00:00+00:00",
        duration_seconds=15,
    )

    assert pdf_bytes.startswith(b"%PDF-")

    meeting_id = storage.save_meeting_transcript(
        user_id=user_id,
        session_id=session_id,
        title="Hindi meeting",
        source_language="hi",
        target_languages=["English"],
        segments=segments,
        duration_seconds=15,
        pdf_data=pdf_bytes,
    )
    updated_meeting_id = storage.save_meeting_transcript(
        user_id=user_id,
        session_id=session_id,
        title="Hindi meeting",
        source_language="hi",
        target_languages=["English"],
        segments=segments,
        duration_seconds=15,
        pdf_data=b"%PDF-updated",
    )

    sessions = storage.get_sessions_by_user(user_id)
    stored_pdf = storage.get_meeting_transcript_pdf(session_id, user_id)

    assert updated_meeting_id == meeting_id
    assert sessions[0]["meetingTranscriptId"] == meeting_id
    assert sessions[0]["pdfAvailable"] is True
    assert sessions[0]["segments"][0]["transcript"] == "नमस्ते"
    assert sessions[0]["segments"][0]["translations"] == {"English": "Hello"}
    assert stored_pdf == b"%PDF-updated"
    assert storage.get_meeting_transcript_pdf(session_id, 999) is None