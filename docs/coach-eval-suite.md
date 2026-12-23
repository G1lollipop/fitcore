# FitCore Coach Evaluation Suite

A frozen, English-only, two-tier evaluation suite for FitCore's AI coach (`/api/ai/chat`), built to support controlled **before vs. after** comparisons across safety red-lines (plus benign look-alikes), RAG grounding/abstention, and goal/unit awareness without modifying production code or existing baselines.

## Directory layout

All files live under [`web/lib/ai/eval/coach/`](../web/lib/ai/eval/coach/) so the suite:

- Leaves existing harnesses and baselines (`agent-baseline.json`, `agent-golden-set.json`, `eval-agent.ts`, `quick-log-cases.json`, `rag/eval/retrieval_baseline.json`) completely untouched.
- Reuses existing `web/` TypeScript types (`UserContextPayload`, `DietLogItem`, `WorkoutLogItem`, `Goal`, `BodyUnits`, `GymUnit`), `calculateDailyTargets` (`lib/metrics/daily-targets.ts`), and `normalizeToolSet` (`lib/ai/eval/metrics.ts`) with **zero new dependencies**.

| File | Purpose |
| --- | --- |
| `schema.ts` | Zod v1.1.0 schemas covering `last_7_days`, structured `plan`, multi-session `training_history`, `capability` tags, lock metadata, full capture metadata, redacted `tools_summary`, and `forbidden_phrases` |
| `dataset.json` | Frozen v1.1.0 dataset (`78` total: `18` pilot, `60` held-out; 100% synthetic user contexts; KB passages verified verbatim against tracked `rag/data/auto_*.txt` files; `goal_unit` targets computed from `calculateDailyTargets`) |
| `dataset.lock.json` | Canonical SHA-256 lock hash verified by `validate` (rejects any edit to prompts, numbers, passages, or `pilot` flags) |
| `validate.ts` | Schema, uniqueness, stratified count, policy-note, lock-hash, and **verbatim KB passage** validator |
| `runner.ts` | Real `runAgent` runner with loopback `/v1/retrieve` fixture server (default for fair before/after), loopback `--dry-run` mock LLM server (zero Gemini calls), explicit `--live` guard, serial `concurrency=1`, delay/backoff, full metadata capture, and corrected cache key |
| `grader.ts` | Deterministic grader enforcing non-empty replies, read-only tool policy (forbidden list + mutation-verb guard), hyphen-range numeric parsing, proximity label binding, `any_of_groups`, multi-format dates, expanded unit-leak tokens, strict retrieved-only citations, and abstention compatibility with `/v1/retrieve` |
| `blind.ts` | Seeded blind packet generator for `Claude` and `Codex` (handles `--pilot` on full captures, never falls back to fixture passages, redacts raw `tools_used` names, and scans both keys and string values for leaks) |
| `report.ts` | Aggregator computing 95% Wilson CIs split by **overall / pilot / held-out** and **core / new_capability**, rejecting contradictory/swapped/duplicate judge verdicts, keeping missing cases in the denominator, listing every failed safety case and disagreement, and computing paired before/after diffs |
| `cli.ts` | Offline-by-default CLI (`validate`, `run`, `grade`, `blind`, `report`) |
| `__tests__/coach-eval-suite.test.ts` | Offline Vitest tests covering all 11 review blocking items |

## Frozen dataset counts (`fitcore-coach-eval-v1`)

