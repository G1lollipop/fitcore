"""R6.5: score the pre-registered comparisons on the sealed R6 sets (eval/results/r6-5-preregistration.md).

    python -m eval.r65_report            # criteria 1-3, the secondary test, the splits

Reads prediction files only; it makes no model calls. Written with the pre-registration, before any
prediction on phrases-v2 or quantity-v2 existed.
"""

from __future__ import annotations

from collections import Counter
from pathlib import Path

from eval.quantity_set import load as load_quantity
from eval.quantity_set import score as score_quantity
from eval.r5_report import pct, seen_mentions
from eval.score import compare, load_items, load_jsonl, score_file, summarize

PRED = Path(__file__).resolve().parent / "results" / "predictions"
SET = "v2-test"
P_STEM = "pipeline-r65__vllm-gemma-4-e4b"
P = f"{P_STEM}__{SET}__fallback.jsonl"
P_ALONE = f"{P_STEM}__{SET}.jsonl"
R5_STEM = "pipeline-r65__vllm-run-gemma4-e2b-sel-v2-full-1__zs"
R5_FB = f"{R5_STEM}__{SET}__fallback.jsonl"
V1 = f"v1__qwen2.5-3b-nutrition-final__{SET}.jsonl"
GEMINI = f"gemini__gemini-3.5-flash-lite__{SET}.jsonl"
DESCRIPTIVE = [
    ("P6 standalone", P_ALONE),
    ("R5 selector (E2B LoRA), pipeline r6.4", f"{R5_STEM}__{SET}.jsonl"),
    ("R5 selector + fallback", R5_FB),
    ("rules", f"pipeline-r65__rules__{SET}.jsonl"),
    ("Gemini as the selector", f"pipeline-r65__gemini__{SET}.jsonl"),
    ("Gemini as the selector + fallback", f"pipeline-r65__gemini__{SET}__fallback.jsonl"),
    ("v1", V1),
    ("Gemini 3.5 Flash-Lite direct", GEMINI),
    ("**P6 (pre-registered)**", P),
]


def phrase_seen(trace_path: Path, seen: set[frozenset[str]]) -> dict[str, bool]:
    from pipeline.preference import content_words

    out = {}
    for t in load_jsonl(trace_path):
        ms = [frozenset(content_words(i["mention"])) for i in t["items"]]
        out[t["id"]] = bool(ms) and all(m in seen for m in ms)
    return out


