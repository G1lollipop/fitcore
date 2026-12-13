# R8 prefix-caching study: pre-registration (N12; not run, no spend authorized)

**Status:** this design was registered on 2026-12-13, before any data for it exists, and its validity
rules were tightened the same day, still before any data (N12b; see the dated clarification below). The
integration (stage C of N12) is implemented and tested offline with simulated engines only. Nothing
has run on hardware. Running it needs the project owner's explicit approval of the budget below; this document
authorizes nothing.

## Question

N10c measured warm throughput for untuned Gemma 4 E4B on one L40S
([r8-ab-pilot-v2.md](r8-ab-pilot-v2.md)). Every measured pass repeated prompts the engine had
already seen, with vLLM's prefix caching **on**. Cache hits were not recorded.

**Question:** for this frozen workload of repeated identical prompts, how much does the measured
warm throughput depend on the prefix-caching setting?

**What this study does not answer:** the throughput of new user phrases, of partly shared prompts,
or of online serving.

## Conditions (exactly two)

| | ON | OFF |
| --- | --- | --- |
| Model | `google/gemma-4-E4B-it@4ecc2ba63bcac23ba4a767fc87025b1450f84c9c` (arm A's pins) | same |
| Hardware | one Modal L40S container | one separate L40S container |
| Engine | fresh `vllm.LLM`, vLLM 0.34.0, frozen `ENGINE_KW` **plus `enable_prefix_caching=True`** | fresh engine, frozen `ENGINE_KW` **plus `enable_prefix_caching=False`** |
| Run id | `r8-A-pcon-<UTC>-<hex>` | `r8-A-pcoff-<UTC>-<hex>` |

**Fixed in both conditions** (identical to N10c):
- **Workload:** the frozen FS workload (pipeline r6.4, prompt r2-p2, catalog r3), 143 unique selector
  conversations in workload order, digest `28bd35af…`.
- **Protocol:** protocol-v2 calibration (the first singleton, then 143 isolated singleton calls) and
  the 14-pass schedule (first singleton, warm-up, then 3 × batch {1, 8, 32, 143}).
- **Decoding:** temperature 0, 200 maximum tokens, `enable_thinking: false`.
- **Measurement definitions:** in-process chat time around the adapter, provider time around
  `llm.chat`, nearest-rank percentiles, and the frozen scorer.

**The ON control is fresh.** N10c's arm A also ran with caching on, but it is historical context only
and is not one of the two conditions: it ran in another container on another day.

**Order:** ON first, then OFF. If ON fails, the infrastructure problem shows up in the condition
that matches N10c; OFF is the condition that is new.

## Estimand and outcomes

**Primary estimand:** the ratio **R = median warm requests/s with ON ÷ median warm requests/s with
OFF, at batch size 32**.
- Each median is over the three measured batch-32 passes of one engine; each pass is 143 requests in
  5 calls (4 × 32 + 15).
- The extreme-ratio range [min ON / max OFF, max ON / min OFF] is reported with it.

**Why batch 32:**
- **Not batch 1:** at batch 1, per-call fixed costs dominate.
- **Not batch 143:** at batch 143 the wrapper's output binding is about 8–11% of pass wall time in
  N10c, and the pass is a single call.
- **Batch 32 is mid-scale:** it has several calls per pass and a tight within-run spread in N10c
  (60.50–61.10 requests/s for E4B).

**Secondary outcomes** (descriptive, no multiplicity claims):
1. R at batch 1, 8 and 143.
2. Singleton p50 and p95 in-process chat time for each measured singleton pass (`bs1-rep1..3`) in
   each condition. The first singleton and the calibration warm-up are reported apart, as excluded
   calibration, and never enter a measured summary.
3. Provider time (`llm.chat` span) per batch size; output tokens/s per batch size.
4. **Output stability:**
   - replies identical between ON and OFF, per pass label;
   - within each condition, conversations identical across all 12 measured passes and against
     `bs1-rep1`;
   - whether changed texts change the selected food, portion or kcal outcome (the stage-A
     classification).
5. **Quality and tails:** `bs143-rep1`, all 138 scored ids, no fallback.
   - In range for OFF − ON, paired, with bootstrap CI and exact McNemar.
   - Errors over 100 kcal and the maximum absolute error.
   - MAE on each condition's own numeric items and on the common subset, each with its n, and the ids
     numeric in only one condition.
6. **Engine load** (`engine_init_s`) and first-request time (the first singleton), reported separately
   and never inside a ratio.

**Where each outcome is computed** (reconciled with the code in N12b). `compare` prints one JSON
object; `score` writes one condition's `summary.json` (quality per pass, determinism against
`bs1-rep1`, timing) and prints its headline fields.

