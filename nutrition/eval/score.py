"""Deterministic scorer for nutrition predictions, with bootstrap CIs and paired tests.

Predictions are JSONL, one line per phrase id::

    {"id": "count_egg_2", "valid": true, "status": "ok", "kcal": 140, "protein": 12, "carbs": 1, "fat": 10}

``valid`` is false when the backend's reply didn't parse or match the schema; such a
reply counts as a miss everywhere. Usage::

    python -m eval.score --set dev --pred results/b0.jsonl [--pred results/b1.jsonl ...]

``--set dev|test`` reads the frozen set; ``--candidates dev|test`` reads the drafts
before freezing (for harness development only, never for reported numbers).
"""

from __future__ import annotations

import argparse
import json
import math
import random
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
SCORED_RULES = ("fdc20", "span10", "label10", "near_zero")
N_BOOT = 10_000
SEED = 20261203


# ---------------------------------------------------------------- per-item scoring
def score_item(item: dict, pred: dict | None) -> dict:
    """Score one prediction against one eval item. A missing prediction is an invalid one."""
    pred = pred or {"valid": False}
    valid = bool(pred.get("valid"))
    status = pred.get("status") if valid else None
    rule = item["rule"]
    out = {
        "id": item["id"],
        "category": item["category"],
        "rule": rule,
        "valid": valid,
        "expect_status": item["expect_status"],
        "status": status,
    }
    out["status_correct"] = valid and status == item["expect_status"]
    if rule in SCORED_RULES:
        kcal = pred.get("kcal") if valid and status == "ok" else None
        lo, hi = item["kcal_range"]
        out["in_range"] = kcal is not None and lo <= kcal <= hi
        if kcal is not None and item["kcal_ref"] is not None:
            out["abs_err"] = abs(kcal - item["kcal_ref"])
            if rule != "near_zero" and item["kcal_ref"] > 0:
                out["ape"] = out["abs_err"] / item["kcal_ref"]
    return out


# ---------------------------------------------------------------- statistics
def bootstrap_ci(
    values: Sequence[float],
    stat: Callable[[Sequence[float]], float] = None,
    n_boot: int = N_BOOT,
    seed: int = SEED,
    alpha: float = 0.05,
) -> tuple[float, float]:
    """Percentile bootstrap CI of ``stat`` (default: mean) over ``values``."""
    stat = stat or (lambda xs: sum(xs) / len(xs))
    if not values:
        return (math.nan, math.nan)
    rng = random.Random(seed)
    n = len(values)
    boots = sorted(stat([values[rng.randrange(n)] for _ in range(n)]) for _ in range(n_boot))
    return boots[int(alpha / 2 * n_boot)], boots[int((1 - alpha / 2) * n_boot) - 1]


def paired_bootstrap_diff(a: Sequence[float], b: Sequence[float], **kw) -> tuple[float, float, float]:
    """Mean of (b − a) over paired items, with its bootstrap CI."""
    if len(a) != len(b):
        raise ValueError("paired samples must have equal length")
    diffs = [y - x for x, y in zip(a, b, strict=True)]
    lo, hi = bootstrap_ci(diffs, **kw)
    return sum(diffs) / len(diffs), lo, hi


def mcnemar_exact(a: Sequence[bool], b: Sequence[bool]) -> dict:
    """Exact (binomial) McNemar test on paired successes. Returns discordant counts and two-sided p."""
    b_only = sum(1 for x, y in zip(a, b, strict=True) if y and not x)
    a_only = sum(1 for x, y in zip(a, b, strict=True) if x and not y)
    n = a_only + b_only
    if n == 0:
        return {"a_only": 0, "b_only": 0, "p": 1.0}
    k = min(a_only, b_only)
    tail = sum(math.comb(n, i) for i in range(k + 1)) / 2**n
    return {"a_only": a_only, "b_only": b_only, "p": min(1.0, 2 * tail)}


# ---------------------------------------------------------------- summaries
@dataclass
class Rate:
    k: int
    n: int
    lo: float
    hi: float

    @property
    def value(self) -> float:
        return self.k / self.n if self.n else math.nan

    def __str__(self) -> str:
        if not self.n:
            return "n/a"
        return f"{self.k}/{self.n} = {self.value:.1%} [{self.lo:.1%}, {self.hi:.1%}]"


def wilson_ci(k: int, n: int, z: float = 1.959964) -> tuple[float, float]:
    """Wilson score interval for k successes in n trials.

    Used for single rates instead of the percentile bootstrap, which collapses to [0, 0]
    or [1, 1] at 0/n and n/n and so overstates certainty on small per-category counts.
    """
    if n == 0:
        return (math.nan, math.nan)
    p = k / n
    denom = 1 + z**2 / n
    centre = (p + z**2 / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z**2 / (4 * n**2)) / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def _rate(flags: Sequence[bool]) -> Rate:
    k, n = sum(1 for f in flags if f), len(flags)
    return Rate(k, n, *wilson_ci(k, n))


