# R7b pilot, replacement attempt (retry 1): E2B selector LoRA, both gates **not met** (2026-12-12)

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

Pre-registration: [r7b-preregistration.md](r7b-preregistration.md) (sha256 `774340a0…`, unchanged).
Attempt 1 (cancelled, no model): [r7b-pilot.md](r7b-pilot.md).

**This is an exploratory result on the reused R6 dev set (`phrases-test` v1, 138 scored).** It is not
evidence of generalization and not an equivalence claim.

## Result

The LoRA-tuned Gemma 4 E2B selector (zero-shot) scored **98/138** against untuned E2B zero-shot's
94/138, with the same E4B parse, candidates, prompt, parser and scorer and no fallback.
- The net gain is **+4** (11 against 7), McNemar p = 0.48, paired bootstrap +2.9 points
  [−2.9, +8.7].
- **Gate 1 (at least +5 net on 138): not met (+4).**
- **Gate 2 (at least +3 net on the 135 rows outside the three malformed cases): not met (+2).**

Per the pre-registration, **R7b ends here**: no second seed, no more data, no hyperparameter change.

## Deviations (recorded before execution)

1. **A replacement run.** Attempt 1 (`gemma4-e2b-sel-v5-pilot-1`) was cancelled by Modal at
   step 34/63 after the local client was interrupted, and produced no model.
2. **A new config.** `train/configs/gemma4-e2b-sel-v5-pilot-1-retry1.yaml` (sha256
   `77c637ce25a7f044efbb97aa65b281e8e3f6beedb81a2a2a4ff510f49228f9e6`) is identical to the frozen
   original (`1b4b47e7…`, kept) except `run_name: gemma4-e2b-sel-v5-pilot-1-retry1`. The new alias
   is used for the Volume paths, the evaluation arm, the cache and the outputs. The tag stays `r7b`.
3. **A new launch mode.** `modal run --detach`, through the normal CLI, launched once and monitored
   by app id.

Everything else is unchanged: data, seed, sampling, hyperparameters, base pin, pipeline `r6.4`,
catalog `r3`, prompt `r2-p2`, `read_select`, the scorer, the 138 ids, the baseline and the gates.

## Preflight (repeated for the retry, all passed)

- **Hashes:** both configs, selector-v5 train and val, the baseline, the pre-registration and the
  E4B cache.
- **P1:** no cache or `pipeline-r7b__*` output for either alias.
- **E4B parse:** 166 of 166 usable cache hits.
- **P2:** `gemma4-e2b-sel-v5-pilot-1-retry1` absent from `nutrition-runs` (untruncated JSON
  listing), and the failed directory is still present.
- **P3:** a fresh download of `nutrition-data:/selector-v5/{train,val}.jsonl` matches `8febbea2…`
  and `f693a612…`.
- **P4:** the deployed serving app (name redacted) [serving app id redacted] deployed. No active training app.
- **Routing:** `function_name("run:gemma4-e2b-sel-v5-pilot-1-retry1")` returns `generate` (an L4).
- **P5 reused** from `r7b-pilot.md`, since its inputs are unchanged: at most 1,432 tokens for train
  and 1,479 for val, 0 over 1,536. The template rendering there was by hand (no `jinja2`).

## Training

```powershell
# from nutrition/, once
.\.venv\Scripts\modal.exe run --detach train/sft_modal.py --config train/configs/gemma4-e2b-sel-v5-pilot-1-retry1.yaml
```

- **Run:** app [ephemeral Modal app id redacted] (ephemeral, detached), container
  [Modal container id redacted].
  - Launched 16:06:13 CST; container up 16:06:23.
  - All 63 steps completed. Two durations should not be confused:
    - "18:40" was the progress-bar elapsed time shown when step 63 first appeared (bar snapshot,
      later 19:33).
    - The recorded `train_runtime_s` 1,173.7 s (19.6 min) is measured by `train/sft_modal.py`
      around `trainer.train()`. It includes the three in-loop eval passes, and excludes the final
      `trainer.evaluate()` (about 53 s), the adapter save and the merge.
  - The client reported "App completed" at 16:28:38.
  - The app was `stopped` at 16:30:33, and its container was gone by 16:30:47.
- **Monitoring:** by app id through `modal app list --json` and the detached client's own output.
  No log polling wrapped in `timeout`.
