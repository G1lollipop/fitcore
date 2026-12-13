# R8 prefix-caching study: ON vs OFF on the frozen repeated-prompt workload (N13)

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

*Untuned Gemma 4 E4B, vLLM 0.34.0, one NVIDIA L40S container per condition. Both runs took place
on 2026-12-13 between 16:38 and 16:53 UTC, under the [pre-registration](r8-cache-plan.md),
including its dated N12b clarification. One attempt per condition, no retries.*

## Result first

**Primary estimand.** The primary estimand is R, the ratio of median warm requests/s with caching
ON over OFF, at batch size 32. In the fresh N13 pair, **R = 8.73**, with an extreme-ratio range of
8.65–8.94. All figures in this report come from this pair:

| Condition | Median at batch 32 |
| --- | --- |
| ON | 63.58 req/s |
| OFF | 7.28 req/s |

**Pre-registered reading** (R > 1.10). Throughput on this repeated-prompt workload was about 8.7×
higher with prefix caching on than off. The plan's rule therefore labels the earlier N10c
throughput figures, which were measured with caching on in a different container, as
**cache-assisted**. N10c is historical context only and is not part of this comparison.

**Observed quality** at `bs143-rep1`:
- **In range:** 104/138 with ON and 103/138 with OFF. A phrase is in range when the pipeline's
  total kcal falls inside that phrase's reference kcal range (`eval/score.py`). A phrase without a
  kcal estimate counts as out of range.
- **Paired OFF − ON:** −0.7 points [−2.2, 0.0], with exact McNemar 1 vs 0, p = 1.0.

This is one discordant item. It does not establish that the two settings give equivalent quality.

**What R measures:** throughput on prompts the engine had already seen. It does not measure:
- single-request latency;
- cache hit rate (not instrumented);
- the speedup production traffic would get from caching;
- cold starts.

## Provenance

| | ON | OFF |
| --- | --- | --- |
| Run id | `r8-A-pcon-20261213T163812Z-20b5cb` | `r8-A-pcoff-20261213T164353Z-8263d7` |
| Ephemeral app | [ephemeral Modal app id redacted] | [ephemeral Modal app id redacted] |
| App lifetime (UTC, 2026-12-13) | 16:38:28–16:43:20 (292 s), stopped by itself | 16:44:14–16:52:55 (521 s), stopped by itself |
| Client | `modal run --detach`, exit 0, raw returned | same |
| `enable_prefix_caching`, requested / effective | `True` / `True` | `False` / `False` |
| GPU (NVML UUID) | NVIDIA L40S (UUID redacted) | NVIDIA L40S (UUID redacted) |
| Runtime | vLLM 0.34.0, torch 2.14.0+cu130, transformers 5.22.2, CUDA 13.0 | identical |
| KV cache | 17,360 blocks of 64 tokens | 17,360 blocks of 64 tokens |
| Engine load (one observation) | 126.7 s | 142.5 s |
| Calibration, then measured passes | 33.2 s, then 115.0 s | 45.6 s, then 316.3 s |
| Local `raw.json` / `summary.json` (sha256) | `51e50c94…` / `a947ce6c…` | `155aba83…` / `6a0a7c6d…` |

**Artifacts.** The run directories are under `eval/results/r8-cache-runs/`. The official compare
output is
`eval/results/r8-cache-runs/compare-r8-A-pcon-20261213T163812Z-20b5cb-vs-r8-A-pcoff-20261213T164353Z-8263d7.json`
(`34358f80…`). During N13, the Volume copies under `nutrition-runs:/r8-cache/` were fetched once and
compared equal to the local files.

## Validity checks (all passed before any outcome was read)

1. **Effective setting.** The engine reported its own `cache_config.enable_prefix_caching` as exactly
   the requested bool for each condition. The raw payload, the remote manifest and the envelope
   evidence all agree.
2. **Protocol v2.**
   - 143 distinct calibrated provider-token sequences per run.
   - 14 passes per run, in order, 12 of them measured.
   - Token evidence on every reply; finite, ordered timing; every reply finished with `stop`.
3. **Identical calibration across conditions.** Conversation ids, token digests and lengths agree
   in order, 143/143.
4. **Planned runtime.** Both runs used vLLM 0.34.0 on an NVIDIA L40S, with every version reported
   and equal across conditions.
5. **Envelope evidence.** The full envelope validated at dispatch, scoring and comparison.
6. **Workload.** Both runs used the frozen digest `28bd35af…`: 143 unique prompts, of which 138 ids
   are scored.

## Throughput (repeated identical prompts)

**Median requests/s per batch size**, over three repeats (min–max in parentheses):

| Batch | ON | OFF | R = ON / OFF |
| ---: | --- | --- | ---: |
| 1 | 4.82 (4.82–4.83) | 3.23 (3.20–3.23) | 1.50 |
| 8 | 27.31 (27.28–27.33) | 6.40 (6.36–6.41) | 4.27 |
| **32** | **63.58 (63.58–63.80)** | **7.28 (7.14–7.35)** | **8.73** |
| 143 | 118.15 (117.98–118.65) | 7.60 (7.39–7.73) | 15.54 |

