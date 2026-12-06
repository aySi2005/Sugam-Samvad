import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
import json
import logging
import os
import sys
from typing import Literal

from fastapi import FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.services import diplomatic_updates, meeting_workspace, session_manager, session_websocket, storage
from app.services.languages import LANGUAGE_NAMES
from app.services.risk_detector import detect_risk
from app.services.websocket_handlers import build_websocket_endpoint

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="replace")

logger = logging.getLogger(__name__)


async def _maintenance():
    while True:
        try:
            await asyncio.to_thread(storage.prune_guest_workspaces)
            await asyncio.to_thread(meeting_workspace.prune_expired)
        except Exception:
            logger.exception("Background maintenance failed")
        await asyncio.sleep(300)


def _news_sync_enabled() -> bool:
    return os.getenv("DIPLOMAI_SYNC_UPDATES", "true").lower() not in {"false", "0", "no"}


async def _refresh_announcements():
    while True:
        try:
            await asyncio.to_thread(diplomatic_updates.refresh_if_stale)
        except Exception:
            logger.exception("Announcement refresh failed")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    diplomatic_updates.load_official_archive()
    tasks = [asyncio.create_task(_maintenance())]
    if _news_sync_enabled():
        tasks.append(asyncio.create_task(_refresh_announcements()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(title="DiplomAI", lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def validation_error(_request, _error):
    return JSONResponse({"detail": "Check the information you entered."}, status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_error(_request, error):
    if error.status_code >= 500:
        return JSONResponse({"detail": "The service is temporarily unavailable."}, status_code=error.status_code)
    return JSONResponse({"detail": error.detail}, status_code=error.status_code, headers=error.headers)


@app.exception_handler(Exception)
async def unexpected_error(_request, error):
    logger.error("Unhandled request failure", exc_info=error)
    return JSONResponse({"detail": "The service is temporarily unavailable."}, status_code=500,
                        headers={"Cache-Control": "no-store"})


@app.middleware("http")
async def private_responses(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


default_origins = [
    "https://sugam-samvad.vercel.app",
    "https://www.sugam-samvad.vercel.app",
    "https://sugam-samvad-1.onrender.com",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
default_origins.extend(origin.strip() for origin in os.getenv("ALLOWED_ORIGINS", "").split(",") if origin.strip())
app.add_middleware(CORSMiddleware, allow_origins=default_origins, allow_methods=["*"], allow_headers=["*"])

storage.initialize()
VAD_MODEL = None


@app.get("/")
async def root():
    return {"message": "DiplomAI backend is running"}


@app.get("/health")
async def health():
    return {"status": "healthy", "vad": "silero"}


@app.get("/api/diplomatic-updates/homepage")
async def get_diplomatic_homepage():
    return {"sections": storage.get_homepage_sections(), "sync": _announcements_sync_state()}


def _announcements_sync_state():
    return {**diplomatic_updates.sync_state(), "enabled": _news_sync_enabled()}


@app.post("/api/diplomatic-updates/refresh")
async def refresh_diplomatic_updates():
    if _news_sync_enabled():
        await asyncio.to_thread(diplomatic_updates.refresh_if_stale, manual=True)
    return {"sync": _announcements_sync_state()}


@app.get("/api/diplomatic-updates")
async def list_diplomatic_updates(
    query: str = Query(default="", max_length=160),
    category: str = "",
    country: str = "",
    source_section: str = "",
    page: int = Query(default=1, ge=1, le=100000),
    page_size: int = Query(default=20, ge=1, le=50),
):
    result = storage.get_diplomatic_updates(query, category, country, source_section, page, page_size)
    result["sync"] = _announcements_sync_state()
    return result


@app.get("/api/diplomatic-updates/{update_id}")
async def get_diplomatic_update_details(update_id: int):
    update = storage.get_diplomatic_update(update_id)
    if update is None:
        raise HTTPException(status_code=404, detail="Update not found.")
    return update


def _bearer_token(authorization: str | None) -> str:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not 1 <= len(token) <= 128:
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    return token


def _analyst_identity(authorization: str | None) -> dict:
    identity = storage.get_access_token_identity(_bearer_token(authorization))
    if identity is None:
        raise HTTPException(status_code=401, detail="Your workspace has expired.")
    return identity


def _require_analyst(authorization: str | None) -> int:
    return _analyst_identity(authorization)["id"]


@app.get("/api/analysis/summary")
async def get_analysis_summary(authorization: str | None = Header(default=None)):
    user_id = _require_analyst(authorization)
    await asyncio.to_thread(meeting_workspace.prune_expired)
    return await asyncio.to_thread(storage.get_analysis_summary, user_id)


class StatementReview(BaseModel):
    transcript: str = Field(min_length=1, max_length=5000)
    source_language: str = "en"
    translated_text: str = Field(default="", max_length=5000)
    target_language: str = "en"
    participants: str = Field(default="", max_length=500)
    relationship: str = Field(default="", max_length=700)
    prior_statements: str = Field(default="", max_length=1000)


@app.post("/api/analysis/reviews", status_code=201)
async def create_analysis_review(statement: StatementReview, authorization: str | None = Header(default=None)):
    user_id = _require_analyst(authorization)
    transcript = statement.transcript.strip()
    if not transcript:
        raise HTTPException(status_code=422, detail="Enter an original statement.")
    if any(code not in LANGUAGE_NAMES for code in (statement.source_language, statement.target_language)):
        raise HTTPException(status_code=422, detail="Choose a supported language.")
    translated = statement.translated_text.strip()
    translations = {LANGUAGE_NAMES[statement.target_language]: translated} if translated else {}
    context = {
        "participants": statement.participants.strip(),
        "relationship": statement.relationship.strip(),
        "prior_statements": statement.prior_statements.strip(),
    }
    review_id = storage.save_analysis_review(
        user_id, transcript, translations, detect_risk(transcript), statement.source_language, context,
    )
    return {"id": review_id, "origin": "review"}


@app.delete("/api/auth/session", status_code=204)
async def sign_out(authorization: str | None = Header(default=None)):
    storage.revoke_access_token(_bearer_token(authorization))
    return Response(status_code=204)


@app.post("/api/auth/guest", status_code=201)
async def start_guest_workspace():
    return await asyncio.to_thread(storage.create_guest_workspace)


class AccountSignIn(BaseModel):
    email: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class AccountSignUp(AccountSignIn):
    name: str = Field(min_length=1, max_length=120)


@app.post("/api/login")
async def login(payload: AccountSignIn):
    user = await asyncio.to_thread(storage.authenticate_user, payload.email, payload.password)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    return {"message": "Login successful", "user": user, "accessToken": storage.create_access_token(user["id"])}


@app.post("/api/signup")
async def signup(payload: AccountSignUp):
    if len(payload.password) < 6 or not payload.name.strip() or not payload.email.strip():
        raise HTTPException(status_code=400, detail="Check your account information.")
    user = await asyncio.to_thread(storage.create_user, payload.name, payload.email, payload.password)
    if user is None:
        raise HTTPException(status_code=409, detail="Unable to create this account.")
    return {"message": "User created successfully", "user": user, "accessToken": storage.create_access_token(user["id"])}


@app.get("/api/sessions")
async def get_sessions(authorization: str | None = Header(default=None)):
    return {"sessions": storage.get_sessions_by_user(_require_analyst(authorization))}


@app.get("/api/sessions/{session_id}/pdf")
async def download_meeting_transcript_pdf(session_id: int, authorization: str | None = Header(default=None)):
    pdf_data = storage.get_meeting_transcript_pdf(session_id, _require_analyst(authorization))
    if pdf_data is None:
        raise HTTPException(status_code=404, detail="Meeting PDF unavailable.")
    return Response(
        content=pdf_data, media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="meeting-{session_id}.pdf"'},
    )


@app.get("/api/admin/status")
async def admin_status(authorization: str | None = Header(default=None)):
    import secrets
    secret = os.getenv("ADMIN_SECRET")
    if not secret or not secrets.compare_digest(_bearer_token(authorization), secret):
        raise HTTPException(status_code=403, detail="Admin access is unavailable.")
    return {"status": "authorized", "role": "admin"}


@app.get("/api/sessions/{session_id}")
async def get_session_details(session_id: int, authorization: str | None = Header(default=None)):
    session = storage.get_session(session_id, _require_analyst(authorization))
    if session is None:
        raise HTTPException(status_code=404, detail="Session unavailable.")
    return session



# Participant credentials are issued on join and sent in the first WebSocket message.
class RoomOptions(BaseModel):
    recording: bool = True
    external_processing: bool = True
    allow_guests: bool = True
    transcript_access: Literal["participants", "host"] = "participants"
    retention_hours: Literal[0, 24, 168, 720] = 0


class RoomCreate(BaseModel):
    title: str = Field(min_length=1, max_length=150)
    description: str | None = Field(default=None, max_length=1000)
    options: RoomOptions = Field(default_factory=RoomOptions)


class RoomJoin(BaseModel):
    participant_name: str = Field(min_length=1, max_length=100)
    participant_language: str


class GlossaryEntry(BaseModel):
    original: str = Field(min_length=1, max_length=120)
    preferred: str = Field(min_length=1, max_length=120)
    source: str
    target: str


class GlossaryUpdate(BaseModel):
    entries: list[GlossaryEntry] = Field(max_length=80)
    reuse: bool = False


class TranslationCorrection(BaseModel):
    language: str
    text: str = Field(min_length=1, max_length=5000)
    revision: int = Field(ge=0)


class ApprovedMinutes(BaseModel):
    text: str = Field(min_length=1, max_length=12000)


def _room_by_code(session_code: str) -> dict:
    room = storage.get_interpretation_session(session_code.strip().upper())
    if room is None:
        raise HTTPException(status_code=404, detail="Room unavailable.")
    return room


def _room_host(session_code: str, authorization: str | None) -> tuple[dict, int]:
    user_id = _require_analyst(authorization)
    room = _room_by_code(session_code)
    if room["creatorUserId"] != user_id:
        raise HTTPException(status_code=403, detail="Host access is required.")
    return room, user_id


def _room_member(session_code: str, authorization: str | None, participant_token: str | None, *, transcript=False) -> tuple[dict, bool]:
    room = _room_by_code(session_code)
    user_id = _require_analyst(authorization) if authorization else None
    is_host = user_id is not None and user_id == room["creatorUserId"]
    if not is_host:
        member = meeting_workspace.participant_for_token(room["id"], participant_token)
        options = meeting_workspace.room_state(room["id"])["options"]
        if (
            not member
            or not meeting_workspace.member_allowed(member, options)
            or (transcript and options["transcript_access"] == "host")
        ):
            raise HTTPException(status_code=403, detail="Room access is required.")
    return room, is_host


@app.post("/api/interpretation-sessions")
async def create_interpretation_session(payload: RoomCreate, authorization: str | None = Header(default=None)):
    user_id = _require_analyst(authorization)
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="A room title is required.")
    room = session_manager.create_session(
        title=title, description=payload.description, creator_user_id=user_id,
        room_options=payload.options.model_dump(),
    )
    return {"session": room}


@app.post("/api/interpretation-sessions/{session_code}/join")
async def join_interpretation_session(session_code: str, payload: RoomJoin, authorization: str | None = Header(default=None)):
    room = _room_by_code(session_code)
    options = meeting_workspace.room_state(room["id"])["options"]
    identity = _analyst_identity(authorization) if authorization else None
    user_id = identity["id"] if identity else None
    if not room["isActive"]:
        raise HTTPException(status_code=404, detail="Room unavailable.")
    is_guest = identity is None or identity["role"] == "guest"
    if not options["allow_guests"] and is_guest and (user_id is None or user_id != room["creatorUserId"]):
        raise HTTPException(status_code=403, detail="Sign in to join this room.")
    name = payload.participant_name.strip()
    language = payload.participant_language.strip().lower()
    if not name or (language != "auto" and language not in LANGUAGE_NAMES):
        raise HTTPException(status_code=400, detail="Choose a supported language and enter a participant name.")
    result = session_manager.join_session(room["sessionCode"], name, language, user_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Room unavailable.")
    return result


@app.get("/api/interpretation-sessions/{session_code}")
async def get_interpretation_session(
    session_code: str, authorization: str | None = Header(default=None), x_participant_token: str | None = Header(default=None),
):
    room, _ = _room_member(session_code, authorization, x_participant_token)
    return room


@app.get("/api/interpretation-sessions/{session_code}/participants")
async def get_session_participants(
    session_code: str, authorization: str | None = Header(default=None), x_participant_token: str | None = Header(default=None),
):
    room, _ = _room_member(session_code, authorization, x_participant_token)
    participants = storage.get_session_participants(room["id"])
    return {"sessionCode": room["sessionCode"], "participants": participants, "participantCount": len(participants)}


@app.get("/api/interpretation-sessions/{session_code}/summary")
async def get_session_summary(
    session_code: str, authorization: str | None = Header(default=None), x_participant_token: str | None = Header(default=None),
):
    room, _ = _room_member(session_code, authorization, x_participant_token, transcript=True)
    meeting_workspace.prune_expired(room["id"])
    return session_manager.get_session_summary(room["id"])


@app.get("/api/interpretation-sessions/{session_code}/transcript")
async def get_session_transcript(
    session_code: str, authorization: str | None = Header(default=None), x_participant_token: str | None = Header(default=None),
):
    room, _ = _room_member(session_code, authorization, x_participant_token, transcript=True)
    meeting_workspace.prune_expired(room["id"])
    return {"sessionCode": room["sessionCode"], "transcript": session_manager.export_session_transcript(room["id"])}


@app.put("/api/interpretation-sessions/{session_code}/options")
async def update_room_options(session_code: str, payload: RoomOptions, authorization: str | None = Header(default=None)):
    room, host_id = _room_host(session_code, authorization)
    meeting_workspace.set_options(room["id"], payload.model_dump())
    state = meeting_workspace.room_state(room["id"])
    await session_websocket.publish_room_state(room["id"], state, refresh_history=True, host_id=host_id)
    return state


@app.put("/api/interpretation-sessions/{session_code}/glossary")
async def update_room_glossary(session_code: str, payload: GlossaryUpdate, authorization: str | None = Header(default=None)):
    room, host_id = _room_host(session_code, authorization)
    entries = []
    keys = set()
    for entry in payload.entries:
        original, preferred = entry.original.strip(), entry.preferred.strip()
        key = (entry.source, entry.target, original.casefold())
        if (
            not original or not preferred or entry.source == entry.target
            or entry.source not in LANGUAGE_NAMES or entry.target not in LANGUAGE_NAMES or key in keys
        ):
            raise HTTPException(status_code=422, detail="Check the glossary terms and languages.")
        entries.append({**entry.model_dump(), "original": original, "preferred": preferred})
        keys.add(key)
    meeting_workspace.set_glossary(room["id"], host_id, entries, payload.reuse)
    state = meeting_workspace.room_state(room["id"])
    await session_websocket.publish_room_state(room["id"], state)
    return state


@app.get("/api/interpretation-sessions/{session_code}/statements/{statement_id}/translation")
async def get_translation_revision(session_code: str, statement_id: int, authorization: str | None = Header(default=None)):
    room, _ = _room_host(session_code, authorization)
    meeting_workspace.prune_expired(room["id"])
    statement = meeting_workspace.translation_revision(room["id"], statement_id)
    if statement is None:
        raise HTTPException(status_code=404, detail="Statement unavailable.")
    return statement


@app.put("/api/interpretation-sessions/{session_code}/statements/{statement_id}/translation")
async def correct_translation(
    session_code: str, statement_id: int, payload: TranslationCorrection, authorization: str | None = Header(default=None),
):
    room, host_id = _room_host(session_code, authorization)
    if payload.language not in LANGUAGE_NAMES or not payload.text.strip():
        raise HTTPException(status_code=422, detail="Choose a language and enter a correction.")
    meeting_workspace.prune_expired(room["id"])
    try:
        updated = meeting_workspace.edit_translation(room["id"], statement_id, payload.language, payload.text.strip(), payload.revision)
    except ValueError:
        raise HTTPException(status_code=409, detail="The statement has changed.") from None
    if updated is None:
        raise HTTPException(status_code=404, detail="This translation is unavailable.")
    await session_websocket.publish_correction(room["id"], updated, host_id)
    return updated


@app.get("/api/interpretation-sessions/{session_code}/minutes/draft")
async def draft_minutes(session_code: str, authorization: str | None = Header(default=None)):
    room, _ = _room_host(session_code, authorization)
    meeting_workspace.prune_expired(room["id"])
    return {
        "items": meeting_workspace.minutes_draft(storage.get_session_interpretations(room["id"])),
        "approved": meeting_workspace.get_minutes(room["id"]),
    }


@app.put("/api/interpretation-sessions/{session_code}/minutes")
async def save_minutes(session_code: str, payload: ApprovedMinutes, authorization: str | None = Header(default=None)):
    room, _ = _room_host(session_code, authorization)
    if not payload.text.strip() or not meeting_workspace.room_state(room["id"])["options"]["recording"]:
        raise HTTPException(status_code=422, detail="Enable transcript storage and enter reviewed minutes.")
    meeting_workspace.prune_expired(room["id"])
    if not storage.get_session_interpretations(room["id"]):
        raise HTTPException(status_code=422, detail="A saved statement is required.")
    return meeting_workspace.approve_minutes(room["id"], payload.text.strip())


@app.get("/api/interpretation-sessions/{session_code}/minutes")
async def published_minutes(
    session_code: str, authorization: str | None = Header(default=None), x_participant_token: str | None = Header(default=None),
):
    room, _ = _room_member(session_code, authorization, x_participant_token, transcript=True)
    meeting_workspace.prune_expired(room["id"])
    return {"minutes": meeting_workspace.get_minutes(room["id"])}


@app.post("/api/interpretation-sessions/{session_code}/close")
async def close_interpretation_session(session_code: str, authorization: str | None = Header(default=None)):
    room, _ = _room_host(session_code, authorization)
    storage.deactivate_interpretation_session(room["id"])
    await session_websocket.publish_room_state(room["id"], meeting_workspace.room_state(room["id"]))
    return {"sessionCode": room["sessionCode"]}


async def _socket_credential(websocket: WebSocket) -> str | None:
    await websocket.accept()
    try:
        message = await asyncio.wait_for(websocket.receive(), timeout=5)
        text = message.get("text")
        if not text or len(text) > 512:
            return None
        payload = json.loads(text)
        token = payload.get("credential") if isinstance(payload, dict) and payload.get("type") == "authenticate" else None
        return token if isinstance(token, str) and len(token) <= 128 else None
    except (TimeoutError, ValueError, WebSocketDisconnect):
        return None


def _seconds_until(expiry: datetime | None) -> float | None:
    return (expiry - datetime.now(timezone.utc)).total_seconds() if expiry else None


@app.websocket("/ws/session/{session_code}/{participant_id}")
async def interpretation_session_websocket(websocket: WebSocket, session_code: str, participant_id: int):
    credential = await _socket_credential(websocket)
    room = storage.get_interpretation_session(session_code)
    member = meeting_workspace.participant_for_token(room["id"], credential) if room else None
    if (
        not room or not room["isActive"] or not member or member["id"] != participant_id
        or not meeting_workspace.member_allowed(member, meeting_workspace.room_state(room["id"])["options"])
    ):
        await websocket.close(code=1008)
        return
    try:
        async with asyncio.timeout(_seconds_until(member["expires_at"])):
            await session_websocket.handle_session_websocket(
                websocket, session_code, participant_id, member, VAD_MODEL, accepted=True,
            )
    except TimeoutError:
        with suppress(RuntimeError, WebSocketDisconnect):
            await websocket.close(code=1008)


_ws_endpoint_handler = build_websocket_endpoint(VAD_MODEL)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    credential = await _socket_credential(websocket)
    identity = storage.get_access_token_identity(credential) if credential else None
    if identity is None:
        await websocket.close(code=1008)
        return
    expiry = datetime.fromisoformat(identity["expires_at"]) if identity["role"] == "guest" else None
    try:
        async with asyncio.timeout(_seconds_until(expiry)):
            await _ws_endpoint_handler(websocket, identity["id"], accepted=True)
    except TimeoutError:
        with suppress(RuntimeError, WebSocketDisconnect):
            await websocket.close(code=1008)

