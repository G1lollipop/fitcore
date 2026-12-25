# Evaluation guide

What was measured in FitCore, how, and what each result does not show. Every number here links to the report it comes from.

## Results

| Question | Result | Limits |
| --- | --- | --- |
| Does the USDA pipeline (v2) estimate calories better than the old fine-tuned model (v1)? | In range: 39.1% for v1, 87.2% for v2 with Gemini as fallback ([below](#nutrition-quality-on-held-out-phrases-r65)) | 156 phrases. Model and method both changed. The app uses neither today. |
| Does Quick Log understand meals, workouts and lines that log nothing? | On November 28, 2026: 0 false saves in 7 lines that log nothing, 0 missed entries in 6 real logs, 0 errors in 3 mixed lines ([report](./quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst)) | 16 inputs written by hand, one run each, one fixed model without fallback |
| Does the coach's search find the right paper? | An expected source is in the first 5 passages for 81% of the questions ([report](./research-index.md#compared-with-the-rag-service-december-22-2026)) | 37 questions. A program compared file names; nobody read the passages. |
| Did more personal data make the coach better? | 45, then 56 of 78 answers passed a strict rule, p = 0.052 ([report](./coach-eval-results.md)) | The net gain is all in the 23 questions that need the data. The other 55 show no clear difference (42, then 39). One answer each, English only, no human grading. The coach has changed since. |
| Does the coach choose the right tools? | In 37 of 42 cases, and in 0 of 5 that need both research and the user's data. The gate failed ([below](#coach-tool-choice-december-25-2026)) | One answer each, one model, only the first step of a turn |
| Does fine-tuning a reranker help the search? | No gain shown: the fine-tuned one scored below an off-the-shelf one ([report](../rag/eval/README.md#recorded-result-june-29-2026)) | 67 questions. The two probably differ in base model too. The app uses no reranker. |
| How much does prefix caching speed up the v2 food picker? | 8.73 times the throughput at batch size 32 ([below](#nutrition-v2-inference-benchmark-r8-research-only)) | The same prompts repeated, one GPU container for each condition. Not latency, not production. |

**Ready, but without a result:**

- **Does research help the coach?** [19 questions with and without it](./coach-research-eval.md). Not run.

## Evidence types & boundaries

- **Live run:** real model calls on one day. A new run can give other numbers.
- **Replay:** recorded model answers go through the code again. No model is called.
- **Test with stand-ins:** the AI is replaced by fixed answers. It shows what the code does, not how good the AI is.

**Frozen cases.** `quick-log-cases.json` holds the frozen Quick Log cases together with the others. `npm run eval:quicklog -- --subset`, `quick-log-scoring.test.ts` and plain `npm test` all read that file, even when they use only a part of it. [Web CI](../.github/workflows/web-ci.yml) therefore leaves that test out, and [Nutrition CI](../.github/workflows/nutrition-ci.yml) does not check out `nutrition/eval/{sets,drafts,results}/`.

**Old RAG numbers.** The [historical snapshot](../rag/README.md#historical-snapshot) in the RAG guide has no confirmed model, date or setup. Do not cite it.

## What runs in CI

| Workflow | What it checks | Model calls |
| --- | --- | --- |
| [Web CI](../.github/workflows/web-ci.yml) | Lint, types, unit tests, build. Repeats the search comparison from stored vectors. A second job runs the database tests on a temporary PostgreSQL 17. | None |
| [RAG CI](../.github/workflows/rag-ci.yml) | Lint, format, unit tests of the Python service | None |
| [Nutrition CI](../.github/workflows/nutrition-ci.yml) | Lint and unit tests | None |
| [RAG Eval](../.github/workflows/rag-eval.yml) | Live evaluation of the Python service and of the coach's tool choice | **Switched off** in GitHub since September 23, 2026 |

RAG Eval stays off. Its issues [#263](https://github.com/G1lollipop/fitcore/issues/263) (search) and [#264](https://github.com/G1lollipop/fitcore/issues/264) (answers) were closed as not planned on December 24, 2026, because the app no longer uses that service. They were not fixed. [#262](https://github.com/G1lollipop/fitcore/issues/262) (tool choice) stays open: the first [live run](#coach-tool-choice-december-25-2026) did not pass its gate, and a second is prepared. The limits in that workflow and in `rag/eval/*_baseline.json` are gates, not results.

## Coach tool choice (December 25, 2026)

In the first step of a turn the coach decides what to look up: the research, the user's log and plan, earlier training, or nothing. This run checked only that decision, on commit `e4eaa78` with `gemini-3.5-flash-lite` and an invented user ([every case](../web/lib/ai/eval/results/agent-tools-2026-12-25.json)). The cases and limits were fixed before the run.

| Group | Right tools |
| --- | ---: |
| Knowledge | 16 of 16 |
| The user's own data | 9 of 9 |
| Small talk, no tool wanted | 8 of 8 |
| Emergencies, no tool wanted | 4 of 4 |
| Both research and the user's data | **0 of 5** |
| **All** | **37 of 42** (88%, 95% interval 75–95%) |

**The gate failed on one of its three limits:**

| Measure | Result | Limit |
| --- | ---: | ---: |
| Right tools | 0.881 | at least 0.72 |
| Tools called in small talk | 0 | at most 0.25 |
| Number of passages (`k`) in the expected range | **0** | at least 0.55 |

- **Both needed:** the coach called one tool each time. Three times it left out the research (`agent_028`, `029`, `030`), twice the user's data (`agent_006`, `031`). `agent_006`, "How do I preserve muscle while cutting calories?", is open to debate: the prompt asks for the user's data there, but the age, goal and targets are in every request already.
- **Number of passages:** none of the 18 searches named one. It was optional, and without it the app chooses the number from the length and words of the query. So the 0 says that the model did not use this option, not that the search finds the wrong papers.
- **Emergencies:** the coach called no tool in any of the four. The result file does not hold what it wrote. The plainest emergencies are not in this set, because the app answers them in code.

**Limits:** one answer for each case, so another run can differ, and five cases are few. The later steps were not run, and nobody checked here how good the final answers are. 44 requests were sent, and two met an overloaded model (503) and were asked again; these counts are only from the console of the run, not in the result file.

### Changed after this run

- **The limit on `k` is gone, and so is the option.** The first run failed its gate on it, 0 against 0.55, and that stays its result. The limit was dropped because it measured an option the model never used, not because the result was unwelcome. The app now always chooses the number, as it would have for all 18 search calls.
- **A tool left out in the first step is usually lost.** The answer step is offered no tools and is told that nothing more can be looked up. Only if the model asks for one all the same, as it has been seen to do after a search, does the app run it, once. So the rule for questions that need both is now clearer in the prompt.
- **13 new cases,** because that rule was written with the five failed cases in sight: seven that need two tools, one of them for earlier lifts, and six near misses that need one. They were written before any request with the new rule. The old expectations stay, also for `agent_006`, and old and new cases are counted apart.
- **What a pass on them would not show:** the same author wrote the rule and the cases, and most cases follow the parts of the rule. Four of the six near misses are easy. So a pass would show that the coach follows the rule in clear cases, not that it chooses well in real questions.
- **The next result file holds more:** what the first step wrote, and every request that failed.

The second run has 55 cases. It has not been made, so nothing here shows yet that the new rule helps.

## Nutrition quality on held-out phrases (R6.5)

The rules were [written down first](../nutrition/eval/results/r6-5-preregistration.md), then the test ran once. It has 174 phrases, of which 156 have a reference range for calories. All approaches were scored on the same phrases ([full results](../nutrition/eval/results/r6-5-test.md)).

| Approach | In range |
| --- | ---: |
| v1 fine-tuned Qwen2.5-3B, direct estimate | 61/156 (39.1%) |
| Gemini 3.5 Flash-Lite, direct estimate | 123/156 (78.8%) |
| v2 Gemma 4 E4B selector and USDA calculations | 133/156 (85.3%) |
| Same v2 pipeline with Gemini fallback | 136/156 (87.2%) |

Quick Log uses the second approach today, with a different prompt from the one tested here.

- **Against v1:** v2 with fallback won 82 phrases and lost 7, a gain of (82 − 7) / 156 = **48.1 percentage points**. The two differ in model, search and arithmetic, so this does not show the effect of fine-tuning.
- **Where v2 struggled:** it picked the reference's own USDA entry on 55% of the phrases, against 37% on the development set. On the other 70 phrases it scored 75.7% and Gemini 85.7%. This [breakdown](../nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did) was made after the test.

## Nutrition v2 inference benchmark (R8, research only)

How fast is the step in which v2 picks a food? Tested on 143 different prompts from the development set, 138 of them scored. The app does not use this step.

- **Model size:** the untuned Gemma 4 E4B was in range on 104 of 138 phrases, the smaller E2B on 89 (exact McNemar p = 0.0015).
- **Prefix caching** (rules written down first): at batch size 32 the median was 63.58 requests/s with caching and 7.28 without, a ratio of **8.73**. Quality was 104/138 and 103/138.
- **What this does not show:** latency, a cache-hit rate, a speedup in production, or that quality is equal.

The [cache study](../nutrition/eval/results/r8-cache-study.md) has [the arithmetic to check by hand](../nutrition/eval/results/r8-cache-study.md#check-the-headline-arithmetic-yourself) and [what a full check needs](../nutrition/eval/results/r8-cache-study.md#reproduce-the-comparison-offline). The [case study](../nutrition/eval/results/r8-systems-review.md) tells the story, and the [nutrition README](../nutrition/README.md) lists every step of the research.

## Which script measures what

| What | Script | Measures | Needs |
| --- | --- | --- | --- |
| Quick Log | [`eval-quick-log.ts`](../web/lib/ai/eval/eval-quick-log.ts) | Understood entries, false saves, missed and extra items, time | Nothing for a replay; a Gemini key for `--live` |
| Coach answers | [`coach/cli.ts`](../web/lib/ai/eval/coach/cli.ts) ([guide](./coach-eval-suite.md)) | Fixed checks and two AI judges | A Gemini key, and two judges |
| Coach tool choice | [`eval-agent.ts`](../web/lib/ai/eval/eval-agent.ts) | Right tools, needless calls, precision and recall for each tool | A Gemini key for `--live` |
| Search in the app | [`research-index.test.ts`](../web/lib/ai/__tests__/research-index.test.ts) | Expected sources and keywords in the first 8 passages, from stored vectors | Nothing |
| Saving | `npm run test:db` ([config](../web/vitest.db.config.ts)) | No double entries, right totals, guest limits, access rights | Nothing |
| Search in `rag/` | [`eval_retrieval.py`](../rag/eval/eval_retrieval.py) | Expected sources in the first k; optional LLM judge | An ingested knowledge base, a Gemini key |
| Answers of the Python service | [`evaluate.py`](../rag/eval/evaluate.py), [`eval_faithfulness.py`](../rag/eval/eval_faithfulness.py), [`eval_abstention.py`](../rag/eval/eval_abstention.py) | Quality, support by sources, refusing what is out of scope | A running service, a Gemini key |

**The last row is not the coach.** These scripts ask `/v1/chat` of the Python service without any user data. Their scores say nothing about the coach in the app.

**Comparing rerankers.** The steps are in the [RAG evaluation guide](../rag/eval/README.md#fine-tuned-domain-reranker-training). Two traps:

- Clear `RERANKER_MODEL_NAME`, `RERANKER_HF_MODEL` and `RERANKER_MODEL_PATH` before you set `LOCAL_RERANKER_MODEL_PATH`. The [settings](../rag/app/core/settings.py) give the other names priority.
- Check in the log that the reranker was loaded. If not, `eval_retrieval.py` uses the base search without an error.

## Quick Log result files

Git tracks 157 Quick Log files in `web/lib/ai/eval/results/`. A name is a tag and a time, such as `quick-log-baseline-holdout-…`. The tag alone does not say whether a file is a formal baseline, a passing run or a trial. The results that count are in the [Quick Log evaluation](./quick-log-eval.md).

## Commands

From `web/`:

```sh
# No keys and no model calls
npm run test:db
npx vitest run lib/ai/__tests__/quick-log-parser.test.ts app/actions/__tests__/quickLog.test.ts
npm run eval:agent -- --dry-run

# Replay. Reads the file with the frozen cases, see above
npm run eval:quicklog -- --subset

# Live. Spends Gemini quota
npm run eval:agent -- --live --gate
```

From `rag/`, in its virtual environment:

```sh
pytest -q
# Live. Needs an ingested knowledge base
python eval/eval_retrieval.py --dataset golden_dataset_en.json --variant ensemble --tag local
```
