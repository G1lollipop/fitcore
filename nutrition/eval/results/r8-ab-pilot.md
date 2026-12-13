# R8 A/B pilot: **blocked at arm A** (output binding failed closed), 2026-12-12

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

**Outcome:**
- Arm A (untuned Gemma 4 E4B, L40S) was launched once. Its engine started on the real hardware.
- At the **first singleton** the adapter's output binding failed closed:
  `BindingError: output 0 matches no submitted prompt`. vLLM's returned `prompt_token_ids` did not
  equal the adapter's precomputed encoding of conversation 0.
- No measured pass ran, so there are **no throughput, latency or quality results**.
- Per the protocol there was no retry and **arm B was not launched**. Arm C was not considered.
- Estimated spend: about **$0.14**.

This is the failure mode the N09 plan listed as unverified assumption 1. It failed safe as
designed: the binding was rejected before any measurement, the failure was persisted, and nothing
was relaunched.

## Preflight (all passed before the launch)

- **Code and data:** checkout `013c4a9` on `nutrition-v2`; R8 file hashes equal N09b
  (`r8_bench_core.py` `255790331b34c277`, `r8_bench_modal.py` `f1827d9f86e45b02`, `r8_driver.py`
  `9d9d4d2b6b3d9190`, `r8_bench.py` `67d2fd35b4239dac`).
- **Workload:** digest `28bd35af5e052723dd31684ad7d03d4f6ab0a68b3da1cb79812e5b2eceda03c5`;
  `eval/cache` has 21 files, and its baseline listing hash `3fa13da2…` was unchanged after the run.
- **Modal state:** no active apps besides the deployed serving app (name redacted) and the deployed API app (name redacted)
  (both deployed, 0 tasks) and no containers. The volumes `nutrition-runs`, `nutrition-data` and
  `nutrition-hf-cache` exist. `nutrition-runs:/r8-bench` and `eval/results/bench/` did not exist.
- **Rate assumption:** about $1.95/h for an L40S, as of 2026-12-12.

## What ran

| Step | Detail |
| --- | --- |
| Prepare | `python -m eval.r8_driver prepare --arm A` gave run `r8-A-20261213T011618Z-37565c`: 143 unique FS conversations, digest `28bd35af…`, spec E4B `4ecc2ba6…` on an L40S |
| Launch (once) | `modal run --detach serve/r8_bench_modal.py --run-id r8-A-20261213T011618Z-37565c --execute` at 19:16:29 CST; app [ephemeral Modal app id redacted] |
| Dispatch marker | `dispatch.json` written before the remote call |
| Remote | Container [Modal container id redacted] started 19:16:38. `claim.json` was committed at 19:16:38, before the engine. Engine initialization took **170.1 s**. The first singleton raised `BindingError`. The failed `raw.json` was persisted at 19:19:31 |
| Client | Exit 1 at 19:19:42; `client.json` recorded `client_wall_s` 178.3 and the error |
| Shutdown | The container was gone by 19:20:53; the app was `stopped` at 19:20:56. No manual stop needed; the serving app was not touched |
| Recovery | `modal volume get nutrition-runs /r8-bench/<run>/raw.json`, then `python -m eval.r8_driver recover`, which adopted the failed raw for diagnosis. No new inference |

## What the failed run did establish (observed, single container)

| Item | Value |
| --- | --- |
| GPU (NVML and torch) | NVIDIA L40S, UUID redacted, driver 620.70.10, 48.3 GB total |
| Software | vLLM 0.34.0, torch 2.14.0+cu130, transformers 5.22.2, CUDA 13.0 |
| Effective engine settings | prefix caching **on**, block size 64, 17,360 GPU blocks, `gpu_memory_utilization` 0.85, bf16, `max_model_len` 4096, chunked prefill on, `max_num_seqs` 256, `max_num_batched_tokens` 8192, `enforce_eager` False |
| Engine initialization (E4B, new container) | 170.1 s: one observation. Page-cache state unknown, so it is not called "cold" |
| NVML | available; 1,579 samples at 100 ms. Per-pass windows are absent because no pass completed |
| Persistence | `claim.json` before the engine, and the failed `raw.json` on the Volume, both as designed |

## Why it failed (diagnosis; the cause is not confirmed)

- **What failed:** `VLLMChat` binds each output to the conversation whose precomputed token ids
  (`chat_template_encoder`: chat template to text, then `encode(add_special_tokens=False)`) equal
  `output.prompt_token_ids`. For conversation 0 they differed.
- **Diagnostic gap:** the raw result does not record either id sequence. The implementation reported
  only "matches no submitted prompt", so the exact difference is unknown.
- **Candidate causes, none verified:**
  1. **Content format.** vLLM may convert string message content into a list of `{"type": "text"}`
     parts before applying the template. In the Gemma 4 template (E2B snapshot `4adf1574…`,
     inspected offline), a system message given as a list renders each part as
     `item['text'] | trim + ' '`, with a trailing space, while a string renders without one. That
     would add a token before `<turn|>`.
  2. **Special tokens.** vLLM's chat path may tokenize the rendered text with different
     special-token handling, for example a second `<bos>`.
  3. **Template source.** vLLM may use the processor's chat template rather than the tokenizer's.

## Artifacts

All local artifacts are in `eval/results/bench/r8-A-20261213T011618Z-37565c/` (sha256 prefix):

| File | sha256 |
| --- | --- |
| `request.json` | `e4f970eaedb2a1db` |
| `dispatch.json` | `42c56b750be1ea59` |
| `client.json` | `dec0e58dd4543565` |
| `raw.json` (failed; adopted from the Volume) | `8a60f7c756e32395` |

Remote: `nutrition-runs:/r8-bench/r8-A-20261213T011618Z-37565c/{claim.json, raw.json}`. No
`summary.json`, since a failed run is unscoreable by design.

## Cost

| | Estimate |
| --- | --- |
| Arm A | about 4.2 min of L40S container time (19:16:38 to about 19:20:50) at about $1.95/h ≈ **$0.14**, plus small CPU and memory charges |
| Arm B | not launched, $0 |
| **Combined** | **about $0.14**, well under the $1.00 threshold |

Observed billing was not checked.

## Limitations and next decisions

- There are **no benchmark results**: nothing on throughput, latency, quality, determinism or cost
  per selection. The only observations are one engine initialization time and the device and
  settings identity.
- **Arm C:** not recommended until A and B have run. The measurement path has not been validated
  on hardware.
- **Proposed fix, for Codex to decide (not implemented, needs a new task):**
  - Record a diagnostic on any `BindingError`: lengths, the first differing position, and decoded
    windows around it.
  - Derive the binding ids from vLLM's own chat preprocessing in the container (the same code path
    `llm.chat` uses) instead of a re-implementation. Alternatively, render the prompts once and call
    `llm.generate` with token prompts, which makes binding exact, but that changes the serving path
    and would need an equivalence check against `llm.chat` outputs.
  - Any re-attempt of arm A needs a new run id, the marker policy kept, and the owner's (name redacted) approval of new
    spend.