- **Artifacts:** on `nutrition-runs:/gemma4-e2b-sel-v5-pilot-1-retry1/` (= `/runs/…` in containers),
  checked before evaluation:

  | Check | Result |
  | --- | --- |
  | `config.yaml`: every key equals the retry YAML | PASS |
  | `config.yaml`: `config_file`, `data_sha256` = local train and val hashes, `n_train` 1000, `n_val` 200 | PASS |
  | Library versions | torch 2.15.0+cu132, transformers 5.26.0, trl 1.19.0, peft 0.22.0: match the pins |
  | `metrics.json` `gpu` | exactly `NVIDIA L4` |
  | Losses | `train_loss` 0.1524 and all logged losses finite |
  | `trainable_params` | 24,158,208 |
  | `peak_mem_gb` | 15.53 |
  | `train_runtime_s` | 1,173.7 |
  | `merged/` | `model.safetensors` (10.2 GB), config, generation config, tokenizer, chat template, processor config |
  | `adapter/` | `adapter_model.safetensors` (96.7 MB), `adapter_config.json` |

- **Loss curve:**

  | Step | Train loss | Eval loss | Eval token accuracy |
  | --- | --- | --- | --- |
  | 10 | 0.475 | | |
  | 20 | 0.127 | 0.1018 | 0.976 |
  | 30 | 0.0988 | | |
  | 40 | 0.0871 | 0.0636 | 0.981 |
  | 50 | 0.0842 | | |
  | 60 | 0.0677 | 0.0581 | 0.985 |
  | final | | 0.0580 | 0.985 |

- **Nondeterminism note:** attempt 1 logged a different step-20 eval loss (0.0770) with the same
  seed, data and config. GPU nondeterminism and any container difference make the run one draw,
  not a bit-exact reproduction.

## Evaluation (one batch)

```powershell
.\.venv\Scripts\python.exe -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-v5-pilot-1-retry1 --parse-arm vllm:gemma-4-e4b --zero-shot --set test --tag r7b
```

- **Run:** exit 0, `failed` 0, `called` 143, one batch.
- **Batch metadata:** repo `/runs/gemma4-e2b-sel-v5-pilot-1-retry1/merged`, revision none,
  vLLM 0.34.0, L4. Load 173.5 s, generation 9.04 s, Modal wall 222.0 s; local wall 232 s.
- **Invariants:**
  - pipeline `r6.4`, catalog `r3`, prompt `r2-p2`, ZS, parse arm `vllm:gemma-4-e4b`, tag `r7b`,
    n 166;
  - 166 unique ids, with predictions in trace order;
  - parse and ordered candidates equal the E4B r64 trace on all 166;
  - the E4B cache is unchanged (`02b368d4…`);
  - the new cache `eval/cache/pipeline__vllm__run-gemma4-e2b-sel-v5-pilot-1-retry1.jsonl` has 143
    unique rows, all `finish = stop` (sha256 `a42fa3650c780c80…`).
- **Select outcomes:** 149 ok, 5 "none", **0 unreadable**.
- **Outputs** (`eval/results/predictions/pipeline-r7b__vllm-run-gemma4-e2b-sel-v5-pilot-1-retry1__zs__test`):

  | File | sha256 prefix |
  | --- | --- |
  | `.jsonl` | `d191d58140923352` |
  | `.meta.json` | `f777f1628933e53a` |
  | `.trace.jsonl` | `56fc1024c9353bfa` |
  | `__fallback.jsonl` | `f3de4e9ed6cf4dd6` |

## Pre-registered analysis

Plain predictions, no fallback, the same 138 scored ids, `eval.score.score_item`. The CI is a paired
percentile bootstrap (`eval.score.compare`); p is an exact two-sided McNemar test.

| Arm | In range | Wilson 95% CI | Unreadable | "none" | Rank-1 picks | Exact reference picks |
| --- | --- | --- | --- | --- | --- | --- |
| **E2B + LoRA, ZS (retry 1)** | **98/138 = 71.0%** | [63.0, 77.9] | 0 | 5 | 77 | 46 |
| E2B untuned, ZS (baseline, r7a) | 94/138 = 68.1% | [59.9, 75.3] | 3 | 3 | 86 | 43 |
| E4B untuned, ZS (r7a) | 100/138 = 72.5% | [64.5, 79.2] | 0 | 10 | 87 | 46 |
| E4B untuned, FS (r64) | 104/138 = 75.4% | [67.6, 81.8] | 0 | 9 | 84 | 51 |

