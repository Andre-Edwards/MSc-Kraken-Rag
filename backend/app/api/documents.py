from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_current_user
from app.core.config import settings
from app.services.vector_store import VectorStore


router = APIRouter()


@router.get("")
def list_documents(_: dict = Depends(get_current_user)) -> dict:
    pdf_dir = settings.resolve_pdf_dir()
    documents = []
    if pdf_dir.exists():
        for path in sorted(pdf_dir.glob("*.pdf")):
            documents.append({"file_name": path.name, "bytes": path.stat().st_size})
    return {"pdf_dir": str(pdf_dir), "documents": documents}


@router.get("/status")
def status(_: dict = Depends(get_current_user)) -> dict:
    pdf_dir = settings.resolve_pdf_dir()
    vector_store = VectorStore()
    counts = {}
    for strategy in ["fixed_size", "structure_aware"]:
        try:
            counts[strategy] = vector_store.count(strategy)
        except Exception:
            counts[strategy] = 0
    return {
        "pdf_dir": str(pdf_dir),
        "pdf_dir_exists": pdf_dir.exists(),
        "openai_key_configured": bool(settings.openai_api_key),
        "index_counts": counts,
    }
