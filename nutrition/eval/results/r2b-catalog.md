# R2b: catalog, portion and prompt fixes (2026-12-04)

A follow-up to [R2](r2-pipeline.md). R2 found that most remaining misses came from how the pipeline
uses USDA data, not from the selector model, so R2b fixes those before any LoRA training (R4). The
same harness and the same 88 kcal-scored `phrases-dev` phrases are used. The parse prompt is
unchanged, so parse replies came from cache; every select prompt changed and was called again.

```bash
python -m pipeline.catalog                       # builds data/build/catalog-r2b-2.jsonl
python -m eval.pipeline_run --arm rules --set dev
python -m eval.pipeline_run --arm vllm:qwen3.5-4b --set dev
python -m eval.pipeline_run --arm vllm:gemma-4-e2b --set dev
python -m eval.pipeline_run --arm gemini --set dev
python -m eval.score --set dev --pred eval/results/predictions/pipeline-r2__<arm>__dev.jsonl \
    --pred eval/results/predictions/pipeline__<arm>__dev.jsonl
```

R2's outputs are kept as `pipeline-r2__*`. The new ones carry `"catalog": "r2b-2"` and
`"prompt_version": "r2-p2"` in their `.meta.json`.

**Caveat:** every fix below was chosen after reading R2's dev misses. They are general rules, not
per-phrase patches, but dev is now optimistic for the pipeline. The test set (R5) is the honest number.

## What changed

1. **Catalog portions** (`pipeline/catalog.py`, `CATALOG_VERSION = "r2b-2"`):
   - **Odd portions are dropped:** "snack-size", "crust not eaten" and "NLEA serving". R2's
     de-duplication kept the first portion of each unit, so "1 slice, snack-size" (9 g) stood in for
     bread's regular slice.
   - **Size variants of one unit are kept:** for example, Gatorade's four bottles (12, 16.9, 20 and
     32 fl oz). Only exact repeats are dropped.
   - **Labels with an inline size are read.** `data.foods.parse_portion` rejects any unit with a
     digit in it, which dropped about 400 USDA labels. Now:
     - "1 serving 1/2 cup" becomes a cup measure.
     - "1 can 8.4 fl oz" becomes a can, plus a fl oz measure that gives the food its density.
     - "1 item 4 oz" becomes an item.
   - 11,754 of 12,701 foods now have a portion, against 11,824 in R2. Dropping a lone "NLEA serving"
     left 131 foods without one, and the inline sizes gave 61 back.
   - R1 retrieval doesn't change (97/99 in the top 8), because the foods and their text are the same.
2. **Portion ranking** (`compute.rank_portions`). The selector sees up to 6 portions, now ranked
   for the user's unit:
   1. the user's own word;
   2. the same unit;
   3. the same last word or size word;
   4. with no unit, a medium or regular size, then a portion named by the mention ("cherry" for
      "cherry tomatoes").

   Ties keep USDA's order but put medium or regular first. The rule arm's `rule_portion` uses the
   same ranking. Two bugs are fixed:
   - "glass" no longer turns into "cup" when the food lists its own glass.
   - A volume unit with no volume portion ("a yogurt cup") falls back to a container instead of
     returning nothing.
3. **Household defaults** (`compute.household_grams`). These apply ahead of the selector's portion:
   - a glass of wine is 5 fl oz, a can or bottle of beer is 12 fl oz, and a shot of spirits is
     1.5 fl oz (standard drinks, Dietary Guidelines for Americans 2020–2025);
   - a bottle of soda or sports drink is 20 fl oz, and a can is 12 fl oz.

   Grams come from the food's own USDA density. A product that lists exactly one size-labelled
   portion of the unit ("1 can 8.4 fl oz" for Red Bull) keeps its own size.
4. **Select prompt `r2-p2`** (`pipeline/prompts.py`):
   - **Food choice:** "prefer NFS" became "prefer the plainest matching entry", meaning raw or no
     added fat, meat without skin, and unflavored. It avoids "NFS" and "NS as to" entries when a
     plainer one is listed.
   - **No unit:** a count with no unit means one whole item as usually eaten or sold (a whole roll,
     one container, one frozen meal). If only a piece is listed, the model estimates grams.
   - **Labels:** portions are shown with USDA's label ("1 bottle (20 fl oz) = 620 g").

**Not done: one preferred entry per food.** Grouping near-duplicates by their surface name turned out
far too coarse. For example, "whole egg" covers raw, fried, dried and pickled eggs. Choosing between
FNDDS "Apple, raw" (61 kcal/100 g) and SR Legacy "Apples, raw, with skin" (52) needs a curated table,
so the apple and baked-potato misses remain.

## Results

End to end, kcal in range on the 88 scored dev phrases:

| Arm | R2 | **R2b** [95% CI] | R2b MAE | R2b with Gemini fallback | R2 → R2b, paired |
| --- | --- | --- | --- | --- | --- |
| Pipeline, rules only | 56.8% | **64.8%** [54.4, 73.9] | 61.6 | 68.2% | 7 vs 0, p = 0.016 |
| Pipeline, Gemma 4 E2B untuned | 69.3% | **76.1%** [66.3, 83.8] | 49.6 | 77.3% | 8 vs 2, p = 0.11 |
| Pipeline, Qwen3.5-4B untuned | 71.6% | **75.0%** [65.0, 82.9] | 26.6 | 78.4% | 7 vs 4, p = 0.55 |
| Pipeline, Gemini as parser and selector | 75.0% | **83.0%** [73.8, 89.4] | 17.9 | 84.1% | 7 vs 0, p = 0.016 |

