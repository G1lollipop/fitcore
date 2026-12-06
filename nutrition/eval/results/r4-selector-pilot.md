# R4 pilot: a LoRA selector on 1k selector-v1 examples (2026-12-05)

The first R4 run: Gemma 4 E2B with a LoRA trained on 1,000 [selector-v1](r3-selector-data.md)
examples. The selector is scored zero-shot, the way it was trained, inside the dev pipeline. The
parse step reuses untuned Gemma's cached replies, so only selection differs from the baselines.

```bash
python -m train.upload_data --dir selector-v1
modal run train/sft_modal.py --config train/configs/gemma4-e2b-sel-pilot-1.yaml
python -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-pilot-1 --parse-arm vllm:gemma-4-e2b --zero-shot --set dev
python -m eval.pipeline_run --arm vllm:gemma-4-e2b --zero-shot --set dev    # control: untuned, same prompt
```

**Training:**
- 1,000 examples, 1 epoch.
- r 16, alpha 32, learning rate 2e-4, effective batch 16.
- `max_length` 1536: select prompts run to about 700 tokens.
- 19.5 min on an L4, peak 15.8 GB.
- Train loss 0.123. Val loss 0.058, with 98.5% token accuracy.

## Dev pipeline, kcal in range (n = 88)

| Selector | In range [95% CI] | MAE | Pick, given retrieved |
| --- | --- | --- | --- |
| Gemma 4 E2B untuned, zero-shot (control) | 61 = 69.3% [59.0, 78.0] | 46.8 | |
| **Gemma 4 E2B + selector LoRA pilot, zero-shot** | **63 = 71.6%** [61.4, 80.0] | 53.7 | 71/94 = 76% |
| Gemma 4 E2B untuned, few-shot (R2b) | 67 = 76.1% [66.3, 83.8] | 49.6 | 72/94 = 77% |
| Qwen3.5-4B untuned, few-shot (R2b) | 66 = 75.0% | 26.6 | 74/95 = 78% |
| Gemini as the selector (R2b) | 73 = 83.0% | 17.9 | 84/95 = 88% |

Paired comparisons (McNemar):
- **Pilot vs untuned zero-shot:** +2.3 points, 4 rows won and 2 lost, p = 0.69.
- **Pilot vs untuned few-shot:** −4.5 points, 3 won and 7 lost, p = 0.34.
- **Pilot vs v1:** +17.0 points, p = 0.024.
- **Gemini vs pilot:** +11.4 points, p = 0.006.
- **With Gemini fallback:** 77.3%.

**The pilot doesn't pass the R4 gate,** which is to beat the untuned pipeline on dev beyond its CI.

## Why: it learned to pick candidate 1

On dev, the pilot picks rank 1 where the plain entry sits lower:
- "Fish, salmon, NFS" over "baked or broiled" or "grilled";
- "Lentils, NFS";
- the Foundation "Eggs, Grade A, Large" entry, which has no portions, so the eggs get no weight;
- Powerade for "coca cola".

The held-out selector val set (282 examples, same distribution as training) shows the same thing:

| Val slice | Untuned Gemma, zero-shot | Pilot |
| --- | --- | --- |
| all | 186/282 = 66% | 233/282 = 83% |
| specific, gold at rank 1 | 56/62 = 90% | 62/62 = 100% |
| specific, gold at rank 2–8 | 9/22 = 41% | 9/22 = 41% |
| generic, gold at rank 1 | 110/142 = 77% | 140/142 = 99% |
| **generic, gold at rank 2–8** | **8/34 = 24%** | **9/34 = 26%** |
| none | 3/22 = 14% | 13/22 = 59% |
| portion letter, given the right pick | 55/107 = 51% | 90/107 = 84% |

**What training did:**
- It taught the answer format, the "none" answer, portion letters and "pick 1".
- It did not teach the skill R4 is for: choosing a lower-ranked candidate. That stays at 24–41%,
  as untuned.

**The cause is the data mix.**
- Even after R3 downsampled rank-1 specific examples, **73% of selector-v1 answers are "pick 1"**.
- Generic overrides of rank 1 are 9.4%, about 94 of the pilot's 1,000 examples.
- A model minimizing loss on that mix learns that rank 1 is usually right.

