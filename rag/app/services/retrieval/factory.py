"""
Pick the right vector-store backend based on env (VECTOR_BACKEND).
"""

from app.infra.supabase_client import supabase_configured, vector_backend


def resolve_vector_store_service(embedding):
    """
    Chroma (default) or Supabase pgvector (VECTOR_BACKEND=supabase + secrets set).
    """
    if vector_backend() == "supabase":
        if not supabase_configured():
            raise RuntimeError(
                "VECTOR_BACKEND=supabase but SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set"
            )
        from app.services.retrieval.supabase_store import SupabaseVectorStoreService

        return SupabaseVectorStoreService(embedding)

    from app.services.retrieval.chroma_store import VectorStoreService

    return VectorStoreService(embedding)
