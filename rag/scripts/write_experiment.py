"""Short texts by a small open model for parts B and E of docs/rag-experiments-2.md: a context for each
piece, other wordings of a question, and a made-up passage that answers it (HyDE).

    cd rag
    python -m scripts.write_experiment prepare --out <folder of cut_experiment> --texts <texts>
        [--chroma <repo>] [--nfcorpus <folder>]
    python scripts/write_experiment.py write --out <folder> --model <model folder> [--minutes 10] [--part 1/2]
    python scripts/write_experiment.py apply --out <folder>

`prepare` needs the works and writes prompts.jsonl. `write` needs only that file and a graphics card. It
saves after every batch, so it can be stopped at any moment (Ctrl+C, --minutes, a lost connection) and
the same command goes on. `apply` makes what embed_experiment.py embeds. No key, no database.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

CONTEXT = """Here is the start of a research work, and one part of it.

Title: {title}
Start of the work: {start}

Section: {section}
Text just before the part: {before}

The part:
{text}

In one or two sentences, say what this part is about and where it stands in the work: the topic, who or what was studied, and what is compared. Use only what stands above. Give no numbers. Answer with these sentences only."""

WORDINGS = """{asked}

Write three other search queries for the same question, to find it in a library of research works:
1. in plain, everyday words
2. in the words a researcher would use
3. about the wider topic that would hold the answer
Each has 4 to 10 words. Answer with three lines, one query each, and nothing else."""

HYDE = """{asked}

