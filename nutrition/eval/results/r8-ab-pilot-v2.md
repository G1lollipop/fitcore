# R8 A/B pilot, protocol v2 (N10c), 2026-12-12

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

**Outcome:** both arms ran once each on one L40S under protocol v2 and **validated completely**.
- Arm A: untuned Gemma 4 E4B. Arm B: untuned Gemma 4 E2B.
- Each arm has 143 distinct provider-calibrated token sequences, 14 complete passes (12 measured)
  and token evidence on every reply.
- There were no retries and no arm C.
- Estimated spend is about **$0.30** for A + B (estimate was $0.40–0.72), so about **$0.44** for R8
  including N10's $0.14.

> **Corrected in N11 (2026-12-13).** The changes affect the transport explanation, the
> prior-exposure statement, the cost caveat, the MAE note and the recommendations. No measured
> number changed. Both runs were rescored read-only and reproduce their saved `summary.json`
> exactly. The N10c artifacts are unchanged.

**One integration defect, outside the measurement.**

*Observed:*
- Both local `modal run` clients exited 1 with `DeserializationError: Deserialization failed
  because the 'torch' module is not available in the local environment.`
- Each container had already persisted a valid `ok` raw result to the Volume, and each app stopped
  by itself.
- Both results were recovered by run id (`modal volume get`, then `r8_driver recover`, which runs the
  full `validate_raw`), with no second dispatch.

*Hypotheses* (the lost RPC payload was never inspected, so neither is proven):
- **Withdrawn (my N10c claim):** a `torch.dtype` in `settings.effective`. `effective_settings`
  already converts any value that isn't an `int`, `float`, `str`, `bool` or `None` with `str()`, so
  the dtype left the container as a plain string.
- **Credible mechanism (Codex review, N11 probe):**
  - `versions()` stores `torch.__version__`, which is a `torch.torch_version.TorchVersion`, a `str`
    subclass. The old return path (`_finite`) keeps `str` subclasses.
  - In a read-only probe with torch 2.11 from another local environment (the container runs 2.14), a
    pickled dict holding it referenced module `torch.torch_version`. Unpickling that without torch
    raises `ModuleNotFoundError` named `torch`, which matches the observed message.
  - Through a JSON round trip it becomes a plain `str`, which is why the persisted file looked clean.

*Fixed in N11:* `run_arm` now normalizes the payload once through strict JSON and returns exactly
what it persists, with only built-in types (see `serve/r8_bench_core.py`, `to_plain_json`).
Regression tests cover this with a module-specific `str` subclass. The fix isn't hardware-verified;
no run has used it yet.

The protocol v1 failure (N10, `r8-A-20261213T011618Z-37565c`) and its report `r8-ab-pilot.md` are
unchanged. Its root cause is still not claimed.

## Runs and artifacts

| | Arm A | Arm B |
| --- | --- | --- |
| Model | `google/gemma-4-E4B-it@4ecc2ba6…` | `google/gemma-4-E2B-it@4adf1574…` |
| Run id | `r8-A-20261213T041405Z-284c4a` | `r8-B-20261213T042030Z-8a322e` |
| Ephemeral app | [ephemeral Modal app id redacted] | [ephemeral Modal app id redacted] |
| App created → stopped (CST) | 22:14:16 → 22:19:30 (314 s) | 22:20:44 → 22:24:36 (232 s) |
| Client | exit 1 at 22:19:31 (deserialization), wall 307.4 s | exit 1 at 22:24:37 (same), wall 226.2 s |
| `request.json` | `eb23f38bc1a72a45` | `3bc865b14e43bcd5` |
| `dispatch.json` | `ed40dd5c2928289e` | `9fd312c33fae0c38` |
| `client.json` | `b7885c8b2310d7d1` | `20adff17115788f7` |
| `raw.json` (recovered) | `db5bf110ca5a18d4` | `7479e93acd98ed49` |
| `summary.json` | `3ba9b216e71eb4db` | `29853bd255e916ef` |
| Volume copy of raw | `4aac7581d02c3246`, same JSON content | `08bdc3c35e62b446`, same JSON content |

- **Local files:** under `nutrition/eval/results/bench/<run id>/`; sha256 prefixes shown.
- **Remote files:** `nutrition-runs:/r8-bench/<run id>/{claim.json, raw.json}`.
- **Status:** both apps stopped by themselves; none was stopped manually. The serving apps were not
  touched.

## Integrity checks (before B, and again for B)

