from __future__ import annotations

import json
from secrets import compare_digest

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_connection, get_retrieval_settings, utc_now
from app.models import VALID_STRATEGIES
from app.schemas import ChatRequest, FeedbackRequest
from app.services.rag import answer_question


router = APIRouter()


def _decode_json(value: str | None) -> object | None:
    if value is None:
        return None
    return json.loads(value)


def _decode_chat_row(row: dict) -> dict:
    item = dict(row)
    item["citations"] = _decode_json(item.pop("citations_json"))
    item["evidence"] = _decode_json(item.pop("evidence_json"))
    item["judge"] = _decode_json(item.pop("judge_json"))
    return item


@router.post("/query")
def query(payload: ChatRequest, user: dict = Depends(get_current_user)) -> dict:
    retrieval_settings = get_retrieval_settings()
    strategy = retrieval_settings["chunking_strategy"]
    top_k = retrieval_settings["top_k"]
    run_judge = retrieval_settings["run_judge"]
    metadata_rerank_enabled = retrieval_settings["metadata_rerank_enabled"]
    if strategy not in VALID_STRATEGIES:
        raise HTTPException(status_code=400, detail="Invalid chunking strategy")
    if payload.session_id is not None:
        with get_connection() as conn:
            session = conn.execute(
                "SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?",
                (payload.session_id, user["id"]),
            ).fetchone()
        if session is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
    try:
        return answer_question(
            user_id=user["id"],
            question=payload.question,
            strategy=strategy,
            top_k=top_k,
            run_judge=run_judge,
            metadata_rerank_enabled=metadata_rerank_enabled,
            session_id=payload.session_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/history")
def history(user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT s.id, s.title, s.created_at, s.updated_at,
                   COUNT(l.id) AS message_count,
                   (
                       SELECT question
                       FROM chat_logs latest
                       WHERE latest.session_id = s.id
                       ORDER BY latest.id DESC
                       LIMIT 1
                   ) AS latest_question
            FROM chat_sessions s
            JOIN chat_logs l ON l.session_id = s.id
            WHERE s.user_id = ?
            GROUP BY s.id
            ORDER BY s.updated_at DESC
            LIMIT 30
            """,
            (user["id"],),
        ).fetchall()
    return {"items": [dict(row) for row in rows]}


@router.get("/history/{session_id}")
def history_session(session_id: int, user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        session = conn.execute(
            """
            SELECT id, title, created_at, updated_at
            FROM chat_sessions
            WHERE id = ? AND user_id = ?
            """,
            (session_id, user["id"]),
        ).fetchone()
        if session is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        rows = conn.execute(
            """
            SELECT id, session_id, question, answer, chunking_strategy, citations_json, evidence_json,
                   judge_json, retrieval_score, refused, top_k, run_judge, retrieved_count,
                   embedding_model, generation_model, judge_model,
                   embedding_latency_ms, vector_query_latency_ms,
                   generation_latency_ms, judge_latency_ms, total_latency_ms,
                   created_at
            FROM chat_logs
            WHERE session_id = ? AND user_id = ?
            ORDER BY id ASC
            """,
            (session_id, user["id"]),
        ).fetchall()
    return {
        "session": dict(session),
        "items": [_decode_chat_row(dict(row)) for row in rows],
    }


@router.delete("/history")
def clear_history(user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        conn.execute(
            """
            DELETE FROM feedback
            WHERE chat_log_id IN (
                SELECT id FROM chat_logs WHERE user_id = ?
            )
            """,
            (user["id"],),
        )
        cur = conn.execute("DELETE FROM chat_logs WHERE user_id = ?", (user["id"],))
        conn.execute("DELETE FROM chat_sessions WHERE user_id = ?", (user["id"],))
    return {"ok": True, "deleted": cur.rowcount}


@router.delete("/history/{chat_log_id}")
def delete_history_item(chat_log_id: int, user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?",
            (chat_log_id, user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        conn.execute(
            """
            DELETE FROM feedback
            WHERE chat_log_id IN (
                SELECT id FROM chat_logs WHERE session_id = ? AND user_id = ?
            )
            """,
            (chat_log_id, user["id"]),
        )
        cur = conn.execute(
            "DELETE FROM chat_logs WHERE session_id = ? AND user_id = ?",
            (chat_log_id, user["id"]),
        )
        conn.execute("DELETE FROM chat_sessions WHERE id = ? AND user_id = ?", (chat_log_id, user["id"]))
    return {"ok": True, "deleted": cur.rowcount}


@router.post("/feedback")
def feedback(payload: FeedbackRequest, user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO feedback (user_id, chat_log_id, feedback_type, rating, comment, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                user["id"],
                payload.chat_log_id,
                payload.feedback_type,
                payload.rating,
                payload.comment,
                utc_now(),
            ),
        )
    return {"ok": True, "feedback_id": cur.lastrowid}


@router.get("/export")
def export_logs(
    _: dict = Depends(get_current_user),
    x_admin_token: str | None = Header(default=None),
) -> dict:
    if not settings.admin_export_token:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin export is disabled. Set ADMIN_EXPORT_TOKEN to enable it.",
        )
    if not x_admin_token or not compare_digest(x_admin_token, settings.admin_export_token):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid admin export token")

    with get_connection() as conn:
        users = [
            dict(row)
            for row in conn.execute(
                "SELECT id, email, full_name, role, created_at FROM users ORDER BY id"
            ).fetchall()
        ]
        chat_sessions = [dict(row) for row in conn.execute("SELECT * FROM chat_sessions ORDER BY id").fetchall()]
        chat_logs = [dict(row) for row in conn.execute("SELECT * FROM chat_logs ORDER BY id").fetchall()]
        feedback_rows = [dict(row) for row in conn.execute("SELECT * FROM feedback ORDER BY id").fetchall()]

    for item in chat_logs:
        item["citations"] = _decode_json(item.pop("citations_json"))
        item["evidence"] = _decode_json(item.pop("evidence_json"))
        item["judge"] = _decode_json(item.pop("judge_json"))

    return {
        "exported_at": utc_now(),
        "users": users,
        "chat_sessions": chat_sessions,
        "chat_logs": chat_logs,
        "feedback": feedback_rows,
    }
