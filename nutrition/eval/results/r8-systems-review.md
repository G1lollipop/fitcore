# R8 case study: benchmarking a small-model food selector on one GPU

*An engineering review of FitCore's nutrition model v2 inference work (R8). It is based on two sets
of verified runs, both on 2026-12-13 (UTC): the N10c model pilot and the N13 prefix-caching study.*

## In 30 seconds

I benchmarked the LLM step of a nutrition-logging pipeline, the step that picks the matching USDA
food, on a single NVIDIA L40S GPU with vLLM. Each run went through guarded, single-attempt GPU jobs
whose results can be re-checked offline.

- **Model choice (N10c).** The larger Gemma 4 E4B was in range on 104 of 138 test phrases, against
  89 for the smaller E2B (p = 0.0015). A phrase is "in range" when the pipeline's total kcal falls
  inside its reference kcal range. E2B was 1.4–1.9× faster, but quality decided the model.
- **The benchmark concern.** My benchmark repeated the same prompts, which lets vLLM reuse cached
  work. So I ran a pre-registered control with that cache switched off.
- **Observed effect (N13).** With caching on, throughput was **8.7× higher** at batch size 32 (63.6
  vs 7.3 requests/s). The in-range count was 104 vs 103 of 138.
- **What it changes.** The earlier speed figures are now labelled cache-assisted rather than raw
  model speed.

Total GPU spend for R8 was about $0.88, estimated (not checked against billing).

## For engineers: where the evidence is