| Check | A | B |
| --- | --- | --- |
| Schema, status, `synthetic` | `r8-raw-v2`, ok, false | same |
| Pins as specified, GPU | yes; NVIDIA L40S, driver 620.70.10 | yes; NVIDIA L40S, same driver |
| Versions | vLLM 0.34.0, torch 2.14.0+cu130, transformers 5.22.2, CUDA 13.0 | same |
| Calibration | 143 conversations → 143 distinct sequences, 2,228–2,961 tokens | same |
| Passes | 14 (first singleton, 143-call warm-up, 3 × {1, 8, 32, 143}) | same |
| Calls per pass | 143 / 18 / 5 / 1 at batch 1 / 8 / 32 / 143 | same |
| Token evidence | 143/143 replies per pass carry `prompt_token_sha256` | same |
| Adoption | recovered with full `validate_raw` | same |
| Scoring | `score_run` ok | same |
| Comparison | `compare_runs` ok | |
| Finish reasons | all `stop` (no truncation at 200 tokens) | same |
| Malformed replies | 0 | 0 |
| Timings | finite and positive (validated) | same |
| Effective settings | prefix caching on, block size 64, chunked prefill on, `max_num_seqs` 256, `max_num_batched_tokens` 8192, bf16, `max_model_len` 4096, not eager; 17,360 GPU blocks | same, except 63,488 GPU blocks |
| NVML | available; 2,845 samples | available; 2,055 samples |

**Token observations:**
- The provider token sequences are **identical across arms**: all 143 digests are equal, and both
  arms process 351,265 prompt tokens per pass. Conversation 0 is 2,365 tokens.
- This shows E4B and E2B render and tokenize these prompts identically in vLLM 0.34.0. It doesn't
  say why v1's local encoding differed.

## Quality

Primary contrast: `bs143-rep1`, 138 scored ids, no fallback.

| | A (E4B) | B (E2B) |
| --- | --- | --- |
| In range | **104/138** (75.4%) | **89/138** (64.5%) |
| Numeric kcal coverage | 132 | 136 |
| MAE, kcal (own numeric subset) | 46.9 (n = 132) | 62.9 (n = 136) |
| \|err\| p95 / max | 169 / 2,411 | 242 / 1,775 |
| Errors over 100 kcal | 13 | 20 |
| Outcomes (154 occurrences) | ok 145, none 9 | ok 151, none 3 |
| In range across the 12 measured passes | 103–104 (median 104) | 89–90 (median 89) |
| Historical FS control | 104 (L40S) | 91 (R7a, **L4**) |

**MAE subsets:** each MAE (and the p95 and maximum) is over that arm's own numeric subset, so the two
are not over the same items:
- A has 132 numeric items, and B 136. B's extra four are `brand_oreo_3`, `oz_beef_4`, `oz_chips_1`
  and `vol_cheerios_cup`.
- On the 132 items numeric in both arms, MAE is 46.9 for A and 62.5 for B (read-only rescore, N11).

The paired in-range contrast below is the primary quality result.

**Paired B − A:** **−10.9 points** [−17.4, −4.3]. McNemar: A-only 18, B-only 3, p = 0.0015. This
agrees in direction and size with R7a (E4B FS − E2B FS = +9.4 points, p = .004).

**Drift against the historical FS control:**
- **A:** every singleton pass and the warm-up reproduce the historical reply text **byte for byte**
  (143/143). Batched passes differ on 1–2 conversations, and only once does an outcome change
  (`size_tomato_med` in `bs32-rep2`, 103).
- **B:** 135–139 of 143 texts match history, and the passes score 89–90 against a historical 91. The
  same two ids, `dish_turkey_sub` and `frac_avocado_half`, differ even at batch size 1.
- **Likely cause, unconfirmed:** the historical E2B control ran on an **L4**; A's history and both
  R8 arms ran on an L40S. Different kernels can flip a few greedy decodes.
- **No result was edited.**

**Determinism:** conversations identical across all 12 measured passes: A 141/143, B 135/143.
Singletons are fully repeatable (143/143 in both arms). Batched passes differ on a few
conversations, consistent with batch-dependent numerics under greedy decoding.

## Throughput and latency (warm engine, repeated identical prompts)

Median, with the range over 3 repeats. Requests are unique conversations (143 per pass).

| Batch | A req/s | A output tok/s | B req/s | B output tok/s |
| --- | --- | --- | --- | --- |
| 1 | 4.62 (4.62–4.64) | 58.5 (58.5–58.7) | 8.97 (8.96–8.97) | 108.6 (108.5–108.6) |
| 8 | 26.8 (26.7–26.9) | 339 (339–340) | 47.7 (47.4–48.3) | 579 (576–585) |
| 32 | 60.7 (60.5–61.1) | 769 (766–774) | 105.9 (101.5–107.2) | 1,282 (1,235–1,296) |
| 143 | 118.6 (117.7–119.3) | 1,502 (1,491–1,510) | 161.0 (160.4–162.3) | 1,951 (1,950–1,966) |

