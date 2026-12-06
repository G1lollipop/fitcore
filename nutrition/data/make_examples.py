"""Generate template training examples with computed labels (plan, Phase 3, steps 2 and 5).

    python -m data.foods                 # first: the food table
    python -m data.make_examples         # writes data/build/{train,val,heldout}.jsonl + stats.json

Every example is a phrase plus its target ``Prediction``: one item per food, the user's own
quantity and unit, grams, and macros computed as grams x the FDC per-gram values. Nothing in a
target is typed in by hand or written by a model.

Kinds of phrase (weights in ``CONFIG``):
  measure  qty x cup / tbsp / tsp / fl oz of a food      "1/2 cup of oats"
  size     qty x small / medium / large                   "2 large eggs"
  piece    qty x slice / bar / fillet / sandwich ...      "2 slices of pizza"
  count    a count with no size: the medium (or regular) size is the target   "3 bananas"
  grams    a weight in grams                              "150g chicken breast"
  ounces   a weight in ounces                             "6 oz salmon"
  multi    2-3 of the above in one sentence               "2 eggs and a slice of toast"
  unknown  nothing to estimate                            "skipped lunch"

Splits:
  heldout  every example that uses one of ~10% of foods, chosen by hash, never trained on:
           the source of the food-disjoint 'unseen-foods' eval set.
  val      2% of the rest, by hash of the example id.
  train    the rest, after removing near-duplicates of eval phrases (contamination report in stats).

Template phrasing is only the scaffold: the paraphrase pass (Qwen3.5-9B on Modal, not yet run)
rewrites a share of these into casual language and is checked against the same targets.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from common.schema import SCHEMA_VERSION, Prediction
from data.foods import BUILD_DIR, Food, Portion, read

EVAL_DIR = Path(__file__).resolve().parents[1] / "eval"

CONFIG = {
    "version": "train-v0.2",
    "seed": 20261203,
    "n": 18000,
    "kind_weights": {
        "measure": 0.22,
        "size": 0.12,
        "piece": 0.14,
        "count": 0.10,
        "grams": 0.14,
        "ounces": 0.06,
        "multi": 0.18,
        "unknown": 0.04,
    },
    "heldout_food_share": 0.18,
    "val_share": 0.02,
    "prefix_share": 0.08,  # "had ...", "ate ..."
    "near_dup_jaccard": 0.8,
}

NUM_WORDS = {
    1: "one",
    2: "two",
    3: "three",
    4: "four",
    5: "five",
    6: "six",
    8: "eight",
    10: "ten",
    12: "twelve",
}
FRACTIONS = {
    0.25: ["1/4", "a quarter", "quarter"],
    1 / 3: ["1/3", "a third of a"],
    0.5: ["1/2", "half a", "half"],
    2 / 3: ["2/3"],
    0.75: ["3/4", "three quarters"],
    1.5: ["1.5", "1 1/2", "one and a half"],
    2.5: ["2.5", "2 1/2"],
}
MEASURE_QTY = [(1, 0.34), (2, 0.14), (0.5, 0.14), (0.25, 0.07), (1.5, 0.08), (1 / 3, 0.05), (3, 0.06),
               (2 / 3, 0.04), (0.75, 0.04), (4, 0.02), (2.5, 0.02)]  # fmt: skip
COUNT_QTY = [(1, 0.38), (2, 0.25), (3, 0.13), (4, 0.07), (0.5, 0.07), (5, 0.03), (6, 0.03), (1.5, 0.02),
             (8, 0.01), (10, 0.01)]  # fmt: skip
MEASURE_WORDS = {
    "cup": [("cup", "cups"), ("c", "c")],
    "tbsp": [("tbsp", "tbsp"), ("tablespoon", "tablespoons"), ("tbs", "tbs")],
    "tsp": [("tsp", "tsp"), ("teaspoon", "teaspoons")],
    "fl oz": [("fl oz", "fl oz"), ("oz", "oz"), ("ounce", "ounces")],
}
DEFAULT_SIZES = ("medium", "regular")
GENERIC_UNITS = {"item", "each", "serving", "order"}
ML_PER_FL_OZ = 29.5735


def is_drink(food: Food) -> bool:
    return any(p.unit == "fl oz" for p in food.portions)


def pluralize_unit(unit: str) -> str:
    """'bite size' stays 'bite size'; 'slice' -> 'slices'."""
    return unit if unit.endswith(("size", "fl oz")) else pluralize(unit)


PREFIXES = ["had ", "ate ", "i had ", "just had ", "i ate "]
JOINERS = [" and ", ", ", " with ", " + ", " & ", " and also "]

UNKNOWN_CORE = [
    "breakfast", "lunch", "dinner", "supper", "brunch", "a snack", "snack", "dessert", "second breakfast",
    "late night snack", "midnight snack", "pre workout snack", "post workout snack", "meal", "my meal",
    "meal prep", "work lunch", "family dinner", "team lunch", "date night dinner", "food", "some food",
    "stuff", "the usual", "same as yesterday", "what i usually have", "leftovers", "takeout", "fast food",
    "cafeteria food", "food at the party", "whatever was in the fridge", "my mom's cooking",
]  # fmt: skip
UNKNOWN_FRAMES = ["{}", "had {}", "ate {}", "skipped {}", "no {}", "for {}", "{} today", "{} time"]
UNKNOWN_OTHER = [
    "nothing", "nothing yet", "nothing today", "forgot to eat", "fasting", "intermittent fasting",
    "fasted until noon", "2000 calorie goal", "1500 calories a day", "my daily target", "cut to 1800",
    "bulk", "cheat day", "on a diet", "not hungry", "water fast", "16:8 fast", "protein goal 150g",
    "macros for today", "log my lunch later",
]  # fmt: skip


@dataclass
class Spec:
    phrase: str
    items: list[dict]
    kind: str
    fdc_ids: list[int]
    template: str


# ---------------------------------------------------------------- rendering helpers
def weighted(rng: random.Random, pairs):
    values, weights = zip(*pairs, strict=True)
    return rng.choices(values, weights=weights, k=1)[0]


def qty_text(q: float, rng: random.Random, noun_follows: str) -> str:
    """How a user writes a quantity in front of ``noun_follows``."""
    for frac, forms in FRACTIONS.items():
        if abs(q - frac) < 1e-6:
            return rng.choice(forms)
    q = int(q)
    if q == 1:
        return rng.choice([article(noun_follows), "1", "one"])
    if q in NUM_WORDS and rng.random() < 0.4:
        return NUM_WORDS[q]
    return str(q)


def article(word: str) -> str:
    return "an" if word[:1].lower() in "aeiou" else "a"


def singular(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def is_dish(food: Food) -> bool:
    """A mixed dish ('shrimp and vegetables', 'beef with broccoli') takes 'a serving of', not 'a'."""
    return bool(re.search(r"\b(and|with|or|in)\b", food.name))


# Where the noun ends and its trailing qualifier starts: "bagel| with raisins", "steak| lean only".
_TAIL = re.compile(
    r" (?:with|without|w/|in|on|from|no|for)\b.*$| \(.*$| (?:\S+ )?only(?: eaten)?$| \S+ eaten$"
)
UNCOUNTABLE = {"fish", "beef", "pork", "sheep", "deer", "shrimp", "salmon", "tuna", "cod", "tofu", "sushi"}


def pluralize(phrase: str) -> str:
    """Pluralize the noun of a phrase ('large egg' -> 'large eggs'), before any trailing qualifier:
    'bagel with raisins' -> 'bagels with raisins'."""
    tail = _TAIL.search(phrase)
    if tail and tail.start() > 0:
        return pluralize(phrase[: tail.start()]) + phrase[tail.start() :]
    head, _, last = phrase.rpartition(" ")
    if last in UNCOUNTABLE or not last[-1:].isalpha():
        return phrase
    if last.endswith(("s", "x", "ch", "sh", "tato", "mato")):
        plural = last if last.endswith("s") else last + "es"
    elif last.endswith("y") and last[-2:-1] not in "aeiou":
        plural = last[:-1] + "ies"
    elif last.endswith("f") and last not in ("beef",):
        plural = last[:-1] + "ves"
    else:
        plural = last + "s"
    return f"{head} {plural}".strip()


def fix_half(text: str) -> str:
    """'half a 1 cup' style slips: 'half a' only goes before a singular noun."""
    return re.sub(r"\b(half a|a third of a) (an?|one|1) ", r"\1 ", text)


def item(food: Food, qty: float, unit: str, grams: float) -> dict:
    grams = round(grams, 1)
    vals = {m: round(getattr(food, m) * grams / 100.0, 1) for m in ("kcal", "protein", "carbs", "fat")}
    return {"food": food.description, "qty": round(qty, 3), "unit": unit, "grams": grams, **vals}


# ---------------------------------------------------------------- one-food specs
def _portions(food: Food, kind: str) -> list[Portion]:
    return [p for p in food.portions if p.kind == kind and 1 <= p.grams <= 1500]


def spec_measure(food: Food, rng: random.Random) -> Spec | None:
    ps = _portions(food, "measure")
    ps = [p for p in ps if p.unit != "oz"]  # weight ounces are their own kind
    if not ps:
        return None
    if is_drink(food) and rng.random() < 0.25:
        return spec_ml(food, rng)
    p = rng.choice(ps)
    q = weighted(rng, MEASURE_QTY)
    sing, plur = rng.choice(MEASURE_WORDS[p.unit])
    unit_word = sing if q <= 1 else plur
    of = rng.choice([" of ", " "])
    phrase = fix_half(f"{qty_text(q, rng, unit_word)} {unit_word}{of}{food.name}")
    return Spec(phrase, [item(food, q, p.unit, q * p.grams)], "measure", [food.fdc_id], "measure")


def spec_ml(food: Food, rng: random.Random) -> Spec:
    """Drinks in millilitres, with the density taken from the food's fl oz portion."""
    g_per_ml = next(p.grams for p in food.portions if p.unit == "fl oz") / ML_PER_FL_OZ
    ml = rng.choice([100, 150, 200, 250, 250, 300, 330, 330, 355, 400, 500, 500, 600, 750, 1000])
    form = rng.choice(["{m}ml {n}", "{m} ml {n}", "{m}ml of {n}", "{m} ml of {n}", "{n} {m}ml"])
    phrase = form.format(m=ml, n=food.name)
    return Spec(phrase, [item(food, ml, "ml", ml * g_per_ml)], "measure", [food.fdc_id], "ml")