| Outcome | `compare` JSON path |
| --- | --- |
| Primary R and extreme-ratio range | `primary` |
| 1. R at every batch size | `secondary.ratio_on_over_off_by_batch` |
| 2. Singleton p50/p95, measured; calibration apart | `secondary.singleton_s.{on,off}` (`measured_by_pass`, `excluded_calibration_by_pass`) |
| 3. Provider time; output tokens/s | `secondary.provider_s_median_by_batch`, `secondary.output_tokens_per_s_median` |
| 4. Stability and change classes (12 measured passes only) | `secondary.stability` (`within_condition`, `between_conditions_on_vs_off`) |
| 5. Quality, tails, own and common-subset MAE with n | `secondary.quality`, `secondary.paired_off_minus_on` |
| 6. Engine load, first singleton | `load_reported_separately` |
| Denominators | `denominators` |
| Validity record, environment, device UUID, GPU blocks | `validity`, `environment` |

## Interpretation rules (stated before data)

**Reading R:**

| R at batch 32 | Statement allowed |
| --- | --- |
| 0.90 ≤ R ≤ 1.10 | "On this repeated-prompt workload, the measured warm throughput did not depend materially on the prefix-caching setting at batch 32." |
| R > 1.10 | "The N10c throughput figures for this workload are higher with prefix caching on than off, by a factor of about R." The OFF figures become the no-reuse reference for this workload, and N10c throughput is labelled cache-assisted. |
| R < 0.90 | Reported as unexpected, with no mechanism claimed. |

- **Why the 10% band:** it is wider than the within-run spread observed in N10c (about 1% for E4B and
  about 5.5% for E2B at batch 32).
- **What it can't do:** container-to-container variation is unknown, because there is one container
  per condition. Statements therefore stay at "consistent with", never "caused by cache hits".
- **Quality:** a quality difference is reported descriptively. Identical outputs are the expected
  outcome, but no claim is made either way before the data.

## Validity checks (all must pass before any outcome is read)

1. **Effective setting:**
   - The engine's effective `cache_config.enable_prefix_caching` is read immediately after
     construction and must be exactly the condition's `bool`. Otherwise the run stops before its
     first singleton.
   - The persisted inner payload, the remote condition manifest and the envelope must all agree with
     the request on adoption, scoring and comparison.
   - String booleans, integers, None and a missing attribute are rejected.
   - The effective value is never inferred from the requested flag.
2. **Protocol v2:** full validation of each inner payload: 143 distinct calibrated sequences, token
   evidence on every reply, 14 passes, call ranges, timing order.
3. **Calibration across conditions:** the two conditions' ordered calibration records (conversation
   ids, provider token digests and lengths) must be identical. `compare` refuses a difference before any
   ratio, with a bounded diagnostic. (Stricter than first registered; see the clarification below.)
4. **Same environment:** the two runs must have the same pins, plan, workload, vLLM, torch,
   transformers, CUDA and device name (`compare` refuses otherwise). Each real run must also match the
   planned runtime on its own: vLLM 0.34.0 on an NVIDIA L40S, every version reported (never
   "unavailable"), and the NVML device name equal to the torch device name when NVML is available.
   Two runs that both lack a value do not pass as "equal". The NVML device UUID, effective settings
   (including the GPU block count) and any deviation from N10c arm A's torch, transformers and CUDA
   versions are reported for both.
5. **Envelope evidence:** scoring and comparison require a successful envelope record
   (`condition_evidence.json`) checked in full (exact keys, schema, protocol, condition, flag, engine
   keyword arguments, effective setting) whose payload digest names the adopted `raw.json`. A remote
   manifest alone never replaces it. Failed and partial runs are kept locally for diagnosis only.
6. **Cache-hit counters:** reported only if observable. The current integration does not record vLLM
   prefix-cache hit metrics. Adding them would be a separate, reviewed change, so without it no
   statement about actual cache hits is possible.

## Pre-run clarification (2026-12-13, N12b; before any data for this study exists)

An offline review of the registered design found two gaps, and the rules above were tightened
**before any run**. No outcome, estimand, interpretation band, budget or stop rule changed.

