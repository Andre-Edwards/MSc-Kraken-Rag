from __future__ import annotations

import json
from secrets import compare_digest

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.api.deps import get_current_user, require_admin
from app.core.config import settings
from app.core.database import get_connection, get_retrieval_settings, utc_now
from app.models import VALID_STRATEGIES
from app.schemas import ChatRequest, CitationClickRequest, FeedbackRequest, HumanAuditRequest
from app.services.rag import answer_question
from app.services.supabase_audit import mirror_audit_event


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
                   corpus_version, index_version, human_audit_prompted, human_audit_prompt_reason,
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
        conn.execute(
            """
            DELETE FROM human_audits
            WHERE chat_log_id IN (
                SELECT id FROM chat_logs WHERE user_id = ?
            )
            """,
            (user["id"],),
        )
        conn.execute(
            """
            DELETE FROM citation_events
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
        conn.execute(
            """
            DELETE FROM human_audits
            WHERE chat_log_id IN (
                SELECT id FROM chat_logs WHERE session_id = ? AND user_id = ?
            )
            """,
            (chat_log_id, user["id"]),
        )
        conn.execute(
            """
            DELETE FROM citation_events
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
    created_at = utc_now()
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
                created_at,
            ),
        )
    feedback_id = cur.lastrowid
    mirror_audit_event(
        "feedback",
        {
            "feedback_id": feedback_id,
            "chat_log_id": payload.chat_log_id,
            "feedback_type": payload.feedback_type,
            "rating": payload.rating,
            "comment": payload.comment,
        },
        local_id=feedback_id,
        user_id=user["id"],
        chat_log_id=payload.chat_log_id,
        created_at=created_at,
    )
    return {"ok": True, "feedback_id": feedback_id}


@router.post("/human-audit")
def human_audit(payload: HumanAuditRequest, user: dict = Depends(get_current_user)) -> dict:
    verdict = payload.overall_verdict.strip().lower()
    if verdict not in {"pass", "partial", "fail", "unable_to_judge"}:
        raise HTTPException(status_code=400, detail="Invalid overall verdict")
    confidence = payload.reviewer_confidence.strip().lower()
    if confidence not in {"low", "medium", "high"}:
        raise HTTPException(status_code=400, detail="Invalid reviewer confidence")

    allowed_tags = {
        "wrong_document",
        "citation_mismatch",
        "missing_detail",
        "too_broad",
        "too_vague",
        "unsupported_claim",
        "unnecessary_refusal",
        "should_refuse",
        "good_answer",
        "unable_to_judge",
    }
    issue_tags = [tag for tag in payload.issue_tags if tag in allowed_tags]
    audit_payload = {
        "chat_log_id": payload.chat_log_id,
        "groundedness_score": payload.groundedness_score,
        "citation_score": payload.citation_score,
        "relevance_score": payload.relevance_score,
        "completeness_score": payload.completeness_score,
        "clarity_score": payload.clarity_score,
        "overall_verdict": verdict,
        "issue_tags": issue_tags,
        "comment": payload.comment,
        "reviewer_confidence": confidence,
    }

    with get_connection() as conn:
        chat_log = conn.execute(
            """
            SELECT id, judge_json
            FROM chat_logs
            WHERE id = ? AND user_id = ?
            """,
            (payload.chat_log_id, user["id"]),
        ).fetchone()
        if chat_log is None:
            raise HTTPException(status_code=404, detail="Chat log not found")
        judge = _decode_json(chat_log["judge_json"])
        llm_overall_score = None
        if isinstance(judge, dict):
            try:
                llm_overall_score = int(judge.get("overall_score"))
            except (TypeError, ValueError):
                llm_overall_score = None
        now = utc_now()
        conn.execute(
            """
            INSERT INTO human_audits (
                user_id, chat_log_id, groundedness_score, citation_score, relevance_score,
                completeness_score, clarity_score, overall_verdict, issue_tags_json,
                comment, reviewer_confidence, llm_judge_json_snapshot, llm_overall_score,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, chat_log_id) DO UPDATE SET
                groundedness_score = excluded.groundedness_score,
                citation_score = excluded.citation_score,
                relevance_score = excluded.relevance_score,
                completeness_score = excluded.completeness_score,
                clarity_score = excluded.clarity_score,
                overall_verdict = excluded.overall_verdict,
                issue_tags_json = excluded.issue_tags_json,
                comment = excluded.comment,
                reviewer_confidence = excluded.reviewer_confidence,
                llm_judge_json_snapshot = excluded.llm_judge_json_snapshot,
                llm_overall_score = excluded.llm_overall_score,
                updated_at = excluded.updated_at
            """,
            (
                user["id"],
                payload.chat_log_id,
                payload.groundedness_score,
                payload.citation_score,
                payload.relevance_score,
                payload.completeness_score,
                payload.clarity_score,
                verdict,
                json.dumps(issue_tags),
                payload.comment,
                confidence,
                chat_log["judge_json"],
                llm_overall_score,
                now,
                now,
            ),
        )
        row = conn.execute(
            "SELECT id FROM human_audits WHERE user_id = ? AND chat_log_id = ?",
            (user["id"], payload.chat_log_id),
        ).fetchone()
    human_audit_id = row["id"]
    audit_payload["human_audit_id"] = human_audit_id
    audit_payload["llm_overall_score"] = llm_overall_score
    audit_payload["llm_judge"] = judge
    mirror_audit_event(
        "human_audit",
        audit_payload,
        local_id=human_audit_id,
        user_id=user["id"],
        chat_log_id=payload.chat_log_id,
        created_at=now,
    )
    return {"ok": True, "human_audit_id": human_audit_id}


