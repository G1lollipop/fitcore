# Improving the coach's search: the test and the plan

Written December 26, 2026. This file describes how the search is measured, what it does today, and in which order to try changes. Nothing here changed how the app searches. How the search works is in [research-index.md](./research-index.md).

**State:** the questions, the searches, the split and the runner are finished. The labels are not final: 45 of the 90 development questions in scope are labelled, and no test question is. The knowledge base is about to grow, so the rest is labelled when the new collection is fixed. Treat the numbers below as a first look, not as the baseline to beat.

## The test

| Part | Content |
|---|---|
| Questions | 180 in English, written for this test in the words of users: 150 in scope, 30 out of scope |
| Split | Development 90 + 18, test 60 + 12, fixed by a hash inside each topic |
| Searches | What the coach's planner really sent for each question, asked once with the app's prompt and `gemini-3.5-flash-lite`, for a user with an empty profile |
| Evidence | Exact sentences and the file of the work, with a grade: 2 answers the question by itself, 1 only helps |
| Files | [`web/lib/ai/eval/retrieval/`](../web/lib/ai/eval/retrieval/) |

The app does not search with the user's question. The planner writes a query, so the queries are stored and used by default (`--query user` takes the question itself). In the development part it wrote none for 3 questions in scope. Those are searched as typed and are part of all scores; only the table of causes names them apart. It searched for 4 of the 18 questions out of scope.

### Labels

- **Pooling.** For each question the first passages of several searches were put together: the shipped one, vectors alone, BM25 alone as the app does it and with plain lower-case words, two other weights, the user's own words, and a local model (`bge-large-en-v1.5`). For this first round the shipped search gave 8 passages and each other search 2.
- **Read without hints.** The passages were shuffled and shown without the search that found them, or any score. One judge (Claude) read them. In long passages, long sentences were shown cut.
- **Quotes, not passage numbers.** A passage holds the evidence when it is from the same work and has at least 70% of the quote's words in one run. The labels therefore stay valid when the passages are cut in another way.
- **Read twice.** 60 of 552 judgements (10.9%), drawn at random, were made again without looking at the first grades. 55 got the same grade (kappa 0.87); evidence or none agreed in 59 (kappa 0.97), answer or not in 56 (kappa 0.83). All five changes went up: the second reading was more generous. It was the same judge on the same day, and a few of the passages had been on screen shortly before, so this shows consistency, not that the labels are right.
- **Corrected after a review.** Another model checked 19 labels and doubted three. All other grade 1 labels were then read once more with one rule: the quote itself has to say something about what was asked. Eight quotes were taken out (`r010`, `r022`, `r032`, `r104`, `r124`, `r138`, `r140`, `r145`), and one of `r032` went from 2 to 1, because it answers only for one group of players. The second reading had confirmed the wrong quote of `r140`, which shows what agreement with oneself is worth. `pool.ts agreement` now reports 54 of 60, because the second reading was left as it was.

What nobody has read is not evidence of anything. The runner counts it as wrong in the scores, and always prints how much of it there is. When a new search shows much more of it than the old one, judge first and compare then.

### Judging again when the collection grows

`show` leaves out every passage that was read for the question before, also under a new cut, so only new candidates have to be read. It knows them by the text of the index they were read in: the shipped one and `--index` always count, name any other with `--judged <folder>`.

```sh
cd web
npx tsx lib/ai/eval/retrieval/pool.ts show --index <folder> --ids r001,r003 --out <sheet.txt>
npx tsx lib/ai/eval/retrieval/pool.ts take --index <folder> --sheet <sheet.txt> --answers <answers.txt>
```

The format of the answers is at the top of [`pool.ts`](../web/lib/ai/eval/retrieval/pool.ts). `take` only adds; an answer taken by mistake has to be removed from the file by hand.

### Rules for the test part

1. Choose settings on the development part only. The runner lists single misses only there.
2. Open the test part once for each final candidate, and write the date and result here. Do not change the candidate afterwards.
3. The files are frozen by their SHA-256 (with LF line ends); a unit test compares it with this page.

