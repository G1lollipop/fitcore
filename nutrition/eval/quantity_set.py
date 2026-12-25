"""The ``quantity`` set (success criterion 3): does the estimate scale with the count?

    python -m eval.quantity_set build                 # writes eval/sets/quantity/quantity-v1.jsonl
    python -m eval.quantity_set score PRED.jsonl      # criterion 3 on one prediction file
    python -m eval.quantity_set build --version quantity-v2   # R6's set: 40 other foods

40 common foods, each logged at ½, 1, 2, 3 and 4 units (200 phrases). There are no nutrition labels:
the check is internal. A food passes when every one of its non-1 estimates is within ±10% of
n × its 1-unit estimate; a missing or unresolved estimate fails the food. Criterion 3 is met when
at least 90% of foods pass (docs/archive/nutrition-model-v2-plan.md, "Success criteria").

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


# quantity-v2 (R6.1, written 2026-12-10 after R5): 40 foods in neither quantity-v1 nor most of
# phrases-v1, same quantities and rule. Chosen from what people log, not from any model's output.
FOODS_V2 = [
    ("plum", "plum", "plums"),
    ("apricot", "apricot", "apricots"),
    ("tangerine", "tangerine", "tangerines"),
    ("nectarine", "nectarine", "nectarines"),
    ("dried_fig", "dried fig", "dried figs"),
    ("medjool_date", "medjool date", "medjool dates"),
    ("cherry_tomato", "cherry tomato", "cherry tomatoes"),
    ("baby_carrot", "baby carrot", "baby carrots"),
    ("hb_egg", "hard boiled egg", "hard boiled eggs"),
    ("croissant", "croissant", "croissants"),
    ("dinner_roll", "dinner roll", "dinner rolls"),
    ("english_muffin", "english muffin", "english muffins"),
    ("pita", "pita", "pitas"),
    ("glazed_donut", "glazed donut", "glazed donuts"),
    ("brownie", "brownie", "brownies"),
    ("oreo", "oreo", "oreos"),
    ("saltine", "saltine cracker", "saltine crackers"),
    ("rice_cake", "rice cake", "rice cakes"),
    ("graham_cracker", "graham cracker", "graham crackers"),
    ("chicken_nugget", "chicken nugget", "chicken nuggets"),
    ("fish_stick", "fish stick", "fish sticks"),
    ("drumstick", "chicken drumstick", "chicken drumsticks"),
    ("beef_taco", "beef taco", "beef tacos"),
    ("sushi_piece", "piece of sushi", "pieces of sushi"),
    ("swiss_slice", "slice of swiss cheese", "slices of swiss cheese"),
    ("salami_slice", "slice of salami", "slices of salami"),
    ("turkey_slice", "slice of deli turkey", "slices of deli turkey"),
    ("french_toast", "slice of french toast", "slices of french toast"),
    ("ear_corn", "ear of corn", "ears of corn"),
    ("almond_milk_cup", "cup of almond milk", "cups of almond milk"),
    ("greek_yogurt_cup", "cup of plain greek yogurt", "cups of plain greek yogurt"),
    ("black_beans_cup", "cup of black beans", "cups of black beans"),
    ("mashed_cup", "cup of mashed potatoes", "cups of mashed potatoes"),
    ("chili_cup", "cup of chili", "cups of chili"),
    ("quinoa_cup", "cup of cooked quinoa", "cups of cooked quinoa"),
    ("ranch_tbsp", "tablespoon of ranch", "tablespoons of ranch"),
    ("maple_tbsp", "tablespoon of maple syrup", "tablespoons of maple syrup"),
    ("almond_butter_tbsp", "tablespoon of almond butter", "tablespoons of almond butter"),
    ("mayo_tbsp", "tablespoon of mayonnaise", "tablespoons of mayonnaise"),
    ("ice_cream_scoop", "scoop of vanilla ice cream", "scoops of vanilla ice cream"),
]
VERSIONS = {
    "quantity-v1": (FOODS, EVAL_DIR / "sets" / "quantity" / "quantity-v1.jsonl"),
    "quantity-v2": (FOODS_V2, EVAL_DIR / "sets" / "quantity" / "quantity-v2.jsonl"),
}


def phrase(one: str, many: str, q: float) -> str:
    article = "an" if one[0] in "aeiou" else "a"
    if q == 0.5:
        return f"half {article} {one}"
    if q == 1:
        return f"{article} {one}"
    return f"{NUMBER[int(q)]} {many}"


def build(version: str = "quantity-v1") -> list[dict]:
    rows = []
    for fid, one, many in VERSIONS[version][0]:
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
    for fid in dict.fromkeys(r["food"] for r in rows):  # the set's own foods, in order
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


def load(version: str = "quantity-v1") -> list[dict]:
    path = VERSIONS[version][1]
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    bp = sub.add_parser("build")
    sp = sub.add_parser("score")
    sp.add_argument("pred", type=Path)
    for p in (bp, sp):
        p.add_argument("--version", choices=list(VERSIONS), default="quantity-v1")
    args = ap.parse_args()
    if args.cmd == "build":
        path = VERSIONS[args.version][1]
        if path.exists():
            raise SystemExit(f"refusing to overwrite frozen {path.name}")
        path.parent.mkdir(parents=True, exist_ok=True)
        rows = build(args.version)
        with path.open("w", encoding="utf-8", newline="\n") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        print(f"{digest}  quantity/{path.name}  {args.version}  n={len(rows)}")  # a MANIFEST line
        return
    preds = {}
    for line in args.pred.read_text(encoding="utf-8").splitlines():
        if line.strip():
            p = json.loads(line)
            preds[p["id"]] = p
    print(json.dumps(score(load(args.version), preds), indent=2))


if __name__ == "__main__":
    main()
