from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator

from app.core.config import settings
from app.core.security import hash_password


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    path = settings.resolve_sqlite_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                full_name TEXT,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS chat_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                question TEXT NOT NULL,
                answer TEXT NOT NULL,
                chunking_strategy TEXT NOT NULL,
                citations_json TEXT NOT NULL,
                evidence_json TEXT NOT NULL,
                judge_json TEXT,
                retrieval_score REAL,
                refused INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS feedback (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                chat_log_id INTEGER,
                rating INTEGER,
                comment TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id),
                FOREIGN KEY(chat_log_id) REFERENCES chat_logs(id)
            );
            """
        )


def seed_demo_user() -> None:
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE lower(email) = lower(?)",
            (settings.demo_email,),
        ).fetchone()
        if existing:
            return
        conn.execute(
            """
            INSERT INTO users (email, full_name, password_hash, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                settings.demo_email,
                "Demo User",
                hash_password(settings.demo_password),
                utc_now(),
            ),
        )
