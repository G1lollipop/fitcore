# R6.5: the sealed R6 sets, run once (2026-12-10/11)

Pre-registered in [r6-5-preregistration.md](r6-5-preregistration.md) before any prediction on these
sets; its SHA-256 and the report script's were recorded before the first run and checked again
before scoring (both unchanged). Full output: [r6-5-report.txt](r6-5-report.txt), from
`python -m eval.r65_report`.

**P6** = untuned Gemma 4 E4B parsing and selecting (few-shot, r2-p2), hybrid retrieval, grams and
macros computed in code (pipeline r6.4), with Quick Log's Gemini fallback. No fine-tuning.

## Criteria (phrases-v2: 174 phrases, 156 scored; quantity-v2: 40 foods)

| # | Criterion | Result | |
| --- | --- | --- | --- |
| 1 | P6 better than v1 (CI excludes 0) | **+48.1 pts** [+39.1, +57.1]; P6 won 82, v1 won 7 | **met** |
| 2 | P6 − Gemini direct, CI low end above −10 | **+8.3 pts** [+0.6, +16.0]; 26 vs 13, McNemar p = 0.053 | **met** |
| 3 | ≥ 90% of foods scale with the count (P6 alone) | **38 of 40 = 95.0%** | **met** |

**Secondary (pre-registered):** P6 against R5's candidate selector (Gemma 4 E2B LoRA) under the same
pipeline, both with fallback: **+10.9 pts** [+3.8, +17.9], 25 vs 8, McNemar p = 0.005.

## All arms (descriptive)

| Arm | In range [95% CI] | kcal MAE |
| --- | --- | --- |
| **P6** (pre-registered) | **136/156 = 87.2%** [81.0, 91.5] | 16.8 |
| P6 alone (no fallback) | 133/156 = 85.3% [78.8, 90.0] | 16.8 |
| Gemini as the selector + fallback | 137/156 = 87.8% [81.8, 92.1] | 14.6 |
| Gemini as the selector | 132/156 = 84.6% [78.1, 89.4] | 13.3 |
| Gemini 3.5 Flash-Lite direct | 123/156 = 78.8% [71.8, 84.5] | 32.5 |
| R5 selector + fallback, pipeline r6.4 | 119/156 = 76.3% [69.0, 82.3] | 105.5 |
| rules (no model) | 106/156 = 67.9% [60.3, 74.8] | 615.5 |
| R5 selector alone | 92/156 = 59.0% [51.1, 66.4] | 125.0 |
| v1 (production) | 61/156 = 39.1% [31.8, 46.9] | 69.8 |

- **Fallback:** P6 handed only 3 of 174 phrases to Gemini (all 3 in range), so P6's result is its
  own; alone it is 85.3%.
- **Unknown handling:** recall 12/12; 2 of 162 food phrases wrongly called unknown.
- **Seen and unseen mentions** (relative to R5's training data): P6 alone 95.2% seen, 81.6% unseen;
  R5's LoRA 83.3% and **50.0%**. R5's weakness on new phrasing reproduces on fresh data; the
  untuned larger model doesn't have it.
- **Per category:** P6 leads Gemini direct on size (12/12 vs 8/12), dish (13/16 vs 6/16) and
  supplement; Gemini leads on brand (15/17 vs 12/17).

## Caveat: the set favors a catalog-based pipeline more than the dev set did

The references in both phrase sets are USDA entries, and the pipeline retrieves from the same
catalog; Gemini direct answers from its own knowledge. On phrases-v2, P6 picked exactly the
reference's entry for **86 of 156** scored phrases (55%), against 51 of 138 (37%) on the R6 dev set.

| phrases-v2, scored | n | P6 | Gemini direct |
| --- | --- | --- | --- |
| P6 picked the reference's own entry | 86 | 96.5% | 73.3% |
| P6 picked another entry | 70 | **75.7%** | **85.7%** |

So P6's lead over Gemini comes from phrases where matching the right USDA entry decides the answer;
where it doesn't land on that entry, Gemini direct does better. This also explains why P6 rose from
79.0% on dev to 87.2% here, while Gemini direct went from 82.6% to 78.8%. phrases-v2 was drafted in
this project (first pass by Claude, owner spot-check), like phrases-v1, with more USDA size and
restaurant entries; the shift toward them was not intended, but it was not checked before freezing.

**What the result supports:** on phrases whose correct answer is a specific USDA entry and portion,
the untuned E4B pipeline is far better than v1 and at least as good as Gemini direct. It does not
show that P6 is more accurate than Gemini on food logging in general: on R6 dev it trailed Gemini
direct by 3.6 points, and on phrases-v2 rows outside the catalog match it trails by 10.

## Known issues (not fixed for this report)

- **quantity-v2 failures:** glazed donut, where counts 2–4 come out at 0.71× n × the 1-donut
  estimate (the count path takes a different portion than "1 glazed donut"); and Oreo, where the
  selector answers "none" at every quantity.
- Gemini direct's first run hit the daily free quota on 7 phrases; they were re-run after the reset
  with the same command, as pre-registered. Gemini as the selector likewise needed one re-run for 4
  failed calls.
- The batch timings of the phrases-v2 runs were overwritten when the fallback files were
  regenerated from cache; cost is estimated.

## Cost

About $0.35 of Modal (E4B on phrases-v2 and quantity-v2, R5's E2B selector, the v1 endpoint);
Gemini on the free tier. R6 in total: about $2.2.