def spec_size(food: Food, rng: random.Random) -> Spec | None:
    ps = _portions(food, "size")
    if not ps:
        return None
    p = rng.choice(ps)
    q = weighted(rng, [(c, w) for c, w in COUNT_QTY if c >= 1])
    noun = f"{p.unit} {food.name}"
    phrase = f"{qty_text(q, rng, noun)} {pluralize(noun) if q > 1 else noun}"
    return Spec(phrase, [item(food, q, p.unit, q * p.grams)], "size", [food.fdc_id], "size")


def spec_piece(food: Food, rng: random.Random) -> Spec | None:
    ps = _portions(food, "piece")
    if not ps:
        return None
    p = rng.choice(ps)
    q = weighted(rng, COUNT_QTY if p.grams <= 250 else [(1, 0.7), (2, 0.2), (0.5, 0.1)])
    last = p.unit.split()[-1]
    if p.unit in GENERIC_UNITS and is_dish(food):  # "a shrimp and vegetables" -> "a serving of ..."
        word = "serving" if p.unit != "order" else "order"
        body = f"{word if q <= 1 else word + 's'} of {food.name}"
        template = "piece-serving"
    elif p.unit in GENERIC_UNITS:  # "1 item" / "1 each" of a hamburger is just "a hamburger"
        body = pluralize(food.name) if q > 1 else food.name
        template = "piece-generic"
    elif singular(last) in {singular(w) for w in food.name.split()}:
        # unit names the food itself: "1 large sandwich" of "turkey sandwich", "2 nuggets" of "nuggets"
        noun = f"{' '.join(p.unit.split()[:-1])} {food.name}".strip()
        body = pluralize(noun) if q > 1 else noun
        template = "piece-self"
    else:
        unit_word = pluralize_unit(p.unit) if q > 1 else p.unit
        body = f"{unit_word} of {food.name}"
        template = "piece-of"
    lead = body.split()[0]
    phrase = fix_half(f"{qty_text(q, rng, lead)} {body}")
    return Spec(phrase, [item(food, q, p.unit, q * p.grams)], "piece", [food.fdc_id], template)


