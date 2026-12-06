import hashlib
import json
import re
from datetime import datetime, timezone

from app.services import storage
from app.services.ambiguity_analysis import compare_translations
from app.services.languages import LANGUAGE_CODES, LANGUAGE_NAMES


ROOM_DEFAULTS = {
    "recording": True,
    "external_processing": True,
    "allow_guests": True,
    "transcript_access": "participants",
    "retention_hours": 0,
}


def digest_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def participant_for_token(room_id: int, token: str | None) -> dict | None:
    if not token or len(token) > 128:
        return None
    with storage._connect() as conn:
        row = conn.execute(
            """SELECT p.id, p.participant_name AS name, p.participant_language AS language, p.user_id,
                      COALESCE(member.role, 'guest') = 'guest' AS is_guest,
                      COALESCE(r.creator_user_id = p.user_id, 0) AS is_host,
                      CASE WHEN member.role = 'guest' THEN member.created_at END AS guest_created,
                      CASE WHEN host.role = 'guest' THEN host.created_at END AS host_guest_created
               FROM participants p
               JOIN interpretation_sessions r ON r.id = p.interpretation_session_id
               LEFT JOIN users member ON member.id = p.user_id
               LEFT JOIN users host ON host.id = r.creator_user_id
               WHERE p.interpretation_session_id = ? AND p.access_digest = ?""",
            (room_id, digest_token(token)),
        ).fetchone()
    if row is None:
        return None
    guest_dates = [row[key] for key in ("guest_created", "host_guest_created") if row[key]]
    expires = datetime.fromisoformat(min(guest_dates)) + storage.GUEST_WORKSPACE_TTL if guest_dates else None
    if expires is not None and expires <= datetime.now(timezone.utc):
        return None
    return {
        "id": row["id"], "name": row["name"], "language": row["language"], "user_id": row["user_id"],
        "is_guest": bool(row["is_guest"]), "is_host": bool(row["is_host"]), "expires_at": expires,
    }


def member_allowed(member: dict, options: dict) -> bool:
    return options["allow_guests"] or member.get("is_host", False) or not member.get("is_guest", not member.get("user_id"))


def room_state(room_id: int) -> dict:
    with storage._connect() as conn:
        row = conn.execute(
            "SELECT room_options, glossary, is_active FROM interpretation_sessions WHERE id = ?",
            (room_id,),
        ).fetchone()
    if row is None:
        return {"options": dict(ROOM_DEFAULTS), "glossary": [], "active": False}
    return {
        "options": {**ROOM_DEFAULTS, **json.loads(row["room_options"])},
        "glossary": json.loads(row["glossary"]),
        "active": bool(row["is_active"]),
    }


def set_options(room_id: int, options: dict) -> None:
    with storage._connect() as conn:
        conn.execute("UPDATE interpretation_sessions SET room_options = ? WHERE id = ?", (json.dumps(options), room_id))
    prune_expired(room_id)


def set_glossary(room_id: int, host_id: int, entries: list[dict], reuse: bool) -> None:
    data = json.dumps(entries, ensure_ascii=False)
    with storage._connect() as conn:
        conn.execute("UPDATE interpretation_sessions SET glossary = ? WHERE id = ?", (data, room_id))
        if reuse:
            conn.execute(
                """INSERT INTO host_glossaries (user_id, glossary) VALUES (?, ?)
                   ON CONFLICT(user_id) DO UPDATE SET glossary = excluded.glossary""",
                (host_id, data),
            )


def prune_expired(room_id: int | None = None) -> None:
    with storage._connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            """SELECT i.id, i.interpretation_session_id AS room_id
               FROM interpretations i JOIN interpretation_sessions r ON i.interpretation_session_id = r.id
               WHERE (? IS NULL OR r.id = ?)
               AND json_extract(r.room_options, '$.retention_hours') > 0
               AND julianday(i.created_at) <= julianday('now') - json_extract(r.room_options, '$.retention_hours') / 24.0""",
            (room_id, room_id),
        ).fetchall()
        conn.executemany("DELETE FROM interpretations WHERE id = ?", ((row["id"],) for row in rows))
        conn.executemany(
            "UPDATE interpretation_sessions SET minutes = NULL WHERE id = ? AND minutes IS NOT NULL",
            ((affected,) for affected in {row["room_id"] for row in rows}),
        )


