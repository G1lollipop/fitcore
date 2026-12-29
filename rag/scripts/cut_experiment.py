"""Cut today's works in other ways, for part A of docs/rag-experiments-2.md.

    cd rag
    python -m scripts.cut_experiment --texts <texts> --out <folder> --sentences <MiniLM folder> [--chroma <repo>]

Writes one folder a cut, in the form that embed_experiment.py embeds, and the lengths of each. Every cut
covers exactly the text of today's passages, which are in `today` with their places. No key, no network, no graphics card.

A cut is a list of places (start, end) in the text, so that evidence and labels stay findable.
"""

from __future__ import annotations

import argparse
import bisect
import csv
import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from scripts.embed_experiment import (
    SEPARATORS,
    _asked,
    _covered,
    _key,
    _pieces,
    _places,
    _write,
)

Span = tuple[int, int]

# --- Headings ---------------------------------------------------------------

# Always headings. In a text from a PDF every line is short, so there only these and numbered lines are.
_KNOWN = re.compile(
    r"(abstract|background|introduction|objectives?|methods?|materials and methods|results|discussion|"
    r"results and discussion|limitations|(practical|clinical) (applications|implications)|"
    r"conclusions?|summary|key points|funding|acknowledge?ments|references)",
    re.I,
)
_MARKED = re.compile(r"#{1,6}\s+\S")
_NUMBERED = re.compile(r"1?\d(\.\d{1,2}){0,3}\.?\s+[A-Z][^|]*[^\s.,;|-]")
_PLAIN = re.compile(r"[A-Z“\"'][^|<>=≤≥]*[^\s.,;|]")
_LABEL = re.compile(
    r"(table|figure|fig\.?|box|appendix|source url|title|license|tags|full size|editor|received|accepted)\b",
    re.I,
)
_BODY = 150  # characters of a line that is surely text; a whole sentence is from half of that


def _lines(text: str) -> list[Span]:
    """Every line that holds something, without the white space around it."""
    return [m.span() for m in re.finditer(r"\S(?:[^\n]*\S)?", text)]


def headings(text: str) -> list[tuple[int, str]]:
    """Where a section starts, and its name. The works have no marks for most headings, so this guesses:
    a short line that starts like a title, does not end like a sentence and has a long line below it."""
    lines = _lines(text)
    if not lines:
        return []
    lengths = [b - a for a, b in lines]
    wrapped = float(np.percentile(lengths, 90)) < _BODY
    found: list[tuple[int, str]] = []
    above_body = False  # the line below is text, or a heading with text below it
    for n in range(len(lines) - 1, -1, -1):
        start, end = lines[n]
        line = text[start:end]
        if _MARKED.match(line) or _KNOWN.fullmatch(line.rstrip(":")):
            is_heading = True
        elif len(line) > 120 or _LABEL.match(line):
            is_heading = False
        elif _NUMBERED.fullmatch(line):
            is_heading = not wrapped or len(line) < 70
        else:
            is_heading = (
                not wrapped
                and above_body
                and bool(_PLAIN.fullmatch(line))
                # "The protocols were:" introduces a list, "Objective:" is a heading.
                and not (line.endswith(":") and len(line.split()) > 4)
                and not (n and _LABEL.match(text[slice(*lines[n - 1])]))
            )
        name = line.lstrip("# ").rstrip(": ")
        if is_heading:
            if name.lower() == "references":
                found.clear()  # the numbered lines of the list below it
            found.append((start, name))
        above_body = (
            is_heading
            or len(line) >= _BODY
            or (len(line) >= _BODY / 2 and line[-1] in ".?!")
        )
    return found[::-1]


# --- Cuts -------------------------------------------------------------------


def recursive(text: str, size: int, overlap: int) -> list[Span]:
    """The base: as the app cuts."""
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    pieces = RecursiveCharacterTextSplitter(
        chunk_size=size, chunk_overlap=overlap, separators=SEPARATORS
    ).split_text(text)
    # What was kept for an overlap can be left as a piece of its own, which says nothing new.
    pieces = [
        p
        for n, p in enumerate(pieces)
        if not (n and len(p) <= overlap and pieces[n - 1].endswith(p))
    ]
    places = _places(text, pieces, overlap)
    return [(a, a + len(p)) for a, p in zip(places, pieces, strict=True)]


def sections(text: str, size: int, overlap: int = 100) -> list[Span]:
    """The base inside each section. Whole sections that follow each other share a piece while they fit."""
    starts = [0, *(a for a, _ in headings(text) if text[:a].strip()), len(text)]
    out: list[Span] = []
    open_: Span | None = None
    for a, b in zip(starts, starts[1:], strict=False):
        if not text[a:b].strip():
            continue
        if open_ and b - open_[0] <= size:
            open_ = (open_[0], b)
            continue
        if open_:
            out.append(open_)
            open_ = None
        if b - a <= size:
            open_ = (a, b)
        else:
            out += [(a + x, a + y) for x, y in recursive(text[a:b], size, overlap)]
    if open_:
        out.append(open_)
    return [_trim(text, s) for s in out]