| File | SHA-256 |
|---|---|
| `questions.test.json` | `030b38cd1c8a64e121d0b9c8f448f46a4e2ad0a8973860fbc386e32bd6472604` |
| `judgements.test.json` | not made yet |

Opened so far: never. There are no test labels, so there is no test baseline yet.

## Running it

No key and no network are needed. One setting takes about 2 seconds, 4 with the comparison; with 52,832 made-up passages it took 33 seconds, and four nested sizes 46 seconds.

```sh
cd web
npx tsx lib/ai/eval/retrieval/run.ts --causes                 # the shipped search
npx tsx lib/ai/eval/retrieval/run.ts --weight 0.7 --limit 24000
npx tsx lib/ai/eval/retrieval/run.ts --index <folder> --embed <query vectors of its model>
npx tsx lib/ai/eval/retrieval/run.ts --index <folder> --sizes <sizes.json, or the manifest.csv of the collection>
```

It reports hit and recall at 1, 3, 5, 8 and 10, MRR and nDCG@10. For **what the model reads** under the character limit it reports the same two: `read hit` (is an answer among it) and `read recall` (how much of all known evidence).

- **Hit** asks for an answer (grade 2) when the question has one, else for any evidence. **MRR** uses the whole list that the search returns.
- **Recall** is the evidence found out of all known evidence. It cannot reach 1 in the first places when a question has many pieces.
- **nDCG@10** counts pieces of evidence, not passages. Each is discounted by the passages above it that hold nothing new of its grade or better. So a perfect order scores 1, and the best possible is the same however the text is cut. This is our own variant: do not compare it with published nDCG values.

Every setting is compared with the shipped one, question by question, with a 95% bootstrap interval. `--rankings` takes an order made elsewhere, such as by a reranker. The format of an index folder is at `readCorpus` in [`data.ts`](../web/lib/ai/eval/retrieval/data.ts).

`--sizes` reports every measure for nested collections and keeps two effects apart: questions that get an answer only in the larger collection, and the evidence of the smallest one that is pushed down by the new passages.

## First look: the shipped search

Development part, 4,064 passages of 233 works, weight 0.5, 3, 5 or 8 passages, 12,000 characters. 40 of the 45 labelled questions have evidence.

| At | 1 | 3 | 5 | 8 | 10 |
|---|---:|---:|---:|---:|---:|
| Hit | 0.650 | 0.850 | 0.875 | 0.950 | 0.950 |
| Recall | 0.173 | 0.417 | 0.582 | 0.788 | 0.805 |

| Measure | Value |
|---|---:|
| MRR | 0.765 |
| nDCG@10 | 0.595 |
| **Read hit** | **0.875** |
| **Read recall** | **0.492** |
| Passages read, mean | 4.0 (11,049 characters) |
| Not judged, among those read | 4 of 183 |
| Not judged, in the first 10 | 94 of 450 |

**Out of scope.** The search has no lower limit, so it always returns passages; only the planner keeps a question out. The best similarity separates the two groups well: median 0.596 out of scope against 0.740 for questions with evidence, and in 98% of pairs the right one is higher. One of 18 is above the lowest 5% of the others. No threshold was chosen.

**The 37 older questions** (`old-questions.ts`), whose labels only name a work and which are searched as written: the work is among the first 10 for 36, among the first 5 for 26, and is read for 26. With 24,000 characters it is read for 33.

### Why an answer is not read

| Cause | Questions of 45 |
|---|---:|
| An answer is read | 30 (2 of them only if the planner had searched) |
| Found, but cut by the character limit | 2 |
| Found, but ranked too low | 1 |
| Not found by either search | 1 |
| Evidence split between passages | 0 (see the limits below) |
| The collection only helps, no answer | 6 |
| No evidence in the collection | 5 |

So 11 of the 15 misses are the collection's, not the search's. Among the questions it can answer, the larger loss is a quieter one: an answer is usually read, but only about half of the evidence is.

