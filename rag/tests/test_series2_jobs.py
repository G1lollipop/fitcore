"""The graphics card jobs name everything once, and what the small model writes comes before its vectors."""

import json
from pathlib import Path

import pytest

from scripts.series2_jobs import CUTS, WRITTEN, orders, sample


def folders(rounds, job):
    return [
        f
        for work in rounds
        for card in work
        for j, what in card
        if j == job
        for f in what
    ]


@pytest.mark.parametrize("cards", [1, 2])
def test_every_cut_is_embedded_once(cards):
    rounds = orders(["write", "small", "large"], cards)
    small = folders(rounds, "small")
    assert len(small) == len(set(small)) == 1 + len(CUTS) + 1 + 7 + len(WRITTEN)
    assert folders(rounds, "large") == ["base"]
    assert all(j == "write" for card in rounds[0] for j, _ in card)
    assert len(rounds) == 2


def test_a_job_can_run_alone():
    assert orders(["large"], 1) == [[[("large", ["base"])]]]


def test_the_sample_has_what_apply_needs(tmp_path: Path):
    data = tmp_path / "s2"
    for name in ("base", "chroma/base"):
        (data / name).mkdir(parents=True)
        rows = "".join(
            json.dumps({"id": f"p{i}", "text": "é"}) + "\n" for i in range(9)
        )
        (data / name / "passages.jsonl").write_text(rows, encoding="utf-8")
        (data / name / "asked.json").write_text("[]")
    ids = [f"context/{n}/p{i}" for n in (".", "chroma") for i in range(9)]
    ids += [f"{kind}/own/{i}" for i in range(3) for kind in ("wordings", "hyde")]
    rows = "".join(json.dumps({"id": i, "prompt": i}) + "\n" for i in ids)
    (data / "prompts.jsonl").write_text(rows)
    to = sample(data)
    pieces = (to / "base/passages.jsonl").read_text(encoding="utf-8").splitlines()
    asked = [
        json.loads(r)["id"] for r in (to / "prompts.jsonl").read_text().splitlines()
    ]
    assert len(pieces) == 4
    assert {f"context/./{json.loads(p)['id']}" for p in pieces} <= set(asked)
    assert {"wordings/own/2", "hyde/own/2"} <= set(asked)
