"""
Multi-device WebSocket handler for interpretation sessions.
Handles participant connections, message routing, and session management.
"""

import asyncio
import json
import logging
from typing import Dict, Set
from datetime import datetime, timezone

from fastapi import WebSocket, WebSocketDisconnect

from app.services import storage
from app.services import session_manager
from app.services.audio_pipeline import LANGUAGE_NAMES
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
    
    async def connect(
        self,
        session_id: int,
        participant_id: int,
        websocket: WebSocket,
        participant_info: dict,
    ):
        """Register a new participant connection."""
        await websocket.accept()

        session_connections = self.active_connections.setdefault(session_id, {})
        previous_socket = session_connections.get(participant_id)
        session_connections[participant_id] = websocket
        self.participant_map[participant_id] = (session_id, participant_info)

        if previous_socket is not None and previous_socket is not websocket:
            try:
                await previous_socket.close(code=1012, reason="Participant reconnected")
            except Exception:
                pass
        
        session_logger.info(
            f"Participant {participant_info['name']} ({participant_info['language']}) "
            f"connected to session {session_id}"
        )
    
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
            
            session_logger.info(
                f"Participant {participant_info['name']} disconnected from session {session_id}"
            )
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
        
        for participant_id, websocket in self.active_connections[session_id].items():
            if exclude_participant and participant_id == exclude_participant:
                continue
            
            try:
                await websocket.send_json(message)
            except Exception as e:
                session_logger.warning(f"Failed to send message to participant {participant_id}: {e}")
    
    LANGUAGE_CODE_NAME_MAP = {
        "en": "english",
        "hi": "hindi",
        "fr": "french",
        "ar": "arabic",
        "es": "spanish",
        "ru": "russian",
        "it": "italian",
        "ja": "japanese",
        "de": "german",
        "he": "hebrew",
        "english": "en",
        "hindi": "hi",
        "french": "fr",
        "arabic": "ar",
        "spanish": "es",
        "russian": "ru",
        "italian": "it",
        "japanese": "ja",
        "german": "de",
        "hebrew": "he",
    }

    @classmethod
    def canonical_language(cls, language: str) -> str:
        normalized = (language or "").strip().lower()
        if len(normalized) == 2 or normalized == "auto":
            return normalized
        return cls.LANGUAGE_CODE_NAME_MAP.get(normalized, normalized)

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
            if participant_id in self.active_connections[session_id]:
                websocket = self.active_connections[session_id][participant_id]
                try:
                    await websocket.send_json(message)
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
                    **info,
                })
        
        return participants


# Global instance
connection_manager = SessionConnectionManager()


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

    async def translate_one(language_code: str):
        language_name = LANGUAGE_NAMES.get(language_code)
        if not language_name:
            return language_code, ""
        if language_code == source_code:
            return language_code, transcript

        try:
            translated = await asyncio.to_thread(
                translate_text,
                transcript,
                language_name,
                source_language,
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
):
    """
    Handle WebSocket connection for a participant in an interpretation session.
    This is session-aware and coordinates with other participants.
    """
    # Get session
    session = storage.get_interpretation_session(session_code)
    if session is None:
        await websocket.accept()
        await websocket.close(code=1008, reason="Session not found")
        return
    
    session_id = session["id"]
    
    # Connect to session
    await connection_manager.connect(session_id, participant_id, websocket, participant_info)
    
    # Send welcome / connected state to this participant including room history
    try:
        existing_interpretations = storage.get_session_interpretations(session_id)
        await websocket.send_json({
            "type": "session_connected",
            "sessionId": session_id,
            "sessionCode": session_code,
            "sessionTitle": session.get("title") or "Diplomatic Session",
            "participant": participant_info,
            "activeParticipants": connection_manager.get_session_participants(session_id),
            "history": existing_interpretations,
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
            message = json.loads(data)
            
            message_type = message.get("type")
            
            # Handle different message types
            if message_type == "interpretation":
                # Translate centrally so every participant receives a real translation.
                transcript = message.get("transcript", "")
                risk_analysis = message.get("risk_analysis")
                source_language = message.get("sourceLanguage", participant_info.get("language", "auto"))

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

                speaker_lang = connection_manager.canonical_language(
                    participant_info.get("language", "en")
                )
                if speaker_lang and speaker_lang not in translations and transcript:
                    translations[speaker_lang] = transcript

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
                            "targetLanguage": target_language,
                            "originalTranscript": transcript,
                            "from": {
                                "participantId": participant_id,
                                "participantName": participant_info["name"],
                            },
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        },
                    )

                # Save to database
                interpretation_id = storage.save_interpretation(
                    interpretation_session_id=session_id,
                    participant_id=participant_id,
                    source_language=source_language,
                    transcript=transcript,
                    translations=translations,
                    risk_analysis=risk_analysis,
                )
                
                # Route translations to participants based on their language preference
                for target_language, translation_text in translations.items():
                    await connection_manager.send_to_participant_language(
                        session_id,
                        target_language,
                        {
                            "type": "interpretation_received",
                            "interpretationId": interpretation_id,
                            "from": {
                                "participantId": participant_id,
                                "participantName": participant_info["name"],
                                "sourceLanguage": source_language,
                            },
                            "originalTranscript": transcript,
                            "translation": translation_text,
                            "targetLanguage": target_language,
                            "riskAnalysis": risk_analysis,
                            "timestamp": datetime.now(timezone.utc).isoformat(),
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
                updated_participant = storage.update_participant_language(
                    participant_id,
                    message.get("language", ""),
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
    except Exception as e:
        session_logger.error(f"WebSocket error: {e}")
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
