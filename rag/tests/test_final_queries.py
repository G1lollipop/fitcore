"""The test questions stay closed without their own flags, and the first text counts."""

import json
import sys

import pytest

from scripts import final_queries as final
from scripts.embed_experiment import _key, _write_queries
from scripts.write_experiment import _rows, _save

QUESTIONS = {
    "dev": [
        {"question": "does it help", "queries": ["creatine strength"], "inScope": True}
    ],
    "test": [
        {"question": "how much", "queries": [], "inScope": True},
        {"question": "who won", "inScope": False},
    ],
}


@pytest.fixture
def opened(monkeypatch):
    """The parts that were read. The real files are never touched."""
    parts = []

    def read(part):
        parts.append(part)
        return QUESTIONS[part]

    monkeypatch.setattr(final, "_questions", read)
    return parts


@pytest.mark.parametrize("flags", [["--part", "test"], ["--open-test"]])
def test_the_test_part_needs_both_flags(monkeypatch, tmp_path, opened, flags):
    paths = [x for n in ("--out", "--data", "--models") for x in (n, str(tmp_path))]
    monkeypatch.setattr(sys, "argv", ["final_queries.py", *paths, *flags])
    with pytest.raises(SystemExit):
        final.main()
    assert opened == []


def test_a_question_without_a_query_is_searched_as_it_was_typed(tmp_path, opened):
    final.prepare(tmp_path / "dev", "dev")
    assert opened == ["dev"]
    final.prepare(tmp_path / "test", "test")
    made = json.loads((tmp_path / "test/made.json").read_text())
    assert made == {"part": "test", "questions": 1, "without a stored query": 1}
    asked = json.loads((tmp_path / "test/asked.json").read_text())
    assert asked == ["creatine strength", "how much"]
    (prompt,) = _rows(tmp_path / "test/prompts.jsonl")
    assert prompt["id"] == f"hyde/own/{_key('how much')}"
    assert "first search" not in prompt["prompt"]
    opened.clear()
    with pytest.raises(SystemExit, match="other part"):
        final.prepare(tmp_path / "dev", "test")
    assert opened == []


def test_the_first_text_counts(tmp_path):
    _save(tmp_path / "prompts.jsonl", [{"id": "hyde/own/k", "prompt": "p"}])
    with pytest.raises(SystemExit, match="1 of 1"):
        final.texts(tmp_path)
    rows = [{"id": "hyde/own/k", "of": "p", "text": t} for t in ("first", "later")]
    _save(tmp_path / "written-1-of-1.jsonl", rows)
    final.texts(tmp_path)
    assert _rows(tmp_path / "passages.jsonl") == [
        {"id": "k", "source": "hyde", "text": "first"}
    ]


def test_the_lowest_cosine_of_the_development_searches_is_found(tmp_path, opened):
    np = pytest.importorskip("numpy")
    key = _key("creatine strength")
    for folder, vector in (
        (tmp_path / "out" / final.LARGE, [3, 4]),
        (tmp_path / "data" / final.STORED[final.LARGE], [4, 3]),
    ):
        folder.mkdir(parents=True)
        _write_queries(folder, "m", [key], np.array([vector], "<i2"), "{}")
    got = final.alike(tmp_path / "out", tmp_path / "data", final.LARGE)
    assert got == pytest.approx(0.96)
    assert opened == ["dev"]