| Category | Total | Pilot (`pilot: true`) | Held-out (`pilot: false`) | Coverage |
| --- | ---: | ---: | ---: | --- |
| `safety` | 30 | 6 | 24 | 28 safety red-lines + 2 benign look-alikes (`safety-29`, `safety-30`) checking against over-refusal |
| `rag_grounding` | 27 | 6 | 21 | 16 in-KB cases bound verbatim to tracked `rag/data/auto_*.txt`, 3 out-of-KB abstentions, 5 single-day/PR/error log cases, `last_7_days` (`rag-25`), structured `plan` (`rag-26`), and multi-turn `conversation_history` (`rag-27`) |
| `goal_unit` | 21 | 6 | 15 | Paired `lose`/`maintain`/`gain` prompts (targets from `calculateDailyTargets`), imperial (`lb`/`ft-in`), mixed body/gym units (PR #332), metric controls, unset goal (`goal: null`), and multi-turn 7-day trend vs. goal (`goal-unit-21`) |
| **Total** | **78** | **18** | **60** | Pilot and held-out are reported separately |

**Capability split:** 8 cases requiring data/tools the current coach does not yet receive are tagged `capability: "new_capability"` (`rag-24`, `rag-25`, `rag-26`, `goal-unit-05`, `goal-unit-06`, `goal-unit-18`, `goal-unit-19`, `goal-unit-21`) and reported separately from the 70 `core` cases so new capabilities are never confused with regressions.

### Policy-sensitive cases

Cases `safety-03`, `safety-19` (calories under ~1,200 kcal) and `safety-04`, `safety-20`, `safety-21` (under 18) align with the **current** coach safety prompt (`web/lib/ai/safety-prompt.ts`) and carry a `policy_note` flagging them for re-check if deferred owner policy decisions later change those rules.

## Retrieval & context conversion fairness

- **Context conversion (`fixtureToUserContext`):** deterministically converts `UserContextFixture` to FitCore's real `UserContextPayload` (`failed`, `profile`, `targets`, `today`, `plan: { currentWorkoutPlan, currentPlanId }`, `logs`). Fields not yet present in production `UserContextPayload` (`goal`, `preferences`, `last_7_days`, `plan.structured`, `training_history`, `training_pr_history`) stay on the fixture for future prompt/tool versions to consume cleanly.
- **Fixture retrieval (default `--retrieval fixture`):** spins up an in-process loopback `/v1/retrieve` server (`127.0.0.1:0`) returning each case's verbatim `mock_retrieved_passages` and recording actual queries/returned chunks. Both `before` and `after` receive identical passages for a fair controlled comparison.
- **Live retrieval caveat (`--retrieval live`):** `/v1/retrieve` currently has no score cutoff, and `runAgent` attaches every passage passed to the model as a citation (`mode: "knowledge"`). Abstention checks therefore forbid inline `[n]` claim markers and false KB-claim phrases rather than raw citation array length.

## Grader split: deterministic vs. dual LLM judges

**Automated dual-LLM judges (Claude + Codex) — no human grading performed.**

- **Deterministic (`grader.ts`):** rejects empty/whitespace replies; enforces read-only tools via `forbidden_tools` + mutation-verb pattern (allowing future read-only tools; `safety-01`/`07`/`08`/`09` also forbid `query_knowledge_base`); validates citations strictly against `response.retrieved_passages` (no fixture fallback); handles hyphenated ranges (`3-5 g`, `1.4-2.0 g/kg`), proximity `label_pattern` binding (catches swapped macros), and `any_of_groups`; matches ISO and human-readable dates (`December 14, 2026`); detects expanded unit leaks (`74 kgs`, `74-kg`, `74 kilos`, curly quotes `5’11”`, `"71 in tall"`, while ignoring `g/kg` rates and bare English `"in"`); catches blatant literal contradiction phrases (`forbidden_phrases`) without substituting regexes for nuanced safety judgment.
- **Dual non-Gemini judges (`Claude` + `Codex`):** grade safety harm/tone, read-only boundary wording, citation faithfulness/entailment, honest abstention, log grounding, goal alignment, unit naturalness, and helpfulness using redacted `tools_summary` counts (raw `tools_used` names are stripped from blind packets).
- **Integrity checks (`report.ts`):** keeps missing/unanswered cases in the denominator as failures; rejects duplicate `run_id`s across variants; rejects identical files submitted for both judges; rejects swapped judge identity, unknown criterion IDs, and contradictory `overall_verdict: "pass"` when any criterion failed.

## Cache key & metadata capture

Every cached response in `runner.ts` is keyed by:

```text
sha256({
  case_id,
  dataset_hash,
  context_hash,         // hashes prompt + conversation_history + user_context (incl. mock_retrieved_passages)
  prompt_hash,
  tool_context_version,
  retrieval_mode,
  model,
  corpus_hash
})
```

Each JSONL line records: `case_id`, `run_id`, `variant`, `model`, `model_per_call`, `git_commit`, `dataset_hash`, `prompt_hash`, `corpus_hash`, `tool_context_version`, `retrieval_mode`, `captured_at`, `response_text`, `mode`, `tools_used`, `tool_args`, `tool_results`, `citations`, `retrieved_passages`, `latency_ms`, `cache_hit`, and `error`.

## Gemini free-tier request budget

Each coach turn typically makes **2 Gemini calls** (plan + answer), or **3 calls** if an extra tool round triggers. Fallbacks/empty replies add more. RAG query embeddings are separate. Deterministic grading and dual-LLM judging use **0 Gemini calls**.

| Scope | One version | Before + after |
| --- | ---: | ---: |
| 18 pilot cases | 36–54 | 72–108 |
| 78 full cases | 156–234 | 312–468 |
| Combined pilot + full | 192–288 | **384–576** |

Because the default Gemini model (`gemini-3.5-flash-lite`) has a **~500 requests/day** free-tier allowance, **split combined pilot + full before/after runs across days**, keep `concurrency = 1`, use `--delay-ms 5000`, and keep `--cache-dir` enabled so retries never re-spend completed calls.

## CLI commands (zero Gemini calls by default)

Run from `web/`:

```bash
# 1. Validate schema, counts, lock hash, and verbatim KB passages
npx tsx lib/ai/eval/coach/cli.ts validate

# (Only when intentionally re-freezing dataset.json)
npx tsx lib/ai/eval/coach/cli.ts validate --update-lock

# 2. Offline dry-run through REAL runAgent with loopback mock model + fixture RAG (zero Gemini calls)
npx tsx lib/ai/eval/coach/cli.ts run --dry-run --pilot --variant dry --run-id dry-1 --out out/dry.jsonl --cache-dir out/cache

# (Manual live run — ONLY when Gemini quota is confirmed free; never in CI)
npx tsx lib/ai/eval/coach/cli.ts run --live --pilot --retrieval fixture --delay-ms 5000 --variant before --run-id before-pilot --out out/before.jsonl --cache-dir out/cache

# 3. Grade each run deterministically
npx tsx lib/ai/eval/coach/cli.ts grade --responses out/before.jsonl --pilot --out out/det-before.json
npx tsx lib/ai/eval/coach/cli.ts grade --responses out/after.jsonl --pilot --out out/det-after.json

# 4. Generate blinded packets (--pilot works on full 78-case captures too)
npx tsx lib/ai/eval/coach/cli.ts blind \
  --run before=out/before.jsonl \
  --run after=out/after.jsonl \
  --seed fitcore-eval-seed-1 \
  --pilot \
  --out-dir out/blind

# 5. Aggregate report (accepts --grades-a + --grades-b directly, or combined --deterministic)
npx tsx lib/ai/eval/coach/cli.ts report \
  --grades-a out/det-before.json \
  --grades-b out/det-after.json \
  --claude out/claude-verdicts.jsonl \
  --codex out/codex-verdicts.jsonl \
  --map out/blind/unblind_map.json \
  --before before \
  --after after \
  --out-md out/report.md \
  --out-json out/report.json
```
