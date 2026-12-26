"""Cut and embed the experiment collection with one open model on a graphics card.

The result is an index folder for web/lib/ai/eval/retrieval/run.ts. The vectors are not Gemini's:
they compare chunkings, sizes and rerankers under one model. See docs/rag-improvement.md.

    python scripts/embed_experiment.py cut     --out <folder> [--texts <texts> --manifest <manifest.csv>]
    python scripts/embed_experiment.py embed   --out <folder> --model <model folder> [--minutes 10]
    python scripts/embed_experiment.py queries --out <folder> --model <model folder>
    python scripts/embed_experiment.py join    --out <folder> [--dims 1024 512 256]
    python scripts/embed_experiment.py agree   --out <folder> [--dims 1024 512 256]

`cut` without texts takes today's works only. It needs the repository; `embed`, `queries` and `join`
need this file, the folder and the model, so they also run in Google Colab with the folder on Drive.

`embed` saves every 256 passages and goes on where it stopped: after Ctrl+C, after --minutes, or
after a lost connection. It takes at most --memory of the graphics memory and rests --pause seconds
after each part. --sample 200 embeds that many, drawn at random, and only reports speed and memory.

Each vector is made once, at full size. `join` cuts it to each of --dims and makes it one long again,
in a folder of its own (<folder>/dim-512).
No network, no key, no database. The folder stays outside git.
"""

from __future__ import annotations

import argparse
import base64
import csv
import gzip
import hashlib
import json
import os
import random
import shutil
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

# Only `cut` and `agree` read the repository. In Colab there is none.
WEB = Path(__file__).resolve().parent / "../../web"
SHIPPED = WEB / "research-index"
TEST = WEB / "lib/ai/eval/retrieval"
SEPARATORS = [
    "\n\n",
    "\n",
    ".",
    "!",
    "?",
    "。",
    "！",
    "？",
    " ",
    "",
]  # as in app/core/constants.py
PART = 256
TASK = "Given a question about training, nutrition or health, retrieve passages that answer it"
# From the model cards: what a query looks like, and the side of the padding. Passages are embedded
# as they are. Only a model trained for it can have its vectors cut.
MODELS: dict[str, dict[str, Any]] = {
    "Qwen3-Embedding-0.6B": {
        "query": f"Instruct: {TASK}\nQuery:{{}}",
        "side": "left",
        "cut": True,
    },
    "bge-m3": {"query": "{}", "side": "right", "cut": False},
}


def _key(text: str) -> str:
    """`textKey` in data.ts."""
    return hashlib.sha256(text.encode()).hexdigest()[:12]


def _write(path: Path, data: bytes) -> None:
    """Whole or not at all, so that stopping in the middle loses nothing."""
    part = path.with_name(path.name + ".part")
    part.write_bytes(data)
    part.replace(path)


def _whole(vectors: np.ndarray) -> np.ndarray:
    """Each vector as 16-bit integers that use the whole range, as in the shipped index."""
    vectors = vectors.astype(
        "f4"
    )  # the card gives 16-bit floats, which cannot hold the scale
    scale = 32767 / np.abs(vectors).max(axis=1, keepdims=True)
    if not np.isfinite(scale).all():
        sys.exit("A vector is empty or not a number: nothing of this part was saved")
    return np.round(vectors * scale).astype("<i2")


def _shipped() -> list[dict[str, str]]:
    with gzip.open(SHIPPED / "passages.json.gz", "rt", encoding="utf-8") as file:
        data = json.load(file)
    return [
        {"id": i, "source": data["sources"][s], "text": t}
        for i, s, _, t in data["passages"]
    ]


def _passages(out: Path) -> list[dict[str, str]]:
    with (out / "passages.jsonl").open(encoding="utf-8") as file:
        return [json.loads(line) for line in file]


def _questions(split: str) -> list[dict[str, Any]]:
    return json.loads((TEST / f"questions.{split}.json").read_text(encoding="utf-8"))[
        "questions"
    ]


def _asked() -> list[str]:
    """Every question and every search the planner wrote for it."""
    both = [*_questions("dev"), *_questions("test")]
    return sorted({t for q in both for t in [q["question"], *q.get("queries", [])]})


def cut(args: argparse.Namespace) -> None:
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=args.size, chunk_overlap=args.overlap, separators=SEPARATORS
    )
    # Today's passages stay word for word what they are, so that their judgements hold.
    passages = [] if args.fresh else _shipped()
    done = {p["source"] for p in passages}
    works: list[dict[str, str]] = []
    if args.manifest:
        with args.manifest.open(encoding="utf-8", newline="") as file:
            works = list(csv.DictReader(file))
    for work in works:
        source = f"{work['id']}.txt"
        if source in done:
            continue
        text = (args.texts / source).read_text(encoding="utf-8")
        for n, piece in enumerate(p for p in splitter.split_text(text) if p.strip()):
            passages.append(
                {"id": f"{work['id']}-{n}", "source": source, "text": piece}
            )
    args.out.mkdir(parents=True, exist_ok=True)
    lines = "".join(json.dumps(p, ensure_ascii=False) + "\n" for p in passages)
    _write(args.out / "passages.jsonl", lines.encode())
    _write(args.out / "asked.json", json.dumps(_asked(), ensure_ascii=False).encode())
    print(f"{len(passages)} passages of {len({p['source'] for p in passages})} works")


