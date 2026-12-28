"""
build_compression_retriever() returns None for every "no reranker" path
(disabled, missing model ref, missing local path, ImportError, init error)
instead of raising, so the scripts fall back to the base search.

These are pure unit tests — no chroma, no embeddings, no Gemini.
"""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from app.core.settings import reset_settings_cache
from app.services.retrieval.compression import build_compression_retriever


@pytest.fixture(autouse=True)
def _reset_settings():
    """Settings is lru_cached; tests mutate env so we must drop the cache."""
    reset_settings_cache()
    yield
    reset_settings_cache()


def test_returns_none_when_disabled(monkeypatch):
    monkeypatch.setenv("RERANKER_ENABLED", "false")
    monkeypatch.setenv("RERANKER_MODEL_NAME", "BAAI/bge-reranker-base")
    result = build_compression_retriever(base_retriever=MagicMock())
    assert result is None


def test_returns_none_when_no_model_ref(monkeypatch):
    monkeypatch.setenv("RERANKER_ENABLED", "true")
    monkeypatch.delenv("RERANKER_MODEL_NAME", raising=False)
    monkeypatch.delenv("RERANKER_HF_MODEL", raising=False)
    monkeypatch.delenv("RERANKER_MODEL_PATH", raising=False)
    monkeypatch.delenv("LOCAL_RERANKER_MODEL_PATH", raising=False)
    result = build_compression_retriever(base_retriever=MagicMock())
    assert result is None


def test_returns_none_when_local_path_missing(monkeypatch, tmp_path):
    """A path-shaped ref that doesn't exist must degrade, not raise."""
    monkeypatch.setenv("RERANKER_ENABLED", "true")
    monkeypatch.setenv("RERANKER_MODEL_PATH", str(tmp_path / "does_not_exist"))
    result = build_compression_retriever(base_retriever=MagicMock())
    assert result is None


def test_returns_none_on_import_error(monkeypatch):
    """Simulates an environment without torch / sentence-transformers."""
    monkeypatch.setenv("RERANKER_ENABLED", "true")
    monkeypatch.setenv("RERANKER_MODEL_NAME", "BAAI/bge-reranker-base")

    real_import = (
        __builtins__["__import__"]
        if isinstance(__builtins__, dict)
        else __builtins__.__import__
    )

    def fake_import(name, *args, **kwargs):
        if "cross_encoder" in name or "sentence_transformers" in name:
            raise ImportError(f"No module named {name!r}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr("builtins.__import__", fake_import)
    result = build_compression_retriever(base_retriever=MagicMock())
    assert result is None


def test_returns_none_on_init_failure(monkeypatch):
    """Imports succeed but model construction blows up (e.g. OOM, bad weights)."""
    monkeypatch.setenv("RERANKER_ENABLED", "true")
    monkeypatch.setenv("RERANKER_MODEL_NAME", "BAAI/bge-reranker-base")

    fake_module = MagicMock()
    fake_module.HuggingFaceCrossEncoder.side_effect = RuntimeError("simulated OOM")
    monkeypatch.setitem(
        __import__("sys").modules, "langchain_community.cross_encoders", fake_module
    )

    fake_classic = MagicMock()
    monkeypatch.setitem(
        __import__("sys").modules,
        "langchain_classic.retrievers.document_compressors",
        fake_classic,
    )

    result = build_compression_retriever(base_retriever=MagicMock())
    assert result is None
