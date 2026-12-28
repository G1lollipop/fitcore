"""Score candidates of the retrieval test with an open reranker, on a graphics card or on the CPU.

    python scripts/rerank_experiment.py score --pairs <pairs.json> --passages <passages.jsonl> \\
        --model <model folder> --out <folder>
    python scripts/rerank_experiment.py time  --pairs ... --passages ... --model ... --threads 1

The pairs are {"text of a query": ["passage id", ...]}. `score` writes <out>/<model>.jsonl, a line for
each query, and goes on where it stopped. A model that reads less than a passage gets it in windows that
overlap by a quarter, and the best window counts; what the first one alone gives is kept as `first`.
--onnx <file> runs that file on the CPU, as a function without a card would (needs onnxruntime, which
is not in requirements.txt; `time` needs psutil too). Without it a graphics card is used when there is
one; CUDA_VISIBLE_DEVICES=-1 keeps the model off it. No network, no key. See docs/rag-improvement.md.
"""

from __future__ import annotations

import argparse
import json
import os
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

TASK = "Given a question about training, nutrition or health, retrieve passages that answer it"
# As the card of Qwen3-Reranker writes a pair; the score is how likely "yes" is against "no".
QWEN_HEAD = (
    "<|im_start|>system\nJudge whether the Document meets the requirements based on the Query and the "
    'Instruct provided. Note that the answer can only be "yes" or "no".<|im_end|>\n<|im_start|>user\n'
)
QWEN_TAIL = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"
WINDOWS = {
    "ms-marco-MiniLM-L6-v2": 512,
    "gte-reranker-modernbert-base": 8192,
    "Qwen3-Reranker-0.6B": 8192,
}

# The score of each passage, and that of its first window.
Scorer = Callable[[str, list[str]], tuple[np.ndarray, np.ndarray]]


