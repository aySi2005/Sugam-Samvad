import pytest
from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient

from app.main import app
from app.services import meeting_workspace, session_manager, storage


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "workflow.sqlite")
    monkeypatch.setenv("DIPLOMAI_SYNC_UPDATES", "false")
    storage.initialize()
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


def account(client, name):
    data = client.post("/api/signup", json={"name": name, "email": f"{name}@example.test", "password": "test-session-password"}).json()
    return {"Authorization": "Bearer " + data["accessToken"]}


def receive(socket, message_type):
    for _ in range(10):
        event = socket.receive_json()
        if event["type"] == message_type:
            return event
    pytest.fail(f"Missing room message type {message_type}")


def test_guest_workspaces_can_interpret_review_and_host_without_accessing_other_workspaces(client):
    guest = client.post("/api/auth/guest")
    another = client.post("/api/auth/guest")
    assert guest.status_code == another.status_code == 201
    guest = guest.json()
    another = another.json()
    host_headers = {"Authorization": "Bearer " + guest["accessToken"]}
    other_headers = {"Authorization": "Bearer " + another["accessToken"]}
    account_headers = account(client, "workspace-check")

    with client.websocket_connect("/ws") as live_socket:
        live_socket.send_json({"type": "authenticate", "credential": guest["accessToken"]})
        assert receive(live_socket, "connection")
    assert client.post("/api/analysis/reviews", headers=host_headers, json={"transcript": "We expect action soon."}).status_code == 201
    assert client.get("/api/analysis/summary", headers=host_headers).json()["totalStatements"] == 1
    for headers in (other_headers, account_headers):
        assert client.get("/api/analysis/summary", headers=headers).json()["totalStatements"] == 0

    room = client.post("/api/interpretation-sessions", headers=host_headers, json={
        "title": "Guest-hosted room", "options": {"allow_guests": False, "external_processing": False},
    }).json()["session"]
    path = f"/api/interpretation-sessions/{room['sessionCode']}"
    member = {"participant_name": "Listener", "participant_language": "ar"}
    assert client.post(path + "/join", headers=other_headers, json=member).status_code == 403
    assert client.post(path + "/join", headers=account_headers, json=member).status_code == 200
    host = client.post(path + "/join", headers=host_headers, json=member).json()
    with client.websocket_connect(f"/ws/session/{room['sessionCode']}/{host['participant']['id']}") as room_socket:
        room_socket.send_json({"type": "authenticate", "credential": host["participantToken"]})
        assert receive(room_socket, "session_connected")
    assert client.get(path + "/minutes/draft", headers=other_headers).status_code == 403
    assert client.get(path + "/minutes/draft", headers=host_headers).status_code == 200

    account_room = client.post("/api/interpretation-sessions", headers=account_headers, json={"title": "Account room"}).json()["session"]
    old = (datetime.now(timezone.utc) - storage.GUEST_WORKSPACE_TTL - timedelta(minutes=1)).isoformat()
    with storage._connect() as connection:
        connection.execute("UPDATE users SET created_at = ? WHERE id = ?", (old, guest["id"]))
        connection.execute("UPDATE access_tokens SET expires_at = ? WHERE user_id = ?", (old, guest["id"]))
    storage.prune_guest_workspaces()
    assert client.get("/api/sessions", headers=host_headers).status_code == 401
    assert storage.get_interpretation_session(room["sessionCode"]) is None
    assert storage.get_interpretation_session(account_room["sessionCode"]) is not None


