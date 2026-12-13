# R8 plan: inference benchmark of the untuned E2B and E4B selectors (protocol v2 built offline; N10 v1 pilot failed closed)

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

**Status:**
- The offline core is built and validated (`eval/r8_bench.py`, `eval/tests/test_r8_bench.py`).
- The hardware integration is built and tested offline (N09: `serve/r8_bench_core.py`,
  `serve/r8_bench_modal.py`, `eval/r8_driver.py`).
- No GPU, Modal or network work has run, and no spend is approved.
- Scope as reviewed:
  - arms **A (E4B on L40S)** and **B (E2B on L40S)** first;
  - arm **C (E2B on L4)** only after the measurement path is validated;
  - online concurrency deferred;
  - scale-to-zero costs as scenarios.
- Existing timings do not establish a winner.

## Question

R7 settled quality on the reused dev set:
- untuned Gemma 4 E4B with the few-shot (FS) select prompt is the quality reference (104/138);
- untuned Gemma 4 E2B is the smaller baseline (91/138 FS);
- fine-tuning E2B did not close the gap.

R8 asks what each selector costs to serve (latency, throughput, GPU memory and utilization, start-up
time, dollars) on **identical select conversations**, and how that trades against quality. The
deliverable is a quality–cost–latency table, not a new accuracy claim.

## Offline core (done)

Everything below runs locally with no model call, from `nutrition/` with the project venv.

```bash
python -m eval.r8_bench workload
#   {"phrases": 166, "occurrences": 154, "unique": 143, "scored": 138,
#    "sha256": "28bd35af5e052723dd31684ad7d03d4f6ab0a68b3da1cb79812e5b2eceda03c5", "few_shot": true}
python -m eval.r8_bench replay --model gemma-4-e4b --compare pipeline-r64__vllm-gemma-4-e4b__test
#   in_range 104/138, 0 of 166 prediction rows differ from the committed file
python -m eval.r8_bench replay --model gemma-4-e2b --compare pipeline-r7a__vllm-gemma-4-e2b__test
#   in_range 91/138, 0 rows differ
python -m pytest -q eval/tests/test_r8_bench.py      # 21 synthetic tests
```

**1. Workload (`build_workload`, `load_r8_workload`)**
- **Inputs:**
  - the parse, canonical mention and ordered candidates come from the committed
    `pipeline-r64__vllm-gemma-4-e4b__test.trace.jsonl`;
  - the entries come from the local catalog `r3`, which is never rebuilt;
  - the conversations come from the real `select_messages` (r2-p2, FS) at quantity 1.
- **Nothing re-runs:** no parse, no retrieval of the 154 mentions. The FS example turns are built by
  the prompt module from the local retriever index, with `HF_HUB_OFFLINE` set.
- **Ordering:** unique conversations keep first-occurrence order, and each of the 154 occurrences
  maps to its phrase, its item position and its conversation. Repeats and no-selection phrases are
  kept.
- **Digest:** SHA-256 over `json.dumps(conversations, sort_keys=True, ensure_ascii=False,
  separators=(",", ":"))`. It equals the value Codex computed independently, and the loader asserts
  all five frozen values.

**2. Runner (`plan_batches`, `run_pass`, `run_plan`, `summarize`)**
- **Injected dependencies:** a chat callable and a clock.
  - Batch sizes are 1, 8, 32 and 143, with partial last batches of 7 and 15 for sizes 8 and 32.
  - Each call is timed once around the `chat` call.
- **Rejected passes:** wrong reply count, missing text, non-integer or negative token counts, a
  reply carrying another conversation's id, or a backwards clock.
- **Per-pass results:**
  - wall time from the first call's start to the last call's end;
  - requests/s, prompt and completion token totals, and output tokens/s from per-reply counts.
- **Latency:** only batch-size-1 passes yield latency. Each singleton is timed once and serves as
  both a latency sample and part of that pass's throughput. It is labelled **in-process chat
  latency**, not client end-to-end latency.
- **Percentiles:** nearest rank (`percentile`): the smallest value with at least q% of the data at
  or below it, with no interpolation. They are never computed from batch means.
- **Warm-up and repeats:** the warm-up pass is recorded and excluded from summaries. Repeated
  passes are summarized as median, minimum and maximum per batch size.

