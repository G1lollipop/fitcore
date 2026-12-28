"""
The embedding model, shared by ingestion and search.
"""

from __future__ import annotations

from functools import lru_cache

from langchain_core.embeddings import Embeddings

from app.core.settings import get_settings

# BGE retrieval models expect this instruction ONLY on the query side; documents
# are embedded as-is. (bge-m3 / e5 use their own scheme — handled below.)
_BGE_QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: "


class _QueryInstructionEmbeddings(Embeddings):
    """Wrap an Embeddings to prepend a query-side instruction (asymmetric).

    embed_documents passes through unchanged; embed_query prefixes the
    instruction. Needed for BGE-style models to keep query/doc spaces aligned.
    """

    def __init__(self, inner: Embeddings, instruction: str):
        self._inner = inner
        self._instr = instruction

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._inner.embed_documents(texts)

    def embed_query(self, text: str) -> list[float]:
        return self._inner.embed_query(self._instr + text)


def _resolve_device(pref: str) -> str:
    if pref and pref != "auto":
        return pref
    try:
        import torch  # noqa: WPS433

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:  # noqa: BLE001
        return "cpu"


def _build_local_embedding(settings) -> Embeddings:
    """Local sentence-transformers embedding (no API quota). Used for the
    full-corpus local learning track (pair with VECTOR_BACKEND=chroma)."""
    from langchain_huggingface import HuggingFaceEmbeddings  # noqa: WPS433

    model = settings.local_embedding_model
    device = _resolve_device(settings.embedding_device)
    base = HuggingFaceEmbeddings(
        model_name=model,
        model_kwargs={"device": device},
        encode_kwargs={"normalize_embeddings": True},
    )
    print(f"[embeddings] provider=local model={model} device={device}")
    # bge-*-en-v1.5 (not m3) benefit from a query-side instruction.
    low = model.lower()
    if "bge" in low and "m3" not in low:
        return _QueryInstructionEmbeddings(base, _BGE_QUERY_INSTRUCTION)
    return base


def _build_gemini_embedding(settings) -> Embeddings:
    from langchain_google_genai import GoogleGenerativeAIEmbeddings  # noqa: WPS433

    return GoogleGenerativeAIEmbeddings(
        model=settings.embedding_model,
        google_api_key=settings.llm_api_key or None,
        # Matryoshka truncation so the vector length matches the store's
        # configured dimension (Supabase migration's vector(N)).
        output_dimensionality=settings.embedding_dim,
    )


@lru_cache(maxsize=1)
def get_embedding() -> Embeddings:
    settings = get_settings()
    if (settings.embedding_provider or "gemini").strip().lower() == "local":
        return _build_local_embedding(settings)
    return _build_gemini_embedding(settings)


class CachedEmbeddings(Embeddings):
    """Remembers the vectors of queries, so that comparing search variants asks
    the model for each question once. Documents are not remembered."""

    def __init__(self, inner: Embeddings):
        self._inner = inner
        self._queries: dict[str, list[float]] = {}

    def embed_query(self, text: str) -> list[float]:
        if text not in self._queries:
            self._queries[text] = self._inner.embed_query(text)
        return self._queries[text]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._inner.embed_documents(texts)
