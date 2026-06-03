from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator

from app.core.config import settings
from app.core.security import hash_password


def seeded_testing_accounts() -> list[dict[str, str]]:
    return [
        {
            "email": f"{settings.testing_account_email_prefix}{index:02d}@{settings.testing_account_domain}",
            "full_name": f"Testing User {index:02d}",
            "password": f"{settings.testing_account_password_prefix}{index:02d}",
        }
        for index in range(1, settings.testing_account_count + 1)
    ]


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
                top_k INTEGER,
                run_judge INTEGER NOT NULL DEFAULT 0,
                retrieved_count INTEGER,
                citations_json TEXT NOT NULL,
                evidence_json TEXT NOT NULL,
                judge_json TEXT,
                retrieval_score REAL,
                refused INTEGER NOT NULL DEFAULT 0,
                embedding_model TEXT,
                generation_model TEXT,
                judge_model TEXT,
                embedding_latency_ms INTEGER,
                vector_query_latency_ms INTEGER,
                generation_latency_ms INTEGER,
                judge_latency_ms INTEGER,
                total_latency_ms INTEGER,
                generation_prompt_tokens INTEGER,
                generation_completion_tokens INTEGER,
                generation_total_tokens INTEGER,
                judge_prompt_tokens INTEGER,
                judge_completion_tokens INTEGER,
                judge_total_tokens INTEGER,
                created_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS feedback (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                chat_log_id INTEGER,
                feedback_type TEXT,
                rating INTEGER,
                comment TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id),
                FOREIGN KEY(chat_log_id) REFERENCES chat_logs(id)
            );
            """
        )
        _ensure_columns(conn)


def _ensure_columns(conn: sqlite3.Connection) -> None:
    chat_log_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(chat_logs)").fetchall()
    }
    chat_log_additions = {
        "top_k": "INTEGER",
        "run_judge": "INTEGER NOT NULL DEFAULT 0",
        "retrieved_count": "INTEGER",
        "embedding_model": "TEXT",
        "generation_model": "TEXT",
        "judge_model": "TEXT",
        "embedding_latency_ms": "INTEGER",
        "vector_query_latency_ms": "INTEGER",
        "generation_latency_ms": "INTEGER",
        "judge_latency_ms": "INTEGER",
        "total_latency_ms": "INTEGER",
        "generation_prompt_tokens": "INTEGER",
        "generation_completion_tokens": "INTEGER",
        "generation_total_tokens": "INTEGER",
        "judge_prompt_tokens": "INTEGER",
        "judge_completion_tokens": "INTEGER",
        "judge_total_tokens": "INTEGER",
    }
    for column, definition in chat_log_additions.items():
        if column not in chat_log_columns:
            conn.execute(f"ALTER TABLE chat_logs ADD COLUMN {column} {definition}")

    feedback_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(feedback)").fetchall()
    }
    if "feedback_type" not in feedback_columns:
        conn.execute("ALTER TABLE feedback ADD COLUMN feedback_type TEXT")


def _seed_user(conn: sqlite3.Connection, email: str, full_name: str, password: str) -> None:
    existing = conn.execute(
        "SELECT id FROM users WHERE lower(email) = lower(?)",
        (email,),
    ).fetchone()
    if existing:
        return
    conn.execute(
        """
        INSERT INTO users (email, full_name, password_hash, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (
            email,
            full_name,
            hash_password(password),
            utc_now(),
        ),
    )


def seed_demo_user() -> None:
    with get_connection() as conn:
        _seed_user(conn, settings.demo_email, "Demo User", settings.demo_password)
        if settings.seed_testing_users:
            for account in seeded_testing_accounts():
                _seed_user(
                    conn,
                    account["email"],
                    account["full_name"],
                    account["password"],
                )
