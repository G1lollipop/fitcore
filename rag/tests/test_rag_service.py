"""What the evaluation and training scripts need: a text file goes in, a search finds it."""

import pytest
from langchain_core.embeddings import Embeddings

from app.core import constants
from app.ingest import md5_store
from app.services import kb_service, rag_service


class WordEmbeddings(Embeddings):
    def __init__(self):
        self.queries = []

    def embed_documents(self, texts):
        return [
            [float(word in text) for word in ("sleep", "protein", "a")]
            for text in texts
        ]

    def embed_query(self, text):
        self.queries.append(text)
        return self.embed_documents([text])[0]


@pytest.fixture
def embedding(tmp_path, monkeypatch):
    fake = WordEmbeddings()
    monkeypatch.setattr(kb_service, "get_embedding", lambda: fake)
    monkeypatch.setattr(rag_service, "get_embedding", lambda: fake)
    monkeypatch.setattr(constants, "persist_directory", str(tmp_path / "chroma"))
    monkeypatch.setattr(constants, "md5_path", str(tmp_path / "md5.text"))
    monkeypatch.setattr(md5_store, "_seen", None)
    return fake


def test_finds_an_ingested_file_and_embeds_each_question_once(embedding):
    kb = kb_service.KnowledgeBaseService()
    kb.upload_file("Seven hours of sleep is a start.".encode(), "auto_sleep.txt")
    kb.upload_file("Eat protein after a workout.".encode(), "auto_protein.txt")

    rag = rag_service.RagService()
    for _ in range(2):
        found = rag.base_retriever.invoke("how much sleep")
        assert found[0].metadata["source"] == "auto_sleep.txt"
        assert found[0].metadata["file_type"] == "text/plain"
    assert embedding.queries == ["how much sleep"]
    # The reranker is off in the tests (see conftest.py).
    assert rag.reranked_retriever is None


def test_an_empty_file_is_an_error(embedding):
    with pytest.raises(ValueError, match="empty"):
        kb_service.KnowledgeBaseService().upload_file(b" \n", "auto_empty.txt")