**3. Scorer (`compute_occurrence`, `predictions`, `score_replies`)**
- **What it replicates:** `eval.pipeline_run.run`'s post-select step, using the frozen
  `read_select`, `shown_portions`, `grams_for`, `household_grams`, `rule_portion` and `macros`,
  then `eval.score.score_item`. It runs on one reply per unique conversation, applied to every
  occurrence.
- **Missing replies** are rejected unless explicitly allowed (validation replay only).
- **Reports:**
  - kcal in range;
  - numeric coverage;
  - MAE, absolute-error p95 and maximum;
  - errors over 100 kcal and the five worst;
  - select outcomes, including malformed (unreadable) replies.
- **Validation against history:** `replay_from_cache` is the only code that reads `eval/cache/`,
  and it only reads. Replaying seven historical arms gives prediction files identical to the
  committed ones on all 166 rows:

  | Arm | In range |
  | --- | --- |
  | E4B FS | 104 |
  | E2B FS | 91 |
  | E4B ZS | 100 |
  | E2B ZS (3 malformed) | 94 |
  | v4 LoRA ZS | 104 |
  | v5 LoRA ZS | 100 |
  | R7b LoRA ZS | 98 |

- **Tail errors visible in the FS replays:**
  - E4B FS: 132 numeric, MAE 46.9, 13 errors over 100 kcal, worst `count_walnut_halves` 2,410.7;
  - E2B FS: 136 numeric, MAE 64.0, 20 over 100 kcal, worst `count_walnut_halves` 1,775.0.

  The walnut row is the known multi-item portion × count flaw. It is frozen in pipeline r6.4 and
  reproduced by a unit test, not fixed.

**Validation hardening (N08b).** Each item has a regression test in `eval/tests/test_r8_bench.py`;
the R8 tests total 62.

- **Alignment:**
  - `run_pass` computes each conversation's id (SHA-256 of its canonical JSON) before any timing.
  - Every measured reply must carry a `conv_id`, and it must equal the id of the conversation at
    its position; missing or permuted ids are rejected.
  - Supplied `conv_ids` must equal the computed ones, length included.
  - **What the future chat adapter must do:** a positional echo of the expected id cannot detect a
    reorder by the provider. So the adapter must take each `conv_id` from the conversation it
    actually submitted for that output, or map a provider request id back to the submitted index.
    vLLM's offline `llm.chat` returns outputs in input order; the adapter should still verify via
    request ids where available.
- **Timing:**
  - Timestamps must be finite numbers.
  - Each call must end after it starts, and start no earlier than the previous call ended; a
    cross-call regression such as [0, 4] then [1, 2] is rejected.
  - The pass wall must be positive and at least the sum of call durations. This is checked in
    `run_pass` and again in `summary()`.
  - Empty passes, empty or invalid plans (batch sizes, repeats, warm-up size; booleans and
    non-integers too), and summaries with only warm-ups are rejected.
  - Measurement summaries and quality summaries contain no NaN or infinity; a quality metric with no
    numeric rows is `null`.
- **Frozen inputs:**
  - `load_r8_inputs` / `check_frozen` enforce 166 unique reference ids equal to the trace's phrase
    ids, 154 occurrences, 143 unique conversations, 138 scored ids and (FS) the digest.
  - `--compare` (`compare_predictions`) rejects missing, duplicate or extra historical ids, any
    differing row, and any missing cached reply, even when the resulting unresolved row would match
    history.
  - Synthetic tests use the generic `build_workload` and stay independent of these values.
- **Offline isolation:**
  - The R8 few-shot turns are rebuilt in `eval/r8_bench.py` with a read-only `Retriever` subclass:
    - it loads the catalog embedding `.npy` or fails, never regenerating or writing (`np.save`);
    - it loads fastembed's `BAAI/bge-small-en-v1.5` with `local_files_only=True`, so a download is
      impossible whatever `HF_HUB_OFFLINE` says (verified with `HF_HUB_OFFLINE=0` set);
    - a missing catalog fails before any retriever is built.
  - The shared `pipeline.prompts` and `pipeline.retrieve` are unchanged, and there is no global
    monkeypatch or environment mutation.
  - The digest is unchanged (`28bd35af…`), which confirms the replicated turns are identical.

**GPU integration:** built in N09 (see "Hardware integration" below), not run. The runner's `chat`
callable is `serve.r8_bench_core.VLLMChat`, a thin adapter around vLLM inside the benchmark container.

