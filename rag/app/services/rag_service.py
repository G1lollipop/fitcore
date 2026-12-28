"""
The search over the knowledge base, as the evaluation and training scripts use it:
vectors (Chroma or Supabase) and BM25 together, and an optional reranker.

The app has its own search in ``web/lib/ai/research/research-index.ts``.
"""

from functools import cached_property

from langchain_classic.retrievers import ContextualCompressionRetriever

from app.infra.embeddings import CachedEmbeddings, get_embedding
from app.infra.supabase_client import vector_backend
from app.services.retrieval.compression import build_compression_retriever
from app.services.retrieval.factory import resolve_vector_store_service


class RagService:
    def __init__(self) -> None:
        self.vector_service = resolve_vector_store_service(
            CachedEmbeddings(get_embedding())
        )
        if vector_backend() == "supabase":
            print("[RagService] Vector store backend: Supabase pgvector")
        else:
            print("[RagService] Vector store backend: Chroma (local)")
        self.base_retriever = self.vector_service.get_retriever()

    @cached_property
    def reranked_retriever(self) -> ContextualCompressionRetriever | None:
        """The base search with its results reranked. None when the reranker is off
        or cannot be loaded; the reason is printed. Loads the model on first use."""
        return build_compression_retriever(self.base_retriever)