| Question | Read |
| --- | --- |
| What was planned, before any data? | [R8 plan](r8-inference-plan.md), [prefix-caching pre-registration](r8-cache-plan.md) |
| Model comparison (E4B vs E2B) | [v2 pilot report](r8-ab-pilot-v2.md); offline re-analysis: `python -m eval.r8_cache_analysis` |
| Prefix caching ON vs OFF | [cache study](r8-cache-study.md): provenance, validity checks, all tables, offline reproduction |
| Can I check the 8.73× myself? | [six-pass arithmetic check](r8-cache-study.md#check-the-headline-arithmetic-yourself), calculator only |
| The failed first attempt | [v1 pilot](r8-ab-pilot.md) |
| Code | `serve/r8_bench_core.py` and `serve/r8_cache_core.py` (container side); `eval/r8_driver.py` and `eval/r8_cache_driver.py` (local validation, scoring, comparison) |
| Tests (offline, simulated engine) | `eval/tests/test_r8_*.py`, 316 tests |
| Launch records, app ids, spend | Unpublished local launch and monitoring records for the N10c and N13 runs; not in this repository, so these facts cannot be checked from it |

The run artifacts themselves (`eval/results/bench/`, `eval/results/r8-cache-runs/`) are local files.
They are not in git.

## Decision first

- **Quality decides the model.** Keep **untuned Gemma 4 E4B** as the selector's quality reference.
  - On the frozen dev workload in N10c, E4B scored **104/138** in range against E2B's **89/138**:
    paired −15 items for E2B, exact McNemar p = 0.0015.
  - E2B is faster: 1.94× the requests/s at batch 1 and 1.36× at batch 143, both measured with
    caching on.
- **N10c's throughput figures are cache-assisted.**
  - **Why that was a concern:** every N10c measured pass repeated prompts the engine had already
    seen, with vLLM's prefix caching on.
  - **The control (N13):** a pre-registered pair of fresh E4B runs, one per condition, with the
    setting ON and OFF.
  - **The result:** median throughput at batch 32 was 8.73× higher with ON.
  - **What changes:** under the pre-registered rule, N10c's speed figures are labelled
    cache-assisted. The N13 OFF figures are this workload's no-reuse reference. See
    [the cache study](r8-cache-study.md).
- **What this is not:**
  - not a production deployment;
  - not an online-latency or cold-start study;
  - not a measurement of new user phrases;
  - not a measured cache-hit rate.

**Limitations:**
- one container per run and condition;
- three repeats inside one engine;
- one engine-load observation per run;
- prices are an unverified planning rate;
- the dev set had already been used for tuning in earlier rounds (R6–R7).

## What was measured

The workload is the **frozen R6 dev few-shot selection workload**:
- 166 phrases, 154 food occurrences, deduplicated to **143 unique selector prompts**;
- **138 scored** phrase ids;
- each prompt holds a system instruction, few-shot examples and the candidate USDA entries; the model
  answers with a short JSON pick and portion;
- prompts average about 2,456 tokens, and replies about 12 tokens.

**Arms:**

| Arm | Model | Revision |
| --- | --- | --- |
| A | `google/gemma-4-E4B-it` | `4ecc2ba63bcac23ba4a767fc87025b1450f84c9c` |
| B | `google/gemma-4-E2B-it` | `4adf15748de9e1a0097b6274cee9c15836c41c37` |

**Setup:** vLLM 0.34.0 offline `llm.chat`, greedy decoding with at most 200 tokens, one NVIDIA L40S
per run.

**Schedule:** each run makes 14 passes over the 143 prompts:
1. **First singleton:** conversation 0 alone, excluded.
2. **Calibration warm-up:** 143 isolated singleton calls, excluded.
3. **Measured passes:** 3 repeats × batch sizes 1, 8, 32 and 143. The last call of a pass may be
   partial: batch 8 ends with 7, batch 32 with 15.

```mermaid
flowchart LR
    subgraph Local["Local checkout (offline)"]
        W["Frozen workload<br/>143 prompts, digest-checked"] --> P["prepare<br/>request.json"]
        P --> D["dispatch<br/>dispatch.json marker"]
        R["recover<br/>(lost client)"] --> S
        D --> S["score / compare<br/>validate_raw + frozen scorer"]
    end
    subgraph GPU["One ephemeral L40S container"]
        C["claim run id<br/>(committed)"] --> E["build vLLM engine"]
        E --> K["calibrate provider token ids<br/>first singleton + 143 isolated calls"]
        K --> M["12 measured passes<br/>bind outputs by exact tokens"]
        M --> J["normalize to plain JSON<br/>persist + commit raw.json"]
    end
    D -- "request (trusted constants re-checked)" --> C
    J -- "return value" --> D
    J -. "Volume copy" .-> R
```

## Model comparison (N10c, verified; caching on)

**Batch scaling.** Median requests/s over three repeats, with the range in parentheses. All measured
with prefix caching on and repeated prompts, so these figures are cache-assisted:

| Batch | E4B req/s | E4B speedup vs 1 | E2B req/s | E2B speedup vs 1 | E2B/E4B |
| ---: | --- | ---: | --- | ---: | ---: |
| 1 | 4.62 (4.62–4.64) | 1.00× | 8.97 (8.96–8.97) | 1.00× | 1.94 |
| 8 | 26.78 (26.75–26.88) | 5.79× | 47.67 (47.36–48.34) | 5.32× | 1.78 |
| 32 | 60.74 (60.50–61.10) | 13.14× | 105.92 (101.50–107.22) | 11.81× | 1.74 |
| 143 | 118.63 (117.73–119.32) | 25.66× | 160.97 (160.37–162.33) | 17.95× | 1.36 |

![Requests per second against batch size for E4B and E2B](r8-figures/batch-scaling.svg)

*Figure: N10c median requests/s against batch size (log scale); whiskers show the minimum and
maximum of three repeats. It is generated deterministically from the raw results by
`python -m eval.r8_cache_figures`. Repeated identical prompts, prefix caching on.*

**Latency and quality:**

| | E4B | E2B |
| --- | --- | --- |
| Singleton in-process chat time, p50 / p95 per measured pass | 0.221 / 0.223 s | 0.111 / 0.119 s |
| First request after engine load (one observation) | 1.68 s | 1.64 s |
| Engine load (one observation) | 142.7 s | 135.5 s |
| In range at `bs143-rep1` | **104/138** | **89/138** |
| In range across the 12 measured passes | 103–104 | 89–90 |
| MAE on own numeric items (n) | 46.9 kcal (132) | 62.9 kcal (136) |
| MAE on the 132 items numeric in both | 46.9 kcal | 62.5 kcal |
| Errors over 100 kcal | 13 | 20 |
| Malformed replies; finish reasons | 0; all `stop` | 0; all `stop` |
| Conversations identical across the 12 measured passes | 141/143 | 135/143 |

**Paired quality:** B − A in range at `bs143-rep1` is **−10.9 points** [−17.4, −4.3]. A was in range
alone on 18 items and B on 3; exact McNemar p = 0.0015. All 12 measured passes agree within one item.
They are repeated measurements of the same engines, not independent samples.

**Where the time goes:**
- the provider's `llm.chat` span is 99.6% of a batch-1 pass and 92.0% of a batch-143 pass for E4B
  (89.1% for E2B);
- the rest is the adapter's output binding, about 0.1 s per pass;
- NVML reported mean device utilization of 86–96% during measured passes. That is a busy counter,
  not a measure of compute efficiency.

**Variation within a model.** Batched passes change a few replies relative to the batch-1 reference:

| Model | Conversations that ever change | Effect |
| --- | --- | --- |
| E4B | 2 | One different food (a tomato entry) in one pass flips one in-range outcome. In 8 passes the black-beans reply names the "1 cup" portion where the reference names none; both resolve to 180 g and the same kcal. |
| E2B | 8 | Different foods and text-only reorderings. One avocado item flips in range in three passes, including the warm-up. |

These are observed, not explained: no claim is made about batch numerics, hardware or caching. The
historical E2B control was 91 on an L4, against 89 here; the reason is not established.

**Illustrative cost** (estimates; rate $1.95/h for an L40S assumed and never checked against
billing; built from N10c's cache-assisted call times):

| Item | E4B | E2B |
| --- | --- | --- |
| Fully warm, per 1,000 selections, batch 143 | $0.0046 | $0.0034 |
| Fully warm, per 1,000 selections, batch 1 | $0.117 | $0.060 |
| One window of 100 selections, batch ≤ 143 | about $0.126 | about $0.122 |

**Window assumptions:** 30 s container start (assumed), the observed engine load, the observed call
times at observed fills, and a 60 s idle tail (assumed).

**Takeaway (modeled, not measured).**
- **What dominates:** in the modeled small windows, engine load and the assumed idle tail are the
  largest terms. In these models, batching matters only once the engine stays busy.
- **Cold start:** none was measured beyond one engine-load observation per model.
- **Singletons:** they are never charged at the full-batch rate. Their cost comes from the observed
  batch-1 call time.
- **Sensitivity:** across the sensitivity grid (load, rate, idle and start), the 100-selection window
  ranges from $0.04 to $0.43.
- **Cache-assisted inputs:** the warm per-1,000 figures use cache-assisted throughput. With N13's
  OFF throughput they would be higher, but they were not recomputed here.

## Prefix caching ON vs OFF (N13, verified)

**Design:**
- two fresh E4B runs on 2026-12-13, ON then OFF, one L40S container each;
- the same frozen workload, protocol and runtime;
- the setting's effective value was read back from the engine, and calibrations were identical
  across the two runs.

| Batch | ON req/s | OFF req/s | ON / OFF |
| ---: | --- | --- | ---: |
| 1 | 4.82 | 3.23 | 1.50 |
| 8 | 27.31 | 6.40 | 4.27 |
| **32 (primary)** | **63.58** | **7.28** | **8.73** (range 8.65–8.94) |
| 143 | 118.15 | 7.60 | 15.54 |

**Check it yourself.** The [arithmetic check](r8-cache-study.md#check-the-headline-arithmetic-yourself)
lists the six batch-32 pass timings, so the medians and the 8.73 ratio can be recomputed with a
calculator.

**Observed quality** at `bs143-rep1` (in range): ON 104/138 and OFF 103/138. OFF − ON is −0.7 points
[−2.2, 0.0], with one discordant item (p = 1.0). This is not evidence of a difference, and not a
demonstration of equivalence.

**What it supports:** "throughput on this repeated-prompt workload was about 8.7× higher with the
setting on". The OFF engine barely scales with batch size (2.36× from batch 1 to 143) while NVML
reports it near 100% busy. That is consistent with reuse of cached prompt prefixes.

**What it does not support:**
- a cache-hit rate (not instrumented);
- latency for users;
- the speedup production traffic would see;
- any bound on container-to-container or order effects (one container per condition, ON always
  first).

## The failure and the recoveries

1. **The output-binding failure (N10, protocol v1).**
   - **What happened:** the runner bound each vLLM output to its prompt by comparing token ids
     against a *local* re-implementation of the chat template. On the first hardware request, vLLM's
     prompt token ids differed, and the run **failed closed** before measuring anything (about
     $0.14). The exact difference was unknowable, because the failure record held no token
     evidence.
   - **The fix (protocol v2):** stop predicting tokens. During calibration, exactly one request is in
     flight, so the provider's own `prompt_token_ids` can be recorded for that conversation. All 143
     sequences must be distinct before measurement. Measured outputs are then bound by exact tokens
     within each batch, and input order is restored.
   - **New evidence:** calibration digests are persisted and re-checked on adoption, scoring and
     comparison. Failures carry bounded diagnostics.
2. **A transport failure that was not a measurement failure (N10c).**
   - **What happened:** both v2 runs succeeded and persisted valid results to the Volume, but the
     local client could not unpickle the returned object: "'torch' module is not available".
   - **Recovery:** both results were fetched from the Volume and adopted after full validation,
     with no relaunch.
   - **The likely mechanism** (a credible mechanism, not proven for the lost payload): a container
     `str` subclass, torch's `TorchVersion`, survived into the return value. The first hypothesis, a
     dtype, was wrong and was withdrawn.
   - **The fix (N11):** normalize the result once through strict JSON, then persist and return that
     same object. A regression test uses a container-only `str` subclass across a pickle boundary.
   - **Hardware confirmation:** in N13 both detached clients exited 0 and received their results,
     so no recovery was needed.

**Guards added for the cache study before it ran (N12b, offline):**
- `compare` refuses two conditions whose ordered provider-token calibrations differ, even when each
  run is internally consistent;
- real runs must match the planned runtime (vLLM 0.34.0, NVIDIA L40S, every version reported);
- recovery after a crash between any two local writes completes by running `recover` again. Files
  already present must be identical, conflicts are refused without change, and nothing is
  relaunched.

**Guards that held:**
- exclusive claim and dispatch markers;
- trusted workload constants;
- persistence before return;
- recovery by run id instead of relaunching;
- one attempt per run, with a spending stop rule.

**Total R8 spend:** about $0.88 (estimated, never checked against billing). That is $0.14 for the
failed v1 attempt, about $0.30 for N10c and about $0.44 for N13, under an approved $1.05 limit.

## An interview answer: "How do you know your benchmark measured what you think?"

> "My benchmark sent the same 143 prompts over and over with vLLM's prefix caching on, so I couldn't
> tell how much of the throughput came from reusing earlier work. So I pre-registered a control:
> fresh runs, identical except for that one setting, which I read back from the engine. At batch 32,
> throughput was 8.7 times higher with caching on, 63.6 against 7.3 requests per second, and the
> in-range count was 104 against 103 of 138. I relabelled the earlier figures as cache-assisted. I
> didn't measure a hit rate, and with one container per condition I can't separate container
> effects. The open question is how much of the gap remains when only the shared system prompt and
> few-shot examples repeat and each user phrase is new. I'd test that with unseen phrases, hit
> counters and several containers per condition."

That shared-prefix experiment is an open question, not a plan. It has not been designed in detail,
approved or run, and no result for it is predicted here.

## Reproduce (offline)

From `nutrition/`, in this checkout. The run directories and the gitignored local catalog build
(`data/build/catalog-r3.jsonl` and its embedding file) must be present.

```powershell
$env:HF_HUB_OFFLINE = '1'
.\.venv\Scripts\python.exe -m eval.r8_cache_analysis --run-a r8-A-20261213T041405Z-284c4a --run-b r8-B-20261213T042030Z-8a322e
.\.venv\Scripts\python.exe -m eval.r8_cache_figures --run-a r8-A-20261213T041405Z-284c4a --run-b r8-B-20261213T042030Z-8a322e --out eval/results/r8-figures --check
.\.venv\Scripts\python.exe -m eval.r8_cache_driver compare --run-on r8-A-pcon-20261213T163812Z-20b5cb --run-off r8-A-pcoff-20261213T164353Z-8263d7
.\.venv\Scripts\python.exe -m pytest -q eval/tests/test_r8_bench.py eval/tests/test_r8_core.py eval/tests/test_r8_driver.py eval/tests/test_r8_cache_core.py eval/tests/test_r8_cache_driver.py eval/tests/test_r8_cache_analysis.py eval/tests/test_r8_cache_validity.py
```

**What these commands check:**
- **The analysis (N10c)** re-validates both runs, recomputes every figure in the model comparison,
  and checks itself against each run's saved summary and the input file hashes.
- **`--check`** regenerates the figure and compares it byte for byte.
- **`compare` (N13)** re-validates both cache runs and prints the comparison. Its output equals the
  saved compare JSON byte for byte.
- **None of them writes a file.** The figure command with `--check` only compares.

The write-once `score` command is not part of this path. [The cache study](r8-cache-study.md) lists
the exact prerequisites, and which facts come only from the launch records.

**Evidence:**
- [R8 plan](r8-inference-plan.md)
- [failed v1 pilot](r8-ab-pilot.md)
- [v2 pilot report](r8-ab-pilot-v2.md)
- [prefix-caching pre-registration](r8-cache-plan.md)
- [prefix-caching study](r8-cache-study.md)
- run artifacts in `bench/` and `r8-cache-runs/` (local, not in git)

## Measured against proposed

| Measured | Proposed, not run |
| --- | --- |
| Warm, repeated-prompt throughput and in-process singleton time for E4B and E2B on one L40S each (N10c, caching on) | Shared-prefix workload with unseen user phrases |
| Paired quality on 138 dev ids (N10c; N13 per condition) | Cache-hit counters (not instrumented) |
| Prefix caching ON vs OFF for E4B, one container each (N13; R = 8.73 at batch 32) | Several containers per condition in alternating order |
| One engine-load and one first-request observation per run | Online serving, cold-start distribution, E2B on an L4 |