Write a passage of about 100 words that answers this question, as it could stand in a review article on training, nutrition or health. Plain sentences, no title, no references. Answer with the passage only."""

# New tokens at most. A text that is cut there ends at its last whole sentence.
LIMITS = {"context": 90, "wordings": 80, "hyde": 200}
START, BEFORE = 1500, 600


def _key(text: str) -> str:
    """`textKey` in data.ts."""
    return hashlib.sha256(text.encode()).hexdigest()[:12]


def _rows(file: Path) -> list[dict[str, Any]]:
    """What was stopped in the middle of a line is made again."""
    if not file.exists():
        return []
    rows = []
    for line in file.read_text(encoding="utf-8").split("\n"):
        try:
            rows.append(json.loads(line))
        except ValueError:
            continue
    return rows


def _save(file: Path, rows: list[dict[str, Any]]) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    part = file.with_name(file.name + ".part")
    part.write_bytes(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows).encode()
    )
    part.replace(file)


# --- The prompts ------------------------------------------------------------


def context_prompt(piece: dict[str, Any], at: int, work: str, title: str) -> str:
    start = piece["at"][0] - at
    # After the lines that say where the work is from.
    body = re.sub(r"\A(?:(?:Title|Source URL|License|Tags): .*\n|\s)+", "", work)
    return CONTEXT.format(
        title=title or "not given",
        start=body[:START].strip(),
        section=piece.get("section") or "not given",
        before=work[max(0, start - BEFORE) : start].strip() or "nothing",
        text=piece["text"],
    )


def asked_as(question: str, query: str | None) -> str:
    """What the user typed, and what the planner made of it."""
    said = f'Someone asks: "{question}"'
    return f'{said}\nThe first search was: "{query}"' if query else said


def question_prompts(
    name: str, question: str, query: str | None
) -> list[dict[str, str]]:
    asked = asked_as(question, query)
    return [
        {"id": f"{kind}/{name}/{_key(question)}", "prompt": prompt.format(asked=asked)}
        for kind, prompt in (("wordings", WORDINGS), ("hyde", HYDE))
    ]


def prepare(args: argparse.Namespace) -> None:
    from scripts.cut_experiment import chroma_works, title_of
    from scripts.embed_experiment import _covered, _questions

    prompts: list[dict[str, str]] = []
    sets = [(args.out, {s: (0, t) for s, t, _, _ in _covered(args.texts)})]
    if args.chroma:
        sets.append((args.out / "chroma", chroma_works(args.chroma)[0]))
    for folder, works in sets:
        name = folder.relative_to(args.out).as_posix()
        for piece in _rows(folder / "title/passages.jsonl"):
            at, work = works[piece["source"]]
            prompts.append(
                {
                    "id": f"context/{name}/{piece['id']}",
                    "prompt": context_prompt(piece, at, work, title_of(work)),
                }
            )
    # The test questions stay closed.
    for q in _questions("dev"):
        if q["inScope"]:
            query = (q.get("queries") or [None])[0]
            prompts += question_prompts("own", q["question"], query)
    if args.nfcorpus:
        with (args.nfcorpus / "qrels/test.tsv").open(encoding="utf-8") as file:
            wanted = {r["query-id"] for r in csv.DictReader(file, delimiter="\t")}
        for q in _rows(args.nfcorpus / "queries.jsonl"):
            if q["_id"] in wanted:
                prompts += question_prompts("nfcorpus", q["text"], None)
    _save(args.out / "prompts.jsonl", prompts)
    kinds = [p["id"].split("/")[0] for p in prompts]
    print({k: kinds.count(k) for k in LIMITS}, "prompts")


# --- The answers ------------------------------------------------------------


def whole(text: str, finished: bool) -> str:
    """Without the end that the limit of tokens cut off."""
    text = text.strip()
    ends = [m.end() for m in re.finditer(r"[.!?][”\")]*(?=\s|$)", text)]
    return text if finished or not ends else text[: ends[-1]]


def queries_of(text: str) -> list[str]:
    """The three lines, without numbers, marks and quotes around them."""
    lines = [
        re.sub(r"^\s*(?:\d+[.)]|[-*•])\s*", "", line).strip(" \"'“”*")
        for line in text.splitlines()
    ]
    return list(dict.fromkeys(x for x in lines if x))[:3]


def _model(args: argparse.Namespace) -> tuple[Any, Any]:
    os.environ["HF_HUB_OFFLINE"] = "1"
    # Without it a Fortran library ends the program at Ctrl+C before Python can.
    os.environ["FOR_DISABLE_CONSOLE_CTRL_HANDLER"] = "1"
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    if not args.cpu and not torch.cuda.is_available():
        sys.exit("No graphics card")
    if not args.cpu:
        torch.cuda.set_per_process_memory_fraction(args.memory)
    device = "cpu" if args.cpu else "cuda"
    tokenizer = AutoTokenizer.from_pretrained(args.model, padding_side="left")
    model = AutoModelForCausalLM.from_pretrained(
        args.model,
        dtype=torch.float32 if args.cpu else torch.float16,
        device_map=device,
    )
    return tokenizer, model.eval()


def write(args: argparse.Namespace) -> None:
    this, of = map(int, args.part.split("/"))
    prompts = _rows(args.out / "prompts.jsonl")[this - 1 :: of]
    done = {r["id"]: r["of"] for f in args.out.glob("written*.jsonl") for r in _rows(f)}
    # A prompt that was changed since is answered again.
    left = [p for p in prompts if done.get(p["id"]) != _key(p["prompt"])]
    print(f"{len(prompts) - len(left)} of {len(prompts)} are written", flush=True)
    if not left:
        return
    import torch

    tokenizer, model = _model(args)
    # Alike lengths together, so that little is computed for padding.
    left.sort(key=lambda p: (p["id"].split("/")[0], len(p["prompt"])))
    file = args.out / f"written-{this}-of-{of}.jsonl"
    if file.exists() and not file.read_bytes().endswith(b"\n"):
        with file.open("ab") as out:
            out.write(b"\n")
    started, count, new = time.monotonic(), 0, 0
    while count < len(left):
        kind = left[count]["id"].split("/")[0]
        batch = [
            p for p in left[count : count + args.batch] if p["id"].startswith(kind)
        ]
        texts = [
            tokenizer.apply_chat_template(
                [{"role": "user", "content": p["prompt"]}],
                tokenize=False,
                add_generation_prompt=True,
                enable_thinking=False,
            )
            for p in batch
        ]
        inputs = tokenizer(texts, return_tensors="pt", padding=True).to(model.device)
        with torch.inference_mode():
            out_ids = model.generate(
                **inputs,
                max_new_tokens=LIMITS[kind],
                do_sample=False,
                temperature=None,
                top_p=None,
                top_k=None,
            )[:, inputs["input_ids"].shape[1] :]
        with file.open("a", encoding="utf-8", newline="\n") as out:
            for prompt, ids in zip(batch, out_ids.tolist(), strict=True):
                stop = next(
                    (i for i, t in enumerate(ids) if t == tokenizer.eos_token_id), None
                )
                said = tokenizer.decode(ids[:stop], skip_special_tokens=True)
                new += len(ids[:stop])
                row = {
                    "id": prompt["id"],
                    "of": _key(prompt["prompt"]),
                    "text": whole(said, stop is not None),
                }
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
        count += len(batch)
        spent = time.monotonic() - started
        print(
            f"{count} of {len(left)}, {new / spent:.0f} tokens a second, "
            f"{spent / count * (len(left) - count) / 60:.0f} min left",
            flush=True,
        )
        if args.minutes and spent > args.minutes * 60:
            print("Stopped by --minutes; the same command goes on")
            return


def apply(args: argparse.Namespace) -> None:
    prompts = _rows(args.out / "prompts.jsonl")
    keys = {p["id"]: _key(p["prompt"]) for p in prompts}
    # After a change of the prompt only the newer answer fits.
    said = {
        r["id"]: r["text"]
        for f in sorted(args.out.glob("written*.jsonl"))
        for r in _rows(f)
        if keys.get(r["id"]) == r["of"]
    }
    missing = len(keys) - len(said)
    if missing:
        sys.exit(f"{missing} of {len(keys)} are not written yet: run write again")
    for name in {i.split("/")[1] for i in keys if i.startswith("context/")}:
        folder = args.out / name
        pieces = _rows(folder / "base/passages.jsonl")
        for piece in pieces:
            context = said[f"context/{name}/{piece['id']}"]
            piece["search"] = f"{context}\n\n{piece['text']}"
        _save(folder / "context/passages.jsonl", pieces)
        asked = (folder / "base/asked.json").read_bytes()
        (folder / "context/asked.json").write_bytes(asked)

    # The wordings are embedded like queries, the made-up passages like passages.
    variants: dict[str, dict[str, Any]] = {}
    for i, text in said.items():
        kind, _, key = i.split("/", 2)
        if kind == "wordings":
            variants.setdefault(key, {})["wordings"] = queries_of(text)
        elif kind == "hyde":
            variants.setdefault(key, {})["hyde"] = text
    folder = args.out / "queries"
    hyde = [
        {"id": k, "source": "hyde", "text": v["hyde"]}
        for k, v in sorted(variants.items())
    ]
    _save(folder / "passages.jsonl", hyde)
    asked = sorted({q for v in variants.values() for q in v["wordings"]})
    (folder / "asked.json").write_text(
        json.dumps(asked, ensure_ascii=False), encoding="utf-8"
    )
    (folder / "variants.json").write_text(
        json.dumps(variants, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    fewer = sum(len(v["wordings"]) < 3 for v in variants.values())
    print(f"{len(said)} texts; {fewer} questions have fewer than three wordings")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    tasks = {f.__name__: f for f in (prepare, write, apply)}
    parser.add_argument("task", choices=tasks)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--texts", type=Path)
    parser.add_argument("--chroma", type=Path)
    parser.add_argument("--nfcorpus", type=Path)
    parser.add_argument("--model", type=Path)
    parser.add_argument("--part", default="1/1", help="1/2 and 2/2 on two cards")
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument(
        "--memory", type=float, default=0.6, help="share of the graphics memory"
    )
    parser.add_argument("--minutes", type=float, default=0, help="stop after this long")
    parser.add_argument("--cpu", action="store_true", help="only to try a few")
    args = parser.parse_args()
    if args.task == "prepare" and not args.texts:
        parser.error("prepare needs --texts")
    if args.task == "write" and not args.model:
        parser.error("write needs --model")
    try:
        tasks[args.task](args)
    except KeyboardInterrupt:
        sys.exit("Stopped. What was finished is saved; the same command goes on")


if __name__ == "__main__":
    main()
