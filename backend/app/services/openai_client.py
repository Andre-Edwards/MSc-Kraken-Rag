from __future__ import annotations

import json
from typing import Any

from openai import OpenAI

from app.core.config import settings


class OpenAIService:
    def __init__(self) -> None:
        if not settings.openai_api_key:
            raise RuntimeError("OPENAI_API_KEY is not set. Add it to backend/.env first.")
        self.client = OpenAI(api_key=settings.openai_api_key)

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        response = self.client.embeddings.create(
            model=settings.openai_embedding_model,
            input=texts,
        )
        return [item.embedding for item in response.data]

    def chat(self, messages: list[dict[str, str]], model: str | None = None, temperature: float = 0.1) -> str:
        response = self.client.chat.completions.create(
            model=model or settings.openai_generation_model,
            messages=messages,
            temperature=temperature,
            max_tokens=700,
        )
        return response.choices[0].message.content.strip()

    def judge_json(self, prompt: str) -> dict[str, Any]:
        content = self.chat(
            messages=[
                {
                    "role": "system",
                    "content": "You are a strict RAG evaluation judge. Return valid JSON only. Do not be generous.",
                },
                {"role": "user", "content": prompt},
            ],
            model=settings.openai_judge_model or settings.openai_generation_model,
            temperature=0.0,
        )
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            return {"parse_error": True, "raw": content}
