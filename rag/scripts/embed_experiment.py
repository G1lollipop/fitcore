"""Cut and embed the experiment collection with one open model on a graphics card.

The result is an index folder for web/lib/ai/eval/retrieval/run.ts. The vectors are not Gemini's:
they compare chunkings, sizes and rerankers under one model. See docs/rag-improvement.md.

    python scripts/embed_experiment.py cut     --out <folder> [--texts <texts> --manifest <manifest.csv>]
    python scripts/embed_experiment.py embed   --out <folder> --model <model folder> [--minutes 10]
    python scripts/embed_experiment.py queries --out <folder> --model <model folder>
    python scripts/embed_experiment.py join    --out <folder> --model <name> [--dims 1024 512 256]
    python scripts/embed_experiment.py agree   --out <folder> --model <name>

    python scripts/embed_experiment.py run     --out <folder> <folder> --model <model folder> [--dims ...]

`run` does `queries`, `embed` and `join` for one folder after the other and loads the model once.
What is there already is not made again, so the same command goes on after any stop.

`cut` without texts takes today's works only. The passages are in <folder>, what a model made of them
in <folder>/<name of the model>.

`embed` saves every 256 passages and goes on where it stopped: after Ctrl+C, after --minutes, or
after a lost connection. It takes at most --memory of the graphics memory and rests --pause seconds
after each part. --sample 200 embeds that many, drawn at random, and only reports speed and memory.

`queries` embeds those that have no vector yet, as the model's card says, and times 50 of them one by
one (speed.json).

Each vector is made once, at full size. `join` cuts it to each of --dims and makes it one long again,
in a folder of its own (<folder>/<name>/dim-512).

For a model that is too large for this computer: `pack` makes one zip of the passages, the queries
and this file for notebooks/embed_4b.ipynb. The notebook gives one zip back, for `unpack --zip`.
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
import zipfile
from collections.abc import Iterator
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
# From the model cards: what a query looks like, the side of the padding and the window. Passages are
# embedded as they are. Only a model trained for it can have its vectors cut.
_QWEN = {
    "query": f"Instruct: {TASK}\nQuery:{{}}",
    "side": "left",
    "cut": True,
    "window": 32768,
}
_BGE = {
    "query": "Represent this sentence for searching relevant passages: {}",
    "side": "right",
    "cut": False,
    "window": 512,  # shorter than half of today's passages: only for smaller chunks
}
MODELS: dict[str, dict[str, Any]] = {
    "Qwen3-Embedding-0.6B": _QWEN,
    "Qwen3-Embedding-4B": _QWEN,
    "bge-m3": {"query": "{}", "side": "right", "cut": False, "window": 8192},
    "bge-small-en-v1.5": _BGE,
    "bge-base-en-v1.5": _BGE,
    "bge-large-en-v1.5": _BGE,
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
    # The card gives 16-bit floats, which cannot hold the scale.
    vectors = vectors.astype("f4")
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


def _asked(with_test: bool = False) -> list[str]:
    """Every question and every search the planner wrote for it. The test part only when it is asked for."""
    questions = [*_questions("dev"), *(_questions("test") if with_test else [])]
    return sorted(
        {t for q in questions for t in [q["question"], *q.get("queries", [])]}
    )


def _places(text: str, pieces: list[str], overlap: int) -> list[int]:
    """Where each piece of the splitter starts in the text it was cut from.

    The same words can stand in several places, so the first find is not enough. A piece starts in the
    last `overlap` characters of the one before it, or after it with only white space between, and
    ends after it.
    """
    places: list[int] = []
    before = 0
    for piece in pieces:
        at = text.find(piece, max(0, before - overlap))
        while 0 <= at <= before - len(piece):
            at = text.find(piece, at + 1)
        if at < 0 or text[before:at].strip():
            raise ValueError(f"No place in the text: {piece[:60]!r}")
        places.append(at)
        before = at + len(piece)
    if text[before:].strip():
        raise ValueError("The pieces do not reach the end of the text")
    return places


def _covered(
    texts: Path,
) -> Iterator[tuple[str, str, list[tuple[int, int, str]], list[list[int]]]]:
    """Each of today's works: its text, where each passage of today stands, and what they cover together.

    Today's passages leave out parts of some works. Another cut must not find more or less text, or it
    would win or lose by that.
    """
    works: dict[str, list[dict[str, str]]] = {}
    for passage in _shipped():
        works.setdefault(passage["source"], []).append(passage)
    for source, own in works.items():
        text = (texts / source).read_bytes().decode().replace("\r\n", "\n")
        spans: list[tuple[int, int, str]] = []
        for passage in own:
            wanted = passage["text"].replace("\r\n", "\n")
            start = text.find(wanted)
            if start < 0:
                sys.exit(f"{source}: passage {passage['id']} is not in the text")
            spans.append((start, start + len(wanted), passage["id"]))
        spans.sort()
        runs: list[list[int]] = []
        for start, end, _ in spans:
            if runs and not text[runs[-1][1] : start].strip():
                runs[-1][1] = max(runs[-1][1], end)
            else:
                runs.append([start, end])
        yield source, text, spans, runs


def _pieces(
    source: str,
    text: str,
    spans: list[tuple[int, int, str]],
    cut: list[tuple[int, int]],
) -> list[dict[str, Any]]:
    """`at` is the place in the work, `within` the passage of today that holds most of the piece."""
    return [
        {
            "id": f"{source[:-4]}-{found}",
            "source": source,
            "text": text[found:to],
            "at": [found, to],
            "within": max(spans, key=lambda s: min(s[1], to) - max(s[0], found))[2],
        }
        for found, to in cut
    ]


def _cut_again(args: argparse.Namespace, splitter: Any) -> list[dict[str, Any]]:
    """Exactly the text that today's passages cover, in another cut."""
    pieces: list[dict[str, Any]] = []
    for source, text, spans, runs in _covered(args.texts):
        if not args.size:
            pieces += [
                {"id": i, "source": source, "text": text[a:b], "at": [a, b]}
                for a, b, i in spans
            ]
            continue
        for start, end in runs:
            own = splitter.split_text(text[start:end])
            places = _places(text[start:end], own, args.overlap)
            cut = [
                (start + a, start + a + len(p))
                for a, p in zip(places, own, strict=True)
            ]
            pieces += _pieces(source, text, spans, cut)
    return pieces


