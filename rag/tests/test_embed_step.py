"""scripts/embed_step.py keeps to the quota and cuts as the live knowledge base does. No network."""

import csv
import json

import pytest

pytest.importorskip("langchain_text_splitters")

from scripts import embed_step
from scripts.embed_step import DATA, DIM, DailyLimit, Usage, cut, digest, embed, split

HEADER = "Title: T\nSource URL: https://x.org\nLicense: CC BY 4.0\nTags: a\n\n"


class Answer:
    def __init__(self, status, text="", count=0):
        self.status_code, self.text = status, text
        self.count = count

    def json(self):
        return {"embeddings": [{"values": [0.5] * DIM}] * self.count}


@pytest.fixture
def usage(tmp_path, monkeypatch):
    monkeypatch.setattr(embed_step.time, "sleep", lambda _: None)
    return Usage(tmp_path / "usage.json")


def sent(usage):
    days = json.loads(usage.path.read_text())["days"]
    return days[embed_step.quota_day()]


def test_every_text_counts_before_it_is_sent_and_also_when_it_fails(usage):
    answers = [Answer(503), Answer(200, count=2)]
    seen = []

    def post(url, json, headers, timeout):
        seen.append(sent(usage))
        assert "key" not in url
        assert {r["taskType"] for r in json["requests"]} == {"RETRIEVAL_DOCUMENT"}
        assert {r["outputDimensionality"] for r in json["requests"]} == {768}
        assert {r["model"] for r in json["requests"]} == {"models/gemini-embedding-001"}
        return answers.pop(0)

    assert len(embed(["a", "b"], "k", usage, post, lambda _: None)) == 2
    assert seen == [2, 4]


def test_nothing_is_sent_over_the_limit_of_a_day_also_after_a_restart(usage):
    usage.take(embed_step.DAILY - 1)
    again = Usage(usage.path)
    with pytest.raises(DailyLimit):
        embed(["a", "b"], "k", again, lambda *_, **__: pytest.fail("sent"))
    assert again.left() == 1


def test_the_first_answer_that_names_a_daily_quota_ends_the_run(usage):
    text = '{"quotaId": "EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier"}'
    asked = []

    def post(*_, **__):
        asked.append(1)
        return Answer(429, text)

    with pytest.raises(DailyLimit):
        embed(["a"], "k", usage, post, lambda _: None)
    assert len(asked) == 1


def test_other_errors_end_the_run_after_three_tries_and_a_wrong_request_at_once(usage):
    for status, tries in ((429, 3), (400, 1)):
        asked = []

        def post(*_, **__):
            asked.append(1)
            return Answer(status, "per minute")

        with pytest.raises(SystemExit):
            embed(["a"], "k", usage, post, lambda _: None)
        assert len(asked) == tries


def test_the_batches_stay_under_40_texts_a_minute():
    assert embed_step.BATCH * 60 / embed_step.SECONDS < 40
    assert embed_step.DAILY <= 700


def test_a_line_that_was_cut_off_is_dropped(tmp_path):
    file = tmp_path / "vectors.jsonl"
    file.write_text('{"a": "x\u2028y"}\n{"a": ', encoding="utf-8")
    embed_step.drop_cut_line(file)
    assert embed_step.read_lines(file) == [{"a": "x\u2028y"}]


def test_it_cuts_like_the_live_service():
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    from app.core import constants

    text = HEADER + "One sentence about food. " * 400
    live = RecursiveCharacterTextSplitter(
        chunk_size=3500,
        chunk_overlap=100,
        separators=constants.separators,
        length_function=len,
    )
    assert split(text) == live.split_text(text)
    assert split(HEADER + "Short.") == [HEADER + "Short."]


def test_left_out_are_named_works_named_passages_and_headers_alone(tmp_path):
    long = HEADER + "\n\n".join(letter * 3480 for letter in "abc")
    for work in ("PMC1", "page", "gone"):
        (tmp_path / f"{work}.txt").write_text(long, encoding="utf-8")
    named = {"1": {"reason": "", "sha256": digest("a" * 3480)}}
    left_out = {"works": {"gone": ""}, "passages": {"page": named}}
    rows = cut(["PMC1", "page", "gone"], tmp_path, left_out)
    assert [(r["source"], r["chunk_index"], r["content"][0]) for r in rows] == [
        ("auto_epmc_PMC1.txt", 1, "a"),
        ("auto_epmc_PMC1.txt", 2, "b"),
        ("auto_epmc_PMC1.txt", 3, "c"),
        ("auto_page.txt", 2, "b"),
        ("auto_page.txt", 3, "c"),
    ]
    named["1"]["sha256"] = "other"
    with pytest.raises(ValueError, match="another text"):
        cut(["page"], tmp_path, left_out)


def test_what_is_not_shipped_is_in_the_list_to_ship_and_has_a_reason():
    left_out = json.loads((DATA / "not_shipped.json").read_text(encoding="utf-8"))
    with (DATA / "to_ship.csv").open(encoding="utf-8", newline="") as file:
        listed = {row["id"] for row in csv.DictReader(file)}
    assert {*left_out["works"], *left_out["passages"]} <= listed
    assert all(left_out["works"].values())
    assert not left_out["works"].keys() & left_out["passages"].keys()
