"""What the last test of docs/rag-experiments-2.md (G3) needs of its questions: a made-up answer (HyDE) with
its vector, and the vector of each search by both embedding models. No piece is embedded again.

    cd rag
    python scripts/final_queries.py --out <folder> --data <folder of cut_experiment> --models <folder>
    ... --part test --open-test      the test questions, once. Without both only the development ones are read

One card, one text at a time, and the first text counts: what is written is never written again. The 4B runs
on the processor in 16 bits, about 8 GB of memory. The searches of the development questions are always
embedded too: when they do not give the stored vectors again, nothing may be scored.
Stop it at any moment; the same command goes on. No key, no network. The folder stays outside git.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.embed_experiment import _key, _questions, _read_queries  # noqa: E402
from scripts.write_experiment import _rows, _save, question_prompts  # noqa: E402

WRITER, SMALL, LARGE = "Qwen3-1.7B", "Qwen3-Embedding-0.6B", "Qwen3-Embedding-4B"
STORED = {SMALL: "base/Qwen3-Embedding-0.6B/dim-1024", LARGE: f"base/{LARGE}/dim-2560"}
ALIKE = 0.999


def searched_as(question: dict[str, Any]) -> str:
    """`searchedAs` in rank.ts: without a stored query the question is searched as it was typed."""
    return (question.get("queries") or [question["question"]])[0]


def prepare(out: Path, part: str) -> None:
    file = out / "made.json"
    # First, so that a wrong folder does not open the test part.
    if file.exists() and json.loads(file.read_text(encoding="utf-8"))["part"] != part:
        sys.exit(f"{out} holds the other part: take a new folder")
    asked = [q for q in _questions(part) if q["inScope"]]
    checked = asked if part == "dev" else [q for q in _questions("dev") if q["inScope"]]
    made = {
        "part": part,
        "questions": len(asked),
        "without a stored query": sum(not q.get("queries") for q in asked),
    }
    out.mkdir(parents=True, exist_ok=True)
    prompts = [
        p
        for q in asked
        for p in question_prompts("own", q["question"], (q.get("queries") or [None])[0])
        if p["id"].startswith("hyde/")
    ]
    _save(out / "prompts.jsonl", prompts)
    texts = sorted({searched_as(q) for q in [*asked, *checked]})
    (out / "asked.json").write_text(
        json.dumps(texts, ensure_ascii=False), encoding="utf-8"
    )
    file.write_text(json.dumps(made, indent=1), encoding="utf-8")
    print(made, flush=True)


def texts(out: Path) -> str:
    """The first text of each question, as the pieces of an index. Returns their hash."""
    said: dict[str, str] = {}
    for row in _rows(out / "written-1-of-1.jsonl"):
        said.setdefault(row["id"], row["text"])
    prompts = _rows(out / "prompts.jsonl")
    missing = [p["id"] for p in prompts if not said.get(p["id"])]
    if missing:
        sys.exit(f"{len(missing)} of {len(prompts)} have no text: run it again")
    rows = [
        {"id": p["id"].rsplit("/", 1)[1], "source": "hyde", "text": said[p["id"]]}
        for p in prompts
    ]
    _save(out / "passages.jsonl", rows)
    return hashlib.sha256((out / "passages.jsonl").read_bytes()).hexdigest()


def alike(out: Path, data: Path, model: str) -> float:
    """The lowest cosine between the development vectors made now and the stored ones."""
    keys = [_key(searched_as(q)) for q in _questions("dev") if q["inScope"]]
    now, then = (
        _read_queries(folder / "query-vectors.json", keys)[1].astype("f8")
        for folder in (out / model, data / STORED[model])
    )
    both = (now * then).sum(1)
    return float(
        (both / np.linalg.norm(now, axis=1) / np.linalg.norm(then, axis=1)).min()
    )


def call(script: str, *options: object) -> None:
    file = Path(__file__).with_name(script)
    code = subprocess.run(
        [sys.executable, "-u", str(file), *map(str, options)],
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    ).returncode
    if code:
        sys.exit(f"{script} ended with {code}: the same command goes on")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--part", choices=("dev", "test"), default="dev")
    parser.add_argument(
        "--open-test", action="store_true", help="needed for --part test"
    )
    parser.add_argument(
        "--memory", type=float, default=0.6, help="share of the graphics memory"
    )
    args = parser.parse_args()
    if (args.part == "test") != args.open_test:
        parser.error("The test questions need --part test and --open-test")
    prepare(args.out, args.part)
    out, card = ("--out", args.out), ("--memory", args.memory)
    model = {m: ("--model", args.models / m) for m in (WRITER, SMALL, LARGE)}
    call("write_experiment.py", "write", *out, *model[WRITER], *card, "--batch", 1)
    made = json.loads((args.out / "made.json").read_text(encoding="utf-8"))
    made["sha256 of the texts"] = texts(args.out)
    call("embed_experiment.py", "run", *out, *model[SMALL], *card)
    processor = ("--cpu", "--bfloat16", "--batch", 1)
    call("embed_experiment.py", "queries", *out, *model[LARGE], *processor)
    least = {m: round(alike(args.out, args.data, m), 6) for m in STORED}
    made["lowest cosine to the stored vectors"] = least
    # Only now may final.ts read this folder.
    made["alike"] = min(least.values()) >= ALIKE
    (args.out / "made.json").write_text(json.dumps(made, indent=1), encoding="utf-8")
    print(json.dumps(made, indent=1))
    if not made["alike"]:
        sys.exit(f"Below {ALIKE}: these vectors may not be used")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("Stopped. What was finished is saved; the same command goes on")