@router.post("/citation-click")
def citation_click(payload: CitationClickRequest, user: dict = Depends(get_current_user)) -> dict:
    created_at = utc_now()
    with get_connection() as conn:
        if payload.chat_log_id is not None:
            row = conn.execute(
                "SELECT id FROM chat_logs WHERE id = ? AND user_id = ?",
                (payload.chat_log_id, user["id"]),
            ).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Chat log not found")
        cur = conn.execute(
            """
            INSERT INTO citation_events (
                user_id, chat_log_id, citation_label, chunk_id, file_name,
                page_start, page_end, source_strategy, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user["id"],
                payload.chat_log_id,
                payload.citation_label,
                payload.chunk_id,
                payload.file_name,
                payload.page_start,
                payload.page_end,
                payload.source_strategy,
                created_at,
            ),
        )
    citation_event_id = cur.lastrowid
    mirror_audit_event(
        "citation_click",
        {
            "citation_event_id": citation_event_id,
            "chat_log_id": payload.chat_log_id,
            "citation_label": payload.citation_label,
            "chunk_id": payload.chunk_id,
            "file_name": payload.file_name,
            "page_start": payload.page_start,
            "page_end": payload.page_end,
            "source_strategy": payload.source_strategy,
        },
        local_id=citation_event_id,
        user_id=user["id"],
        chat_log_id=payload.chat_log_id,
        created_at=created_at,
    )
    return {"ok": True, "citation_event_id": citation_event_id}


@router.get("/admin-metrics")
def admin_metrics(_: dict = Depends(require_admin)) -> dict:
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_chats,
                COUNT(DISTINCT user_id) AS active_users,
                AVG(retrieval_score) AS avg_retrieval_score,
                SUM(CASE WHEN refused = 1 THEN 1 ELSE 0 END) AS refusals,
                SUM(CASE WHEN human_audit_prompted = 1 THEN 1 ELSE 0 END) AS human_audit_prompts
            FROM chat_logs
            """
        ).fetchone()
        audit_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_human_audits,
                AVG((groundedness_score + citation_score + relevance_score + completeness_score + clarity_score) / 5.0) AS avg_human_score,
                AVG(llm_overall_score) AS avg_llm_score_snapshot,
                SUM(CASE WHEN overall_verdict = 'pass' THEN 1 ELSE 0 END) AS human_pass,
                SUM(CASE WHEN overall_verdict = 'partial' THEN 1 ELSE 0 END) AS human_partial,
                SUM(CASE WHEN overall_verdict = 'fail' THEN 1 ELSE 0 END) AS human_fail,
                SUM(CASE WHEN overall_verdict = 'unable_to_judge' THEN 1 ELSE 0 END) AS human_unable_to_judge
            FROM human_audits
            """
        ).fetchone()
        citation_row = conn.execute(
            "SELECT COUNT(*) AS citation_clicks FROM citation_events"
        ).fetchone()
    return {
        "total_chats": row["total_chats"] or 0,
        "active_users": row["active_users"] or 0,
        "avg_retrieval_score": row["avg_retrieval_score"],
        "refusals": row["refusals"] or 0,
        "human_audit_prompts": row["human_audit_prompts"] or 0,
        "total_human_audits": audit_row["total_human_audits"] or 0,
        "avg_human_score": audit_row["avg_human_score"],
        "avg_llm_score_snapshot": audit_row["avg_llm_score_snapshot"],
        "human_verdicts": {
            "pass": audit_row["human_pass"] or 0,
            "partial": audit_row["human_partial"] or 0,
            "fail": audit_row["human_fail"] or 0,
            "unable_to_judge": audit_row["human_unable_to_judge"] or 0,
        },
        "citation_clicks": citation_row["citation_clicks"] or 0,
    }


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
        human_audits = [dict(row) for row in conn.execute("SELECT * FROM human_audits ORDER BY id").fetchall()]
        citation_events = [dict(row) for row in conn.execute("SELECT * FROM citation_events ORDER BY id").fetchall()]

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
        "human_audits": human_audits,
        "citation_events": citation_events,
    }
