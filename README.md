# FitCore

**FitCore is a mobile fitness app: type a sentence or take a meal photo, and AI writes the log for you to correct.**

[**Open the live app**](https://fitcore-web-eight.vercel.app/) and choose **Try the demo**. No sign-up: you get a guest account with three weeks of sample data, up to five AI actions, and it is deleted after three days.

<a href="https://fitcore-web-eight.vercel.app/"><img src="./docs/app-screens.png" alt="Three phone screens. A sentence is typed on Today, it becomes a food entry and a workout entry marked for checking, and Record shows the day with both." width="600"></a>

*The current app with its sample data. The AI reply in this picture is a fixed example.*

## Results

- **Redesigning the task more than doubled in-range calorie estimates, from 39.1% to 87.2%.** An untuned open model now picks a USDA food and code computes the nutrients. This replaced a fine-tuned Qwen2.5-3B that wrote the numbers itself. The 87.2% includes a Gemini fallback; without it the score is 85.3%. The gain is 48.1 points on 156 held-out phrases (95% CI 39.1 to 57.1). The whole method changed, not only the model. [Pre-registered test](./nutrition/eval/results/r6-5-test.md)
- **A controlled comparison showed that fine-tuning the selector was not clearly worth it.** With the prompts matched, the better of two LoRA adapters added 2.9 points on 138 development phrases (95% CI −2.2 to +8.0), so I kept the untuned model. [Comparison](./nutrition/eval/results/r7a-controls.md)
- **I served the pipeline on my own GPU endpoint, then chose Gemini for production.** Warm requests took about a second, but the first one after scaling down took 134 seconds. Gemini scored 78.8% on the same phrases. [Endpoint test](./nutrition/serve/README.md#isolated-l40s-check-december-13-2026)
- **The app stopped saving things that are not logs.** In 7 test inputs such as questions and skipped meals, false saves fell from 4 to 0, and none of 6 real entries was missed. The set is small and each input ran once. [Parser evaluation](./docs/quick-log-eval.md#non-log-input-old-parser-vs-revised)

## What runs in production, and what is research

| In production | Research, not called by the app |
| --- | --- |
| Gemini reads sentences and meal photos, estimates nutrition and answers in the coach | Fine-tuned Qwen2.5-3B (v1, called by the app until December 2026) |
| Next.js server actions save the entries to Supabase Postgres | Gemma 4 with USDA retrieval (v2, connected to the app for about a week in December 2026) |
| A FastAPI service retrieves sources for the coach with vector search and BM25 | LoRA training, vLLM benchmarks and a reranker |

## The fine-tuning story, decision by decision

The task: turn a phrase such as "two eggs" into calories and macros. "In range" means that the calorie estimate falls inside a reference range computed from USDA data.

1. **Fine-tune a small model to output the numbers (v1).** Qwen2.5-3B ran in production, but it returned [71.5 kcal for one, two and three eggs](./docs/quick-log-eval.md#1-did-fitcore-understand-the-entry-live-replayable). Its training notebook is lost and its weights are not public, so the [model card](./nutrition/MODEL_CARD.md#v1-fine-tuned-qwen25-3b-in-production-from-july-2026-no-longer-called) records only what could be recovered.
2. **Try better data with the same idea.** A LoRA for Gemma 4 E2B, trained on 15,447 examples with USDA labels, scored 55.7% on 88 development phrases. The untuned model with examples in its prompt scored 64.8%. That gap was not significant, but training had made [calories per gram worse](./nutrition/eval/results/phase4-first-runs.md#where-the-errors-come-from).
3. **Let the model choose and let code calculate.** Search finds eight candidate USDA foods, and the model picks a food and a portion. [Python computes the nutrients](./nutrition/pipeline/inference.py).
4. **Train the selector.** A LoRA on 4,091 synthetic examples raised accuracy on its own validation set [from 66% to 87%](./nutrition/eval/results/r4-selector-pilot.md#r4-conclusion). On 138 test phrases it scored 63.0% without a fallback, against 63.8% untuned, and it was weakest on [wording unlike its training data](./nutrition/eval/results/r5-test.md#seen-and-unseen-mentions).
5. **Question my own comparison.** Two later LoRA pilots on Gemma 4 E4B had used a different prompt from the untuned model. With [prompts and candidates matched](./nutrition/eval/results/r7a-controls.md), one gained 2.9 points, within noise, and the other gained nothing. A last E2B pilot [missed both gates set in advance](./nutrition/eval/results/r7b-retry1.md), so I stopped.
6. **Choose the untuned model and test it once.** Gemma 4 E4B with retrieval and computed nutrients reached 87.2% with the fallback on new phrases. Its lead over Gemini alone was 8.3 points (95% CI 0.6 to 16.0), but it depends on how well the test phrases match the USDA catalog: [read the caveat](./nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did).
7. **Serve it, then take it out of the app.** The pipeline ran on [vLLM and an L40S GPU at Modal](./nutrition/serve/p6_modal.py). To avoid its cold starts, [typed logging](./web/lib/ai/quick-log-parser.ts) now uses Gemini alone, at the cost of a lower offline score.

**More post-training work.** [LLM-Post-Training-Lab](https://github.com/G1lollipop/LLM-Post-Training-Lab) is a separate project where I compare SFT, DPO and GRPO on math problems with Qwen3.5-0.8B. On the official GSM8K test split, 64 GRPO updates added 6.3 points to the SFT model (95% interval 4.1 to 8.6, mean of five runs).

## Retrieval for the coach

The coach can read your log and search a fitness knowledge base, and it cites the passages it used. It cannot change your data. I also tried a trained reranker, which is [switched off in production](./rag/eval/README.md#fine-tuned-domain-reranker-training).

## How the app works

```mermaid
flowchart LR
    Browser["Next.js app"] -->|"sentence or photo"| Actions["Server actions"]
    Browser -->|"question"| Chat["Coach API · streaming"]
    Actions --> Gemini["Gemini"]
    Actions --> DB[("Supabase Postgres")]
    Chat --> Gemini
    Chat -->|"your log, read-only"| DB
    Chat --> RAG["Vector + BM25 search in the app"]
    RAG --> KB[("Prebuilt index · knowledge base")]
```

- **One request per sentence.** Gemini splits the text and estimates each food. The server [checks every estimate](./web/lib/ai/quick-log-parser.ts) and refuses the whole entry if one is unusable.
- **Safe retries.** Entries and daily totals are saved in [one database transaction](./web/supabase/migrations/20261015140111_quick_log_atomic_idempotency.sql) with a request ID, so a retry cannot store a meal twice. [Tests on real PostgreSQL](./web/supabase/tests/quick-log/quick-log-integrity.db.test.ts) cover repeated and simultaneous requests.
- **Model fallback.** If a Gemini model is out of quota, unavailable or slow, the call moves to [the next one](./web/lib/ai/model.ts) within a time limit.
- **Easy to correct.** New AI estimates stay marked until you check them. You can edit or undo any of them, or log a missed meal to an earlier day.

## Check it yourself

- **Recompute the main result** from saved predictions, without model calls: run `python -m eval.r65_report` in [`nutrition/`](./nutrition/README.md#setup). The [saved output](./nutrition/eval/results/r6-5-report.txt) is in the repository.
- **Test the write path** on a temporary PostgreSQL: `npm ci`, then `npm run test:db` in [`web/`](./web/README.md).
- **Read the [evaluation guide](./docs/evaluation.md)** for sample sizes, limits and what each test covers.
- **Read the [inference case study](./nutrition/eval/results/r8-systems-review.md)** for the vLLM benchmark. It includes the control that showed my first speed numbers depended on repeated prompts.

**Not measured:** use by real users, response times in production, and the safety of the coach's answers.

## More

[Development setup](./DEVELOPMENT.md) · [Web app](./web/README.md) · [Retrieval service](./rag/README.md) · [Nutrition research](./nutrition/README.md) · [Demo guide](./docs/demo.md) · [All documentation](./docs/README.md)