The six batch-32 passes behind the primary ratio are listed in
[Check the headline arithmetic yourself](#check-the-headline-arithmetic-yourself).

**Secondary measurements:**

| | ON | OFF |
| --- | --- | --- |
| Singleton in-process chat time, measured `bs1-rep1..3`, median of the per-pass p50 / p95 | 0.212 / 0.214 s | 0.312 / 0.334 s |
| Median provider (`llm.chat`) time per pass, batch 1 / 8 / 32 / 143 | 29.5 / 5.1 / 2.2 / 1.1 s | 44.2 / 22.2 / 19.5 / 18.7 s |
| Median output tokens/s, batch 1 / 8 / 32 / 143 | 61 / 346 / 805 / 1,496 | 41 / 81 / 92 / 96 |
| First singleton after load (one observation, reported apart) | 1.61 s | 1.65 s |

The calibration warm-up and the first singleton are excluded from every other number above. The
singleton times are in-process times for repeated prompts on a warm engine. They are not
user-facing latency.

**Observations, without a claimed mechanism:**
- **Scaling with batch size:**
  - OFF throughput grows 2.36× from batch 1 to batch 143; ON grows 24.5×.
  - In the OFF batch-143 passes, the engine processed about 18,600 prompt tokens/s at 99–100% NVML
    utilization.
  - The ON passes report a nominal 290,000 prompt tokens/s, more than 15× higher.
- **Consistent with prefix reuse, but hits were not measured.** The pattern fits ON reusing cached
  prompt prefixes: every measured prompt is a repeat, averaging about 2,456 tokens. But the
  integration records no hit counters, so no hit rate or per-request reuse was observed. Turning
  the setting off may also change other engine behaviour.

## Output stability and observed quality

The 12 measured passes are compared with `bs1-rep1` as the reference.

- **Within ON:** 142/143 conversations are identical across every measured pass. Conversation 61
  (`vol_black_beans_cup`) differs in 4 batched passes only by its portion label: same food, grams
  and kcal, and no in-range outcome changes.
- **Within OFF:** 142/143 are identical. Conversation 26 (`size_tomato_med`) selects a different food
  in all 9 batched passes, and that item falls out of range.
- **Between ON and OFF:**
  - 141/143 conversations are identical in every measured pass.
  - All three batch-1 passes are identical.
  - The only differences are conversations 26 and 61, as described above.

**Quality at `bs143-rep1`** (138 scored ids, no fallback):

| | ON | OFF |
| --- | --- | --- |
| In range | 104 | 103 |
| In range across the 12 measured passes | 104–104 | 103–104 |
| MAE on own numeric items (n) | 46.88 kcal (132) | 46.91 kcal (132) |
| MAE on the common subset (n = 132; no item is numeric in only one condition) | 46.88 kcal | 46.91 kcal |
| Errors over 100 kcal; maximum absolute error | 13; 2,410.7 kcal | 13; 2,410.7 kcal |
| Malformed replies | 0 | 0 |

**Paired OFF − ON:** −0.7 points [−2.2, 0.0]. The one discordant item is `size_tomato_med`, which is
in range only with ON; McNemar p = 1.0.

The passes repeat the same prompts in one engine, so they are repeated measurements, not
independent samples. With 138 items and one discordant pair, the data do not show a difference in
quality. They also cannot show that quality is the same.

## What this design supports, and what it does not

**One container per condition.**
- The condition is confounded with the container, the host and the GPU instance.
- Each condition has one container, so this study cannot estimate container-to-container variation.
- Neither the within-run spread nor any historical run bounds it.
- R has no confidence interval.

**Fixed order.**
- ON always ran first, and OFF started about six minutes later.
- Platform or time effects are not controlled and cannot be ruled out.

**Repeated inputs.**
- Before the first measured pass, conversation 0 had been seen twice and every other conversation
  once.
- R therefore describes this repeated-prompt workload only.
- Real traffic shares the system prompt and few-shot examples but brings a new phrase every time.
- This study says nothing quantitative about such a workload.

**No hit counters.** The supported statement is "throughput was about 8.7× higher with the setting
on". "Cache hits caused an 8.7× speedup" is not supported, and a hit rate is not reported.

**Quality.** The observed difference is one item; see the previous section.

## Cost (estimates)

All costs assume an L40S rate of about $1.95/h. That is a historical planning rate, never checked
against billing; no charges were verified.

| Item | Estimate |
| --- | --- |
| ON | about **$0.16** (292 s); planned $0.16–0.23 |
| OFF | about **$0.28** (521 s); planned $0.17–0.36 |
| N13 total | about **$0.44** |
| R8 cumulative, N10 to N13 | about **$0.88**, against an approved limit of $1.05 |

## Check the headline arithmetic yourself

You need only this table and a calculator. It holds the six measured batch-32 passes, three per
condition. Each pass sends all 143 prompts in 5 calls (4 × 32 + 15).

**Definitions:**
- A pass's wall time is the end of its last call minus the start of its first call. Both are read from
  `time.perf_counter` inside the GPU container and recorded in each run's `raw.json`.
- Throughput is requests divided by wall time.

| Condition | Repeat | Requests | Wall time (s) | Throughput (req/s) |
| --- | --- | ---: | ---: | ---: |
| ON | 1 | 143 | 2.249215 | 63.5777 |
| ON | 2 | 143 | 2.248989 | 63.5841 |
| ON | 3 | 143 | 2.241233 | 63.8042 |
| OFF | 1 | 143 | 19.462791 | 7.3474 |
| OFF | 2 | 143 | 20.034684 | 7.1376 |
| OFF | 3 | 143 | 19.636196 | 7.2825 |

**Steps:**
1. **Throughput of each pass:** 143 ÷ wall time, for example 143 ÷ 2.249215 = 63.5777.
2. **Median of each condition:** the middle of three values.
   - ON median = 143 ÷ 2.248989 = **63.584** req/s.
   - OFF median = 143 ÷ 19.636196 = **7.2825** req/s.
3. **Ratio:** R = 63.584 ÷ 7.2825 = **8.731**. Every pass has the same 143 requests, so R also
   equals the median OFF wall time divided by the median ON wall time: 19.636196 ÷ 2.248989 = 8.731.
4. **Extreme-ratio range:**
   - fastest ON pass over slowest OFF pass: 63.8042 ÷ 7.1376 = 8.939;
   - slowest ON pass over fastest OFF pass: 63.5777 ÷ 7.3474 = 8.653.

**What this check does and does not cover:**
- **It checks:** the arithmetic from the recorded pass timings to the headline figures.
- **It does not check:**
  - that the timings are genuine;
  - that each reply is bound to the correct prompt (token evidence);
  - the quality scores;
  - that rerunning inference would give similar numbers.
- **What those need:**
  - validating tokens and timings needs the full run files and the offline `compare` command
    (next section);
  - scoring also needs the frozen local inputs;
  - rerunning inference needs a GPU and new, separately approved runs, which would produce
    new measurements rather than these.

## Reproduce the comparison offline

**What you can rerun.** This rebuilds the comparison from the saved run files and the frozen local
inputs. It does not repeat the GPU runs.

**Requirements** (from `nutrition/`, in this checkout):
- **The project venv,** with the repository's pinned dependencies.
- **Tracked frozen inputs:**
  - `eval/results/predictions/pipeline-r64__vllm-gemma-4-e4b__test.trace.jsonl`;
  - `eval/sets/phrases-test.jsonl`, the non-sealed R6 dev set.
- **Local build outputs that git ignores:**
  - `data/build/catalog-r3.jsonl`;
  - `data/build/catalog-emb-32a1b79133c3.npy`.

  R8 refuses to rebuild either one, and the frozen workload digest is checked on every load. A
  fresh clone therefore does not contain them. This document does not claim that rebuilding them
  reproduces the digest.
- **The untracked run directories** under `eval/results/r8-cache-runs/`.

**The read-only command:**

```powershell
$env:HF_HUB_OFFLINE = '1'; $env:PYTHONIOENCODING = 'utf-8'
.\.venv\Scripts\python.exe -m eval.r8_cache_driver compare --run-on r8-A-pcon-20261213T163812Z-20b5cb --run-off r8-A-pcoff-20261213T164353Z-8263d7 > $env:TEMP\r8-compare.json
```

**Checked in N14:**
- The command, run with `HF_HUB_OFFLINE=1`, writes stdout byte-identical to the saved compare JSON.
  It writes no files of its own; the PowerShell redirect writes the output.
- It re-validates both runs completely and recomputes every throughput, stability and quality
  figure above.

**What compare reads and what it ignores.**
- **Reads, from each run directory:** `request.json`, `cache_request.json`, `raw.json` and
  `condition_evidence.json`.
- **Ignores:** `dispatch.json`, `client.json`, `summary.json` and the saved compare JSON.

**Rescoring one condition.** `python -m eval.r8_cache_driver score` writes `summary.json` exactly
once and refuses if the file exists, so it is not part of the reproduction path. A read-only
equivalent is:

```powershell
.\.venv\Scripts\python.exe -c "from eval import r8_cache_driver as cd; import json; print(json.dumps(cd.score('r8-A-pcon-20261213T163812Z-20b5cb', write=False)))"
```

Apart from an added `condition` field, its result equals the saved `summary.json`. N14 checked this
for both runs.

**Facts from the launch records.** These come from the author's local launch and monitoring
records for the two runs, which are not published in this repository, not from the run files. A
reader can check them neither by arithmetic nor with the run files:
- app ids and app lifetimes;
- client exit codes;
- stop deadlines;
- the Volume equality check;
- the spend estimates.
