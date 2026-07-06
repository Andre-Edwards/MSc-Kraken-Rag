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
                role TEXT NOT NULL DEFAULT 'user',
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

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        _ensure_columns(conn)
        _seed_app_settings(conn)


def _ensure_columns(conn: sqlite3.Connection) -> None:
    user_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()
    }
    if "role" not in user_columns:
        conn.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")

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


def _seed_app_settings(conn: sqlite3.Connection) -> None:
    defaults = {
        "retrieval.chunking_strategy": "structure_aware",
        "retrieval.top_k": "5",
        "retrieval.run_judge": "false",
    }
    now = utc_now()
    for key, value in defaults.items():
        conn.execute(
            """
            INSERT OR IGNORE INTO app_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            """,
            (key, value, now),
        )


def get_retrieval_settings() -> dict:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT key, value
            FROM app_settings
            WHERE key IN (
                'retrieval.chunking_strategy',
                'retrieval.top_k',
                'retrieval.run_judge'
            )
            """
        ).fetchall()
    values = {row["key"]: row["value"] for row in rows}
    return {
        "chunking_strategy": values.get("retrieval.chunking_strategy", "structure_aware"),
        "top_k": int(values.get("retrieval.top_k", "5")),
        "run_judge": values.get("retrieval.run_judge", "false").lower() == "true",
    }


def update_retrieval_settings(
    chunking_strategy: str,
    top_k: int,
    run_judge: bool,
) -> dict:
    updates = {
        "retrieval.chunking_strategy": chunking_strategy,
        "retrieval.top_k": str(top_k),
        "retrieval.run_judge": "true" if run_judge else "false",
    }
    now = utc_now()
    with get_connection() as conn:
        for key, value in updates.items():
            conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                """,
                (key, value, now),
            )
    return get_retrieval_settings()


def _seed_user(conn: sqlite3.Connection, email: str, full_name: str, password: str, role: str = "user") -> None:
    existing = conn.execute(
        "SELECT id, role FROM users WHERE lower(email) = lower(?)",
        (email,),
    ).fetchone()
    if existing:
        if existing["role"] != role:
            conn.execute(
                "UPDATE users SET role = ? WHERE id = ?",
                (role, existing["id"]),
            )
        return
    conn.execute(
        """
        INSERT INTO users (email, full_name, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            email,
            full_name,
            hash_password(password),
            role,
            utc_now(),
        ),
    )


def seed_demo_user() -> None:
    with get_connection() as conn:
        _seed_user(conn, settings.demo_email, "Demo User", settings.demo_password)
        _seed_user(conn, settings.admin_email, "Admin User", settings.admin_password, role="admin")
        if settings.seed_testing_users:
            for account in seeded_testing_accounts():
                _seed_user(
                    conn,
                    account["email"],
                    account["full_name"],
                    account["password"],
                )