## What the existing harness cannot measure

- **Hardware confound in the history.** E4B always ran on an L40S and E2B on an L4.
- **Per-request latency.** `pipeline/llm.py` stores `latency_ms = generate_s / n`, a batch average.
  No per-request p50 or p95 can be derived from it.
- **Fresh generations.** `Cached.batch` serves earlier replies, and many historical batches were
  partial. The R8 runner never uses the cache.
- **Token throughput.** The cache drops `prompt_tokens` and `completion_tokens`.
- **Start-up breakdown.** Only `load_s` (the `LLM(...)` constructor) and the client wall time are
  recorded. Container scheduling, image pull and volume mount are invisible.
- **Never recorded:**
  - GPU utilization or device memory over time;
  - KV-cache size;
  - time to first token;
  - queueing or concurrency;
  - billing.

## Hardware pilot (design; implemented in N09, not run)

**Arms:**
- **A:** E4B on L40S.
- **B:** E2B on L40S.

Both use the pins in `serve/bakeoff_modal.py` and vLLM 0.34.0: bf16, `max_model_len` 4096,
`gpu_memory_utilization` 0.85, greedy, `max_tokens` 200, `enable_thinking` False. Both run the
same 143 conversations in the same order, with the digest above checked inside the container.

**One fresh container per arm.** Inside it, in this order:
1. **Client wall time:** submission to the first log line, and submission to the returned result.
   It is recorded separately from everything inside the container.
2. **Engine initialization:** `vllm.LLM(...)` construction, timed alone.
3. **First inference:** one singleton request, timed alone and kept apart from the warm
   statistics.
4. **Warm passes:**
   - singleton (batch size 1), then batched 8, 32 and 143;
   - a fixed number of repeats per batch size (proposed 3) after one excluded warm-up pass at
     batch 143;
   - every pass through `eval.r8_bench.run_pass`, with the vLLM token counts returned per reply.

**Labelling start-up time:**
- The container's page cache and the weight cache Volume state are unknown from inside, so the
  pilot reports "engine initialization in a new container". It does **not** call that a cold start.
- Only a run where the weights demonstrably come from a cold source may be labelled cold.
- **One container per arm cannot estimate a cold-start distribution.** It gives a single
  observation.

**Prefix caching:**
- Every FS conversation shares a long prefix: the system prompt and five examples.
- Repeated passes over the same 143 conversations also repeat whole prompts, so after the first
  touch vLLM's prefix cache (if enabled) serves most of the prefill.
- The pilot records the effective `enable_prefix_caching` and chunked-prefill settings from the
  engine config, and keeps them the same across arms.
- It reports, per arm:
  - **the first pass:** the first time each prompt is seen; shared-prefix reuse only;
  - **repeated passes:** identical-prompt reuse.
- An optional third measurement, with prefix caching disabled, gives truly uncached prefill.

**Recorded settings:**
- the effective engine configuration as vLLM reports it (dtype, max sequence count, KV-cache block
  count and size, prefix caching, chunked prefill, CUDA graphs);
- the GPU name;
- the driver and CUDA versions.

**Memory and utilization:**
- Prefer device-level NVML sampling: used memory and utilization every 100 ms in a background
  thread, during each pass.
- Don't use parent-process allocator statistics: vLLM's engine may run in a separate process, so
  `torch.cuda.max_memory_allocated` in the parent can miss it.
- Any metric that can't be read is marked **unavailable**, never zero.

**Quality:** the pilot's own replies go through `score_replies`. They are compared with the cached
historical replies (byte-identical share) and scored on the 138 ids, with tail errors and malformed
counts.

**Uncertainty:**
- Throughput: median and range across the repeated passes.
- In-process latency p50 and p95: per singleton pass by nearest rank, plus their spread across
  passes. A bootstrap over the 143 requests is optional.
- Quality: paired comparison of A against B on the 138 ids (McNemar and paired bootstrap, as in R7).

**Cost model:**

| Case | Cost |
| --- | --- |
| Steady state | GPU $/s × warm pass wall ÷ 143 × 1,000 = $ per 1,000 selections, per batch size |
| Scale to zero | Scenarios of **1, 10, 100 and 1,000 selections per active window**. Each window pays one container start, engine initialization, the work, and an explicit idle window. The idle duration and the $/h rates are written into the table with their date, never implied |

