from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
import secrets
import sqlite3
from pathlib import Path

from app.services.ambiguity_analysis import build_statement_review
from app.services.risk_detector import detect_risk


DB_PATH = Path(__file__).resolve().parents[2] / "diplomai.db"
GUEST_WORKSPACE_TTL = timedelta(hours=24)


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    hashed = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 600000).hex()
    return f"pbkdf2:{salt}:{hashed}"


def _password_matches(password: str, saved: str) -> bool:
    if saved.startswith("pbkdf2:"):
        _, salt, expected = saved.split(":", 2)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 600000).hex()
        return secrets.compare_digest(actual, expected)
    return secrets.compare_digest(saved, _digest(password))


def initialize() -> None:
    with _connect() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                source_language TEXT NOT NULL,
                target_languages TEXT NOT NULL,
                user_id INTEGER
            );
            CREATE TABLE IF NOT EXISTS segments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                transcript TEXT NOT NULL,
                translations TEXT NOT NULL,
                risk_analysis TEXT,
                source_language TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(session_id) REFERENCES sessions(id)
            );
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT,
                email TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                created_at TEXT NOT NULL,
                last_login_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS access_tokens (
                digest TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id),
                expires_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS analysis_reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id),
                source_language TEXT NOT NULL,
                transcript TEXT NOT NULL,
                translations TEXT NOT NULL,
                risk_analysis TEXT NOT NULL,
                context TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_analysis_reviews_user
                ON analysis_reviews(user_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS interpretation_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_code TEXT NOT NULL UNIQUE,
                creator_user_id INTEGER,
                title TEXT,
                description TEXT,
                created_at TEXT NOT NULL,
                is_active INTEGER DEFAULT 1,
                room_options TEXT NOT NULL DEFAULT '{}',
                glossary TEXT NOT NULL DEFAULT '[]',
                minutes TEXT,
                FOREIGN KEY(creator_user_id) REFERENCES users(id)
            );
            CREATE TABLE IF NOT EXISTS participants (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                interpretation_session_id INTEGER NOT NULL,
                participant_name TEXT NOT NULL,
                participant_language TEXT NOT NULL,
                user_id INTEGER,
                joined_at TEXT NOT NULL,
                socket_id TEXT,
                access_digest TEXT,
                FOREIGN KEY(interpretation_session_id) REFERENCES interpretation_sessions(id),
                FOREIGN KEY(user_id) REFERENCES users(id)
            );
            CREATE TABLE IF NOT EXISTS interpretations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                interpretation_session_id INTEGER NOT NULL,
                participant_id INTEGER NOT NULL,
                source_language TEXT NOT NULL,
                transcript TEXT NOT NULL,
                translations TEXT NOT NULL,
                risk_analysis TEXT,
                revision INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY(interpretation_session_id) REFERENCES interpretation_sessions(id),
                FOREIGN KEY(participant_id) REFERENCES participants(id)
            );
            CREATE TABLE IF NOT EXISTS meeting_transcripts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                session_id INTEGER,
                title TEXT NOT NULL,
                description TEXT,
                source_language TEXT NOT NULL,
                target_languages TEXT NOT NULL,
                full_transcript TEXT NOT NULL,
                segments TEXT NOT NULL,
                duration_seconds INTEGER,
                pdf_data BLOB,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id),
                FOREIGN KEY(session_id) REFERENCES sessions(id)
            );
            CREATE TABLE IF NOT EXISTS diplomatic_updates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_url TEXT NOT NULL UNIQUE,
                source_name TEXT NOT NULL,
                source_section TEXT NOT NULL,
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                publication_date TEXT,
                country TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '[]',
                image_url TEXT,
                is_featured INTEGER NOT NULL DEFAULT 0,
                fetched_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_diplomatic_updates_date
                ON diplomatic_updates(publication_date DESC);
            CREATE TABLE IF NOT EXISTS diplomatic_update_sync (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                last_attempt_at TEXT,
                last_success_at TEXT,
                last_error TEXT
            );
            CREATE TABLE IF NOT EXISTS host_glossaries (
                user_id INTEGER PRIMARY KEY REFERENCES users(id),
                glossary TEXT NOT NULL
            );
            """
        )

        columns = [row["name"] for row in connection.execute("PRAGMA table_info(users)")]

        if "name" not in columns:
            connection.execute("ALTER TABLE users ADD COLUMN name TEXT")
        if "role" not in columns:
            connection.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_guest_users_created ON users(created_at) WHERE role = 'guest'")

        session_columns = [row["name"] for row in connection.execute("PRAGMA table_info(sessions)")]

        if "user_id" not in session_columns:
            connection.execute("ALTER TABLE sessions ADD COLUMN user_id INTEGER")

        segment_columns = [
            row["name"] for row in connection.execute("PRAGMA table_info(segments)")
        ]
        if "risk_analysis" not in segment_columns:
            connection.execute("ALTER TABLE segments ADD COLUMN risk_analysis TEXT")
        if "source_language" not in segment_columns:
            connection.execute("ALTER TABLE segments ADD COLUMN source_language TEXT")

        meeting_columns = [
            row["name"]
            for row in connection.execute("PRAGMA table_info(meeting_transcripts)")
        ]
        if "pdf_data" not in meeting_columns:
            connection.execute("ALTER TABLE meeting_transcripts ADD COLUMN pdf_data BLOB")

        for table, additions in (
            ("interpretation_sessions", ("room_options TEXT NOT NULL DEFAULT '{}'", "glossary TEXT NOT NULL DEFAULT '[]'", "minutes TEXT")),
            ("participants", ("access_digest TEXT",)),
            ("interpretations", ("revision INTEGER NOT NULL DEFAULT 0",)),
        ):
            existing = {row["name"] for row in connection.execute(f"PRAGMA table_info({table})")}
            for column in additions:
                if column.split()[0] not in existing:
                    connection.execute(f"ALTER TABLE {table} ADD COLUMN {column}")

    _ensure_default_admin()


def _ensure_default_admin() -> None:
    email = "admin@web.in"
    password = os.getenv("DIPLOMAI_ADMIN_PASSWORD", "")
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        admin = conn.execute("SELECT id, password, role FROM users WHERE email = ?", (email,)).fetchone()
        if admin is None:
            if password:
                conn.execute(
                    "INSERT INTO users (name, email, password, role, created_at, last_login_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    ("Administrator", email, _hash_password(password), "admin", now, now, now),
                )
        elif admin["role"] == "admin" and not password and admin["password"] != "disabled":
            conn.execute("UPDATE users SET password = 'disabled' WHERE id = ?", (admin["id"],))
            conn.execute("DELETE FROM access_tokens WHERE user_id = ?", (admin["id"],))
        elif admin["role"] == "admin" and password and not _password_matches(password, admin["password"]):
            conn.execute("UPDATE users SET password = ? WHERE id = ?", (_hash_password(password), admin["id"]))
            conn.execute("DELETE FROM access_tokens WHERE user_id = ?", (admin["id"],))


def create_session(source_language: str, target_languages: list[str], user_id: int | None = None) -> int:
    with _connect() as connection:
        cursor = connection.execute(
            "INSERT INTO sessions (created_at, source_language, target_languages, user_id) VALUES (?, ?, ?, ?)",
            (
                datetime.now(timezone.utc).isoformat(),
                source_language,
                json.dumps(target_languages),
                user_id,
            ),
        )
        return int(cursor.lastrowid)


def save_segment(
    session_id: int,
    transcript: str,
    translations: dict[str, str],
    risk_analysis: dict | None = None,
    source_language: str | None = None,
) -> int:
    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO segments
               (session_id, transcript, translations, risk_analysis, source_language, created_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (
                session_id,
                transcript,
                json.dumps(translations, ensure_ascii=False),
                json.dumps(risk_analysis, ensure_ascii=False) if risk_analysis else None,
                source_language,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        return int(cursor.lastrowid)


def upsert_diplomatic_updates(updates: list[dict], *, replace: bool = True) -> int:
    now = datetime.now(timezone.utc).isoformat()
    on_conflict = """DO UPDATE SET
        source_name = excluded.source_name,
        source_section = excluded.source_section,
        category = excluded.category,
        title = excluded.title,
        summary = COALESCE(NULLIF(excluded.summary, ''), diplomatic_updates.summary),
        content = COALESCE(NULLIF(excluded.content, ''), diplomatic_updates.content),
        publication_date = COALESCE(excluded.publication_date, diplomatic_updates.publication_date),
        country = excluded.country,
        tags = excluded.tags,
        image_url = COALESCE(excluded.image_url, diplomatic_updates.image_url),
        is_featured = excluded.is_featured,
        fetched_at = excluded.fetched_at""" if replace else "DO NOTHING"
    with _connect() as connection:
        for update in updates:
            connection.execute(
                f"""INSERT INTO diplomatic_updates
                   (source_url, source_name, source_section, category, title, summary,
                    content, publication_date, country, tags, image_url, is_featured, fetched_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(source_url) {on_conflict}""",
                (
                    update["source_url"],
                    update["source_name"],
                    update["source_section"],
                    update["category"],
                    update["title"],
                    update.get("summary", ""),
                    update.get("content", ""),
                    update.get("publication_date"),
                    update.get("country", ""),
                    json.dumps(update.get("tags", []), ensure_ascii=False),
                    update.get("image_url"),
                    int(bool(update.get("is_featured"))),
                    now,
                ),
            )
    return len(updates)


def _update_record(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "source_url": row["source_url"],
        "source_name": row["source_name"],
        "source_section": row["source_section"],
        "category": row["category"],
        "title": row["title"],
        "summary": row["summary"],
        "content": "",
        "publication_date": row["publication_date"],
        "country": row["country"],
        "tags": json.loads(row["tags"] or "[]"),
        "image_url": row["image_url"],
        "is_featured": bool(row["is_featured"]),
    }


def get_diplomatic_updates(
    query: str = "",
    category: str = "",
    country: str = "",
    source_section: str = "",
    page: int = 1,
    page_size: int = 20,
) -> dict:
    conditions = []
    values = []
    if category:
        conditions.append("category = ?")
        values.append(category)
    if country:
        conditions.append("country = ?")
        values.append(country)
    if source_section:
        conditions.append("source_section = ?")
        values.append(source_section)
    if query:
        conditions.append("lower(title || ' ' || summary || ' ' || content || ' ' || country) LIKE ?")
        values.append(f"%{query.strip().lower()}%")

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    page = max(1, page)
    page_size = min(50, max(1, page_size))
    offset = (page - 1) * page_size

    with _connect() as connection:
        total = connection.execute(
            f"SELECT COUNT(*) FROM diplomatic_updates {where_clause}",
            values,
        ).fetchone()[0]
        rows = connection.execute(
            f"""SELECT * FROM diplomatic_updates {where_clause}
                ORDER BY publication_date DESC, id DESC LIMIT ? OFFSET ?""",
            [*values, page_size, offset],
        ).fetchall()
        categories = [
            row[0]
            for row in connection.execute(
                "SELECT DISTINCT category FROM diplomatic_updates WHERE category != '' ORDER BY category"
            ).fetchall()
        ]
        countries = [
            row[0]
            for row in connection.execute(
                "SELECT DISTINCT country FROM diplomatic_updates WHERE country != '' ORDER BY country"
            ).fetchall()
        ]

    return {
        "updates": [_update_record(row) for row in rows],
        "total": total,
        "page": page,
        "pageSize": page_size,
        "totalPages": (total + page_size - 1) // page_size,
        "categories": categories,
        "countries": countries,
    }


def get_diplomatic_update(update_id: int) -> dict | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM diplomatic_updates WHERE id = ?",
            (update_id,),
        ).fetchone()
    return _update_record(row) if row is not None else None


def get_featured_updates(limit: int = 10) -> list[dict]:
    with _connect() as connection:
        rows = connection.execute(
            """SELECT * FROM diplomatic_updates WHERE is_featured = 1
               ORDER BY publication_date DESC, id DESC LIMIT ?""",
            (limit,),
        ).fetchall()
    return [_update_record(row) for row in rows]


def get_homepage_sections(limit: int = 5) -> dict:
    return {
        "pressReleases": get_diplomatic_updates(
            source_section="Press Releases",
            page_size=limit,
        )["updates"],
        "speeches": get_diplomatic_updates(
            source_section="Speeches & Statements",
            page_size=limit,
        )["updates"],
        "briefings": get_diplomatic_updates(
            source_section="Media Briefings",
            page_size=limit,
        )["updates"],
        "slides": get_featured_updates(limit=10),
    }


def get_update_sync_state() -> dict:
    with _connect() as connection:
        row = connection.execute(
            "SELECT last_attempt_at, last_success_at, last_error FROM diplomatic_update_sync WHERE id = 1"
        ).fetchone()
    return dict(row) if row is not None else {
        "last_attempt_at": None,
        "last_success_at": None,
        "last_error": None,
    }
def record_update_sync(last_error: str | None = None, *, succeeded: bool = True) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as connection:
        connection.execute(
            """INSERT INTO diplomatic_update_sync (id, last_attempt_at, last_success_at, last_error)
               VALUES (1, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 last_attempt_at = excluded.last_attempt_at,
                 last_success_at = COALESCE(excluded.last_success_at, diplomatic_update_sync.last_success_at),
                 last_error = excluded.last_error""",
            (now, now if succeeded else None, last_error),
        )


def update_segment_translations(segment_id: int, translations: dict[str, str]) -> None:
    with _connect() as connection:
        connection.execute(
            "UPDATE segments SET translations = ? WHERE id = ?",
            (json.dumps(translations, ensure_ascii=False), segment_id),
        )


def save_meeting_transcript(
    user_id: int,
    session_id: int,
    title: str,
    source_language: str,
    target_languages: list[str],
    segments: list[dict],
    duration_seconds: int,
    pdf_data: bytes | None,
) -> int:
    full_transcript = "\n\n".join(
        segment["transcript"]
        for segment in segments
        if segment.get("transcript")
    )
    serialized_segments = json.dumps(segments, ensure_ascii=False)
    serialized_languages = json.dumps(target_languages, ensure_ascii=False)
    now = datetime.now(timezone.utc).isoformat()

    with _connect() as connection:
        existing = connection.execute(
            "SELECT id FROM meeting_transcripts WHERE session_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1",
            (session_id, user_id),
        ).fetchone()

        if existing is not None:
            connection.execute(
                """UPDATE meeting_transcripts
                   SET title = ?, source_language = ?, target_languages = ?,
                       full_transcript = ?, segments = ?, duration_seconds = ?,
                       pdf_data = ?, updated_at = ?
                   WHERE id = ?""",
                (
                    title,
                    source_language,
                    serialized_languages,
                    full_transcript,
                    serialized_segments,
                    duration_seconds,
                    pdf_data,
                    now,
                    existing["id"],
                ),
            )
            return int(existing["id"])

        cursor = connection.execute(
            """INSERT INTO meeting_transcripts
               (user_id, session_id, title, source_language, target_languages,
                full_transcript, segments, duration_seconds, pdf_data, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                user_id,
                session_id,
                title,
                source_language,
                serialized_languages,
                full_transcript,
                serialized_segments,
                duration_seconds,
                pdf_data,
                now,
                now,
            ),
        )
        return int(cursor.lastrowid)


def get_meeting_transcript_pdf(session_id: int, user_id: int) -> bytes | None:
    with _connect() as connection:
        row = connection.execute(
            """SELECT pdf_data FROM meeting_transcripts
               WHERE session_id = ? AND user_id = ?
               ORDER BY id DESC LIMIT 1""",
            (session_id, user_id),
        ).fetchone()

    if row is None or row["pdf_data"] is None:
        return None
    return bytes(row["pdf_data"])


def get_sessions_by_user(user_id: int) -> list[dict]:
    with _connect() as connection:
        rows = connection.execute(
            """SELECT sessions.*,
                      (SELECT id FROM meeting_transcripts
                                             WHERE session_id = sessions.id AND user_id = sessions.user_id
                                                 AND pdf_data IS NOT NULL
                       ORDER BY id DESC LIMIT 1) AS meeting_transcript_id
               FROM sessions WHERE user_id = ? ORDER BY id DESC""",
            (user_id,),
        ).fetchall()

    sessions = []

    for row in rows:
        segment_rows = connection.execute(
            "SELECT id, transcript, translations, risk_analysis, created_at FROM segments WHERE session_id = ? ORDER BY id",
            (row["id"],),
        ).fetchall()
        sessions.append(
            {
                "id": row["id"],
                "createdAt": row["created_at"],
                "sourceLanguage": row["source_language"],
                "targetLanguages": json.loads(row["target_languages"]),
                "userId": row["user_id"],
                "meetingTranscriptId": row["meeting_transcript_id"],
                "pdfAvailable": row["meeting_transcript_id"] is not None,
                "segments": [
                    {
                        "id": segment["id"],
                        "transcript": segment["transcript"],
                        "translations": json.loads(segment["translations"]),
                        "riskAnalysis": json.loads(segment["risk_analysis"]) if segment["risk_analysis"] else None,
                        "createdAt": segment["created_at"],
                    }
                    for segment in segment_rows
                ],
            }
        )

    return sessions


def get_session(session_id: int, user_id: int | None = None) -> dict | None:
    with _connect() as connection:
        if user_id is None:
            session = connection.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        else:
            session = connection.execute(
                "SELECT * FROM sessions WHERE id = ? AND user_id = ?",
                (session_id, user_id),
            ).fetchone()

        if session is None:
            return None

        segments = connection.execute(
            "SELECT id, transcript, translations, risk_analysis, created_at FROM segments WHERE session_id = ? ORDER BY id",
            (session_id,),
        ).fetchall()

    return {
        "id": session["id"],
        "createdAt": session["created_at"],
        "sourceLanguage": session["source_language"],
        "targetLanguages": json.loads(session["target_languages"]),
        "userId": session["user_id"],
        "segments": [
            {
                "id": segment["id"],
                "transcript": segment["transcript"],
                "translations": json.loads(segment["translations"]),
                "riskAnalysis": json.loads(segment["risk_analysis"]) if segment["risk_analysis"] else None,
                "createdAt": segment["created_at"],
            }
            for segment in segments
        ],
    }


def get_analysis_summary(user_id: int) -> dict:
    with _connect() as connection:
        rows = connection.execute(
            """SELECT segments.id, segments.transcript, segments.translations, segments.risk_analysis,
                      segments.created_at, COALESCE(segments.source_language, sessions.source_language)
                      AS source_language, NULL AS context, 'recording' AS origin
               FROM segments
               JOIN sessions ON sessions.id = segments.session_id
               WHERE sessions.user_id = ?
               UNION ALL
               SELECT id, transcript, translations, risk_analysis, created_at, source_language, context, 'review'
               FROM analysis_reviews WHERE user_id = ?
               UNION ALL
               SELECT interpretations.id, interpretations.transcript, interpretations.translations,
                      NULL, interpretations.created_at, interpretations.source_language, NULL, 'session'
               FROM interpretations JOIN participants ON participants.id = interpretations.participant_id
               JOIN interpretation_sessions r ON r.id = interpretations.interpretation_session_id
               WHERE participants.user_id = ?
                 AND (COALESCE(json_extract(r.room_options, '$.transcript_access'), 'participants') != 'host'
                      OR r.creator_user_id = ?)
               ORDER BY created_at DESC, id DESC""",
            (user_id, user_id, user_id, user_id),
        ).fetchall()

    risk_counts = {"high": 0, "medium-high": 0, "medium": 0, "low": 0}
    category_counts = {}
    finding_counts = {}
    trends = {}
    statements = []
    ambiguity_count = uncertainty_count = attribution_count = escalatory_count = 0

    for row in rows:
        risk = json.loads(row["risk_analysis"]) if row["risk_analysis"] else detect_risk(row["transcript"])
        level = risk.get("risk_level", "low")
        if level not in risk_counts:
            level = "low"
        risk_counts[level] += 1

        for category in risk.get("risk_categories", []):
            category_counts[category] = category_counts.get(category, 0) + 1

        day = trends.setdefault(row["created_at"][:10], {"analyzed": 0, "count": 0})
        day["analyzed"] += 1
        day["count"] += bool(risk.get("ambiguity"))
        ambiguity_count += bool(risk.get("ambiguity"))
        uncertainty_count += bool(risk.get("uncertainty"))
        attribution_count += bool(risk.get("attribution_risk"))
        escalatory_count += bool(risk.get("escalatory_language"))

        translations = json.loads(row["translations"])
        context = json.loads(row["context"]) if row["context"] else None
        review = build_statement_review(row["transcript"], translations, risk, row["source_language"], context)
        for finding in review["findings"]:
            count = finding_counts.setdefault(finding["title"], 0)
            finding_counts[finding["title"]] = count + (finding["level"] in {"medium", "high"})
        if len(statements) < 100:
            statements.append({
                **review,
                "id": row["id"],
                "origin": row["origin"],
                "transcript": row["transcript"],
                "translations": translations,
                "riskAnalysis": risk,
                "createdAt": row["created_at"],
            })

    return {
        "totalStatements": len(rows),
        "highRiskStatements": risk_counts["high"],
        "mediumRiskStatements": risk_counts["medium-high"] + risk_counts["medium"],
        "lowRiskStatements": risk_counts["low"],
        "riskCounts": risk_counts,
        "ambiguityCount": ambiguity_count,
        "uncertaintyCount": uncertainty_count,
        "attributionRiskCount": attribution_count,
        "escalatoryLanguageCount": escalatory_count,
        "translationUncertaintyCount": finding_counts.get("Translation uncertainty", 0),
        "categoryCounts": category_counts,
        "findingCounts": finding_counts,
        "trends": [
            {"date": day, **counts}
            for day, counts in sorted(trends.items())
        ],
        "statements": statements,
    }


def save_analysis_review(
    user_id: int,
    transcript: str,
    translations: dict[str, str],
    risk: dict,
    source_language: str,
    context: dict,
) -> int:
    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO analysis_reviews
               (user_id, transcript, translations, risk_analysis, source_language, context, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                user_id, transcript, json.dumps(translations, ensure_ascii=False),
                json.dumps(risk, ensure_ascii=False), source_language,
                json.dumps(context, ensure_ascii=False), datetime.now(timezone.utc).isoformat(),
            ),
        )
        return int(cursor.lastrowid)


