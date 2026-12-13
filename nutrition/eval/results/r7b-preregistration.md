# R7b pre-registration: one exploratory Gemma 4 E2B selector LoRA pilot (draft, written 2026-12-12)

> **Publication redactions (editorial):** personal names, absolute workstation paths, Modal app and container identifiers, and deployed service names are replaced with neutral descriptions marked "redacted". Research run keys, hashes, numbers, dates, failed attempts, methods, controls and stop rules are unchanged.

**Status: design accepted by Codex (N04), corrected in N05; not run.** This note was written offline,
before any R7b training or inference. The config exists (`train/configs/gemma4-e2b-sel-v5-pilot-1.yaml`).
No cache entry or prediction for R7b exists. Running it needs the owner's (name redacted) explicit approval of the spend.

## Question and scope

R7a ([r7a-controls.md](r7a-controls.md)) found that untuned E4B selects better than untuned E2B with
few-shot (FS) prompts: +13 net on the R6 dev set, mostly food choice. R7b asks one question:

> With parse, candidates, prompt, reply parser and scorer held fixed, does a LoRA trained on 1,000
> selector-v5 examples improve untuned Gemma 4 E2B's zero-shot (ZS) selection on the R6 dev set?

- **Exploratory, on a reused dev set.** The R6 dev set (`phrases-test` v1, 138 scored) has been the
  R5 test set, the R6 tuning set and the R7a set. A pass is a resource signal, not evidence of
  generalization and not an equivalence claim against E4B.
- **One run, no sweep.** One config, one seed, one training run, one evaluation batch.
- **Why ZS is the contrast:** the LoRA is trained on ZS conversations. The FS size gap was the
  reason to look at E2B; it is not the training baseline.

## The pilot (copies the E4B v5 recipe; only the base model changes)

Config: `train/configs/gemma4-e2b-sel-v5-pilot-1.yaml`, sha256
`1b4b47e7b9c3ab7293070470159ac0e73521b76071c82f039e95f4aa878f544b`.
- **Compared field by field** (parsed YAML) with `gemma4-e4b-sel-v5-pilot-1.yaml` (sha256
  `e4794da1…`). The only differences are:
  - `run_name`;
  - `base_model` and `base_revision`;
  - `gpu`, which the E4B config sets to L40S and this one omits.
- Every other key and value is identical, including types.

| Field | R7b value | Source and check |
| --- | --- | --- |
| `run_name` | `gemma4-e2b-sel-v5-pilot-1` | New. No local config, cache or prediction uses it. Whether the `nutrition-runs` Volume has it is a preflight check; `_train` also refuses to start if `/runs/<name>/merged` exists |
| `base_model` / `base_revision` | `google/gemma-4-E2B-it` @ `4adf15748de9e1a0097b6274cee9c15836c41c37` | Equal to `serve.bakeoff_modal.MODELS["gemma-4-e2b"]` (checked by import), the weights of the untuned R7a baseline |
| `data_version` | `selector-v5` | Local `data/build/selector-v5/train.jsonl` sha256 `8febbea22b841b6412c848f06fe25509035910ce34b515be2f106b43aad4b2ec` (3,229 rows); `val.jsonl` `f693a61244f7b35f0b4a7a20692ba8bb6968def9258820177bf935a5e20ff915` (219) |
| `seed` | `20261210` | Same as the E4B v5 pilot |
| `max_train_examples` / `max_val_examples` | 1000 / 200 | Same |
| `epochs`, `batch_size`, `grad_accum` | 1, 8, 2 (effective 16, 63 steps) | Same; also R4's E2B settings |
| `learning_rate`, `lora_r`, `lora_alpha`, `lora_dropout` | 2.0e-4, 16, 32, 0.0 | Same |
| `max_length`, `eval_steps` | 1536, 20 | Same |
| GPU | key omitted, so `main()` computes `large = False` and calls `train` (`gpu="L4"`) | `train/sft_modal.py`. R4's E2B 1k pilots peaked at 15.8 GB at the same batch size and length on an L4 (24 GB) |
| LoRA targets | the default `LORA_TARGETS` (attention and MLP projections of the language model) | `train/sft_modal.py` |
| Libraries | torch 2.15.0, transformers 5.26.0, trl 1.19.0, peft 0.22.0 (pinned in the image) | Unchanged since R4 (git history of `train/sft_modal.py`) |