| Contrast | Rows | Diff [95% CI] | A only | B only | Net | p |
| --- | --- | --- | --- | --- | --- | --- |
| **Primary: LoRA − E2B ZS** | 138 | +2.9 [−2.9, +8.7] | 7 | 11 | **+4** | 0.48 |
| LoRA − E2B ZS, without the malformed rows | 135 | +1.5 [−4.4, +7.4] | 7 | 9 | **+2** | 0.80 |
| Descriptive: LoRA − E4B ZS | 138 | −1.4 [−7.2, +4.3] | 9 | 7 | −2 | 0.80 |
| Descriptive: LoRA − E4B FS | 138 | −4.3 [−10.1, +1.4] | 12 | 6 | −6 | 0.24 |

**Malformed baseline rows.** All three are readable under the LoRA, and two became hits:

| Phrase | Baseline | LoRA |
| --- | --- | --- |
| `size_pancake_large_2` | unreadable, miss | `{"pick": 3, "portion": "a"}`, readable, still a miss |
| `vol_sugar_2tsp` | unreadable, miss | "Sugars, granulated", 7.8 g, hit |
| `dish_turkey_sub` | unreadable, miss | "Turkey sandwich or sub, restaurant", 6-inch, hit |

Two of the four net wins are rows that were unreadable for the baseline and are hits for the LoRA.
That does **not** establish a format-only effect:
- on those rows the LoRA also chose a food and a portion;
- the baseline's food choice there is unobserved;
- the counterfactual (a readable baseline reply) is unknown.

No other row is unreadable in either arm.

## Error review of the 18 discordant rows (dev, descriptive)

**LoRA only (11):**
- Format fixes (2): `vol_sugar_2tsp` and `dish_turkey_sub`.
- Plainer or better food choice (6): skin not eaten (`piece_thigh_1`, `frac_chicken_half_breast`),
  "no added fat" (`g_sweet_potato_200`), real orange juice rather than "drink" (`drink_oj_cup`), plain
  salmon rather than sockeye at rank 8 (`oz_salmon_6`), and the Clif Bar rather than the Clif Z bar
  (`brand_clif`, a brand row with no USDA reference).
- Portion (3): the whole sandwich for `dish_pbj`, the regular English muffin (`piece_english_muffin`),
  and the pepperoni pizza piece (`frac_pizza_half_slice`).

**Baseline only (7):**
- Food choice under the plainest-entry policy (3):
  - raw chicken breast for "150g chicken breast", where the reference is roasted;
  - a hot dog without a bun for "two hot dogs", where the reference is the sandwich;
  - "sirloin, NS as to fat" for "an 8 oz sirloin steak".
- Portion (4):
  - "1 cup shelled (50 halves)" × 14 gives 1,400 g for "14 walnut halves";
  - the selector gave no portion for "a pint of beer", and the rule portion took a 40 fl oz bottle;
  - a 100 g avocado entry for "half an avocado";
  - a 21 g cheddar slice.

**Pattern:** the LoRA follows the training labels' plainest-entry preference (skin not eaten, no added
fat), which helps some rows and hurts others (raw against cooked, no bun). It does not reliably
improve portion choice. It picks retriever rank 1 *less* often than the baseline (77 rank-1 picks
against 86), so it moves off rank 1 more often. It matches the reference entry slightly more often
(46 against 43). Repeated foods
make phrase-level errors correlated. One draw at n = 138 cannot separate a few-row effect from noise.

## Post hoc severity check (added after review; not pre-registered, no decision rests on it)

The primary metric stays kcal in range. This section only asks how large the errors are.

**Coverage.** Of the 138 scored phrases:
- the LoRA gives a numeric kcal on 134 and the baseline on 133;
- 131 have a numeric kcal from both, and every scored row has a `kcal_ref`;
- 7 rows are outside the paired set: `size_pancake_large_2`, `oz_beef_4`, `vol_sugar_2tsp`,
  `vol_pasta_2cups`, `dish_turkey_sub`, `brand_krispy_kreme` and `zero_creatine`.

**Paired absolute error against `kcal_ref`**, on the 131 rows with numbers from both arms:

| Set | n | Baseline (E2B ZS) MAE | LoRA MAE | Baseline median AE | LoRA median AE |
| --- | --- | --- | --- | --- | --- |
| All paired rows | 131 | 30.43 | **100.36** | 6.3 | 7.0 |
| **Sensitivity only:** without `count_walnut_halves` | 130 | 30.51 | 32.12 | | |

One row drives the mean. Without it, the two arms' MAEs are close. The walnut row is excluded only
for this sensitivity line, never from the primary analysis.

