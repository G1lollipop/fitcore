"""Contract tests for POST /v1/retrieve."""

import pytest
from langchain_core.documents import Document


def test_retrieve_response_shape(client):
    r = client.post(
        "/v1/retrieve",
        json={"query": "q", "sessionId": "s", "userContext": {}, "topK": 3},
    )
    assert r.status_code == 200, r.text
    data = r.json()

    assert "chunks" in data
    assert isinstance(data["chunks"], list)
    assert len(data["chunks"]) == 3

    chunk = data["chunks"][0]
    # Locked field set
    assert {"id", "title", "source", "snippet", "score"} <= chunk.keys()
    assert isinstance(chunk["title"], str)
    assert isinstance(chunk["source"], str)
    assert isinstance(chunk["snippet"], str)


def test_retrieve_returns_the_whole_passage_next_to_the_display_snippet(
    client, stub_rag, monkeypatch
):
    """`content` is the full passage for the model; `snippet` stays 180 characters."""
    passage = "Creatine monohydrate.\n\n" + "Take three to five grams a day. " * 20
    monkeypatch.setattr(
        stub_rag,
        "retrieve",
        lambda query, k: [Document(page_content=passage, metadata={"title": "ISSN"})],
    )
    chunk = client.post("/v1/retrieve", json={"query": "q"}).json()["chunks"][0]
    assert chunk["content"] == passage
    assert len(chunk["snippet"]) == 180


def test_retrieve_needs_only_the_query(client, stub_rag):
    """The web app sends no profile, log or session id."""
    r = client.post("/v1/retrieve", json={"query": "protein", "topK": 0})
    assert r.status_code == 200


def test_retrieve_topk_default_is_5(client, stub_rag):
    """Locked default: topK=5 when client omits the field (matches RetrieveRequest)."""
    r = client.post("/v1/retrieve", json={"query": "q"})
    assert r.status_code == 200
    assert stub_rag.retrieve_calls[-1]["k"] == 5


def test_retrieve_topk_explicit_in_range(client, stub_rag):
    """1 <= topK <= 20 honors the client's request verbatim."""
    client.post("/v1/retrieve", json={"query": "q", "topK": 8})
    assert stub_rag.retrieve_calls[-1]["k"] == 8


def test_retrieve_topk_zero_falls_back_to_adaptive(client, stub_rag):
    """topK=0 fails the 1<=topK<=20 guard, so adaptive_k decides from query content.
    'compare X and Y plan' hits two complex signals (compare, plan) → k=8."""
    client.post(
        "/v1/retrieve",
        json={"query": "compare X and Y plan", "topK": 0},
    )
    assert stub_rag.retrieve_calls[-1]["k"] == 8


def test_retrieve_topk_above_range_falls_back_to_adaptive(client, stub_rag):
    """topK=99 fails the upper bound; adaptive picks based on query — short generic
    query falls into the medium tier (k=5)."""
    client.post("/v1/retrieve", json={"query": "protein", "topK": 99})
    assert stub_rag.retrieve_calls[-1]["k"] == 5


@pytest.mark.parametrize(
    ("query", "k"),
    [
        ("What is creatine?", 3),  # asks for a definition
        ("Protein after training", 5),  # matches no signal
        ("How to plan a deload?", 8),  # matches two complex signals
    ],
)
def test_retrieve_adaptive_k_ignores_capital_letters(client, stub_rag, query, k):
    """The same question gets the same number of documents however it is typed."""
    for text in (query, query.lower(), query.upper()):
        client.post("/v1/retrieve", json={"query": text, "topK": 0})
    assert [call["k"] for call in stub_rag.retrieve_calls] == [k, k, k]