def create_access_token(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    with _connect() as connection:
        connection.execute("DELETE FROM access_tokens WHERE expires_at <= ?", (now.isoformat(),))
        connection.execute(
            "INSERT INTO access_tokens (digest, user_id, expires_at) VALUES (?, ?, ?)",
            (_digest(token), user_id, (now + timedelta(days=7)).isoformat()),
        )
    return token


def create_guest_workspace() -> dict:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    created = now.isoformat()
    expires = (now + GUEST_WORKSPACE_TTL).isoformat()
    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO users (name, email, password, role, created_at, last_login_at, updated_at)
               VALUES ('Guest', ?, 'disabled', 'guest', ?, ?, ?)""",
            (f"{secrets.token_hex(16)}@workspace.invalid", created, created, created),
        )
        user_id = int(cursor.lastrowid)
        connection.execute(
            "INSERT INTO access_tokens (digest, user_id, expires_at) VALUES (?, ?, ?)",
            (_digest(token), user_id, expires),
        )
    return {"id": user_id, "accessToken": token, "expiresAt": expires}


def get_access_token_identity(token: str) -> dict | None:
    with _connect() as connection:
        user = connection.execute(
            """SELECT users.id, users.role, access_tokens.expires_at
               FROM access_tokens JOIN users ON users.id = access_tokens.user_id
               WHERE digest = ? AND expires_at > ?""",
            (_digest(token), datetime.now(timezone.utc).isoformat()),
        ).fetchone()
    return dict(user) if user else None


def get_access_token_user(token: str) -> int | None:
    user = get_access_token_identity(token)
    return user["id"] if user else None


def prune_guest_workspaces() -> None:
    cutoff = (datetime.now(timezone.utc) - GUEST_WORKSPACE_TTL).isoformat()
    guests = "SELECT id FROM users WHERE role = 'guest' AND created_at <= ?"
    sessions = f"SELECT id FROM sessions WHERE user_id IN ({guests})"
    rooms = f"SELECT id FROM interpretation_sessions WHERE creator_user_id IN ({guests})"
    with _connect() as connection:
        if connection.execute(f"{guests} LIMIT 1", (cutoff,)).fetchone() is None:
            return
        connection.execute(f"DELETE FROM segments WHERE session_id IN ({sessions})", (cutoff,))
        connection.execute(f"DELETE FROM interpretations WHERE interpretation_session_id IN ({rooms})", (cutoff,))
        connection.execute(f"DELETE FROM participants WHERE interpretation_session_id IN ({rooms})", (cutoff,))
        connection.execute(
            f"UPDATE participants SET user_id = NULL, access_digest = NULL WHERE user_id IN ({guests})", (cutoff,)
        )
        connection.execute(f"DELETE FROM interpretation_sessions WHERE creator_user_id IN ({guests})", (cutoff,))
        for table in ("analysis_reviews", "host_glossaries", "meeting_transcripts", "sessions", "access_tokens"):
            connection.execute(f"DELETE FROM {table} WHERE user_id IN ({guests})", (cutoff,))
        connection.execute("DELETE FROM users WHERE role = 'guest' AND created_at <= ?", (cutoff,))


def revoke_access_token(token: str) -> None:
    with _connect() as connection:
        connection.execute("DELETE FROM access_tokens WHERE digest = ?", (_digest(token),))


def get_user_by_email(email: str) -> dict | None:
    normalized_email = (email or "").strip().lower()

    if not normalized_email:
        return None

    with _connect() as connection:
        row = connection.execute(
            "SELECT id, name, email, password, role, created_at, last_login_at, updated_at FROM users WHERE email = ?",
            (normalized_email,),
        ).fetchone()

    if row is None:
        return None

    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "password": row["password"],
        "role": row["role"] or "user",
        "created_at": row["created_at"],
        "last_login_at": row["last_login_at"],
        "updated_at": row["updated_at"],
    }


def authenticate_user(email: str, password: str) -> dict | None:
    user = get_user_by_email(email)
    if not user or user["role"] == "guest" or not _password_matches(password, user["password"]):
        return None
    now = datetime.now(timezone.utc).isoformat()
    current_hash = user.pop("password")
    upgraded_hash = current_hash if current_hash.startswith("pbkdf2:") else _hash_password(password)
    with _connect() as conn:
        changed = conn.execute(
            "UPDATE users SET password = ?, last_login_at = ?, updated_at = ? WHERE id = ? AND password = ?",
            (upgraded_hash, now, now, user["id"], current_hash),
        )
        if not changed.rowcount:
            return None
    user["last_login_at"] = now
    return user


def create_user(name: str, email: str, password: str) -> dict | None:
    normalized_email = (email or "").strip().lower()
    trimmed_name = (name or "").strip()
    password = password or ""

    if not trimmed_name or not normalized_email or not password:
        return None

    existing_user = get_user_by_email(normalized_email)

    if existing_user is not None:
        return None

    now = datetime.now(timezone.utc).isoformat()
    hashed_password = _hash_password(password)

    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO users (name, email, password, created_at, last_login_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING""",
            (trimmed_name, normalized_email, hashed_password, now, now, now),
        )
        if not cursor.rowcount:
            return None

    created_user = get_user_by_email(normalized_email)

    if created_user is None:
        return None

    return {
        "id": created_user["id"],
        "name": created_user.get("name"),
        "email": created_user["email"],
        "role": created_user.get("role", "user"),
        "created_at": created_user["created_at"],
        "last_login_at": created_user["last_login_at"],
    }