## Options for the full run

| Option | Data | Approx. cost | Notes |
| --- | --- | --- | --- |
| A: as planned | all 9.9k selector-v1, 1 epoch | about 3.2 h on an L4, **about $2.6** | Same 73% rank-1 mix, so likely the same "pick 1" behavior. Over the $2 limit. |
| **B: rebalanced (recommended)** | `selector-v2`: every example whose gold is at rank 2–8 or "none" (about 2.7k), plus rank-1 examples down to about 35% of the total; about 4.2k examples, 1 epoch | about 1.4 h, **about $1.1** | Targets the missing skill directly. Dev and val are unchanged, so it's comparable. |
| C: rebalanced and shuffled | as B, with the candidate order shuffled in training | about $1.1 | Removes the position prior entirely, but at inference the retriever's order is real information (top 1 is right 67% of the time). Riskier. |

A 1k pilot of B (about $0.30) before the full run would also be reasonable, since this pilot showed
the val split by rank is a fast, cheap check (about $0.05).

## Cost

- Pilot training: about $0.30 (19.5 min on an L4, plus loading and merging).
- Evaluation: about $0.20. That covers four vLLM batches: the dev pipeline for the pilot (the first
  try failed on a `run:` alias typo), the untuned zero-shot control, and the two val checks.
- R4 so far: about $0.50.

## Pilot 2: 1k examples of the rebalanced selector-v2 (2026-12-05)

Option B, piloted first. `selector-v2` (`python -m data.rebalance_selector`) keeps all 2,659 of
v1's training examples whose answer is rank 2–8 or "none" and samples rank-1 examples down to 35%:
4,091 examples in all, of which 35% are rank 1, 49% rank 2–8 and 16% "none". Nothing is relabelled.
Val is v1's val, unchanged. The run `gemma4-e2b-sel-v2-pilot-1` uses the same settings as pilot 1
on the first 1,000 examples after shuffling, so only the data mix changes.

```bash
python -m data.rebalance_selector && python -m train.upload_data --dir selector-v2
modal run train/sft_modal.py --config train/configs/gemma4-e2b-sel-v2-pilot-1.yaml
python -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-v2-pilot-1 --parse-arm vllm:gemma-4-e2b --zero-shot --set dev
```

**Training:** 19.3 min on an L4. Train loss 0.156, val loss 0.073 (97.7% token accuracy).

### Selector val (282 examples)

| Val slice | Untuned, zero-shot | Pilot 1 (v1 mix) | **Pilot 2 (v2 mix)** |
| --- | --- | --- | --- |
| all | 186 = 66% | 233 = 83% | 203 = 72% |
| specific, gold at rank 1 (62) | 90% | 100% | 87% |
| **specific, gold at rank 2–8 (22)** | 41% | 41% | **86%** |
| generic, gold at rank 1 (142) | 77% | 99% | 74% |
| **generic, gold at rank 2–8 (34)** | 24% | 26% | **35%** |
| none (22) | 14% | 59% | 59% |
| portion letter, given the right pick (107) | 51% | 84% | 78% |

The rebalance worked on the position habit, but it exposed a second problem:
- **Specific examples, where the user names the food exactly, are learned.** Rank 2–8 goes from 41%
  to 86%: the model now reads past candidate 1 when the words match better.
- **The generic policy is not learned from about 370 examples.** Generic rank 2–8 only reaches 35%,
  and generic rank 1 falls from 99% (pilot 1) to 74%. The model now moves off rank 1 for plain
  mentions without knowing which plainer entry the policy wants.
- Val is 72% rank 1, like real traffic, so the total drops from 83% to 72%.

### Dev pipeline (n = 88)

| Selector | In range [95% CI] | MAE | Pick, given retrieved | Grams |
| --- | --- | --- | --- | --- |
| Untuned, zero-shot (control) | 61 = 69.3% [59.0, 78.0] | 46.8 | 70/94 = 74% | 48/62 = 77% |
| Pilot 1 (v1 mix), zero-shot | 63 = 71.6% [61.4, 80.0] | 53.7 | 71/94 = 76% | 49/63 = 78% |
| **Pilot 2 (v2 mix), zero-shot** | **67 = 76.1%** [66.3, 83.8] | **29.1** | 68/94 = 72% | 50/61 = 82% |
| Untuned, few-shot (R2b) | 67 = 76.1% [66.3, 83.8] | 49.6 | 72/94 = 77% | 51/65 = 78% |
| Gemini as the selector (R2b) | 73 = 83.0% | 17.9 | 84/95 = 88% | |