def translate_with_glossary(text, source, target, entries, external, provider):
    applicable = [entry for entry in entries if entry["source"] == source and entry["target"] == target]
    terms = {
        entry["original"].casefold(): entry["preferred"]
        for entry in applicable
    }
    if text.casefold() in terms:
        return terms[text.casefold()]
    if not external:
        return ""
    if not terms:
        return provider(text, LANGUAGE_NAMES[target], source)

    originals = sorted((entry["original"] for entry in applicable), key=len, reverse=True)
    alternatives = "|".join(map(re.escape, originals))
    pattern = re.compile(alternatives if source == "ja" else rf"(?<!\w)(?:{alternatives})(?!\w)", re.IGNORECASE)
    approved = []

    def replace(match):
        term = terms.get(match.group().casefold())
        if term is None:
            return match.group()
        marker = f"ZXQAPPROVED{len(approved)}QXZ"
        approved.append((marker, term))
        return marker

    prepared = pattern.sub(replace, text)
    translated = provider(prepared, LANGUAGE_NAMES[target], source)
    if not translated or any(translated.casefold().count(marker.casefold()) != 1 for marker, _ in approved):
        return ""
    for marker, term in approved:
        translated = re.sub(re.escape(marker), lambda _: term, translated, flags=re.IGNORECASE)
    return translated


def review_translation(original: str, source: str, target: str, translation: str, glossary: list[dict]) -> dict:
    result = compare_translations(original, {target: translation}, source)[0]
    terms = [
        entry["preferred"] for entry in glossary
        if entry["source"] == source and entry["target"] == target
        and entry["original"].casefold() in original.casefold()
        and entry["preferred"].casefold() not in translation.casefold()
    ]
    result["missingTerms"] = list(dict.fromkeys(terms))
    result["flagged"] = result["flagged"] or bool(terms)
    return result


def edit_translation(room_id: int, statement_id: int, language: str, text: str, expected_revision: int) -> dict | None:
    with storage._connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT translations, revision, source_language, transcript FROM interpretations WHERE id = ? AND interpretation_session_id = ?",
            (statement_id, room_id),
        ).fetchone()
        if row is None or LANGUAGE_CODES.get(row["source_language"].lower(), row["source_language"]) == language:
            return None
        if row["revision"] != expected_revision:
            raise ValueError("stale revision")
        translations = json.loads(row["translations"])
        for alias in list(translations):
            if LANGUAGE_CODES.get(alias.lower(), alias.lower()) == language:
                del translations[alias]
        translations[language] = text
        revision = expected_revision + 1
        conn.execute(
            "UPDATE interpretations SET translations = ?, revision = ? WHERE id = ?",
            (json.dumps(translations, ensure_ascii=False), revision, statement_id),
        )
    comparison = review_translation(row["transcript"], row["source_language"], language, text, room_state(room_id)["glossary"])
    return {"interpretationId": statement_id, "targetLanguage": language, "translation": text, "revision": revision, "comparison": comparison}


def translation_revision(room_id: int, statement_id: int) -> dict | None:
    with storage._connect() as conn:
        row = conn.execute(
            "SELECT transcript, translations, source_language, revision FROM interpretations WHERE id = ? AND interpretation_session_id = ?",
            (statement_id, room_id),
        ).fetchone()
    if row is None:
        return None
    translations = {LANGUAGE_CODES.get(key.lower(), key.lower()): text for key, text in json.loads(row["translations"]).items()}
    return {"original": row["transcript"], "translations": translations, "sourceLanguage": row["source_language"], "revision": row["revision"]}


MINUTE_PATTERNS = {
    "Decision": re.compile(r"\b(?:agreed|decided|approved|adopted|accepted)\b", re.I),
    "Commitment": re.compile(r"\b(?:commit(?:ted)? to|pledged|undertook|shall provide)\b", re.I),
    "Action item": re.compile(r"\b(?:will (?:send|prepare|submit|share|convene)|follow up|action item|responsible for)\b", re.I),
}


def minutes_draft(statements: list[dict]) -> list[dict]:
    items = []
    for statement in statements:
        translations = statement["translations"]
        text = translations.get("en") or translations.get("English") or statement["transcript"]
        category = next((name for name, pattern in MINUTE_PATTERNS.items() if pattern.search(text)), None)
        if category:
            items.append({"category": category, "text": text, "statementId": statement["id"], "createdAt": statement["createdAt"]})
    return items[:30]


def get_minutes(room_id: int) -> dict | None:
    with storage._connect() as conn:
        row = conn.execute("SELECT minutes FROM interpretation_sessions WHERE id = ?", (room_id,)).fetchone()
    return json.loads(row["minutes"]) if row and row["minutes"] else None


def approve_minutes(room_id: int, text: str) -> dict:
    minutes = {"text": text, "approvedAt": datetime.now(timezone.utc).isoformat()}
    with storage._connect() as conn:
        conn.execute("UPDATE interpretation_sessions SET minutes = ? WHERE id = ?", (json.dumps(minutes, ensure_ascii=False), room_id))
    return minutes