**Largest regressions** (LoRA absolute error minus baseline absolute error, kcal):

| Phrase | Ref | Baseline | LoRA | Δ AE | Mechanism |
| --- | --- | --- | --- | --- | --- |
| `count_walnut_halves` "14 walnut halves" | 185 | 204.4 | 9,156.0 | +8,951.6 | multi-item portion × count, see below |
| `count_sausage_3` "3 sausage links" | 224 | 141.5 | 630.4 | +323.9 | LoRA took "smoked link sausage, pork" with its 68 g "1 link (4″ long)" portion × 3 = 204 g; the baseline estimated 27.9 g per breakfast link itself |
| `drink_beer_pint` "a pint of beer" | 204 | 203.5 | 516.0 | +311.5 | "pint" is not in `VOLUME_ML` (`pipeline/compute.py`). The LoRA gave `portion: null`, so `rule_portion` took "1 bottle (40 fl oz)" = 1,200 g. The baseline supplied `grams: 473.18` itself |
| `count_hotdog_2` "two hot dogs" | 604 | 491.6 | 315.8 | +175.8 | LoRA took the hot dog without a bun |
| `piece_pretzel_bag` "a small bag of pretzels" | 108 | 130.8 | 209.6 | +78.8 | portion |
| `g_chicken_150` "150g chicken breast" | 248 | 262.5 | 168.3 | +65.2 | raw chicken breast for a cooked reference |

The largest improvements are `dish_pbj` (−201.5), `piece_pizza_2` (−111.5),
`frac_chicken_half_breast` (−103.8), `brand_clif` (−85.5) and `oz_salmon_6` (−77.4).

**The walnut error, traced** (`eval/results/predictions/*count_walnut_halves*` traces):
1. **Parse (E4B, shared by all arms):** mention "walnut halves", `qty` 14, `unit` null (a count).
2. **Select:** since R6.0 the selector sees `Quantity: 1` and should pick a portion for ONE item.
   Candidate 2, "Nuts, walnuts, english", is the reference entry. Its six shown portions include
   no single-half portion: chopped cup, ground cup, "in shell (7 nuts)", "1 cup shelled (50 halves)"
   = 100 g, pieces cup, and "1 oz (14 halves)" = 28.35 g.
   - The LoRA answered `{"pick": 2, "portion": "d"}`, the 50-halves cup.
   - Untuned E4B (FS and ZS) answered portion `f`, the 14-halves ounce.
   - The baseline answered `{"pick": "3", "portion": null}`.
3. **Compute (`pipeline/compute.grams_for`):** with a count and a chosen portion, the grams are
   `qty × portion.grams`. Every portion is treated as one counted item.
   - LoRA: 14 × 100 g = 1,400 g, giving 9,156 kcal.
   - E4B: 14 × 28.35 g = 396.9 g, giving 2,595.7 kcal.
   - Baseline: no portion, so `rule_portion` took "1 nut" = 2 g from candidate 3, Walnuts excluding
     honey roasted. That is 28 g and 204.4 kcal, in range by way of a per-nut portion.
4. **Root cause:** a portion whose label holds a multi-item count, "(50 halves)" or "(14 halves)",
   combined with a count quantity. The reference entry has no one-item portion, and compute doesn't
   divide by the count in the label. The selector broke the prompt's "portion that matches ONE…"
   rule, but no answer on candidate 2 could be right per item.
   - This is a known class of pipeline issue (the same walnut row already fails for untuned E4B FS and ZS: `pipeline-r64__vllm-gemma-4-e4b__test.trace.jsonl`). It is not
     specific to the LoRA, and **not fixed here**. A fix would be a code change under a new
     pipeline version.

## Cost (estimated; observed billing not checked)

| Item | Basis | Estimate |
| --- | --- | --- |
| Retry training | Container 16:06:23 → about 16:30:40, about 24.3 min on an L4 at an assumed $0.80/h | about $0.32 |
| Evaluation | The serving container ran from 16:31:13 until it scaled down at about 16:36:40 (`modal container list`), about 5.5 min on an L4: Modal wall 222 s plus the idle window | about $0.07 |
| **Retry incremental** | | **about $0.39**, plus small CPU and memory; within the approved $0.35–0.45 |
| Attempt 1 | | about $0.15 |
| **R7b cumulative** | | **about $0.54** |
| R7a | | about $0.15–0.25 |

The preflight reads, Volume downloads and the tokenizer download used no GPU.

