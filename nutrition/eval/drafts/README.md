# Reviewing the phrase sets (before freezing)

The second round of phrases, for R6, has [its own notes](./v2/README.md).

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

## Review mode: author first pass, owner spot-check (chosen 2026-12-03)

Claude did a first pass over all 279 rows on 2026-12-03 and filled `decision` (278 `ok`, 1 `drop`).
Every `comment` starts with `first pass: claude`. In that pass:

- 17 references were fixed in `eval/specs/phrases.py` (comments starting `FIXED`): for example
  hot dogs are now in buns, the 5 oz tuna can drains to 113 g, the cheeseburger and burritos are
  unscored, and the pork chop and chicken pieces use FNDDS sizes.
- All 20 brand labels were checked online; each URL is in `comment`. All are within 10% of today's value.
- `unk_something_sweet` is dropped; `unk_a_snack` and `unk_dessert` stay `unknown` (meal occasions, like "lunch").

**Owner spot-check (done 2026-12-03):** the owner reviewed the 47 `CHECK` rows. 34 were confirmed as they
stood. 13 were changed as the owner suggested: 11 now take a range across two readings of the phrase (for
example grapes, soup and pizza crusts) and two became unscored (a large bag of chips, a bar of dark
chocolate). Each changed row's `note` starts with "Owner review". `phrases-v1` was then frozen: 112 dev and
166 test phrases (`unk_something_sweet` dropped), with hashes in `eval/sets/MANIFEST`. Write-ups say
"references reviewed by the author, with an owner spot-check of 47 rows".

## Not in this sheet

The `quantity`, `unseen-foods`, `nutribench` and `robustness` sets from the plan. Only `quantity` was
built later. `quantity` and
`unseen-foods` are generated from FDC with computed labels, so they need no hand review beyond the food
list. NutriBench needs its terms accepted on Hugging Face first.
