"""The ``quantity`` set (success criterion 3): does the estimate scale with the count?

    python -m eval.quantity_set build                 # writes eval/sets/quantity/quantity-v1.jsonl
    python -m eval.quantity_set score PRED.jsonl      # criterion 3 on one prediction file

40 common foods, each logged at ½, 1, 2, 3 and 4 units (200 phrases). There are no nutrition labels:
the check is internal. A food passes when every one of its non-1 estimates is within ±10% of
n × its 1-unit estimate; a missing or unresolved estimate fails the food. Criterion 3 is met when
at least 90% of foods pass (docs/nutrition-model-v2-plan.md, "Success criteria").

The food list was written for this set from general knowledge of what people log, without looking
at phrases-dev or phrases-test misses. Zero-calorie foods are left out, since a ratio of 0 kcal is
not informative. The file lives in a subfolder so ``data.make_examples.eval_phrases`` (which reads
eval/sets/*.jsonl) and the training data built from it don't change.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
SET_PATH = EVAL_DIR / "sets" / "quantity" / "quantity-v1.jsonl"
QTYS = (0.5, 1, 2, 3, 4)
TOLERANCE = 0.10
PASS_SHARE = 0.90
NUMBER = {2: "two", 3: "three", 4: "four"}

# (id, one, many): "one" follows "a"/"half a", "many" follows a number.
FOODS = [
    ("egg", "egg", "eggs"),
    ("large_egg", "large egg", "large eggs"),
    ("banana", "banana", "bananas"),
    ("apple", "apple", "apples"),
    ("orange", "orange", "oranges"),
    ("kiwi", "kiwi", "kiwis"),
    ("peach", "peach", "peaches"),
    ("pear", "pear", "pears"),
    ("mandarin", "mandarin orange", "mandarin oranges"),
    ("avocado", "avocado", "avocados"),
    ("medium_potato", "medium potato", "medium potatoes"),
    ("bagel", "bagel", "bagels"),
    ("blueberry_muffin", "blueberry muffin", "blueberry muffins"),
    ("pancake", "pancake", "pancakes"),
    ("waffle", "frozen waffle", "frozen waffles"),
    ("flour_tortilla", "flour tortilla", "flour tortillas"),
    ("hot_dog", "hot dog", "hot dogs"),
    ("choc_chip_cookie", "chocolate chip cookie", "chocolate chip cookies"),
    ("granola_bar", "granola bar", "granola bars"),
    ("string_cheese", "string cheese stick", "string cheese sticks"),
    ("bread_slice", "slice of whole wheat bread", "slices of whole wheat bread"),
    ("pizza_slice", "slice of cheese pizza", "slices of cheese pizza"),
    ("cheddar_slice", "slice of cheddar cheese", "slices of cheddar cheese"),
    ("bacon_slice", "slice of bacon", "slices of bacon"),
    ("rice_cup", "cup of cooked white rice", "cups of cooked white rice"),
    ("milk_cup", "cup of 2% milk", "cups of 2% milk"),
    ("oatmeal_cup", "cup of cooked oatmeal", "cups of cooked oatmeal"),
    ("oj_cup", "cup of orange juice", "cups of orange juice"),
    ("broccoli_cup", "cup of steamed broccoli", "cups of steamed broccoli"),
    ("blueberry_cup", "cup of blueberries", "cups of blueberries"),
    ("pasta_cup", "cup of cooked spaghetti", "cups of cooked spaghetti"),
    ("pb_tbsp", "tablespoon of peanut butter", "tablespoons of peanut butter"),
    ("olive_oil_tbsp", "tablespoon of olive oil", "tablespoons of olive oil"),
    ("honey_tbsp", "tablespoon of honey", "tablespoons of honey"),
    ("butter_tbsp", "tablespoon of butter", "tablespoons of butter"),
    ("sugar_tsp", "teaspoon of sugar", "teaspoons of sugar"),
    ("whey_scoop", "scoop of whey protein", "scoops of whey protein"),
    ("chicken_thigh", "chicken thigh", "chicken thighs"),
    ("meatball", "beef meatball", "beef meatballs"),
    ("strawberry", "strawberry", "strawberries"),
]


def phrase(one: str, many: str, q: float) -> str:
    article = "an" if one[0] in "aeiou" else "a"
    if q == 0.5:
        return f"half {article} {one}"
    if q == 1:
        return f"{article} {one}"
    return f"{NUMBER[int(q)]} {many}"


def build() -> list[dict]:
    rows = []
    for fid, one, many in FOODS:
        for q in QTYS:
            rows.append({"id": f"qty_{fid}_{q:g}", "food": fid, "qty": q, "phrase": phrase(one, many, q)})
    return rows


def score(rows: list[dict], preds: dict[str, dict]) -> dict:
    def kcal(r: dict) -> float | None:
        p = preds.get(r["id"])
        if not p or not p.get("valid") or p.get("resolved") is False or p.get("kcal") is None:
            return None
        return float(p["kcal"])

    foods, failures = {}, []
    for fid, *_ in FOODS:
        mine = {r["qty"]: kcal(r) for r in rows if r["food"] == fid}
        one = mine.get(1)
        ratios = {
            q: (None if one in (None, 0) or k is None else k / (q * one)) for q, k in mine.items() if q != 1
        }
        ok = all(x is not None and abs(x - 1) <= TOLERANCE for x in ratios.values())
        foods[fid] = ok
        if not ok:
            failures.append({"food": fid, "kcal_1": one, "ratios": {f"{q:g}": r for q, r in ratios.items()}})
    passed = sum(foods.values())
    return {
        "foods": len(foods),
        "passed": passed,
        "share": round(passed / len(foods), 3),
        "criterion_3_met": passed / len(foods) >= PASS_SHARE,
        "failures": failures,
    }


def load() -> list[dict]:
    return [json.loads(x) for x in SET_PATH.read_text(encoding="utf-8").splitlines() if x.strip()]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("build")
    sp = sub.add_parser("score")
    sp.add_argument("pred", type=Path)
    args = ap.parse_args()
    if args.cmd == "build":
        SET_PATH.parent.mkdir(parents=True, exist_ok=True)
        with SET_PATH.open("w", encoding="utf-8", newline="\n") as fh:
            for r in build():
                fh.write(json.dumps(r) + "\n")
        digest = hashlib.sha256(SET_PATH.read_bytes()).hexdigest()
        print(f"{digest}  quantity/{SET_PATH.name}  quantity-v1  n={len(build())}")  # a MANIFEST line
        return
    preds = {}
    for line in args.pred.read_text(encoding="utf-8").splitlines():
        if line.strip():
            p = json.loads(line)
            preds[p["id"]] = p
    print(json.dumps(score(load(), preds), indent=2))


if __name__ == "__main__":
    main()
