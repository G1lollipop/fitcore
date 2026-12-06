"""Rebalanced selector data (R4): selector-v1 relabelled into v2 and v3, nothing else changed.

    python -m data.rebalance_selector --version selector-v2   # fewer "pick 1" answers
    python -m data.rebalance_selector --version selector-v3   # v2 with strict, rarer "none" examples

Each writes data/build/<version>/{train,val}.jsonl + stats.json. Val is selector-v1's val unchanged
in every version, so val accuracy stays comparable across runs (eval/results/r4-selector-pilot.md).

selector-v2: the R4 pilot on v1 learned "pick candidate 1" (73% of v1's answers are rank 1). v2 keeps
every v1 training example whose answer is rank 2-8 or "none" and samples rank-1 examples down to
``rank1_share`` of the total.

selector-v3: the full run on v2 said "none" for 21 of 108 dev foods, most of them with a matching
candidate listed. v2's "none" examples (``data.make_selector.make_none``) only drop candidates whose
*naming segment* shares a word with the mention, so real matches stay in lists labelled "none"
("hot chocolate / cocoa" kept "Milk, chocolate beverage, hot cocoa"), and they were 16% of v2. v3
keeps v2's other examples and rebuilds "none" from them: every candidate sharing any content word
with the mention or its retriever alias (``pipeline.retrieve.expand``: "hot dog" -> frankfurter),
anywhere in its description, is dropped and refilled from deeper retriever ranks;
"none" is ``none_share`` of the total. No new mentions, so v1's leakage checks still hold.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import re
from collections import Counter

from data.foods import BUILD_DIR

VERSIONS = {
    "selector-v2": {"source": "selector-v1", "seed": 20261205, "rank1_share": 0.35},
    "selector-v3": {"source": "selector-v2", "seed": 20261206, "none_share": 0.065, "backfill_depth": 300},
}


def rebalance(rows: list[dict], rank1_share: float, rng: random.Random) -> list[dict]:
    rank1 = [r for r in rows if r.get("gold_rank") == 1]
    rest = [r for r in rows if r.get("gold_rank") != 1]  # rank 2-8 and "none" (no gold_rank)
    n1 = min(len(rank1), round(len(rest) * rank1_share / (1 - rank1_share)))
    out = rest + rng.sample(rank1, n1)
    rng.shuffle(out)
    return out


def related(said: set[str], text: str) -> bool:
    """Whether ``text`` has a word like one of ``said``: equal, one inside the other ("codfish" /
    "cod", "cornbread" / "bread"), or the same first five letters ("cookies" / "cookie")."""
    words = set(re.findall(r"[a-z]+", text.lower()))
    for m in said:
        for w in words:
            inside = min(len(m), len(w)) >= 3 and (m in w or w in m)
            if m == w or inside or (len(m) >= 5 and m[:5] == w[:5]):
                return True
    return False


def strict_none(ex: dict, retriever, depth: int, by_id: dict) -> dict | None:
    """``ex``'s question with every candidate that shares a word with the mention removed."""
    from data.make_selector import question
    from pipeline.preference import STOP
    from pipeline.prompts import MAX_CANDIDATES
    from pipeline.retrieve import expand

    # The mention's words and its alias's FDC words ("hot dog" -> frankfurter).
    said = {w for w in re.findall(r"[a-z]+", expand(ex["mention"]).lower()) if w not in STOP and len(w) > 2}
    deep = [h.entry for h in retriever.search(ex["mention"], depth)]
    cands = [e for e in deep if e.fdc_id != ex["gold_fdc_id"] and not related(said, e.description)][
        :MAX_CANDIDATES
    ]
    if len(cands) < MAX_CANDIDATES:
        return None
    return {
        **{k: ex[k] for k in ("spec_id", "mention", "qty", "unit")},
        "kind": "none",
        "candidates": [c.fdc_id for c in cands],
        "gold_fdc_id": None,
        "source_kind": ex["kind"],
        **question(ex["mention"], ex["qty"], ex["unit"], cands, {"pick": "none"}),
    }


def renone(rows: list[dict], cfg: dict, rng: random.Random, stats: Counter) -> list[dict]:
    from pipeline.catalog import load
    from pipeline.retrieve import Retriever

    keep = [r for r in rows if r["kind"] != "none"]
    stats["dropped_old_none"] = len(rows) - len(keep)
    want = round(len(keep) * cfg["none_share"] / (1 - cfg["none_share"]))
    retriever, by_id = Retriever(), {e.fdc_id: e for e in load()}
    nones = []
    for ex in rng.sample(keep, len(keep)):
        if len(nones) == want:
            break
        n = strict_none(ex, retriever, cfg["backfill_depth"], by_id)
        if n is None:
            stats["skip_none_too_few"] += 1
        else:
            nones.append(n)
    out = keep + nones
    rng.shuffle(out)
    return out


def summary(rows: list[dict]) -> dict:
    ranks = Counter("none" if r["kind"] == "none" else r["gold_rank"] for r in rows)
    return {
        "n": len(rows),
        "kinds": dict(Counter(r["kind"] for r in rows)),
        "gold_rank": {str(k): ranks[k] for k in sorted(ranks, key=str)},
        "rank1_share": round(ranks[1] / len(rows), 3),
        "none_share": round(ranks["none"] / len(rows), 3),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--version", required=True, choices=sorted(VERSIONS))
    version = ap.parse_args().version
    cfg = VERSIONS[version]
    src, out_dir = BUILD_DIR / cfg["source"], BUILD_DIR / version
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {"config": {"version": version, **cfg}}
    for split in ("train", "val"):
        rows = [json.loads(x) for x in (src / f"{split}.jsonl").read_text(encoding="utf-8").splitlines()]
        stats: Counter = Counter()
        if split == "train":
            rng = random.Random(cfg["seed"])
            if "rank1_share" in cfg:
                rows = rebalance(rows, cfg["rank1_share"], rng)
            if "none_share" in cfg:
                rows = renone(rows, cfg, rng, stats)
        path = out_dir / f"{split}.jsonl"
        with path.open("w", encoding="utf-8", newline="\n") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
        report[split] = {
            **summary(rows),
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "skips": dict(stats),
        }
        print(split, json.dumps(report[split]))
    (out_dir / "stats.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
