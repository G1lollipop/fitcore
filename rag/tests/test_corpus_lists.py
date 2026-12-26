"""The lists of the knowledge-base expansion agree with each other and with their own rules."""

import csv
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter

import pytest

pytest.importorskip("trafilatura")

from scripts.experiment_corpus import (
    DATA,
    EXPERIMENT,
    order,
    shipped_works,
    study_type,
    text_from_jats,
    topic_of,
)
from scripts.fetch_guidance import page_text, without_links

EXPANSION = DATA / "kb_expansion"
OPEN = re.compile(r"CC BY(-SA)? \d\.\d|Public domain \(US government\)")


def rows(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


MANIFEST = rows(EXPERIMENT / "manifest.csv")


def test_the_sizes_are_nested_and_follow_the_written_rule():
    today = [r for r in MANIFEST if r["text_from"] == "index"]
    assert MANIFEST[: len(today)] == today
    assert {r["id"] + ".txt" for r in today} == set(shipped_works())
    rest = [r["id"] for r in MANIFEST[len(today) :]]
    assert rest == sorted(rest, key=order)
    assert [int(r["place"]) for r in MANIFEST] == list(range(1, len(MANIFEST) + 1))
    assert Counter(r["size"] for r in MANIFEST) == {
        str(len(today)): len(today),
        "500": 500 - len(today),
        "1000": 500,
        "all": len(MANIFEST) - 1000,
    }


def test_every_work_is_there_once_under_an_open_licence():
    assert len({r["id"] for r in MANIFEST}) == len(MANIFEST)
    assert len({r["sha256"] for r in MANIFEST}) == len(MANIFEST)
    topics = {
        t["topic"]
        for t in json.loads((EXPERIMENT / "topics.json").read_text(encoding="utf-8"))
    }
    for r in MANIFEST:
        assert OPEN.fullmatch(r["licence"]), r["id"]
        assert r["topic"] in topics, r["id"]
        assert r["url"].startswith("https://"), r["id"]


def test_the_list_to_ship_comes_from_the_collection_and_has_credits():
    known = {r["id"]: r for r in MANIFEST}
    listed = rows(EXPANSION / "to_ship.csv")
    credits = json.loads((EXPANSION / "credits.json").read_text(encoding="utf-8"))
    assert len(credits) == len(listed)
    for r in listed:
        assert known[r["id"]]["text_from"] != "index", r["id"]
        assert r["reason"] and r["licence"] == known[r["id"]]["licence"], r["id"]
        name = (
            f"auto_epmc_{r['id']}.txt"
            if r["id"].startswith("PMC")
            else f"auto_{r['id']}.txt"
        )
        assert credits[name]["license"] == r["licence"], r["id"]
        assert credits[name]["license_url"].startswith("https://"), r["id"]
    kept = {r["id"] for r in rows(EXPANSION / "part1.csv") if r["decision"] == "keep"}
    assert kept <= {r["id"] for r in listed}


def test_study_type_and_topic_come_from_the_title():
    assert study_type("Position stand: protein and exercise", []) == "guideline"
    assert study_type("Rest between sets: a meta-analysis", []) == "systematic review"
    assert study_type("Sleep in runners", ["Randomized Controlled Trial"]) == "trial"
    assert study_type("Sleep in runners", []) == "study"
    assert topic_of("Creatine and memory") == "creatine"
    assert topic_of("Nothing we know") == "other"


def test_text_from_jats_leaves_out_citations_tables_and_funding():
    article = ET.fromstring(
        "<article><front><article-meta><abstract><p>Short.</p></abstract></article-meta></front><body>"
        '<sec><title>Results</title><p>It helps [<xref ref-type="bibr">1</xref>].</p>'
        "<table-wrap><p>numbers</p></table-wrap></sec>"
        "<sec><title>Funding</title><p>Paid by us.</p></sec></body></article>"
    )
    assert text_from_jats(article) == "Short.\nResults\nIt helps."


def test_a_page_loses_its_list_of_contents():
    assert without_links(["- How much?", "How much?", "- Eat well."]) == [
        "How much?",
        "- Eat well.",
    ]
    html = '<div id="topic-summary"><h3>What?</h3><p>Food.</p></div><div><p>Links elsewhere</p></div>'
    assert page_text(html, "MedlinePlus") == "What?\nFood."
