# Reviewing the phrase sets (before freezing)

`phrases-review.csv` has one row per candidate phrase (279: 112 dev, 167 test). Open it in
Excel, fill `decision` on every row, then run `python -m eval.build_sets freeze`.

| decision | Meaning |
| --- | --- |
| `ok` | The reference and range are right for how a typical US user means this phrase. |
| `drop` | Ambiguous or not worth scoring. The row is left out of the frozen set. |
| `fix` | Something's wrong: say what in `comment`. Fixes go into `eval/specs/phrases.py`, then `draft` re-runs. Rows whose reference changed come back blank. |

Leave `ref_hash` alone; it ties your decision to the exact reference you saw.

## What to check, by rule

- **fdc20 / span10 (202 rows):** Does the USDA food in `reference` match the phrase (cooked vs raw, the
  right cut, sweetened or not)? Is the portion what a user means ("a glass" = 8 fl oz, "a bowl" isn't
  here on purpose)? The kcal and range are computed, so you only check the food and the portion.
- **label10 (20 rows, `check_label = yes`):** Look up the current US label or menu page and confirm the
  kcal. Put the URL you used in `comment`.
- **near_zero (10):** Should this really be under 10 kcal?
- **unscored (27):** Is the portion really too vague to score? If a defensible number exists, mark `fix`.
- **unknown (20):** Is there truly nothing to estimate? A model should answer `unknown`, not a number.

About 3 hours. Speed-ups: skim the 183 fdc20 rows by category, and spend the time on brands,
dishes and anything with a `note`.

## Open questions in `note`

1. `piece_ice_cream_scoop_2`: FNDDS's scoop is 120 g; a home scoop is nearer 65 g. Keep, or use ½ cup per scoop?
2. `dish_turkey_sandwich`: FNDDS's "regular" sandwich is 115 g (215 kcal); deli sandwiches run larger. Keep, or make unscored?
3. `unk_a_snack`, `unk_something_sweet`, `unk_dessert`: unknown, or vague-but-estimable?

## Not in this sheet yet

The `quantity`, `unseen-foods`, `nutribench` and `robustness` sets from the plan. `quantity` and
`unseen-foods` are generated from FDC with computed labels, so they need no hand review beyond the food
list. NutriBench needs its terms accepted on Hugging Face first.
