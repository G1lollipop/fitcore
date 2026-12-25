# Phase 4, first runs: LoRA on Gemma 4 E2B, direct macros (2026-12-04)

Two LoRA SFT runs of Gemma 4 E2B (`train/sft_modal.py`, TRL + PEFT, r = 16, alpha = 32, lr 2e-4,
1 epoch, bf16, one L4). Each run's prompt is `p1`, the same one the untuned baselines get without
few-shot examples. Scored on `phrases-dev` (88 phrases scored for kcal), like
[`phase2-baselines.md`](phase2-baselines.md).

```bash
modal run train/sft_modal.py --config train/configs/gemma4-e2b-full.yaml
python -m eval.run --backend vllm --model run:gemma4-e2b-v02-full-1 --set dev
python -m eval.grounded eval/results/predictions/vllm__run-gemma4-e2b-v02-full-1__dev.jsonl
python -m eval.score --set dev --pred eval/results/predictions/vllm__run-gemma4-e2b-v02-full-1__dev.jsonl \
    --pred eval/results/predictions/vllm__gemma-4-e2b__dev.jsonl
```

| Run | Data | Train time (L4) | Final val loss | kcal in range (n=88) | kcal MAE | Grounded in range |
| --- | --- | --- | --- | --- | --- | --- |
| `gemma4-e2b-pilot-1` | train-v0.1, 1,000 examples | 7.0 min | 0.456 | 50 = 56.8% [46.4, 66.7] | 78.6 | 44.3% |
| `gemma4-e2b-v02-full-1` | train-v0.2, 15,447 examples | 96.2 min, peak 12.7 GB | 0.240 | 49 = **55.7%** [45.3, 65.6] | 54.8 [39.4, 74.5] | 54.5% |
| Gemma 4 E2B untuned, few-shot (B2) | none | | | 57 = 64.8% [54.4, 73.9] | 39.7 | 56.8% |
| v1 (B0) | | | | 48 = 54.5% [44.2, 64.5] | 40.3 | |

Paired on the same 88 phrases: untuned − full run = +9.1 points [−3.4, +21.6] (McNemar 13 vs 21,
p = 0.23). Full run − v1 = +1.1 [−12.5, +14.8], p = 1. The fine-tune is no better than either.
The full run answers `unknown` correctly on all 8 phrases, with no false `unknown`.

The pilot's data (train-v0.1) had phrase names that didn't say which food the target was. The
[datasheet's History](../../DATASHEET.md#history) explains it. That was fixed before the full run.

## Where the errors come from

On the 78 single-food phrases with a reference gram weight, each model's own grams were multiplied
by the reference food's kcal per gram. This separates "how much" from "what is it per gram":

| Model | kcal in range, as answered | Model's grams × reference kcal/g |
| --- | --- | --- |
| Fine-tuned (`gemma4-e2b-v02-full-1`) | 44 / 78 | 58 / 78 |
| Gemma 4 E2B untuned | 50 / 78 | 58 / 78 |
| Gemini 3.5 Flash-Lite | 69 / 78 | 70 / 78 |

Fine-tuning didn't change gram estimation. It made the model's per-gram nutrition worse: 14 phrases
lost to it, against 8 untuned. For example, vanilla ice cream came out at 2.5 kcal/g, Coca-Cola at
0.6 kcal/g and an energy drink at 0.05 kcal/g. With about 3 examples per food over 4,576 foods, the
data can't teach per-gram values, and the fine-tune wears away what the base model knew.

**Decision:** stop training the model to output macros. The plan's
[December 4 revision](../../../docs/archive/nutrition-model-v2-plan.md#revision-december-4-the-model-picks-code-computes)
moves to retrieval plus selection, with macros computed from USDA.

Cost: both runs, the merge rebuild and three dev evals came to about $1.70 of Modal credit.