def _load(args: argparse.Namespace) -> Any:
    os.environ["HF_HUB_OFFLINE"] = "1"
    import torch
    from sentence_transformers import SentenceTransformer

    if not torch.cuda.is_available():
        sys.exit("No graphics card. In Colab: Runtime, Change runtime type, T4 GPU")
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 4))
    torch.cuda.set_per_process_memory_fraction(args.memory)
    model = SentenceTransformer(
        str(args.model),
        device="cuda",
        model_kwargs={"torch_dtype": torch.float16},
        tokenizer_kwargs={"padding_side": MODELS[args.model.name]["side"]},
    )
    model.max_seq_length = args.tokens
    return model


def _encode(model: Any, texts: list[str], batch: int) -> np.ndarray:
    """Sorts by length itself, so that little is computed for padding."""
    return model.encode(
        texts, batch_size=batch, normalize_embeddings=True, show_progress_bar=False
    )


def _searched(passage: dict[str, str]) -> str:
    return passage.get("search", passage["text"])


def embed(args: argparse.Namespace) -> None:
    passages = _passages(args.out)
    if args.sample:
        return _sample(args, random.Random(1).sample(passages, args.sample))
    parts = args.out / "parts"
    parts.mkdir(exist_ok=True)
    # A part is named after what it was made of: other passages or another model never mix with it.
    made_with = f"{args.model.name} {args.tokens}"
    wanted: list[tuple[Path, list[str]]] = []
    for at in range(0, len(passages), PART):
        texts = [_searched(p) for p in passages[at : at + PART]]
        name = _key("\n\0".join([made_with, *texts]))
        wanted.append((parts / f"{at:06d}-{name}.npy", texts))
    _write(args.out / "parts.json", json.dumps([p.name for p, _ in wanted]).encode())
    left = [(path, texts) for path, texts in wanted if not path.exists()]
    print(f"{len(wanted) - len(left)} of {len(wanted)} parts are there")
    if not left:
        return
    model = _load(args)
    started = time.monotonic()
    for n, (path, texts) in enumerate(left, 1):
        vectors = _whole(_encode(model, texts, args.batch))
        part = path.with_suffix(".part")
        with part.open("wb") as file:
            np.save(file, vectors)
        part.replace(path)
        spent = time.monotonic() - started
        print(
            f"{n} of {len(left)}, {spent / n * (len(left) - n) / 60:.0f} min left",
            flush=True,
        )
        if args.minutes and spent > args.minutes * 60:
            print("Stopped by --minutes; the same command goes on")
            return
        time.sleep(args.pause)


def _sample(args: argparse.Namespace, passages: list[dict[str, str]]) -> None:
    import torch

    model = _load(args)
    texts = [_searched(p) for p in passages]
    tokens = [len(t) for t in model.tokenizer(texts)["input_ids"]]
    _encode(model, texts[:8], args.batch)  # the first call also prepares the card
    torch.cuda.reset_peak_memory_stats()
    started = time.monotonic()
    vectors = _encode(model, texts, args.batch)
    spent = time.monotonic() - started
    print(
        json.dumps(
            {
                "passages": len(texts),
                "batch": args.batch,
                "seconds": round(spent, 1),
                "passages a second": round(len(texts) / spent, 1),
                "tokens a second": round(sum(tokens) / spent),
                "tokens (median, 95%, most)": [
                    int(np.percentile(tokens, q)) for q in (50, 95, 100)
                ],
                "longer than the window": sum(t > args.tokens for t in tokens),
                "memory of the vectors' model, MB": round(
                    torch.cuda.max_memory_allocated() / 2**20
                ),
                "memory reserved, MB": round(torch.cuda.max_memory_reserved() / 2**20),
                "all finite": bool(np.isfinite(vectors).all()),
                "dim": int(vectors.shape[1]),
            },
            indent=1,
        )
    )


def queries(args: argparse.Namespace) -> None:
    texts = json.loads((args.out / "asked.json").read_text(encoding="utf-8"))
    wording = MODELS[args.model.name]["query"]
    vectors = _whole(
        _encode(_load(args), [wording.format(t) for t in texts], args.batch)
    )
    _write_queries(args.out, args.model.name, [_key(t) for t in texts], vectors)
    print(f"{len(texts)} queries and questions")


def _write_queries(out: Path, model: str, keys: list[str], vectors: np.ndarray) -> None:
    stored = {
        k: base64.b64encode(v.tobytes()).decode()
        for k, v in zip(keys, vectors, strict=True)
    }
    file = {"model": model, "dim": vectors.shape[1], "vectors": stored}
    _write(out / "query-vectors.json", json.dumps(file).encode())


def _read_queries(
    file: Path, keys: list[str] | None = None
) -> tuple[list[str], np.ndarray]:
    stored = json.loads(file.read_text(encoding="utf-8"))["vectors"]
    keys = keys or list(stored)
    return keys, np.stack(
        [np.frombuffer(base64.b64decode(stored[k]), dtype="<i2") for k in keys]
    )