def test_room_corrections_minutes_and_access_controls(client):
    host = account(client, "host")
    other = account(client, "other")
    rooms = "/api/interpretation-sessions"
    created = client.post(rooms, headers=host, json={"title": "Review meeting", "options": {"external_processing": False}})
    assert created.status_code == 200
    room = created.json()["session"]
    code = room["sessionCode"]
    path = f"{rooms}/{code}"
    entries = [{"original": "We will send 15%.", "preferred": "נשלח 20%.", "source": "en", "target": "he"}]
    assert client.put(path + "/glossary", headers=host, json={"entries": entries, "reuse": True}).status_code == 200
    another_room = client.post(rooms, headers=host, json={"title": "Follow-up"}).json()["session"]
    assert meeting_workspace.room_state(another_room["id"])["glossary"] == entries
    guest = client.post(path + "/join", json={"participant_name": "Listener", "participant_language": "he"}).json()
    moderator = client.post(path + "/join", headers=host, json={"participant_name": "Host", "participant_language": "en"}).json()
    assert client.get(path + "/transcript").status_code == 403
    assert client.get(path + "/transcript", headers=other).status_code == 403

    def websocket(member):
        return client.websocket_connect(f"/ws/session/{code}/{member['participant']['id']}")

    with websocket(guest) as listener, websocket(moderator) as speaker:
        listener.send_json({"type": "authenticate", "credential": guest["participantToken"]})
        assert receive(listener, "session_connected")["history"] == []
        speaker.send_json({"type": "authenticate", "credential": moderator["participantToken"]})
        receive(speaker, "session_connected")
        speaker.send_json({"type": "interpretation", "transcript": "We will send 15%.", "sourceLanguage": "en"})
        message = receive(listener, "interpretation_received")
        assert message["translation"] == "נשלח 20%."
        assert message["comparison"]["addedNumbers"] == ["20%"]
        assert message["comparison"]["missingNumbers"] == ["15%"]
        statement_id = message["interpretationId"]
        correction = f"{path}/statements/{statement_id}/translation"
        change = {"language": "he", "text": "נשלח 15%.", "revision": 0}
        assert client.put(correction, headers=other, json=change).status_code == 403
        assert client.put(correction, headers=host, json=change).status_code == 200
        assert receive(listener, "interpretation_corrected")["translation"] == "נשלח 15%."
        assert client.put(correction, headers=host, json=change).status_code == 409
        transcript = client.get(path + "/transcript", headers=host).json()["transcript"]
        assert "נשלח 15%." in transcript and "נשלח 20%." not in transcript

        draft = client.get(path + "/minutes/draft", headers=host).json()["items"]
        assert draft[0]["statementId"] == statement_id
        assert draft[0]["category"] == "Action item"
        assert client.put(path + "/minutes", headers=host, json={"text": "Approved commitment of 15%."}).status_code == 200
        guest_header = {"X-Participant-Token": guest["participantToken"]}
        assert client.get(path + "/minutes", headers=guest_header).json()["minutes"]["text"] == "Approved commitment of 15%."

        options = {"recording": False, "external_processing": False, "transcript_access": "host"}
        assert client.put(path + "/options", headers=host, json=options).status_code == 200
        assert receive(listener, "room_settings")["history"] == []
        assert client.get(path + "/minutes", headers=guest_header).status_code == 403
        speaker.send_json({"type": "interpretation", "transcript": "We will send 15%.", "sourceLanguage": "en"})
        assert receive(listener, "interpretation_received")["saved"] is False
        assert len(storage.get_session_interpretations(room["id"])) == 1


def test_backend_errors_are_generic_and_account_history_requires_credentials(client, monkeypatch):
    host = account(client, "reviewer")
    user_id = storage.get_user_by_email("reviewer@example.test")["id"]
    session_id = storage.create_session("en", [], user_id)
    assert client.get("/api/sessions", headers=host).json()["sessions"][0]["id"] == session_id
    assert client.get(f"/api/sessions/{session_id}?user_id={user_id}").status_code == 401
    response = client.post("/api/interpretation-sessions", headers=host, json={"title": ["internal input"]})
    assert response.status_code == 422
    assert "internal input" not in response.text

    def failed(**_kwargs):
        raise RuntimeError("private-file-location")

    monkeypatch.setattr(session_manager, "create_session", failed)
    response = client.post("/api/interpretation-sessions", headers=host, json={"title": "Test room"})
    assert response.status_code == 500
    assert response.json() == {"detail": "The service is temporarily unavailable."}


def test_retention_removes_old_statements_and_published_minutes(client):
    host = account(client, "chair")
    room = client.post("/api/interpretation-sessions", headers=host, json={"title": "Meeting"}).json()["session"]
    path = "/api/interpretation-sessions/" + room["sessionCode"]
    member = client.post(path + "/join", headers=host, json={"participant_name": "Chair", "participant_language": "en"}).json()
    statement_id = storage.save_interpretation(room["id"], member["participant"]["id"], "en", "We agreed.", {})
    assert client.put(path + "/minutes", headers=host, json={"text": "We agreed."}).status_code == 200
    with storage._connect() as conn:
        conn.execute("UPDATE interpretations SET created_at = ? WHERE id = ?", ("2020-01-01T00:00:00+00:00", statement_id))
    assert client.put(path + "/options", headers=host, json={"retention_hours": 24}).status_code == 200
    assert storage.get_session_interpretations(room["id"]) == []
    assert client.get(path + "/minutes", headers=host).json()["minutes"] is None


def test_live_socket_saves_transcripts_under_the_authenticated_account(client):
    host = account(client, "interpreter")
    with client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "authenticate", "credential": host["Authorization"].removeprefix("Bearer ")})
        assert receive(socket, "connection")["type"] == "connection"
        socket.send_json({"type": "SESSION_START", "source_language": "en", "target_languages": ["Hebrew"]})
        socket.send_json({"type": "STOP_RECORDING"})
        receive(socket, "recording_stopped")
    sessions = client.get("/api/sessions", headers=host).json()["sessions"]
    assert len(sessions) == 1
    assert sessions[0]["targetLanguages"] == ["Hebrew"]
