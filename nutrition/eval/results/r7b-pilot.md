# R7b pilot: run attempt (2026-12-12), **blocked: training cancelled at step 34/63**

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

Pre-registration: [r7b-preregistration.md](r7b-preregistration.md) (sha256 `774340a0…`, unchanged).
Config: `train/configs/gemma4-e2b-sel-v5-pilot-1.yaml` (sha256 `1b4b47e7…`, unchanged).

**Outcome:**
- The single approved training run started on an L4 and was cancelled by Modal at step 34 of 63,
  after the local `modal run` client was interrupted.
- No adapter, merged model, `config.yaml` or `metrics.json` was written.
- Per the protocol there was **no retry and no evaluation**. The pre-registered contrast, the gates
  and the descriptive comparisons were **not computed**, and no claim about the LoRA can be made.

## Preflight (all passed before any GPU time)

| Check | Result |
| --- | --- |
| N05 hashes: config, E4B v5 config, selector-v5 train/val, baseline `pipeline-r7a__vllm-gemma-4-e2b__zs__test.jsonl`, pre-registration, r7a report, E4B cache | All 8 equal the recorded values |
| P1: no R7b cache file or `pipeline-r7b__*` outputs | None |
| E4B parse coverage | 166 requests, 166 unique keys, 166 usable cache hits |
| P2: run name free (`modal volume ls --json nutrition-runs /`, untruncated) | 8 existing runs; `gemma4-e2b-sel-v5-pilot-1` absent |
| P3: Volume data = local build (`modal volume get nutrition-data /selector-v5/{train,val}.jsonl` into a fresh `%TEMP%\r7b-<guid>`) | train `8febbea2…`, val `f693a612…`: identical |
| P4: serving app (`modal app list --json`) | the deployed serving app (name redacted) [serving app id redacted] deployed (v4, 2026-12-10 21:16), 0 tasks |
| P5: token lengths | **Resolved: none over 1,536** (method below) |

**P5 method.**
- **Files:** only `tokenizer.json`, `tokenizer_config.json` and `chat_template.jinja` of
  `google/gemma-4-E2B-it` @ `4adf15748de9e1a0097b6274cee9c15836c41c37` were fetched, into the scratch
  folder. No weights were fetched.
- **Rendering:** `jinja2` isn't installed locally and no dependency was added, so the template was
  read and rendered by hand for (system, user, assistant) string turns with no tools and thinking
  off:

  `<bos><|turn>system\n{system|trim}<turn|>\n<|turn>user\n{user|trim}<turn|>\n<|turn>model\n{assistant}<turn|>\n`

  `<bos>`, `<|turn>` and `<turn|>` each encode to a single id (2, 105, 106).
- **Tokenizer:** `tokenizers` 0.23.3, `add_special_tokens=False`.
- **Rows:** the shuffled 1,000 training rows (ordered id hash `27dc5e4d…9e10` reproduced) and the
  first 200 validation rows.

| Rows | Median | p95 | Max | > 1,536 | Prompt is a prefix of the full sequence | Completion tokens, max |
| --- | --- | --- | --- | --- | --- | --- |
| train 1,000 | 781 | 1,119 | 1,432 | 0 | 1,000/1,000 | 14 |
| val 200 | 830 | 1,109 | 1,479 | 0 | 200/200 | 14 |

**Residual uncertainty:** the hand rendering is not transformers' own `apply_chat_template`. The
margin is 104 tokens (train) and 57 (val) against a template difference of a few special tokens.

## What ran

- **Training launch:** `modal run train/sft_modal.py --config train/configs/gemma4-e2b-sel-v5-pilot-1.yaml`
  from `nutrition/`.
  - It was started at 15:37:49 CST through WMI (`Win32_Process.Create`, `cmd /c`, with output to
    `train.log`), so that Claude Code's background-shell reaper could not kill the client.
  - The command and the config were unchanged. Ephemeral app [ephemeral Modal app id redacted]
    (`fitcore-nutrition-train`); container [Modal container id redacted], started 15:38:00.
- **Progress** (remote logs): weights loaded from the HF cache Volume in about 3 s. Steps ran at
  about 15–18 s each, projecting about 20 min of training, within the estimate.

  | Step | Metric | Value |
  | --- | --- | --- |
  | 10 | train loss | 0.477 (token accuracy 0.906) |
  | 20 | train loss | 0.145 (0.951) |
  | 20 | eval loss | 0.0770 (eval token accuracy 0.982; 52.5 s per eval pass) |
  | 30 | train loss | 0.0957 (0.968) |

- **Failure:**
  - At 15:46:39 the local client printed `^C` and exited at step 25. The exit-code file stayed empty
    because the `cmd` wrapper was interrupted too.
  - The remote container kept training until Modal cancelled the input at 15:48:22 (step 33/34):
    "Received a cancellation signal… failed to respond to cancellation for too long: 30 seconds -
    killing task".
  - Then: "Stopping app - local client disconnected. Use `modal run --detach` to keep apps running
    even if your local client disconnects."
  - App state `stopped` at 15:49:30. No containers remain; this was checked with
    `modal container list` at 15:49:13 and again after the stop.
- **Cause of the `^C`:** not established.
  - It was not sent by any command in this task.
  - Candidate: the progress monitor polled `modal app logs` under coreutils `timeout 25`, and on
    Windows ending a console program can raise a console Ctrl+C event. But the training client ran in
    its own WMI-created console, so this is unconfirmed.
  - Another candidate is session process cleanup by the harness.
- **Not run:** artifact checks (there were no artifacts), evaluation, scoring.

## State left behind

| Location | State |
| --- | --- |
| `nutrition-runs:/gemma4-e2b-sel-v5-pilot-1/` | Partial: `checkpoints/` (empty) and `wandb/` (offline run files). No `adapter/`, `merged/`, `config.yaml` or `metrics.json`. Left in place, not deleted. `_train` refuses a run name only if `merged/` exists, so this directory would not block a re-run under the same name. |
| Local | No `eval/cache/pipeline__vllm__run-gemma4-e2b-sel-v5-pilot-1.jsonl`, no `pipeline-r7b__*` predictions. Every other file is unchanged. Scratch: a local scratch directory (path redacted) (downloaded data, tokenizer files, client log `train.client-interrupted.log`, remote log snapshots). |
| Serving app (name redacted) | Untouched, deployed, 0 tasks |

## Cost

- **Estimated:** the container ran from 15:38:00 to about 15:48:52, about 11 min on an L4. That is
  about **$0.15** at an assumed $0.80/h, plus small CPU and memory charges.
- **Free:** the preflight Modal calls (Volume listing and downloads, app list) used no GPU, and the
  Hugging Face tokenizer download is free.
- **Observed billing:** not checked; see the Modal dashboard.
- **Approved for N06:** $0.35–0.45. A complete re-run would add about $0.35–0.45, which would take
  the total past the approved estimate.

## Decisions needed (not taken here)

1. **Whether to re-run.** A re-run needs Codex's decision and the owner's (name redacted) approval, because it was not
   covered by N06 and would exceed the estimate.
2. **How to launch it.** Modal itself recommends `modal run --detach`. That changes only how the
   client is attached, not the job. Alternatively, keep the foreground client but stop polling it
   with `timeout`-wrapped commands while training runs.
3. **Run name.** Keep the same name, since the partial directory doesn't block it, or remove the
   partial directory first. Either choice should be recorded as a protocol deviation.
