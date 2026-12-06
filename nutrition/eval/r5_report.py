"""R5: score the pre-registered test comparisons (eval/results/r5-preregistration.md).

    python -m eval.r5_report            # prints the criteria, the secondary test and the splits

Reads prediction files only; it makes no model calls.
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

from eval.quantity_set import load as load_quantity
from eval.quantity_set import score as score_quantity
from eval.score import compare, load_items, load_jsonl, score_file, summarize

PRED = Path(__file__).resolve().parent / "results" / "predictions"
P_STEM = "pipeline__vllm-run-gemma4-e2b-sel-v2-full-1__zs"
P = f"{P_STEM}__test__fallback.jsonl"
P_ALONE = f"{P_STEM}__test.jsonl"
V1 = "v1__qwen2.5-3b-nutrition-final__test.jsonl"
GEMINI = "gemini__gemini-3.5-flash-lite__test.jsonl"
QWEN_FB = "pipeline__vllm-qwen3.5-4b__test__fallback.jsonl"
DESCRIPTIVE = [
    ("P standalone", P_ALONE),
    ("Qwen3.5-4B few-shot pipeline", "pipeline__vllm-qwen3.5-4b__test.jsonl"),
    ("Qwen3.5-4B few-shot pipeline + fallback", QWEN_FB),
    ("Gemma 4 E2B few-shot pipeline", "pipeline__vllm-gemma-4-e2b__test.jsonl"),
    ("Gemma 4 E2B few-shot pipeline + fallback", "pipeline__vllm-gemma-4-e2b__test__fallback.jsonl"),
    ("full v3 selector", "pipeline__vllm-run-gemma4-e2b-sel-v3-full-1__zs__test.jsonl"),
    ("full v3 selector + fallback", "pipeline__vllm-run-gemma4-e2b-sel-v3-full-1__zs__test__fallback.jsonl"),
    ("rules", "pipeline__rules__test.jsonl"),
    ("Gemini as the selector", "pipeline__gemini__test.jsonl"),
    ("Gemini as the selector + fallback", "pipeline__gemini__test__fallback.jsonl"),
    ("v1", V1),
    ("Gemini 3.5 Flash-Lite direct", GEMINI),
    ("**P (pre-registered)**", P),
]


def seen_mentions() -> set[frozenset[str]]:
    from pipeline.preference import content_words

    rows = load_jsonl(Path(__file__).resolve().parents[1] / "data" / "build" / "selector-v2" / "train.jsonl")
    return {frozenset(content_words(r["mention"])) for r in rows}


def phrase_seen(trace_path: Path) -> dict[str, bool]:
    from pipeline.preference import content_words

    seen = seen_mentions()
    out = {}
    for t in load_jsonl(trace_path):
        ms = [frozenset(content_words(i["mention"])) for i in t["items"]]
        out[t["id"]] = bool(ms) and all(m in seen for m in ms)
    return out


def pct(x: float) -> str:
    return f"{100 * x:+.1f}"


def main() -> None:
    items = load_items("test", candidates=False)
    s = {name: score_file(items, PRED / f) for name, f in [("P", P), ("v1", V1), ("gemini", GEMINI)]}

    print("## Criteria\n")
    c1 = compare(items, s["v1"], s["P"])  # diff = P - v1
    c2 = compare(items, s["gemini"], s["P"])
    m1, m2 = c1["mcnemar"], c2["mcnemar"]
    print(
        f"1. P - v1 = {pct(c1['diff'])} pts [{pct(c1['lo'])}, {pct(c1['hi'])}], n = {c1['n']}, "
        f"P won {m1['b_only']} / v1 won {m1['a_only']} (p = {m1['p']:.4f}) -> "
        f"{'MET' if c1['lo'] > 0 else 'NOT MET'}"
    )
    print(
        f"2. P - Gemini = {pct(c2['diff'])} pts [{pct(c2['lo'])}, {pct(c2['hi'])}], "
        f"P won {m2['b_only']} / Gemini won {m2['a_only']} (p = {m2['p']:.4f}) -> "
        f"{'MET' if c2['lo'] > -0.10 else 'NOT MET'}"
    )
    qpath = PRED / f"{P_STEM}__quantity.jsonl"
    q = score_quantity(load_quantity(), {p["id"]: p for p in load_jsonl(qpath)})
    print(
        f"3. quantity: {q['passed']}/{q['foods']} foods scale = {100 * q['share']:.1f}% -> "
        f"{'MET' if q['criterion_3_met'] else 'NOT MET'}"
    )
    for f in q["failures"]:
        print(f"   fails: {f['food']} kcal(1) = {f['kcal_1']} ratios {f['ratios']}")

    print("\n## Secondary (pre-registered): P vs Qwen3.5-4B few-shot pipeline + fallback\n")
    qw = score_file(items, PRED / QWEN_FB)
    c3 = compare(items, qw, s["P"])
    m3 = c3["mcnemar"]
    print(
        f"P - Qwen+fb = {pct(c3['diff'])} pts [{pct(c3['lo'])}, {pct(c3['hi'])}], "
        f"P won {m3['b_only']} / Qwen won {m3['a_only']}, McNemar p = {m3['p']:.4f}"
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

    print("\n## Fallback share (P)\n")
    fb_ids = {p["id"] for p in load_jsonl(PRED / P) if p.get("fallback")}
    scored = [x for x in s["P"] if "in_range" in x]
    own = [x["in_range"] for x in scored if x["id"] not in fb_ids]
    fell = [x["in_range"] for x in scored if x["id"] in fb_ids]
    print(f"fell back: {len(fell)}/{len(scored)} scored phrases ({len(fb_ids)} of {len(items)} in all)")
    print(f"in range on P's own answers: {sum(own)}/{len(own)}; on fallback rows: {sum(fell)}/{len(fell)}")

    print("\n## Seen vs unseen mention (selector-v2 training)\n")
    seen = phrase_seen(PRED / f"{P_STEM}__test.trace.jsonl")
    for label, want in (("seen", True), ("unseen", False)):
        ids = {i for i, v in seen.items() if v == want}
        for name, sc in (("P", s["P"]), ("Qwen+fb", qw), ("P standalone", score_file(items, PRED / P_ALONE))):
            xs = [x["in_range"] for x in sc if "in_range" in x and x["id"] in ids]
            print(f"{label:7} {name:13} {sum(xs)}/{len(xs)} = {100 * sum(xs) / max(1, len(xs)):.1f}%")

    print("\n## Per category (P, P standalone, Qwen+fb)\n")
    ps = summarize(s["P"])["by_category"]
    pa = summarize(score_file(items, PRED / P_ALONE))["by_category"]
    qb = summarize(qw)["by_category"]
    for cat in sorted(ps):
        cells = "  ".join(f"{n} {r[cat].k}/{r[cat].n}" for n, r in (("P", ps), ("alone", pa), ("Qwen", qb)))
        print(f"{cat:11} {cells}")

    outcomes = Counter()
    for t in load_jsonl(PRED / f"{P_STEM}__test.trace.jsonl"):
        for i in t["items"]:
            outcomes[i["outcome"]] += 1
    print(f"\nP select outcomes on test foods: {dict(outcomes)}")
    print(json.dumps({"unknown": {k: str(v) for k, v in summarize(s["P"]).items() if "unknown" in k}}))


if __name__ == "__main__":
    main()
