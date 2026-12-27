"""A piece of a cut is placed where its words were taken from, also when the text repeats them."""

import pytest
from langchain_text_splitters import RecursiveCharacterTextSplitter

from scripts.embed_experiment import SEPARATORS, _places


def test_a_repeated_title_is_not_placed_in_an_earlier_piece():
    title = "Effects of creatine on strength"
    first, second = f"Title: {title}. Some words before it.", "The results follow."
    text = f"{first}\n\n{title}\n\n{second}"
    places = _places(text, [first, title, second], overlap=100)
    assert places == [0, len(first) + 2, len(text) - len(second)]


def test_an_overlap_is_found_again():
    assert _places("one two three four", ["one two three", "three four"], 6) == [0, 8]


def test_text_that_is_left_out_is_an_error():
    with pytest.raises(ValueError, match="No place"):
        _places("one two three", ["one", "three"], 0)
    with pytest.raises(ValueError, match="end of the text"):
        _places("one two three", ["one two"], 0)


@pytest.mark.parametrize("size", [120, 300])
def test_the_splitter_leaves_no_gap_in_a_text_full_of_repeats(size):
    rows = [
        f"Results\n\nThe same sentence. Row {i}. The same sentence." for i in range(60)
    ]
    text = "\n\n".join(rows)
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=size, chunk_overlap=20, separators=SEPARATORS
    )
    pieces = splitter.split_text(text)
    places = _places(text, pieces, 20)
    assert [text[a:][: len(p)] for a, p in zip(places, pieces, strict=True)] == pieces
    # A row's number stands once in the text, so its place is known for sure.
    for i in range(60):
        at = text.index(f"Row {i}.")
        assert any(
            a <= at and f"Row {i}." in p and at < a + len(p)
            for a, p in zip(places, pieces, strict=True)
        )
