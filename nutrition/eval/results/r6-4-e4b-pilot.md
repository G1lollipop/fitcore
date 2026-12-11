# R6.4 pilot: Gemma 4 E4B selector on 1k of selector-v4 (December 10)

**Run:** `gemma4-e4b-sel-v4-pilot-1` (`train/configs/gemma4-e4b-sel-v4-pilot-1.yaml`). LoRA r16 on
Gemma 4 E4B, 1,000 shuffled examples of selector-v4 (R6.3), one epoch (63 steps), the R4 optimizer
settings, on an L40S.

```bash
modal run train/sft_modal.py --config train/configs/gemma4-e4b-sel-v4-pilot-1.yaml
python -m eval.pipeline_run --arm vllm:run:gemma4-e4b-sel-v4-pilot-1 --parse-arm vllm:gemma-4-e4b \
    --zero-shot --set test --tag r6
```

**Training:** 10.1 min, peak 23.1 GB allocated (an L4 has 24 GB, about 22.5 usable, so
the L40S was needed). Train loss 0.105, val loss 0.070, val token accuracy 98.0%.

## R6 dev (phrases-test v1, 138 scored), kcal in range

Parse is untuned E4B's (cached), so only selection differs from the untuned row.

| Selector | Alone | With Gemini fallback |
| --- | --- | --- |
| **E4B pilot (LoRA, zero-shot)** | **102 = 73.9%** [66.0, 80.5] | 107 = 77.5% |
| E4B untuned (few-shot, R6.2) | 104 = 75.4% | 109 = 79.0% |
| R5's E2B LoRA (`sel-v2-full-1`, R5 pipeline) | 87 = 63.0% | 108 = 78.3% |
| Gemini as selector (R6.2) | 111 = 80.4% | 117 = 84.8% |

| Pilot − other, alone | Diff | CI | Discordant | p |
| --- | --- | --- | --- | --- |
| − untuned E4B | −1.4% | [−7.2, +4.3] | 9 vs 7 | 0.80 |
| − R5's E2B LoRA | +10.9% | [+3.6, +18.1] | 6 vs 21 | 0.006 |
| − Gemini selector | −6.5% | [−13.0, +0.0] | 16 vs 7 | 0.09 |

**Gate (beat its own untuned base, alone): not met by the pilot.** It ties untuned E4B. Alone it is
clearly better than R5's fine-tuned selector, which is the "unseen phrasing" weakness R6 set out to
fix, but much of that gain comes from the larger base and the R6.0 pipeline, not from the LoRA.

## What changed between the pilot and its base

The pilot leaves rank 1 more often (41% of its picks against 58%) and says "none" less (6 against 9).
On the 16 phrases where they differ:
- **Pilot wins (7):** walnut halves (per nut, not per ounce), extra large eggs, salmon, chicken
  noodle soup, Clif Bar (not Clif Z bar), apple juice box (6.75 fl oz), a bottle of water (plain,
  not tonic).
- **Pilot losses (9):**
  - portions: "two beers" → the 40 fl oz bottle, "a glass of orange juice" → a school container,
    "half a salmon fillet" → 1 cup;
  - foods: "fried rice" ×2 → "without meat", "two slices of pizza" → "no cheese", sirloin → "NS as
    to fat eaten";
  - a near miss: a cheddar slice at 21 g against 17 g; broccoli → frozen, cooked.

The losses look like the label policy R3 wrote (prefer the plainest entry: "no cheese", "without
meat") applied where the user meant the ordinary dish, plus portion choices for drinks. The full run
would train on 3.2× as much of the same data.

## Cost and the full run

- Pilot: about $0.55 for training (10.1 min plus loading and merging on an L40S) and about $0.07 for
  the evaluation batch.
- **Full run, re-estimated from the measured rate** (609 s per 1,000 examples): about 33 min of
  training on 3,242 examples, plus about 8 min of loading and merging, so **about $1.4**, plus
  about $0.07 to evaluate.

## Label and drink fixes, and pilot 2 (December 10)

**Fixes** (both chosen after looking at R6 dev failures, so they are tuning on dev):
- **Labels** (`pipeline/preference.py`, `removed`): leaving out a usual part of a dish (meat, cheese,
  bun, noodles, rice, dressing…; sauce only for barbecue) now costs as much as an unsaid word.
  selector-v5 = v4 with the 36 affected generic labels relabelled (23, e.g. "pot pie" → "Pot pie,
  chicken") or dropped (13). 3,229 train, 219 val.
- **Drink servings** (`pipeline/compute.py`, pipeline `r6.4`): a counted drink is one standard drink
  (beer 12 fl oz, wine 5, spirits 1.5), a glass of juice, milk or water is 8 fl oz, and "with ice"
  volume portions are skipped. Every R6 arm was re-scored from cached replies (`--tag r64`, $0):
  rules 82 (+1), Qwen3.5-4B 96 (+1), the v4 pilot 104 (+2: "two beers", "a glass of orange juice");
  the others are unchanged.

**Pilot 2** (`gemma4-e4b-sel-v5-pilot-1`, same settings on selector-v5): 10.3 min on the L40S, val
loss 0.057, val token accuracy 98.6%.

| R6 dev, pipeline r6.4 | Alone | With fallback |
| --- | --- | --- |
| E4B untuned (few-shot) | 104 = 75.4% | 109 = 79.0% |
| Pilot 1 (selector-v4) | 104 = 75.4% (7 vs 7, p = 1) | 109 = 79.0% |
| **Pilot 2 (selector-v5)** | **100 = 72.5%** (−2.9%, 12 vs 8, p = 0.50) | 104 = 75.4% |
| Gemini as selector | 111 = 80.4% | 117 = 84.8% |

**The label fix did not reach the model.** Pilot 2 still picks "fried rice, without meat" (×2) and
"pizza, no cheese", and adds "Bacon, meatless", although no selector-v5 generic label picks a
removed or unsaid-word variant. Its other new losses are portions ("a 2 egg omelet" → 1 tbsp, a PB&J
on one slice of bread, two small bananas at 252 g). Both pilots move off retriever rank 1 far more
often than the base, toward entries that look plainer, which the zero-shot instruction ("prefer the
plainest matching entry") also asks for. The two pilots differ by 4 phrases on 138, within noise.

**Conclusion:** two LoRA pilots on 1k examples of realistic-mention data tie or trail the untuned
few-shot E4B selector. Nothing so far suggests that 3.2× as much of the same data would turn that
around, so the full run is not started.

R6.4 spend: about $1.25 (two pilots and their evaluations). R6 so far: about $1.85.
