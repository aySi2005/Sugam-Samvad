"""
Multi-device WebSocket handler for interpretation sessions.
Handles participant connections, message routing, and session management.
"""

import asyncio
import json
import logging
import secrets
from typing import Dict, Set
from datetime import datetime, timezone

from fastapi import WebSocket, WebSocketDisconnect

from app.services import storage, meeting_workspace
from app.services.languages import LANGUAGE_CODES, LANGUAGE_NAMES
from app.services.risk_detector import detect_risk
from app.services.translation import translate_text

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)

session_logger = logging.getLogger("diplomai.sessions")


# Global session manager to track active WebSocket connections per session
class SessionConnectionManager:
    """Manages WebSocket connections for multi-device interpretation sessions."""
    
    def __init__(self):
        # session_id -> {participant_id -> websocket}
        self.active_connections: Dict[int, Dict[int, WebSocket]] = {}
        # participant_id -> (session_id, participant_info)
        self.participant_map: Dict[int, tuple] = {}
        self.delivered_statements: dict[int, set[int]] = {}
    
    async def connect(
        self,
        session_id: int,
        participant_id: int,
        websocket: WebSocket,
        participant_info: dict,
        accepted: bool = False,
    ):
        """Register a new participant connection."""
        if not accepted:
            await websocket.accept()

        session_connections = self.active_connections.setdefault(session_id, {})
        previous_socket = session_connections.get(participant_id)
        session_connections[participant_id] = websocket
        self.participant_map[participant_id] = (session_id, participant_info)
        self.delivered_statements[participant_id] = set()

        if previous_socket is not None and previous_socket is not websocket:
            try:
                await previous_socket.close(code=1012, reason="Participant reconnected")
            except Exception:
                pass
        
        session_logger.info("Participant %s connected to room %s", participant_id, session_id)
    
    def disconnect(self, participant_id: int, websocket: WebSocket | None = None) -> bool:
        """Unregister a participant connection."""
        if participant_id in self.participant_map:
            session_id, participant_info = self.participant_map[participant_id]
            session_connections = self.active_connections.get(session_id, {})

            if websocket is not None and session_connections.get(participant_id) is not websocket:
                return False
            
            if participant_id in session_connections:
                del session_connections[participant_id]
                
                # Clean up empty session
                if not session_connections:
                    del self.active_connections[session_id]
            
            del self.participant_map[participant_id]
            self.delivered_statements.pop(participant_id, None)
            
            session_logger.info("Participant %s disconnected from room %s", participant_id, session_id)
            return True

        return False
    
    async def broadcast_to_session(
        self,
        session_id: int,
        message: dict,
        exclude_participant: int | None = None,
    ):
        """Broadcast message to all participants in a session."""
        if session_id not in self.active_connections:
            return
        
        for participant_id, websocket in list(self.active_connections[session_id].items()):
            if exclude_participant and participant_id == exclude_participant:
                continue
            
            try:
                await websocket.send_json(message)
            except Exception as e:
                session_logger.warning(f"Failed to send message to participant {participant_id}: {e}")
    
    @staticmethod
    def canonical_language(language: str) -> str:
        normalized = (language or "").strip().lower()
        return LANGUAGE_CODES.get(normalized, normalized)

    @classmethod
    def normalize_translations(cls, translations: dict) -> dict:
        normalized = {}
        for language, text in translations.items():
            language_key = str(language).strip().lower()
            if not language_key:
                continue

            language_code = cls.canonical_language(language_key)
            if language_code not in normalized or language_key == language_code:
                normalized[language_code] = text

        return normalized

    @classmethod
    def languages_match(cls, lang1: str, lang2: str) -> bool:
        language1 = cls.canonical_language(lang1)
        language2 = cls.canonical_language(lang2)
        return bool(language1 and language2 and language1 == language2)

    async def send_to_participant_language(
        self,
        session_id: int,
        target_language: str,
        message: dict,
    ):
        """Send message only to participants with specific language preference."""
        if session_id not in self.active_connections:
            return
        
        participants = storage.get_session_participants(session_id)
        target_participants = [
            p for p in participants
            if self.languages_match(p.get("participantLanguage"), target_language)
        ]
        
        for participant in target_participants:
            participant_id = participant["id"]
            websocket = self.active_connections.get(session_id, {}).get(participant_id)
            if websocket:
                try:
                    await websocket.send_json(message)
                    if message.get("saved") and message.get("interpretationId"):
                        self.delivered_statements.get(participant_id, set()).add(message["interpretationId"])
                except Exception as e:
                    session_logger.warning(f"Failed to send to participant {participant_id}: {e}")
    
    def get_session_participants(self, session_id: int) -> list[dict]:
        """Get all active participants in a session."""
        if session_id not in self.active_connections:
            return []
        
        participants = []
        for participant_id in self.active_connections[session_id].keys():
            if participant_id in self.participant_map:
                _, info = self.participant_map[participant_id]
                participants.append({
                    "id": participant_id,
                    "name": info["name"],
                    "language": info["language"],
                })
        
        return participants


