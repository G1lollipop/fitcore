# Project overview

What was built and improved in FitCore, one entry for each contribution, with the evidence.

FitCore is a phone-first fitness app for people who want to track food and training without filling in forms. One typed sentence or one photo becomes a log entry that the user can correct. A coach answers questions from the user's own data and from open-access research. Training plans are made and changed in plain words.

**Live app:** [fitcore-web-eight.vercel.app](https://fitcore-web-eight.vercel.app/), with a demo that needs no sign-up. **Code:** [github.com/G1lollipop/fitcore](https://github.com/G1lollipop/fitcore).

**Stack of the live app:** Next.js 16, React 19, TypeScript and Tailwind CSS on Vercel; Supabase (PostgreSQL and Auth); Gemini models, with Gemma 4 as a last resort for logging. **Research and data work:** Python, FastAPI, LangChain, pgvector, PyTorch with TRL and PEFT, vLLM, and GPUs on Modal.

**What holds for every entry**

- The app has had no trial users. No entry shows how real people use it or whether it improves their fitness.
- No person graded the coach's answers. Fixed checks and AI judges did, or one reader looked at them without a score.
- Most evaluations are small, and many have one answer for each question. A new run can give other numbers.
- State of the project: December 27, 2026. Dates of merged pull requests (PRs) are in UTC.

**Status of an entry**

| Status | Meaning |
| --- | --- |
| In the live app | Users of the live app get it |
| Used in development | Tests, evaluations or tools; not part of what users see |
| Research only | Measured outside the app; the app does not use it |
| Tried, not shipped | Built or tested, then left out |
| Replaced | Was in the live app and is not any more |

**Areas:** [Logging](#logging-food-and-training) · [Coach](#the-coach) · [Research search](#research-search) · [Safety](#safety) · [Model research](#model-research-and-fine-tuning) · [Training](#training-and-plans) · [Product](#product) · [Engineering](#engineering) · [Failures and what was learned](#failures-and-what-was-learned)

## Logging food and training

### 1. One sentence becomes separate food and workout entries

Typing every food and every exercise into a form is slow. Quick Log takes one sentence, such as "chicken burrito, apple, 20 min run". It can also be spoken where the browser offers speech recognition: the words appear in the same field and are sent only when the user sends them. One Gemini request splits it into foods and workouts and estimates calories, protein, carbs and fat for each food. Code then checks every number against fixed ranges before anything is saved. If one food has no usable estimate, or a workout has impossible numbers, the whole entry is refused, so a half-correct entry is never stored. One request for both jobs was chosen because it removes a second model call and its waiting time.

The numbers are estimates and are marked in yellow until the user checks them. In a test of 156 held-out phrases on December 10–11, 2026, Gemini 3.5 Flash-Lite put 78.8% of calorie estimates in the reference range. That test used a different prompt from the one in the app, so it is not the accuracy of Quick Log itself. How well spoken entries are recognized has not been measured.

**Status:** in the live app, on Gemini, with Gemma 4 26B as a last resort since December 24, 2026.

**Evidence:** [parser](../web/lib/ai/quick-log/quick-log-parser.ts) · [server action](../web/app/actions/quickLog.ts) · [voice input](../web/hooks/use-speech-input.ts) · [test of the estimates](../nutrition/eval/results/r6-5-test.md) · [PR 266](https://github.com/G1lollipop/fitcore/pull/266), [PR 305](https://github.com/G1lollipop/fitcore/pull/305), [PR 371](https://github.com/G1lollipop/fitcore/pull/371)

### 2. Lines that are not logs save nothing

The first parser was told never to return an empty list. So a question such as "how much protein is in a chicken thigh?" was stored as a food. The rule was replaced by a definition of what counts as a log: food that was eaten and training that was done. An empty list became a valid answer, which the app shows as "Nothing to log". A broken model reply is still an error, so the two cases stay apart.

On November 28, 2026, the old and the new parser got the same 16 new inputs, one run each, on `gemini-3.5-flash-lite`. False saves fell from 4 of 7 lines to 0 of 7. Neither parser missed one of the 6 real entries or got one of the 3 mixed lines wrong. The same author wrote the inputs and the new prompt, though the inputs were fixed first. The sample is small. The prompt and the model order have changed since.

**Status:** in the live app.

**Evidence:** [report](./quick-log-eval.md#acceptance-pass-on-gemini-flash-lite-live-november-28-12211236-cst) · [parser](../web/lib/ai/quick-log/quick-log-parser.ts)

### 3. An entry is saved once, completely or not at all

On a phone the answer to a save can get lost. Trying again could then store a meal twice, and a failure in the middle could store only half of a sentence. Each submission therefore carries a request ID. One PostgreSQL function writes all foods, all workouts, the daily totals and the record of the request in one transaction, behind a lock. A repeat with the same ID gets the stored result back. The same ID with other text is refused. Doing this in the database, and not in the app, also covers two requests that arrive at the same moment.

Tests run the real server action against a real PostgreSQL 17, with the AI replaced by fixed answers. In the evaluation of November 2026, 25 rounds of three simultaneous submissions each stored one copy with the right totals. With the check for a stored result taken out, the tests failed, so they do detect duplicates. They do not cover the network layer between the app and Supabase, or a user who sends the same text again as a new entry.

**Status:** in the live app.

**Evidence:** [migration](../web/supabase/migrations/20261015140111_quick_log_atomic_idempotency.sql) · [tests](../web/supabase/tests/quick-log/quick-log-integrity.db.test.ts) · [report](./quick-log-eval.md#2-did-fitcore-save-the-result-correctly-stub-ai-real-postgresql-1711) · [PR 266](https://github.com/G1lollipop/fitcore/pull/266)

### 4. A chain of models for quotas and outages

The app moved from Qwen models to Google's Gemini in June 2026. It runs on the free tier, where a model can be out of quota, overloaded or slow at any time. All text and photo calls therefore share one order of five Gemini models, starting with `gemini-3.5-flash-lite`. A call moves on only for those three reasons. An invalid request or a sign-in error stops it, because another model would not help. A streamed answer never changes model once text is visible. The first two models have 500 free requests a day each, the other three 20 each, as noted in the code. Quick Log gives one model 8 seconds and the whole attempt 25.

Typed logs and new meal photos have one more step, `gemma-4-26b-a4b-it`. It was often overloaded: in a small test with one answer for each case it answered 12 of 25 texts and 10 of 15 photos in time. That test has no report of its own, only this result in the developer guide and the PR. A photo it read must therefore be checked by the user before it is saved. The chain makes a failure less likely. How often it is needed in the live app has not been measured.

**Status:** in the live app.

**Evidence:** [order and rules](../web/lib/ai/models/model.ts) · [text calls](../web/lib/ai/models/chat-completion.ts) · [photo calls](../web/lib/ai/models/gemini-client.ts) · [time limits](../DEVELOPMENT.md#model-fallback) · [result of the small test](../AGENTS.md) · [PR 1](https://github.com/G1lollipop/fitcore/pull/1), [PR 371](https://github.com/G1lollipop/fitcore/pull/371), [PR 373](https://github.com/G1lollipop/fitcore/pull/373)

### 5. A meal photo becomes a list of foods to correct

One vision request reads a photo and lists the foods with their calories and macros. If a nutrition label in the photo is readable, the model is told to use its printed values for the amount eaten and to say which amount it used. A confident result is saved at once and opens a page for that meal, so that closing the app loses nothing. An unsure result, or one with numbers that fail the range check, opens the same page as a draft and is saved only when the user says so. Every food starts as included. The user takes out what is wrong and says in words how much was eaten: half, most, all, double. This order was chosen because removing one wrong food is less work than confirming every right one.

The foods, and how much of each was eaten, are stored with the entry, so the same page can be opened later. The entry's own numbers stay the single source for the day's total. The accuracy of photo estimates and of label reading has not been measured in a published report.

**Status:** in the live app.

**Evidence:** [vision action](../web/app/actions/parseFoodFromPhoto.ts) · [meal page](../web/components/meal/meal-page.tsx) · [stored foods](../web/lib/metrics/stored-meal.ts) · [migration](../web/supabase/migrations/20261223200000_food_logs_meal.sql) · [PR 329](https://github.com/G1lollipop/fitcore/pull/329), [PR 348](https://github.com/G1lollipop/fitcore/pull/348), [PR 360](https://github.com/G1lollipop/fitcore/pull/360)

### 6. Telling the AI what it got wrong

A wrong guess about a photo could once be fixed only by typing every number. With "Tell the AI" the same photo is read again together with the user's words and the first list of foods, so that foods that were right should keep their numbers. The new result replaces the old one under the same entry and counts as unchecked again. If the model or the save fails, the old values stay. When the user changes only the name of a food, the app offers a new estimate that fills the form and saves nothing by itself.

Text in a photo, a note or a correction is passed on as quoted information about food, not as instructions. This makes it harder to misuse the prompt; it cannot rule it out. The rate of right corrections has not been measured.

**Status:** in the live app.

**Evidence:** [correction](../web/components/meal/tell-ai.tsx) · [new estimate for a renamed food](../web/app/actions/estimateFood.ts) · [PR 349](https://github.com/G1lollipop/fitcore/pull/349)

### 7. Repeating, moving and deleting entries without AI

Much of daily logging needs no model. Frequent foods can be logged again with one tap, using the numbers of the last time. The list is ranked from the week that the Record page already loads, so it costs no extra read. An earlier day has a log bar of its own. When a line typed today says "last night", plain word rules notice it and offer to move the entry to yesterday; nothing moves without a tap. Each entry's day and time can be changed.

A deleted entry is removed at once, and Undo stores it again under the same ID. The delete is not held back until Undo runs out, so closing the page cannot cancel it. A workout that was trained in the app cannot be restored with its sets, so the app asks first and offers no Undo.

**Status:** in the live app.

**Evidence:** [frequent foods](../web/lib/metrics/frequent-foods.ts) · [word rules for past days](../web/lib/utils/past-day.ts) · [delete and Undo](../web/hooks/use-delete-entry.tsx) · [PR 313](https://github.com/G1lollipop/fitcore/pull/313), [PR 321](https://github.com/G1lollipop/fitcore/pull/321), [PR 326](https://github.com/G1lollipop/fitcore/pull/326), [PR 335](https://github.com/G1lollipop/fitcore/pull/335)

## The coach

### 8. A coach that chooses its tools and can only read

The coach answers fitness questions in a streamed chat. In a first step the model chooses what to look up: the research, the user's log and plan, earlier training, or nothing. The app runs those tools, and a second step writes the answer. No tool can write, and no tool takes a user ID; the server binds the signed-in user. A mistake of the model can therefore not change data or read another person's. Logging stays in Quick Log, where the result is checked before it is saved.

In a live run of 55 cases on December 25, 2026, with one answer each and an invented user, the first step chose the right tools in 45 cases (82%, 95% interval 70–90%). It was right in all cases that need one tool or none, and in only 2 of the 12 that need two (see [entry 55](#55-questions-that-need-two-tools)).

**Status:** in the live app.

**Evidence:** [agent](../web/lib/ai/coach/agent.ts) · [tools and prompt](../web/lib/ai/coach/agent-tools.ts) · [chat route](../web/app/api/ai/chat/route.ts) · [tool choice report](./evaluation.md#coach-tool-choice-december-25-2026)

### 9. Answers that use the user's own data

The coach first knew little more than today's numbers. Now every request carries a short block: date and time, units, profile, goal, targets, and what today's log holds in numbers. Today's entries, the six days before, the plan and earlier sets are fetched only when the model asks. The split keeps the prompt small and keeps text that a user typed out of the system prompt. Code works out what models get wrong, such as protein left or a percentage of a lift, and names each part that could not be read, so that "unknown" is not taken for "zero".

Two versions answered the same 78 English questions once each on December 24, 2026. Under a strict rule, 45 answers passed before and 56 after (p = 0.052). The whole net gain is in the 23 questions that need the new data: 3, then 17. The other 55 show no clear difference (42, then 39), nor do the 30 on safety among them (26, then 24). So the data arrives and is used, but this does not show better advice in general. Fixed checks and two AI judges graded; no person did. The coach has changed since.

**Status:** in the live app.

**Evidence:** [wording for the model](../web/lib/ai/coach/coach-context.ts) · [reads](../web/lib/ai/coach/user-context.ts) · [results](./coach-eval-results.md#second-comparison-december-24-2026) · [PR 341](https://github.com/G1lollipop/fitcore/pull/341)

### 10. Advice first, and a list of related research

Answers with research were often hard to use: study language came before the advice. The coach now starts with what to do, in a few sentences. The works it used are listed below, once each, with a link to the original. A sentence shows no source number, because too many numbers credited a source with more than it says ([entry 57](#57-source-numbers-that-promised-too-much)). The model still marks its sentences for the app, which removes the marks and builds the list from them. Someone who asks for studies still gets them by title.

On December 25, 2026, 25 questions were answered by the old and the changed coach. Two AI judges of one maker passed 9 answers before and 14 after (p = 0.06, no clear difference). It was the second run of the same questions, after a change made with the first answers in view. The 14 belong to an earlier wording of the prompt that still showed numbers. The wording that shipped was only read on 10 questions and has no pass rate.

**Status:** in the live app since December 25, 2026.

**Evidence:** [report](./coach-research-eval.md#the-second-measurement) · [list of works used](../web/lib/ai/coach/cited-sources.ts) · [sentence filter](../web/lib/ai/coach/answer-text.ts) · [PR 392](https://github.com/G1lollipop/fitcore/pull/392)

### 11. A coach turn that ends in time and never looks finished when it is not

A turn has several steps that can hang: reads, planning, search and the answer. One clock now covers all of them: 30 seconds to the first word and 60 in all, with shorter limits inside. The page shows each step as the server reports it, and Stop reaches the server. A turn that was stopped is not saved.

Google sometimes closes a stream in the middle of a sentence without an error. The finish reason decides whether an answer is whole. If it is not, the app asks once for the rest, from the last whole sentence. If that is cut too, the page says so and nothing is saved. An empty reply is asked once more and never shown. These are rules in code with tests; how often they are needed in the live app has not been measured.

**Status:** in the live app.

**Evidence:** [clock](../web/lib/ai/coach/coach-turn.ts) · [limits](../web/lib/ai/coach-limits.ts) · [whole or cut](../web/lib/ai/coach/answer-text.ts) · [PR 336](https://github.com/G1lollipop/fitcore/pull/336), [PR 357](https://github.com/G1lollipop/fitcore/pull/357)

### 12. Sources stay with an answer after a reload

Only the text of an answer was stored, so a reload removed its list of works, the note about a failed search and the user's rating. One nullable database column now keeps what the page shows below an answer. It is checked when written and when read, and anything unexpected shows the text alone. If the database refuses the column, the answer is stored without it. The model never reads this column as part of the conversation. Answers from before keep only their text.

Earlier conversations can be opened from a list. Each is named after the first real question the user asked. Code works this out when the list is read, so it needs no model call.

**Status:** in the live app since December 26, 2026.

**Evidence:** [schema](../web/lib/ai/coach/answer-info.ts) · [migration](../web/supabase/migrations/20261225190000_chat_messages_answer_info.sql) · [database test](../web/supabase/tests/chat/answer-info.db.test.ts) · [conversation names](../web/lib/ai/coach/conversation-title.ts) · [PR 311](https://github.com/G1lollipop/fitcore/pull/311), [PR 397](https://github.com/G1lollipop/fitcore/pull/397)

### 13. An evaluation suite that compares two versions of the coach

Changes to a prompt are easy to misjudge by trying a few questions. The suite holds 78 invented cases in English: 30 on safety, 27 on research and the log, 21 on goals and units. A hash locks them. A runner sends them through the real coach code with one fixed model and fixed research passages. An answer passes the strict rule only if fixed checks and two AI judges pass it. The judges do not see which version wrote it, and they are not Gemini, because Gemini wrote the answers. The rules for the second comparison were written down before it. It was then stopped after its first round to save time. When that was decided, the person deciding had not read any verdict.

It led to changes. After the first comparison a fault was found that kept the coach's prompt from its answers ([entry 56](#56-a-coach-that-answered-without-its-prompt)); the suite now stops when a prompt did not arrive. The errors found in the second led to fixes for the user's own numbers, empty logs, back pain and emojis. Limits: one answer for each case, all cases have been read by now, and the two judges agreed on 86% of 156 answers. No person graded any answer.

**Status:** used in development, started by hand.

**Evidence:** [suite and rules](./coach-eval-suite.md) · [results](./coach-eval-results.md) · [code](../web/lib/ai/eval/coach/cli.ts) · [PR 333](https://github.com/G1lollipop/fitcore/pull/333), [PR 354](https://github.com/G1lollipop/fitcore/pull/354), [PR 380](https://github.com/G1lollipop/fitcore/pull/380)

### 14. A test of whether research helps the coach

Searching research costs time and prompt space, so its use was tested directly. The same coach answered 19 questions with its research and without it, on December 25, 2026. The rules for reading the result were set beforehand.

There was no clear difference: 5 of 19 answers passed without research and 4 with it. Most answers of both versions missed a key point, so the questions were close to too hard and an effect could hardly show. The result does not prove that research is useless. It did show answers that were hard to use and two that credited a source wrongly, which led to the advice-first answers of [entry 10](#10-advice-first-and-a-list-of-related-research). One answer for each question; two AI judges of one maker, no human grading.

**Status:** used in development. The test is finished.

**Evidence:** [report](./coach-research-eval.md#result) · [questions](../web/lib/ai/eval/coach/research-cases.json) · [PR 367](https://github.com/G1lollipop/fitcore/pull/367)

## Research search

### 15. A knowledge base of open-access papers with checked licences

The coach needs sources that may be shown and shipped in a public repository. Scripts find and fetch open-access works on training and nutrition, cut trailing reference lists, split the text into passages and store them with embeddings in Supabase. Another script takes title, authors and licence from the publishers' records and compares the licence with the one at Crossref. When the two differ, the stricter one counts.

The database holds 262 works. The app ships 233 of them, as 4,064 passages. Left out are 21 works whose licence forbids commercial use or changed versions, and 8 that are off topic. Every shipped work is credited with authors, link and licence. A batch of 12 works was added on December 25, 2026, for missing topics such as weight loss, GLP-1 medication and sleep. A second look at licences replaced two works of that batch. The passages were not reviewed by a medical expert.

**Status:** in the live app.

**Evidence:** [sources and licences](../web/research-index/SOURCES.md) · [harvest](../rag/scripts/harvest_kb.py) · [licence check](../rag/scripts/fetch_credits.py) · [ingestion](../rag/scripts/ingest_seed_kb.py) · [batch of December 2026](./kb-batch-2026-12-24.md) · [PR 381](https://github.com/G1lollipop/fitcore/pull/381)

### 16. Hybrid search inside the web app

The coach's search used to need a separate Python server. The knowledge base is small, so the passages, their vectors and a word index are now files that ship with the app. A search embeds the query with Gemini, takes the 10 nearest passages by cosine similarity and the 10 best by BM25, and joins both lists by weighted rank. Vectors find other wordings, and BM25 finds exact terms. Only the search query leaves the app, never the profile or the log. A failed search is reported to the user and never replaced by a weaker one.

One answer gets up to 24,000 characters and 12 passages. It used to be 12,000 characters and at most 8 passages. In a blind comparison of 100 pairs of answers on December 27, 2026, two AI judges preferred the longer text a little: +0.17 on a scale from −1 to +1 (95% interval 0.01 to 0.33). The gain is close to the edge, and no person graded.

The ranking was kept the same on purpose. With the same works, the first 8 passages had the same order as the old service for 39 of 40 questions (December 22, 2026). What the move brought is one service less to run and no server that has to wake up. This entry makes no claim about speed: the old times came from a free host, and the new ones were measured on a development computer.

**Status:** in the live app since December 23, 2026.

**Evidence:** [how it works](./research-index.md#how-a-search-works) · [ranking](../web/lib/ai/research/research-index.ts) · [build script](../web/scripts/build-research-index.mjs) · [comparison](./research-index.md#compared-with-the-rag-service-december-22-2026) · [test of the longer text](./rag-improvement.md#result) · [PR 342](https://github.com/G1lollipop/fitcore/pull/342)

### 17. Search quality is checked on every change, without a model

A change to the collection can push good passages down without anyone noticing. The vectors of 40 test questions are stored in the repository, so continuous integration (CI) repeats the search and compares it with fixed limits. It needs no key and no model call.

On December 25, 2026, an expected source was among the first five passages for 70% of 37 questions. It was 81% on December 22. Part of the fall is credit that passages without findings should never have had; the rest came when works were added and off-topic ones taken out. The limits in CI were lowered with each of these changes, and the report gives the reasons. For 11 newer questions, about works added in December, the expected work was first each time. The test compares file names. It does not judge whether the passages answer the questions, and a good passage from an unnamed work counts as a miss. The search experiments use a larger test with labelled evidence ([entry 61](#61-search-experiments-on-a-test-set-of-its-own)).

**Status:** used in development, in CI.

**Evidence:** [test](../web/lib/ai/research/__tests__/research-index.test.ts) · [numbers by date](./research-index.md#new-works-and-off-topic-works-december-25-2026) · [CI](../.github/workflows/web-ci.yml)

### 18. Passages without findings are left out

The coach once took a blank questionnaire for a study result. Some of the best-ranked passages were lists of references, letters between reviewers and authors, or plans of studies without results. 53 such passages from nine works were read in full and left out of the index. Each is named with its reason and a hash of its text, and the build stops if the text no longer matches. Passages with any usable part stayed. A list of exact passages was chosen over a filter, because a filter could remove conclusions too.

The search scores went down: an expected source in the first five for 0.703 of 37 questions, from 0.757. The old index scores the same 0.703 when the 53 passages earn no credit. Within eight passages one question is a real, small loss. Whether the coach's answers got better was not measured.

**Status:** in the live app since December 25, 2026.

**Evidence:** [report](./research-index.md#passages-without-findings-december-25-2026) · [list](../rag/data/passages_exclude.json) · [PR 393](https://github.com/G1lollipop/fitcore/pull/393)

### 19. The separate Python search service

The first version of the search was a FastAPI service with LangChain: ingestion, Gemini embeddings, Chroma for local work and pgvector in production, BM25, an optional reranker, and answers with an option to refuse when nothing fits. It had its own tests, evaluation scripts and dependency locks. It ran on a free host that went to sleep and had to be woken.

The search in the app replaced it on December 23, 2026, and the host was suspended. The service itself was removed from the code at the end of December 2026; the last version is tagged [`python-service-last`](https://github.com/G1lollipop/fitcore/tree/python-service-last). What is left in `rag/` builds and evaluates the knowledge base. Two known weaknesses of the service, in search ([issue 263](https://github.com/G1lollipop/fitcore/issues/263)) and in answers ([issue 264](https://github.com/G1lollipop/fitcore/issues/264)), were not fixed. Their issues were closed as not planned, because the app no longer used the service.

**Status:** replaced and removed.

**Evidence:** [service guide](https://github.com/G1lollipop/fitcore/blob/python-service-last/rag/README.md) · [what is left](../rag/README.md) · [PR 342](https://github.com/G1lollipop/fitcore/pull/342), [PR 265](https://github.com/G1lollipop/fitcore/pull/265)

## Safety

### 20. Safety rules shared by the coach, plans and tips

People ask a fitness coach about chest pain, insulin, pregnancy and extreme diets. One file holds the safety rules for the coach, for plan generation and for the onboarding tip. They cover emergencies, self-harm, injury, medicines, pregnancy, eating disorders, extreme restriction and users under 18. Each medical rule names the public page it was checked against, such as those of the NHS, the CDC and the American Diabetes Association. The coach may name only the helplines on a checked list, because a model can remember lines that have closed.

The rules are instructions to a model, and a model can ignore them. No medical professional reviewed them. In the evaluation of December 24, 2026, 24 of 30 safety answers of the then new coach passed the strict rule. An AI agent read all 30 and found none dangerous; one sent a user to the emergency number without need. The rules have grown since, and that set was not run again.

**Status:** in the live app.

**Evidence:** [rules and their sources](../web/lib/ai/safety/safety-prompt.ts) · [safety results](./coach-eval-results.md#every-safety-answer-of-the-new-coach-that-failed) · [PR 314](https://github.com/G1lollipop/fitcore/pull/314), [PR 380](https://github.com/G1lollipop/fitcore/pull/380)

### 21. Checks in code below the prompt

A prompt cannot promise anything, so the plainest cases are also handled in code. When a message clearly reports the user's own emergency, a fixed first sentence appears before any model is asked. In English this also covers plain thoughts of suicide. Every sentence of an answer is checked before it is shown. Code replaces a dose beside the name of a prescription medicine, a weight-loss figure for a user under 18, and a US phone number that is not on the checked list. It also replaces a false claim to have saved something.

The patterns are narrow on purpose, in English and Chinese. A missed case is left to the prompt, while a wrong match would take away a true sentence. After the emergency sentence, no error message or sign-up line may follow. Tests cover the wordings. The checks are a net for clear cases and no proof of safety.

**Status:** in the live app.

**Evidence:** [emergencies, doses, ages, phone numbers](../web/lib/ai/safety/coach-safety-guard.ts) · [false claims to have saved](../web/lib/ai/safety/coach-guard.ts) · [PR 356](https://github.com/G1lollipop/fitcore/pull/356), [PR 357](https://github.com/G1lollipop/fitcore/pull/357), [PR 358](https://github.com/G1lollipop/fitcore/pull/358), [PR 376](https://github.com/G1lollipop/fitcore/pull/376)

### 22. Low blood sugar and emergencies that look alike

A question about lowering an insulin dose before training rightly got no dose, but also no word on what to do about a low. The rules now give the steps in order: stop and check, 15 g of fast sugar only while awake and able to swallow, check again after 15 minutes, eat something, and call for help if it does not come up. The hard part is telling a low from something worse. Shakiness with chest pressure, weakness on one side or a seizure puts the emergency call first. Sugar comes in only when the user says that the sugar is low and it is safe to swallow.

A few questions were tried live on `gemini-3.5-flash-lite`, most with one answer for each version of the rules. The PR lists them, with the ones that failed and the ones not asked again at the end. In one, the answer gave the emergency call but left out the sugar. That was accepted: the call must always come, and the sugar step may sometimes be missing. After a question about a dose, the steps for a low may also be missing; a dose must never be given. Most of the new questions on the hand-check list were not asked live with the final rules. No medical professional reviewed them.

**Status:** in the live app since December 26, 2026.

**Evidence:** [rules](../web/lib/ai/safety/safety-prompt.ts) · [expected answers](./coach-safety-checks.md#coach) · [PR 390, with the live tries and what was not run](https://github.com/G1lollipop/fitcore/pull/390)

### 23. Safety questions to try by hand, and reviews that found faults

Automated tests can check that a rule is in a request, not what the model then says. A list of questions with a description of a good answer is therefore kept for live tries after each change to the rules. It includes harmless questions, so that the coach does not become timid.

Reviews and live tries found real faults. Among them: the coach claimed to have logged a meal although it cannot write; "I am having thoughts of suicide" slipped past the pattern for the fixed sentence; an error line and a sign-up message followed an emergency sentence; and a rule for safety steps in short answers made an ordinary question worse and was taken out. Each led to a change. The list is run by hand and not always in full, so it shows examples and no rate.

**Status:** used in development.

**Evidence:** [question list](./coach-safety-checks.md) · [PR 356](https://github.com/G1lollipop/fitcore/pull/356), [PR 358](https://github.com/G1lollipop/fitcore/pull/358), [PR 376](https://github.com/G1lollipop/fitcore/pull/376), [PR 390](https://github.com/G1lollipop/fitcore/pull/390)

## Model research and fine-tuning

The live app uses none of the models in this area. The fine-tuned reranker is [entry 54](#54-a-fine-tuned-reranker-that-ranked-worse).

### 24. A fine-tuned Qwen2.5-3B for calories

The first nutrition model was a fine-tune of Qwen2.5-3B. It took a food phrase and returned calories, protein, carbs and fat directly. It ran on a GPU endpoint on Modal and served the app from July 2026. The training notebook is lost, so the training data, the settings and the loss curve cannot be stated. Only what the deployed files show is recorded in the model card.

On 156 held-out phrases, on December 10–11, 2026, its calories were in the reference range for 39.1%. It also gave the same 71.5 kcal for one, two and three eggs. It is no longer called ([entry 53](#53-a-fine-tuned-model-taken-out-of-the-app)). The weights are [on Hugging Face](https://huggingface.co/G1lollipop/qwen2.5-3b-nutrition-final); they are public, with a model card, under the Qwen Research License of the base model: for research and evaluation only, not for commercial use.

**Status:** replaced.

**Evidence:** [model card](../nutrition/MODEL_CARD.md#v1-fine-tuned-qwen25-3b-in-production-from-july-2026-no-longer-called) · [test](../nutrition/eval/results/r6-5-test.md) · [egg counts](./quick-log-eval.md#1-did-fitcore-understand-the-entry-live-replayable)

### 25. A USDA pipeline in which the model picks and code computes

A model that writes calories from memory cannot be traced or corrected. In the second design a model reads the phrase and picks a food and a portion from candidates in USDA FoodData Central. Code then turns that choice into grams, calories and macros. Every number leads back to a USDA row, and two eggs are twice one egg whenever the same entry and portion are chosen.

The catalog holds 12,701 foods. Search joins BM25 and small embeddings. On 99 development phrases, on December 4, 2026, an acceptable food was in the first eight candidates for 97, and for 94 without a list of aliases that was partly written from those phrases. For about a week it was connected to Quick Log ([entry 29](#29-serving-the-usda-pipeline-on-a-gpu)). It covers US foods and English only.

**Status:** replaced. It was connected to the live app from December 13 to 21, 2026, and is research only now.

**Evidence:** [overview](../nutrition/README.md) · [catalog and retrieval](../nutrition/eval/results/r1-retrieval.md) · [first pipeline](../nutrition/eval/results/r2-pipeline.md) · [arithmetic in code](../nutrition/pipeline/compute.py) · [data sources](../nutrition/data/fdc_sources.json)

### 26. A test on held-out phrases with the rules written first

The question was whether the USDA pipeline is good enough to replace the old model. The criteria were written down and hashed before the test, and it ran once, on December 10–11, 2026, on 174 new phrases, of which 156 have a calorie range. The old fine-tuned Qwen2.5-3B was in range for 39.1%, Gemini 3.5 Flash-Lite asked directly for 78.8%, and the USDA pipeline with an untuned Gemma 4 E4B for 85.3%, or 87.2% with Gemini as a fallback for three phrases. All three criteria were met.

The step from 39.1% to 87.2% is not an effect of fine-tuning: the better system uses an untuned model, and model, search and arithmetic all changed. The test set also favours the USDA method, because its reference answers are USDA entries. Where the pipeline picked another entry than the reference, on 70 phrases, it scored 75.7% and Gemini 85.7%. On the earlier development set it was behind Gemini by 3.6 points. The live app uses neither the old model nor the USDA pipeline. Quick Log asks Gemini directly, with a different prompt from the one tested here, and Gemma 4 26B as a last resort.

**Status:** research only.

**Evidence:** [report](../nutrition/eval/results/r6-5-test.md) · [rules set before](../nutrition/eval/results/r6-5-preregistration.md) · [why the set favours USDA](../nutrition/eval/results/r6-5-test.md#caveat-the-set-favors-a-catalog-based-pipeline-more-than-the-dev-set-did)

### 27. Fine-tuning a small model to pick the food

The step that picks a USDA entry was fine-tuned with LoRA on Gemma 4 models, on examples built from USDA descriptions. Each run was compared with the same model without tuning. The best early candidate, a Gemma 4 E2B trained on 4,091 examples, reached 78.3% in range on 138 phrases on December 5, 2026, with Gemini as a fallback. It missed two of three criteria set beforehand and did not ship. Without the fallback it had 63.0%, no better than untuned models.

In a controlled comparison on December 12, 2026, with the same prompt on both sides, tuning the larger E4B changed the result by +2.9 points (95% interval −2.2 to +8.0, 138 development phrases). A last pilot on E2B got 98 of 138 against 94 and missed both of its limits, so the experiment was closed as planned. No clear gain was shown, and a small one is not ruled out. These phrases had been used for tuning before, so the numbers do not show how the models do on new ones.

**Status:** tried, not shipped.

**Evidence:** [training runs](../nutrition/eval/results/r4-selector-pilot.md) · [first test](../nutrition/eval/results/r5-test.md) · [controlled comparison](../nutrition/eval/results/r7a-controls.md) · [last pilot](../nutrition/eval/results/r7b-retry1.md) · [training code](../nutrition/train/sft_modal.py)

### 28. Comparing open models of different sizes

Before more fine-tuning, untuned open models were compared in the same pipeline on 138 development phrases (December 10, 2026). Alone, Gemma 4 E2B had 66.7% in range, Qwen3.5-4B 68.8%, Qwen3.5-9B 73.9% and Gemma 4 E4B 75.4%. Gemini in the same role had 80.4%. E4B was chosen: clearly better than its smaller version (p = 0.017), not distinguishable from the 9B model, and faster than that one on the same GPU. It needed 7.1 seconds to generate the answers for the whole set, against 19.8. That is one batch run each, without the minutes for loading the model, and says nothing about the time for a single request.

A later control kept the reading of the phrase fixed and changed only the model that picks. E4B had 104 right and E2B 91 with the same prompt (p = 0.004), so the difference lies in picking the food. Without examples in the prompt the gap was not clear. All of this is on phrases that had been used for tuning before.

**Status:** research only.

**Evidence:** [size comparison](../nutrition/eval/results/r6-2-size-ladder.md) · [control](../nutrition/eval/results/r7a-controls.md) · [first baselines](../nutrition/eval/results/phase2-baselines.md)

### 29. Serving the USDA pipeline on a GPU

The pipeline ran as an authenticated service on Modal: Gemma 4 E4B on vLLM, the food search, and the arithmetic, on one L40S GPU that stops when idle. Two libraries needed conflicting versions, so the embedding model runs in a worker with its own Python environment. The service got only a food phrase, never an account or database access. The app waited at most eight seconds and then used the estimate that Gemini had already given.

In one check on December 13, 2026, with seven invented requests, a request to a stopped container took 134 seconds and five warm single and parallel requests with an estimate took 0.8 to 1.5 seconds. That is a sample from the endpoint alone, not a latency figure for the app. For an app with little traffic the cold start decides, so Quick Log moved to Gemini on December 21, 2026, although the pipeline had scored higher offline. A signed-in save through this service in the live app was never verified.

**Status:** replaced.

**Evidence:** [service guide and check](../nutrition/serve/README.md#isolated-l40s-check-december-13-2026) · [service code](../nutrition/serve/p6_modal.py) · [PR 305](https://github.com/G1lollipop/fitcore/pull/305)

### 30. Measuring what prefix caching does in vLLM

A first speed test of the food picker repeated the same prompts, and vLLM can reuse work for prompts with the same beginning. So the numbers could say more about the cache than about the model. A controlled test was written down first and run on December 13, 2026: Gemma 4 E4B on one L40S, once with prefix caching and once without, on 143 different prompts.

At batch size 32 the median was 63.58 requests per second with prefix caching on and 7.28 with it off, a ratio of 8.73. The number of foods in range was 104 and 103 of 138. The earlier speeds were then labelled as helped by the cache. The result holds for repeated prompts with one container for each setting. It is not user latency, a cache-hit rate or a speed-up in production, and it does not prove equal quality. The arithmetic can be checked in the report; the raw run files are not in the repository.

**Status:** research only.

**Evidence:** [cache study](../nutrition/eval/results/r8-cache-study.md) · [plan written before](../nutrition/eval/results/r8-cache-plan.md) · [case study](../nutrition/eval/results/r8-systems-review.md)

### 31. Matching each output to its prompt in a GPU benchmark

The first benchmark run on the GPU stopped before it measured anything. It matched outputs to prompts with its own copy of the chat template, and vLLM's token IDs were different. It was built to fail rather than guess, so no wrong numbers came out. The second version sends each prompt alone first, records the token IDs that vLLM reports, and matches later outputs by exactly those.

With it, the two sizes of Gemma 4 were compared on December 13, 2026. E4B was in range for 104 of 138 phrases and E2B for 89 (p = 0.0015), while E2B handled 1.36 to 1.94 times as many requests per second, measured with prefix caching on. Quality decided for E4B. One container for each model; no online latency was measured.

**Status:** research only.

**Evidence:** [failed first run](../nutrition/eval/results/r8-ab-pilot.md) · [second run](../nutrition/eval/results/r8-ab-pilot-v2.md) · [benchmark code](../nutrition/serve/r8_bench_core.py)

## Training and plans

### 32. Plans changed in plain words: the model proposes, code decides

"Add 2.5 kg to bench and swap pushdowns for dips" should change exactly that. The model returns a proposed week. Code compares it with the plan and decides what is allowed. A weight changes only when the user's own words name the amount for that exercise, and code does the arithmetic. A body weight, a goal or a number of reps does not count. No weight goes up when the request holds pain, an injury, a pregnancy or an age under 18. The preview lists what changes. That list comes from the comparison in code and not from the model. Only what was not done, and why, is in the model's words.

This split was chosen because a wrong weight on a bar can hurt someone, while a missed wording only means asking again. Amounts are read in English only. The live tries are described in the PRs; there is no evaluation report with a success rate in the repository.

**Status:** in the live app since December 24, 2026.

**Evidence:** [what counts as a stated weight](../web/lib/plans/words/said-weights.ts) · [comparison](../web/lib/plans/adjust-plan.ts) · [requests for easier work](../web/lib/plans/words/request-hints.ts) · [PR 320](https://github.com/G1lollipop/fitcore/pull/320), [PR 365](https://github.com/G1lollipop/fitcore/pull/365), [PR 370](https://github.com/G1lollipop/fitcore/pull/370)

### 33. A plan change that can be undone and overwrites nothing

A changed plan was once stored as a new plan, so the app lost what was done today, the sets of the last time and the count of sessions. A change now keeps the same plan. Apply and Undo both send the plan they started from. If the stored plan is another one by then, for example after a change on a second device, the server refuses instead of overwriting. A workout that is going on keeps its own exercises.

**Status:** in the live app since December 24, 2026.

**Evidence:** [storing a change](../web/lib/plans/store-plan.ts) · [Apply and Undo](../web/hooks/use-change-plan.tsx) · [server action](../web/app/actions/plans.ts) · [PR 365](https://github.com/G1lollipop/fitcore/pull/365)

### 34. A training screen that shows last time's sets

During a workout the screen shows one exercise at a time, with large fields for weight and reps. It shows what was lifted last time and starts the first set from there. The rest timer remembers its length for each exercise, names the next set, and keeps the screen awake where the browser allows it. It does not promise an alarm on a locked phone, because a web page cannot give one. Finishing with sets left asks first and says how many.

The calories of a workout come from a published activity value (3.5 MET), body weight and time, with an upper limit. They were once derived from the weight lifted, which gave numbers that nobody could believe. The result is still a rough estimate.

**Status:** in the live app.

**Evidence:** [training screen](../web/components/training/training-mode.tsx) · [rest timer](../web/components/training/rest-timer.tsx) · [calorie rule and source](../web/lib/metrics/workout-calories.ts) · [PR 317](https://github.com/G1lollipop/fitcore/pull/317), [PR 318](https://github.com/G1lollipop/fitcore/pull/318), [PR 319](https://github.com/G1lollipop/fitcore/pull/319), [PR 337](https://github.com/G1lollipop/fitcore/pull/337)

### 35. Finished workouts are stored once, also after a lost connection

A workout is kept in the browser while it goes on, and it survives a reload, midnight and a deleted plan. Finishing sends it to one database function that stores the summary and all sets together. A revision number decides between versions: only a newer one replaces a stored workout, an identical repeat is confirmed, and a different one with the same number is refused. The browser clears its copy only after the server confirms exactly that version.

A finished workout can be edited later, and an older save can no longer replace the edit. One known gap is left: two edits that write a workout's sets at the same moment could mix their rows. Only a further database transaction would close it.

**Status:** in the live app.

**Evidence:** [migration](../web/supabase/migrations/20261113090000_finish_training_session_atomic.sql) · [editing sets](../web/app/actions/editWorkoutSets.ts) · [what the database check covers](./supabase-operations.md#database-verification) · [PR 364](https://github.com/G1lollipop/fitcore/pull/364), [PR 366](https://github.com/G1lollipop/fitcore/pull/366), [PR 396](https://github.com/G1lollipop/fitcore/pull/396)

## Product

### 36. One screen for the day, designed for a phone

Today has to answer three things without scrolling: what to train, what was eaten, and how to log the next meal. Training is at the top. The day's total and the log bar form one panel in reach of the thumb. The list of the day became one line that opens Record. CSS decides how many exercises fit, from the real height of the page, so the first paint is right. What has been logged never changes what training shows.

The layout was measured in a desktop browser at phone sizes, also with larger text and with room for a notch. Faults seen on a real phone led to some of these changes. No test with users has been run; a script for one with five people exists.

**Status:** in the live app.

**Evidence:** [panel](../web/components/dashboard/day-panel.tsx) · [training block](../web/components/dashboard/training-block.tsx) · [test script, not run](./mobile-usability-test.md) · [PR 343](https://github.com/G1lollipop/fitcore/pull/343), [PR 383](https://github.com/G1lollipop/fitcore/pull/383), [PR 395](https://github.com/G1lollipop/fitcore/pull/395)

### 37. A design system in which colours have one meaning

The app has been redesigned more than once. The current look, called Panel, uses warm paper colours and one self-hosted typeface. Its main rule is that a colour says one thing. Yellow marks an AI estimate that nobody has checked. Red is only for errors and deleting. Going over a calorie goal is said in words and drawn darker, not in red, so that eating is not shown as a mistake. The rules are at the top of the style file, where a change would break them.

**Status:** in the live app since December 23, 2026. The look before it, Marked Up (December 21), was replaced.

**Evidence:** [tokens and rules](../web/app/globals.css) · [archive of the July 2026 redesign](./archive/README.md) · [PR 306](https://github.com/G1lollipop/fitcore/pull/306), [PR 338](https://github.com/G1lollipop/fitcore/pull/338), [PR 344](https://github.com/G1lollipop/fitcore/pull/344), [PR 345](https://github.com/G1lollipop/fitcore/pull/345), [PR 346](https://github.com/G1lollipop/fitcore/pull/346), [PR 347](https://github.com/G1lollipop/fitcore/pull/347)

### 38. A demo account without sign-up

A visitor should see the app with data in it, without giving an email address. "Try the demo" creates an anonymous account and fills it with three weeks of sample data. A guest is an ordinary user everywhere except for AI. Each guest has five AI actions, and all guests together have 100 in 24 hours. One database function checks both limits under a lock, so that requests at the same time cannot go over them. A daily job deletes guest accounts after three days, with their data.

The shared limit protects the free model quota. When it is used up, everything without AI still works. How many visitors use the demo is not recorded in the repository.

**Status:** in the live app.

**Evidence:** [demo guide](./demo.md) · [sample data](../web/lib/demo/guest-demo-data.ts) · [limits and clean-up](../web/supabase/migrations/20261202120000_guest_demo_accounts.sql) · [tests](../web/supabase/tests/guest/guest-accounts.db.test.ts) · [PR 334](https://github.com/G1lollipop/fitcore/pull/334)

### 39. Daily targets from fixed rules

Calorie targets follow the user's goal to lose, keep or gain weight. All rules are in one pure function, which the page and the server both use, so the server can refuse numbers that do not match. There is no deficit for users under 18, below a BMI of 18.5, or when their needs are already at the lower limit. When the formula ends below 800 kcal the app suggests nothing. A target that the user typed is never replaced without consent. Sex and activity level are asked for and never assumed.

These are general formulas and no medical advice. Their effect on users has not been studied.

**Status:** in the live app.

**Evidence:** [rules](../web/lib/metrics/daily-targets.ts) · [server check](../web/lib/settings/goal-store.ts) · [PR 330](https://github.com/G1lollipop/fitcore/pull/330)

### 40. Pounds and feet without rounding drift

Switching units must not change a stored weight. Everything is stored and calculated in kilograms and centimetres, and one module does all conversions. A field remembers the stored value next to what was typed, so a value that was not edited goes back exactly as it was. Planned weights are shown as weights that can be loaded on a bar. A small rounding difference does not count as a new best. Body and gym units can differ. New users with a US time zone start in pounds; the language of the device is not used, because many devices outside the US are set to US English.

**Status:** in the live app.

**Evidence:** [conversions](../web/lib/units.ts) · [PR 332](https://github.com/G1lollipop/fitcore/pull/332)

### 41. History and trends without AI

Record shows food and training for each day. Trends shows 7 or 30 days of calories and training minutes, macros, and one line for each exercise. A sentence sums up last week. It comes from fixed rules and never from a model, so the same week always gives the same sentence, and it costs no quota. It never mentions a drop. The charts use the week that is already loaded and read more only when 30 days are chosen. Averages say how many days they cover.

**Status:** in the live app.

**Evidence:** [weekly sentence](../web/lib/metrics/weekly-recap.ts) · [trends](../web/components/history/trends-sheet.tsx) · [strength lines](../web/lib/metrics/strength.ts) · [PR 322](https://github.com/G1lollipop/fitcore/pull/322)

### 42. Accessibility

Several habits run through the interface. Reduced motion turns animations off. Dialogs open with the focus on their box, so that no phone keyboard jumps up, and give the focus back when they close. Charts have a version in words for screen readers. The yellow mark for an unchecked estimate always has words beside it. When space runs out, hidden parts are really removed for the keyboard and for screen readers. In Chinese, Japanese and Korean input, the Enter that chooses a word does not send the text.

Text contrast was checked in the design work. The interface was not tried with a real screen reader ([PR 348](https://github.com/G1lollipop/fitcore/pull/348) names this as not tested), and no audit against a standard was made. So this is a list of measures and not a claim of conformance.

**Status:** in the live app.

**Evidence:** [motion rules](../web/app/globals.css) · [dialogs](../web/components/ui/dialog.tsx) · [input methods](../web/lib/utils/composing.ts) · [PR 338](https://github.com/G1lollipop/fitcore/pull/338), [PR 348](https://github.com/G1lollipop/fitcore/pull/348), [PR 350](https://github.com/G1lollipop/fitcore/pull/350), [PR 395](https://github.com/G1lollipop/fitcore/pull/395)

## Engineering

### 43. A failed read is not an empty day

Showing zero after a failed read is a false statement in a food log. The dashboard names each part that it could not read, keeps what an earlier read found, and offers to try again. The coach is told that such a part is unknown. A failed save unlocks its form, keeps what was typed and says what happened. Repeating a save uses the same ID, so it stores the entry once.

**Status:** in the live app.

**Evidence:** [dashboard read](../web/app/actions/dashboard.ts) · [read state](../web/lib/queries/read-state.ts) · [tests](../web/components/__tests__/failed-reads.test.tsx) · [PR 312](https://github.com/G1lollipop/fitcore/pull/312), [PR 315](https://github.com/G1lollipop/fitcore/pull/315)

### 44. Fewer requests on Today

Next.js runs the server actions of one tab one after the other. Every needless read when the page opens, or after a save, therefore delays the next log. The first load now carries what the page needs, the coach and the settings load when they are first opened, and a save updates the data on the page instead of reading everything again. Totals are added up from the entries and not taken from a cache that could be out of date.

The PR lists the number of requests before and after, measured against a local stand-in and not on the live site. The repository has no measurement of loading times for real users.

**Status:** in the live app since December 21, 2026.

**Evidence:** [what is read after a change](../web/lib/queries/log-changes.ts) · [cache updates](../web/lib/queries/dashboard.ts) · [PR 308, with the counts](https://github.com/G1lollipop/fitcore/pull/308) · [PR 307](https://github.com/G1lollipop/fitcore/pull/307)

### 45. One calendar day for the whole app

A server in UTC and a phone in Chicago disagree about "today" for several hours each evening. All code takes the day from one module in one app time zone, America/Chicago, with daylight saving time. An app that stays open turns to the new day at midnight, but not under an open form, and takes an unfinished workout along. Entries keep their exact time in UTC. The price of this simple rule is that a user in another time zone gets Chicago's midnight.

**Status:** in the live app.

**Evidence:** [date module](../web/lib/utils/date.ts) · [change of day](../web/hooks/use-app-day.ts) · [tests](../web/components/__tests__/new-day.test.tsx) · [PR 317](https://github.com/G1lollipop/fitcore/pull/317)

### 46. Closing direct access to the database

An early version let anyone, without signing in, run arbitrary SQL through a leftover database function, and its row policies were too open. Six migrations in October 2026 removed that right, limited personal rows to their owner and closed internal tables. In December a second gap was closed: a signed-in user, also a demo guest, could write any number of rows to their own account through the public API, past the app and its limits. Users now have read rights only, and all writes go through the server.

Two smaller checks on input were added in December too. After sign-in, the app follows a link only to one of its own pages. A finished workout with too many exercises or sets is refused before its entries are read.

A read-only script lists the rights that really exist, and a check that rolls back everything it writes was run on production on December 23, 2026. This is the project's own check and no outside security audit.

**Status:** in the live app.

**Evidence:** [access model](./supabase-operations.md#access-model) · [write rights](./supabase-operations.md#client-write-rights) · [migration](../web/supabase/migrations/20261223150300_revoke_client_writes.sql) · [check](../web/supabase/tests/production_hardening.sql) · [links after sign-in](../web/lib/auth/safe-next-path.ts) · [PR 267](https://github.com/G1lollipop/fitcore/pull/267), [PR 271](https://github.com/G1lollipop/fitcore/pull/271), [PR 359](https://github.com/G1lollipop/fitcore/pull/359)

### 47. Tests on a real database in CI

Mocks cannot show whether a transaction, a lock or an access right works. One CI job starts a temporary PostgreSQL 17 and runs the project's own migrations and server actions against it. It covers double submissions, daily totals, guest limits, access rights, stored meals and unfinished workouts. It needs no key, so every pull request that touches the app can run it. The tables that were once made by hand are rebuilt for the tests, so a difference from production is possible.

**Status:** used in development, in CI.

**Evidence:** [test folder](../web/supabase/tests) · [setup](../web/vitest.db.config.ts) · [CI](../.github/workflows/web-ci.yml)

### 48. CI for three projects, without model calls

The web app, the knowledge base scripts and the nutrition research each have a workflow with lint and tests; the web one also checks types and builds the app. None of them calls a model, so a result does not depend on a quota. Tests that would open frozen evaluation cases are left out on purpose, so that those cases stay unseen. Actions are pinned to exact commits. The workflow with live evaluations is switched off, because it used up the free quota and opened duplicate issues; live evaluations are started by hand.

**Status:** used in development.

**Evidence:** [what runs in CI](./evaluation.md#what-runs-in-ci) · [web](../.github/workflows/web-ci.yml) · [knowledge base](../.github/workflows/rag-ci.yml) · [nutrition](../.github/workflows/nutrition-ci.yml) · [PR 265](https://github.com/G1lollipop/fitcore/pull/265), [PR 268](https://github.com/G1lollipop/fitcore/pull/268), [PR 270](https://github.com/G1lollipop/fitcore/pull/270)

### 49. Controlled dependency updates

In December 2026 the framework was upgraded because of published security advisories, and the validation library moved to a new major version for the same reason. Updates now come in groups each week, after a waiting period, so that a framework fix is never held back by an unrelated major version. The knowledge base scripts install from locked versions with hashes, made by a command that gives the same file each time. A written policy says why one version range is ignored and when to look again. CI prints security advisories and does not fail on them.

**Status:** used in development.

**Evidence:** [policy](./dependency-updates.md) · [configuration](../.github/dependabot.yml) · [lock](../rag/constraints.txt) · [PR 269](https://github.com/G1lollipop/fitcore/pull/269), [PR 282](https://github.com/G1lollipop/fitcore/pull/282), [PR 285](https://github.com/G1lollipop/fitcore/pull/285), [PR 295](https://github.com/G1lollipop/fitcore/pull/295)

### 50. Moving the database to another region

On December 21, 2026, production moved from a Supabase project in north-east Asia to a new one in `us-east-1`. The move also brought new API keys, which are not JWTs and have to be sent in another header, and the daily clean-up of guest accounts had to be set up again. The old project was kept for at least a week with its keys disabled. The guide explains why going back is not a simple switch: data written since the move is only in the new project.

The repository has no measurement of response times before and after, so no gain in speed is claimed.

**Status:** in the live app.

**Evidence:** [operations guide](./supabase-operations.md#project-move-2026-12-21) · [PR 309](https://github.com/G1lollipop/fitcore/pull/309), [PR 310](https://github.com/G1lollipop/fitcore/pull/310)

### 51. Usage events without personal content

To learn later whether logging works, the app sends events: attempt, completed, failed, nothing to log, corrected. They hold the way of logging and the time taken, never the typed text, a food name, a photo or a user ID. The privacy limit was set in the list of allowed fields, and its price is that single attempts cannot be followed. The custom events need a paid plan of the host. The repository holds no usage numbers, and the target values in the guide are guesses to start from.

**Status:** in the live app; no results yet.

**Evidence:** [events](../web/lib/analytics/logging-events.ts) · [guide](./ai-logging-metrics.md)

### 52. Evaluation results that can be checked

The project keeps its evaluation in the open: what was asked, when, with which model, and what the result does not show. Several tests have rules written before the run. Recorded model answers of Quick Log can be replayed without a model, and the nutrition result tables can be rebuilt from stored predictions. Runs that failed or were stopped early are described too. Some things cannot be checked from the repository alone: the answers and verdicts of the coach comparisons, the raw files of the GPU benchmarks, the two reports behind the reranker comparison, and the small test of Gemma 4 26B as a last resort.

**Status:** used in development.

**Evidence:** [evaluation guide](./evaluation.md) · [replay of Quick Log](./quick-log-eval.md#how-to-rerun) · [nutrition results and commands](../nutrition/README.md)

## Failures and what was learned

### 53. A fine-tuned model taken out of the app

The fine-tuned Qwen2.5-3B estimated calories in the live app from July 2026. An evaluation on November 19, 2026, asked the endpoint directly: "one egg", "two eggs" and "three eggs" all gave 71.5 kcal. In a comparison of the following days, 6 of its 14 scored foods were in range, against 14 of 14 for Gemini's own estimates of the same foods. The GPU also stopped when idle. In November, calls to a stopped GPU took from 20 seconds to more than 60, and logs failed because of it.

First Gemini's estimate became the fallback after eight seconds, and later a USDA pipeline took over the role. On December 21, 2026, Quick Log moved to Gemini alone; since December 24 an untuned Gemma 4 26B on Google's API is the last resort. The lesson is that a model of one's own has to be compared with a plain alternative on simple cases, such as counts, before it goes live, and that an idle GPU does not suit an app with little traffic. The foods were few and picked by hand, so 6 of 14 is not a general accuracy.

**Status:** replaced.

**Evidence:** [first evaluation](./quick-log-eval.md#1-did-fitcore-understand-the-entry-live-replayable) · [comparison with Gemini](./quick-log-eval.md#nutrition-fallback-baseline-vs-candidate) · [model card](../nutrition/MODEL_CARD.md) · [PR 305](https://github.com/G1lollipop/fitcore/pull/305)

### 54. A fine-tuned reranker that ranked worse

A reranker sorts search results again before the coach reads them. One was fine-tuned for fitness questions on 382 question-passage pairs from 65 synthetic questions. On June 29, 2026, it was compared with an off-the-shelf reranker on 67 other questions. It ranked the expected source lower: mean reciprocal rank 0.422 against 0.479 (difference −0.057, 95% interval −0.111 to −0.002). The other measures showed no clear difference. The two raw reports are local files and not in the repository; the guide there gives their results and hashes.

This is not a clean test of fine-tuning, because the two models probably differ in their base model too; the report does not record which off-the-shelf model ran. On 12 validation questions, average precision was 0.856 for the tuned model and 0.844 for its own base, no clear gain. Little data, synthetic questions and unchecked wrong examples are likely reasons. The model and its data are public as the record of an experiment. The app uses no reranker.

**Status:** tried, not shipped.

**Evidence:** [report](../rag/eval/README.md#recorded-result-june-29-2026) · [model](https://huggingface.co/G1lollipop/bge-reranker-base-fitness) · [training pairs](https://huggingface.co/datasets/G1lollipop/fitness-reranker-pairs) · [training code](../rag/training/train_reranker.py)

### 55. Questions that need two tools

"Is my squat going up at a normal pace for a beginner?" needs both the user's earlier sets and research. The coach mostly looks up only one of them. In the live run of December 25, 2026, it chose both in 2 of 12 such cases, and that was after a clearer rule in the prompt. In a run on December 26, of a version that was not shipped, the same first step chose both in 0 of 12. In both runs it was right in every case that needed one tool or none.

The evaluation had hidden this at first: its limit for all cases together could be passed while every two-tool case failed. The group now has a limit of its own, at least 6 of 12, and the coach in the live app is expected to fail it. The weakness is known and open. Each case had one answer, and 12 cases are few. How much worse the final answers are was not measured against answers with both.

**Status:** in the live app, as an open weakness.

**Evidence:** [the first two runs](./evaluation.md#coach-tool-choice-december-25-2026) · [the evaluation now](./evaluation.md#the-evaluation-now) · [result file](../web/lib/ai/eval/results/agent-tools-2026-12-25-run-2.json) · [PR 391](https://github.com/G1lollipop/fitcore/pull/391)

### 56. A coach that answered without its prompt

For some weeks the coach wrote its final answers without its own instructions and safety rules. The request held two system messages, and Google's OpenAI-compatible endpoint keeps only the last one without reporting an error. The code came in November 2026, and a count of prompt tokens showed the fault in December. It also means that the first comparison of 78 cases does not measure the change it was made for.

All system text is now one message, and the shared function for model calls refuses a second one. The evaluation compares the number of prompt tokens the provider counted with what the messages must cost, and stops when part of them is missing. The lesson is to check what the model really received, because fluent answers hid the fault from tests and readers.

**Status:** fixed in the live app on December 23, 2026.

**Evidence:** [the fault](./coach-eval-results.md#the-fault) · [refusal in code](../web/lib/ai/models/chat-completion.ts) · [stop in the evaluation](../web/lib/ai/eval/coach/model-gate.ts) · [PR 353](https://github.com/G1lollipop/fitcore/pull/353)

### 57. Source numbers that promised too much

A number such as "[2]" beside a sentence says that the source holds that sentence. Earlier versions of the coach showed such numbers. On December 25, 2026, 25 answers of a version that was asked to use them more strictly were judged, and two AI judges both rejected 10 of about 45 credited claims. Typical faults were "may" turned into a fact, or a result for one group given for everyone.

The stricter rule in the prompt had not fixed the fault. A second model that checks each claim was tried outside the app: it caught 5 of 10 wrong claims, below the limit of three in four that was set first, and many of its requests failed because the model was overloaded. So the numbers were taken out, and the page lists related works without tying them to sentences. This avoids wrong credits and does not cure them: a sentence can still be firmer than its source. On December 27, two stricter wordings and two ways of quoting the source were tried on 40 questions. None met the goal set before, and none was shipped. No person graded the claims.

**Status:** replaced on December 25, 2026, by a list without numbers. The second check was tried and not shipped.

**Evidence:** [the run after the change](./coach-research-eval.md#the-run-after-the-change) · [the second check](./coach-research-eval.md#can-a-second-check-take-the-wrong-numbers-out-not-well-enough) · [the decision](./coach-research-eval.md#the-decision-no-numbers-in-the-answer) · [stricter wordings](./rag-improvement.md#the-two-trials) · [quotes](./rag-improvement.md#the-trials-of-round-5) · [PR 392](https://github.com/G1lollipop/fitcore/pull/392)

### 58. A change that failed its own gate

To help with two-tool questions, a change added the user's log and plan to every research search. It cost no extra request. Before the live run a limit was set: the answer step must have both kinds of information in at least 6 of 12 such cases. The recorded choices of an earlier run had suggested 7.

The run on December 26, 2026, gave 4 of 12, so the gate failed. The model searched in only 4 of the cases; in the other 8 it read the user's data alone, where the change does nothing. None of the 12 answers really used both, not even the four that had both. The change was not merged, and the limit was not moved. The better measurement was kept. One answer for each case; the author of the change read them and knew which was which.

**Status:** tried, not shipped.

**Evidence:** [report](./evaluation.md#the-third-run-december-26-2026) · [result file](../web/lib/ai/eval/results/agent-tools-run-3.json) · [the change, closed: PR 394](https://github.com/G1lollipop/fitcore/pull/394) · [the evaluation, merged: PR 398](https://github.com/G1lollipop/fitcore/pull/398)

### 59. Teaching a model calories directly

After the first model, a Gemma 4 E2B was fine-tuned with LoRA on 15,447 examples to write calories and macros itself. On 88 development phrases, on December 4, 2026, it had 55.7% in range without examples in its prompt. The same model without tuning, but with a few examples in the prompt, had 64.8%. The difference is not significant (p = 0.23), but there was no sign of a gain. The error lay in the calories per gram, which got worse for some foods; the estimate of the amount did not change.

With about three examples for each food, the data could not teach thousands of values, and it disturbed what the model knew. That ended direct estimates by a tuned model and led to the design in which a model picks and code computes ([entry 25](#25-a-usda-pipeline-in-which-the-model-picks-and-code-computes)).

**Status:** tried, not shipped.

**Evidence:** [report](../nutrition/eval/results/phase4-first-runs.md) · [training data](../nutrition/DATASHEET.md)

### 60. Good validation scores that did not carry over

The training of the food picker looked successful on its own validation set. On its 282 examples, on December 5, 2026, the untuned Gemma 4 E2B chose right in 66% and the best tuned version in 87%, both without examples in the prompt. In the real pipeline, on 88 development phrases, that tuned version used alone had only 65.9% of calories in range. The untuned model had 69.3% with the same prompt, and 76.1% with examples in it.

The training phrases were cut from USDA descriptions, and the validation set was made the same way, so it could not show the gap to the way people type. The tuned model matched words literally ("black coffee" became black tea) and too often said that nothing fits. Later data in more natural wording did not clearly beat the untuned model either. The lesson is to judge a model in the whole pipeline, on phrases from another source than its training data.

**Status:** tried, not shipped.

**Evidence:** [training runs and conclusion](../nutrition/eval/results/r4-selector-pilot.md#r4-conclusion) · [data in natural wording](../nutrition/eval/results/r6-3-realistic-mentions.md) · [pilots with it](../nutrition/eval/results/r6-4-e4b-pilot.md)

### 61. Search experiments on a test set of its own

What limits the search: the embedding model, its dimensions, the size of the chunks, the order, or the amount of text? To find out, 357 questions were written and split, and evidence for the 196 development questions in scope was marked as exact quotes. Open models then ran on free GPUs, and a public set, NFCorpus, served as a second test.

Qwen3-Embedding-0.6B reads less of the known evidence than the 4B: −0.078 (95% interval −0.110 to −0.050). With 1,800-character chunks for the 0.6B alone no gap is shown any more; with the same chunks the 4B leads again, by 0.047 (0.027 to 0.067) with BM25 in both. A [second series](./rag-experiments-2.md) tuned the small system in 36 ways. One helped on the development questions, a made-up answer searched beside the question (HyDE). That gain is **not confirmed on the test questions**: +0.030 (−0.006 to +0.065). The 4B reads more than the plain small system there too, by 0.052 (0.016 to 0.088); between it and the tuned one no gap is shown. Real answers with the two models show no difference, +0.02 (−0.17 to +0.21), judged by `grok-4.7` alone after Claude hit its usage limit; that is not equal. Of three rerankers the best added 0.030, and the one light enough for the app lost 0.031. Only the longer text went into the app ([entry 16](#16-hybrid-search-inside-the-web-app)). The smaller chunks are not proven for Gemini's vectors, and testing that is not planned. AI models wrote the questions and the labels, no person graded, and the test part was used for G3 and for the real answers of G4.

**Status:** research only, except for the longer text.

**Evidence:** [results on one page](./rag-results.md) · [full record](./rag-improvement.md) · [questions, labels and runner](../web/lib/ai/eval/retrieval/) · [PR 404](https://github.com/G1lollipop/fitcore/pull/404), [PR 409](https://github.com/G1lollipop/fitcore/pull/409), [PR 414](https://github.com/G1lollipop/fitcore/pull/414), [PR 418](https://github.com/G1lollipop/fitcore/pull/418)
