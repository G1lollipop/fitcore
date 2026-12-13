# R7a: matched-prompt and fixed-parse controls (December 12)

**Question.** R6.4 compared a zero-shot (ZS) LoRA selector with a few-shot (FS) untuned base, so
the prompt and the weights changed together. R6.2 compared sizes while each model also did its own
parse. R7a adds the missing untuned arms. The parse and the candidates are held fixed, so only the
selector and its prompt differ.

**This is a dev analysis.** Every number here is on the R6 dev set (`phrases-test` v1, 166 phrases,
138 scored). R5 used that set as its test, R6.0–R6.4 tuned on it, and R7a reused it. Nothing here is
confirmatory or generalizes beyond it. No sealed set was opened.

## Setup

Everything is fixed except the selector model and its prompt:
- the parse: untuned Gemma 4 E4B's cached replies (`--parse-arm vllm:gemma-4-e4b`);
- the ordered retrieval candidates, catalog `r3`, pipeline `r6.4`, prompts `r2-p2`;
- the reply parser (`read_select`) and the scorer (`eval/score.py`);
- no Gemini fallback: plain `.jsonl` predictions only.

A run is checked to have the same parse and ordered candidates as the E4B r64 trace on all 166
phrases. vLLM 0.34.0 decodes greedily at the pinned revisions: E4B `4ecc2ba6…` on an L40S, E2B
`4adf1574…` on an L4.

```bash
python -m eval.pipeline_run --arm vllm:gemma-4-e4b --parse-arm vllm:gemma-4-e4b --zero-shot --set test --tag r7a
python -m eval.pipeline_run --arm vllm:gemma-4-e2b --parse-arm vllm:gemma-4-e4b --set test --tag r7a
python -m eval.pipeline_run --arm vllm:gemma-4-e2b --parse-arm vllm:gemma-4-e4b --zero-shot --set test --tag r7a
```

New outputs are in `eval/results/predictions/`, with `.jsonl`, `__fallback.jsonl`, `.trace.jsonl` and
`.meta.json` for each stem:
- `pipeline-r7a__vllm-gemma-4-e4b__zs__test`
- `pipeline-r7a__vllm-gemma-4-e2b__test`
- `pipeline-r7a__vllm-gemma-4-e2b__zs__test`

Reused, unchanged:
- `pipeline-r64__vllm-gemma-4-e4b__test` (E4B FS);
- `pipeline-r64__vllm-run-gemma4-e4b-sel-v4-pilot-1__zs__test`;
- `pipeline-r64__vllm-run-gemma4-e4b-sel-v5-pilot-1__zs__test`.

## Results: kcal in range, alone (n = 138, Wilson 95% CI)

| Selector (E4B parse) | Prompt | In range |
| --- | --- | --- |
| Gemma 4 E4B untuned | FS (r64) | 104 = 75.4% [67.6, 81.8] |
| Gemma 4 E4B untuned | ZS | 100 = 72.5% [64.5, 79.2] |
| Gemma 4 E2B untuned | FS | 91 = 65.9% [57.7, 73.3] |
| Gemma 4 E2B untuned | ZS | 94 = 68.1% [59.9, 75.3] |
| E4B + LoRA, selector-v4 1k (R6.4 pilot 1) | ZS (r64) | 104 = 75.4% [67.6, 81.8] |
| E4B + LoRA, selector-v5 1k (R6.4 pilot 2) | ZS (r64) | 100 = 72.5% [64.5, 79.2] |

Paired comparisons. The CI is a paired percentile bootstrap (`eval.score.compare`), and p is an
exact two-sided McNemar test.

| Role | B − A | Diff [95% CI] | A only | B only | p |
| --- | --- | --- | --- | --- | --- |
| **Adapter, matched prompt** | v4 LoRA ZS − E4B ZS | +2.9% [−2.2, +8.0] | 4 | 8 | 0.39 |
| **Size, matched prompt** | E4B FS − E2B FS | +9.4% [+3.6, +15.9] | 3 | 16 | 0.004 |
| Size, ZS | E4B ZS − E2B ZS | +4.3% [−1.4, +10.1] | 6 | 12 | 0.24 |
| Adapter, matched (v5) | v5 LoRA ZS − E4B ZS | +0.0% [−5.1, +5.1] | 6 | 6 | 1.0 |
| Prompt, E4B | E4B ZS − E4B FS | −2.9% [−7.2, +0.7] | 6 | 2 | 0.29 |
| Prompt, E2B | E2B ZS − E2B FS | +2.2% [−2.9, +8.0] | 6 | 9 | 0.61 |
| Historical (prompts differ) | v4 LoRA ZS − E4B FS | +0.0% [−5.1, +5.1] | 7 | 7 | 1.0 |
| Historical (prompts differ) | v5 LoRA ZS − E4B FS | −2.9% [−9.4, +3.6] | 12 | 8 | 0.50 |

