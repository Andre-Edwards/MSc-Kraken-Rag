from __future__ import annotations

import json

from app.core.config import settings
from app.core.database import get_connection, utc_now
from app.models import VALID_STRATEGIES
from app.services.openai_client import OpenAIService
from app.services.vector_store import VectorStore


REFUSAL = (
    "I cannot find this information in the provided Kraken policy documents. "
    "Please check the source documents or consult the relevant policy owner."
)


def _format_context(hits: list[dict]) -> str:
    parts: list[str] = []
    for i, hit in enumerate(hits, start=1):
        meta = hit["metadata"]
        text = hit["text"][: settings.max_context_chars_per_chunk]
        parts.append(
            "\n".join(
                [
                    f"[C{i}] {meta.get('file_name')} | {meta.get('section_title')} | pages {meta.get('page_start')}-{meta.get('page_end')}",
                    text,
                ]
            )
        )
    return "\n\n".join(parts)


def _build_answer_prompt(question: str, hits: list[dict]) -> list[dict[str, str]]:
    context = _format_context(hits)
    system = (
        "You are a compliance policy assistant for Kraken policy documents. "
        "Answer using only the supplied context. Do not use outside knowledge. "
        "Cite every factual claim with citation markers like [C1] or [C2]. "
        "If the context is insufficient, say you cannot find the information in the provided documents. "
        "Keep answers clear, practical, and cautious."
    )
    user = f"Context:\n{context}\n\nQuestion: {question}\n\nAnswer:"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def _build_judge_prompt(question: str, answer: str, hits: list[dict]) -> str:
    return f"""
Evaluate whether the answer is supported by the retrieved context.

Be strict. A score of 1.0 is rare and means every factual claim is directly supported by the retrieved context and cited correctly. Penalize vague answers, missing citations, citation markers that point to weak evidence, and any claim that requires outside knowledge.

Return JSON with these keys:
- groundedness_score: number from 0 to 1, where 1 means no unsupported factual claims
- citation_score: number from 0 to 1, where 1 means each important factual claim has a citation to the correct chunk
- relevance_score: number from 0 to 1, where 1 means the answer directly addresses the question without padding
- supported: boolean
- verdict: "pass", "partial", or "fail"
- unsupported_claims: array of specific unsupported or weakly supported claims
- missing_citations: array of important claims that needed citations
- incorrect_citations: array of citation labels that do not support the nearby claim
- notes: short, specific string explaining the score

Scoring guide:
- 1.0: exact, complete, correctly cited, no unsupported claims
- 0.7: mostly supported but has minor gaps, vague wording, or incomplete citations
- 0.4: partially supported but has important omissions or weak citations
- 0.0: unsupported, irrelevant, or not answerable from the retrieved context

Question:
{question}

Answer:
{answer}

Retrieved context:
{_format_context(hits)}
""".strip()


def _citations_from_hits(hits: list[dict]) -> list[dict]:
    citations: list[dict] = []
    for i, hit in enumerate(hits, start=1):
        meta = hit["metadata"]
        citations.append(
            {
                "label": f"C{i}",
                "chunk_id": hit["chunk_id"],
                "file_name": meta.get("file_name"),
                "document": meta.get("doc_id"),
                "section_title": meta.get("section_title"),
                "page_start": meta.get("page_start"),
                "page_end": meta.get("page_end"),
                "score": hit["score"],
            }
        )
    return citations


def _evidence_from_hits(hits: list[dict]) -> list[dict]:
    evidence: list[dict] = []
    for i, hit in enumerate(hits, start=1):
        meta = hit["metadata"]
        evidence.append(
            {
                "label": f"C{i}",
                "chunk_id": hit["chunk_id"],
                "text": hit["text"],
                "file_name": meta.get("file_name"),
                "section_title": meta.get("section_title"),
                "page_start": meta.get("page_start"),
                "page_end": meta.get("page_end"),
                "score": hit["score"],
            }
        )
    return evidence


def answer_question(
    user_id: int,
    question: str,
    strategy: str,
    top_k: int,
    run_judge: bool = False,
) -> dict:
    if strategy not in VALID_STRATEGIES:
        raise ValueError(f"Unsupported chunking strategy: {strategy}")

    openai_service = OpenAIService()
    vector_store = VectorStore()

    query_embedding = openai_service.embed_texts([question])[0]
    hits = vector_store.query(strategy, query_embedding=query_embedding, top_k=top_k)
    best_score = hits[0]["score"] if hits else 0.0

    refused = False
    judge = None
    if not hits or best_score < settings.min_retrieval_score:
        answer = REFUSAL
        refused = True
    else:
        answer = openai_service.chat(_build_answer_prompt(question, hits))
        if answer.strip().lower().startswith("i cannot find"):
            refused = True
        if run_judge:
            judge = openai_service.judge_json(_build_judge_prompt(question, answer, hits))

    citations = _citations_from_hits(hits)
    evidence = _evidence_from_hits(hits)

    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO chat_logs (
                user_id, question, answer, chunking_strategy, citations_json,
                evidence_json, judge_json, retrieval_score, refused, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                question,
                answer,
                strategy,
                json.dumps(citations),
                json.dumps(evidence),
                json.dumps(judge) if judge is not None else None,
                best_score,
                1 if refused else 0,
                utc_now(),
            ),
        )
        chat_log_id = cur.lastrowid

    return {
        "chat_log_id": chat_log_id,
        "question": question,
        "answer": answer,
        "chunking_strategy": strategy,
        "citations": citations,
        "evidence": evidence,
        "judge": judge,
        "retrieval_score": best_score,
        "refused": refused,
    }
