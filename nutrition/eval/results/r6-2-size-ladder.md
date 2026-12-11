# R6.2: untuned size ladder (December 10)

**Question:** before fine-tuning again, which selector size is worth it? Untuned, few-shot (prompt
`r2-p2`), on the R6 dev set: `phrases-test` v1, 166 phrases, 138 scored. That set was used once, as
R5's test; R6 now tunes on it, and `phrases-v2` / `quantity-v2` stay sealed for R6.5.

**Setup.** Pipeline `r6.0` (R6.0 fixes), catalog `r3`, retriever top 8, code computes grams and
macros. Each model parses and selects. vLLM 0.34.0, greedy, pinned revisions
(`serve/bakeoff_modal.py`). Gemma 4 E2B and Qwen3.5-4B ran on an L4 as before; Gemma 4 E4B (8.0B
parameters with its per-layer embeddings) and Qwen3.5-9B (9.7B) on an L40S, since their bf16
weights leave an L4 no room. Gemini 3.5 Flash-Lite as the selector is the reference.

```bash
python -m eval.pipeline_run --arm vllm:gemma-4-e4b --set test --tag r6   # likewise for each arm
```

Outputs: `eval/results/predictions/pipeline-r6__<arm>__test*.jsonl`. R5's files are untouched.

## Results: kcal in range (of 138 scored phrases, Wilson 95% CI)

| Selector | Alone | With Gemini fallback | R5 pipeline, alone | Params |
| --- | --- | --- | --- | --- |
| rules (no model) | 81 = 58.7% [50.4, 66.6] | 81 = 58.7% | 74 = 53.6% | – |
| Gemma 4 E2B | 92 = 66.7% [58.4, 74.0] | 95 = 68.8% | 88 = 63.8% | 5.1B |
| Qwen3.5-4B | 95 = 68.8% [60.7, 76.0] | 105 = 76.1% | 93 = 67.4% | 4.7B |
| **Gemma 4 E4B** | **104 = 75.4% [67.6, 81.8]** | **109 = 79.0%** | – | 8.0B |
| Qwen3.5-9B | 102 = 73.9% [66.0, 80.5] | 108 = 78.3% | – | 9.7B |
| Gemini as selector | 111 = 80.4% [73.0, 86.2] | 117 = 84.8% | 110 = 79.7% | – |
| Gemini direct (no pipeline) | 114 = 82.6% | | | – |

For scale: R5's fine-tuned E2B selector (`gemma4-e2b-sel-v2-full-1`, earlier pipeline) scored 78.3%
with fallback on this set. Untuned E4B on the fixed pipeline already reaches 79.0%.

## Paired comparisons (alone; paired bootstrap 95% CI, McNemar)

| B − A | Diff | CI | Discordant (A only vs B only) | p |
| --- | --- | --- | --- | --- |
| Gemma E4B − Gemma E2B | +8.7% | [+2.2, +15.2] | 5 vs 17 | 0.017 |
| Qwen 9B − Qwen 4B | +5.1% | [+0.0, +10.9] | 4 vs 11 | 0.12 |
| Gemma E4B − Qwen 4B | +6.5% | [+0.0, +13.0] | 7 vs 16 | 0.093 |
| Gemini − Qwen 9B | +6.5% | [+1.4, +11.6] | 2 vs 11 | 0.023 |
| Gemini − Gemma E4B | +5.1% | [−0.7, +11.6] | 6 vs 13 | 0.17 |

With fallback, E4B − E2B is +10.1% (3 vs 17, p = 0.003); the other gaps shrink and none is
significant except Gemini − Qwen 9B (+6.5%, p = 0.035).

## Cost and speed (one batch over the whole set, from Modal wall time at list price)

| Model | GPU | Generate (s) | Batches | Est. cost |
| --- | --- | --- | --- | --- |
| Gemma 4 E2B | L4 | 8.2 (94 new replies) | 1 | $0.05 |
| Qwen3.5-4B | L4 | 15.0 (93 new replies) | 1 | $0.06 |
| Gemma 4 E4B | L40S | 2.7 + 4.4 | 2 (parse, select) | $0.16 |
| Qwen3.5-9B | L40S | 9.6 + 10.2 | 2 | $0.18 |

Total about **$0.45**, mostly model loading (3–4 minutes per first load). E2B and 4B re-used R5's
cached parse replies, which the R6.0 fixes do not change.

## Decision

**Fine-tune Gemma 4 E4B in R6.4.** It is the most accurate open selector alone, significantly
better than its own smaller sibling, and generates about 3× faster than Qwen3.5-9B on the same GPU.
Qwen3.5-9B is not distinguishable from it (−1.4%), so the larger model buys nothing here.

Caveats:
- n = 138 scored phrases; differences under ~6 points are within noise. E4B's leads over Qwen3.5-4B
  (p = 0.09) and Qwen3.5-9B are not significant: against 9B the choice rests on speed and size.
- The R6 dev set has no per-stage labels (retrieval labels exist for the retired dev set only), so
  this table is end to end.
- With R6.0, the rules arm leaves no phrase unresolved, so its fallback column equals the alone
  column (R5's rules arm fell back on 15 phrases).
- Gemini as the selector still leads E4B by 5 points (not significant alone). Closing that gap,
  alone and on unseen phrasing, is R6.3–R6.4's job.
