# FitCore Evaluation Evidence & Reproduction Guide

This guide summarizes how FitCore evaluates its AI logging, retrieval, generation, agent routing, and database integrity—distinguishing **historical live runs**, **offline replays**, **stubbed/isolated tests**, and **configured CI thresholds**.

## Quick reference for reviewers

| Question | System evaluated | Primary metrics | Evidence & source | Key limitation |
|---|---|---|---|---|
| Does the v2 pipeline improve calorie estimates over v1? | Direct estimates versus USDA retrieval, portion selection and calculation | Paired change in the share of estimates within the reference calorie range | [Held-out comparison](#nutrition-quality-on-held-out-phrases-r65) · [Original results](../nutrition/eval/results/r6-5-test.md) | 156 scored phrases. The model and computation both change. |
| Does Quick Log understand natural-language meals, workouts, and non-log sentences? | Quick Log parser (`splitQuickLog` + `toQuickLogItems`) | Understood entries, false saves on no-log, missed items, extra items | [Acceptance pass](./quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst); [parser eval runner](../web/lib/ai/eval/eval-quick-log.ts); [scorer](../web/lib/ai/eval/quick-log-scoring.ts) | Published snapshot is 16 human-authored inputs, 1 run/case, fixed `gemini-3.5-flash-lite` with failover disabled |
| How does Quick Log handle a missing or implausible estimate? | Validation of Gemini's per-food estimate | Success or refusal to save | [Parser tests](../web/lib/ai/__tests__/quick-log-parser.test.ts) and [network test](../web/app/actions/__tests__/quickLog.gemini-only.test.ts) | Tests use stubs. |
| How fast are Quick Log parsing and RAG `/v1/chat`? | Quick Log pipeline; standalone RAG `/v1/chat` | `splitMs` (older recordings also carry `nutritionMs` and `qwenBudgetMs` from the former nutrition-model step); `latency_ms` | [Quick Log runner](../web/lib/ai/eval/eval-quick-log.ts); [RAG chat evaluator](../rag/eval/evaluate.py) | [RAG README historical latency](../rag/README.md#historical-snapshot) is unverified (env/model/date unconfirmed) |
| Are Quick Log writes and guest limits transactionally safe under retries? | `commit_quick_log`, `consume_guest_ai_credit`, `delete_expired_guest_accounts` | Idempotency, daily-total consistency, concurrent credit enforcement | [`npm run test:db`](../web/vitest.db.config.ts); [Quick Log DB tests](../web/supabase/tests/quick-log/quick-log-integrity.db.test.ts); [Guest DB tests](../web/supabase/tests/guest/guest-accounts.db.test.ts) | Runs against throwaway `embedded-postgres` with stubbed AI, auth, and PostgREST hop |
| Does RAG retrieve the right evidence chunks (and can reranking help)? | Vector + BM25 ensemble (`/v1/retrieve` / `RagService`) + optional CrossEncoder | `anchor_recall@k`, `anchor_hit@k`, `anchor_mrr@k`, `false_retrieval_rate`; optional `--judge` `context_precision@k` | [Retrieval evaluator](../rag/eval/eval_retrieval.py); [RAG eval guide](../rag/eval/README.md) | Requires ingested KB (`Chroma` or `Supabase`); `--judge` requires Gemini API quota; CI workflow is manual-only |
| Are RAG answers grounded and does the backend abstain out-of-scope? | Standalone RAG `/v1/chat` (not the production web coach) | `faithfulness`, `answer_relevancy`; abstention `precision`/`recall`/`F1`; `relevance`/`completeness`/`accuracy` | [Faithfulness eval](../rag/eval/eval_faithfulness.py); [Abstention eval](../rag/eval/eval_abstention.py); [Chat eval](../rag/eval/evaluate.py) | Evaluates `/v1/chat` with empty `userContext`, not the production web coach (`/api/ai/chat`, which searches its own index) |
| Does the web coach choose the right tools on Step 1? | `planAgentStep` (`web/lib/ai/plan-step.ts`) | `tool_selection_accuracy`, `k_hit_rate`, `false_tool_call_rate`, per-tool P/R/F1 | [Agent eval runner](../web/lib/ai/eval/eval-agent.ts); [Agent CI gate](../.github/workflows/rag-eval.yml) | 42 cases, one request each, with an invented user. A failed request is not scored. Needs live API calls. Measures Step-1 routing only, not full answers; no result yet for the coach since December 22, 2026 |
| Are the web coach's answers good and safe? | Whole coach turns through the real `runAgent`, with fixed research passages | Strict pass: fixed checks, Claude and Codex all pass | [Second comparison](./coach-eval-results.md), December 24, 2026: 45, then 56 of 78 (p = 0.052); [suite](./coach-eval-suite.md) | 78 cases, English only, one answer each, no human grading. The net gain is all in the 23 cases that need data the old coach never got. The other 55 show no clear difference (42, then 39). Ended early, after one round; the live coach has changed since. |
| How fast is the nutrition v2 food-selection step, and does the throughput benchmark depend on prefix caching? | v2 research pipeline's LLM selection step, untuned Gemma 4 E4B/E2B on vLLM 0.34.0 (offline benchmark) | In range on 138 dev phrases; median requests/s per batch size; ON/OFF throughput ratio at batch 32 | [R8 case study](../nutrition/eval/results/r8-systems-review.md); [cache study](../nutrition/eval/results/r8-cache-study.md); [pre-registration](../nutrition/eval/results/r8-cache-plan.md) | Repeated identical prompts, one NVIDIA L40S container per run and condition, no cache-hit counters; not latency or production throughput |

## Evidence types & boundaries

- **Historical live runs:** Measured against live model endpoints at a point in time (for example, the 16-case Quick Log pass in the [evaluation notes](./quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst): 0 false saves in 7 non-log cases, 0 missed entries in 6 genuine-log cases, 0 errors in 3 mixed cases).
- **Mixed-file offline replay & unit scoring:** `npm run eval:quicklog -- --subset` replays recorded responses from `web/lib/ai/eval/fixtures/quick-log-recordings.json` without live API calls. It is a local diagnostic, not a CI gate, because [`eval-quick-log.ts`](../web/lib/ai/eval/eval-quick-log.ts) reads the combined `quick-log-cases.json` file before filtering by `split`. Similarly, [`quick-log-scoring.test.ts`](../web/lib/ai/eval/__tests__/quick-log-scoring.test.ts) imports `quick-log-cases.json`, so the local `npm test` (Vitest) suite also loads that combined file and does not provide file-level frozen-split isolation. Which checks CI runs is defined in [web-ci.yml](../.github/workflows/web-ci.yml); this page does not assume any of these commands run there.
- **Isolated tests (no live APIs, no combined-cases file):**
  - Targeted Quick Log Vitest suites (`quick-log-parser.test.ts`, `quickLog.test.ts`, `quick-log-cache.test.tsx`) mock external clients without loading `quick-log-cases.json`.
  - `npm run test:db` ([vitest.db.config.ts](../web/vitest.db.config.ts)) runs real PostgreSQL 17 (`embedded-postgres`) with production SQL migrations applied verbatim, while stubbing AI, auth, and the PostgREST hop. It is a local command; it needs no Supabase credentials.
  - `pytest` in `rag/` ([rag-ci.yml](../.github/workflows/rag-ci.yml)) tests retrieval/generation metric helpers, API schemas, routing, and history validation offline.
- **Legacy RAG snapshot:** The aggregate numbers in [rag/README.md](../rag/README.md#historical-snapshot) (`1.000` relevance, `0.853` completeness, `1.000` accuracy, `17,586 ms` latency, `3.0` citations) are **unverified** (model, corpus, backend, run date, and config unconfirmed) and must not be cited as a current baseline.

## Nutrition quality on held-out phrases (R6.5)

The [pre-registered evaluation](../nutrition/eval/results/r6-5-preregistration.md) included 174 phrases, of which 156 had a reference calorie range. The [results](../nutrition/eval/results/r6-5-test.md) compare the same scored phrases. Each phrase contributes one in-range or out-of-range result.

| Approach | In range |
| --- | ---: |
| v1 fine-tuned Qwen2.5-3B, direct estimate | 61/156 (39.1%) |
| Gemini 3.5 Flash-Lite, direct estimate | 123/156 (78.8%) |
| v2 Gemma 4 E4B selector and USDA calculations | 133/156 (85.3%) |
| Same v2 pipeline with Gemini fallback | 136/156 (87.2%) |

Quick Log uses the second approach, Gemini's direct estimate, although its production prompt differs from the one evaluated here.

The v2 pipeline with fallback gained 82 hits on phrases v1 missed and lost 7 hits on phrases v1 got right. The paired gain was (82 − 7) / 156 = **48.1 percentage points**. This compares systems that differ in model, retrieval and arithmetic. It cannot isolate the effect of fine-tuning.

**Where v2 struggled.** The selector picked the reference USDA entry on 55% of scored phrases, up from 37% on the development set. On the other 70 held-out phrases, v2 scored 75.7% in range and direct Gemini scored 85.7%. This [post hoc breakdown](../nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did) suggests testing more foods with ambiguous catalog matches when evaluating future versions.

## Nutrition v2 inference benchmark (R8, research only)

Quick Log does not call [v2](../nutrition/serve/README.md). R8 benchmarks the
v2 pipeline's food-selection step on a frozen, non-sealed dev workload of 143
unique prompts with 138 scored phrases. Its model choices and benchmark settings are research
results, not deployments.

**Model comparison (N10c):** untuned Gemma 4 E4B was in range on 104/138 phrases against 89/138
for E2B (exact McNemar p = 0.0015). "In range" means the pipeline's total kcal falls inside the
phrase's reference kcal range.

**Prefix-caching control (N13, pre-registered):**
- **Setup:** E4B on one NVIDIA L40S container per condition, with the same 143 prompts repeated
  across passes.
- **Result:** at batch size 32, median throughput was 63.58 requests/s with vLLM prefix caching ON
  and 7.28 with it OFF, a ratio of **8.73**. Across the three repeats per condition, the
  slowest ON pass over the fastest OFF pass (min ON / max OFF) gives 8.65, and the fastest ON
  pass over the slowest OFF pass (max ON / min OFF) gives 8.94. These are extremes of the
  observed repeats, not a confidence interval.
- **Quality:** 104/138 in range with ON and 103/138 with OFF.
- **What it supports:** throughput on this repeated-prompt workload depended strongly on the
  setting. It does not support a latency figure, a cache-hit rate, a production speedup, or
  quality equivalence.

**Ways to check it, by cost:**

| Level | What it verifies | What you need |
| --- | --- | --- |
| 1. Arithmetic (anyone) | The six batch-32 pass timings lead to the medians and the 8.73 ratio | Only the [calculator check](../nutrition/eval/results/r8-cache-study.md#check-the-headline-arithmetic-yourself) and a calculator |
| 2. Revalidation and rescoring (local artifacts) | Token binding, timing validity, the effective cache setting, quality scores; `python -m eval.r8_cache_driver compare` reproduces the saved comparison byte for byte | The project venv, the run directories under `nutrition/eval/results/r8-cache-runs/`, and the local catalog build in `nutrition/data/build/`. All three are local files, not in git; see the [cache study's prerequisites](../nutrition/eval/results/r8-cache-study.md#reproduce-the-comparison-offline) |
| 3. New measurements (GPU) | Whether the effect recurs on new hardware runs | Modal access, an approved budget and new runs. These produce new measurements; they do not reproduce the existing ones |

The full history of the v2 track, from Phase 2 to R8, is indexed in the [nutrition README](../nutrition/README.md).

## Quick Log tracked results inventory (157 files)

Git tracks **157** files under `web/lib/ai/eval/results/` (verified via `git ls-files -- web/lib/ai/eval/results`). Stripping the `quick-log-` prefix and trailing timestamp (`-YYYY-MM-DDTHH-MM-SS.json`, or `-YYYY-MM-DD.jsonl` for JSONL logs) yields 16 exact tag groups:

| Exact tag | Count | Purpose / notes (from public docs & runner CLI only) |
|---|---:|---|
| `baseline-holdout` | 24 | Unclassified (tag alone cannot establish formal baseline vs. iterative run) |
| `current-fl35` | 22 | Unclassified |
| `revised-fl35` | 22 | Unclassified |
| `candidate-holdout` | 20 | Unclassified |
| `revised-intent` | 20 | Unclassified (see [Quick Log eval notes](./quick-log-eval.md) for published intent aggregate) |
| `current-intent` | 19 | Unclassified (see [Quick Log eval notes](./quick-log-eval.md) for published intent aggregate) |
| `revised-fl35-check` | 11 | Unclassified |
| `baseline-eggs` | 4 | Unclassified |
| `candidate-dev` | 3 | Unclassified |
| `candidate-eggs` | 3 | Unclassified |
| `revised-fl31-check` | 3 | Unclassified |
| `latency` (`.jsonl`) | 2 | Latency log files (`quick-log-latency-YYYY-MM-DD.jsonl`); contents not inspected |
| `baseline` | 1 | Unclassified |
| `candidate-live-36` | 1 | Unclassified |
| `replay-qwen-late` | 1 | Unclassified (tag suggests a Qwen-late replay scenario, but filename alone cannot confirm the flag used) |
| `revised-dev` | 1 | Unclassified |
| **Total** | **157** | Reconciled across all 16 groups (`24+22+22+20+20+19+11+4+3+3+3+2+1+1+1+1 = 157`) |

> [!NOTE]
> A filename alone cannot establish whether an artifact is a formal baseline, a passing run, or a disposable debug output.

## RAG & Web Agent evaluation map

### Component-to-harness mapping

| Component | Script | Metrics | Baseline path | Prerequisites & scope |
|---|---|---|---|---|
| **Retrieval** (Vector + BM25) | [`rag/eval/eval_retrieval.py`](../rag/eval/eval_retrieval.py) | `anchor_recall@k`, `anchor_hit@k`, `anchor_mrr@k`, `false_retrieval_rate`; optional `--judge`: `context_precision@k`, `context_hit@k` | `rag/eval/retrieval_baseline.json` | Ingested KB (`Chroma` or `Supabase`); `GOOGLE_AI_STUDIO_API_KEY` (embeddings, plus LLM if `--judge`); `SUPABASE_*` for cloud backend |
| **Optional reranking** | [`rag/eval/eval_retrieval.py`](../rag/eval/eval_retrieval.py) (`--variant reranker`) | Same retrieval + `--judge` metrics | `rag/eval/retrieval_baseline.json` | Requires `torch` + `sentence-transformers` + `RERANKER_ENABLED=true`; the search inside the web app has no reranker |
| **Faithfulness** (`/v1/chat`) | [`rag/eval/eval_faithfulness.py`](../rag/eval/eval_faithfulness.py) | `faithfulness`, `answer_relevancy` (RAGAS-style LLM judge) | `rag/eval/faithfulness_baseline.json` | Live LLM + judge API key; in-process `RagService` or running `/v1/chat` server |
| **Abstention** (`/v1/chat`) | [`rag/eval/eval_abstention.py`](../rag/eval/eval_abstention.py) | Abstention `precision`, `recall`, `F1`, `accuracy` | `rag/eval/abstention_baseline.json` | Live `/v1/chat` or in-process `RagService`; meaningful thresholded abstention uses `RETRIEVAL_MIN_SCORE>0` (e.g. `0.35` on Supabase) |
| **End-to-end `/v1/chat`** | [`rag/eval/evaluate.py`](../rag/eval/evaluate.py) | `relevance`, `completeness`, `accuracy` (1–5 normalized to 0–1), `citation_count`, `latency_ms` | Threshold inputs in [`rag-eval.yml`](../.github/workflows/rag-eval.yml) | Running RAG backend (`RAG_SERVICE_URL`, unauthenticated—does not send `X-API-Key`) + `GOOGLE_AI_STUDIO_API_KEY` |
| **Web Agent tool selection** | [`web/lib/ai/eval/eval-agent.ts`](../web/lib/ai/eval/eval-agent.ts) | `tool_selection_accuracy`, `k_hit_rate`, `false_tool_call_rate`, per-tool P/R/F1 | `web/lib/ai/eval/agent-baseline.json` | `GOOGLE_AI_STUDIO_API_KEY` (or `OPENAI_API_KEY`); evaluates Step-1 `planAgentStep` only |

### Standalone backend evaluator vs. production web coach

- **Standalone backend (`/v1/chat`):** `evaluate.py`, `eval_faithfulness.py`, and `eval_abstention.py` call `/v1/chat` (or `RagService.chat`) with an **empty `userContext`**. They do not exercise the Next.js `/api/ai/chat` SSE route, personal-data tools, or Step-1 tool routing.
- **Production web coach (`/api/ai/chat`):** The Next.js agent (`web/lib/ai/agent.ts`) routes via `planAgentStep`, reads personal Supabase context, and searches the [index shipped with the app](./research-index.md). It calls **`POST /v1/retrieve`** on the RAG service only with `RESEARCH_BACKEND=service`.

### Configured CI thresholds vs. measured results

- [`rag-eval.yml`](../.github/workflows/rag-eval.yml) has a checked-in trigger of **`workflow_dispatch` (manual-only)**. [rag/eval/README.md](../rag/eval/README.md#ci-wiring-repo-root-githubworkflows) notes that the workflow was disabled in GitHub on `2026-09-23` due to free-tier Gemini quota limits and tracked issues (`#262`, `#263`, `#264`); current remote GitHub Actions enablement is unverified.
- Configured default `workflow_dispatch` **evaluation acceptance thresholds** in `rag-eval.yml` (`0.95` relevance, `0.80` completeness, `0.95` accuracy) and placeholder anchor floors in [rag/eval/README.md](../rag/eval/README.md#regression-gate---gate) (`anchor_hit@10 >= 0.80`, `anchor_recall@10 >= 0.65`, `anchor_mrr@10 >= 0.55`, `false_retrieval_rate <= 0.34`) are **configured gates**, not measured production results. Separately, `retrieval_min_score` (default `0.35`) is a runtime **retrieval score cutoff** (`RETRIEVAL_MIN_SCORE`) that triggers generation-layer abstention, not an evaluation acceptance threshold.

### Comparing reranking variants

One local comparison is recorded: the fine-tuned reranker scored below an off-the-shelf one ([result and limits](../rag/eval/README.md#recorded-result-june-29-2026)). To measure whether reranking improves over base retrieval without assuming a gain:
1. Run base hybrid retrieval (`--variant ensemble`) against the same dataset and backend (`--judge` optional for chunk relevance).
2. Run off-the-shelf CrossEncoder (`RERANKER_ENABLED=true RERANKER_MODEL_NAME=cross-encoder/ms-marco-MiniLM-L-6-v2` with `--variant reranker`).
3. For an in-process local checkpoint (`LOCAL_RERANKER_MODEL_PATH=./models/reranker-ft` after installing `requirements-train.txt` locally), **clear `RERANKER_MODEL_NAME`, `RERANKER_HF_MODEL`, and any conflicting `RERANKER_MODEL_PATH`** first—`settings.py` gives HF model names and `RERANKER_MODEL_PATH` priority over `LOCAL_RERANKER_MODEL_PATH` ([settings.py](../rag/app/core/settings.py#L216-L224)).
4. Verify the intended checkpoint exists and confirm in startup logs that the CrossEncoder actually loaded for each arm: [`eval_retrieval.py`](../rag/eval/eval_retrieval.py#L163-L170) silently falls back to the base ensemble when the reranker is unavailable, so fallback runs must not be counted as reranking.
Compare `anchor_*` and `--judge` `context_precision@k` / `context_hit@k` across verified arms.

## Verification commands by scope

### Isolated tests (no live APIs, no combined-cases file)

```sh
# Targeted Quick Log parser/action/cache unit tests (from web/)
npx vitest run lib/ai/__tests__/quick-log-parser.test.ts app/actions/__tests__/quickLog.test.ts lib/queries/__tests__/quick-log-cache.test.tsx

# Transactional DB integrity tests against throwaway embedded-postgres (from web/)
npm run test:db

# Backend unit tests & metric helpers (from rag/)
pytest -q
pytest tests/test_retrieval_metrics.py
```

### Mixed-file local diagnostic (reads combined `quick-log-cases.json`)

```sh
# Replays recorded dev-subset responses without live APIs, but reads the combined
# cases file before filtering by split (not isolated from frozen splits; deferred from CI)
npm run eval:quicklog -- --subset
```

### Live-API evaluations (explicit credentials & quota required)

```sh
# Retrieval anchor eval (from rag/, requires ingested KB + GOOGLE_AI_STUDIO_API_KEY; add --judge for LLM judge)
python eval/eval_retrieval.py --dataset golden_dataset_en.json --variant ensemble --tag local

# Web Agent Step-1 tool-selection eval (from web/, requires GOOGLE_AI_STUDIO_API_KEY or OPENAI_API_KEY)
npm run eval:agent -- --dry-run         # no key, no network
npm run eval:agent -- --live --limit 5
```

## Further reading

- [Documentation index](./README.md)
- [AI logging metric definitions](./ai-logging-metrics.md)
- [Quick Log evaluation notes](./quick-log-eval.md)
- [RAG evaluation guide](../rag/eval/README.md)
- [Nutrition v2 inference case study (R8)](../nutrition/eval/results/r8-systems-review.md)
- [Development guide](../DEVELOPMENT.md)