def cut(args: argparse.Namespace) -> None:
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=args.size or 3500, chunk_overlap=args.overlap, separators=SEPARATORS
    )
    # Today's passages stay word for word what they are, so that their judgements hold.
    passages: list[dict[str, Any]] = [] if args.fresh else _shipped()
    if args.again:
        passages = _cut_again(args, splitter)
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
    _write(
        args.out / "asked.json",
        json.dumps(_asked(args.with_test), ensure_ascii=False).encode(),
    )
    print(f"{len(passages)} passages of {len({p['source'] for p in passages})} works")


def _made(args: argparse.Namespace) -> Path:
    """What this model made of the passages."""
    return args.out / args.model.name


_loaded: dict[Path, Any] = {}


def _load(args: argparse.Namespace) -> Any:
    if args.model in _loaded:
        return _loaded[args.model]
    os.environ["HF_HUB_OFFLINE"] = "1"
    # Without it a Fortran library ends the program at Ctrl+C before Python can.
    os.environ["FOR_DISABLE_CONSOLE_CTRL_HANDLER"] = "1"
    import torch
    from sentence_transformers import SentenceTransformer

    if not args.cpu and not torch.cuda.is_available():
        sys.exit("No graphics card. In Colab: Runtime, Change runtime type, T4 GPU")
    halves = args.cpu and args.bfloat16
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // (2 if halves else 4)))
    if not args.cpu:
        torch.cuda.set_per_process_memory_fraction(args.memory)
    device = "cpu" if args.cpu else "cuda"
    model = SentenceTransformer(
        str(args.model),
        device=device,
        # Straight to the card: Colab has little more main memory than the 4B needs.
        model_kwargs={
            "dtype": torch.bfloat16
            if halves
            else torch.float32
            if args.cpu
            else torch.float16,
            "device_map": device,
        },
        tokenizer_kwargs={"padding_side": MODELS[args.model.name]["side"]},
    )
    model.max_seq_length = args.tokens
    # Only for writing text, and it takes memory.
    model[0].auto_model.config.use_cache = False
    _loaded[args.model] = model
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
    parts = _made(args) / "parts"
    parts.mkdir(parents=True, exist_ok=True)
    # A part is named after what it was made of: other passages or another model never mix with it.
    made_with = f"{args.model.name} {args.tokens}"
    wanted: list[tuple[Path, list[str]]] = []
    for at in range(0, len(passages), PART):
        texts = [_searched(p) for p in passages[at : at + PART]]
        name = _key("\n\0".join([made_with, *texts]))
        wanted.append((parts / f"{at:06d}-{name}.npy", texts))
    _write(_made(args) / "parts.json", json.dumps([p.name for p, _ in wanted]).encode())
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
    import torch

    texts = json.loads((args.out / "asked.json").read_text(encoding="utf-8"))
    wording = MODELS[args.model.name]["query"]
    asked = [wording.format(t) for t in texts]
    made = _made(args)
    made.mkdir(exist_ok=True)
    file = made / "query-vectors.json"
    keys = [_key(t) for t in texts]
    # Those of another wording are made again.
    stored: dict[str, np.ndarray] = {}
    if (
        file.exists()
        and json.loads(file.read_text(encoding="utf-8")).get("wording") == wording
    ):
        stored = dict(zip(*_read_queries(file), strict=True))
    left = [i for i, k in enumerate(keys) if k not in stored]
    print(f"{len(keys) - len(left)} of {len(keys)} queries are there")
    if not left and (made / "speed.json").exists():
        return
    model = _load(args)
    if left:
        vectors = _whole(_encode(model, [asked[i] for i in left], args.batch))
        stored |= {keys[i]: v for i, v in zip(left, vectors, strict=True)}
    _write_queries(
        made, args.model.name, keys, np.stack([stored[k] for k in keys]), wording
    )
    spent = []
    for text in asked[:50]:
        started = time.monotonic()
        _encode(model, [text], 1)
        spent.append((time.monotonic() - started) * 1000)
    speed = {
        "card": "none" if args.cpu else torch.cuda.get_device_name(),
        "one query, ms (median, 95%)": [
            round(float(np.percentile(spent, q)), 1) for q in (50, 95)
        ],
        "memory of the model, MB": 0
        if args.cpu
        else round(torch.cuda.memory_allocated() / 2**20),
    }
    _write(made / "speed.json", json.dumps(speed).encode())
    print(json.dumps(speed))