# Global instance
connection_manager = SessionConnectionManager()


def _history(room: dict, member: dict, state: dict) -> list[dict]:
    owner = room.get("creatorUserId")
    if state["options"]["transcript_access"] == "host" and (owner is None or owner != member.get("user_id")):
        return []
    meeting_workspace.prune_expired(room["id"])
    return storage.get_session_interpretations(room["id"])


async def publish_room_state(room_id: int, state: dict, *, refresh_history: bool = False, host_id: int | None = None):
    options = state["options"]
    history = storage.get_session_interpretations(room_id) if refresh_history else []
    for participant_id, socket in list(connection_manager.active_connections.get(room_id, {}).items()):
        entry = connection_manager.participant_map.get(participant_id)
        if not entry:
            continue
        try:
            if not meeting_workspace.member_allowed(entry[1], options):
                await socket.close(code=1008)
            else:
                message = {"type": "room_settings", **state}
                if refresh_history:
                    allowed = options["transcript_access"] == "participants" or (host_id is not None and host_id == entry[1].get("user_id"))
                    message["history"] = history if allowed else []
                    connection_manager.delivered_statements[participant_id] = {item["id"] for item in message["history"]}
                await socket.send_json(message)
        except (RuntimeError, WebSocketDisconnect):
            continue


async def publish_correction(room_id: int, update: dict, host_id: int):
    state = meeting_workspace.room_state(room_id)
    for participant_id, socket in list(connection_manager.active_connections.get(room_id, {}).items()):
        entry = connection_manager.participant_map.get(participant_id)
        if not entry or not meeting_workspace.member_allowed(entry[1], state["options"]):
            continue
        if (
            state["options"]["transcript_access"] == "host"
            and entry[1].get("user_id") != host_id
            and update["interpretationId"] not in connection_manager.delivered_statements.get(participant_id, set())
        ):
            continue
        try:
            await socket.send_json({"type": "interpretation_corrected", **update})
        except (RuntimeError, WebSocketDisconnect):
            continue


async def translate_for_session(
    transcript: str,
    source_language: str,
    session_id: int,
) -> dict[str, str]:
    if not transcript:
        return {}

    target_codes = {
        connection_manager.canonical_language(participant.get("language", ""))
        for participant in connection_manager.get_session_participants(session_id)
    }
    source_code = connection_manager.canonical_language(source_language)
    state = meeting_workspace.room_state(session_id)

    async def translate_one(language_code: str):
        language_name = LANGUAGE_NAMES.get(language_code)
        if not language_name:
            return language_code, ""
        if language_code == source_code:
            return language_code, transcript

        try:
            translated = await asyncio.to_thread(
                meeting_workspace.translate_with_glossary,
                transcript,
                source_code,
                language_code,
                state["glossary"],
                state["options"]["external_processing"],
                translate_text,
            )
            return language_code, translated or ""
        except Exception as error:
            session_logger.warning(
                "Translation failed for %s: %s",
                language_name,
                error,
            )
            return language_code, ""

    results = await asyncio.gather(*(translate_one(code) for code in target_codes))
    return {language: text for language, text in results if language}