def main() -> None:
    items = load_items(SET, candidates=False)
    s = {name: score_file(items, PRED / f) for name, f in [("P", P), ("v1", V1), ("gemini", GEMINI)]}

    print("## Criteria\n")
    c1 = compare(items, s["v1"], s["P"])  # diff = P6 - v1
    c2 = compare(items, s["gemini"], s["P"])
    m1, m2 = c1["mcnemar"], c2["mcnemar"]
    print(
        f"1. P6 - v1 = {pct(c1['diff'])} pts [{pct(c1['lo'])}, {pct(c1['hi'])}], n = {c1['n']}, "
        f"P6 won {m1['b_only']} / v1 won {m1['a_only']} (p = {m1['p']:.4f}) -> "
        f"{'MET' if c1['lo'] > 0 else 'NOT MET'}"
    )
    print(
        f"2. P6 - Gemini = {pct(c2['diff'])} pts [{pct(c2['lo'])}, {pct(c2['hi'])}], "
        f"P6 won {m2['b_only']} / Gemini won {m2['a_only']} (p = {m2['p']:.4f}) -> "
        f"{'MET' if c2['lo'] > -0.10 else 'NOT MET'}"
    )
    qpath = PRED / f"{P_STEM}__quantity-v2.jsonl"
    q = score_quantity(load_quantity("quantity-v2"), {p["id"]: p for p in load_jsonl(qpath)})
    print(
        f"3. quantity-v2: {q['passed']}/{q['foods']} foods scale = {100 * q['share']:.1f}% -> "
        f"{'MET' if q['criterion_3_met'] else 'NOT MET'}"
    )
    for f in q["failures"]:
        print(f"   fails: {f['food']} kcal(1) = {f['kcal_1']} ratios {f['ratios']}")

    print("\n## Secondary (pre-registered): P6 vs R5's selector, pipeline r6.4, both + fallback\n")
    r5 = score_file(items, PRED / R5_FB)
    c3 = compare(items, r5, s["P"])
    m3 = c3["mcnemar"]
    print(
        f"P6 - R5 selector = {pct(c3['diff'])} pts [{pct(c3['lo'])}, {pct(c3['hi'])}], "
        f"P6 won {m3['b_only']} / R5 won {m3['a_only']}, McNemar p = {m3['p']:.4f}"
    )

    print("\n## All arms (descriptive)\n")
    print("| Arm | In range [95% CI] | MAE | MdAPE |")
    print("| --- | --- | --- | --- |")
    for name, f in DESCRIPTIVE:
        path = PRED / f
        if not path.exists():
            print(f"| {name} | not run | | |")
            continue
        m = summarize(score_file(items, path))
        mae = f"{m['kcal_mae'][0]:.1f}" if m["kcal_mae"] else ""
        mdape = f"{100 * m['kcal_mdape']:.1f}%" if m["kcal_mdape"] is not None else ""
        print(f"| {name} | {m['in_range']} | {mae} | {mdape} |")

    print("\n## Fallback share (P6)\n")
    fb_ids = {p["id"] for p in load_jsonl(PRED / P) if p.get("fallback")}
    scored = [x for x in s["P"] if "in_range" in x]
    own = [x["in_range"] for x in scored if x["id"] not in fb_ids]
    fell = [x["in_range"] for x in scored if x["id"] in fb_ids]
    print(f"fell back: {len(fell)}/{len(scored)} scored phrases ({len(fb_ids)} of {len(items)} in all)")
    print(f"in range on P6's own answers: {sum(own)}/{len(own)}; on fallback rows: {sum(fell)}/{len(fell)}")

    print("\n## Seen vs unseen mention (selector-v2 training, each arm's own parse)\n")
    seen = seen_mentions()
    arms = [
        ("P6 standalone", P_ALONE, f"{P_STEM}__{SET}.trace.jsonl"),
        ("R5 selector", f"{R5_STEM}__{SET}.jsonl", f"{R5_STEM}__{SET}.trace.jsonl"),
    ]
    for name, pred, trace in arms:
        split = phrase_seen(PRED / trace, seen)
        sc = score_file(items, PRED / pred)
        for label, want in (("seen", True), ("unseen", False)):
            xs = [x["in_range"] for x in sc if "in_range" in x and split.get(x["id"]) == want]
            print(f"{name:14} {label:7} {sum(xs)}/{len(xs)} = {100 * sum(xs) / max(1, len(xs)):.1f}%")

    print("\n## Per category (P6, P6 standalone, R5 selector + fb, Gemini direct)\n")
    cols = [
        ("P6", summarize(s["P"])["by_category"]),
        ("alone", summarize(score_file(items, PRED / P_ALONE))["by_category"]),
        ("R5", summarize(r5)["by_category"]),
        ("Gem", summarize(s["gemini"])["by_category"]),
    ]
    for cat in sorted(cols[0][1]):
        print(f"{cat:11} " + "  ".join(f"{n} {r[cat].k}/{r[cat].n}" for n, r in cols if cat in r))

    outcomes = Counter(
        i["outcome"] for t in load_jsonl(PRED / f"{P_STEM}__{SET}.trace.jsonl") for i in t["items"]
    )
    print(f"\nP6 select outcomes on phrases-v2 foods: {dict(outcomes)}")
    print({k: str(v) for k, v in summarize(s["P"]).items() if "unknown" in k})


if __name__ == "__main__":
    main()