def paragraphs(text: str, size: int) -> list[Span]:
    """Whole paragraphs, never cut. A group ends where its length is nearest to `size`."""
    out: list[Span] = []
    open_: Span | None = None
    for a, b in _lines(text):
        if open_ and b - open_[0] - size > size - (open_[1] - open_[0]):
            out.append(open_)
            open_ = None
        open_ = (open_[0], b) if open_ else (a, b)
    return [*out, open_] if open_ else out


def sentences(text: str, least: int = 100) -> list[Span]:
    """Sentences and lines; a short one goes together with the next."""
    out: list[Span] = []
    start: int | None = None
    for a, b in _lines(text):
        ends = [
            m.end() for m in re.finditer(r"[.!?][”\")\]]*(?=\s+[A-Z(“\"\d])", text[a:b])
        ]
        for end in [*(a + e for e in ends), b]:
            if start is None:
                start = a + len(text[a:end]) - len(text[a:end].lstrip())
            a = end
            if end - start >= least:
                out.append((start, end))
                start = None
    if start is not None:
        out.append((start, _lines(text)[-1][1]))
    return out


def semantic(
    text: str, size: int, looseness: float, embed: Callable[[list[str]], np.ndarray]
) -> list[Span]:
    """Where the topic changes, as Chroma's ClusterSemanticChunker finds it: of all ways to cut, the one
    whose sentences are most alike inside the pieces, each at most `size` characters. Alike means more
    than usual in the work; `looseness` lowers that bar, so it sets the length."""
    units = sentences(text)
    if len(units) < 2:
        return units
    vectors = embed([text[a:b] for a, b in units])
    alike = vectors @ vectors.T
    n = len(units)
    alike = alike - (alike.sum() - np.trace(alike)) / (n * (n - 1)) + looseness
    np.fill_diagonal(alike, 0)
    best = np.zeros(n + 1)
    first = np.zeros(n + 1, dtype=int)
    for end in range(1, n + 1):
        best[end] = -np.inf
        gain = 0.0
        for start in range(end - 1, -1, -1):
            if start < end - 1 and units[end - 1][1] - units[start][0] > size:
                break
            gain += 2 * float(alike[start, start + 1 : end].sum())
            if best[start] + gain > best[end]:
                best[end], first[end] = best[start] + gain, start
    out: list[Span] = []
    end = n
    while end:
        out.append((units[first[end]][0], units[end - 1][1]))
        end = int(first[end])
    return out[::-1]


def _trim(text: str, span: Span) -> Span:
    part = text[slice(*span)]
    return span[0] + len(part) - len(part.lstrip()), span[0] + len(part.rstrip())


# --- What a piece carries ---------------------------------------------------


def _named(
    piece: dict[str, Any], at: int, found: list[tuple[int, str]], title: str = ""
) -> dict[str, Any]:
    """The piece with its section, and with the title and that before the words that are searched. A
    piece that starts with a heading belongs to that one."""
    n = bisect.bisect_right([at + a for a, _ in found], piece["at"][0]) - 1
    name = found[n][1] if n >= 0 else ""
    head = "\n".join(x for x in (title, name if name != title else "") if x)
    searched = {"search": f"{head}\n\n{piece['text']}"} if head else {}
    return {**piece, "section": name, **searched}


def title_of(text: str) -> str:
    found = re.search(r"^Title:\s*(.+)$", text, re.M)
    return found[1].strip() if found else ""


def with_section(
    pieces: list[dict[str, Any]], works: dict[str, tuple[int, str]]
) -> list[dict[str, Any]]:
    """Part B: the title of the work and the name of the section."""
    own = {s: (at, headings(t), title_of(t)) for s, (at, t) in works.items()}
    return [_named(p, *own[p["source"]]) for p in pieces]


# --- All of them ------------------------------------------------------------


def embedder(model: Path, cache: Path) -> Callable[[list[str]], np.ndarray]:
    """all-MiniLM-L6-v2 on the processor. What was made once is kept."""
    loaded: list[Any] = []

    def embed(texts: list[str]) -> np.ndarray:
        file = cache / f"{_key(chr(0).join(texts))}.npy"
        if not file.exists():
            if not loaded:
                import torch
                from sentence_transformers import SentenceTransformer

                torch.set_num_threads(4)
                loaded.append(SentenceTransformer(str(model), device="cpu"))
            cache.mkdir(parents=True, exist_ok=True)
            vectors = loaded[0].encode(texts, batch_size=64, normalize_embeddings=True)
            part = file.with_suffix(".part")
            with part.open("wb") as out:
                np.save(out, vectors)
            part.replace(file)
        return np.load(file)

    return embed


Cut = Callable[[str], list[Span]]