**Singleton in-process chat latency**, p50 / p95 per pass (`llm.chat` plus binding, in-process,
not online latency):
- A: 0.221 / 0.223, 0.221 / 0.223 and 0.221 / 0.223 s, maximum 0.33 s;
- B: 0.111 / 0.119, 0.111 / 0.119 and 0.111 / 0.119 s, maximum 0.17 s.

**Provider vs wrapper time:** the provider `llm.chat` time is 0.08–0.13 s below pass wall time for
every pass (binding and bookkeeping). This is about 0.4% of a singleton pass, but about 10% of a
143-batch pass (about 1 s).

**Startup and other single observations** (not a cold-start distribution):

| | A | B |
| --- | --- | --- |
| Engine initialization | 142.7 s (N10, same arm: 170.1 s) | 135.5 s |
| First singleton (excluded) | 1.68 s | 1.64 s |
| Calibration warm-up, 143 singletons (excluded) | 32.5 s | 17.1 s |
| Device memory used, max | 36.5 GB of 48.3 GB | 37.5 GB |
| Mean GPU utilization in measured passes | 86–95% | 87–96% |

Device memory reflects vLLM's preallocation at `gpu_memory_utilization` 0.85, not the model's
footprint.

**Repeated-prompt reuse** (corrected in N11):
- **Before the first measured pass** (`bs1-rep1`), conversation 0 had been submitted twice (first
  singleton, warm-up), and each of the other 142 conversations once (warm-up). Each later measured
  pass adds one more prior submission per conversation.
- **What this means:** every measured pass repeats prompts the engine had already seen, with prefix
  caching on. The numbers are what this repeated-prompt setup produced.
- **What it doesn't tell us:**
  - whether, or how much, prefill was actually served from the cache (cache hits were not
    recorded);
  - how fast novel or uncached prompts would run.

  Neither should be inferred from these runs.
- **Wording correction:** the raw files' `notes.measured` text ("every measured prompt was seen at
  least twice before") was written before this correction. It overstates the first measured pass.
  The files are left unchanged.

## Cost

**Warm GPU cost per 1,000 selections**, at an assumed $1.95/h for an L40S (rate as in N10, not
re-checked against current pricing), from median req/s:

| Batch | A (E4B) | B (E2B) |
| --- | --- | --- |
| 1 | $0.117 | $0.060 |
| 8 | $0.020 | $0.011 |
| 32 | $0.0089 | $0.0051 |
| 143 | $0.0046 | $0.0034 |

These figures **include** whatever effect repeated-prompt reuse (prefix caching on) had on the
measured passes. They **exclude** container start, engine initialization and idle time. They are
not estimates for novel prompts. (The N10c text said they excluded the effect of prefix-cache
reuse; that was wrong.)

**Pilot spend** (estimated from app lifetimes; billing not checked):

| | Estimate before the pilot | Observed app lifetime | Estimated cost |
| --- | --- | --- | --- |
| A | $0.20–0.36 | 314 s | about $0.17 |
| B | (A + B $0.40–0.72) | 232 s | about $0.13 |
| A + B | $0.40–0.72 | 546 s | about **$0.30** |
| R8 cumulative (N10 $0.14) | $0.55–0.86 | | about **$0.44**, under the $1.00 threshold |

Spend was checked at each stop rule:
- **A:** finished in 5.2 min, well under its 20-minute cap.
- **Before B:** $0.14 + $0.17 + a $0.17 B estimate = $0.48, within $1.00.
- **B:** finished in 3.9 min.

## Limitations

1. **Pilot size:** one container per arm, with three repeats inside one engine. Engine
   initialization and the first singleton are single observations.
2. **No uncached or online measurements:** all measured passes are warm, repeated identical prompts
   with prefix caching on, and cache hits were not recorded. There's no measurement of novel
   prompts, online serving, concurrency, queueing or cold-start distributions.
3. **Historical E2B control:** it ran on an L4. B's −2 against it is attributed to hardware only
   tentatively.
4. **Client failures:** both clients exited 1 on the torch deserialization. The run state was known
   from the Volume, and recovery validated it. Both runs' `client.json` record an error even though
   the runs succeeded. N11 fixes the successful return path offline, but no hardware run has
   confirmed the fix.
   - **Still unchanged:** a *failed* run still re-raises its exception through Modal, so an exception
     type the client can't import would again surface as a client deserialization error. The
     Volume raw stays authoritative.
5. **N10:** its token discrepancy remains unexplained. Protocol v2 avoids the question rather than
   answering it.
