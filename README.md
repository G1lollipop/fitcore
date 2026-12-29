# FitCore

**A phone-first fitness app. Type one sentence or photograph a meal, and AI writes the log for you to correct.**

[**Try the live app**](https://fitcore-web-eight.vercel.app/): choose **Try the demo, no sign-up**. You get a private guest account with three weeks of sample data and five AI actions. It is deleted after three days. All guests share 100 AI actions in 24 hours; everything else works without them. [What to try in one minute](./docs/demo.md)

<p align="center">
<picture><source media="(prefers-reduced-motion: reduce)" srcset="./docs/images/today.webp"><img src="./docs/images/demo.webp" width="270" alt="Screen recording. On Today, “chicken burrito, apple, 20 min run” becomes three entries, and 1,240 kcal left becomes 465. The coach answers how much protein builds muscle and lists two papers. “Add 2.5 kg to bench, swap pushdowns for dips” gives a preview of the changed workout, which is then applied."></picture>
<img src="./docs/images/meal-photo.webp" width="270" alt="The page of a photographed salmon plate: 785 kcal marked as an estimate, buttons for how much was eaten, and five foods, each with its own calories and a button to take it out.">
<img src="./docs/images/plan-change.webp" width="270" alt="Preview of a plan change: bench press goes from 70 to 72.5 kg and dips replace triceps pushdowns. Under Not done, the app says that training seven days a week was left out, so that a rest day stays. Buttons: Discard and Apply plan.">
</p>

*A 25-second tour (a still picture if you prefer reduced motion): log a sentence, ask the coach, preview and apply a plan change. Then a photographed meal to correct, and a plan change that says what was not done and why. Real app, fictional data. The AI replies in these pictures are fixed examples, shown without real waiting times; the coach's sources come from the app's own search.*

## What is interesting for an AI engineer

**Evaluation that changed decisions.** Each number links to its report, with its limits. **[All RAG experiments on one page](./docs/rag-results.md)**: model size, dimensions, chunks, rerankers, context length.

| Question | Result | Sample and date |
| --- | --- | --- |
| Can smaller chunks make up for a smaller embedding model? | [Only while the larger model keeps the large ones](./docs/rag-improvement.md#small-against-large-the-answer). Share of known evidence read, Qwen3 0.6B against 4B: −0.078 (95% CI −0.110 to −0.050) with equal chunks, +0.028 (−0.010 to +0.066) with chunks of half the size for the 0.6B only. [Give the 4B the small chunks too and it leads again](./docs/rag-experiments-2.md#base-and-target-1): by 0.047 (0.027 to 0.067) with BM25 in both, by 0.083 (0.046 to 0.119) with its vectors alone. | 178, then 181 development questions with evidence, December 27–28, 2026 |
| Can tuning make up for it? | [Not shown](./docs/rag-experiments-2.md#results-of-g3). Of 36 settings one helped on the development questions: searching with a made-up answer too (HyDE). Its gain is **not confirmed on the test questions**: +0.030 (95% CI −0.006 to +0.065) evidence read. The 4B does read more there than the plain small system, +0.052 (+0.016 to +0.088); between it and the tuned one no gap is shown, −0.022 (−0.069 to +0.023), which does not prove them equal. At home the made-up answer takes 8 seconds; the 4B needs less than one on a processor. | 115 test questions with known evidence, December 28, 2026; settings chosen on 181 development questions |
| Does a reranker help? | [Hardly](./docs/rag-improvement.md#a-reranking): the best of three added +0.030 evidence read (95% CI +0.008 to +0.051). The one light enough for the app lost 0.031 (−0.061 to −0.005). None is used. | The same 178 questions, December 27, 2026 |
| Does twice the research text give better answers? | [A little](./docs/rag-improvement.md#result): +0.17 (95% CI +0.01 to +0.33) on a scale from −1 to +1, judged blind by two AI models. The coach now gets it. | 100 questions, one answer each, December 27, 2026 |
| Does the larger embedding model give better answers? | [No difference shown](./docs/rag-experiments-2.md#results-of-g4): +0.02 (95% CI −0.17 to +0.21) on a scale from −1 to +1. `grok-4.7` judged alone, after Claude hit its usage limit, so this is not the same kind of round as the line above. No difference shown is not equal. | 100 test questions, one answer each, December 28, 2026 |
| Is calorie estimation better when code does the arithmetic? | In range: **39.1%** for my fine-tuned model, **87.2%** for an untuned model that picks a USDA food (3 phrases fell back to Gemini), 78.8% for Gemini alone. The test set [favors the USDA method](./nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did). | 156 held-out phrases, December 10–11, 2026 |
| Does fine-tuning the food picker help? | [Not clearly](./nutrition/eval/results/r7a-controls.md): +2.9 points (95% CI −2.2 to +8.0) | 138 development phrases, December 12, 2026 |
| Does Quick Log save things that are not logs? | [False saves fell from 4 to 0](./docs/quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst) | 7 inputs, one run each, November 28, 2026 |
| Does research search find the right paper? | [An expected source in the first five passages for 70%](./docs/research-index.md#passages-without-findings-december-25-2026). It was 81% on December 22, partly through credit for passages without findings, which are now removed. | 37 questions, December 25, 2026 |
| Did more personal data make the coach better? | [Where a question needs that data](./docs/coach-eval-results.md): 45, then 56 of 78 answers passed a strict rule (p = 0.052). The net gain is all in the 23 questions that need the data (3, then 17); the other 55 show no clear difference (42, then 39). | 78 questions in English, one answer each, December 24, 2026 |

**Tried, not shipped:** a change that gives the coach the user's log together with research [failed its own gate](./docs/evaluation.md#the-third-run-december-26-2026), with 4 of 12 cases against a limit of 6.

**Not measured:** the app has had no trial users, and no person graded the coach's answers or the search labels. Fixed checks and AI models did.

- **Fallback chain.** Calls start with `gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite` and three more Gemini models. They move on only when a model is [out of quota, unavailable or too slow](./web/lib/ai/models/model.ts), within a time limit. Typed logs and new meal photos have one last resort, Gemma 4 26B, and a photo it read must be checked before it is saved.
- **Safety rules in code, below the prompt.** Clear emergencies get [a fixed first sentence](./web/lib/ai/safety/coach-safety-guard.ts) before any model is asked. Code replaces sentences with a prescription dose, an unchecked US helpline number, or [a claim to have saved something](./web/lib/ai/safety/coach-guard.ts). These are narrow nets, not proof of safety.
- **The model proposes, code decides.** A plan weight changes only when [the user's own words name the amount](./web/lib/plans/words/said-weights.ts), and code does the arithmetic. Every estimate is range-checked before it is saved.
- **Retrieval without a server.** The coach searches [4,064 passages from 233 works](./docs/research-index.md) with vectors and BM25 inside the Vercel app. An answer gets up to 24,000 characters in at most 12 passages.
- **A fine-tuned model I took out again.** My Qwen2.5-3B ran in production, but returned [the same calories for one, two and three eggs](./docs/quick-log-eval.md#1-did-fitcore-understand-the-entry-live-replayable). The better USDA pipeline ran on my own GPU endpoint, where [a cold request took 134 seconds](./nutrition/serve/README.md#isolated-l40s-check-december-13-2026) and a warm one about one. I chose Gemini, with a lower offline score, for its speed when the app is quiet. [Model card](./nutrition/MODEL_CARD.md) · [Full research](./nutrition/README.md)

## Architecture

```mermaid
flowchart LR
    Browser["Next.js app on Vercel"] -->|"sentence, photo, plan request"| Actions["Server actions"]
    Browser -->|"question"| Chat["Coach API, streaming"]
    Actions --> Models["Gemini, then the fallback chain"]
    Actions --> DB[("Supabase Postgres")]
    Chat --> Models
    Chat -->|"your log, read-only"| DB
    Chat --> Search["Vector + BM25 search, index shipped with the app"]
```

A typed entry and its daily totals are saved in [one transaction with a request ID](./web/supabase/migrations/20261015140111_quick_log_atomic_idempotency.sql), so a retry cannot store a meal twice. [Tests on real PostgreSQL](./web/supabase/tests/quick-log/quick-log-integrity.db.test.ts) cover it.

`web/` is the app. `rag/` builds and evaluates the knowledge base, and `nutrition/` holds the model research; the live app calls neither.

## Status

**Finished for now (December 29, 2026).** The live app keeps running, no work is half done, and no new features or experiments are planned.

What is known to be weak:

- When a question needs both research and the user's own log, the coach [mostly looks up only one of them](./docs/evaluation.md#the-third-run-december-26-2026).
- How right the estimates from [meal photos](./docs/project-overview.md#5-a-meal-photo-becomes-a-list-of-foods-to-correct) are has not been measured.
- Nobody has tested the app with users. A [script for five people](./docs/mobile-usability-test.md) is ready.

To go on with it, start at [Coming back after a break](./DEVELOPMENT.md#coming-back-after-a-break). It also says what can stop working while nobody looks.

## Run it

You need Node.js 24, a Supabase project and a Google AI Studio key. A new Supabase project needs its tables first: [the repository cannot create all of them](./docs/supabase-operations.md).

```sh
cd web
npm ci
cp .env.local.example .env.local   # add your keys
npm run dev
```

Without any keys, `npm run test:db` checks the write path on a temporary PostgreSQL.

[Development guide](./DEVELOPMENT.md) · [Evaluation guide](./docs/evaluation.md) · [Project overview](./docs/project-overview.md) · [All documentation](./docs/README.md)