# ========== MULTI-DEVICE INTERPRETATION SESSION FUNCTIONS ==========


def create_interpretation_session(
    session_code: str,
    creator_user_id: int | None = None,
    title: str | None = None,
    description: str | None = None,
    room_options: dict | None = None,
) -> int:
    """Create a new multi-device interpretation session."""
    now = datetime.now(timezone.utc).isoformat()
    
    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO interpretation_sessions 
               (session_code, creator_user_id, title, description, created_at, is_active, room_options, glossary)
               VALUES (?, ?, ?, ?, ?, 1, ?, COALESCE((SELECT glossary FROM host_glossaries WHERE user_id = ?), '[]'))""",
            (session_code, creator_user_id, title, description, now, json.dumps(room_options or {}), creator_user_id),
        )
        return int(cursor.lastrowid)


def get_interpretation_session(session_code: str) -> dict | None:
    """Get interpretation session by code."""
    with _connect() as connection:
        session = connection.execute(
            """SELECT room.* FROM interpretation_sessions room
               LEFT JOIN users host ON host.id = room.creator_user_id
               WHERE room.session_code = ? AND (COALESCE(host.role, '') != 'guest' OR host.created_at > ?)""",
            (session_code, (datetime.now(timezone.utc) - GUEST_WORKSPACE_TTL).isoformat()),
        ).fetchone()
        
        if session is None:
            return None
        
        return {
            "id": session["id"],
            "sessionCode": session["session_code"],
            "creatorUserId": session["creator_user_id"],
            "title": session["title"],
            "description": session["description"],
            "createdAt": session["created_at"],
            "isActive": bool(session["is_active"]),
            "roomOptions": json.loads(session["room_options"]),
        }


def add_participant(
    interpretation_session_id: int,
    participant_name: str,
    participant_language: str,
    user_id: int | None = None,
    access_digest: str | None = None,
) -> dict:
    """Add a participant to an interpretation session."""
    now = datetime.now(timezone.utc).isoformat()
    
    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO participants
               (interpretation_session_id, participant_name, participant_language, user_id, joined_at, access_digest)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (interpretation_session_id, participant_name, participant_language, user_id, now, access_digest),
        )
        participant_id = int(cursor.lastrowid)
        
        participant = connection.execute(
            "SELECT * FROM participants WHERE id = ?",
            (participant_id,),
        ).fetchone()
    
    return {
        "id": participant["id"],
        "interpretationSessionId": participant["interpretation_session_id"],
        "participantName": participant["participant_name"],
        "participantLanguage": participant["participant_language"],
        "userId": participant["user_id"],
        "joinedAt": participant["joined_at"],
        "socketId": participant["socket_id"],
    }


def get_session_participants(interpretation_session_id: int) -> list[dict]:
    """Get all participants in a session."""
    with _connect() as connection:
        participants = connection.execute(
            """SELECT * FROM participants 
               WHERE interpretation_session_id = ? 
               ORDER BY joined_at""",
            (interpretation_session_id,),
        ).fetchall()
    
    return [
        {
            "id": p["id"],
            "interpretationSessionId": p["interpretation_session_id"],
            "participantName": p["participant_name"],
            "participantLanguage": p["participant_language"],
            "userId": p["user_id"],
            "joinedAt": p["joined_at"],
            "socketId": p["socket_id"],
        }
        for p in participants
    ]


def save_interpretation(
    interpretation_session_id: int,
    participant_id: int,
    source_language: str,
    transcript: str,
    translations: dict,
    risk_analysis: dict | None = None,
) -> int | None:
    """Save an interpretation (transcription + translations + risk analysis)."""
    now = datetime.now(timezone.utc).isoformat()
    
    with _connect() as connection:
        cursor = connection.execute(
            """INSERT INTO interpretations
               (interpretation_session_id, participant_id, source_language, transcript, translations, risk_analysis, created_at)
               SELECT ?, ?, ?, ?, ?, ?, ?
               FROM interpretation_sessions
               WHERE id = ? AND is_active = 1 AND COALESCE(json_extract(room_options, '$.recording'), 1) = 1""",
            (
                interpretation_session_id,
                participant_id,
                source_language,
                transcript,
                json.dumps(translations, ensure_ascii=False),
                json.dumps(risk_analysis, ensure_ascii=False) if risk_analysis else None,
                now,
                interpretation_session_id,
            ),
        )
        return int(cursor.lastrowid) if cursor.rowcount else None


def get_session_interpretations(interpretation_session_id: int) -> list[dict]:
    """Get all interpretations from a session."""
    with _connect() as connection:
        interpretations = connection.execute(
            """SELECT i.*, p.participant_name, p.participant_language
               FROM interpretations i
               JOIN participants p ON i.participant_id = p.id
               WHERE i.interpretation_session_id = ?
               ORDER BY i.created_at""",
            (interpretation_session_id,),
        ).fetchall()
    
    return [
        {
            "id": interp["id"],
            "interpretationSessionId": interp["interpretation_session_id"],
            "participantId": interp["participant_id"],
            "participantName": interp["participant_name"],
            "participantLanguage": interp["participant_language"],
            "sourceLanguage": interp["source_language"],
            "transcript": interp["transcript"],
            "translations": json.loads(interp["translations"]),
            "riskAnalysis": json.loads(interp["risk_analysis"]) if interp["risk_analysis"] else None,
            "createdAt": interp["created_at"],
            "revision": interp["revision"],
        }
        for interp in interpretations
    ]


def update_participant_socket_id(participant_id: int, socket_id: str) -> None:
    """Update socket ID for a participant."""
    with _connect() as connection:
        connection.execute(
            "UPDATE participants SET socket_id = ? WHERE id = ?",
            (socket_id, participant_id),
        )


def update_participant_language(participant_id: int, language_code: str) -> dict | None:
    """Update a participant's preferred output language for the session."""
    normalized = (language_code or "").strip().lower()
    if not normalized:
        return None

    with _connect() as connection:
        participant = connection.execute(
            "SELECT * FROM participants WHERE id = ?",
            (participant_id,),
        ).fetchone()
        if participant is None:
            return None

        connection.execute(
            "UPDATE participants SET participant_language = ? WHERE id = ?",
            (normalized, participant_id),
        )

        refreshed = connection.execute(
            "SELECT * FROM participants WHERE id = ?",
            (participant_id,),
        ).fetchone()

    return {
        "id": refreshed["id"],
        "interpretationSessionId": refreshed["interpretation_session_id"],
        "participantName": refreshed["participant_name"],
        "participantLanguage": refreshed["participant_language"],
        "userId": refreshed["user_id"],
        "joinedAt": refreshed["joined_at"],
        "socketId": refreshed["socket_id"],
    }


def deactivate_interpretation_session(interpretation_session_id: int) -> None:
    """Mark a session as inactive."""
    with _connect() as connection:
        connection.execute(
            "UPDATE interpretation_sessions SET is_active = 0 WHERE id = ?",
            (interpretation_session_id,),
        )
