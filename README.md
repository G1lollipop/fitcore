# FitCore

**A phone-first fitness app. Type one sentence or photograph a meal, and AI writes the log for you to correct.**

[**Try the live app**](https://fitcore-web-eight.vercel.app/): choose **Try the demo, no sign-up**. You get a private guest account with three weeks of sample data and five AI actions. It is deleted after three days. All guests share 100 AI actions in 24 hours; everything else works without them. [What to try in one minute](./docs/demo.md)

<table>
<tr>
<th width="34%">24-second tour</th>
<th width="33%">Meal photo</th>
<th width="33%">Coach</th>
</tr>
<tr>
<td valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="./docs/images/today.webp"><img src="./docs/images/demo.webp" width="100%" alt="Screen recording. On Today, “chicken burrito, apple, 20 min run” becomes three entries, and 1,240 kcal left becomes 465. The coach answers how much protein builds muscle and lists two papers. “Add 2.5 kg to bench, swap pushdowns for dips” gives a preview of the changed workout, which is then applied."></picture></td>
<td valign="top"><img src="./docs/images/meal-photo.webp" width="100%" alt="The page of a photographed salmon plate: 785 kcal marked as an estimate, buttons for how much was eaten, and five foods, each with its own calories and a button to take it out."></td>
<td valign="top"><img src="./docs/images/coach-answer.webp" width="100%" alt="The coach answers a question about protein with 1.6 g per kg and says that this is 120 g for the user. Under Related research are links to the two papers the answer used."></td>
</tr>
<tr>
<td valign="top">Log a sentence, ask the coach, preview and apply a plan change</td>
<td valign="top">Correct one food, or tell the AI what it got wrong</td>
<td valign="top">Answers from your log and from papers you can open</td>
</tr>
</table>

*Real app, fictional data. The AI replies in these pictures are fixed examples, shown without real waiting times; the coach's sources come from the app's own search.*

## What is interesting for an AI engineer

**Evaluation that changed decisions.** Each number links to its report, with its limits.

| Question | Result | Sample and date |
| --- | --- | --- |
| Is calorie estimation better when code does the arithmetic? | In range: **39.1%** for my fine-tuned model, **87.2%** for an untuned model that picks a USDA food (3 phrases fell back to Gemini), 78.8% for Gemini alone. The test set [favors the USDA method](./nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did). | 156 held-out phrases, December 10–11, 2026 |
| Does fine-tuning the food picker help? | [Not clearly](./nutrition/eval/results/r7a-controls.md): +2.9 points (95% CI −2.2 to +8.0) | 138 development phrases, December 12, 2026 |
| Does Quick Log save things that are not logs? | [False saves fell from 4 to 0](./docs/quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst) | 7 inputs, one run each, November 28, 2026 |
| Does research search find the right paper? | [An expected source in the first five passages for 70%](./docs/research-index.md#passages-without-findings-december-25-2026). It was 81% before I changed which works and passages the index holds. | 37 questions, December 25, 2026 |
| Did more personal data make the coach better? | [Where a question needs that data](./docs/coach-eval-results.md): 45, then 56 of 78 answers passed a strict rule (p = 0.052). The net gain is all in the 23 questions that need the data (3, then 17). The other 55 show no clear difference (42, then 39), nor do the 30 on safety among them (26, then 24), so this does not show better advice in general. | 78 questions in English, one answer each, December 24, 2026 |

**Tried, not shipped:** a change that gives the coach the user's log together with research [failed its own gate](./docs/evaluation.md#the-third-run-december-26-2026), because only 4 of 12 questions that need both got both, against a limit of 6.

**Not measured:** the app has had no trial users, and no person graded the coach's answers. Fixed checks and two AI judges did.

- **Fallback chain.** Calls start with `gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite` and three more Gemini models. They move on only when a model is [out of quota, unavailable or too slow](./web/lib/ai/model.ts), within a time limit. Typed logs and new meal photos have one last resort, Gemma 4 26B, and a photo it read must be checked before it is saved.
- **Safety rules in code, below the prompt.** Clear emergencies get [a fixed first sentence](./web/lib/ai/coach-safety-guard.ts) before any model is asked. Code replaces sentences with a prescription dose, an unchecked US helpline number, or [a claim to have saved something](./web/lib/ai/coach-guard.ts). These are narrow nets, not proof of safety.
- **The model proposes, code decides.** A plan weight changes only when [the user's own words name the amount](./web/lib/plans/said-weights.ts), and code does the arithmetic. Every estimate is range-checked before it is saved.
- **Retrieval without a server.** The coach searches [4,064 passages from 233 works](./docs/research-index.md) with vectors and BM25 inside the Vercel app. This replaced a Python service on Render, where a search took over 8 seconds.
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

## Run it

You need Node.js 24, a Supabase project and a Google AI Studio key. A new Supabase project needs its tables first: [the repository cannot create all of them](./docs/supabase-operations.md).

```sh
cd web
npm ci
cp .env.local.example .env.local   # add your keys
npm run dev
```

Without any keys, `npm run test:db` checks the write path on a temporary PostgreSQL.

[Development guide](./DEVELOPMENT.md) · [Evaluation guide](./docs/evaluation.md) · [All documentation](./docs/README.md)