"7 vs 0" counts the rows R2b got in range that R2 missed, then the reverse.

For comparison, the direct baselines from R2 are:
- v1: 54.5%.
- Gemma and Qwen-4B answering directly with few-shot prompts: 64.8% each.
- Gemini answering directly: 90.9%.

Gemma's MAE has a wide CI (21–95), driven by a few large misses such as a whole pizza for one slice.

Paired on the same 88 phrases (McNemar):

| Comparison | Difference [95% CI] | Rows each side wins | p |
| --- | --- | --- | --- |
| Qwen pipeline vs v1 | +20.5 [+6.8, +33.0] | 28 vs 10 | **0.005** |
| Gemma pipeline vs v1 | +21.6 [+8.0, +35.2] | 31 vs 12 | **0.005** |
| Rules pipeline vs v1 | +10.2 [−3.4, +23.9] | 23 vs 14 | 0.19 |
| Qwen pipeline vs Qwen direct | +10.2 [−3.4, +23.9] | 24 vs 15 | 0.20 |
| Gemma pipeline vs Gemma direct | +11.4 [−1.1, +23.9] | 22 vs 12 | 0.12 |
| Gemini pipeline vs Qwen pipeline | +8.0 [+3.4, +13.6] | 7 vs 0 | **0.016** |
| Gemma pipeline vs Qwen pipeline | +1.1 [−5.7, +9.1] | 6 vs 5 | 1.0 |
| Gemini pipeline vs Gemini direct | −8.0 [−17.0, +1.1] | 5 vs 12 | 0.14 |

### Per stage

| Arm | Pick | Pick, given retrieved | Grams (on acceptable picks) | End to end |
| --- | --- | --- | --- | --- |
| rules | 65/99 | 65/94 = 69% | 46/58 = 79% (R2: 71%) | 57/88 |
| Gemma 4 E2B | 72/99 | 72/94 = 77% | 51/65 = 78% | 67/88 |
| Qwen3.5-4B | 74/99 | 74/95 = 78% | 56/66 = 85% (R2: 78%) | 66/88 |
| Gemini | 84/99 | 84/95 = **88%** (R2: 84%) | 64/76 = 84% | 73/88 |

Misses by first failing stage:

| Arm | Pick | Grams | Brand label ≠ USDA | Unresolved | Retrieval | Status or count |
| --- | --- | --- | --- | --- | --- | --- |
| rules | 18 | 5 | 3 | 4 | 0 | 1 |
| Gemma 4 E2B | 12 | 4 | 2 | 1 | 1 | 1 |
| Qwen3.5-4B | 10 | 4 | 2 | 4 | 1 | 1 |
| Gemini | 6 | 4 | 3 | 1 | 0 | 1 |

## What this says

1. **The fixes help every arm.**
   - The paired gains are significant for the rules arm and for Gemini (7 rows gained, none lost,
     p = 0.016 each).
   - The grams stage improved for the rules arm and for Qwen: the regular bread slice, the
     cherry-tomato portion, the wine glass and the 20 fl oz bottle.
2. **The pipeline now clearly beats v1 with no training.** Untuned Qwen-4B and Gemma pipelines
   are about 21 points above v1 (p = 0.005 each).
3. **The selector gap reopened, and it is in food choice.**
   - Gemini as the selector is now 8 points above Qwen, winning 7 rows and losing none (p = 0.016).
   - Given a retrieved acceptable food, Gemini picks one 88% of the time, against 78% for Qwen and
     77% for Gemma.
   - Gemini follows the new "plainest entry" rule. The small models mostly don't: Qwen still picks
     "Fish, salmon, NFS", "Chicken thigh, NS as to cooking method, skin eaten" and "Lentils, NFS".
     It also says "none" on foods that were retrieved (Caesar salad, americano) and takes raw corn
     for an ear of corn.
   - Some of Qwen's churn (4 rows lost) is prompt sensitivity, not the fixes themselves.
4. **Gemini's pipeline is now within 8 points of Gemini answering directly (p = 0.14), with every
   number traced to USDA.** The remaining gap is shared by every arm:
   - FNDDS against SR Legacy near-duplicates (apple, baked potato);
   - USDA portion sizes (a 1 oz cheddar slice, a California roll listed only by the piece);
   - brand labels (McNuggets, Gatorade, Chobani).

## Decision for R3–R4

R2 said a LoRA selector could not close a gap that Gemini itself doesn't close. After R2b, Gemini
*does* close one: 7 rows over Qwen, almost all of them food choice among retrieved candidates, which
is exactly what selector training data teaches. So R3 (selector data) and R4 (a LoRA selector on
Qwen3.5-4B or Gemma 4 E2B) are now justified. The target is Gemini-as-selector's dev pick rate, 88%
given retrieval, without fitting dev:
- Selector examples come from `data/foods.py` foods and the real retriever's candidates, never from
  eval phrases.
- They teach the plainest-entry rule, portion choice and "none".
- They are weighted to common foods.

The curated preferred-entry table (apple, potato) and brand labels are separate data work. They
help every arm and can run in parallel.

## Cost

- **Modal:** about $0.15, for three select batches on L4 (Qwen twice, since the first ran before
  the inline-size catalog fix, and Gemma once) plus the model loads. R2b's total is well under the
  $2 limit.
- **Gemini:** about 210 free-tier calls over two runs. One failed and wasn't retried; the second run
  had no failures.