**Arm C (E2B on L4):** only after A and B have validated the measurement path. Online concurrency (an
OpenAI-compatible vLLM server and parallel clients) is deferred.

## Hardware integration (N09: built and tested offline, never run)

| File | Role |
| --- | --- |
| `serve/r8_bench_core.py` | Container logic with no Modal import: arm pins, frozen engine and decode settings, the `VLLMChat` adapter, `NvmlSampler`, settings and version capture, `run_arm`, atomic raw persistence |
| `serve/r8_bench_modal.py` | Thin Modal wrapper: app `fitcore-nutrition-r8-bench` (ephemeral, never deployed), one function `bench` on `GPU_LARGE` = L40S, `retries=0`, timeout 40 min, and a local entrypoint that refuses to call remote without `--execute` |
| `eval/r8_driver.py` | Local driver: `prepare`, `save_client_result`, `recover`, `score`, `compare`. Offline; never reads `eval/cache/` |
| `eval/tests/test_r8_core.py`, `eval/tests/test_r8_driver.py` | 37 offline tests: fake engine, NVML, clock, storage and driver. Placed in `eval/tests/` because `pyproject.toml` `testpaths` (unchanged) does not include `serve/` |

**Arms and settings.**
- **A** is `google/gemma-4-E4B-it` @ `4ecc2ba6…`; **B** is `google/gemma-4-E2B-it` @ `4adf1574…`.
  Both run on an L40S with vLLM 0.34.0.
- The pins, `ENGINE_KW` (`max_model_len` 4096, `gpu_memory_utilization` 0.85,
  `limit_mm_per_prompt` 0/0/0, `seed` 0), the sampling (temperature 0, `max_tokens` 200) and
  `enable_thinking` False are checked by tests against the source of `serve/bakeoff_modal.py` and
  `pipeline/llm.py`, through `ast` with no import of Modal. `bench` re-checks the pins against
  `MODELS` at runtime.
- The image is the bakeoff image plus `add_local_python_source("eval", "serve")`, which copies `.py`
  files only; no result or cache data is uploaded.

**Sequence in one container** (`run_arm`; workload checks before the engine exists):
1. `check_workload`: 143 conversations, SHA-256 equal to the request. The driver has already checked
   locally that the request equals the frozen `28bd35af…`.
2. Engine initialization, timed alone: `engine_init_s`, with an NVML window.
3. Prompt-token ids for all 143 conversations, computed for binding, untimed.
4. The **first singleton**: conversation 0, timed alone. It is flagged so it is excluded from
   summaries and reported as `first_singleton_s`.
5. One **warm-up at batch 143**, excluded. It is "142 new prompts plus 1 repeat (conversation 0,
   seen by the first singleton); not a fully uncached pass".
6. **Exactly three repeats** of batch sizes 1, 8, 32 and 143 through `eval.r8_bench.run_plan`.
   Every measured prompt was seen before, so prefix caching, if enabled, may serve prefill. No
   prefix-disabled or concurrency runs.

**Timing boundary.**
- In-process chat time is the `run_pass` clock around `VLLMChat.__call__`. It covers `llm.chat`
  plus output binding (dictionary lookups).
- It excludes binding tokenization (precomputed), reply validation, NVML bookkeeping and
  serialization.
- The adapter also records `provider_s` around `llm.chat` alone, per call, so binding overhead is
  visible.
- Client wall time is measured by the local entrypoint around `bench.remote` and stored separately
  in `client.json`.
- Per-request latency exists only for batch-size-1 passes, by nearest rank, never from batch means.

**Provider-output binding (fail closed).**
- `VLLMChat` binds each vLLM `RequestOutput` to the conversation whose precomputed prompt token ids
  equal `output.prompt_token_ids`. The precomputation renders the chat template to text and encodes
  without special tokens, which is assumed to be vLLM's chat path.
- Output order is never trusted. Each reply's `conv_id` comes from that binding. vLLM's
  `request_id`, `finish_reason` and token counts are kept.
- It raises `BindingError` for:
  - an output that matches no prompt;
  - two outputs bound to one conversation;
  - an unmatched conversation;
  - identical prompts within a batch;
  - a missing completion;
  - an output count mismatch.

  A test reorders the provider outputs before binding and checks the labels.