**Serving route:** `serve.bakeoff_modal.function_name("run:gemma4-e2b-sel-v5-pilot-1")` returns
`generate`, which is an L4. I checked this by importing the real function with sockets blocked.

### What the 1,000 examples are (computed locally)

- **Sampling:** `_train` shuffles `train.jsonl` with `random.Random(20261210)` and takes the first
  1,000.
  - Ordered sample-ID hash convention: SHA-256 of the UTF-8 ids in sampled order, joined by LF,
    with no trailing newline.
  - Value: `27dc5e4dcf84507bf0a5a1854c7a19419dfddc73430485128f73929c526b9e10`.
  - The first ids are `selector-v5-train-001421`, `-000127`, `-000675`.
- **Composition:**
  - by kind: 553 specific, 386 generic, 61 "none";
  - by gold rank: 431 rank 1, 235 rank 2, 78 rank 3, 49 rank 4, 38 rank 5, 30 rank 6, 27 rank 7,
    51 rank 8.
  - R6.3's inserted golds sit in the last slot, so rank 8 carries a position shortcut.
  - The subset has 734 distinct gold FDC ids and 4,184 distinct candidate ids.
- **Format:**
  - Every example has the same message pattern: (system, user) prompt and one assistant completion.
  - The system prompt equals today's `SELECT_SYSTEM` in all 1,000.
  - Every user message shows `Quantity: 1`, as R6.0 inference does.
  - The zero-shot inference conversation (`select_messages(..., few_shot=False)`) has the same
    (system, user) form. Loss is on the completion only.
- **Completions:** all 1,000 are valid JSON, and every portion letter is a quoted string (333 carry
  a letter). So training directly teaches the format that untuned E2B ZS broke three times in R7a.
  That is why one gate excludes those rows.
- **Length (token truncation risk: UNRESOLVED):**
  - In characters, prompt plus completion is 2,405 at the median, 3,098 at p95 and 3,921 at most.
    That is below R4's selector-v2 subset (maximum 4,273), whose config notes about 1,250 tokens at
    most for those prompts.
  - This is only an indirect estimate. The Gemma tokenizer at the pinned revision isn't available
    offline, so nothing has measured the chat-templated token counts against `max_length` 1536.
  - If TRL truncates an example, it cuts the end, which is the completion.
  - A low eval loss cannot show that completions fit. Eval loss is computed on whatever survives
    truncation, and the val split shares this risk.
  - The risk stays open unless preflight P5 below, which needs network approval, is run.
- **Label quality and provenance:**
  - **Where the labels come from:** code, not a model. It is the spec's own food for specific
    examples, or `pipeline/preference.py` for generic mentions, with v5's removed-part relabels
    (23 relabelled, 13 dropped). No model chose a food or a portion. Mentions are rewritten by
    Qwen3.5-9B under the `faithful` guard (R6.3).
  - **What has been audited:**
    - R3 audited **one slice**: 40 random generic examples whose label overrides the retriever's
      top 1, out of 932 such overrides in selector-v1 train. About 29 were right, about 6 wrong and
      about 5 debatable.
    - R3's own extrapolation (overrides were 23% of generic examples, so roughly 4–5% of all generic
      labels wrong) is an estimate for selector-v1.
    - R6.3's 50-example spot check found individual inherited errors ("cheese spread" → ham and
      cheese spread; "chicken skin" → skin not eaten). It gave no rate.
  - **What is not known:** v5's overall label error rate has not been measured. Neither audit may
    be extrapolated to it, and these labels are not assumed to be any given share wrong.
  - **Known systematic risk:** the plainest-entry policy can push toward variants like "without
    meat" (R6.4).
  - **Overlap with R6 dev:** the training data excludes R6-dev-like mentions (R6.3 leakage filter).
    Codex's reconstruction of this subset found wording overlap of 2/142 and gold-food overlap of
    1/129.