6. **Costs:** rate and billing were not verified against Modal's dashboard.

## Recommendations

- **Return path:** done offline in N11 (see above). This replaces the N10c recommendation to
  stringify `effective` settings, which would not have addressed the version object.
- **Next experiment:** see "Next experiment" below (added in N11). It replaces the N10c
  recommendation of arm C as the next step.
- **Model choice:** on this workload, E4B's quality lead (+10.9 points) outweighs E2B's speed:
  - E2B is about 1.9× faster at batch 1 and about 1.36× faster at batch 143;
  - the warm GPU cost difference is cents per 1,000 selections.

## Next experiment: expected information gain (N11; recommendation only, nothing implemented)

**Candidates:**
- **(1) Prefix caching on vs off:** same L40S, same frozen inputs and protocol, with
  `enable_prefix_caching` the only change.
- **(2) E2B on an L4:** arm C.

**What (1) would resolve:**
- **Prefill share:** each pass processes 351,265 prompt tokens (about 2,456 per conversation) but
  produces only about 1,730–1,810 output tokens (about 12 per reply). Prefill is about 99.5% of the
  tokens the engine handles.
- **The open question:** every R8 throughput, latency and cost figure was measured with prefix
  caching on, over repeated prompts, and cache hits were not recorded.
  - If the cache served most of that prefill, the figures could be several times what novel prompts
    would reach.
  - If it served little, they are close to novel-prompt figures.
- **Why the gain is high:** the plausible outcomes span a wide range, and every existing number,
  for both arms, is read differently depending on the answer. With caching off, every request
  recomputes its full prefill, which gives the no-reuse end of that range on the same hardware.
- **Quality and determinism check:** comparing outputs with A's on run tests whether the setting
  changes generations. A's singleton replies currently match history byte for byte.

**What (2) would resolve:**
- **Questions with low decision value now:**
  - **B's two-item drift:** two items out of 138 (`dish_turkey_sub`, `frac_avocado_half`).
  - **E2B's cost on cheaper hardware:** E2B trails E4B by 10.9 points in range, so a cheaper E2B
    does not change the model choice unless its quality becomes acceptable.
- **A shared limitation:** the L4 throughput would carry the same caching question as the L40S
  numbers, so it couldn't be read cleanly until (1) is done.

**Recommendation:** run (1) first, for arm A (E4B, the quality reference) only.

**Proposed design** (to be specified and reviewed in its own offline task before any spend):
1. One new run with prefix caching off, otherwise identical: same pins, workload, decode, protocol
   v2 calibration and pass plan.
2. Effective settings must show `enable_prefix_caching: false`, or the run fails before measuring.
3. Compare it with N10c run A (caching on) on per-pass throughput, singleton latency, quality and
   determinism.
4. Optionally add a fresh caching-on run in the same session. That separates the caching effect from
   container-to-container variation, which N10c can't estimate (one container per arm). A's three
   repeats within one engine varied by only about 1%.

Defer (2) until (1) is known. Run it then only if E2B on an L4 is a deployment candidate or the drift
question matters.

**Budget** (assumed rates, not re-checked; billing never verified):

| Option | Run time estimate | Cost estimate |
| --- | --- | --- |
| (1), caching off, E4B only | Engine about 140–170 s; with no reuse, passes perhaps 1–2× N10c A's about 150 s; container overhead about 60–90 s; about 6–10 min | about **$0.20–0.33** at $1.95/h |
| (1), plus a caching-on control | | about **$0.37–0.53** |
| (2), E2B on an L4 | Historical E2B load on an L4 was 176 s; passes perhaps 2–3× B's L40S time | about $0.10–0.15 at an assumed $0.80/h |

**Limitations of (1):**
- **Bounds, not the production figure:** on vs off bounds the reuse effect for *this* workload. It
  doesn't measure production traffic, where some leading tokens (such as a shared system prompt) may
  be cached and the user's phrase is new. That would need a novel-prompt workload, which is a
  separate design.
- **What turning caching off can change:** it may also change scheduling and kernels, so the
  difference is "this setting", not "cache hits" alone.
- **Still not measured:** cache hit counters, unless a later task adds them.
- **Sample size:** one container per condition, and the same single-GPU, in-process limits as R8.
- **Prerequisite implementation:** a caching-off arm (or a reviewed engine override) and a
  bakeoff-equality test exception. Neither is implemented.

**Limitations of (2):**
- **Confounds:** both GPU and rate change, and the caching ambiguity remains.
- **What a match or mismatch would show:** if L4 output matches history, that is consistent with a
  hardware explanation for the drift but doesn't prove it. A mismatch could also come from other
  environment differences.