async def handle_session_websocket(
    websocket: WebSocket,
    session_code: str,
    participant_id: int,
    participant_info: dict,
    vad_model,
    *,
    accepted: bool = False,
):
    """
    Handle WebSocket connection for a participant in an interpretation session.
    This is session-aware and coordinates with other participants.
    """
    # Get session
    session = storage.get_interpretation_session(session_code)
    if session is None:
        if not accepted:
            await websocket.accept()
        await websocket.close(code=1008, reason="Session not found")
        return
    
    session_id = session["id"]
    
    # Connect to session
    await connection_manager.connect(session_id, participant_id, websocket, participant_info, accepted=accepted)
    
    # Send welcome / connected state to this participant including room history
    try:
        state = meeting_workspace.room_state(session_id)
        existing_interpretations = _history(session, participant_info, state)
        connection_manager.delivered_statements[participant_id] = {item["id"] for item in existing_interpretations}
        await websocket.send_json({
            "type": "session_connected",
            "sessionId": session_id,
            "sessionCode": session_code,
            "sessionTitle": session.get("title") or "Diplomatic Session",
            "participant": {"id": participant_id, "name": participant_info["name"], "language": participant_info["language"]},
            "activeParticipants": connection_manager.get_session_participants(session_id),
            "history": existing_interpretations,
            "roomState": state,
        })
    except Exception as e:
        session_logger.warning(f"Failed to send initial session state: {e}")

    # Notify all participants that someone joined
    await connection_manager.broadcast_to_session(
        session_id,
        {
            "type": "participant_joined",
            "participant": {
                "id": participant_id,
                "name": participant_info["name"],
                "language": participant_info["language"],
            },
            "activeParticipants": connection_manager.get_session_participants(session_id),
        },
    )
    
    try:
        while True:
            data = await websocket.receive_text()
            try:
                message = json.loads(data) if len(data) < 32768 else None
            except ValueError:
                message = None
            if not isinstance(message, dict):
                await websocket.send_json({"type": "error", "message": "That request could not be processed."})
                continue
            
            message_type = message.get("type")
            
            # Handle different message types
            if message_type == "interpretation":
                # Translate centrally so every participant receives a real translation.
                state = meeting_workspace.room_state(session_id)
                if not state["active"] or not meeting_workspace.member_allowed(participant_info, state["options"]):
                    await websocket.close(code=1008)
                    return
                raw_text = message.get("transcript")
                transcript = raw_text.strip() if isinstance(raw_text, str) else ""
                if not transcript or len(transcript) > 4500:
                    await websocket.send_json({"type": "error", "message": "Enter a statement of up to 4,500 characters."})
                    continue
                risk_analysis = detect_risk(transcript)
                source_language = message.get("sourceLanguage")
                if not isinstance(source_language, str) or source_language not in LANGUAGE_NAMES:
                    source_language = participant_info.get("language", "auto")

                translations = await translate_for_session(
                    transcript,
                    source_language,
                    session_id,
                )
                translations = {
                    language: text
                    for language, text in connection_manager.normalize_translations(translations).items()
                    if text
                }

                if source_language in LANGUAGE_NAMES:
                    translations.setdefault(source_language, transcript)

                saved_id = storage.save_interpretation(
                    interpretation_session_id=session_id,
                    participant_id=participant_id,
                    source_language=source_language,
                    transcript=transcript,
                    translations=translations,
                    risk_analysis=risk_analysis,
                )
                interpretation_id = saved_id or secrets.token_urlsafe(12)
                timestamp = datetime.now(timezone.utc).isoformat()
                common = {
                    "interpretationId": interpretation_id,
                    "revision": 0,
                    "saved": saved_id is not None,
                    "from": {
                        "participantId": participant_id,
                        "participantName": participant_info["name"],
                        "sourceLanguage": source_language,
                    },
                    "originalTranscript": transcript,
                    "riskAnalysis": risk_analysis,
                    "timestamp": timestamp,
                }

                target_languages = {
                    connection_manager.canonical_language(participant.get("language", ""))
                    for participant in connection_manager.get_session_participants(session_id)
                }
                for target_language in target_languages - translations.keys():
                    await connection_manager.send_to_participant_language(
                        session_id,
                        target_language,
                        {
                            "type": "translation_unavailable",
                            **common,
                            "targetLanguage": target_language,
                        },
                    )

                # Route translations to participants based on their language preference
                for target_language, translation_text in translations.items():
                    await connection_manager.send_to_participant_language(
                        session_id,
                        target_language,
                        {
                            "type": "interpretation_received",
                            **common,
                            "translation": translation_text,
                            "targetLanguage": target_language,
                            "comparison": meeting_workspace.review_translation(
                                transcript, source_language, target_language, translation_text, state["glossary"],
                            ),
                        },
                    )

                # Send confirmation to sender
                await websocket.send_json({
                    "type": "interpretation_sent",
                    "interpretationId": interpretation_id,
                    "transcript": transcript,
                    "translations": translations,
                    "riskAnalysis": risk_analysis,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                })
                
            elif message_type == "keep_alive":
                # Respond to keep-alive ping
                await websocket.send_json({
                    "type": "keep_alive_response",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                })

            elif message_type == "language_change":
                language = message.get("language")
                if not isinstance(language, str) or language not in LANGUAGE_NAMES:
                    continue
                updated_participant = storage.update_participant_language(
                    participant_id,
                    language,
                )
                if updated_participant is None:
                    continue

                participant_info["language"] = updated_participant["participantLanguage"]
                await connection_manager.broadcast_to_session(
                    session_id,
                    {
                        "type": "participant_updated",
                        "participant": updated_participant,
                        "activeParticipants": connection_manager.get_session_participants(session_id),
                    },
                )
            
            elif message_type == "status":
                # Broadcast participant status to others
                status = message.get("status")
                await connection_manager.broadcast_to_session(
                    session_id,
                    {
                        "type": "participant_status",
                        "participant": {
                            "id": participant_id,
                            "name": participant_info["name"],
                        },
                        "status": status,
                    },
                    exclude_participant=participant_id,
                )
    
    except WebSocketDisconnect:
        session_logger.info(f"WebSocket disconnect: participant {participant_id}")
    except Exception:
        session_logger.exception("Room connection failed")
        try:
            await websocket.send_json({"type": "error", "message": "The room is temporarily unavailable."})
        except (RuntimeError, WebSocketDisconnect):
            pass
    finally:
        # Cleanup
        was_connected = connection_manager.disconnect(participant_id, websocket)
        
        if was_connected:
            # Notify remaining participants
            await connection_manager.broadcast_to_session(
                session_id,
                {
                    "type": "participant_left",
                    "participant": {
                        "id": participant_id,
                        "name": participant_info["name"],
                    },
                    "activeParticipants": connection_manager.get_session_participants(session_id),
                },
            )

            # Check if session is empty and can be closed
            if not connection_manager.get_session_participants(session_id):
                session_logger.info(f"Session {session_id} is now empty")
