"""Score the retriever on a retrieval set: how often an acceptable food is in the top k.

    python -m eval.retrieval --set dev                      # every mode, summary table
    python -m eval.retrieval --set dev --mode hybrid --misses

Plan gate (step R1): an acceptable food in the top 8 for at least 90% of dev mentions.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from pipeline.retrieve import Retriever

SETS = Path(__file__).resolve().parent / "sets"
KS = (1, 3, 8, 20)
GATE_K, GATE = 8, 0.90


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return 0.0, 0.0
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return c - h, c + h


def first_hit(retriever: Retriever, row: dict, query_field: str, k: int) -> int | None:
    """1-based rank of the first acceptable food in the top ``k``, or None."""
    ok = set(row["acceptable"])
    for rank, hit in enumerate(retriever.search(row[query_field], k), 1):
        if hit.entry.fdc_id in ok:
            return rank
    return None


def score(retriever: Retriever, rows: list[dict], query_field: str = "mention") -> dict:
    ranks = [first_hit(retriever, r, query_field, max(KS)) for r in rows]
    n = len(rows)
    out = {"n": n}
    for k in KS:
        out[f"top{k}"] = sum(1 for x in ranks if x is not None and x <= k)
    out["mrr"] = sum(1 / x for x in ranks if x is not None) / n if n else 0.0
    out["ranks"] = ranks
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--set", default="dev", choices=["dev", "test"])
    parser.add_argument("--mode", action="append", choices=["bm25", "embed", "hybrid"])
    parser.add_argument("--no-aliases", action="store_true", help="also score each mode without aliases")
    parser.add_argument("--query", default="mention", choices=["mention", "phrase"])
    parser.add_argument("--misses", action="store_true")
    args = parser.parse_args()
    rows = [json.loads(line) for line in (SETS / f"retrieval-{args.set}.jsonl").open(encoding="utf-8")]
    configs = [(m, True) for m in (args.mode or ["bm25", "embed", "hybrid"])]
    if args.no_aliases:
        configs += [(m, False) for m, _ in configs]
    print(f"retrieval-{args.set}: {len(rows)} mentions ({sum(r['scored'] for r in rows)} from scored rows)")
    print(f"query = {args.query}; gate: acceptable food in top {GATE_K} for >= {GATE:.0%}\n")
    print("| Retriever | Aliases | top 1 | top 3 | top 8 | top 20 | MRR |")
    print("| --- | --- | --- | --- | --- | --- | --- |")
    for mode, aliases in configs:
        r = Retriever(mode=mode, aliases=aliases)
        s = score(r, rows, args.query)
        n = s["n"]
        lo, hi = wilson(s[f"top{GATE_K}"], n)
        cells = [f"{s[f'top{k}']} ({s[f'top{k}'] / n:.1%})" for k in KS]
        cells[KS.index(GATE_K)] += f" [{lo:.1%}, {hi:.1%}]"
        print(f"| {mode} | {'yes' if aliases else 'no'} | " + " | ".join(cells) + f" | {s['mrr']:.3f} |")
        if args.misses:
            by_id = {e.fdc_id: e for e in r.entries}
            for row, rank in zip(rows, s["ranks"], strict=True):
                if rank is None or rank > GATE_K:
                    top = r.search(row[args.query], 3)
                    want = by_id.get(row["acceptable"][0]) if row["acceptable"] else None
                    print(f"    miss {row['id']}: '{row[args.query]}' (first acceptable at {rank})")
                    print(f"        want e.g. {want.description[:70] if want else '-'}")
                    for h in top:
                        print(f"        got  {h.entry.description[:70]}")


if __name__ == "__main__":
    main()