def join(args: argparse.Namespace) -> None:
    names = json.loads((args.out / "parts.json").read_text())
    missing = [n for n in names if not (args.out / "parts" / n).exists()]
    if missing:
        sys.exit(f"{len(missing)} of {len(names)} parts are missing: run embed again")
    vectors = np.concatenate([np.load(args.out / "parts" / n) for n in names])
    if len(vectors) != len(_passages(args.out)):
        sys.exit("The passages were cut again since: run embed again")
    model = json.loads((args.out / "query-vectors.json").read_text())["model"]
    keys, asked = _read_queries(args.out / "query-vectors.json")
    full = vectors.shape[1]
    for dim in args.dims or [full]:
        if dim > full or (dim < full and not MODELS[model]["cut"]):
            sys.exit(f"{model} has {full} dimensions and cannot give {dim}")
        to = args.out / f"dim-{dim}"
        to.mkdir(exist_ok=True)
        shutil.copyfile(args.out / "passages.jsonl", to / "passages.jsonl")
        # The runner divides by the length, so scaling anew is all that a cut vector needs.
        _write(to / "vectors.bin", _whole(vectors[:, :dim]).tobytes())
        _write_queries(to, model, keys, _whole(asked[:, :dim]))
        _write(to / "index.json", json.dumps({"model": model, "dim": dim}).encode())
        print(f"{to}: {len(vectors)} vectors of {dim}")


def agree(args: argparse.Namespace) -> None:
    """How alike this model and Gemini rank today's passages, for the stored queries of both."""
    shipped = [p["text"] for p in _shipped()]
    rows = {p["text"]: i for i, p in enumerate(_passages(args.out))}
    gemini = np.fromfile(SHIPPED / "vectors.bin", dtype="<i2").reshape(len(shipped), -1)
    folders = (
        [args.out / f"dim-{d}" for d in args.dims]
        if args.dims
        else sorted(args.out.glob("dim-*"))
    )
    known = [set(_read_queries(f / "query-vectors.json")[0]) for f in [TEST, *folders]]
    # The searches of the development part only: the test part stays closed.
    searched = {
        _key(t) for q in _questions("dev") if q["inScope"] for t in q.get("queries", [])
    }
    keys = sorted(searched.intersection(*known))
    first = _ranks(_read_queries(TEST / "query-vectors.json", keys)[1], gemini)
    print(f"{len(keys)} searches of the development part, {len(shipped)} passages")
    for folder in folders:
        dim = json.loads((folder / "index.json").read_text())["dim"]
        here = np.fromfile(folder / "vectors.bin", dtype="<i2").reshape(-1, dim)
        ours = here[[rows[t] for t in shipped]]
        second = _ranks(_read_queries(folder / "query-vectors.json", keys)[1], ours)
        same = [
            np.mean(
                [
                    len(set(a[:k]) & set(b[:k])) / k
                    for a, b in zip(first, second, strict=True)
                ]
            )
            for k in (1, 5, 10, 20)
        ]
        inside = np.mean([a[0] in b[:10] for a, b in zip(first, second, strict=True)])
        shares = ", ".join(f"{x:.3f}" for x in same)
        print(f"{folder.name}: the same among the first 1, 5, 10, 20: {shares}")
        print(f"{folder.name}: Gemini's first is among the first 10: {inside:.3f}")


def _ranks(asked: np.ndarray, vectors: np.ndarray) -> np.ndarray:
    a, b = asked.astype("f4"), vectors.astype("f4")
    a /= np.linalg.norm(a, axis=1, keepdims=True)
    b /= np.linalg.norm(b, axis=1, keepdims=True)
    return np.argsort(-(a @ b.T), axis=1)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    tasks = {
        "cut": cut,
        "embed": embed,
        "queries": queries,
        "join": join,
        "agree": agree,
    }
    parser.add_argument("task", choices=tasks)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--texts", type=Path)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--size", type=int, default=3500, help="characters")
    parser.add_argument("--overlap", type=int, default=100)
    parser.add_argument(
        "--fresh", action="store_true", help="cut today's works again too"
    )
    parser.add_argument("--model", type=Path)
    parser.add_argument(
        "--tokens", type=int, default=4096, help="window; a longer text is cut"
    )
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument(
        "--memory", type=float, default=0.5, help="share of the graphics memory"
    )
    parser.add_argument("--minutes", type=float, default=0, help="stop after this long")
    parser.add_argument(
        "--pause", type=float, default=0, help="seconds of rest after each part"
    )
    parser.add_argument("--sample", type=int, default=0)
    parser.add_argument(
        "--dims", type=int, nargs="+", help="sizes to cut to; full size without it"
    )
    args = parser.parse_args()
    if args.task in ("embed", "queries") and (
        not args.model or args.model.name not in MODELS
    ):
        parser.error(f"--model has to be a folder named {' or '.join(MODELS)}")
    if bool(args.texts) != bool(args.manifest):
        parser.error("--texts and --manifest belong together")
    tasks[args.task](args)


if __name__ == "__main__":
    main()