- **Unverified:** whether vLLM 0.34's chat path tokenizes exactly this way. If it doesn't, the first
  singleton fails closed, after engine initialization: about 2–4 min on an L40S, roughly $0.1 per
  arm.

**Telemetry and settings.**
- `NvmlSampler` samples device-level used memory and GPU utilization every 100 ms in a thread. It
  reports a window for engine initialization and for each pass, plus device name, UUID, driver and
  total memory. It shuts NVML down on exit, including on exceptions.
- If `pynvml` is missing or fails, telemetry is `available: false` with the reason, never zeros.
- `effective_settings` reads prefix caching, block size and count, dtype, `max_model_len`, chunked
  prefill, `max_num_seqs`, `max_num_batched_tokens` and `enforce_eager` from
  `llm.llm_engine.vllm_config`. Any field that isn't exposed is "unavailable".
- `versions()` records vLLM, torch, transformers, CUDA and the device name.

**Persistence and recovery.**
- The container writes `raw.json` once (temp file then rename, never overwrite) to
  `nutrition-runs:/r8-bench/<run_id>/raw.json` (`/runs/…` inside), then commits the Volume, before
  returning. A failed run is persisted too, with `status: failed` and the error, then re-raised. No
  retry.
- A run id seen on the Volume is refused before the engine is built.
- **Locally,** each run lives in `eval/results/bench/<run_id>/`. `request.json` (the 143
  conversations, digest and plan), `client.json`, `raw.json` and `summary.json` are each created
  exclusively. The run directory can't already exist.
- **If the detached client is lost,** nothing re-runs:
  `modal volume get nutrition-runs /r8-bench/<run_id>/raw.json <file>`, then
  `python -m eval.r8_driver recover --run-id <run_id> --raw <file>`. `recover` checks the schema,
  run id, arm and workload digest.

**Scoring (`score_run`).**
- It rejects failed runs, a different workload digest, invalid timing (the N08b checks) and any
  reply whose `conv_id` doesn't match the frozen workload position.
- It scores **each pass's own replies** (the warm-up and the 12 measured passes) with
  `score_replies` on the frozen local inputs: in range, numeric coverage, MAE, abs-error p95 and
  maximum, errors over 100 kcal, the worst five, outcomes, malformed counts and finish reasons.
- **Determinism:** identical replies per pass against the first measured pass, and conversations
  identical across all measured passes.
- **Throughput and latency:** `rb.summarize` over the measured passes (median, min and max over 3
  repeats). Latency appears only for batch size 1.
- It also reports provider time per pass, NVML windows, settings, versions, `engine_init_s`,
  `first_singleton_s` and client wall time.
- `compare_runs` gives the paired B − A difference on one pass label (default `bs143-rep1`) over
  the 138 ids.

## Run identity, completeness and duplicate launches (N09b)

Codex reproduced four defects in N09. Each is now rejected, with a regression test.

| # | Defect found by Codex | Fix | Where |
| --- | --- | --- | --- |
| 1 | `reserve_run` passed twice for one id | `claim_run` claims the directory atomically with `os.mkdir`, then writes `claim.json` (mode "x") and commits, all before the workload check and the engine. `persist_raw` requires the claim and never overwrites | `serve/r8_bench_core.py` |
| 2 | `load_request` accepted a changed arm, and `n=1` with 143 conversations | `validate_request` is the single check, shared by the local preflight and the remote entry. See the list below | `serve/r8_bench_core.py` |
| 3 | `score_run` accepted a wrong revision and a missing final pass | `validate_raw` runs at adoption (`recover`, `save_client_result`), in `score_run` and in `compare_runs`. See the list below | `serve/r8_bench_core.py` |
| 4 | `compare_runs` accepted the same run twice | `compare_runs` rejects the same run, the same arm, swapped arms (run_a must be arm A and run_b arm B) and mixed synthetic and real data, and validates both raws even if `score` never ran | `eval/r8_driver.py` |

**`validate_request` checks:**
- the schema;
- that the run id matches and is bound to its arm (`r8-<arm>-…`);
- the exact pinned spec and frozen plan;
- the declared `n`, the actual count and the recomputed SHA-256 against the trusted constants
  (`eval.r8_bench.R8_EXPECTED`). The request's own digest is never trusted alone.

The remote `bench` calls it with no override and passes the trusted digest and count to `run_arm`.
The `expected` override exists only for synthetic tests and is never passed on the paid path (an
`ast` test checks this).

