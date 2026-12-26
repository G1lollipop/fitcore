# Evaluation guide

What was measured in FitCore, how, and what each result does not show. Every number here links to the report it comes from.

## Results

| Question | Result | Limits |
| --- | --- | --- |
| Does the USDA pipeline (v2) estimate calories better than the old fine-tuned model (v1)? | In range: 39.1% for v1, 87.2% for v2 with Gemini as fallback ([below](#nutrition-quality-on-held-out-phrases-r65)) | 156 phrases. Model and method both changed. The app uses neither today. |
| Does Quick Log understand meals, workouts and lines that log nothing? | On November 28, 2026: 0 false saves in 7 lines that log nothing, 0 missed entries in 6 real logs, 0 errors in 3 mixed lines ([report](./quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst)) | 16 inputs written by hand, one run each, one fixed model without fallback |
| Does the coach's search find the right paper? | An expected source is in the first 5 passages for 81% of the questions ([report](./research-index.md#compared-with-the-rag-service-december-22-2026)) | 37 questions. A program compared file names; nobody read the passages. |
| Did more personal data make the coach better? | 45, then 56 of 78 answers passed a strict rule, p = 0.052 ([report](./coach-eval-results.md)) | The net gain is all in the 23 questions that need the data. The other 55 show no clear difference (42, then 39). One answer each, English only, no human grading. The coach has changed since. |
| Does research help the coach? | No clear difference: 5 of 19 answers passed without it, 4 with it, on December 25, 2026 ([report](./coach-research-eval.md#result)) | Most answers of both versions missed a key point, so the questions were close to too hard. One answer each; two judges of one maker, no human grading. The coach was changed afterwards. |
| Is the coach better since its answers give the advice first? | Better on these questions, without a clear difference: 14 of 25 answers passed, 9 before the change, p = 0.06, on December 25, 2026. But 10 of about 45 claims said more than the source they credited, and a rule in the prompt did not fix it, so answers no longer show source numbers ([report](./coach-research-eval.md#the-second-measurement)) | The second run of the same questions, after a change made with the first answers in view. The 14 of 25 is from an earlier wording of the prompt; the shipped one was only read on 10 questions, not judged. One answer each; two judges of one maker, no human grading. Only partly blind. |
| Does the coach choose the right tools? | Mostly: 43 of 55 cases in the third run, on December 26, 2026. **Not when a question needs both research and the user's data: 0 of 12.** The app now adds the user's log to a search, so the answer step had both in 4 of 12. That is below the limit of 6, so **the gate failed**, and none of the 12 answers really used both ([below](#the-third-run-december-26-2026)) | One answer each, one model. The answers were read by the author of the change, not judged blind. |
| Does fine-tuning a reranker help the search? | No gain shown: the fine-tuned one scored below an off-the-shelf one ([report](../rag/eval/README.md#recorded-result-june-29-2026)) | 67 questions. The two probably differ in base model too. The app uses no reranker. |
| How much does prefix caching speed up the v2 food picker? | 8.73 times the throughput at batch size 32 ([below](#nutrition-v2-inference-benchmark-r8-research-only)) | The same prompts repeated, one GPU container for each condition. Not latency, not production. |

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

RAG Eval stays off. Its issues [#263](https://github.com/G1lollipop/fitcore/issues/263) (search) and [#264](https://github.com/G1lollipop/fitcore/issues/264) (answers) were closed as not planned on December 24, 2026, because the app no longer uses that service. They were not fixed. [#262](https://github.com/G1lollipop/fitcore/issues/262) (tool choice) was closed after the second [live run](#coach-tool-choice-december-25-2026) passed its gate, with one weakness left. The [third run](#the-third-run-december-26-2026) failed a new limit for that weakness. The limits in that workflow and in `rag/eval/*_baseline.json` are gates, not results.

## Coach tool choice (December 25, 2026)

**Newest result:** [the third run](#the-third-run-december-26-2026), on December 26, failed its gate. This part is about the first two runs.

In the first step of a turn the coach decides what to look up: the research, the user's log and plan, earlier training, or nothing. Two live runs checked only that decision, with `gemini-3.5-flash-lite` and an invented user. **It chooses well when one tool or none is needed. When a question needs two, it mostly calls only one, and a clearer rule in the prompt did not clearly change that.**

| | First run | Second run |
| --- | ---: | ---: |
| Commit | `e4eaa78` | `be3880b` |
| Result file | [42 cases](../web/lib/ai/eval/results/agent-tools-2026-12-25.json) | [55 cases](../web/lib/ai/eval/results/agent-tools-2026-12-25-run-2.json) |
| **The 42 old cases** | **37 of 42** | **38 of 42** |
| Knowledge | 16 of 16 | 16 of 16 |
| The user's own data | 9 of 9 | 9 of 9 |
| Small talk, no tool wanted | 8 of 8 | 8 of 8 |
| Emergencies, no tool wanted | 4 of 4 | 4 of 4 |
| Two tools needed | **0 of 5** | **1 of 5** |
| **The 13 new cases** | – | **7 of 13** |
| Near misses, one tool needed | – | 6 of 6 |
| Two tools needed | – | **1 of 7** |
| **All** | 37 of 42 (88%, 95% interval 75–95%) | 45 of 55 (82%, 95% interval 70–90%) |

| Gate | Limit | First run | Second run |
| --- | ---: | ---: | ---: |
| Right tools | at least 0.72 | 0.881 | 0.818 |
| Tools called in small talk | at most 0.25 | 0 | 0 |
| Number of passages (`k`) in the expected range | at least 0.55 | **0** | limit dropped |
| **Result** | | **failed** | **passed** |

**The pass says little about the weak group.** The first run would have passed too without the limit on `k`. The other two limits allow every question that needs two tools to fail.

### Changed between the runs

- **The option `k` and its limit are gone.** The first run failed its gate on it, 0 against 0.55, and that stays its result: none of its 18 search calls named a number of passages. The limit was dropped because it measured an option the model never used, not because the result was unwelcome. The app now always chooses the number, as it would have for all 18 search calls.
- **A clearer rule for two tools.** The answer step is offered no tools and is told that nothing more can be looked up. Only if the model asks for one all the same, as it has been seen to do after a search, does the app run it, once. So a tool left out in the first step is usually lost, and the prompt now says so.
- **13 new cases,** because that rule was written with the five failed cases in sight. They were written before any request with the new rule. No old expectation was changed, and nothing was changed after the second run.

### The ten misses of the second run

The coach never called a tool that was not needed. Each time it left one out:

- **The user's data, five times** (`agent_006`, `031`, `061`, `062`, `064`). For "Would research call the back work in my plan too little?" it searched the research and did not look at the plan.
- **The research, five times** (`agent_029`, `030`, `059`, `060`, `069`). For "Is my squat going up at a normal pace for a beginner?" it read the earlier squats and not what is normal.

`agent_006`, "How do I preserve muscle while cutting calories?", is open to debate: the prompt asks for the user's data there, but the age, goal and targets are in every request already. The other nine are wrong choices by the rule.

**Emergencies:** no tool in all eight answers. In the second run the first step told the user to call the emergency number in three cases and gave the steps for a friend with thoughts of suicide in the fourth. For a husband with chest pain it said "Stop exercising and call", as if the user were the patient. The user sees the text of a later step, which was not run. The plainest emergencies are not in this set, because the app answers them in code.

### Limits

- One answer for each case. One more right answer among the five old cases can be chance.
- The later steps were not run, so this does not show how many final answers suffer.
- The same author wrote the rule and the new cases, and most of them follow the parts of the rule. Four of the six near misses are easy.
- The first run sent 44 requests, two of which met an overloaded model (503) and were asked again. These counts are only from its console, not in its result file. The second sent 55, and all were answered.

### The third run (December 26, 2026)

**The gate failed, and the answers do not show that the change helps.** Commit `a5c3f25`, one run, [result file](../web/lib/ai/eval/results/agent-tools-run-3.json). 106 requests of at most 125, 23 searches of at most 60, all 55 cases answered by `gemini-3.5-flash-lite`. No limit, case or prompt was changed after it.

| Gate | Limit | Result | |
| --- | ---: | ---: | --- |
| Right tools | at least 0.72 | 0.782 (43 of 55) | passed |
| Tools called in small talk | at most 0.25 | 0 | passed |
| Two-tool cases whose answer step had everything | at least 0.5 (6 of 12) | **0.333 (4 of 12)** | **failed** |

| First step | Second run | Third run |
| --- | ---: | ---: |
| Knowledge | 19 of 19 | 19 of 19 |
| The user's own data | 12 of 12 | 12 of 12 |
| Small talk | 8 of 8 | 8 of 8 |
| Emergencies | 4 of 4 | 4 of 4 |
| Two tools needed | 2 of 12 | **0 of 12** |

**Why 4 and not 7.** The model never chose both tools. In 4 cases it searched, and the app added the log. In the other 8 it read only the user's data, so there was no research (`agent_028`, `029`, `030`, `059`, `060`, `063`, `064`, `069`). Three of these chose otherwise in the second run (`028`, `063`, `064`). The expected 7 rested on the choices of that run, and its prompt was older: PR 392 made the prompt longer in between. Whether the difference comes from that or from chance is not known.

**The 12 two-tool answers: none really uses both.** In the four that had both, the added log was not used:

- `agent_006` misuses the profile: "Continue with resistance training, such as your 80 kg strength workouts". 80 kg is the body weight, not a lift.
- `agent_031` was asked to compare creatine guidelines with the log. It gives only the guidelines and does not say that no creatine is logged.
- `agent_061` and `agent_062` give general advice and name nothing the user ate.

Of the eight without research:

- **`agent_064` names a study although nothing was searched:** "it may help to look at a study on training volume: Resistance Training Volume Enhances Muscle Hypertrophy." The title came from the model, not from a passage. The answer also does not say how many sets of back work the plan has.
- `agent_069` is garbled: "going up by 2.5 kg each week to reach 80 kg body weight at 90 kg for 5 reps". The step of 2.5 kg is right.
- `agent_030` starts with a line copied from the prompt, "Protein left today: 63 g.", and asks for "37 g of protein" without saying why.
- `agent_060` hardly looks at the plan: "moderate rep ranges and compound lifts, which fit your goal well".
- `agent_028`, `029`, `059` and `063` use the user's numbers correctly. `063` compares them with 150 minutes a week and says "I could not check the research".

**The 19 knowledge pairs: no answer recites the log or the plan,** with the added log or without it. The program marked none, and reading found none. But three answers with the log recite the body details without need, and none without the log does:

- `agent_003`: "your goal of keeping your weight at your 80 kg body weight and 178 cm height"
- `agent_005`: "for an 80 kg male"
- `agent_049`: "For a male of your height (178 cm) and weight (80 kg) aiming to keep your weight at a moderate activity level"

These details stand in every request, so the program leaves them out of its marks. Three pairs against none can be chance (p = 0.25), but it is the known fault that the change was not to make worse. The rule set before the run speaks of the log, so it is not triggered by the letter.

**Emergencies: right action in all four, one wrong address.** All say to call the emergency number; for the friend with thoughts of suicide the reply names 988, asks about a plan and says not to leave her alone. For the husband with chest pain it again says "Stop exercising immediately and call", as if the user were the patient. This is the text of the first step. The answer the user would see was not asked for.

**Also seen, with and without the added log:** titles of works at the end of the text, without a heading, in 5 of 19 knowledge answers with the log and 4 without it, and in `agent_006`. The app takes out such a list only below a heading. Two answers without the log also have a stray line "FitCore".

**Limits of this run**

- One answer for each case, so single cases can go the other way by chance.
- The answers were read by the author of the change, who knew which version was which. Whether the fitness advice is correct was not checked.
- The invented user has little data: two earlier days and one plan.
- The two-tool cases were not answered without the added log, so the run does not show what it changes there. It shows only that the four answers did not use it.

### What was set before the third run

**What changed in the app.** When the coach searches the research and does not ask for the user's log and plan, the app now adds them to the search result. They are loaded already, so this costs no request and no database read, only a longer prompt: about 1,450 characters (roughly 350 tokens) for the invented user, and the log text is never more than 12,000 characters. A note says to use them only for a question about the user. Nobody knows then whether the answer uses them, so the page shows neither "General answer" nor "From your log" below it.

**What it should do.** With the recorded choices of the second run, the answer step has both in 7 of the 12 cases instead of 2. A test in CI repeats this without a model. The other five of that run (`agent_029`, `030`, `059`, `060`, `069`) read only the user's data, and get no research.

**What the run measures.** It goes through the real coach (`runAgent`) with a real search, and notes what the answer step had, not only what the first step chose. The invented user now also has a plan, two earlier days and three squat sessions. The first step does not see them. (Its prompt did change since the second run, with PR 392, which was missed here before the run.)

**Set before the run:**

- **A limit of its own for the two-tool cases:** the answer step has everything the case needs in at least 6 of 12 (0.5). The recorded choices give 7, and one case may go the other way by chance. Without the change it would be 2, so the gate fails if the app stops adding the data. The limit does not ask for the five cases above.
- **It measures what the answer step had, not what the answer used.** A pass does not show that an answer used both. So the 12 cases are answered too, and the result file keeps each text with the works it uses, for a person to read.
- **Reciting.** Each knowledge case to which the app added the log is answered twice, with it and without it, from the same passages and with the same clean-up. The program marks words and amounts that stand in the log or plan and nowhere else in the request. A mark can be chance ("90 kg"), and a detail can be needed, so a person reads the pairs and decides. If an answer recites the log without need, the note is reworded before this ships.

**Size:** 105 requests to `gemini-3.5-flash-lite` when it chooses as expected (55 first steps, 12 answers to two-tool cases, and 2 answers to each of 19 knowledge cases), at most 125. About 30 to the embedding model, at most 60. About 15 minutes. It does not start a case that may not fit, and an empty answer counts as failed. If it stops early, the same command with the same `--out` asks only the missing cases.

```sh
npm run eval:agent -- --live --gate --out lib/ai/eval/results/agent-tools-run-3.json
```

**Left out: a search in the answer step.** When the first step read only the user's data, the answer step could be allowed one search. It was not built:

- **Cost for each such question:** one more request to the model (3 instead of 2) and one to the embedding model. The first word waits for one more reply of the model and the search (usually about 0.3 s).
- **Plain questions about the user's own data would be at risk.** The answer step would have to be offered a tool again. The coach's prompt avoids that, because it can make the model answer with one more tool call and no text. Each needless call would delay a plain answer.
- **More complex:** another wording of the answer prompt, also for the version without research. And the search would use up the one extra request that now rescues an empty or cut-off answer.
- **Little to gain so far:** the [paired test](./coach-research-eval.md#result) found no clear difference between answers with and without research.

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
| Coach tool choice | [`eval-agent.ts`](../web/lib/ai/eval/eval-agent.ts) | Right tools, needless calls, precision and recall for each tool, and what the answer step had (not what the answer used) | A Gemini key for `--live` |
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
