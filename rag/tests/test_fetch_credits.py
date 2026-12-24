"""The licence checks of scripts/fetch_credits.py, without the network."""

import xml.etree.ElementTree as ET

import pytest

from scripts.fetch_credits import credit_from_pmc, stricter

ND = ("by-nc-nd", "4.0")
BY = ("by", "4.0")


def article(license_text: str) -> ET.Element:
    return ET.fromstring(
        "<article><front><article-meta>"
        '<article-id pub-id-type="pmcid">PMC1</article-id>'
        '<article-id pub-id-type="doi">10.1/x</article-id>'
        "<title-group><article-title>T</article-title></title-group>"
        "<pub-date><year>2022</year></pub-date>"
        "<permissions><license><ref>https://creativecommons.org/licenses/by/4.0/</ref>"
        f"<p>{license_text}</p></license></permissions>"
        "</article-meta></front></article>"
    )


def test_a_licence_in_words_counts_too():
    assert credit_from_pmc(article("Under CC BY 4.0."))[1]["license"] == "CC BY 4.0"
    with pytest.raises(ValueError, match="by-nc-nd"):
        credit_from_pmc(article("Open access under the CC BY-NC-ND 4.0 license."))


def test_the_stricter_licence_wins():
    assert stricter("CC BY 4.0", {ND}) == ND
    assert stricter("CC BY 4.0", {BY, ND}) == ND
    assert stricter("CC BY-NC-ND 4.0", {BY}) == ND


def test_no_conflict_when_crossref_agrees_or_is_silent():
    assert stricter("CC BY 4.0", {BY}) is None
    assert stricter("CC BY 4.0", set()) is None
