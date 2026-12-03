# Datasheet: nutrition v2 training data

Status: **train-v0.1, template phrasing only** (2026-12-03). Nothing has been trained on it yet.
The paraphrase pass (plan, Phase 3 step 3) is not built yet.

## How it's made

```bash
python -m data.foods          # data/build/foods.jsonl: the food table
python -m data.make_examples  # data/build/{train,val,heldout}.jsonl + stats.json (seed 20261203)
```

Both are deterministic from the pinned FDC files (`data/fdc_sources.json`). `data/build/` is
gitignored; the code and `CONFIG` in [`data/make_examples.py`](data/make_examples.py) are the record.

- **Foods** ([`data/foods.py`](data/foods.py)): 6,046 foods. 5,216 are FNDDS survey foods (infant
  formula, baby food, "as ingredient" and dry-mix entries removed), 421 come from SR Legacy's Fast Foods
  and Restaurant Foods categories, and 409 are Foundation Foods. Foods with a negative macro (carbohydrate
  by difference) are dropped. Household portions are cleaned to what a user would type: cup, tbsp, tsp,
  fl oz, sizes and pieces. "Cubic inch", "yields" and guideline amounts are removed.
- **Labels**: every target item is the user's quantity and unit, grams, and kcal, protein, carbs and fat
  computed as grams × the FDC per-gram values. No label is typed in or written by a model.
- **A count with no size** ("3 bananas") targets the medium (or regular) size.
- **Unknown**: meal occasions and goals ("skipped lunch", "2000 calorie goal") target
  `{"items": [], "status": "unknown"}`, as [`common/prompt.py`](common/prompt.py) asks.

## Contents (train-v0.1, n=18,000 drawn)

| Split | Examples | Notes |
| --- | --- | --- |
| train | 13,544 | 5,137 distinct foods |
| val | 290 | 2% by hash of the example id |
| heldout | 310 | every example using one of 121 held-out foods (food-disjoint; source of the unseen-foods eval) |

Train by kind: 3,287 measure (including ml for drinks), 3,039 multi-food, 2,297 grams, 2,027 pieces,
1,027 sizes, 990 ounces, 640 counts with no size, 237 unknown. Of these, 10,268 have one item,
2,292 have two and 747 have three.

Removed while building: 3,806 duplicate phrases (after normalization), and **50 near-duplicates of
eval phrases**. Near-duplicate means the same numbers and a word Jaccard of at least 0.8 after
normalizing number words and plurals ("three eggs" = "3 egg"). The list is in `stats.json` under
`contaminated_examples`. Foods whose name shares a word with an eval phrase are never held out, so
the main eval keeps its common foods.

## Known gaps

- **Template English.** Phrases like "a stick of jelly doughnut" or "1 c of steak teriyaki" are stilted,
  and names come from a heuristic over FDC descriptions. The paraphrase pass is meant to fix this.
- **No food frequency.** Foods are drawn uniformly, so rare FNDDS dishes are as common as eggs. FNDDS
  has no intake weights in the files we pin.
- **US foods, English only, USDA portions.** Brand items come only from the SR Legacy 2018 restaurant
  entries; current menus may differ.
- **Embedding-similarity contamination** (plan, step 5) is not run yet; only the normalized n-gram check is.

## Licenses

USDA FoodData Central is public domain (CC0). NutriBench (CC BY-NC-SA 4.0) is not used for training.
