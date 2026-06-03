from __future__ import annotations

import json
from time import perf_counter

from app.core.config import settings
from app.core.database import get_connection, utc_now
from app.models import VALID_STRATEGIES
from app.services.openai_client import OpenAIService
from app.services.vector_store import VectorStore


REFUSAL = (
    "I cannot find this information in the provided Kraken policy documents. "
    "Please check the source documents or consult the relevant policy owner."
)


def _elapsed_ms(start: float) -> int:
    return round((perf_counter() - start) * 1000)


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

    total_start = perf_counter()
    openai_service = OpenAIService()
    vector_store = VectorStore()

    embedding_result = openai_service.embed_texts_with_metadata([question])
    query_embedding = embedding_result["embeddings"][0]
    vector_start = perf_counter()
    hits = vector_store.query(strategy, query_embedding=query_embedding, top_k=top_k)
    vector_query_latency_ms = _elapsed_ms(vector_start)
    best_score = hits[0]["score"] if hits else 0.0

    refused = False
    judge = None
    generation_result = None
    judge_result = None
    if not hits or best_score < settings.min_retrieval_score:
        answer = REFUSAL
        refused = True
    else:
        generation_result = openai_service.chat_with_metadata(_build_answer_prompt(question, hits))
        answer = generation_result["content"]
        if answer.strip().lower().startswith("i cannot find"):
            refused = True
        if run_judge:
            judge_result = openai_service.judge_json_with_metadata(_build_judge_prompt(question, answer, hits))
            judge = judge_result["judge"]

    citations = _citations_from_hits(hits)
    evidence = _evidence_from_hits(hits)
    total_latency_ms = _elapsed_ms(total_start)
    generation_model = generation_result["model"] if generation_result else settings.openai_generation_model
    judge_model = None
    if run_judge:
        judge_model = (
            judge_result["model"]
            if judge_result
            else settings.openai_judge_model or settings.openai_generation_model
        )

    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO chat_logs (
                user_id, question, answer, chunking_strategy, top_k, run_judge,
                retrieved_count, citations_json, evidence_json, judge_json,
                retrieval_score, refused, embedding_model, generation_model,
                judge_model, embedding_latency_ms, vector_query_latency_ms,
                generation_latency_ms, judge_latency_ms, total_latency_ms,
                generation_prompt_tokens, generation_completion_tokens,
                generation_total_tokens, judge_prompt_tokens,
                judge_completion_tokens, judge_total_tokens, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                question,
                answer,
                strategy,
                top_k,
                1 if run_judge else 0,
                len(hits),
                json.dumps(citations),
                json.dumps(evidence),
                json.dumps(judge) if judge is not None else None,
                best_score,
                1 if refused else 0,
                embedding_result["model"],
                generation_model,
                judge_model,
                embedding_result["duration_ms"],
                vector_query_latency_ms,
                generation_result["duration_ms"] if generation_result else None,
                judge_result["duration_ms"] if judge_result else None,
                total_latency_ms,
                generation_result["prompt_tokens"] if generation_result else None,
                generation_result["completion_tokens"] if generation_result else None,
                generation_result["total_tokens"] if generation_result else None,
                judge_result["prompt_tokens"] if judge_result else None,
                judge_result["completion_tokens"] if judge_result else None,
                judge_result["total_tokens"] if judge_result else None,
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
        "top_k": top_k,
        "run_judge": run_judge,
        "retrieved_count": len(hits),
        "latency_ms": {
            "embedding": embedding_result["duration_ms"],
            "vector_query": vector_query_latency_ms,
            "generation": generation_result["duration_ms"] if generation_result else None,
            "judge": judge_result["duration_ms"] if judge_result else None,
            "total": total_latency_ms,
        },
        "models": {
            "embedding": embedding_result["model"],
            "generation": generation_model,
            "judge": judge_model,
        },
    }
