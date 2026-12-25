# R3: selector training data (2026-12-04)

Step R3 of the [December 4 revision](../../../docs/archive/nutrition-model-v2-plan.md#revision-december-4-the-model-picks-code-computes).
It builds training data for the select step: the zero-shot select prompt with the real retriever's
candidates, and a code-made answer. No model wrote any label, and it cost $0.

```bash
python -m data.make_selector    # data/build/selector-v1/{train,val}.jsonl + stats.json
```

## Why the plan's recipe needed a second kind of example

The plan said to take train-v0.2 specs (phrase, gold food, gold portion), retrieve candidates, make
sure the gold food is among them, and remove it in about 10% of examples for "none".

R2b showed what selection gets wrong, and that recipe alone wouldn't teach it:
- Train-v0.2 phrases name the exact FDC food the way the template wrote it ("3 slices of sandwich
  steak beef"), so the gold food is usually the retriever's top match.
- The R2b misses are generic mentions: "salmon", "lentils", "chicken thigh". Many entries match, and
  the untuned models pick FNDDS "NFS" or "NS as to …" entries that average in added fat or skin.

So R3 has three kinds of example:

| Kind | Mention | Answer |
| --- | --- | --- |
| specific | The spec's own phrase, read by the rule parser ("sandwich steak beef", 3, slice) | The spec's food and portion. If the retriever misses the food, it replaces a random candidate (32 times). |
| generic | The same food said plainly: its naming segment, sometimes with its cooking word ("tilapia", "baked salmon") | `pipeline.preference.preferred` over the retrieved candidates |
| none | A specific or generic question with every candidate named like the mention removed, refilled from retriever ranks 9–100 | `{"pick": "none"}` |

## The label policy for generic mentions (`pipeline/preference.py`)

The policy is written as code so it can be reviewed and tested:
- **Who competes:** only candidates that contain every word of the mention, with one of those words
  in the naming segment ("Fish, salmon, …" → salmon). If none qualify, there's no label and the
  example is skipped.
- **The strongest penalty** (3 points each) goes to words the user didn't say that make it a
  different food: "honey" roasted almonds, "meatless" chicken, ice cream "sandwich".
  - Preparation words, "NFS" phrasing, FDC bookkeeping and "no …" or "without …" phrases are neutral.
  - Anything the user did say is never penalized: "fried chicken" may pick a fried entry.
- **Smaller penalties:**
  - processed forms (dried, powdered, puffed, instant, diet versions): 3 points;
  - added fat, sauce, sugar or breading: 2 points;
  - "NFS" or "NS as to …": 1.5 points. That's a tie-breaker, because the alternative is often a
    variety the user didn't name.
- **Plus** for "no added fat", "without salt", "meat only", "drained" or "unsweetened".
- **Raw or cooked:**
  - Foods usually eaten cooked (SR Legacy and Foundation groups for poultry, meat, fish, legumes and
    grains; FNDDS WWEIA meats, seafood and beans) lose points for "raw" and gain for a cooking word.
  - Fruit gains for "raw".
- **Small plus** for lab-analyzed SR Legacy or Foundation entries over FNDDS survey recipes.
- **Ties** go to the retriever's order.

How the policy was developed. Dev was looked at, which the record should say:
1. **v1** lost to plain retriever top 1 on the 99 dev retrieval mentions (60 against 67). It picked
   "Ham, honey" for "honey" and "Vinegar, red wine" for "red wine".
2. **v2** fixed those structural bugs (naming segment, processed forms, tie order) and reached 68.
3. **A spot check of v2's generic training labels** showed that about half of its overrides of top 1
   picked a different food ("almonds" → honey roasted, "chicken" → meatless, "bagel" → whole grain
   white). That led to the unsaid-word penalty and the every-word rule.
4. **Dev then exposed one factual error:** FNDDS eggs, nuts and soy were counted as "eaten cooked".
   It was corrected in the WWEIA ranges.
5. **A fresh spot check of the training labels** found three more bugs, which were fixed:
   - Two "NS as to" phrases were penalized twice, so "chicken" picked "Chicken, meatless".
   - "Meat" was a neutral word, so "egg white omelet" picked "…with meat".
   - Colour words became mentions ("white").

**Final, as a standalone picker on dev: 68 of 99, against 67 for top 1.**
- **Wins:** apple, orange, shrimp, sweet potato, tofu, chicken thigh and breast, oatmeal.
- **Losses:** mostly alias and brand mentions where no candidate contains the user's words, so the
  policy returns no answer (latte, americano, McNuggets, coke).

Generic training mentions are built from FDC's own words, so they never hit that case.

**Label quality.** In the final spot check of 40 random generic overrides of top 1 (932 in train):
- About 29 are right.
- About 5 are debatable: heavy cream or half-and-half, canned or raw turnip greens, frozen melon.
- About 6 are wrong. "caesar salad" → Caesar dressing, "chicken leg" → mock chicken legs, "pizza" →
  dessert pizza, "fennel" → fennel seed.

The wrong ones show a limit of scoring by words: FDC's specific names ("Chicken leg, drumstick and
thigh") carry extra words, so they lose to a short, different food. Overrides are 23% of generic
examples, so roughly 4–5% of generic labels are wrong and a similar share is debatable. Iteration
stopped here; a curated preferred-entry table would do better.

## Portions

- **Weights and volumes** get `"portion": null`, because code converts them.
- **Counts and household units** get the letter of the gold portion among the portions shown, in
  `rank_portions` order:
  - for specific examples, the spec's own portion, matched by unit and grams;
  - for generic examples, a listed portion that names the unit, or with no unit, the rule portion.
- **An example whose portion can't be labelled is dropped,** not given a guessed number: 15
  specific and 116 generic in train.

## The data

| | Train | Val |
| --- | --- | --- |
| Examples | 9,906 | 282 |
| specific / generic / none | 5,277 / 3,982 / 647 | 84 / 176 / 22 |
| Gold rank 1 / 2 / 3–8 | 7,247 / 1,012 / 1,000 | 204 / 23 / 33 |
| Portion letter / null | 3,360 / 5,899 | 107 / 153 |
| Distinct gold foods | 3,545 | 194 |

Shaping choices (`CONFIG` in `data/make_selector.py`):
- **Rank 1:** only 40% of specific examples whose gold food is already rank 1 are kept (6,255
  dropped), so the model doesn't learn "always pick 1".
- **Generic mentions** are capped at 4 examples each, since "coffee" or "chicken" would otherwise
  repeat hundreds of times.
- **"None"** examples are 6.5% of train. 255 backfills couldn't find 8 candidates not named like
  the mention, even at depth 100.
- **Multi-food and unknown specs** are skipped, because the select step sees one food at a time.
  So are specs where the rule parse disagrees with the spec's quantity (637).

Train SHA-256 `441e6cce…`. Val SHA-256 `ec5f1f2a…`. Both are recorded in full in
`data/build/selector-v1/stats.json`, with every skip count.

## Leakage

- **Held-out foods:** specs come from train-v0.2's train and val splits, so the 18% held-out foods
  are never a gold food. 165 generic answers that landed on a held-out food were dropped.
- **Eval phrases:** each question ("qty unit mention") goes through the same near-duplicate test as
  `data.make_examples` against all eval phrases. 19 train and 1 val examples were dropped.
- **Shared mentions:** about half the eval mentions also occur as training mentions, because they
  are common foods: 43 of 91 dev mentions (192 train rows), and 55 of 139 test mentions (237 rows).
  - Examples are banana, egg, apple, chicken thigh and baked potato.
  - Their labels come from the specs or the policy, never from eval references, and excluding
    common foods would remove what users log most.
  - R5 should report test results split by "mention seen in selector training" against unseen.
- **The policy saw dev,** as described above. The test set is still unseen by the policy, the
  prompts and the catalog fixes.

## Next: R4

- The R2b target is Gemini-as-selector's dev pick rate given retrieval, 88%. Untuned Qwen-4B gets
  78%.
- The selector prompt is zero-shot in training (system prompt + one question), so R4 evaluates the
  fine-tuned model zero-shot through `eval.pipeline_run`. That needs a no-few-shot option and the
  model alias.
- `train/sft_modal.py` builds its prompts from a phrase and its target. It needs to accept rows
  that already carry `prompt` and `completion`.
- The plan is a pilot on 1k examples (about $0.15), then the full 9.9k.