Paired comparisons for pilot 2 (McNemar):
- **Against untuned zero-shot:** +6.8 points, 9 rows won and 3 lost, p = 0.15.
- **Against pilot 1:** +4.5 points, 8 won and 4 lost, p = 0.39.
- **Against untuned few-shot:** 0.0 points, 5 won and 5 lost, p = 1.0.
- **Against Gemini as the selector:** −6.8 points, 3 won and 9 lost, p = 0.15.
- **Against v1:** +21.6 points, 28 won and 9 lost, p = 0.003.
- **With Gemini fallback:** 83.0%.

**Pilot 2 doesn't pass the gate either.** It ties the few-shot prompt it replaces, and it is not
significantly above the zero-shot control. Its errors are smaller (MAE 29 against 47–50), which
comes from portions and grams, not from picking the food: the pick rate is 72%, the lowest of the
Gemma arms. The dev pick misses show the new behavior. It moves off rank 1 to wrong entries:
- "Bread, whole-wheat, prepared from recipe, toasted" (rank 3) for whole wheat toast;
- frozen broccoli spears "with salt" (rank 2) for broccoli spears;
- the Gatorade G2 low-calorie sports drink (rank 2) for gatorade.

It still picks "Lentils, raw" for lentils, where the policy wants cooked.

### What this says about the full run

- **The position habit came from the data mix, and rebalancing fixes it:** specific rank 2–8 went
  from 41% to 86%.
- **The remaining gap is the generic preference** ("plainest entry, cooked for legumes, no NFS"),
  where untuned Gemini is strong (88% given retrieval). A 1k pilot has about 370 generic
  examples. The full v2 run would have 1,501 generic examples, about 4×. Whether that is enough
  is the open question, and the generic rank 2–8 val slice (34 examples) is the check.
- The zero-shot selector also sends a much shorter prompt than few-shot (one question against
  six), which would matter for latency in production. That hasn't been measured yet.

### Cost of pilot 2

About $0.40: training about $0.30, the val check and the dev pipeline about $0.10. R4 total so far
is about $0.90.

## Full run: all 4,091 selector-v2 examples (2026-12-05)

`gemma4-e2b-sel-v2-full-1` (`train/configs/gemma4-e2b-sel-v2-full-1.yaml`): pilot 2's settings on
all of selector-v2, 256 steps. Training took 69.4 min on an L4. Train loss was 0.080 and val loss
0.036, with 98.6% token accuracy. It cost about $1.0, and about $0.10 more for evaluation, so R4 in
total is about $2.0.

### Selector val (282 examples): the skill is learned in distribution

| Val slice | Untuned, zero-shot | Pilot 1 | Pilot 2 | **Full v2** |
| --- | --- | --- | --- | --- |
| all | 66% | 83% | 72% | **87%** |
| specific, gold at rank 1 (62) | 90% | 100% | 87% | 97% |
| specific, gold at rank 2–8 (22) | 41% | 41% | 86% | 95% |
| generic, gold at rank 1 (142) | 77% | 99% | 74% | 79% |
| **generic, gold at rank 2–8 (34)** | 24% | 26% | 35% | **88%** |
| none (22) | 14% | 59% | 59% | 95% |
| portion letter, given the right pick (107) | 51% | 84% | 78% | 85% |

With about 4× the generic examples, it learns the plainest-entry preference: generic rank 2–8 goes
from 35% to 88%.

### Dev pipeline (n = 88): it doesn't carry over, because the model says "none" too often