## Volumes: their roots against the container mounts

| Volume | Path on the Volume (what `modal volume ls/get` takes) | Same file inside the training container |
| --- | --- | --- |
| `nutrition-data` | `/selector-v5/train.jsonl`, `/selector-v5/val.jsonl` | `/data/selector-v5/…` |
| `nutrition-runs` | `/gemma4-e2b-sel-v5-pilot-1/{config.yaml, metrics.json, adapter/, merged/}` | `/runs/gemma4-e2b-sel-v5-pilot-1/…` (vLLM loads `/runs/<name>/merged`) |

- The E4B v5 pilot trained from the `nutrition-data` copy on 2026-12-10.
- The local build is dated 2026-12-10 22:08, but no local record of the uploaded hash exists, so
  preflight P3 compares the two.
- If they differ, stop. Don't run `train.upload_data --force`: that would overwrite the data the E4B
  v5 pilot used, so it needs Codex's decision.

## Commands (prospective, PowerShell 5.1 from `nutrition/`, not run)

These run in one PowerShell session. Native commands don't throw in PowerShell, so every step
checks `$LASTEXITCODE` or a hash and `throw`s on failure. Modal's stderr deprecation warnings are
silenced through `PYTHONWARNINGS`, not by redirecting stderr.

```powershell
Set-Location nutrition  # from the repository root (workstation path redacted)
$env:PYTHONWARNINGS = 'ignore'; $env:PYTHONIOENCODING = 'utf-8'
$modal = '.\.venv\Scripts\modal.exe'
$RUN = 'gemma4-e2b-sel-v5-pilot-1'
$CFG_SHA   = '1b4b47e7b9c3ab7293070470159ac0e73521b76071c82f039e95f4aa878f544b'
$TRAIN_SHA = '8febbea22b841b6412c848f06fe25509035910ce34b515be2f106b43aad4b2ec'
$VAL_SHA   = 'f693a61244f7b35f0b4a7a20692ba8bb6968def9258820177bf935a5e20ff915'
$BASE_SHA  = 'bee7e1d8c03d9b1392c538d180aba5f668f128243bde44a37ab59d3f3833b27d'   # r7a E2B ZS baseline .jsonl
function Get-Sha([string]$p) { (Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash.ToLower() }
$tmp = Join-Path $env:TEMP ('r7b-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null          # fresh, outside the repo
"scratch: $tmp"

# --- Preflight (no GPU) ---
# P1 local inputs unchanged
if ((Get-Sha "train\configs\$RUN.yaml") -ne $CFG_SHA) { throw 'P1: config hash changed' }
if ((Get-Sha 'data\build\selector-v5\train.jsonl') -ne $TRAIN_SHA) { throw 'P1: local train.jsonl changed' }
if ((Get-Sha 'data\build\selector-v5\val.jsonl') -ne $VAL_SHA) { throw 'P1: local val.jsonl changed' }
if ((Get-Sha 'eval\results\predictions\pipeline-r7a__vllm-gemma-4-e2b__zs__test.jsonl') -ne $BASE_SHA) { throw 'P1: baseline changed' }
if (Test-Path "eval\cache\pipeline__vllm__run-$RUN.jsonl") { throw 'P1: R7b cache already exists' }
if (Get-ChildItem eval\results\predictions -Filter 'pipeline-r7b__*') { throw 'P1: R7b outputs already exist' }
# P2 run name free at the nutrition-runs Volume root (= /runs inside containers)
$ls = (& $modal volume ls nutrition-runs / | Out-String); if ($LASTEXITCODE -ne 0) { throw 'P2: volume ls failed' }
if ($ls -match [regex]::Escape($RUN)) { throw "P2: $RUN already exists on nutrition-runs" }
# P3 the Volume copy of selector-v5 equals the local build
& $modal volume get nutrition-data /selector-v5/train.jsonl "$tmp\train.jsonl"; if ($LASTEXITCODE -ne 0) { throw 'P3: get train failed' }
& $modal volume get nutrition-data /selector-v5/val.jsonl "$tmp\val.jsonl";     if ($LASTEXITCODE -ne 0) { throw 'P3: get val failed' }
if ((Get-Sha "$tmp\train.jsonl") -ne $TRAIN_SHA) { throw 'P3: Volume train.jsonl differs: STOP, do not re-upload' }
if ((Get-Sha "$tmp\val.jsonl") -ne $VAL_SHA) { throw 'P3: Volume val.jsonl differs: STOP' }
# P4 the serving app is deployed (read-only)
$apps = (& $modal app list | Out-String -Width 250); if ($LASTEXITCODE -ne 0) { throw 'P4: app list failed' }
if ($apps -notmatch '<deployed serving app; name redacted>') { throw 'P4: serving app not deployed' }
# P5 (optional, needs network approval to download the tokenizer): token lengths. Not written here.

# --- 1. Training: the ONLY step that updates weights ---
$t0 = Get-Date
& $modal run train/sft_modal.py --config "train/configs/$RUN.yaml" | Tee-Object -FilePath "$tmp\train.log"
if ($LASTEXITCODE -ne 0) { throw "training failed after $((Get-Date)-$t0)" }
"training wall: $((Get-Date)-$t0)"

# --- 2. Training artifact checks (nutrition-runs Volume root /$RUN = /runs/$RUN in the container) ---
& $modal volume get nutrition-runs "/$RUN/config.yaml"  "$tmp\config.yaml";  if ($LASTEXITCODE -ne 0) { throw 'T: config.yaml missing' }
& $modal volume get nutrition-runs "/$RUN/metrics.json" "$tmp\metrics.json"; if ($LASTEXITCODE -ne 0) { throw 'T: metrics.json missing' }
$merged = (& $modal volume ls nutrition-runs "/$RUN/merged" | Out-String); if ($LASTEXITCODE -ne 0) { throw 'T: merged/ missing' }
$merged
.\.venv\Scripts\python.exe -c "import json,sys,yaml,math; c=yaml.safe_load(open(sys.argv[1])); m=json.load(open(sys.argv[2])); ok=[c['data_sha256']=={'train':sys.argv[3],'val':sys.argv[4]}, c['n_train']==1000, c['n_val']==200, c['base_revision']=='4adf15748de9e1a0097b6274cee9c15836c41c37', c['seed']==20261210, 'L4' in m['gpu'], math.isfinite(m['final_eval']['eval_loss'])]; print(ok, m['train_runtime_s'], m['train_loss'], m['final_eval']['eval_loss'], m['peak_mem_gb'], c['versions']); sys.exit(0 if all(ok) else 1)" "$tmp\config.yaml" "$tmp\metrics.json" $TRAIN_SHA $VAL_SHA
if ($LASTEXITCODE -ne 0) { throw 'T: training artifact check failed: STOP, do not evaluate' }

# --- 3. Evaluation: one L4 select batch, E4B cached parse, zero-shot ---
& .\.venv\Scripts\python.exe -m eval.pipeline_run --arm "vllm:run:$RUN" --parse-arm vllm:gemma-4-e4b --zero-shot --set test --tag r7b
if ($LASTEXITCODE -ne 0) { throw 'E: pipeline_run failed' }
```