**`validate_raw` checks:**
- identity, pins, plan and workload against the request and the trusted constants;
- exactly 14 passes, in order (`first-singleton`, `warmup`, `bs{1,8,32,143}-rep{1,2,3}`), with their
  batch sizes and exclusion flags;
- call ranges, including partial last batches;
- reply ids, the first singleton's included, and reply fields;
- per-call token totals;
- finite, ordered timing: engine initialization before the first pass, passes without overlap,
  calls without overlap (the N08b `_check_timing`), and every `provider_s` within its call.

**Failed raws** can still be adopted for diagnosis once their identity matches, but they are never
scored or compared.

**Duplicate dispatch.**
- The paid entry point's local logic is `eval.r8_driver.dispatch`, which the Modal `main` calls
  without overrides.
- **Dry run:** validates and writes nothing.
- **With `--execute`:**
  - it creates `dispatch.json` exclusively before calling the remote function once;
  - it refuses a run that already has `client.json`, `raw.json` or a marker;
  - it saves `client.json` on success, failure or interruption (`BaseException`, so Ctrl+C counts),
    then re-raises.
- After a lost or interrupted client the only path is `recover` from
  `nutrition-runs:/r8-bench/<run_id>/raw.json`. No relaunch from this checkout is possible.

**Limits, stated honestly.** Neither guard gives global exactly-once semantics.
- The dispatch marker is local to this checkout. A launch from another machine or another copy of
  the repository is not prevented.
- `claim_run`'s `os.mkdir` is atomic only within one view of the Volume. Two containers running at
  the same time have separate mounts and see each other's directories only after a commit and a
  reload, so both could claim the same id. The claim prevents reuse of an id that was claimed and
  committed earlier, and the local marker prevents a second launch from here.
- Avoiding concurrent launches of the same id across machines remains an operating rule: one
  operator, one checkout.

## Protocol v2: provider-observed token binding (N10b; offline, not run)

**Why.** The N10 pilot (`r8-A-20261213T011618Z-37565c`, protocol v1) failed closed at its first
singleton. vLLM's `prompt_token_ids` for conversation 0 differed from the adapter's local
re-implementation of chat preprocessing. The cause is unknown, because v1 recorded no token
evidence. Protocol v2 stops predicting tokens locally and **learns them from the provider in
isolation**.

**What changes:**

| | v1 | v2 |
| --- | --- | --- |
| Excluded warm-up | one call at batch 143 | **143 isolated singleton calls** (`warmup`, batch size 1), in workload order |
| Binding source | local `chat_template_encoder` | provider `prompt_token_ids`, recorded while exactly one input is in flight |
| Schemas | `r8-request-v1`, `r8-raw-v1` | `r8-request-v2`, `r8-raw-v2`; `PLAN["protocol"] = "r8-protocol-v2"` |

**Unchanged:** the frozen FS workload (`28bd35af…`), the pins, `llm.chat`, the decoding,
`ENGINE_KW`, the effective-settings capture, 14 passes, and the same 12 measured passes (three
repeats of 1/8/32/143). Both arms use this identical design.

**Calibration rules** (`serve/r8_bench_core.VLLMChat`):
- **Before freezing,** every call must hold exactly one conversation (`calibration-batch`
  otherwise) and return exactly one output (`output-count`). Its prompt token ids must be present
  (`absent-provider-ids`) and non-negative ints (`invalid-provider-ids`).
- The first singleton calibrates conversation 0. The warm-up sees conversation 0 again, and its
  tokens must be identical (`changed-tokens`, with the first differing index).
- A sequence already owned by another conversation is a `collision`.
- `freeze()` requires all 143 conversations to be mapped (`incomplete-calibration`) to 143 distinct
  sequences.
- **After freezing (all measured passes, singletons included):**
  - each output is bound by its exact tokens to one conversation of the submitted batch, and input
    order is restored;
  - the errors are `unknown-tokens` (with the first differing index when the batch holds one
    conversation), `duplicate-binding` and `foreign-conversation`;
  - nothing new is learned, and there is no positional fallback, fuzzy match or token stripping;
  - generated text and quality labels never take part in binding.

**Evidence and validation.**
- `raw["calibration"]` holds `conv_ids` in order, 143 full SHA-256 digests of the canonical token
  JSON, the lengths, and `distinct`. Every reply carries `prompt_token_sha256` and `prompt_tokens`.
