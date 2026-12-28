"""A clone without the harvested texts (they are not in git) must lose no works,
and a failed ingest no chunks."""

import json

import pytest
from langchain_core.embeddings import Embeddings

from app.core import constants
from app.ingest import md5_store
from app.services import kb_service
from scripts import harvest_kb, prune_cloud_kb


def work(pmcid: str, title: str = "") -> dict:
    return {
        "file": f"auto_epmc_{pmcid}.txt",
        "pmcid": pmcid,
        "title": title,
        "url": "",
        "license": "CC BY",
        "tags": "sleep",
    }


@pytest.fixture
def data(tmp_path, monkeypatch):
    """A data folder with one core text and a manifest of two harvested works."""
    (tmp_path / "auto_core.txt").write_text("core")
    manifest = tmp_path / "harvested_sources.json"
    manifest.write_text(json.dumps([work("PMC1", "One"), work("PMC3", "Three")]))
    monkeypatch.setattr(harvest_kb, "DATA", tmp_path)
    monkeypatch.setattr(harvest_kb, "MANIFEST", manifest)
    monkeypatch.setattr(prune_cloud_kb, "DATA", tmp_path)
    monkeypatch.setattr(prune_cloud_kb, "RAG_ROOT", tmp_path)
    return tmp_path


def test_the_manifest_keeps_works_without_a_text_here(data):
    (data / "auto_epmc_PMC2.txt").write_text(
        "Title: Two\nSource URL: https://x.org/2\nLicense: CC BY\nTags: diet\n\nBody"
    )
    assert harvest_kb.update_manifest() == 3
    works = json.loads((data / "harvested_sources.json").read_text())
    assert [w["title"] for w in works] == ["One", "Two", "Three"]


def test_a_listed_work_is_not_harvested_again(data, monkeypatch):
    found = {"title": "T", "doi": "10.1/x", "license": "cc by"}
    monkeypatch.setattr(harvest_kb, "TOPICS", [("sleep", "sleep", ["t"], "sleep")])
    monkeypatch.setattr(
        harvest_kb,
        "epmc_search",
        lambda query: [{**found, "pmcid": "PMC1"}, {**found, "pmcid": "PMC2"}],
    )
    fetched = []
    monkeypatch.setattr(harvest_kb, "fetch_one", lambda c: fetched.append(c["pmcid"]))
    monkeypatch.setattr("sys.argv", ["harvest_kb.py"])
    harvest_kb.main()
    assert fetched == ["PMC2"]


def test_the_cloud_list_does_not_depend_on_texts_on_disk(data, monkeypatch):
    (data / "eval").mkdir()
    (data / "eval" / "golden_dataset_en.json").write_text(
        json.dumps([{"relevant_sources": [{"source": "auto_gone.txt"}]}])
    )
    (data / "kb_batch.txt").write_text("a list, not a text")
    monkeypatch.setattr(prune_cloud_kb, "EVAL", data / "eval")
    monkeypatch.setattr("sys.argv", ["prune_cloud_kb.py", "--out", "keep.txt"])
    prune_cloud_kb.main()
    assert (data / "keep.txt").read_text().split() == [
        "auto_core.txt",
        "auto_epmc_PMC1.txt",
        "auto_epmc_PMC3.txt",
    ]


class FakeEmbeddings(Embeddings):
    down = False

    def embed_documents(self, texts):
        if self.down:
            raise RuntimeError("embedding failed")
        return [[1.0, float(len(t))] for t in texts]

    def embed_query(self, text):
        return self.embed_documents([text])[0]


@pytest.fixture
def embedding(tmp_path, monkeypatch):
    fake = FakeEmbeddings()
    monkeypatch.setattr(kb_service, "get_embedding", lambda: fake)
    monkeypatch.setattr(constants, "persist_directory", str(tmp_path / "chroma"))
    monkeypatch.setattr(constants, "md5_path", str(tmp_path / "md5.text"))
    monkeypatch.setattr(md5_store, "_seen", None)
    return fake


def test_a_failed_ingest_keeps_the_old_chunks_in_chroma(embedding):
    service = kb_service.KnowledgeBaseService()

    def chunks():
        return service.chroma.get(where={"source": "a.txt"})["documents"]

    service.upload_by_str("old", "a.txt")
    embedding.down = True
    with pytest.raises(RuntimeError):
        service.upload_by_str("new", "a.txt", ignore_md5=True)
    assert chunks() == ["old"]

    embedding.down = False
    service.upload_by_str("new", "a.txt", ignore_md5=True)
    assert chunks() == ["new"]


def test_a_failed_ingest_deletes_nothing_in_supabase(embedding, monkeypatch):
    calls = []
    monkeypatch.setattr(kb_service, "vector_backend", lambda: "supabase")
    monkeypatch.setattr(kb_service, "supabase_configured", lambda: True)
    monkeypatch.setattr(kb_service, "get_supabase_client", lambda: None)
    monkeypatch.setattr(
        kb_service, "delete_chunks_for_source", lambda *a: calls.append("delete")
    )
    monkeypatch.setattr(
        kb_service, "insert_chunks", lambda *a, **k: calls.append("insert")
    )
    service = kb_service.KnowledgeBaseService()
    embedding.down = True
    with pytest.raises(RuntimeError):
        service.upload_by_str("new", "a.txt")
    assert calls == []

    embedding.down = False
    service.upload_by_str("new", "a.txt")
    assert calls == ["delete", "insert"]