## What this says (dev only)

- **With the prompt matched, the adapter effect is inconclusive.** v4 is +2.9 points over untuned
  E4B ZS. R6.4's 104/104 tie compared a ZS adapter with an FS base, and that comparison can neither
  show nor rule out an adapter effect.
- **The size gap is in selection, not parsing.** With E4B's parse fixed, E2B FS gets 91, against 92
  when it parsed for itself in R6.2. The gap to E4B FS is significant: +13 net, p = 0.004.
- **The size gap depends on the prompt.**
  - Without examples it shrinks to +6 net (p = 0.24): E2B gains slightly (91 → 94) and E4B loses
    slightly (104 → 100).
  - R4's +6.8-point few-shot gain on E2B (old dev set, old pipeline) did not reproduce.
- **Most of the FS size gap is in food choice.**
  - Of the 16 E4B-only phrases, about 12 are selector-addressable:
    - 9 are a different food: "Egg, white, dried", nonfat cheddar, "Spaghetti sauce",
      "Orange juice drink", cream soda, "Double hamburger" for "double espresso", and others.
    - 2 are fried rice "without meat", whose cup weighs less.
    - 1 is a portion letter: the sandwich-size English muffin.
  - 2 are mixed (PB&J). The selector gave no portion, and code's rule took a 1-slice sandwich.
  - 2 are catalog issues: the "Butter, NFS" pat, and a near-duplicate "Broccoli, raw" entry.
  - Of the 3 E2B-only phrases, 2 are E4B selector errors. The third, Oreo, is uncertain.
- **The comparisons don't all agree:** of the 16 E4B-only FS phrases, E2B ZS also misses 11. It
  gets espresso and egg whites right.
- **Correlated errors:** some foods recur across phrases (fried rice ×2, PB&J ×2), so errors are
  correlated and phrase-level intervals are somewhat optimistic.

## Limitations

- **Malformed output.** Three E2B ZS replies are complete (`finish = stop`) but invalid JSON. The
  portion letter is unquoted, as in `{"pick": 2, "portion": b}`. The phrases are
  `size_pancake_large_2`, `vol_sugar_2tsp` and `dish_turkey_sub`, all scored. The frozen parser
  counts them as unresolved misses. They were not retried or re-parsed, so E2B ZS's 94 is at most 3
  rows below what a lenient parser would give.
- **Mixed cache.**
  - E2B FS is 143 unique select conversations, of which 124 come from earlier cached replies (R6.2's
    batch) and 19 are new. Request occurrences (154) and scored phrases (138) are counted separately.
  - Greedy vLLM output may depend slightly on batch composition. Among the 19 discordant FS rows, 3
    use a new reply: `size_egg_large_3`, `drink_apple_juice_box` and `zero_espresso`.
  - E4B ZS and E2B ZS are almost entirely new replies: 143 and 139 new.
- **Attribution** uses an approximate "acceptable food" rule: the exact reference entry, or kcal per
  100 g within 10%. Brand rows with no USDA reference stay uncertain.
- **One draw at n = 138.** Differences of a few points are within noise.

## Cost and timing

| Batch | GPU | Calls | Load (s) | Generate (s) | Modal wall (s) |
| --- | --- | --- | --- | --- | --- |
| E4B ZS | L40S | 143 | 123.7 | 4.80 | 158.0 |
| E2B FS | L4 | 19 | 176.0 | 4.02 | 221.5 |
| E2B ZS | L4 | 139 | 48.3 | 6.76 | 58.5 |

The estimated cost is about $0.15–0.21 of GPU time (about $0.25 or less in all). That is wall time
plus up to 60 s idle, at assumed list prices of about $1.95/h for an L40S and $0.80/h for an L4.
Observed billing was not checked.