- `validate_raw`, used on adoption, scoring and comparison, checks the record against the workload
  and checks every reply of every pass, first singleton and warm-up included, against its
  conversation's digest and length.
- A failed run persists `error.diagnostics`: kind, stage, request id, lengths, digests and the first
  differing index where meaningful. It also persists `calibrated` and `frozen`. Diagnostics are
  bounded to at most 20 items per list and 200 characters per string, and never contain prompt text
  or token ids.
- The N10 v1 run stays immutable and inspectable with
  `python -m eval.r8_driver inspect --run-id r8-A-20261213T011618Z-37565c`. It can't be loaded,
  dispatched, reused or scored.
- Dispatch, claim, commit and recovery protections are unchanged.

**Implications:**
- **Timing:** the warm-up becomes 143 sequential singleton calls, which is slower than one batch
  (singletons at about 0.1–0.5 s each give about 15–70 s more per arm).
- **Cache** (corrected in N11):
  - Before the first measured pass, conversation 0 has been submitted twice (first singleton,
    warm-up) and every other conversation once (warm-up). Each measured pass adds one exposure.
  - So all measured passes repeat prompts, with prefix caching on (observed on hardware in N10).
  - Whether prefill is actually served from the cache is not recorded. There is still no uncached
    measurement.
- **Cost:** about $0.01–0.04 extra per arm at about $1.95/h.

**Re-estimated staged pilot** (same assumptions, L40S about $1.95/h):
- **Inputs:** engine initialization of 170 s observed for E4B in N10, with E2B assumed at most that;
  calibration about 15–70 s; three singleton passes about 45–215 s; nine batched passes about
  10–60 s; container start and idle about 60–90 s.
- **Per arm:** about 6–11 min, so **about $0.20–0.36**.
- **A + B:** about **$0.40–0.72**, uncertainty ±50%.
- **R8 cumulative:** with N10's about $0.14, about $0.55–0.86.

**Proposed stop rule for the next pilot:**
1. Launch A only. Stop if A ends `failed`, its raw result fails validation, or its run state is
   unknown. B never launches after a failed A.
2. Stop A by its exact ephemeral app id if it is still running 20 min after launch (projected over
   $0.65). Never touch the serving app.
