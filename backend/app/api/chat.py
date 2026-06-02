from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import get_current_user
from app.core.database import get_connection, utc_now
from app.models import VALID_STRATEGIES
from app.schemas import ChatRequest, FeedbackRequest
from app.services.rag import answer_question


router = APIRouter()


@router.post("/query")
def query(payload: ChatRequest, user: dict = Depends(get_current_user)) -> dict:
    if payload.chunking_strategy not in VALID_STRATEGIES:
        raise HTTPException(status_code=400, detail="Invalid chunking strategy")
    try:
        return answer_question(
            user_id=user["id"],
            question=payload.question,
            strategy=payload.chunking_strategy,
            top_k=payload.top_k,
            run_judge=payload.run_judge,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/history")
def history(user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, question, answer, chunking_strategy, citations_json,
                   retrieval_score, refused, created_at
            FROM chat_logs
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT 30
            """,
            (user["id"],),
        ).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item["citations"] = json.loads(item.pop("citations_json"))
        items.append(item)
    return {"items": items}


@router.post("/feedback")
def feedback(payload: FeedbackRequest, user: dict = Depends(get_current_user)) -> dict:
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO feedback (user_id, chat_log_id, rating, comment, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (user["id"], payload.chat_log_id, payload.rating, payload.comment, utc_now()),
        )
    return {"ok": True, "feedback_id": cur.lastrowid}