### Training artifact checks (step 2), against the `nutrition-runs` Volume

- `config.yaml`:
  - `data_sha256` equals the local train and val hashes;
  - `n_train` = 1000, `n_val` = 200;
  - the base revision and seed as configured;
  - `versions` recorded.
- `metrics.json`:
  - `gpu` names an L4;
  - a finite `final_eval.eval_loss`;
  - `train_runtime_s`, `train_loss` and `peak_mem_gb` are recorded.
- `merged/` is listed with weights and a tokenizer.

If any check fails, stop and don't evaluate.

### Inference metadata checks (step 3), against `eval/results/predictions/pipeline-r7b__vllm-run-gemma4-e2b-sel-v5-pilot-1__zs__test.*`

These are the N03 checks:
- `meta.failed == 0` (the CLI can exit 0 on failure);
- `called` = 143 unique select conversations, one batch;
- the batch's `repo` is `/runs/gemma4-e2b-sel-v5-pilot-1/merged`, `revision` is null for a run,
  `vllm` is `0.34.0` and `gpu` is `L4`;
- `pipeline r6.4`, `catalog r3`, `prompt_version r2-p2`, `select_shots zero`,
  `parse_arm vllm:gemma-4-e4b`, `tag r7b`, `n 166`;
- 166 unique ids, with predictions in trace order;
- parse and ordered candidates equal to the E4B r64 trace;
- the E4B cache is unchanged, and only the new `pipeline__vllm__run-gemma4-e2b-sel-v5-pilot-1.jsonl`
  is created.