3. Before B, compute N10 + A's estimated container cost. Launch B only if that sum plus A's cost
   (as B's estimate) stays at or below $1.00.

No root cause for N10 is claimed, and no hardware success is claimed: protocol v2 is tested only
with fake providers.

## Offline evidence (N09)

```bash
# from nutrition/ with the project venv; Windows needs a fresh --basetemp
python -m pytest -q -p no:cacheprovider --basetemp=<new dir> eval/tests/test_r8_bench.py eval/tests/test_r8_core.py eval/tests/test_r8_driver.py   # 99 passed
python -m pytest -q -p no:cacheprovider --basetemp=<new dir>                                    # 222 passed
python -m ruff check <the 7 R8 files> && python -m ruff format --check <the 7 R8 files>         # clean
python -m eval.r8_bench replay --model gemma-4-e4b --compare pipeline-r64__vllm-gemma-4-e4b__test   # ok, 104/138
python -m eval.r8_bench replay --model gemma-4-e2b --compare pipeline-r7a__vllm-gemma-4-e2b__test   # ok, 91/138
```

- `serve/r8_bench_modal.py` imports offline with sockets blocked; no Modal call is made.
- All timings in the tests are synthetic clock ticks, and test outputs go to pytest temp
  directories.
- No `eval/results/bench/` run exists yet.

## Execution (future; needs approval; each arm is its own paid run)

```powershell
# from nutrition/; nothing below has been run
.\.venv\Scripts\python.exe -m eval.r8_driver prepare --arm A        # free: request.json + printed commands
.\.venv\Scripts\modal.exe run --detach serve/r8_bench_modal.py --run-id <A run id> --execute
.\.venv\Scripts\python.exe -m eval.r8_driver score --run-id <A run id>
# then the same three lines for --arm B, and:
.\.venv\Scripts\python.exe -m eval.r8_driver compare --run-a <A run id> --run-b <B run id>
```

**Notes for execution:**
- The `modal run ... --execute` call goes through `eval.r8_driver.dispatch` and refuses a second launch of the same run id from this checkout.
- Monitor by app id (`modal app list --json`), with no timeout-wrapped log polling (lesson from R7b).
- A client exit isn't a failure: check `nutrition-runs:/r8-bench/<run_id>/raw.json` first.
- On overrun, stop only that ephemeral app with `modal app stop -y <app id>`. Never touch
  the deployed serving app (name redacted).
- `modal run` without `--execute` still contacts Modal, so use the driver for free dry runs.

## Cost estimate for the A/B pilot (to confirm before approval)

Each arm is one L40S container (about $1.95/h assumed):
- engine initialization 33–214 s, as historical `load_s`;
- the first singleton;
- one warm-up at 143;
- 3 × (143 singletons + 18 + 5 + 1 batched calls).

Historical batches of 143 FS prompts took about 4–9 s; singletons will dominate. Roughly 8–15 min
per arm, so **about $0.5–1.0 for A and B together**. The uncertainty is about ±50%. A binding
failure costs only the engine initialization of the failing arm (about $0.1).

## Unverified hardware assumptions (to check in the pilot, each fails safe)

1. vLLM 0.34 `llm.chat` tokenizes as template-to-text, then `encode(add_special_tokens=False)`.
   If not, the binding fails closed at the first singleton.
2. `RequestOutput.prompt_token_ids`, `.request_id` and `.outputs[0].{text, finish_reason, token_ids}`
   exist in 0.34 as used.
3. `pynvml` is importable in the vLLM image. If not, telemetry is unavailable and the run proceeds.
4. The `llm.llm_engine.vllm_config.*` attribute paths. A missing path is recorded as "unavailable".
5. E2B on an L40S loads with the same `ENGINE_KW`. It is expected to, since it fits an L4.
6. `runs_vol.commit()` from inside the function persists `raw.json` before the return.
7. The detached app keeps running if the local client is lost. Modal states that only the last
   triggered function stays alive, and `bench` is the only function called.

## Pilot results and result transport (N10c, N11)

**Results (N10c).** Both arms validated on one L40S each under protocol v2:
- **Arms:** A is E4B (`r8-A-20261213T041405Z-284c4a`), B is E2B (`r8-B-20261213T042030Z-8a322e`).
- **Report:** [`r8-ab-pilot-v2.md`](r8-ab-pilot-v2.md), corrected in N11.
- **Quality:** B − A is −15/138 in range at `bs143-rep1` (p = 0.0015).
- **Throughput:** median requests/s at batch 1/8/32/143 were 4.62/26.8/60.7/118.6 for A and
  8.97/47.7/105.9/161.0 for B. All passes repeat prompts with prefix caching on; cache hits weren't
  recorded.
- **Spend:** about $0.30 for both arms, so about $0.44 for R8.

**Transport (N11).**
- **Observed in N10c:** both clients failed to unpickle the successful return value (`'torch' module
  is not available`). The Volume raw results were valid and were recovered without re-dispatch.
- **Credible mechanism, not proven:** a container-only `str` subclass, such as torch's
  `TorchVersion` in `versions()`, survived `_finite`. My dtype explanation from N10c is withdrawn,
  because `effective_settings` already stringifies a dtype.
- **Fix:** `run_arm` now passes the payload through `to_plain_json` (strict JSON encode and decode,
  no `default`, then an exact-type check), then persists and returns that same object.
  - Unknown objects fail the run, persisted as failed with a `serialization` note; they are never
    stringified.
  - Failed payloads are normalized the same way, with a minimal fallback.
  - A failed run still re-raises its exception through Modal; the Volume raw is authoritative.
- **Notes:** `MEASURED_NOTE` and the module docstring now state the exact prior exposures. The N10c
  raw files keep their old note.

**Next experiment** (recommendation, not implemented):
- Run prefix caching off against on for E4B on the same L40S with identical inputs, about
  $0.20–0.33, or about $0.37–0.53 with a fresh caching-on control.
- Do this before E2B on an L4 (arm C), which would carry the same caching ambiguity and answers
  questions with lower decision value.
- See the report's section "Next experiment".

## Decisions needed

1. Approve the A/B pilot spend (about $0.5–1.0) after this implementation is reviewed.
2. The idle-window length and the price date for the scale-to-zero scenarios (1, 10, 100 and 1,000
   selections per active window).
3. Whether to run arm C (E2B on an L4). N11 recommends the prefix caching on/off ablation
   first; see above.