## Reproduction (offline, from `nutrition/`)

No model calls; this reads only the prediction files in `eval/results/predictions/`. Save the
following as any local file, for example `r7b_score.py`, and run it from `nutrition/` with the
project venv, for example `python r7b_score.py`. It uses `eval.score.score_item`, `wilson_ci` and
`compare`, and the gate uses the 135 rows without the three malformed rows.

```python
import json, statistics, sys
sys.path.insert(0, ".")
from eval.score import load_items, score_item, compare, wilson_ci
P = "eval/results/predictions/"
A = {"LoRA": "pipeline-r7b__vllm-run-gemma4-e2b-sel-v5-pilot-1-retry1__zs__test",
     "E2B-ZS": "pipeline-r7a__vllm-gemma-4-e2b__zs__test",
     "E4B-ZS": "pipeline-r7a__vllm-gemma-4-e4b__zs__test",
     "E4B-FS": "pipeline-r64__vllm-gemma-4-e4b__test"}
MAL = {"size_pancake_large_2", "vol_sugar_2tsp", "dish_turkey_sub"}
items = load_items("test", candidates=False)          # phrases-test v1 = the R6 dev set
pred = {k: {p["id"]: p for p in map(json.loads, open(P + s + ".jsonl", encoding="utf-8"))} for k, s in A.items()}
S = {k: [score_item(i, pred[k].get(i["id"])) for i in items] for k in A}   # plain files, no fallback
for k in A:
    n = sum(s.get("in_range", False) for s in S[k]); lo, hi = wilson_ci(n, 138)
    print(f"{k} {n}/138 Wilson [{lo:.3f}, {hi:.3f}]")
rest = [i for i in items if i["id"] not in MAL]
for a, b, sub in [("E2B-ZS", "LoRA", items), ("E2B-ZS", "LoRA", rest), ("E4B-ZS", "LoRA", items), ("E4B-FS", "LoRA", items)]:
    ids = {i["id"] for i in sub}
    c = compare(sub, [s for s in S[a] if s["id"] in ids], [s for s in S[b] if s["id"] in ids]); m = c["mcnemar"]
    print(f"{b} - {a}: n={c['n']} {c['diff']:+.3f} [{c['lo']:+.3f}, {c['hi']:+.3f}] "
          f"{a}-only={m['a_only']} {b}-only={m['b_only']} net={m['b_only'] - m['a_only']:+d} p={m['p']:.3f}")
# post hoc paired MAE (not pre-registered)
def kc(p): return p.get("kcal") if p and p.get("valid") and p.get("status") == "ok" else None
sc = [i for i in items if i.get("kcal_range")]
both = [i for i in sc if kc(pred["LoRA"].get(i["id"])) is not None and kc(pred["E2B-ZS"].get(i["id"])) is not None]
for label, rows in (("all", both), ("without walnut (sensitivity)", [i for i in both if i["id"] != "count_walnut_halves"])):
    eb = [abs(kc(pred["E2B-ZS"][i["id"]]) - i["kcal_ref"]) for i in rows]
    el = [abs(kc(pred["LoRA"][i["id"]]) - i["kcal_ref"]) for i in rows]
    print(f"MAE {label}: n={len(rows)} base {statistics.mean(eb):.2f} LoRA {statistics.mean(el):.2f}")
```

Expected output:
- LoRA 98, E2B-ZS 94, E4B-ZS 100, E4B-FS 104;
- LoRA − E2B-ZS net +4 (n = 138) and +2 (n = 135);
- MAE 30.43 against 100.36 (n = 131), and 30.51 against 32.12 (n = 130).

## State left behind

- **`nutrition-runs`:**
  - `gemma4-e2b-sel-v5-pilot-1-retry1/` is complete: adapter, merged, config.yaml, metrics.json and
    wandb.
  - `gemma4-e2b-sel-v5-pilot-1/` is the partial directory from attempt 1, untouched.
- **Local:** the retry YAML, the new selector cache file
  (`eval/cache/pipeline__vllm__run-gemma4-e2b-sel-v5-pilot-1-retry1.jsonl`, gitignored), the four
  `pipeline-r7b__*` outputs, and this report.
  - The run's `config.yaml` and `metrics.json` are on the Volume. Fetch them with
    `modal volume get nutrition-runs /gemma4-e2b-sel-v5-pilot-1-retry1/metrics.json`.
- **Modal:** both training apps `stopped`. The serving app (name redacted) stays
  deployed and was not modified.