def _write_queries(
    out: Path, model: str, keys: list[str], vectors: np.ndarray, wording: str
) -> None:
    stored = {
        k: base64.b64encode(v.tobytes()).decode()
        for k, v in zip(keys, vectors, strict=True)
    }
    file = {
        "model": model,
        "dim": vectors.shape[1],
        "wording": wording,
        "vectors": stored,
    }
    _write(out / "query-vectors.json", json.dumps(file).encode())


def _read_queries(
    file: Path, keys: list[str] | None = None
) -> tuple[list[str], np.ndarray]:
    stored = json.loads(file.read_text(encoding="utf-8"))["vectors"]
    keys = keys or list(stored)
    return keys, np.stack(
        [np.frombuffer(base64.b64decode(stored[k]), dtype="<i2") for k in keys]
    )


def _parts(args: argparse.Namespace) -> list[Path]:
    """The parts of the passages as they are now, or an end when one is missing."""
    made = _made(args)
    if not (made / "parts.json").exists():
        sys.exit("Nothing is embedded yet: run embed")
    names = json.loads((made / "parts.json").read_text(encoding="utf-8"))
    files = [made / "parts" / n for n in names]
    missing = sum(not f.exists() for f in files)
    if missing:
        sys.exit(f"{missing} of {len(files)} parts are missing: run embed again")
    if not (made / "query-vectors.json").exists():
        sys.exit("The queries are missing: run queries")
    return files


def join(args: argparse.Namespace) -> None:
    made, model = _made(args), args.model.name
    vectors = np.concatenate([np.load(f) for f in _parts(args)])
    if len(vectors) != len(_passages(args.out)):
        sys.exit("The passages were cut again since: run embed again")
    keys, asked = _read_queries(made / "query-vectors.json")
    full = vectors.shape[1]
    for dim in args.dims or [full]:
        if dim > full or (dim < full and not MODELS[model]["cut"]):
            sys.exit(f"{model} has {full} dimensions and cannot give {dim}")
        to = made / f"dim-{dim}"
        to.mkdir(exist_ok=True)
        shutil.copyfile(args.out / "passages.jsonl", to / "passages.jsonl")
        # The runner divides by the length, so scaling anew is all that a cut vector needs.
        _write(to / "vectors.bin", _whole(vectors[:, :dim]).tobytes())
        _write_queries(to, model, keys, _whole(asked[:, :dim]), MODELS[model]["query"])
        _write(to / "index.json", json.dumps({"model": model, "dim": dim}).encode())
        print(f"{to}: {len(vectors)} vectors of {dim}")


