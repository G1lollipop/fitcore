"""Chroma's chunking evaluation as its report ran it, to see that our reading of it is right.

    cd rag
    python -m scripts.chroma_check --chroma <cloned chunking_evaluation> --model <all-MiniLM-L6-v2>

All five texts together, cut by tokens, the five nearest chunks of each question: which share of the
evidence do they hold? No key and no graphics card. The report:
https://www.trychroma.com/research/evaluating-chunking
"""

import argparse
import csv
import json
from pathlib import Path

import numpy as np

from scripts.cut_experiment import embedder
from scripts.embed_experiment import _places

SEPARATORS = ["\n\n", "\n", ".", "?", "!", " ", ""]


def recall(chunks: list[tuple[int, int]], evidence: list[tuple[int, int]]) -> float:
    held = {i for a, b in chunks for i in range(a, b)}
    wanted = {i for a, b in evidence for i in range(a, b)}
    return len(held & wanted) / len(wanted)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--chroma", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--sizes", type=int, nargs="+", default=[250, 200])
    args = parser.parse_args()
    import tiktoken
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    tokens = tiktoken.get_encoding("cl100k_base")
    data = (
        args.chroma / "chunking_evaluation/evaluation_framework/general_evaluation_data"
    )
    with (data / "questions_df.csv").open(encoding="utf-8", newline="") as file:
        questions = list(csv.DictReader(file))
    embed = embedder(args.model, args.chroma.parent / "vectors")
    asked = embed([q["question"] for q in questions])
    corpora = {
        f.stem: f.read_text(encoding="utf-8") for f in (data / "corpora").glob("*.md")
    }
    for size in args.sizes:
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=size,
            chunk_overlap=0,
            separators=SEPARATORS,
            length_function=lambda t: len(tokens.encode(t, disallowed_special=())),
        )
        places: list[tuple[str, int, int]] = []
        texts: list[str] = []
        for name, text in corpora.items():
            own = splitter.split_text(text)
            starts = _places(text, own, 0)
            places += [(name, a, a + len(t)) for a, t in zip(starts, own, strict=True)]
            texts += own
        nearest = np.argsort(-(asked @ embed(texts).T), axis=1, kind="stable")[:, :5]
        scores: dict[str, list[float]] = {}
        for question, rows in zip(questions, nearest, strict=True):
            name = question["corpus_id"]
            found = [places[r][1:] for r in rows if places[r][0] == name]
            evidence = [
                (e["start_index"], e["end_index"])
                for e in json.loads(question["references"])
            ]
            scores.setdefault(name, []).append(recall(found, evidence))
        scores["all"] = [x for own in scores.values() for x in own]
        print(f"Recursive {size}, overlap 0: {len(texts)} chunks, recall of five")
        for name, own in scores.items():
            print(
                f"  {name:16} {np.mean(own):.3f} ± {np.std(own):.3f}  {len(own)} questions"
            )


if __name__ == "__main__":
    main()
