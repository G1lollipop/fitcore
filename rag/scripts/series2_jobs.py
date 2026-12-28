"""Every job for a graphics card of docs/rag-experiments-2.md, on Kaggle, Colab or at home.

    python scripts/series2_jobs.py --data <folder of cut_experiment> --models <folder> --cards 2
    python scripts/series2_jobs.py --data ... --models ... --jobs write small --minutes 30 --memory 0.6

  write   contexts, wordings and made-up answers by Qwen3-1.7B
  small   vectors of all cuts by Qwen3-Embedding-0.6B
  large   the base cut by Qwen3-Embedding-4B, which needs more than 8 GB

Each job saves every few seconds to minutes. Stop it at any moment (Ctrl+C, --minutes, a lost connection):
the same command goes on. --check tries everything on a few pieces in a folder beside the data. A model
that is not in --models is downloaded in the version named here.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

MODELS = {
    "write": ("Qwen3-1.7B", "70d244cc86ccca08cf5af4e1e306ecf908b1ad5e"),
    "small": ("Qwen3-Embedding-0.6B", "97b0c614be4d77ee51c0cef4e5f07c00f9eb65b3"),
    "large": ("Qwen3-Embedding-4B", "5cf2132abc99cad020ac570b19d031efec650f2b"),
}
CUTS = ["headings", "paragraphs", "semantic", "overlap-0", "overlap-360"]
# These need what the small model writes.
WRITTEN = ["context", "chroma/context", "queries"]
HERE = Path(__file__).parent


def orders(jobs: list[str], cards: int) -> list[list[list[tuple[str, list[str]]]]]:
    """Rounds of work; in each round a list of commands for every card."""
    small = ["base", *CUTS]
    other = ["title", *(f"chroma/{c}" for c in ["base", *CUTS, "title"]), *WRITTEN]
    rounds: list[list[list[tuple[str, list[str]]]]] = []
    if "write" in jobs:
        rounds.append(
            [[("write", ["--part", f"{n + 1}/{cards}"])] for n in range(cards)]
        )
    vectors: list[list[tuple[str, list[str]]]] = [[] for _ in range(cards)]
    if "large" in jobs:
        vectors[-1].append(("large", ["base"]))
    if "small" in jobs:
        vectors[0].append(("small", small))
        vectors[-1].append(("small", other))
    return [*rounds, vectors] if any(vectors) else rounds


def sample(data: Path) -> Path:
    """A few pieces of everything, to see that it all runs."""
    to = data.with_name(data.name + "-check")
    for file in data.rglob("passages.jsonl"):
        if file.parent.name.startswith("dim-"):
            continue
        folder = to / file.parent.relative_to(data)
        folder.mkdir(parents=True, exist_ok=True)
        with file.open(encoding="utf-8") as rows:
            head = "".join(row for row, _ in zip(rows, range(4), strict=False))
        (folder / "passages.jsonl").write_text(head, encoding="utf-8", newline="\n")
        asked = json.loads((file.parent / "asked.json").read_text(encoding="utf-8"))
        (folder / "asked.json").write_text(json.dumps(asked[:8]), encoding="utf-8")
    with (data / "prompts.jsonl").open(encoding="utf-8") as rows:
        all_ = list(rows)
    own = [r for r in all_ if r.startswith('{"id": "context/./')][:4]
    chroma = [r for r in all_ if r.startswith('{"id": "context/chroma/')][:4]
    text = "".join([*own, *chroma, *all_[-4:]])
    (to / "prompts.jsonl").write_text(text, encoding="utf-8", newline="\n")
    return to


class Jobs:
    def __init__(self, args: argparse.Namespace, data: Path) -> None:
        self.args, self.data = args, data
        self.started = time.monotonic()
        self.stopped = threading.Event()

    def say(self, *what: object) -> None:
        print(f"[{(time.monotonic() - self.started) / 60:5.1f}]", *what, flush=True)

    def left(self) -> float:
        """Minutes; 0 means no limit, as in the scripts."""
        spent = (time.monotonic() - self.started) / 60
        return max(0.1, self.args.minutes - spent) if self.args.minutes else 0

    def call(self, script: str, options: list[str], card: int, log: str) -> bool:
        if self.stopped.is_set():
            return False
        began = time.monotonic()
        file = self.data / f"{log}.log"
        with file.open("a", encoding="utf-8") as out:
            code = subprocess.run(
                [sys.executable, "-u", str(HERE / script), *options],
                stdout=out,
                stderr=subprocess.STDOUT,
                env={**os.environ, "CUDA_VISIBLE_DEVICES": str(card)},
            ).returncode
        last = file.read_text(encoding="utf-8", errors="replace").strip().splitlines()
        self.say(log, f"ended with {code}, {(time.monotonic() - began) / 60:.1f} min:")
        for line in last[-(2 if code == 0 else 20) :]:
            self.say("  ", line)
        return code == 0

    def card(self, card: int, orders: list[tuple[str, list[str]]]) -> None:
        roomy = self.args.memory > 0.8  # a card of its own with 16 GB
        for job, what in orders:
            common = ["--model", str(self.args.models / MODELS[job][0])]
            common += ["--memory", str(self.args.memory), "--minutes", str(self.left())]
            common += ["--cpu"] if self.args.cpu else []
            if job == "write":
                batch = ["--batch", "16" if roomy else "8"]
                options = ["write", "--out", str(self.data), *what, *batch, *common]
                self.call("write_experiment.py", options, card, f"write-{card}")
                continue
            folders = [self.data / w for w in what]
            ready = [str(f) for f in folders if (f / "passages.jsonl").exists()]
            if len(ready) < len(folders):
                self.say(f"{len(folders) - len(ready)} folders wait for the writer")
            batch = ["--batch", "32" if roomy and job == "small" else "8"]
            options = ["run", "--out", *ready, *batch, *common]
            self.call("embed_experiment.py", options, card, f"{job}-{card}")

    def run(self) -> None:
        rounds = orders(self.args.jobs, self.args.cards)
        for work in rounds:
            threads = [
                threading.Thread(target=self.card, args=(n, own))
                for n, own in enumerate(work)
                if own
            ]
            for t in threads:
                t.start()
            try:
                while any(t.is_alive() for t in threads):
                    for t in threads:
                        t.join(0.5)
            except KeyboardInterrupt:
                # The scripts got the same signal and save what they have.
                self.stopped.set()
                for t in threads:
                    t.join()
                sys.exit("Stopped. The same command goes on")
            if work[0] and work[0][0][0] == "write":
                self.call(
                    "write_experiment.py",
                    ["apply", "--out", str(self.data)],
                    0,
                    "apply",
                )
        self.say("End")


def fetch(models: Path, job: str) -> None:
    name, version = MODELS[job]
    if (models / name / "config.json").exists():
        return
    from huggingface_hub import snapshot_download

    # The settings come last, so a download that was cut off is not taken for whole.
    for some in ({"ignore_patterns": ["onnx/*", "config.json"]}, {}):
        snapshot_download(
            f"Qwen/{name}", revision=version, local_dir=models / name, **some
        )


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--jobs", nargs="+", choices=MODELS, default=list(MODELS))
    parser.add_argument("--cards", type=int, default=1)
    parser.add_argument("--memory", type=float, default=0.95)
    parser.add_argument("--minutes", type=float, default=0, help="stop after this long")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--cpu", action="store_true", help="only with --check")
    args = parser.parse_args()
    if args.cpu and not args.check:
        parser.error("--cpu is only for --check")
    if shutil.disk_usage(args.data).free < 20 * 2**30:
        print("Less than 20 GB are free")
    for job in args.jobs:
        fetch(args.models, job)
    data = args.data.resolve()
    Jobs(args, sample(data) if args.check else data).run()


if __name__ == "__main__":
    main()