def run(args: argparse.Namespace) -> None:
    ends = time.monotonic() + args.minutes * 60
    for out in args.out:
        one = argparse.Namespace(**{**vars(args), "out": out})
        print(f"\n{out}", flush=True)
        queries(one)
        if args.minutes:
            one.minutes = max(0.01, (ends - time.monotonic()) / 60)
        embed(one)
        names = json.loads((_made(one) / "parts.json").read_text(encoding="utf-8"))
        if not all((_made(one) / "parts" / n).exists() for n in names):
            return
        join(one)
    print("\nAll done")


def pack(args: argparse.Namespace) -> None:
    """Without --model: what the notebook needs. With it: what the notebook gives back."""
    if args.model:
        made = _made(args)
        files = [
            *_parts(args),
            made / "parts.json",
            made / "query-vectors.json",
            made / "speed.json",
        ]
        names = [f.relative_to(args.out).as_posix() for f in files]
    else:
        files = [
            args.out / "passages.jsonl",
            args.out / "asked.json",
            Path(__file__).resolve(),
        ]
        names = [f.name for f in files]
    part = args.zip.with_name(args.zip.name + ".part")
    with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED) as file:
        for path, name in zip(files, names, strict=True):
            file.write(path, name)
    part.replace(args.zip)
    print(f"{args.zip}: {args.zip.stat().st_size / 2**20:.0f} MB")


def unpack(args: argparse.Namespace) -> None:
    with zipfile.ZipFile(args.zip) as file:
        file.extractall(args.out)  # leaves out ".." and drives by itself
    print(f"Unpacked to {args.out}")


def agree(args: argparse.Namespace) -> None:
    """How alike this model and Gemini rank today's passages, for the stored queries of both."""
    shipped = [p["text"] for p in _shipped()]
    rows = {p["text"]: i for i, p in enumerate(_passages(args.out))}
    gemini = np.fromfile(SHIPPED / "vectors.bin", dtype="<i2").reshape(len(shipped), -1)
    folders = (
        [_made(args) / f"dim-{d}" for d in args.dims]
        if args.dims
        else sorted(_made(args).glob("dim-*"))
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
        dim = json.loads((folder / "index.json").read_text(encoding="utf-8"))["dim"]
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
        f.__name__: f for f in (cut, run, embed, queries, join, agree, pack, unpack)
    }
    parser.add_argument("task", choices=tasks)
    parser.add_argument(
        "--out", type=Path, nargs="+", required=True, help="more than one: only for run"
    )
    parser.add_argument("--texts", type=Path)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--size", type=int, default=3500, help="characters")
    parser.add_argument("--overlap", type=int, default=100)
    parser.add_argument(
        "--fresh", action="store_true", help="cut today's works again too"
    )
    parser.add_argument(
        "--again",
        action="store_true",
        help="with --texts: only today's works, exactly the text of today's passages;\n"
        "--size 0 gives those passages themselves, with their places",
    )
    parser.add_argument(
        "--model", type=Path, help="its folder; for join, agree and pack its name"
    )
    parser.add_argument(
        "--with-test",
        action="store_true",
        help="for cut: the test questions too, which stay closed until the last step",
    )
    parser.add_argument("--zip", type=Path)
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
    parser.add_argument("--cpu", action="store_true", help="only to try a few passages")
    parser.add_argument(
        "--bfloat16",
        action="store_true",
        help="with --cpu: 16 bits, so that the 4B fits in 8 GB for a few queries",
    )
    parser.add_argument(
        "--dims", type=int, nargs="+", help="sizes to cut to; full size without it"
    )
    args = parser.parse_args()
    if args.task in ("run", "embed", "queries", "join", "agree") or args.model:
        if not args.model or args.model.name not in MODELS:
            parser.error(f"--model has to be a folder named {' or '.join(MODELS)}")
        args.tokens = min(args.tokens, MODELS[args.model.name]["window"])
    if args.task in ("pack", "unpack") and not args.zip:
        parser.error("--zip is needed")
    if args.again and not args.texts:
        parser.error("--again needs --texts")
    if not args.again and bool(args.texts) != bool(args.manifest):
        parser.error("--texts and --manifest belong together")
    if args.task != "run":
        if len(args.out) > 1:
            parser.error("Only run takes more than one --out")
        args.out = args.out[0]
    elif args.sample:
        parser.error("--sample belongs to embed")
    try:
        tasks[args.task](args)
    except KeyboardInterrupt:
        sys.exit("Stopped. What was finished is saved; the same command goes on")


if __name__ == "__main__":
    main()
