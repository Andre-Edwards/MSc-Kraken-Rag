from __future__ import annotations

from pydantic import BaseModel, EmailStr, Field


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6)
    full_name: str | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict


class IngestRequest(BaseModel):
    force: bool = False
    strategies: list[str] = Field(default_factory=lambda: ["fixed_size", "structure_aware"])


class IngestResponse(BaseModel):
    ok: bool
    message: str
    counts: dict[str, int]


class ChatRequest(BaseModel):
    question: str = Field(min_length=2)
    chunking_strategy: str = "structure_aware"
    top_k: int = Field(default=5, ge=1, le=10)
    run_judge: bool = False
    session_id: int | None = None


class RetrievalSettings(BaseModel):
    chunking_strategy: str = "structure_aware"
    top_k: int = Field(default=5, ge=1, le=10)
    run_judge: bool = False
    metadata_rerank_enabled: bool = True


class FeedbackRequest(BaseModel):
    chat_log_id: int | None = None
    feedback_type: str | None = Field(default=None, max_length=40)
    rating: int | None = Field(default=None, ge=1, le=5)
    comment: str | None = None