If any check fails, stop and don't score.

**What updates weights:** only step 1 (`adapter/` and `merged/` under the run directory).
Preflight, the checks, evaluation and scoring change no weights. `train.upload_data` is not part of
R7b. **Retries:** none. An infrastructure failure is reported, and a re-run needs Codex's approval.

### Overrun: monitoring and stopping (not executed)

- **Hard limit:** the only enforced cutoff is the training function's `timeout` of 4 hours
  (`TRAIN_KW` in `train/sft_modal.py`). At L4 rates, a run that hit the timeout would cost about $3.2.
- **Monitoring threshold:** 30 minutes after `modal run` starts, check progress. This threshold is
  for monitoring only; nothing enforces it. Expect about 20 minutes of training (63 steps) plus
  load and merge.
- **How to check, from a second PowerShell window:**
  - `& $modal app list` shows the ephemeral `fitcore-nutrition-train` app and its id.
  - `& $modal app logs <app-id>` shows the trainer's step logs (`logging_steps` 10).
- **Decision rule (pre-registered here):** stop and report if the logs project completion past
  about 60 minutes in all, or show no step progress for 10 minutes.
- **How to stop:**
  - Press Ctrl+C in the `modal run` window. It runs in the foreground with no `--detach`, so ending
    the client stops the ephemeral app.
  - Then run `& $modal app stop <app-id>`.
- **How to confirm it stopped:**
  - `& $modal app list` should show the app as stopped.
  - `& $modal container list` should show no container for it.
- **After a stop:**
  - `/gemma4-e2b-sel-v5-pilot-1/` may exist on `nutrition-runs` without `merged/`, and `_train`
    would let the same name run again.
  - Any re-run needs Codex's approval and is reported as a protocol deviation.

## Pre-registered analysis (frozen; unchanged from N04)

Scored with the R7a method:
- plain predictions, no fallback;
- all 138 scored ids of `phrases-test` v1;
- `eval.score.score_item`.

The baseline is `eval/results/predictions/pipeline-r7a__vllm-gemma-4-e2b__zs__test.jsonl`
(sha256 `bee7e1d8c03d9b1392c538d180aba5f668f128243bde44a37ab59d3f3833b27d`, 94/138).

**Primary contrast:** E2B LoRA ZS − untuned E2B ZS, with the same E4B parse, ordered candidates,
prompt `r2-p2` ZS, `read_select`, scorer and no fallback. Reported:
- k/138 with its Wilson CI;
- both discordant counts (baseline only and LoRA only) and the net;
- an exact two-sided McNemar p;
- a paired percentile bootstrap 95% CI (`eval.score.compare`, `SEED` and `N_BOOT` from `eval/score.py`).

**Malformed output, reported separately:**
- The three baseline malformed rows are `size_pancake_large_2`, `vol_sugar_2tsp` and
  `dish_turkey_sub`.
- Report every arm's count of unreadable select replies, and the transitions on those three rows.
- Report the net gain on the other 135 scored rows.
- All 138 rows stay in the primary contrast; nothing is re-parsed or dropped.

**Resource gates** for discussing a follow-up. Both must hold:
1. Net wins over E2B ZS of **at least +5** on all 138 rows. That is half of the 10-row gap from
   E2B ZS (94) to E4B FS (104).
2. Net wins of **at least +3** on the 135 rows outside the three malformed cases.