def _windows(tokens: list[int], room: int) -> list[list[int]]:
    """The whole passage, or parts of `room` tokens that overlap by a quarter."""
    if len(tokens) <= room:
        return [tokens]
    step = room - room // 4
    starts = range(0, len(tokens) - room // 4, step)
    return [tokens[max(0, min(s, len(tokens) - room)) :][:room] for s in starts]


def _best(scores: np.ndarray, owner: list[int], count: int) -> np.ndarray:
    best = np.full(count, -np.inf)
    np.maximum.at(best, owner, scores)
    return best


def _pairs_of(
    tokenizer: Any, window: int, query: str, texts: list[str]
) -> tuple[list[list[int]], list[list[int]], list[int]]:
    ids = tokenizer(query, add_special_tokens=False)["input_ids"]
    start, end = tokenizer.cls_token_id, tokenizer.sep_token_id
    # Three marks, and one place to spare.
    room = window - len(ids) - 4
    rows, types, owner = [], [], []
    for i, tokens in enumerate(tokenizer(texts, add_special_tokens=False)["input_ids"]):
        for part in _windows(tokens, room):
            # By hand: `build_inputs_with_special_tokens` adds no marks for ModernBERT.
            row = [start, *ids, end, *part, end]
            rows.append(row)
            types.append([0] * (len(row) - len(part) - 1) + [1] * (len(part) + 1))
            owner.append(i)
    return rows, types, owner


def _cross_encoder(args: argparse.Namespace) -> Scorer:
    """MiniLM and gte: a query and a passage in, one number out."""
    from transformers import AutoTokenizer

    window = WINDOWS[args.model.name]
    tokenizer = AutoTokenizer.from_pretrained(args.model)
    pad = tokenizer.pad_token_id
    # A pair without its marks still gets a number, but a wrong one.
    rows, types, _ = _pairs_of(tokenizer, window, "a b", ["c d"])
    own = tokenizer("a b", "c d")
    if rows != [own["input_ids"]] or types != [own.get("token_type_ids", types[0])]:
        raise SystemExit("The pairs are not written as the model's own tokenizer does")
    if args.onnx:
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = args.threads
        options.inter_op_num_threads = 1
        session = ort.InferenceSession(
            str(args.onnx), options, providers=["CPUExecutionProvider"]
        )
        names = {i.name for i in session.get_inputs()}

        def forward(ids: np.ndarray, mask: np.ndarray, kinds: np.ndarray) -> np.ndarray:
            fed = {"input_ids": ids, "attention_mask": mask, "token_type_ids": kinds}
            out = session.run(None, {k: v for k, v in fed.items() if k in names})[0]
            return np.asarray(out)[:, 0]

    else:
        import torch
        from transformers import AutoModelForSequenceClassification

        device = "cuda" if torch.cuda.is_available() else "cpu"
        kind = torch.float16 if device == "cuda" else torch.float32
        model = AutoModelForSequenceClassification.from_pretrained(
            args.model, dtype=kind
        ).to(device)
        model.eval()
        typed = "MiniLM" in args.model.name

        def forward(ids: np.ndarray, mask: np.ndarray, kinds: np.ndarray) -> np.ndarray:
            fed = {"input_ids": ids, "attention_mask": mask}
            if typed:
                fed["token_type_ids"] = kinds
            with torch.inference_mode():
                out = model(
                    **{k: torch.from_numpy(v).to(device) for k, v in fed.items()}
                )
            return out.logits[:, 0].float().cpu().numpy()

    def score(query: str, texts: list[str]) -> tuple[np.ndarray, np.ndarray]:
        rows, types, owner = _pairs_of(tokenizer, window, query, texts)
        order = sorted(range(len(rows)), key=lambda i: -len(rows[i]))
        scores = np.zeros(len(rows))
        for at in range(0, len(order), args.batch):
            some = order[at : at + args.batch]
            width = len(rows[some[0]])
            ids = np.full((len(some), width), pad, dtype="i8")
            mask, kinds = np.zeros_like(ids), np.zeros_like(ids)
            for r, i in enumerate(some):
                n = len(rows[i])
                ids[r, :n], mask[r, :n], kinds[r, :n] = rows[i], 1, types[i]
            scores[some] = forward(ids, mask, kinds)
        first = [owner.index(i) for i in range(len(texts))]
        return _best(scores, owner, len(texts)), scores[first]

    return score


def _qwen(args: argparse.Namespace) -> Scorer:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    device = "cuda" if torch.cuda.is_available() else "cpu"
    tokenizer = AutoTokenizer.from_pretrained(args.model, padding_side="left")
    model = AutoModelForCausalLM.from_pretrained(
        args.model, dtype=torch.float16 if device == "cuda" else torch.float32
    ).to(device)
    model.eval()
    yes, no = (tokenizer.convert_tokens_to_ids(w) for w in ("yes", "no"))

    def score(query: str, texts: list[str]) -> tuple[np.ndarray, np.ndarray]:
        rows = [
            f"{QWEN_HEAD}<Instruct>: {TASK}\n<Query>: {query}\n<Document>: {t}{QWEN_TAIL}"
            for t in texts
        ]
        order = sorted(range(len(rows)), key=lambda i: -len(rows[i]))
        scores = np.zeros(len(rows))
        for at in range(0, len(order), args.batch):
            some = order[at : at + args.batch]
            fed = tokenizer(
                [rows[i] for i in some],
                padding=True,
                return_tensors="pt",
                add_special_tokens=False,
            ).to(device)
            # Cut off, a pair would lose the end of the prompt, where the answer is read.
            if fed["input_ids"].shape[1] > WINDOWS[args.model.name]:
                raise SystemExit(f"A pair is too long: {query!r}")
            with torch.inference_mode():
                last = model(**fed, logits_to_keep=1).logits[:, -1].float()
            scores[some] = (last[:, yes] - last[:, no]).cpu().numpy()
        return scores, scores

    return score


def _load(args: argparse.Namespace) -> tuple[dict[str, list[str]], dict[str, str]]:
    with args.passages.open(encoding="utf-8") as file:
        texts = {p["id"]: p["text"] for p in map(json.loads, file)}
    return json.loads(args.pairs.read_text(encoding="utf-8")), texts


def score(args: argparse.Namespace, scorer: Scorer) -> None:
    pairs, texts = _load(args)
    args.out.mkdir(parents=True, exist_ok=True)
    file = args.out / f"{args.model.name}.jsonl"
    done = set()
    if file.exists():
        whole = [
            x
            for x in file.read_text(encoding="utf-8").splitlines(True)
            if x[-1] == "\n" and x.strip()
        ]
        file.write_text("".join(whole), encoding="utf-8")
        done = {json.loads(x)["query"] for x in whole}
    left = [q for q in pairs if q not in done]
    print(f"{len(done)} of {len(pairs)} queries are there", flush=True)
    started = time.monotonic()
    with file.open("a", encoding="utf-8") as out:
        for n, query in enumerate(left, 1):
            both = scorer(query, [texts[i] for i in pairs[query]])
            if not np.isfinite(both).all():
                raise SystemExit(f"No number for {query!r}")
            row: dict[str, Any] = {"query": query}
            for name, scores in zip(("scores", "first"), both, strict=True):
                row[name] = {
                    i: round(float(s), 4)
                    for i, s in zip(pairs[query], scores, strict=True)
                }
            out.write(json.dumps(row, ensure_ascii=False) + "\n")
            out.flush()
            if n % 20 == 0 or n == len(left):
                spent = time.monotonic() - started
                print(
                    f"{n} of {len(left)}, {spent / n * (len(left) - n) / 60:.1f} min left",
                    flush=True,
                )


def measure(args: argparse.Namespace, scorer: Scorer) -> None:
    """Seconds and memory for one question at a time."""
    import psutil

    pairs, texts = _load(args)
    some = list(pairs)[:: max(1, len(pairs) // args.queries)][: args.queries]
    scorer(some[0], [texts[i] for i in pairs[some[0]]][:2])
    for count in args.counts:
        spent = []
        for query in some:
            passages = [texts[i] for i in pairs[query]][:count]
            started = time.perf_counter()
            scorer(query, passages)
            spent.append(time.perf_counter() - started)
        info = psutil.Process().memory_info()
        peak = getattr(info, "peak_wset", info.rss)
        print(
            f"{args.model.name}, {args.threads} threads, {count} passages: median "
            f"{np.median(spent):.2f} s, longest {max(spent):.2f} s; process {info.rss >> 20} MB, "
            f"most {peak >> 20} MB",
            flush=True,
        )


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("task", choices=("score", "time"))
    parser.add_argument("--pairs", type=Path, required=True)
    parser.add_argument("--passages", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--onnx", type=Path, help="this file on the CPU instead")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--threads", type=int, default=1)
    parser.add_argument("--queries", type=int, default=10)
    parser.add_argument("--counts", type=int, nargs="+", default=[20, 50])
    args = parser.parse_args()
    if args.model.name not in WINDOWS:
        parser.error(f"--model has to be a folder named {' or '.join(WINDOWS)}")
    if args.task == "score" and not args.out:
        parser.error("--out is needed")
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    scorer = _qwen(args) if "Qwen" in args.model.name else _cross_encoder(args)
    (score if args.task == "score" else measure)(args, scorer)


if __name__ == "__main__":
    main()