| Selector | In range | Picks "none" | Own answers in range | **With Gemini fallback** |
| --- | --- | --- | --- | --- |
| Untuned Gemma, zero-shot | 69.3% | 0 of 108 foods | 61/84 = 73% | 73.9% |
| Untuned Gemma, few-shot (R2b) | 76.1% | 0 | 67/87 = 77% | 77.3% |
| Qwen3.5-4B, few-shot (R2b) | 75.0% | | 66/83 = 80% | 78.4% |
| Pilot 2 (v2, 1k) | 76.1% | 6 | 67/81 = 83% | 83.0% |
| **Full v2** | **65.9%** [55.5, 75.0] | **21** | **58/67 = 87%** | **86.4%** [77.7, 92.0] |
| Gemini as the selector (R2b) | 83.0% | | 73/87 = 84% | 84.1% |
| Gemini 3.5 Flash-Lite, answering directly | | | | 90.9% |

"Own answers" counts dev rows where the pipeline gave an estimate itself. "With Gemini fallback"
gives a row with any unresolved food Gemini's own estimate, which is what Quick Log does in
production. Quick Log already has that estimate, since Gemini's split reply carries one for each
food.

**On its own, the full run fails the gate.** At 65.9% it is below few-shot Gemma (4 rows won, 13
lost, p = 0.049) and pilot 2 (p = 0.02).

**The cause is too many "none" answers:**
- It answered "none" for 21 of 108 dev foods; the untuned model never did.
- Most of these are wrong. "Tuna in water", "cottage cheese 2%", "whole wheat toast" and "black
  coffee" all had a matching entry at rank 1.
- The others are mostly brands and dishes: McNuggets, Egg McMuffin, gatorade, coke, latte, burrito.
- On val it is 95% right on "none", so this is a gap between the synthetic training mentions and real
  user phrasing. Training mentions are cut from USDA descriptions or template phrases. "None" examples
  are near-miss lists from deeper retrieval ranks, such as cherries for "cherry tomatoes". An
  in-distribution val set did not show this. Only the dev pipeline did.

**Read as a selector that abstains, it is the best open-model pipeline:**
- When it answers, it is in range 87% of the time (58 of 67 rows), the best of any arm, Gemini's 84%
  included.
- With the Gemini fallback, 86.4%. That beats few-shot Gemma with fallback (+9.1 points, 10 rows won
  and 2 lost, p = 0.039).
- Against Qwen-4B with fallback: +8.0, p = 0.12. Against Gemini as the selector with fallback: +2.3,
  p = 0.77.
- Against v1: +31.8 points, p < 0.001.
- It is still under Gemini answering directly: −4.5, p = 0.42.

**Caveat: this framing was chosen after seeing the dev results.** The "with fallback" column was
always reported, but the gate was written for the standalone number. The p = 0.039 needs to hold on
the test set (R5) before it can be claimed.

### Where this leaves R4

- **Measured:** rebalancing taught the skill the pilot lacked, as the val table shows. The dev
  pipeline exposed a train/real mismatch in the "none" examples that val could not.
- **Standalone, the fine-tuned selector is not better than untuned few-shot.** As an abstaining
  selector with Quick Log's existing Gemini fallback, it is the best open-model pipeline on dev,
  about 4.5 points under Gemini alone.