These gates decide only whether a follow-up is worth discussing. They are not significance or
equivalence tests, and a pass is not a generalization claim. If either gate fails, R7b ends: no
second seed, no larger data and no hyperparameter change on this question.

**Descriptive only, no gates:**
- The LoRA against untuned E4B ZS (100) and E4B FS (104), each with paired counts and a bootstrap CI.
- The N01/N03 first-failing-stage attribution of discordant rows.
- The rank-1 share, the "none" count, and exact-reference picks.
- Training loss, eval loss and peak memory.

## Cost (estimated)

- **Training:** R4's E2B 1k pilots (same batch size, length and steps; selector-v2) took 19.3–19.5
  min of training on an L4. With model download or load and the merge (about 5–10 min), that comes
  to about 25–30 min, which is about $0.30–0.40 at about $0.80/h. R4 reported about $0.30 per pilot.
- **Evaluation:** one L4 batch of 143 prompts. R7a's L4 batches took 58–222 s of wall time, and the
  first load of a new merged model is likely cold, so allow 3–5 min: about $0.05.
- **Total:** about $0.35–0.45.

## Fresh evaluation for a later confirmation (assessment only; no data built, nothing used for R7b)

| Set | State | Fresh? |
| --- | --- | --- |
| `phrases-dev` v1 (112, 88 scored) | Tuned on in R1–R4: aliases, the label policy and the catalog fixes were chosen from its misses | No |
| `phrases-test` v1 (166, 138 scored) | R5 test, then R6 dev, R7a and R7b | No |
| `phrases-v2` (174) and `quantity-v2` | Sealed and spent at R6.5 (pre-registered single run) | No, and must not be reopened |
| `quantity-v1` | Used at R5 for criterion 3; it checks consistency only, with no kcal ranges | No, and not a fit |
| `data/build/heldout.jsonl` (347 template examples) | No committed report or eval script reads it. Any earlier use is unknown beyond those records. Not food-disjoint from the R7b training data, see below | **Not a clean food-disjoint set** |
| A new `phrases-v3`, drafted and frozen before any R7b-follow-up run | Doesn't exist | Yes, but it is new data |

**Correction (N05) on `heldout`.** `data/make_examples.py` puts a phrase in `heldout` if **any** of
its foods is one of the held-out foods. Multi-food phrases also contain foods that are not held out.
The 119 held-out foods recorded in `stats.json` (`heldout_foods`) are therefore not the foods
present in the file. Counted locally from `fdc_ids`:

| Count | Value |
| --- | --- |
| Rows | 347 |
| Distinct FDC ids in those rows | 219 |
| Rows with any id that is a gold food of the R7b 1k subset | 15 |
| Rows with any id among the subset's retrieved candidates | 223 |
| Single-food rows | 261 |
| Single-food rows whose food is a subset gold | 0 |
| Single-food rows whose food is a subset candidate | 143 |
| Rows touching a gold of the whole selector-v5 train pool | 36 |
| Rows touching a candidate of the whole pool | 284 |

**Two kinds of exposure:**
- *Gold supervision*: the food is a training answer.
- *Candidate exposure*: the food is shown as a wrong or right option in training prompts.

Only the single-food rows are free of gold supervision with respect to the subset, and more than
half of those still appear as candidates. With its template English (the same generator as the
selector-v5 *specific* examples) and its single-entry labels with no range, which need a converter
to `kcal_range`, `heldout` is at most a qualified secondary check.

**Recommendation:** treat R7b as dev-only. If both gates pass and a follow-up is approved, any claim
needs a new `phrases-v3`, drafted with the phrases-v1/v2 process (author first pass, owner
spot-check), frozen in `eval/sets/MANIFEST` and pre-registered *before* any model sees it. R6.3's
leakage filter would then drop more training mentions near it.

## What does not change after this note

The data version and its hashes, the seed and sampling (and the sample-ID hash), every
hyperparameter and the config hash, the base revision, the evaluation command, `r6.4`/`r3`/`r2-p2`,
`read_select`, the scorer, the 138 ids, the baseline file and its hash, and the gates. A problem found
after the results are seen is reported as a known issue, not fixed for this pilot.