### What some settings do

Difference from the shipped search on the same 40 questions, 95% interval in brackets.

| Setting | Read hit | Read recall | Not judged, among those read |
|---|---|---|---:|
| 24,000 characters | +0.050 [0.000, 0.125] | **+0.263 [0.217, 0.310]** | 11 of 336 |
| Always 8 passages, 12,000 characters | 0 | 0 | 4 of 184 |
| Always 8 passages, 24,000 characters | +0.075 [0.000, 0.150] | **+0.293 [0.248, 0.336]** | 14 of 351 |
| Weight 0.7 | 0.000 [-0.075, 0.075] | +0.039 [0.005, 0.076] | 12 of 187 |
| Weight 1 (vectors) | +0.025 [-0.050, 0.100] | +0.032 [-0.030, 0.093] | 21 of 190 |
| Weight 0 (BM25) | -0.225 [-0.375, -0.075] | -0.136 [-0.206, -0.068] | 24 of 184 |
| 30 candidates of each search | -0.050 [-0.125, 0.000] | -0.040 [-0.078, -0.006] | 30 of 181 |
| The user's words as the query | -0.025 [-0.150, 0.100] | -0.107 [-0.175, -0.043] | 44 of 174 |
| Perfect order of today's candidates | +0.100 [0.025, 0.200] | +0.203 [0.142, 0.267] | 2 of 182 |
| Perfect order of 25 candidates of each search | +0.125 [0.025, 0.225] | +0.211 [0.150, 0.276] | 8 of 180 |

With weight 0 or 1 the app's ranking still puts the passages of the other search at the end when places are left, and the runner does the same. So "BM25" is BM25 filled up with vectors: 77 of the 108 development searches are. The loss of the user's words is partly a matter of labels: a quarter of what they find was never judged.

The two "perfect" rows sort by the labels themselves. No reranker can beat them on these labels; they are a ceiling, not a forecast. The settings were tried on few questions and several at once, so none is chosen here. More text read can only raise these two measures: whether the answers get better has to be tested on answers.

## Order of the experiments

| # | Experiment | Why here, from the errors | Cost | New embeddings |
|---|---|---|---|---|
| 0 | **Larger collection** (under way) | 11 of 15 misses have no answer in the collection | Index size, start time; new passages push old ones down, which `--sizes` shows | Yes, for the new works |
| 1 | **Character limit and number of passages** | Recall is 0.805 in the first 10 and 0.492 in what is read. Always giving 8 passages changes nothing at 12,000 characters, because they do not fit | No new request; about twice the text for the model at 24,000 characters. Check time to the first word and the quality of answers | No |
| 2 | **Weight, and words of BM25** | Vectors alone do about as well as both, BM25 alone far worse. BM25 tells "Creatine" from "creatine," | None | No |
| 3 | **Embedding model**: `gemini-embedding-2` against today's `gemini-embedding-001`, on today's 233 works | Weight 0.7 or 1 does no harm, so the vectors carry the search. All later embeddings should be made once, with the better model | 4,064 embeddings, about 5 days of the free quota. The app's search code has to change with it | **Yes, all** |
| 4 | **Chunking**: search small parts and give the model the part around them; cut at headings; add the title or a context to what is searched | Passages have 2,710 characters on average, so about 4 fit. Smaller ones would hold more evidence in the same space, an alternative to step 1 | A larger index; a context for each passage needs a model call for each | **Yes, all** |
| 5 | **Reranking** | Ceiling +0.100 in read hit with today's candidates, +0.125 with 25 of each. 30 candidates without a reranker make it worse | One more step in each search | No |
| 6 | **Query rewriting** | Only 1 answer is not found by either search, and the planner already rewrites. First look at the questions it does not search for | A longer prompt or one more request | Queries only |

