"""Per-stage scores for pipeline traces (plan step R2): parse, retrieve, pick, grams, end to end.

    python -m eval.pipeline_score --set dev eval/results/predictions/pipeline__rules__dev.trace.jsonl [...]

Stages, each on the rows where it is defined:
  status      "unknown" exactly when the phrase names no food (all 112 rows)
  parse       right number of foods and, for one-food rows, the quantity of the hand-checked parse
  retrieve    an acceptable food (eval/sets/retrieval-<set>.jsonl) among the 8 candidates
  pick        the selected food is acceptable; also given that one was retrieved
  grams       computed grams within 10% of the reference grams (or of its size span), on rows
              whose pick is acceptable, so it isolates quantity and portion
  end to end  kcal in range, as eval.score counts it (scored rows only)
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from eval.retrieval import wilson
from eval.score import load_items, score_item
from pipeline.compute import norm_unit
from pipeline.quantity import parse as rule_parse

SETS = Path(__file__).resolve().parent / "sets"
GRAMS_TOL = 0.10


def _jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def ref_grams(ref: dict) -> tuple[float, float] | None:
    if ref.get("grams"):
        return float(ref["grams"]), float(ref["grams"])
    span = [s["grams"] for s in ref.get("span") or [] if s.get("grams")]
    return (min(span), max(span)) if span else None


def stage_rows(trace_path: Path, split: str) -> dict[str, list[bool]]:
    items = {i["id"]: i for i in load_items(split, candidates=False)}
    retr: dict[str, list[dict]] = {}
    for r in _jsonl(SETS / f"retrieval-{split}.jsonl"):
        retr.setdefault(r["id"].split("#")[0], []).append(r)
    stages: dict[str, list[bool]] = {
        k: [] for k in ("status", "parse", "unit", "retrieve", "pick", "pick|retrieved", "grams", "end")
    }
    preds = {p["id"]: p for p in _jsonl(trace_path.with_name(trace_path.name.replace(".trace", "")))}
    for t in _jsonl(trace_path):
        item = items[t["id"]]
        refs = item.get("reference_items") or []
        stages["status"].append(t["status"] == item["expect_status"])
        if item.get("kcal_range"):
            stages["end"].append(bool(score_item(item, preds.get(t["id"])).get("in_range")))
        targets = retr.get(t["id"], [])
        if not targets:
            continue
        got = t["items"]
        if len(targets) == 1:
            gold = rule_parse(item["phrase"])  # hand-checked on dev (eval/results/r2-pipeline.md)
            ok = len(got) == 1 and abs(got[0]["qty"] - gold.qty) <= 0.01 * gold.qty
            stages["parse"].append(ok)
            if ok:
                stages["unit"].append(norm_unit(got[0]["unit"]) == norm_unit(gold.unit))
        else:
            stages["parse"].append(len(got) == len(targets))
        # Each target mention is matched to the trace item that retrieved its food, else by order.
        for k, target in enumerate(targets):
            ok_ids = set(target["acceptable"])
            cand = next((g for g in got if ok_ids & set(g.get("candidates", []))), None)
            cand = cand or (got[k] if k < len(got) else None)
            retrieved = bool(cand and ok_ids & set(cand.get("candidates", [])))
            picked = bool(cand and cand.get("pick") in ok_ids)
            stages["retrieve"].append(retrieved)
            stages["pick"].append(picked)
            if retrieved:
                stages["pick|retrieved"].append(picked)
            ref = refs[k] if k < len(refs) else None
            span = ref_grams(ref) if ref else None
            if picked and span:
                g = cand.get("grams")
                lo, hi = span
                stages["grams"].append(g is not None and (1 - GRAMS_TOL) * lo <= g <= (1 + GRAMS_TOL) * hi)
    return stages


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("traces", nargs="+", type=Path)
    ap.add_argument("--set", default="dev", choices=["dev", "test"])
    ap.add_argument("--misses", action="store_true", help="first failing stage of each out-of-range row")
    args = ap.parse_args()
    cols = ["status", "parse", "unit", "retrieve", "pick", "pick|retrieved", "grams", "end"]
    print("| Arm | " + " | ".join(cols) + " |")
    print("| --- |" + " --- |" * len(cols))
    for path in args.traces:
        s = stage_rows(path, args.set)
        cells = []
        for c in cols:
            k, n = sum(s[c]), len(s[c])
            lo, hi = wilson(k, n)
            cells.append(f"{k}/{n} = {k / n:.0%} [{lo:.0%}, {hi:.0%}]" if n else "-")
        arm = path.name.split("__")[1]
        print(f"| {arm} | " + " | ".join(cells) + " |")
    if args.misses:
        for path in args.traces:
            print(f"\n{path.name.split('__')[1]}: misses by first failing stage")
            for stage, ids in sorted(attribute_misses(path, args.set).items(), key=lambda kv: -len(kv[1])):
                print(f"  {len(ids):3}  {stage}: {', '.join(ids)}")


def attribute_misses(trace_path: Path, split: str) -> dict[str, list[str]]:
    """For each scored row out of range, the first stage that went wrong."""
    items = {i["id"]: i for i in load_items(split, candidates=False)}
    retr: dict[str, list[dict]] = {}
    for r in _jsonl(SETS / f"retrieval-{split}.jsonl"):
        retr.setdefault(r["id"].split("#")[0], []).append(r)
    preds = {p["id"]: p for p in _jsonl(trace_path.with_name(trace_path.name.replace(".trace", "")))}
    out: dict[str, list[str]] = {}
    for t in _jsonl(trace_path):
        item = items[t["id"]]
        if not item.get("kcal_range") or score_item(item, preds.get(t["id"])).get("in_range"):
            continue
        refs, targets, got = item.get("reference_items") or [], retr.get(t["id"], []), t["items"]
        if t["status"] != item["expect_status"] or len(got) != max(len(targets), 1 if refs else 0):
            stage = "status or food count"
        elif any(i["outcome"] != "ok" for i in got):
            bad = sorted({i["outcome"] for i in got if i["outcome"] != "ok"})
            stage = f"unresolved ({','.join(bad)})"
        elif targets and not all(
            set(tg["acceptable"]) & set(g["candidates"]) for tg, g in zip(targets, got, strict=True)
        ):
            stage = "retrieval"
        elif targets and not all(g["pick"] in tg["acceptable"] for tg, g in zip(targets, got, strict=True)):
            stage = "pick"
        elif refs and not all(
            (s := ref_grams(r)) and 0.9 * s[0] <= g["grams"] <= 1.1 * s[1]
            for r, g in zip(refs, got, strict=True)
        ):
            stage = "grams"
        else:
            stage = "range (food and grams right)" if refs else "brand label vs USDA"
        out.setdefault(stage, []).append(t["id"])
    return out


if __name__ == "__main__":
    main()
