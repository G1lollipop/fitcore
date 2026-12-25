# R2: the untuned pipeline (2026-12-04)

Step R2 of the [December 4 revision](../../../docs/archive/nutrition-model-v2-plan.md#revision-december-4-the-model-picks-code-computes):
parse, then retrieve, select and compute, with no fine-tuning. Every arm uses the R1 retriever (top 8)
and computes grams and macros in code from USDA. Scored on `phrases-dev` (88 kcal-scored phrases) and
its retrieval set.

```bash
python -m eval.pipeline_run --arm rules --set dev
python -m eval.pipeline_run --arm gemini --set dev
python -m eval.pipeline_run --arm vllm:gemma-4-e2b --set dev
python -m eval.pipeline_run --arm vllm:qwen3.5-4b --set dev
python -m eval.pipeline_score --misses eval/results/predictions/pipeline__*__dev.trace.jsonl
python -m eval.score --set dev --pred <direct baseline> --pred <pipeline arm>
```

## What was built

- `pipeline/compute.py`: grams from a weight; from a volume through the food's own USDA volume portion
  (density from USDA, never guessed); from a household portion × quantity; or from the selector's
  per-unit estimate. A drink's "oz" is read as fluid ounces. A small unit synonym map covers cases
  like "glass" → cup and "pieces" → piece.
- `pipeline/prompts.py` (`r2-p1`): few-shot parse and select prompts.
  - The examples use foods in no eval set: kiwis, maple syrup, pork tenderloin, green beans, sour
    cream, and an acai bowl as the "none" case.
  - Select examples are shown with the real retriever's candidates.
  - Each candidate is shown with up to 6 portions.
- `pipeline/llm.py`: batch clients with a reply cache. Gemini runs one call at a time; vLLM runs one
  batch on Modal through the Phase 2 app.
- `eval/pipeline_run.py`: three kinds of arm.
  - `rules`: no model. Rule parse, the retriever's top food, and a rule portion.
  - `gemini`: Gemini does the parse and the select.
  - `vllm:<model>`: an untuned open model does the parse and the select.
- `eval/pipeline_score.py`: per-stage scores, plus the first failing stage for each miss.

**One change after the first look at dev.** Untuned Gemma often named the food but gave no portion for
plain counts ("2 bananas" → `"portion": null`), so 35 foods ended with no weight. Now, when the selector
gives neither a portion nor a weight, code uses the rule arm's portion for the chosen food.
- Model replies are cached, so every arm was recomputed from the same replies.
- For Gemma, this moved the result from 55.7% to 69.3%.

## Results

End to end, kcal in range on the 88 scored dev phrases:

| Arm | In range [95% CI] | MAE | With Gemini fallback |
| --- | --- | --- | --- |
| v1 (production, direct) | 48 = 54.5% [44.2, 64.5] | 40.3 | |
| Gemma 4 E2B, direct few-shot (B2) | 57 = 64.8% [54.4, 73.9] | 39.7 | |
| Qwen3.5-4B, direct few-shot | 57 = 64.8% [54.4, 73.9] | 33.3 | |
| Gemini 3.5 Flash-Lite, direct | 80 = 90.9% [83.1, 95.3] | 11.2 | |
| **Pipeline, rules only (no model)** | 50 = 56.8% [46.4, 66.7] | 68.4 | 63.6% |
| **Pipeline, Gemma 4 E2B untuned** | 61 = 69.3% [59.0, 78.0] | 51.9 | 71.6% |
| **Pipeline, Qwen3.5-4B untuned** | 63 = 71.6% [61.4, 80.0] | 34.9 | 72.7% |
| **Pipeline, Gemini as parser and selector** | 66 = 75.0% [65.0, 82.9] | 21.9 | 77.3% |

The "with Gemini fallback" column is what Quick Log would show. A phrase with a food the pipeline
couldn't resolve ("none", or no weight) keeps Gemini's own estimate.

Paired on the same 88 phrases (McNemar):

| Comparison | Difference [95% CI] | Rows each side wins | p |
| --- | --- | --- | --- |
| Qwen pipeline vs v1 | +17.0 [+3.4, +29.5] | 26 vs 11 | **0.020** |
| Qwen pipeline vs rules pipeline | +14.8 [+5.7, +22.7] | 15 vs 2 | **0.002** |
| Gemma pipeline vs rules pipeline | +12.5 [+3.4, +21.6] | 14 vs 3 | **0.013** |
| Qwen pipeline vs Qwen direct | +6.8 [−6.8, +20.5] | 21 vs 15 | 0.41 |
| Gemma pipeline vs Gemma direct | +4.5 [−8.0, +17.0] | 19 vs 15 | 0.61 |
| Gemini pipeline vs Qwen pipeline | +3.4 [−1.1, +9.1] | 4 vs 1 | 0.38 |
| Gemini pipeline vs Gemini direct | −15.9 [−26.1, −5.7] | 4 vs 18 | **0.004** |

### Per stage

Each stage is scored on the rows where it is defined; see the `eval/pipeline_score.py` docstring.
- **Parse:** the right number of foods, plus the quantity on one-food rows. Gold is the rule parse,
  hand-checked on dev, so the rule arm's parse score is optimistic.
- **Grams:** within 10% of the reference grams, on foods whose pick was acceptable.

| Arm | Status | Parse | Retrieve | Pick | Pick, given retrieved | Grams | End to end |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rules | 112/112 | 93/96 | 94/99 | 65/99 | 65/94 = 69% | 41/58 = 71% | 50/88 |
| Gemma 4 E2B | 109/112 | 94/96 | 94/99 | 74/99 | 74/94 = 79% | 49/67 = 73% | 61/88 |
| Qwen3.5-4B | 112/112 | 93/96 | 95/99 | 76/99 | 76/95 = 80% | 53/68 = 78% | 63/88 |
| Gemini | 112/112 | 95/96 | 95/99 | 80/99 | 80/95 = 84% | 56/72 = 78% | 66/88 |

Misses by first failing stage:

| Arm | Pick | Grams | Brand label ≠ USDA | Unresolved | Retrieval | Status or count |
| --- | --- | --- | --- | --- | --- | --- |
| rules | 18 | 9 | 3 | 7 | 0 | 1 |
| Gemma 4 E2B | 11 | 10 | 1 | 3 | 1 | 1 |
| Qwen3.5-4B | 11 | 9 | 2 | 1 | 1 | 1 |
| Gemini | 9 | 8 | 3 | 1 | 0 | 1 |

## What this says

1. **Grounding works without any fine-tuning.**
   - Untuned Qwen3.5-4B in the pipeline beats v1 by 17 points (p = 0.02).
   - Both open models beat their own direct answers by 5–7 points (within the CI).
   - Every number now traces back to a USDA entry and a gram weight.
2. **The selector model is no longer the bottleneck.**
   - Gemini as the selector is only 3 points above Qwen-4B (p = 0.38).
   - The pipeline with Gemini as the selector loses to Gemini answering directly by 16 points.
   - So most of what's left is how the pipeline uses USDA, not model quality. A LoRA selector (R4)
     can't close a gap that Gemini itself doesn't close.
3. **What does go wrong is specific and fixable in code or data**:
   - **Generic survey entries carry recipe assumptions.** FNDDS "NFS" and "NS as to …" entries
     include typical added fat or skin. Examples:
     - "Fish, salmon, baked or broiled": 274 kcal/100 g, against 182 for plain baked salmon.
     - "Lentils, NFS": 166 against 116.
     - "Chicken thigh, NS as to cooking method": 226 against 179.
     - "Soup, chicken noodle": 53 against 24 for canned.

     The select prompt *tells* the model to prefer "NFS" entries. That rule is wrong for USDA data:
     it should prefer plain entries with no added fat unless the user says otherwise.
   - **Two "Apple, raw" entries differ by 17%.** FNDDS has 61 kcal/100 g, SR Legacy 52. Either is a
     fair pick, but the sizes land the small and large apple out of range. Near-duplicates need one
     preferred entry per food, which is the curated-table idea in the plan.
   - **USDA portions differ from what people mean.**
     - A "glass" of wine is 240 g in FNDDS, against a 5 fl oz serving.
     - A sports-drink "bottle" is 12 fl oz, against 20.
     - "A california roll" was taken as "1 piece".
     - "1 slice, snack-size" for bread was listed before the regular slice.
     - "1/3 cup oats" landed on an entry whose cup weighs 156 g.

     Portion ordering, a household-default list (a roll is 8 pieces, a glass of wine is 5 fl oz) and
     dropping odd portions are code and data fixes.
   - **Brand items:** USDA's McNuggets and Gatorade entries don't match current labels. The selector
     picked the right food, and only a brand table would fix the number.

## Decision for R3–R4

The plan says to train a LoRA selector (R4) only if R2 leaves a gap the data can close. R2 shows the
gap is mostly in the catalog, the portions and one prompt rule, which apply to every selector. Before
any training, the plan is an **R2b** pass, measured on dev with the same harness:
- Prefer plain entries over survey entries with added fat.
- Keep one preferred entry per food among near-duplicates.
- Order portions so the regular size comes first, and drop odd portions.
- Add a short household-default list.

Then rerun Qwen-4B (about $0.10) and decide on R4 from that result.

## Cost and latency

- **Open-model runs:** each arm ran two Modal L4 batches (parse, then select). Most of the time is
  model load.
  - Gemma: 164 s load + 4 s generation for the parse batch, and 41 s + 5 s for the select batch.
  - Both models together came to about $0.15.
- **Gemini:** about 220 free-tier calls. Some 429/503 retries happened, and one call needed a rerun.
- **Speed is not measured yet.** Batched generation was about 40–50 ms per item for Gemma, but that's
  not served latency. Phase 5 measures that.