def all_cuts(embed: Callable[[list[str]], np.ndarray]) -> dict[str, Cut]:
    """Part A. The sizes give every cut the mean length of the base."""
    return {
        "base": lambda t: recursive(t, 1800, 100),
        "headings": lambda t: sections(t, 2000),
        "paragraphs": lambda t: paragraphs(t, 1200),
        "semantic": lambda t: semantic(t, 1800, 0.10, embed),
        "overlap-0": lambda t: recursive(t, 1800, 0),
        "overlap-360": lambda t: recursive(t, 1800, 360),
    }


def chroma_works(
    folder: Path,
) -> tuple[dict[str, tuple[int, str]], list[dict[str, Any]]]:
    """The PubMed part of Chroma's test: its works, each with its place in their one file, and the
    questions with the places of their evidence."""
    data = folder / "chunking_evaluation/evaluation_framework/general_evaluation_data"
    text = (data / "corpora/pubmed.md").read_bytes().decode().replace("\r\n", "\n")
    starts = [m.start() for m in re.finditer(r"^PMID: ", text, re.M)] + [len(text)]
    works = {
        f"work-{n}.txt": (a, text[a:b])
        for n, (a, b) in enumerate(zip(starts, starts[1:], strict=False))
    }
    with (data / "questions_df.csv").open(encoding="utf-8", newline="") as file:
        rows = [r for r in csv.DictReader(file) if r["corpus_id"] == "pubmed"]
    questions = []
    for row in rows:
        evidence = json.loads(row["references"])
        places = [[e["start_index"], e["end_index"]] for e in evidence]
        if [text[a:b] for a, b in places] != [e["content"] for e in evidence]:
            raise ValueError(f"The evidence is not in its place: {row['question']}")
        questions.append({"question": row["question"], "evidence": places})
    return works, questions


def _save(folder: Path, pieces: list[dict[str, Any]], asked: list[str]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    lines = "".join(json.dumps(p, ensure_ascii=False) + "\n" for p in pieces)
    _write(folder / "passages.jsonl", lines.encode())
    _write(folder / "asked.json", json.dumps(asked, ensure_ascii=False).encode())


def lengths(pieces: list[dict[str, Any]]) -> dict[str, Any]:
    sizes = np.array([len(p["text"]) for p in pieces])
    steps = [5, 25, 50, 75, 95, 100]
    return {
        "pieces": len(sizes),
        "mean": round(float(sizes.mean())),
        "5, 25, 50, 75, 95, 100%": [int(x) for x in np.percentile(sizes, steps)],
        "below 300": round(float((sizes < 300).mean()), 3),
    }


# Which cuts also get the title and the section, and the names of those folders.
TITLED = {"base": "title", "overlap-0": "overlap-0-title"}


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--texts", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--sentences", type=Path, required=True, help="the folder of all-MiniLM-L6-v2"
    )
    parser.add_argument(
        "--chroma",
        type=Path,
        help="the cloned chunking_evaluation: its PubMed part too",
    )
    args = parser.parse_args()
    cuts = all_cuts(embedder(args.sentences, args.out / "sentences"))
    report: dict[str, Any] = {}

    def save(
        folder: Path, name: str, pieces: list[dict[str, Any]], asked: list[str]
    ) -> None:
        _save(folder / name, pieces, asked)
        report[(folder / name).relative_to(args.out).as_posix()] = lengths(pieces)

    # The test questions stay closed, so only those of the development part go along.
    own = _asked()
    covered = list(_covered(args.texts))
    today = [
        {"id": i, "source": source, "text": text[a:b], "at": [a, b]}
        for source, text, spans, _ in covered
        for a, b, i in spans
    ]
    _save(args.out / "today", today, own)
    for name, cut in cuts.items():
        pieces = []
        for source, text, spans, runs in covered:
            places = [(a + x, a + y) for a, b in runs for x, y in cut(text[a:b])]
            pieces += _pieces(source, text, spans, places)
        save(args.out, name, pieces, own)
        # Part B, and for the second combination the cut that won A by read recall with it.
        if name in TITLED:
            works = {source: (0, text) for source, text, _, _ in covered}
            _save(args.out / TITLED[name], with_section(pieces, works), own)

    if args.chroma:
        works, questions = chroma_works(args.chroma)
        asked = sorted({q["question"] for q in questions})
        for name, cut in cuts.items():
            pieces = [
                # `at` is the place in their file, as for the evidence.
                {
                    "id": f"{source[:-4]}-{a}",
                    "source": source,
                    "text": text[a:b],
                    "at": [at + a, at + b],
                }
                for source, (at, text) in works.items()
                for a, b in cut(text)
            ]
            save(args.out / "chroma", name, pieces, asked)
            if name == "base":
                _save(args.out / "chroma/title", with_section(pieces, works), asked)
        _write(args.out / "chroma/questions.json", json.dumps(questions).encode())

    _write(args.out / "lengths.json", json.dumps(report, indent=1).encode())
    for name, row in report.items():
        print(name, json.dumps(row))


if __name__ == "__main__":
    main()
