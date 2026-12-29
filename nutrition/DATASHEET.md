# Datasheet: nutrition v2 training data

Status: **train-v0.2, template phrasing only** (2026-12-04). The paraphrase pass (plan, Phase 3
step 3) was not built for this set. See [History](#history) for why v0.1 was replaced.

## How it's made

```bash
python -m data.foods          # data/build/foods.jsonl: the food table
python -m data.make_examples  # data/build/{train,val,heldout}.jsonl + stats.json (seed 20261203)
```

Both are deterministic from the pinned FDC files (`data/fdc_sources.json`). `data/build/` is
gitignored; the code and `CONFIG` in [`data/make_examples.py`](data/make_examples.py) are the record.

- **Foods** ([`data/foods.py`](data/foods.py)): 5,094 foods. 4,445 are FNDDS survey foods (infant
  formula, baby food, "as ingredient" and dry-mix entries removed), 345 come from SR Legacy's Fast Foods
  and Restaurant Foods categories, and 304 are Foundation Foods. Foods with a negative macro (carbohydrate
  by difference) are dropped. Household portions are cleaned to what a user would type: cup, tbsp, tsp,
  fl oz, sizes and pieces. "Cubic inch", "yields" and guideline amounts are removed.
- **One phrase name per food** (`assign_unique_names`). Where several foods share a plain name
  ("bagel"), only the plain entry keeps it (NFS first, then FNDDS, then the lowest FDC id). Every other
  food's phrase says what sets it apart: "whole wheat bagel with raisins", "reduced fat monterey
  cheese", "egg white only". Segments that never tell foods apart ("raw", "NFS", "fat added") are left
  out. Foods that still share a name with a preferred food, or whose name runs past 9 words, are
  dropped. 91.6% of train items have a phrase that says every meaningful word of the target's FDC
  description. The rest are mostly brand-style names where the target keeps a word such as "fast food".
- **Labels**: every target item is the user's quantity and unit, grams, and kcal, protein, carbs and fat
  computed as grams × the FDC per-gram values. No label is typed in or written by a model.
- **A count with no size** ("3 bananas") targets the medium (or regular) size.
- **Mixed dishes** with a generic portion ("1 order") read "an order of shrimp and vegetables", not
  "a shrimp and vegetables".
- **Unknown**: meal occasions and goals ("skipped lunch", "2000 calorie goal") target
  `{"items": [], "status": "unknown"}`, as [`common/prompt.py`](common/prompt.py) asks.

## Contents (train-v0.2, n=18,000 drawn)

| Split | Examples | Notes |
| --- | --- | --- |
| train | 15,447 | 4,576 distinct foods |
| val | 284 | 2% by hash of the example id |
| heldout | 347 | every example using one of 119 held-out foods (food-disjoint; source of the unseen-foods eval) |

Train by kind: 3,710 measure (including ml for drinks), 2,995 multi-food, 2,418 grams, 2,290 pieces,
1,688 sizes, 1,027 ounces, 1,073 counts with no size, 246 unknown. Of these, 12,206 have one item,
2,239 have two and 756 have three.

Removed while building: 1,894 duplicate phrases (after normalization), and **28 near-duplicates of
eval phrases**. Near-duplicate means the same numbers and a word Jaccard of at least 0.8 after
normalizing number words and plurals ("three eggs" = "3 egg"). The list is in `stats.json` under
`contaminated_examples`. Foods whose name shares a word with an eval phrase are never held out, so
the main eval keeps its common foods. Longer v0.2 names share eval words more often, so the held-out
share was raised from 10% to 18% of foods to keep about 120 held-out foods.

## Known gaps

- **Template English.** Phrases like "240g fried with cooking spray whole egg" or "a third of a c
  puerto rican style stewed gizzards" are stilted, and names come from a heuristic over FDC
  descriptions. The planned paraphrase pass was meant to fix this; it was not built for this set.
- **No food frequency.** Foods are drawn uniformly, so rare FNDDS dishes are as common as eggs. FNDDS
  has no intake weights in the files we pin.
- **US foods, English only, USDA portions.** Brand items come only from the SR Legacy 2018 restaurant
  entries; current menus may differ.
- **Embedding-similarity contamination** (plan, step 5) was not run; only the normalized n-gram check is.

## History

- **train-v0.1** (2026-12-03) gave each food a short surface name, but 3,967 of its 6,046 foods shared
  that name with another food. So "one large bagel" targeted *Bagel, oat bran* and "egg" could target
  *Egg, yolk only*. Only 39.3% of its train items had a phrase that named the target's meaningful
  description words. A 1,000-example LoRA pilot on Gemma 4 E2B (`gemma4-e2b-pilot-1`) learned to
  invent such details ("Shrimp, cooked, with butter") and scored 56.8% kcal in range on phrases-dev,
  against 64.8% for the untuned model with few-shot prompting. v0.2 fixes the naming, puts plurals on
  the noun ("bagels with raisins", not "bagel with raisinses"), reads "2 chicken nuggets" instead of
  "2 nuggets of chicken nuggets", and stops putting "drank" in front of food.

## Licenses

USDA FoodData Central is public domain (CC0). NutriBench (CC BY-NC-SA 4.0) is not used for training.