def spec_count(food: Food, rng: random.Random) -> Spec | None:
    """A count with no size ('3 bananas'): the target uses the medium or regular size."""
    sizes = {p.unit: p for p in _portions(food, "size")}
    default = next((sizes[s] for s in DEFAULT_SIZES if s in sizes), None)
    if default is None or is_drink(food):
        return None
    q = weighted(rng, [(c, w) for c, w in COUNT_QTY if c >= 1])
    phrase = f"{qty_text(q, rng, food.name)} {pluralize(food.name) if q > 1 else food.name}"
    return Spec(phrase, [item(food, q, default.unit, q * default.grams)], "count", [food.fdc_id], "count")


def _typical_grams(food: Food) -> float:
    ws = sorted(p.grams for p in food.portions if 10 <= p.grams <= 400)
    return ws[len(ws) // 2] if ws else 100.0


def spec_grams(food: Food, rng: random.Random) -> Spec | None:
    if is_drink(food):
        return None
    base = _typical_grams(food) * rng.uniform(0.5, 2.2)
    step = 5 if base < 100 else 10 if base < 400 else 25
    grams = max(5, min(800, round(base / step) * step))
    form = rng.choice(
        ["{g}g {n}", "{g} g {n}", "{g} grams of {n}", "{g}g of {n}", "{g} grams {n}", "{n} {g}g"]
    )
    phrase = form.format(g=grams, n=food.name)
    return Spec(phrase, [item(food, grams, "g", grams)], "grams", [food.fdc_id], "grams")


def spec_ounces(food: Food, rng: random.Random) -> Spec | None:
    if any(p.unit == "fl oz" for p in food.portions):  # drinks: ounces mean fluid ounces (measure kind)
        return None
    ounces = rng.choice([1, 2, 3, 4, 4, 5, 6, 6, 8, 8, 10, 12, 16, 0.5, 1.5])
    form = rng.choice(["{o} oz {n}", "{o}oz {n}", "{o} ounces of {n}", "{o} oz of {n}"])
    o_txt = f"{ounces:g}"
    phrase = form.format(o=o_txt, n=food.name).replace("1 ounces", "1 ounce")
    return Spec(phrase, [item(food, ounces, "oz", ounces * 28.35)], "ounces", [food.fdc_id], "ounces")


SINGLE = {
    "measure": spec_measure,
    "size": spec_size,
    "piece": spec_piece,
    "count": spec_count,
    "grams": spec_grams,
    "ounces": spec_ounces,
}


def eligible(foods: list[Food]) -> dict[str, list[Food]]:
    """Foods that can be rendered as each kind (a probe with a throwaway RNG)."""
    probe = random.Random(0)
    return {kind: [f for f in foods if fn(f, probe) is not None] for kind, fn in SINGLE.items()}


def single(kind: str, pools: dict[str, list[Food]], rng: random.Random) -> Spec:
    for _ in range(20):  # a food is eligible, so a retry only covers a rare unrenderable draw
        spec = SINGLE[kind](rng.choice(pools[kind]), rng)
        if spec is not None:
            return spec
    raise RuntimeError(f"could not render kind {kind}")


def spec_multi(pools: dict[str, list[Food]], rng: random.Random) -> Spec:
    n = rng.choice([2, 2, 2, 3])
    kinds = [k for k in SINGLE if k != "ounces" and pools[k]]
    parts = [single(rng.choice(kinds), pools, rng) for _ in range(n)]
    joiner = rng.choice(JOINERS)
    phrase = parts[0].phrase
    for p in parts[1:]:
        phrase += joiner + p.phrase
    return Spec(
        phrase,
        [i for p in parts for i in p.items],
        "multi",
        [f for p in parts for f in p.fdc_ids],
        "multi:" + "+".join(p.kind for p in parts),
    )


def unknown_phrases() -> list[str]:
    out = {frame.format(core) for core in UNKNOWN_CORE for frame in UNKNOWN_FRAMES}
    out |= set(UNKNOWN_OTHER)
    return sorted(re.sub(r"\s+", " ", p).strip() for p in out)


# ---------------------------------------------------------------- contamination
WORD_NUM = {w: str(n) for n, w in NUM_WORDS.items()} | {"a": "1", "an": "1", "half": "0.5"}


def normalize(phrase: str) -> list[str]:
    tokens = re.findall(r"[a-z]+|\d+(?:[./]\d+)?", phrase.lower())
    out = []
    for t in tokens:
        t = WORD_NUM.get(t, t)
        if t.endswith("s") and len(t) > 3 and not t.endswith("ss"):
            t = t[:-1]
        if t not in ("of", "the", "and", "with"):
            out.append(t)
    return out


def near_duplicate(a: list[str], b: list[str], threshold: float) -> bool:
    if a == b:
        return True
    nums_a = sorted(t for t in a if t[0].isdigit())
    nums_b = sorted(t for t in b if t[0].isdigit())
    if nums_a != nums_b:
        return False
    sa, sb = set(a), set(b)
    return len(sa & sb) / max(1, len(sa | sb)) >= threshold


def eval_phrases() -> list[dict]:
    """Every eval phrase we know of: frozen sets if present, else the reviewed candidates."""
    paths = sorted((EVAL_DIR / "sets").glob("*.jsonl")) or [EVAL_DIR / "drafts" / "phrases-candidates.jsonl"]
    rows = []
    for path in paths:
        if path.exists():
            rows += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]
    return rows


