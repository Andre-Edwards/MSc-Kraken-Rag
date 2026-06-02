from __future__ import annotations

from typing import Any

import chromadb

from app.core.config import settings
from app.models import ChunkRecord


COLLECTION_BY_STRATEGY = {
    "fixed_size": "kraken_fixed_size",
    "structure_aware": "kraken_structure_aware",
}


class VectorStore:
    def __init__(self) -> None:
        self.client = chromadb.PersistentClient(path=str(settings.resolve_chroma_dir()))

    def collection_name(self, strategy: str) -> str:
        if strategy not in COLLECTION_BY_STRATEGY:
            raise ValueError(f"Unsupported chunking strategy: {strategy}")
        return COLLECTION_BY_STRATEGY[strategy]

    def get_collection(self, strategy: str):
        return self.client.get_or_create_collection(
            name=self.collection_name(strategy),
            metadata={"hnsw:space": "cosine"},
        )

    def reset_collection(self, strategy: str) -> None:
        name = self.collection_name(strategy)
        try:
            self.client.delete_collection(name)
        except Exception:
            pass
        self.client.get_or_create_collection(name=name, metadata={"hnsw:space": "cosine"})

    def upsert_chunks(self, strategy: str, chunks: list[ChunkRecord], embeddings: list[list[float]]) -> None:
        if len(chunks) != len(embeddings):
            raise ValueError("Chunk and embedding counts do not match")
        collection = self.get_collection(strategy)
        if not chunks:
            return
        collection.upsert(
            ids=[chunk.chunk_id for chunk in chunks],
            documents=[chunk.text for chunk in chunks],
            metadatas=[chunk.metadata() for chunk in chunks],
            embeddings=embeddings,
        )

    def query(self, strategy: str, query_embedding: list[float], top_k: int) -> list[dict[str, Any]]:
        collection = self.get_collection(strategy)
        result = collection.query(
            query_embeddings=[query_embedding],
            n_results=top_k,
            include=["documents", "metadatas", "distances"],
        )
        hits: list[dict[str, Any]] = []
        ids = result.get("ids", [[]])[0]
        documents = result.get("documents", [[]])[0]
        metadatas = result.get("metadatas", [[]])[0]
        distances = result.get("distances", [[]])[0]
        for hit_id, document, metadata, distance in zip(ids, documents, metadatas, distances):
            score = max(0.0, 1.0 - float(distance))
            hits.append(
                {
                    "chunk_id": hit_id,
                    "text": document,
                    "metadata": metadata,
                    "distance": float(distance),
                    "score": score,
                }
            )
        return hits

    def count(self, strategy: str) -> int:
        return self.get_collection(strategy).count()
