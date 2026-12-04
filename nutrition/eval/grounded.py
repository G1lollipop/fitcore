"""The grounded read-out: keep the model's food names and grams, compute macros from USDA.

    python -m eval.grounded eval/results/predictions/gemini__gemini-3.5-flash-lite__dev.jsonl

Writes ``<name>__grounded.jsonl`` next to the input. Each item's food name is matched to one
FDC food (exact description first, else the best word match over all pinned releases), and
its macros become grams x that food's per-gram values. The model's own macros are ignored,
so this read-out measures whether the model picks the right food and the right weight.
Items with no usable match keep the model's macros and are counted in ``.meta.json``.

Only predictions that carry items can be grounded: v1 returns totals only.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from functools import lru_cache
from pathlib import Path

from common import lookup
from common.fdc import MACROS

MIN_OVERLAP = 0.5  # share of the name's words that a fuzzy match must contain
_WORD = re.compile(r"[a-z0-9]+")
# Portion words describe the amount, not the food ("Eggs, large" is an egg, not a large egg white).
PORTION_WORDS = {"small", "medium", "large", "extra", "jumbo", "regular", "slice", "cup", "piece"}


def words(text: str) -> frozenset[str]:
    """Lowercase word set, with a simple plural strip ('eggs' -> 'egg')."""
    out = set()
    for w in _WORD.findall(text.lower()):
        out.add(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w)
    return frozenset(out)


@lru_cache(maxsize=1)
def _index() -> tuple[list[tuple[frozenset[str], int, str]], dict[str, int]]:
    foods = lookup.foods()
    order = foods["source"].map({s: i for i, s in enumerate(lookup.SOURCE_ORDER)})
    foods = foods.assign(_o=order).sort_values(["_o", "fdc_id"])
    entries, exact = [], {}
    for desc, fdc_id in zip(foods["description"], foods["fdc_id"], strict=True):
        entries.append((words(desc), int(fdc_id), desc))
        exact.setdefault(desc.lower(), int(fdc_id))
    return entries, exact


@lru_cache(maxsize=4096)
def match(name: str) -> tuple[int, float] | None:
    """FDC id and score (100 = exact description) for a model's food name, or None.

    Otherwise the food whose description contains the most of the name's words wins, ties
    going to the description with the fewest extra words, then to SR Legacy, FNDDS, Foundation.
    The score is the word Jaccard x 100."""
    entries, exact = _index()
    key = name.strip().lower()
    if key in exact:
        return exact[key], 100.0
    q = words(key) - PORTION_WORDS
    if not q:
        return None
    best = None
    for ws, fdc_id, _ in entries:
        overlap = len(q & ws)
        if overlap / len(q) < MIN_OVERLAP:
            continue
        rank = (-overlap, len(ws - q))
        if best is None or rank < best[0]:
            best = (rank, fdc_id, overlap / len(q | ws))
    return (best[1], round(100 * best[2], 1)) if best else None


def ground_row(row: dict, stats: dict) -> dict:
    if not row.get("valid") or row.get("status") != "ok" or not row.get("items"):
        return row
    totals = dict.fromkeys(MACROS, 0.0)
    items = []
    for it in row["items"]:
        m = match(it["food"])
        stats["items"] += 1
        if m is None:
            stats["unmatched"] += 1
            vals = {k: it[k] for k in MACROS}
            items.append({**it, "fdc_id": None})
        else:
            fdc_id, score = m
            food = lookup.food(fdc_id)
            vals = {k: round(float(food[k]) * it["grams"] / 100.0, 1) for k in MACROS}
            stats["exact"] += score == 100.0
            items.append(
                {**it, **vals, "fdc_id": fdc_id, "matched": food["description"], "match_score": score}
            )
        for k in MACROS:
            totals[k] += vals[k]
    return {**row, "items": items, **{k: round(v, 1) for k, v in totals.items()}}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pred", type=Path)
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.pred.read_text(encoding="utf-8").splitlines() if line]
    if not any(r.get("items") for r in rows):
        print("no item-level predictions to ground (v1 returns totals only)", file=sys.stderr)
        return 1
    stats = {"items": 0, "exact": 0, "unmatched": 0}
    out = args.pred.with_name(args.pred.stem + "__grounded.jsonl")
    with out.open("w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(ground_row(r, stats), ensure_ascii=False) + "\n")
    meta_in = args.pred.with_suffix(".meta.json")
    meta = json.loads(meta_in.read_text(encoding="utf-8")) if meta_in.exists() else {}
    meta.update(readout="grounded", grounding=stats, grounded_from=args.pred.name)
    out.with_suffix(".meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(stats))
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