1. **Calibration identity is now a validity rule, not a reported difference.** Before, a
   self-consistent OFF run whose provider tokens differed for one conversation (calibration digest,
   every reply's evidence and the envelope digest all changed together) still produced a primary
   ratio. Now `compare` refuses unless the ordered conversation ids, token digests and lengths of the
   two calibration records are identical, and the error names the differing positions (at most 5, with
   12-character digest prefixes).
2. **Runtime pins are checked against the plan, not only against each other.** Two runs that both
   reported "unavailable", or both ran another vLLM or GPU, used to compare as "equal".
3. **Envelope evidence is required and checked in full** at dispatch, recovery, scoring and comparison
   (validity check 5).
4. **Recovery is resumable.** A client lost after `condition_evidence.json` but before `raw.json` made
   recovery fail with `FileExistsError`. Recovery now checks every fetched and every existing file
   first, accepts identical files already present, refuses conflicts without changing anything, fills
   only missing files, and can be repeated. It never launches a job and never touches `dispatch.json`
   or `client.json`.

## Confounds and limitations

- **One container per condition:** the condition effect can't be separated from container, host or
  GPU-instance effects. For example, E4B engine load was 170.1 s in N10 and 142.7 s in N10c on
  different containers. The study has no confidence interval for R, only within-run ranges.
- **Ordering:** ON always runs before OFF, in separate containers minutes apart. Time-of-day or
  platform drift is not controlled.
- **What the setting changes:** disabling prefix caching may also change scheduling, memory
  accounting or kernel paths. The contrast is "this setting", not "cache hits alone".
- **Generalization:**
  - every measured prompt is a repeat (before the first measured pass, conversation 0 was seen twice
    and the others once);
  - real traffic shares a system prompt and few-shot examples but brings a new phrase each time;
  - R bounds the reuse effect for *this* workload only;
  - nothing here is a novel-prompt, online-latency or cold-start figure.
- **Model scope:** E4B only. E2B and arm C (E2B on an L4) are out of scope.

## Implementation (stage C, offline)

| Piece | File |
| --- | --- |
| Container side, composed from the tested R8 core: request validation, condition manifest, engine binding and effective check, envelope | `serve/r8_cache_core.py` |
| Never-deployed Modal entry, `--execute` required, `retries=0` | `serve/r8_cache_modal.py` |
| Local prepare, dispatch (via the unchanged `r8_driver.dispatch` marker), recover, score, compare | `eval/r8_cache_driver.py` |
| Tests with an independent simulated engine | `eval/tests/test_r8_cache_core.py`, `eval/tests/test_r8_cache_driver.py`, `eval/tests/test_r8_cache_validity.py` (N12b: calibration, pins, envelope, resumable recovery, secondary outcomes) |

**Volume layout** (separate from the historical `/r8-bench/`):
- `/r8-cache/envelopes/<run id>/condition.json`, written and committed before any claim or engine;
- `/r8-cache/r8-bench/<run id>/raw.json`, the unmodified inner protocol-v2 payload;
- `/r8-cache/envelopes/<run id>/envelope.json`.

**Local runs:** they live in `eval/results/r8-cache-runs/<run id>/`.

**Commands (future; each launch needs approval):**

```powershell
# from nutrition/
.\.venv\Scripts\python.exe -m eval.r8_cache_driver prepare --condition on           # free, dry
.\.venv\Scripts\modal.exe run --detach serve/r8_cache_modal.py --run-id <ON id> --execute
.\.venv\Scripts\python.exe -m eval.r8_cache_driver score --run-id <ON id>
# only if ON validates and the stop rule allows:
.\.venv\Scripts\python.exe -m eval.r8_cache_driver prepare --condition off
.\.venv\Scripts\modal.exe run --detach serve/r8_cache_modal.py --run-id <OFF id> --execute
.\.venv\Scripts\python.exe -m eval.r8_cache_driver score --run-id <OFF id>
.\.venv\Scripts\python.exe -m eval.r8_cache_driver compare --run-on <ON id> --run-off <OFF id>
# lost client or interrupted write: modal volume get the three Volume files above, then (repeatable)
.\.venv\Scripts\python.exe -m eval.r8_cache_driver recover --run-id <id> --raw <raw> --manifest <condition> --envelope <envelope>
```

## Cost estimate and staged stop rule

**Assumptions:**
- L40S at about $1.95/h (the historical planning figure, not re-checked; billing never verified).
- E4B engine load 143–170 s (N10c and N10).
- N10c arm A's measured and calibration passes took about 153 s; in-container overhead was about 1 s;
  app lifetime was 314 s, about $0.17.

| Condition | Run time estimate | Cost estimate |
| --- | --- | --- |
| ON | About N10c A's: 5–7 min | about **$0.16–0.23** |
| OFF | Unknown slowdown. Assume the passes take 1–3× N10c A's 153 s (about 150–460 s), plus load and overhead: about 5–11 min | about **$0.17–0.36** |
| Pair | | about **$0.33–0.59** |

With the R8 spend so far (about $0.44, estimated), the cumulative R8 spend would be about
$0.77–1.03.

**Proposed staged stop rule** (needs approval of a cumulative R8 cap; **$1.05 is proposed**):
1. **ON:** launch ON only, with `--detach`. Record the exact ephemeral app id. Stop ON by that app
   id if it is still running 20 minutes after launch.
2. **Validate ON** (validity checks 1, 2, 4 and 5; `score` the ON run). Stop if ON fails, fails validation, or its state is
   unknown. Recover a lost client from the Volume; never relaunch.
3. **Gate OFF:** launch OFF only if R8 spend so far + ON's estimated cost + OFF's upper estimate
   (the larger of 2× ON's cost and $0.36) stays within the approved cap.
4. **OFF:** stop OFF by its app id at 20 minutes. No retries, no third run, no E2B or L4 run.
5. **Afterwards:** report actual against estimated spend, then stop for review.
