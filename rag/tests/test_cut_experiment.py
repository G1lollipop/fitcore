"""The cuts of the second series: where sections start, and that no cut loses text or evidence."""

import numpy as np
import pytest

from scripts.cut_experiment import (
    headings,
    paragraphs,
    recursive,
    sections,
    semantic,
    sentences,
    title_of,
    with_section,
)

LONG = (
    "Twelve trained men lifted three times a week for eight weeks, and their strength was "
    "measured before the first and after the last week by the same person. "
)
WORK = f"""Title: Lifting and strength
Tags: strength

Abstract
{LONG}

Who took part
{LONG}
These were the two groups:
Men: 12 of them;
Women: 11 of them.
2.1. Training load
{LONG}

Table 1
Load of each group
{LONG}
References
1 Smith and others on load
2 Jones and others on rest"""


def names(text: str) -> list[str]:
    return [name for _, name in headings(text)]


def test_headings_are_told_from_lists_tables_and_references():
    assert names(WORK) == [
        "Abstract",
        "Who took part",
        "2.1. Training load",
        "References",
    ]
    assert all(WORK[at:].lstrip("# ").startswith(name) for at, name in headings(WORK))


def test_marked_headings_lose_their_marks():
    assert names(f"## Dose\n{LONG}\n### How much:\n{LONG}") == ["Dose", "How much"]


def test_in_a_text_from_a_pdf_only_known_and_numbered_lines_are_headings():
    lines = "\n".join(
        ["Strength rose in both of the groups that", "Lifted twice a week"] * 20
    )
    assert names(f"Methods\n{lines}\n3.1 Main outcome\n{lines}") == [
        "Methods",
        "3.1 Main outcome",
    ]


def topics(texts: list[str]) -> np.ndarray:
    """A made-up embedding: about lifting, or about food."""
    return np.array([[1.0, 0.0] if "lift" in t else [0.0, 1.0] for t in texts])


@pytest.mark.parametrize(
    "cut",
    [
        lambda t: recursive(t, 200, 20),
        lambda t: sections(t, 200, 20),
        lambda t: paragraphs(t, 200),
        lambda t: semantic(t, 200, 0.1, topics),
    ],
)
def test_no_cut_loses_a_word(cut):
    held = np.zeros(len(WORK), dtype=bool)
    spans = cut(WORK)
    for a, b in spans:
        assert WORK[a:b] == WORK[a:b].strip()
        held[a:b] = True
    assert not "".join(c for c, h in zip(WORK, held, strict=True) if not h).strip()
    assert spans == sorted(spans)


def test_a_section_starts_a_piece_and_small_ones_share_one():
    spans = sections(WORK, 260, 20)
    starts = [WORK[a:b].split("\n")[0] for a, b in spans]
    assert "Who took part" in starts and "2.1. Training load" in starts
    assert len(sections("A\n\nB", 100)) == 1
    assert max(b - a for a, b in spans) <= 260


def test_paragraphs_are_never_cut():
    long = "word " * 100 + "end."
    text = f"One.\n{long}\nTwo.\nThree."
    pieces = [text[a:b] for a, b in paragraphs(text, 50)]
    assert pieces == ["One.", long, "Two.\nThree."]


def test_a_sentence_ends_at_a_sign_or_a_line():
    text = "First one. It holds 2.5 g a day! Next line\nLast"
    assert [text[a:b] for a, b in sentences(text, least=1)] == [
        "First one.",
        "It holds 2.5 g a day!",
        "Next line",
        "Last",
    ]
    assert [text[a:b] for a, b in sentences(text, least=15)][
        0
    ] == "First one. It holds 2.5 g a day!"


def test_the_semantic_cut_is_where_the_topic_changes():
    lift = "They lift the bar on every single one of the days that the plan names for it, and then they rest a little."
    food = "They eat a bowl of rice on every single one of the days that the plan names for it, and then they rest."
    text = " ".join([lift, lift, food, food])
    pieces = [text[a:b] for a, b in semantic(text, 1000, 0.1, topics)]
    assert pieces == [f"{lift} {lift}", f"{food} {food}"]


def test_a_piece_carries_its_title_and_section():
    at = WORK.index(LONG, WORK.index("Who took part"))
    pieces = [
        {"source": "a.txt", "text": WORK[:20], "at": [0, 20]},
        {"source": "a.txt", "text": WORK[at : at + 30], "at": [at + 7, at + 37]},
    ]
    assert title_of(WORK) == "Lifting and strength"
    # The work can start later in a file that holds several.
    first, second = with_section(pieces, {"a.txt": (7, WORK)})
    assert first["search"] == f"Lifting and strength\n\n{WORK[:20]}"
    assert second["section"] == "Who took part"
    assert second["search"].startswith("Lifting and strength\nWho took part\n\nTwelve")
    assert second["text"] == pieces[1]["text"]
