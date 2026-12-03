# Model card: FitCore nutrition model

## v2

Not trained yet. See [`docs/nutrition-model-v2-plan.md`](../docs/nutrition-model-v2-plan.md).

## v1 (production since July 2026)

What could be recovered on December 3, 2026, read-only, from the Modal workspace. Its training
notebook is lost, so everything below comes from deployed artifacts, not from training records.

### Where it lives

| Item | Value |
| --- | --- |
| Modal app | `fitcore-nutrition-api` (`ap-PGp02RKPDnkKlT57qcOmL8`), deployed 2026-07-11, scaled to zero |
| Modal volume | `nutrition-model-volume`, created 2026-07-11 |
| Weights | A Hugging Face cache of `G1lollipop/qwen2.5-3b-nutrition-final`, snapshot `9629a880aa8021ca8d373ac3b65e4267efba1acc`. The Hub repo is private or gone: the public API returns no repo for it. |
| Modal secret | `huggingface-secret`, presumably used to pull the weights |

### What the artifacts show

- **Merged weights, not an adapter.** One `model.safetensors` (6.17 GB, bf16), plus config,
  tokenizer, chat template and generation config. No `adapter_config.json` and no
  `trainer_state.json`, so LoRA rank, target modules, steps and the loss curve are not recoverable.
- **Base model: Qwen2.5-3B (Instruct).** `Qwen2ForCausalLM`, 36 layers, hidden size 2048, 16 attention
  heads and 2 KV heads, tied embeddings. The chat template is Qwen2.5's stock template, with its
  default system prompt ("You are Qwen, created by Alibaba Cloud…").
- **Exported with transformers 5.13.0.**
- **Sampling is on by default.** `generation_config.json` sets `do_sample: true`, temperature 0.7,
  top-p 0.8, top-k 20 and repetition penalty 1.05. Unless the serving code overrides these (it isn't
  recoverable), v1's answers are sampled, so the same phrase can get different numbers on different
  calls. v2 uses greedy decoding.
- **License.** Qwen2.5-3B is released under the Qwen Research License, not Apache 2.0. That is
  another reason v2 starts from an Apache-licensed base.

### Unknown

- The training data. Its four outputs (calories, protein, carbs, fat) match NutriBench's labels, but
  that is unconfirmed. If it was NutriBench, v1's NutriBench results are contaminated and are marked so.
- The serving code: prompt, decoding settings, GPU type and idle timeout.

### Measured behavior

From [`docs/quick-log-eval.md`](../docs/quick-log-eval.md) (live, November 2026):

- 6 of 14 scored foods in range, against Gemini's 14 of 14.
- "one egg", "two eggs", "2 eggs" and "three eggs" all return 71.5 kcal.
- Warm calls take 5.9–7.4 s; cold calls take 20–60 s or more.
