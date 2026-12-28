"""What the small model wrote is cleaned, and goes to the right piece or question."""

import argparse
import json

import pytest

from scripts.write_experiment import (
    _key,
    _rows,
    _save,
    apply,
    context_prompt,
    queries_of,
    whole,
)


def test_a_text_that_was_cut_off_ends_at_its_last_whole_sentence():
    assert (
        whole("It is about load. It compares 2.5 and", finished=False)
        == "It is about load."
    )
    assert whole("no end at all", finished=False) == "no end at all"
    assert whole(" protein and strength ", finished=True) == "protein and strength"


def test_three_queries_are_read_without_their_numbers():
    said = '1. "sore heel in the morning"\n2) achilles tendinopathy loading\n\n- tendon pain **\n4. more'
    assert queries_of(said) == [
        "sore heel in the morning",
        "achilles tendinopathy loading",
        "tendon pain",
    ]
    assert queries_of("same\nsame") == ["same"]


def test_a_context_is_asked_for_with_the_text_before_the_piece():
    work = "Title: Load\nTags: a\n\nAbstract\nWe lifted. It was hard."
    at = work.index("It was")
    piece = {
        "text": "It was hard.",
        "at": [100 + at, 100 + at + 12],
        "section": "Abstract",
    }
    prompt = context_prompt(piece, 100, work, "Load")
    assert "Start of the work: Abstract\nWe lifted." in prompt
    assert "Abstract\nWe lifted.\n\nThe part:\nIt was hard." in prompt


def test_a_line_that_was_cut_off_is_written_again(tmp_path):
    (tmp_path / "a.jsonl").write_text('{"id": "1"}\n{"id": "2', encoding="utf-8")
    assert _rows(tmp_path / "a.jsonl") == [{"id": "1"}]


def test_apply_puts_each_text_in_its_place(tmp_path):
    key = _key("does it help")
    prompts = [
        {"id": i, "prompt": i}
        for i in ("context/./p1", f"wordings/own/{key}", f"hyde/own/{key}")
    ]
    said = ["About load.", "1. a\n2. b\n3. c", "It helps."]
    written = [
        {"id": p["id"], "of": _key(p["prompt"]), "text": t}
        for p, t in zip(prompts, said, strict=True)
    ]
    _save(tmp_path / "prompts.jsonl", prompts)
    _save(tmp_path / "base/passages.jsonl", [{"id": "p1", "text": "Words."}])
    (tmp_path / "base/asked.json").write_text("[]")
    # An answer to an older prompt does not count.
    old = {**written[0], "of": "old", "text": "Old."}
    _save(tmp_path / "written-1-of-1.jsonl", [old, *written[1:]])
    with pytest.raises(SystemExit, match="1 of 3"):
        apply(argparse.Namespace(out=tmp_path))
    _save(tmp_path / "written-1-of-1.jsonl", [*written, old])
    apply(argparse.Namespace(out=tmp_path))
    assert (
        _rows(tmp_path / "context/passages.jsonl")[0]["search"]
        == "About load.\n\nWords."
    )
    assert json.loads((tmp_path / "queries/asked.json").read_text()) == ["a", "b", "c"]
    assert _rows(tmp_path / "queries/passages.jsonl") == [
        {"id": key, "source": "hyde", "text": "It helps."}
    ]
    assert json.loads((tmp_path / "queries/variants.json").read_text()) == {
        key: {"wordings": ["a", "b", "c"], "hyde": "It helps."}
    }