For step 3, from [Google's page](https://ai.google.dev/gemini-api/docs/embeddings): the newer model is stable, reads up to 8,192 tokens and gives 128 to 3,072 dimensions. It has no `task_type`. The task is written into the text: `task: search result | query: ...` for a query and `title: ... | text: ...` for a passage. The vectors of the two models cannot be mixed, so all passages and all queries have to be made again. Compare both at 768 dimensions with the same passages, questions and settings, and judge what is new in the first places before comparing. The longer window is no gain for today's passages, which are all below 2,000 tokens; it matters only for larger ones. No request has been made for this yet.

For step 5, in this order: a small cross-encoder that runs in the Vercel function without a GPU (check the size of the model, the start time, and that it can read a whole passage), the fine-tuned reranker from `rag/` measured offline through `--rankings`, and an LLM reranker, which costs one request for each search from the shared daily quota.

New embeddings are the scarce part: the free tier allows 1,000 a day by [our notes](../rag/eval/README.md); [Google's page](https://ai.google.dev/gemini-api/docs/rate-limits) names no number for it. Embedding today's 4,064 passages again takes 5 days, and 50,000 would take 50. Try chunking with a local embedding model first, comparing old and new cuts under the same model, and use Gemini only for the winner.

Repeat steps 1 and 2 when the collection has grown: both depend on how crowded the first places are.

## What the test can tell apart

The smallest true difference that is found 4 times in 5 (paired, two-sided 5%), by how many questions change between two settings. It is worked out as 2.8 x standard deviation / square root of the number of questions.

| Questions with evidence | 10% change | 20% change |
|---|---:|---:|
| 40 (now) | 0.140 | 0.198 |
| 80 (about all of the development part) | 0.099 | 0.140 |
| 150 | 0.072 | 0.102 |
| 300 | 0.051 | 0.072 |

In the runs above 0 to 33% changed in read hit. **180 questions are too few for small steps:** a gain of 5 points in read hit needs about 310 questions with evidence when 10% change, and about 630 when 20% change. Read recall is finer: 0.051 to 0.102 could be found with 40 questions, which becomes about 0.04 to 0.07 with 80.

Proposal: use read recall and nDCG@10 to choose, read hit as the check that nothing broke, and add about 170 questions in scope once the collection is fixed (320 in all, about 190 for development and 130 for the test). With evidence for about 170 of the 190, that finds about 7 to 10 points in read hit on the development part. Smaller gains than that should be reported as undecided.

## Limits of this test

- One judge wrote the questions and the labels. Nobody with training in the field checked them, and no real user's question is in it.
- Half of the development part is labelled. The pool is shallow for the other searches (2 passages each), which favours the shipped one; compare the "not judged" column before believing a loss.
- The quotes come from today's passages, so evidence that is split between two passages could hardly be labelled. "Split: 0" is therefore no finding. New chunkings have to be pooled and judged before they are compared.
- Recall is out of the evidence that the pool found, not of all there is.
- The searches were recorded once. The planner can write another query on another day, and with a filled profile.
- The collection may hold several works that say the same. Each quote counts, so read recall rewards reading the same finding twice.

## Requests used

180 requests to the planner's model and 337 embeddings, all in the free tier. The queries' vectors are stored; the runner uses none. After a change of questions, [`ask.ts`](../web/lib/ai/eval/retrieval/ask.ts) asks only for what is missing and can be stopped and started again.

## Practice this follows

The abstracts and summaries of the papers were read, not every paper in full.

- Pooling several searches, and its limits: [Zobel 1998](https://www.cs.cornell.edu/courses/cs574/2002fa/assignments.org/zobel-sigir98.pdf); pools are biased in large collections: [Buckley et al. 2007](https://link.springer.com/article/10.1007/s10791-007-9032-x).
- Reporting the share that was not judged: [Lin et al. 2020](https://arxiv.org/pdf/2010.06467).
- Evidence as exact text, so that chunkings can be compared: [Chroma, evaluating chunking](https://research.trychroma.com/evaluating-chunking).
- Paired comparison and resampling: [Smucker et al. 2007](https://ciir-publications.cs.umass.edu/getpdf.php?id=744).
