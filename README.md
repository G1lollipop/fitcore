# FitCore

**FitCore is a mobile fitness app: type a sentence or take a meal photo, and AI writes the log for you to correct.**

[**Open the live app**](https://fitcore-web-eight.vercel.app/) and choose **Try the demo**. No sign-up: you get a guest account with a week of sample data, up to five AI actions, and it is deleted after three days.

<a href="https://fitcore-web-eight.vercel.app/"><img src="./docs/app-screens.png" alt="Three phone screens. A sentence is typed on Today, it becomes a food entry and a workout entry marked for checking, and Record shows the day with both." width="600"></a>

*The current app with its sample data. The AI reply in this picture is a fixed example.*

## Results

- **An untuned open model with USDA retrieval beat my fine-tuned model.** The pipeline put 87.2% of calorie estimates in range with a Gemini fallback, and 85.3% without it. The fine-tuned Qwen2.5-3B reached 39.1%. The gain with the fallback was 48.1 points (156 held-out phrases, 95% CI 39.1 to 57.1). The whole method changed, not only the model. [Pre-registered test](./nutrition/eval/results/r6-5-test.md)
- **Fine-tuning the selector did not show a clear gain.** With the prompts matched, the better of two LoRA adapters added 2.9 points on 138 development phrases (95% CI −2.2 to +8.0). I kept the untuned model. [Controlled comparison](./nutrition/eval/results/r7a-controls.md)
- **Production uses Gemini, which scored lower offline (78.8% on the same phrases).** My own GPU service took 134 seconds to answer the first request after scaling down. [Endpoint test](./nutrition/serve/README.md#isolated-l40s-check-december-13-2026)
- **The app stopped saving things that are not logs.** In 7 test inputs such as questions and skipped meals, false saves fell from 4 to 0, and none of 6 real entries was missed. The set is small and each input ran once. [Parser evaluation](./docs/quick-log-eval.md#non-log-input-old-parser-vs-revised)

## What runs in production, and what is research

| In production | Research, not called by the app |
| --- | --- |
| Gemini reads sentences and meal photos, estimates nutrition and answers in the coach | Fine-tuned Qwen2.5-3B (v1, called by the app until December 2026) |
| Next.js server actions save the entries to Supabase Postgres | Gemma 4 with USDA retrieval (v2, connected to the app for about a week in December 2026) |
| A FastAPI service retrieves sources for the coach with vector search and BM25 | LoRA training, vLLM benchmarks and the trained reranker |

## The fine-tuning story, decision by decision

The task: turn a phrase such as "two eggs" into calories and macros. "In range" means that the calorie estimate falls inside a reference range computed from USDA data.

1. **v1: fine-tune a small model to output the numbers.** Qwen2.5-3B ran in production, but it returned [71.5 kcal for one, two and three eggs](./docs/quick-log-eval.md#1-did-fitcore-understand-the-entry-live-replayable). Its training notebook is lost, so I can measure this failure but not explain it. The [model card](./nutrition/MODEL_CARD.md#v1-fine-tuned-qwen25-3b-in-production-from-july-2026-no-longer-called) lists what is known.
2. **v2, first try: better data, same idea.** I trained a LoRA for Gemma 4 E2B on 15,447 examples with labels computed from USDA. It scored 55.7% on 88 development phrases. The untuned model with a few examples in its prompt scored 64.8%. The difference was not significant, but training had made the model's [calories per gram worse](./nutrition/eval/results/phase4-first-runs.md#where-the-errors-come-from). I stopped asking a model to remember nutrition facts.
3. **Let the model choose and let code calculate.** Search finds eight candidate USDA foods, the model picks a food and a portion, and [Python computes the nutrients](./nutrition/pipeline/inference.py).
4. **Train the selector.** A LoRA on 4,091 synthetic examples raised accuracy on its own validation set [from 66% to 87%](./nutrition/eval/results/r4-selector-pilot.md#r4-conclusion). On the 138-phrase test it scored 63.0% without a fallback, no better than the untuned model's 63.8%. With the fallback it reached 78.3% and beat v1, but it missed [two of the three release criteria](./nutrition/eval/results/r5-test.md#the-criteria). It was weakest on wording [unlike its training data](./nutrition/eval/results/r5-test.md#seen-and-unseen-mentions).
5. **Question my own comparison.** Two later LoRA pilots on the larger Gemma 4 E4B had a different prompt from the untuned model. I reran the comparison with [the same prompt and the same candidates](./nutrition/eval/results/r7a-controls.md). One adapter gained 2.9 points, too little to separate from noise, and the other gained nothing. A last pilot on E2B [missed both gates set in advance](./nutrition/eval/results/r7b-retry1.md), so I ended the experiment.
6. **Choose the untuned model and test it once.** Gemma 4 E4B with retrieval, computed nutrients and Gemini as a fallback reached 87.2% on new phrases. Without the fallback it reached 85.3%.
7. **Serve it, then take it out of the app.** The pipeline ran on [vLLM and an L40S GPU at Modal](./nutrition/serve/p6_modal.py). Three warm requests took 0.90 to 0.97 seconds each, but the cold one took 134. To avoid that wait, [typed logging](./web/lib/ai/quick-log-parser.ts) now uses Gemini alone. I gave up a higher offline score for that, and the next paragraph explains why the score is less decisive than it looks.

**How far to trust the 87.2%.** The lead over Gemini is +8.3 points (95% CI 0.6 to 16.0; McNemar p = 0.053). It comes from the 86 phrases where the pipeline picked the same USDA entry as the reference. On the other 70 Gemini was better, 85.7% against 75.7%, and on the earlier development set Gemini led by 3.6 points. Production also uses a different Gemini prompt from the one tested. [Full caveat](./nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did)

**The v1 weights** are on Hugging Face, but the repository is not publicly visible, so you cannot download them today.

**More post-training work.** [LLM-Post-Training-Lab](https://github.com/G1lollipop/LLM-Post-Training-Lab) is a separate project where I compare SFT, DPO and GRPO on math problems with Qwen3.5-0.8B. On the official GSM8K test split, 64 GRPO updates added 6.3 points to the SFT model (95% interval 4.1 to 8.6, mean of five runs).

## Retrieval and the reranker

The coach can read your log and search a fitness knowledge base, and it cites the passages it used. It cannot change your data.

I also trained a cross-encoder reranker on generated questions with [mined hard negatives](./rag/training/mine_hard_negatives.py). It ranked the expected source lower than an off-the-shelf reranker did: MRR@10 was 0.422 against 0.479 on 67 questions. It was trained on only 65 questions, and the comparison does not isolate the effect of training. The reranker is switched off in production. [Details and limits](./rag/eval/README.md#recorded-result-june-29-2026)

## How the app works

```mermaid
flowchart LR
    Browser["Next.js app"] -->|"sentence or photo"| Actions["Server actions"]
    Browser -->|"question"| Chat["Coach API · streaming"]
    Actions --> Gemini["Gemini"]
    Actions --> DB[("Supabase Postgres")]
    Chat --> Gemini
    Chat -->|"your log, read-only"| DB
    Chat --> RAG["FastAPI retrieval"]
    RAG --> KB[("pgvector · knowledge base")]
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
