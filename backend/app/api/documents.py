from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from app.api.deps import get_current_user
from app.core.config import settings
from app.services.vector_store import VectorStore


router = APIRouter()


def _resolve_pdf_file(file_name: str) -> Path:
    if Path(file_name).name != file_name:
        raise HTTPException(status_code=400, detail="Invalid file name")

    pdf_dir = settings.resolve_pdf_dir()
    candidate = pdf_dir / file_name
    if candidate.exists() and candidate.is_file():
        return candidate

    lower_name = file_name.lower()
    for path in pdf_dir.glob("*.pdf"):
        if path.name.lower() == lower_name:
            return path

    raise HTTPException(status_code=404, detail="Document not found")


@router.get("/file/{file_name}")
def get_document_file(file_name: str) -> FileResponse:
    path = _resolve_pdf_file(file_name)
    return FileResponse(path=path, media_type="application/pdf", filename=path.name)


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