# ---------------------------------------------------------------- build
def _hash01(text: str) -> float:
    return int(hashlib.sha256(text.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


def heldout_ids(foods: list[Food], eval_rows: list[dict], share: float) -> set[int]:
    """~share of foods, by hash, never trained on. Foods whose name shares a word with an eval
    phrase stay in training: holding out 'egg' would cripple the main eval, not test generalization."""
    eval_words = {w for r in eval_rows for w in normalize(r["phrase"]) if not w[0].isdigit()}
    return {
        f.fdc_id
        for f in foods
        if _hash01(f"heldout:{f.fdc_id}") < share and not (set(normalize(f.name)) & eval_words)
    }


def generate(foods: list[Food], cfg: dict, rng: random.Random) -> list[Spec]:
    unknowns = unknown_phrases()
    pools = eligible(foods)
    # A kind no food supports (only in tiny test tables) is left out and the rest renormalize.
    kinds = [k for k in cfg["kind_weights"] if k in ("multi", "unknown") or pools[k]]
    weights = [cfg["kind_weights"][k] for k in kinds]
    specs = []
    for _ in range(cfg["n"]):
        kind = rng.choices(kinds, weights=weights, k=1)[0]
        if kind == "unknown":
            spec = Spec(rng.choice(unknowns), [], "unknown", [], "unknown")
        elif kind == "multi":
            spec = spec_multi(pools, rng)
        else:
            spec = single(kind, pools, rng)
            if rng.random() < cfg["prefix_share"]:
                spec.phrase = rng.choice(PREFIXES) + spec.phrase
        if rng.random() < 0.05:
            spec.phrase = spec.phrase[:1].upper() + spec.phrase[1:]
        specs.append(spec)
    return specs


def to_row(i: int, spec: Spec, version: str) -> dict:
    status = "ok" if spec.items else "unknown"
    target = Prediction.model_validate({"items": spec.items, "status": status}).model_dump()
    return {
        "id": f"{version}-{i:06d}",
        "phrase": spec.phrase,
        "kind": spec.kind,
        "template": spec.template,
        "fdc_ids": spec.fdc_ids,
        "target": target,
        "schema_version": SCHEMA_VERSION,
    }


def build(foods: list[Food], cfg: dict) -> tuple[dict[str, list[dict]], dict]:
    rng = random.Random(cfg["seed"])
    evals = eval_phrases()
    held = heldout_ids(foods, evals, cfg["heldout_food_share"])
    specs = generate(foods, cfg, rng)
    eval_norm = [(r["id"], normalize(r["phrase"])) for r in evals]

    splits: dict[str, list[dict]] = {"train": [], "val": [], "heldout": []}
    seen: set[tuple[str, ...]] = set()
    report = Counter()
    contaminated = []
    for i, spec in enumerate(specs):
        row = to_row(i, spec, cfg["version"])
        norm = normalize(spec.phrase)
        if tuple(norm) in seen:
            report["duplicate_phrase"] += 1
            continue
        seen.add(tuple(norm))
        if any(f in held for f in spec.fdc_ids):
            splits["heldout"].append(row)
            continue
        hit = next((eid for eid, en in eval_norm if near_duplicate(norm, en, cfg["near_dup_jaccard"])), None)
        if hit:
            report["eval_near_duplicate"] += 1
            contaminated.append({"phrase": spec.phrase, "eval_id": hit})
            continue
        split = "val" if _hash01(row["id"]) < cfg["val_share"] else "train"
        splits[split].append(row)

    stats = {
        "config": cfg,
        "foods": len(foods),
        "heldout_foods": len(held),
        "eval_phrases_checked": len(evals),
        "removed": dict(report),
        "contaminated_examples": contaminated,
        "counts": {k: len(v) for k, v in splits.items()},
        "train_by_kind": dict(Counter(r["kind"] for r in splits["train"]).most_common()),
        "train_items_per_example": dict(Counter(len(r["target"]["items"]) for r in splits["train"])),
    }
    return splits, stats


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--n", type=int, default=CONFIG["n"])
    parser.add_argument("--seed", type=int, default=CONFIG["seed"])
    args = parser.parse_args()
    cfg = {**CONFIG, "n": args.n, "seed": args.seed}
    splits, stats = build(read(), cfg)
    BUILD_DIR.mkdir(exist_ok=True)
    for name, rows in splits.items():
        with (BUILD_DIR / f"{name}.jsonl").open("w", encoding="utf-8", newline="\n") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    (BUILD_DIR / "stats.json").write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    summary = {k: v for k, v in stats.items() if k not in ("config", "contaminated_examples")}
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
