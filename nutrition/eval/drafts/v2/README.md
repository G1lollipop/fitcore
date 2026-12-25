# Reviewing `phrases-v2` and `quantity-v2` (R6.1, before freezing)

These are R6's test sets (docs/archive/nutrition-model-v2-plan.md, "Revision, December 10"). They are run
**once**, at R6.5, and must be frozen before any R6 model run (R6.2 onward).

## `phrases-v2` (174 candidate rows, all test)

Specs: [`eval/specs/phrases_v2.py`](../../specs/phrases_v2.py). Same rules and columns as
phrases-v1 ([`../README.md`](../README.md)).

Review mode, as for phrases-v1: **Claude did a first pass on 2026-12-10, the owner spot-checks.**
- 170 rows are `ok` (comment `first pass: claude`). Every reference is a USDA entry; no label is
  typed in. Brand rows use USDA's restaurant entries (SR Legacy "BURGER KING, WHOPPER" and so on).
- 4 rows were left to the owner, who decided them on 2026-12-10: cheesecake slice and medium
  smoothie kept as `unscored`; a cup of orange chicken `ok` as written; the hotcakes phrase changed
  to "McDonald's hotcakes without syrup or butter" (340 kcal kept). Both sets are frozen
  (`eval/sets/MANIFEST`); they are for R6.5's final run only.
- Spot-check a sample of the `ok` rows too, especially `span10` (a range of sizes) and `dish`.

```bash
python -m eval.build_sets draft --version phrases-v2    # after a spec fix; keeps unchanged decisions
python -m eval.build_sets freeze --version phrases-v2   # writes eval/sets/v2/phrases-test.jsonl + MANIFEST
```

## `quantity-v2` (40 foods × ½, 1, 2, 3, 4 = 200 phrases)

The food list is `FOODS_V2` in [`eval/quantity_set.py`](../../quantity_set.py); no food is in
quantity-v1. There are no references to check: only that each food is something people log by
the count, and that the phrases read naturally ("half a slice of swiss cheese", "two ears of corn").

```bash
python -m eval.quantity_set build --version quantity-v2   # prints the MANIFEST line to append
```
