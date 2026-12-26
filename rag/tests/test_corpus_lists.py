"""The lists of the knowledge-base expansion agree with each other and with their own rules."""

import csv
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter

import pytest

pytest.importorskip("trafilatura")

from scripts import experiment_corpus, fetch_guidance
from scripts.experiment_corpus import (
    DATA,
    EXPERIMENT,
    order,
    shipped_works,
    study_type,
    text_from_jats,
    topic_of,
)
from scripts.fetch_credits import credit_from_pmc
from scripts.fetch_guidance import licence_problem, page_text, without_links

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
        assert (
            r["licence_from"]
            in {
                "index": ("data/credits.json",),
                "pmc": ("pmc and crossref", "pmc only"),
                "page": ("publisher",),
            }[r["text_from"]]
        ), r["id"]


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


BY_NC_SA = (
    '<p>This work (Food quality by <a href="https://example.org">the program</a>) is licensed under a '
    '<a rel="license" href="https://creativecommons.org/licenses/by-nc-sa/4.0/">Creative Commons '
    "Attribution-NonCommercial-ShareAlike 4.0 International License</a>, except where otherwise noted.</p>"
)
BY = (
    '<p>This work is licensed under a <a rel="license" href="https://creativecommons.org/licenses/by/4.0/">'
    "Creative Commons Attribution 4.0 International License</a>.</p>"
)


def test_a_page_with_its_own_nc_or_nd_licence_is_refused():
    in_words = "<p>Under the Creative Commons Attribution Non-Commercial licence.</p>"
    no_derivatives = BY.replace("/by/", "/by-nd/")
    for page in (BY_NC_SA, BY + BY_NC_SA, in_words, no_derivatives):
        for licence in ("CC BY 4.0", "Public domain (US government)"):
            assert licence_problem(page, licence), page


def test_a_page_has_to_state_the_licence_it_is_listed_under():
    assert licence_problem(BY, "CC BY 4.0") is None
    assert licence_problem("<p>Eat well.</p>", "CC BY 4.0")
    assert licence_problem(BY.replace("4.0", "3.0"), "CC BY 4.0")
    assert licence_problem("<p>Eat well.</p>", "Public domain (US government)") is None
    # The editor of the site knows the names of all licences; that says nothing about the page.
    names = (
        '<script>{"CC BY-NC": "Creative Commons Attribution-NonCommercial"}</script>'
    )
    assert licence_problem(names + BY, "CC BY 4.0") is None


def test_a_refused_page_leaves_no_text(tmp_path, monkeypatch):
    listed = {
        "publishers": {"Book": {"licence": "CC BY 4.0"}},
        "pages": [
            {
                "id": i,
                "publisher": "Book",
                "title": i,
                "url": f"https://example.org/{i}",
            }
            for i in ("open", "closed")
        ],
    }
    (tmp_path / "list.json").write_text(json.dumps(listed), encoding="utf-8")
    monkeypatch.setattr(fetch_guidance, "LIST", tmp_path / "list.json")
    monkeypatch.setattr("sys.argv", ["fetch_guidance.py", "--work", str(tmp_path)])
    (tmp_path / "pages").mkdir()
    body = "<article>" + "<p>Eat many kinds of vegetables each day.</p>" * 20
    for name, licence in (("open", BY), ("closed", BY_NC_SA)):
        (tmp_path / "pages" / f"{name}.html").write_text(
            f"<html><body>{body}{licence}</article></body></html>", encoding="utf-8"
        )
    fetch_guidance.main()
    assert [p.stem for p in (tmp_path / "guidance").iterdir()] == ["open"]


def test_a_paper_that_says_noncommercial_in_words_is_refused():
    article = ET.fromstring(
        '<article><front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id>'
        "<title-group><article-title>Food</article-title></title-group><pub-date><year>2025</year></pub-date>"
        "<permissions><license><license_ref>https://creativecommons.org/licenses/by/4.0/</license_ref>"
        "<license-p>Creative Commons Attribution-NonCommercial 4.0 International License.</license-p>"
        "</license></permissions></article-meta></front></article>"
    )
    with pytest.raises(ValueError, match="NonCommercial"):
        credit_from_pmc(article)
    words = article.find(".//license-p")
    words.text = words.text.replace("-NonCommercial", "")
    assert credit_from_pmc(article)[1]["license"] == "CC BY 4.0"


class Answer:
    def __init__(self, status, text="", location=None):
        self.status_code, self.text, self.ok = status, text, status < 400
        self.is_redirect, self.headers = location is not None, {"location": location}


def site_with(answers, monkeypatch):
    monkeypatch.setattr(fetch_guidance.time, "sleep", lambda _: None)
    site = fetch_guidance.Site()
    monkeypatch.setattr(site.session, "get", lambda url, **_: answers[url])
    return site


def test_robots_txt_that_cannot_be_read_closes_the_site(monkeypatch):
    for status, is_open in ((503, False), (429, False), (404, True)):
        site = site_with(
            {
                "https://a.org/robots.txt": Answer(status),
                "https://a.org/x": Answer(200, "text"),
            },
            monkeypatch,
        )
        if is_open:
            assert site.get("https://a.org/x").text == "text"
        else:
            with pytest.raises(PermissionError):
                site.get("https://a.org/x")


def test_a_redirect_is_checked_against_the_rules_of_its_new_site(monkeypatch):
    site = site_with(
        {
            "https://a.org/robots.txt": Answer(404),
            "https://a.org/x": Answer(301, location="https://b.org/x"),
            "https://b.org/robots.txt": Answer(200, "User-agent: *\nDisallow: /"),
            "https://b.org/x": Answer(200, "text"),
        },
        monkeypatch,
    )
    with pytest.raises(PermissionError, match="b.org"):
        site.get("https://a.org/x")


def test_refetch_saves_only_the_listed_text_and_reports_the_rest(tmp_path, monkeypatch):
    credit = {"title": "Food", "license": "CC BY 4.0"}
    good = experiment_corpus.with_header(credit, "https://x.org", "carbs", "Eat well.")
    ids = ("same", "changed", "missing", "there")
    lines = ["id,url,topic,text_from,sha256"]
    lines += [
        f"{i},https://x.org,carbs,pmc,{experiment_corpus.sha256(good)}" for i in ids
    ]
    (tmp_path / "manifest.csv").write_text("\n".join(lines), encoding="utf-8")
    texts = tmp_path / "texts"
    texts.mkdir()
    (texts / "there.txt").write_text(good, encoding="utf-8", newline="\n")
    (texts / "same.txt").write_text("half a te", encoding="utf-8")
    monkeypatch.setattr(experiment_corpus, "EXPERIMENT", tmp_path)
    monkeypatch.setattr(experiment_corpus.time, "sleep", lambda _: None)
    asked = []

    def answer(pmcids):
        asked.extend(pmcids)
        return {
            "same": {**credit, "body": "Eat well."},
            "changed": {**credit, "body": "Eat better."},
        }

    monkeypatch.setattr(experiment_corpus, "fetch_articles", answer)
    assert experiment_corpus.refetch(tmp_path / "work") == 2
    assert asked == ["same", "changed", "missing"]
    assert sorted(p.stem for p in texts.iterdir()) == ["same", "there"]
    assert (texts / "same.txt").read_text(encoding="utf-8") == good