- **Options:**
  - Go to R5 now and freeze two pre-registered headlines: standalone and with fallback.
  - Or first fix the "none" data with a selector-v3, for about $1.1 more. It would add fewer
    near-miss "none" examples and train mentions phrased like users ("tuna in water", "black
    coffee").

## Full run 2: selector-v3, strict and rarer "none" examples (2026-12-05)

**Why "none" was over-learned.** v2's "none" examples came from `make_selector.make_none`, which
only drops candidates whose naming segment shares a word with the mention. So real matches stayed in
lists labelled "none":
- "hot chocolate / cocoa" kept "Milk, chocolate beverage, hot cocoa";
- "multigrain cereal" kept "Cereal, O's, multigrain";
- "fry shaped potato sticks" kept "Restaurant, family style, french fries".

These examples were also 16% of v2, against 6.5% in v1.

**selector-v3** (`python -m data.rebalance_selector --version selector-v3`):
- v2's 3,444 specific and generic examples are kept unchanged.
- "None" is rebuilt from them as 239 examples (6.5%).
- A candidate is dropped if any word in its description is related to a word of the mention or of
  its retriever alias. Related means equal, one inside the other, or the same first five letters.
  That catches plurals ("cookies" / "Cookie, …"), compounds ("codfish", "cornbread") and aliases
  ("hot dog" → frankfurter).
- The alias table (`pipeline/retrieve.py`) was partly written from dev misses. Here it only removes
  candidates from training "none" lists and adds no dev phrases.
- Val is unchanged, so its 22 "none" rows are still the old, noisy kind.

`gemma4-e2b-sel-v3-full-1`: same settings as the v2 full run, 231 steps. Training took 62.7 min.
Train loss was 0.075 and val loss 0.041. It cost about $0.95.

### Val (282)

| Val slice | Full v2 | **Full v3** |
| --- | --- | --- |
| all | 87% | 80% |
| specific, rank 2–8 | 95% | 95% |
| generic, rank 1 | 79% | 78% |
| generic, rank 2–8 | 88% | 85% |
| none (old-style lists, often with a real match) | 95% | 36% |
| portion letter | 85% | 85% |

The "none" drop is expected and is the point. Val's "none" lists are built the old way, and v3 no
longer abstains on lists that contain a plausible match.

### Dev pipeline (n = 88)

| Selector | "None" answers (of 108 foods) | Pick, given retrieved | Alone | MAE | Own answers in range | With Gemini fallback |
| --- | --- | --- | --- | --- | --- | --- |
| Untuned Gemma, few-shot | 0 | 77% | 76.1% | 49.6 | 67/87 | 77.3% |
| Qwen3.5-4B, few-shot | | 78% | 75.0% | 26.6 | 66/83 | 78.4% |
| Full v2 | 21 | 61% | 65.9% | 39.9 | 58/67 | **86.4%** |
| **Full v3** | **3** | 68% | 73.9% | 75.8 | 65/80 | 81.8% |
| Gemini as the selector | | 88% | 83.0% | 17.9 | 73/87 | 84.1% |

Paired comparisons for v3 (McNemar):
- **Alone, against few-shot Gemma:** −2.3 points, p = 0.79.
- **Alone, against Qwen:** −1.1 points, p = 1.0.
- **Alone, against v1:** +19.3 points, p = 0.009.
- **With fallback, against few-shot Gemma with fallback:** +4.5 points, p = 0.42.
- **With fallback, against v2 full with fallback:** −4.5 points, p = 0.22.

**The "none" fix worked:** 21 "none" answers fell to 3. **The gate is still not passed.**

v3's food choice on dev (68% given retrieval) is below untuned Gemma's (77%). It follows the
training policy, and it matches words literally on real phrasing:
- "black coffee" → "Beverages, tea, black, brewed";
- "gatorade" → "Gatorade G2, low calorie";
- "chicken burrito" → "Burrito bowl, chicken";
- "caesar salad" → "Salad dressing, caesar";
- "lentils" → "Lentils, dry";
- "broccoli spears" → frozen spears "with salt".

## R4 conclusion

Five training runs, about $2.95 in all.

| Run | Data | Val (in distribution) | Dev alone | Dev with fallback |
| --- | --- | --- | --- | --- |
| untuned Gemma, zero-shot | | 66% | 69.3% | 73.9% |
| untuned Gemma, few-shot | | | 76.1% | 77.3% |
| pilot 1 | v1, 1k | 83% | 71.6% | 77.3% |
| pilot 2 | v2, 1k | 72% | 76.1% | 83.0% |
| full v2 | v2, 4.1k | **87%** | 65.9% | **86.4%** |
| full v3 | v3, 3.7k | 80% | 73.9% | 81.8% |

- **Measured:** LoRA fine-tuning teaches the synthetic selection task. Val rises from 66% to 87%,
  and generic rank 2–8 picks rise from 24% to 88%.
- **None of the runs beats untuned few-shot prompting on real dev phrasing alone.**
- **Each failure traces to the synthetic data:**
  1. A rank-1 mix that taught "pick 1".
  2. Noisy "none" lists that taught abstaining.
  3. Mentions cut from USDA descriptions, which taught literal word matching.
- **The in-distribution val set gave the wrong signal every time.** Only the dev pipeline showed it.
- **The useful runs are the abstaining ones:** pilot 2 and full v2 with Quick Log's Gemini fallback,
  83.0% and 86.4% on dev. That framing was chosen after seeing dev, so it is a hypothesis for the
  test set, not a result.
- **Dev has now been used to choose among many variants** (88 rows), so every dev number here is
  optimistic.
