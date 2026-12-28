"""Cut one step of the collection as the live knowledge base is cut, and embed it with Gemini, a part each day.

    python scripts/embed_step.py cut   --out <folder> --texts <texts> [--step 1]
    python scripts/embed_step.py check --out <folder> --rows <rag_kb_chunks.jsonl> --env <env file>
    python scripts/embed_step.py embed --out <folder> --env <env file>
    python scripts/embed_step.py rows  --out <folder>

`cut` reads data/kb_expansion/to_ship.csv and leaves out what not_shipped.json names, and passages
that hold only the header of their file. The others keep the numbers they have in the whole work.

`check` embeds three passages of the live rows again and compares them with the stored vectors.

`embed` saves after each batch and goes on where it stopped, so the same command is for every day.
The key is the live site's, on the free plan, where Google counts each text of a batch. usage.json
in <folder> holds how many were sent on each day of the quota, which begins at midnight in
California. A batch is counted before it is sent, also when it fails. The run ends when all is
done, at DAILY texts, or at the first answer that names a daily quota.

`rows` writes the rows for `web/scripts/build-research-index.mjs --add`, once every passage has a vector.

The folder stays outside git. Nothing here reads or writes a database.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import socket
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

DATA = Path(__file__).resolve().parent.parent / "data" / "kb_expansion"
MODEL = "models/gemini-embedding-001"
URL = f"https://generativelanguage.googleapis.com/v1beta/{MODEL}:batchEmbedContents"
DIM = 768
DAILY = 700
BATCH = 10
SECONDS = 20  # Between two batches: 30 texts a minute. The live site needs some of the 100 itself.
HEADER = re.compile(r"Title: .*\s+Source URL: .*\s+License: .*(\s+Tags: .*)?\s*")


class DailyLimit(Exception):
    """No more texts today."""


def stored_name(work: str) -> str:
    return f"auto_epmc_{work}.txt" if work.startswith("PMC") else f"auto_{work}.txt"


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def split(text: str) -> list[str]:
    """As app/services/kb_service.py does it, with the settings of the live knowledge base."""
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    if len(text) <= 1000:
        return [text]
    separators = ["\n\n", "\n", ".", "!", "?", "。", "！", "？", " ", ""]
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=3500, chunk_overlap=100, separators=separators, length_function=len
    )
    return [part for part in splitter.split_text(text) if part.strip()]


def cut(works: list[str], texts: Path, left_out: dict) -> list[dict]:
    rows = []
    for work in works:
        if work in left_out["works"]:
            continue
        without = dict(left_out["passages"].get(work, {}))
        source = stored_name(work)
        kept = 0
        for at, text in enumerate(
            split((texts / f"{work}.txt").read_text(encoding="utf-8"))
        ):
            if (named := without.pop(str(at), None)) is not None:
                if named["sha256"] != digest(text):
                    raise ValueError(
                        f"{work} {at} has another text than the one that was read"
                    )
                continue
            if HEADER.fullmatch(text):
                continue
            kept += 1
            rows.append(
                {
                    "id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"{source}#{at}")),
                    "source": source,
                    "chunk_index": at,
                    "title": source,
                    "content": text,
                }
            )
        if without:
            raise ValueError(f"{work} has no passage {', '.join(without)}")
        if not kept:
            raise ValueError(f"{work} has no passage left")
    return rows


def read_lines(path: Path) -> list[dict]:
    if not path.exists():
        return []
    # Not splitlines(): a text can hold other signs that count as the end of a line there.
    return [
        json.loads(line)
        for line in path.read_text(encoding="utf-8").split("\n")
        if line
    ]


def drop_cut_line(path: Path) -> None:
    """A run that was killed while it saved can leave half a line at the end."""
    if path.exists() and not (data := path.read_bytes()).endswith(b"\n"):
        path.write_bytes(data[: data.rfind(b"\n") + 1])


def quota_day() -> str:
    return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()


class Usage:
    """How many texts were sent, on disk before they are sent."""

    def __init__(self, path: Path):
        self.path = path
        self.data = (
            json.loads(path.read_text()) if path.exists() else {"days": {}, "last": 0}
        )

    def left(self) -> int:
        return DAILY - self.data["days"].get(quota_day(), 0)

    def take(self, count: int) -> None:
        """Waits for its turn, and counts."""
        time.sleep(max(0.0, min(SECONDS, self.data["last"] + SECONDS - time.time())))
        if count > self.left():
            raise DailyLimit(f"{DAILY} texts were sent today")
        day = quota_day()
        self.data["days"][day] = self.data["days"].get(day, 0) + count
        self.data["last"] = time.time()
        new = self.path.with_suffix(".new")
        new.write_text(json.dumps(self.data, indent=1))
        os.replace(new, self.path)


def read_key(env: Path) -> str:
    """Only this one line is used, and it is never printed."""
    with env.open(encoding="utf-8") as lines:
        for line in lines:
            if line.startswith("GOOGLE_AI_STUDIO_API_KEY="):
                return line.split("=", 1)[1].strip().strip("\"'")
    raise SystemExit("No GOOGLE_AI_STUDIO_API_KEY in that file")


def names_daily_quota(body: str) -> bool:
    return re.search(r"per[ _-]?day|daily", body, re.IGNORECASE) is not None


def embed(
    texts: list[str], key: str, usage: Usage, post=requests.post, sleep=time.sleep
) -> list[list[float]]:
    """What GoogleGenerativeAIEmbeddings.embed_documents asks for, without its hidden retries."""
    request = {
        "requests": [
            {
                "model": MODEL,
                "content": {"parts": [{"text": text}]},
                "taskType": "RETRIEVAL_DOCUMENT",
                "outputDimensionality": DIM,
            }
            for text in texts
        ]
    }
    for attempt in range(3):
        usage.take(len(texts))
        try:
            answer = post(
                URL, json=request, headers={"x-goog-api-key": key}, timeout=60
            )
        except requests.RequestException as error:
            print(f"no answer ({type(error).__name__})", flush=True)
        else:
            if answer.status_code == 200:
                vectors = [e["values"] for e in answer.json()["embeddings"]]
                if len(vectors) != len(texts) or any(len(v) != DIM for v in vectors):
                    raise SystemExit("The answer does not fit the request")
                return vectors
            if names_daily_quota(answer.text):
                raise DailyLimit("Google names a daily quota")
            print(f"HTTP {answer.status_code}: {answer.text[:300]}", flush=True)
            if answer.status_code != 429 and answer.status_code < 500:
                break
        if attempt < 2:
            sleep(65)
    raise SystemExit("Stopped after an error. The passages so far are saved.")


def cosine(a: list[float], b: list[float]) -> float:
    def dot(x: list[float], y: list[float]) -> float:
        return math.fsum(i * j for i, j in zip(x, y))

    return dot(a, b) / math.sqrt(dot(a, a) * dot(b, b))


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("command", choices=["cut", "check", "embed", "rows"])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--texts", type=Path)
    parser.add_argument("--rows", type=Path)
    parser.add_argument("--env", type=Path)
    parser.add_argument("--step", default="1")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    passages_file, vectors_file = (
        args.out / "passages.jsonl",
        args.out / "vectors.jsonl",
    )

    if args.command == "cut":
        with (DATA / "to_ship.csv").open(encoding="utf-8", newline="") as file:
            works = [
                row["id"] for row in csv.DictReader(file) if row["step"] == args.step
            ]
        rows = cut(
            works,
            args.texts,
            json.loads((DATA / "not_shipped.json").read_text(encoding="utf-8")),
        )
        passages_file.write_text(
            "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows),
            "utf-8",
            newline="\n",
        )
        print(
            f"{len(rows)} passages of {len({r['source'] for r in rows})} works, of {len(works)} in the step"
        )
        return

    usage = Usage(args.out / "usage.json")
    if args.command == "check":
        live = read_lines(args.rows)
        some = [live[len(live) * n // 4] for n in (1, 2, 3)]
        for row, vector in zip(
            some, embed([r["content"] for r in some], read_key(args.env), usage)
        ):
            stored = json.loads(row["embedding"])
            most = max(abs(a - b) for a, b in zip(vector, stored))
            print(
                f"{row['source']} {row['chunk_index']}: cosine {cosine(vector, stored):.8f}, most apart {most:.1e}"
            )
        return

    drop_cut_line(vectors_file)
    passages = read_lines(passages_file)
    done = {v["sha256"]: v["embedding"] for v in read_lines(vectors_file)}
    left = list(
        dict.fromkeys(
            r["content"] for r in passages if digest(r["content"]) not in done
        )
    )

    if args.command == "rows":
        if left:
            raise SystemExit(f"{len(left)} passages have no vector yet")
        with (args.out / "rows.jsonl").open(
            "w", encoding="utf-8", newline="\n"
        ) as file:
            for row in passages:
                embedding = json.dumps(
                    done[digest(row["content"])], separators=(",", ":")
                )
                file.write(
                    json.dumps({**row, "embedding": embedding}, ensure_ascii=False)
                    + "\n"
                )
        print(f"{len(passages)} rows")
        return

    key = read_key(args.env)
    # One run at a time: a port is given back also when a run is killed.
    guard = socket.socket()
    try:
        guard.bind(("127.0.0.1", 47811))
    except OSError:
        raise SystemExit("Another run is going on") from None
    total = len(left)
    try:
        while left:
            batch = left[: min(BATCH, max(usage.left(), 0))]
            if not batch:
                raise DailyLimit(f"{DAILY} texts were sent today")
            vectors = embed(batch, key, usage)
            with vectors_file.open("a", encoding="utf-8", newline="\n") as file:
                file.write(
                    "".join(
                        json.dumps(
                            {"sha256": digest(t), "embedding": v}, separators=(",", ":")
                        )
                        + "\n"
                        for t, v in zip(batch, vectors)
                    )
                )
                file.flush()
                os.fsync(file.fileno())
            left = left[len(batch) :]
            print(f"{total - len(left)} done in this run, {len(left)} left", flush=True)
    except DailyLimit as reason:
        print(
            f"Enough for today: {reason}. {len(left)} left, sent so far: {usage.data['days']}"
        )


if __name__ == "__main__":
    main()