def summarize(scored: list[dict]) -> dict:
    in_range = [s for s in scored if "in_range" in s]
    errs = [s["abs_err"] for s in in_range if "abs_err" in s]
    apes = [s["ape"] for s in in_range if "ape" in s]
    exp_unknown = [s for s in scored if s["expect_status"] == "unknown"]
    pred_unknown = [s for s in scored if s["valid"] and s["status"] == "unknown"]
    answerable = [s for s in scored if s["expect_status"] == "ok"]
    summary = {
        "n": len(scored),
        "valid": _rate([s["valid"] for s in scored]),
        "in_range": _rate([s["in_range"] for s in in_range]),
        "kcal_mae": (sum(errs) / len(errs), *bootstrap_ci(errs)) if errs else None,
        "kcal_mdape": _median(apes),
        "unknown_recall": _rate([s["status"] == "unknown" for s in exp_unknown]),
        "unknown_precision": _rate([s["expect_status"] == "unknown" for s in pred_unknown]),
        "false_unknown": _rate([s["status"] == "unknown" for s in answerable]),
        "by_category": {},
    }
    for cat in sorted({s["category"] for s in in_range}):
        summary["by_category"][cat] = _rate([s["in_range"] for s in in_range if s["category"] == cat])
    return summary


def _median(xs: Sequence[float]) -> float | None:
    if not xs:
        return None
    ys = sorted(xs)
    mid = len(ys) // 2
    return ys[mid] if len(ys) % 2 else (ys[mid - 1] + ys[mid]) / 2


def compare(items: list[dict], scored_a: list[dict], scored_b: list[dict]) -> dict:
    """Paired comparison of two backends on the scored items they share."""
    a_by = {s["id"]: s for s in scored_a if "in_range" in s}
    b_by = {s["id"]: s for s in scored_b if "in_range" in s}
    ids = [i["id"] for i in items if i["id"] in a_by and i["id"] in b_by]
    fa = [a_by[i]["in_range"] for i in ids]
    fb = [b_by[i]["in_range"] for i in ids]
    diff, lo, hi = paired_bootstrap_diff([float(x) for x in fa], [float(x) for x in fb])
    return {"n": len(ids), "diff": diff, "lo": lo, "hi": hi, "mcnemar": mcnemar_exact(fa, fb)}


# ---------------------------------------------------------------- IO / CLI
def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def load_items(split: str, candidates: bool) -> list[dict]:
    if candidates:
        rows = load_jsonl(EVAL_DIR / "drafts" / "phrases-candidates.jsonl")
        return [r for r in rows if r["split"] == split]
    if split == "v2-test":  # phrases-v2, the R6 test set (eval/specs/phrases_v2.py)
        return load_jsonl(EVAL_DIR / "sets" / "v2" / "phrases-test.jsonl")
    return load_jsonl(EVAL_DIR / "sets" / f"phrases-{split}.jsonl")


def score_file(items: list[dict], pred_path: Path) -> list[dict]:
    preds = {p["id"]: p for p in load_jsonl(pred_path)}
    return [score_item(i, preds.get(i["id"])) for i in items]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--set", choices=["dev", "test", "v2-test"])
    group.add_argument("--candidates", choices=["dev", "test"])
    parser.add_argument("--pred", type=Path, action="append", required=True)
    args = parser.parse_args()
    items = load_items(args.set or args.candidates, candidates=bool(args.candidates))
    if args.candidates:
        print("NOTE: draft candidates, not a frozen set: do not report these numbers.\n")
    all_scored = []
    for path in args.pred:
        scored = score_file(items, path)
        all_scored.append(scored)
        s = summarize(scored)
        print(f"== {path.name}  (n={s['n']})")
        print(f"  valid replies     {s['valid']}")
        print(f"  kcal in range     {s['in_range']}")
        if s["kcal_mae"]:
            mae, lo, hi = s["kcal_mae"]
            print(f"  kcal MAE          {mae:.1f} [{lo:.1f}, {hi:.1f}]   median APE {s['kcal_mdape']:.1%}")
        print(f"  unknown recall    {s['unknown_recall']}")
        print(f"  unknown precision {s['unknown_precision']}")
        print(f"  false unknown     {s['false_unknown']}")
        for cat, r in s["by_category"].items():
            print(f"    {cat:11} {r}")
    for idx in range(1, len(all_scored)):
        c = compare(items, all_scored[0], all_scored[idx])
        m = c["mcnemar"]
        print(
            f"\n{args.pred[idx].name} - {args.pred[0].name}: in-range {c['diff']:+.1%} "
            f"[{c['lo']:+.1%}, {c['hi']:+.1%}] on n={c['n']}; McNemar {m['a_only']} vs {m['b_only']}, "
            f"p={m['p']:.3g}"
        )


if __name__ == "__main__":
    main()
